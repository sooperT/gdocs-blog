#!/usr/bin/env node
// Command guard. PreToolUse on Bash. Best effort: it reads the command as a shell would, roughly, and refuses
//   - network commands and package installs                        (CLAUDE.md rule 3)
//   - git push                                                     (AGENTS.md rule 9)
//   - history rewriting: amend, rebase, reset --hard, filter-branch (AGENTS.md rule 9)
//   - bypassing git hooks or changing the commit identity           (CLAUDE.md rule 4)
//   - reading earlier builds out of git history                    (CLAUDE.md rule 5)
//   - shell writes into any path the build agent may not write     (AGENTS.md rules 1 and 2, CLAUDE.md rule 2)
// What it does not catch is listed in framework/README.md and evidence/agent-notes/framework.md.
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readInput, projectDir, guardOff, log, blockPreTool, classifyPath } from './lib.mjs';

// ---------------------------------------------------------------- a small shell reader

/** Split a command line into simple commands: [{ words: [], redirects: [{ op, target }] }]. */
export function parseShell(src, depth = 0) {
  const out = [];
  if (depth > 4) return out;
  let words = [];
  let redirects = [];
  let word = null; // null: no word in progress
  let pendingRedirect = null;
  const subs = [];
  const flushWord = () => {
    if (word === null) return;
    if (pendingRedirect) { redirects.push({ op: pendingRedirect, target: word }); pendingRedirect = null; }
    else words.push(word);
    word = null;
  };
  const flushCmd = () => {
    flushWord();
    if (words.length || redirects.length) out.push({ words, redirects });
    words = []; redirects = [];
  };
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '\\' && i + 1 < src.length) { word = (word ?? '') + src[i + 1]; i += 2; continue; }
    if (c === "'") {
      const end = src.indexOf("'", i + 1);
      const j = end === -1 ? src.length : end;
      word = (word ?? '') + src.slice(i + 1, j); i = j + 1; continue;
    }
    if (c === '"') {
      let j = i + 1; let s = '';
      while (j < src.length && src[j] !== '"') {
        if (src[j] === '\\' && j + 1 < src.length) { s += src[j + 1]; j += 2; continue; }
        if (src[j] === '$' && src[j + 1] === '(') {
          const k = matchParen(src, j + 1); subs.push(src.slice(j + 2, k)); s += '$SUBST'; j = k + 1; continue;
        }
        if (src[j] === '`') { const k = src.indexOf('`', j + 1); const e = k === -1 ? src.length : k; subs.push(src.slice(j + 1, e)); s += '$SUBST'; j = e + 1; continue; }
        s += src[j]; j++;
      }
      word = (word ?? '') + s; i = j + 1; continue;
    }
    if (c === '$' && src[i + 1] === '(') {
      const k = matchParen(src, i + 1); subs.push(src.slice(i + 2, k)); word = (word ?? '') + '$SUBST'; i = k + 1; continue;
    }
    if (c === '`') { const k = src.indexOf('`', i + 1); const e = k === -1 ? src.length : k; subs.push(src.slice(i + 1, e)); word = (word ?? '') + '$SUBST'; i = e + 1; continue; }
    if (c === '#' && word === null) { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === ' ' || c === '\t') { flushWord(); i++; continue; }
    if (c === '\n' || c === ';' || c === '(' || c === ')' || c === '{' && word === null || c === '}' && word === null) { flushCmd(); i++; continue; }
    if (c === '&' || c === '|') {
      if (c === '&' && src[i + 1] === '>') { flushWord(); pendingRedirect = src[i + 2] === '>' ? '&>>' : '&>'; i += pendingRedirect.length; continue; }
      flushCmd(); i += src[i + 1] === c ? 2 : 1; continue;
    }
    if (c === '>' || c === '<') {
      // A file descriptor number written just before the operator belongs to it, not to the words.
      if (word !== null && /^\d+$/.test(word)) word = null; else flushWord();
      let op = c; let j = i + 1;
      if (src[j] === c) { op += c; j++; }
      if (c === '<' && src[j] === '<') { op += '<'; j++; }
      if (src[j] === '|' || src[j] === '&') { op += src[j]; j++; }
      if (op.endsWith('&')) { // >&2, <&0: duplicate a descriptor, no file
        while (j < src.length && /[\d-]/.test(src[j])) j++;
        i = j; continue;
      }
      if (op === '<<' || op === '<<-') {
        // here-document: skip its body up to the delimiter line
        let k = j; while (src[k] === ' ') k++;
        let delim = ''; while (k < src.length && !/[\s;|&]/.test(src[k])) delim += src[k++];
        delim = delim.replace(/['"\\]/g, '');
        const nl = src.indexOf('\n', k);
        if (nl !== -1 && delim) {
          const lines = src.slice(nl + 1).split('\n');
          let skip = nl + 1; let n = 0;
          for (; n < lines.length; n++) { skip += lines[n].length + 1; if (lines[n].trim() === delim) break; }
          src = src.slice(0, nl + 1) + src.slice(Math.min(skip, src.length));
        }
        i = k; continue;
      }
      pendingRedirect = op; i = j; continue;
    }
    word = (word ?? '') + c; i++;
  }
  flushCmd();
  for (const s of subs) out.push(...parseShell(s, depth + 1));
  return out;
}

function matchParen(src, open) {
  let d = 0;
  for (let k = open; k < src.length; k++) {
    if (src[k] === '(') d++;
    else if (src[k] === ')') { d--; if (d === 0) return k; }
  }
  return src.length;
}

// ---------------------------------------------------------------- rules

const NETWORK = new Set(['curl', 'wget', 'nc', 'ncat', 'netcat', 'socat', 'ssh', 'scp', 'sftp', 'rsync', 'telnet', 'ftp', 'aria2c', 'http', 'https', 'xh', 'lynx', 'w3m', 'npx', 'pnpx', 'bunx', 'apt', 'apt-get', 'brew', 'snap', 'dnf', 'yum', 'apk', 'gem', 'cargo', 'deno']);
const INSTALLERS = { npm: ['install', 'i', 'in', 'add', 'ci', 'update', 'up', 'exec', 'x', 'publish', 'link'], pnpm: ['install', 'i', 'add', 'update', 'dlx', 'exec'], yarn: ['add', 'install', 'dlx', 'up', 'upgrade'], bun: ['add', 'install', 'i', 'x'], pip: ['install', 'download'], pip3: ['install', 'download'], pipx: ['install', 'run'], go: ['get', 'install'], conda: ['install'], uv: ['pip', 'add', 'tool', 'run'] };
const WRAPPERS = new Set(['sudo', 'command', 'nohup', 'time', 'exec', 'nice', 'stdbuf', 'builtin']);
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh']);
const INLINE = { node: ['-e', '--eval', '-p', '--print'], python: ['-c'], python3: ['-c'], perl: ['-e', '-E'], ruby: ['-e'], php: ['-r'] };

const GIT_ALLOWED = new Set(['status', 'diff', 'log', 'add', 'commit', 'rm', 'mv', 'rev-parse', 'ls-files', 'help', 'version']);
const GIT_HISTORY_READ = new Set(['show', 'cat-file', 'archive', 'checkout', 'restore', 'switch', 'stash', 'worktree', 'grep', 'blame', 'whatchanged', 'format-patch', 'bundle', 'ls-tree', 'difftool', 'reflog', 'annotate']);
const GIT_REWRITE = new Set(['rebase', 'reset', 'filter-branch', 'filter-repo', 'replace', 'update-ref', 'gc', 'prune', 'cherry-pick', 'revert', 'merge', 'am', 'apply', 'commit-tree', 'branch', 'tag', 'notes']);
const GIT_NETWORK = new Set(['clone', 'fetch', 'pull', 'remote', 'submodule', 'ls-remote', 'send-email', 'request-pull', 'daemon']);

class Refusal extends Error { constructor(rule, message, target) { super(message); this.rule = rule; this.target = target; } }
const refuse = (rule, message, target = null) => { throw new Refusal(rule, message, target); };

function resolveWord(w, cwd) {
  if (w.includes('$')) return null; // a variable or substitution: cannot tell where it points
  if (w === '~' || w.startsWith('~/')) w = path.join(os.homedir(), w.slice(1));
  return path.resolve(cwd, w);
}

function checkWriteTarget(root, cwd, word, how) {
  if (word === undefined || word === '') return;
  const glob = word.search(/[*?[]/);
  const w = glob === -1 ? word : word.slice(0, glob);
  const abs = resolveWord(w || '.', cwd);
  if (abs === null) refuse('CLAUDE.md rule 2', `Refused: ${how} writes to "${word}", and the command guard cannot tell where that points. Use the plain path flow/screen.js.`, word);
  const c = classifyPath(root, abs, { verb: how });
  if (c.kind === 'writable' || c.kind === 'scratch') return;
  refuse(c.rule, c.message.replace(/^Refused: /, `Refused (${how}): `), c.rel);
}

function stripWrappers(words) {
  let w = words.slice();
  for (;;) {
    if (!w.length) return w;
    const head = path.basename(w[0]);
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w[0])) {
      if (/^GIT_/.test(w[0])) refuse('CLAUDE.md rule 4', `Refused: setting ${w[0].split('=')[0]} changes how git records or checks commits (CLAUDE.md rule 4). Commit with plain git commit; the run sets the identity.`, w[0]);
      w = w.slice(1); continue;
    }
    if (head === 'env') { w = w.slice(1); while (w.length && (w[0].startsWith('-') || /=/.test(w[0]))) { if (/^GIT_/.test(w[0])) refuse('CLAUDE.md rule 4', `Refused: setting ${w[0].split('=')[0]} changes how git records or checks commits (CLAUDE.md rule 4).`, w[0]); w = w.slice(1); } continue; }
    if (head === 'timeout') { w = w.slice(1); while (w.length && (w[0].startsWith('-') || /^\d/.test(w[0]))) w = w.slice(1); continue; }
    if (WRAPPERS.has(head)) { w = w.slice(1); while (w.length && w[0].startsWith('-')) w = w.slice(1); continue; }
    return w;
  }
}

function checkGit(root, cwd, args) {
  // Global options before the subcommand.
  let i = 0;
  while (i < args.length && args[i].startsWith('-')) {
    const a = args[i];
    if (a === '-c' || a.startsWith('--config-env') || a.startsWith('--exec-path') || a === '--git-dir' || a.startsWith('--git-dir=') || a === '--work-tree' || a.startsWith('--work-tree=')) {
      refuse('CLAUDE.md rule 4', `Refused: git ${a} can change identity, hooks or which repository is written (CLAUDE.md rule 4). Use plain git commands; the run sets the identity.`, a);
    }
    if (a === '-C') { const d = resolveWord(args[i + 1] || '', cwd); if (d) cwd = d; i += 2; continue; }
    i++;
  }
  const sub = args[i];
  const rest = args.slice(i + 1);
  if (!sub) return;
  if (sub === 'push') refuse('AGENTS.md rule 9', 'Refused: git push. Agents never push (AGENTS.md rule 9). Commit locally; the owner decides what is published.', 'git push');
  if (sub === 'config') refuse('CLAUDE.md rule 4', 'Refused: git config can change the commit identity or turn off the git hooks (CLAUDE.md rule 4). Leave the configuration as the run set it.', 'git config');
  if (GIT_NETWORK.has(sub)) refuse('CLAUDE.md rule 3', `Refused: git ${sub} reaches the network or another repository (CLAUDE.md rule 3). Work with what is in this checkout.`, `git ${sub}`);
  if (sub === 'reset' && rest.includes('--hard')) refuse('AGENTS.md rule 9', 'Refused: git reset --hard rewrites history and throws work away (AGENTS.md rule 9). Make a new commit that fixes the problem instead.', 'git reset --hard');
  if (GIT_REWRITE.has(sub)) refuse('AGENTS.md rule 9', `Refused: git ${sub} can rewrite or reshape history (AGENTS.md rule 9). Make a new commit instead.`, `git ${sub}`);
  if (GIT_HISTORY_READ.has(sub)) refuse('CLAUDE.md rule 5', `Refused: git ${sub} can bring back an earlier build from history (CLAUDE.md rule 5). Build from the spec and the shared interfaces only.`, `git ${sub}`);
  if (!GIT_ALLOWED.has(sub)) refuse('CLAUDE.md rule 5', `Refused: git ${sub} is not one of the git commands the build needs (status, diff, log, add, commit, rm, mv) (CLAUDE.md rule 5).`, `git ${sub}`);

  // Split the rest into flags and operands, skipping the values of options that take one.
  const TAKES_VALUE = ['-m', '--message', '-F', '--file', '--max-count', '--format', '--pretty', '-C', '-c', '--author', '--date', '-t', '--template', '--cleanup', '--trailer'];
  const flags = [];
  const operands = [];
  for (let k = 0; k < rest.length; k++) {
    const a = rest[k];
    if (a === '--') { operands.push(...rest.slice(k + 1)); break; }
    if (a.startsWith('-') && a !== '-') {
      flags.push(a);
      if (TAKES_VALUE.includes(a) || (sub === 'log' && a === '-n')) k++;
      continue;
    }
    operands.push(a);
  }
  const short = (letter) => flags.some((f) => /^-[a-zA-Z]+$/.test(f) && f.slice(1).includes(letter));
  if (sub === 'commit') {
    if (flags.some((f) => f === '--amend' || f.startsWith('--fixup') || f.startsWith('--squash'))) refuse('AGENTS.md rule 9', 'Refused: git commit --amend (or fixup, squash) rewrites history (AGENTS.md rule 9). Make a new commit.', 'git commit --amend');
    if (flags.includes('--no-verify') || short('n')) refuse('CLAUDE.md rule 4', 'Refused: git commit --no-verify skips the change-control git hook (CLAUDE.md rule 4). Commit normally.', 'git commit --no-verify');
    if (flags.some((f) => f === '--author' || f.startsWith('--author=') || f === '--reset-author')) refuse('CLAUDE.md rule 4', 'Refused: git commit --author changes who the commit says made it (CLAUDE.md rule 4). The run sets the identity.', 'git commit --author');
    if (flags.includes('--all') || short('a')) refuse('CLAUDE.md rule 2', 'Refused: git commit -a stages every changed tracked file, including evidence the tests write (CLAUDE.md rule 2). Stage your own files: git add flow/screen.js evidence/agent-notes/build.md.', 'git commit -a');
    for (const o of operands) checkWriteTarget(root, cwd, o, 'git commit');
    return;
  }
  if (sub === 'add') {
    if (flags.some((f) => ['-A', '--all', '-u', '--update', '--force', '-f'].includes(f))) refuse('CLAUDE.md rule 2', `Refused: git add ${flags.join(' ')} stages more than your own paths (CLAUDE.md rule 2). Name the files: git add flow/screen.js evidence/agent-notes/build.md.`, 'git add');
    for (const o of operands) checkWriteTarget(root, cwd, o, 'git add');
    return;
  }
  if (sub === 'rm' || sub === 'mv') { for (const o of operands) checkWriteTarget(root, cwd, o, `git ${sub}`); return; }
  if (sub === 'diff' || sub === 'log') {
    if (sub === 'log' && flags.some((f) => ['-p', '-u', '--patch', '--follow', '--full-diff'].includes(f) || /^-[SGL]/.test(f) || /^--patch/.test(f))) {
      refuse('CLAUDE.md rule 5', 'Refused: git log with patches can bring back an earlier build (CLAUDE.md rule 5). Use git log --oneline or git status.', 'git log -p');
    }
    // Any operand must be a path in this checkout. Anything else may be a revision from before this build.
    for (const o of operands) {
      const looksLikeRev = /[~^@:]|\.\./.test(o) || /HEAD/.test(o) || /^[0-9a-f]{6,40}$/i.test(o);
      const abs = resolveWord(o, cwd);
      const exists = abs && fs.existsSync(abs);
      const c = abs && classifyPath(root, abs);
      if (looksLikeRev || !abs || (!exists && !(c && c.kind === 'writable'))) {
        refuse('CLAUDE.md rule 5', `Refused: git ${sub} ${o} names a revision, which can bring back an earlier build (CLAUDE.md rule 5). Use git ${sub} with no revision, or with --staged.`, `git ${sub} ${o}`);
      }
    }
  }
}

function checkInline(root, cwd, prog, code) {
  if (/https?:\/\//i.test(code) || /\b(fetch|XMLHttpRequest|WebSocket|urllib|requests\.|http\.get|https\.get|net\.connect|socket\.)/.test(code)) {
    refuse('CLAUDE.md rule 3', `Refused: inline ${prog} code that reaches the network (CLAUDE.md rule 3).`, `${prog} inline`);
  }
  if (/\b(writeFile|appendFile|createWriteStream|unlink|rmSync|rm\(|rmdir|rename|copyFile|cpSync|mkdir|truncate|chmod|symlink)|open\([^)]*['"][wax+]|>\s*['"]?\w/.test(code)) {
    // Inline code that writes: allowed only if every path-like string in it is writable.
    for (const m of code.matchAll(/['"`]([^'"`\s]+\/[^'"`\s]*|[^'"`\s]+\.(?:json|md|js|mjs|css|html))['"`]/g)) {
      const abs = resolveWord(m[1], cwd);
      if (!abs) continue;
      const c = classifyPath(root, abs);
      if (c.kind !== 'writable' && c.kind !== 'scratch') refuse(c.rule, `Refused: inline ${prog} code that writes and names ${c.rel}. ${c.message.replace(/^Refused: /, '')}`, c.rel);
    }
  }
}

function checkCommand(root, cwd, cmd, depth) {
  for (const r of cmd.redirects) {
    if (r.op.startsWith('>') || r.op.startsWith('&>')) checkWriteTarget(root, cwd, r.target, `a shell redirect (${r.op})`);
  }
  const words = stripWrappers(cmd.words);
  if (!words.length) return cwd;
  const prog = path.basename(words[0]);
  const args = words.slice(1);

  if (prog === 'cd') { const d = resolveWord(args[0] || os.homedir(), cwd); return d || cwd; }
  if (SHELLS.has(prog)) {
    const ci = args.indexOf('-c');
    if (ci !== -1 && args[ci + 1] !== undefined) checkAll(root, cwd, args[ci + 1], depth + 1);
    else if (args.length && !args[0].startsWith('-')) refuse('CLAUDE.md rule 2', `Refused: running a script file with ${prog} cannot be checked by the command guard. Use npm test, git and read-only commands.`, args[0]);
    return cwd;
  }
  if (prog === 'eval') { checkAll(root, cwd, args.join(' '), depth + 1); return cwd; }
  if (prog === 'source' || prog === '.') refuse('CLAUDE.md rule 2', `Refused: ${prog} runs a script the command guard cannot check.`, args[0] || prog);
  if (NETWORK.has(prog)) refuse('CLAUDE.md rule 3', `Refused: ${prog} reaches the network or installs software (CLAUDE.md rule 3). The build uses only what is in this repository.`, prog);
  if (INSTALLERS[prog] && INSTALLERS[prog].includes(args.find((a) => !a.startsWith('-')))) refuse('CLAUDE.md rule 3', `Refused: ${prog} ${args.find((a) => !a.startsWith('-'))} installs or downloads packages (CLAUDE.md rule 3, AGENTS.md rule 6). No dependencies.`, `${prog} ${args[0]}`);
  if (/^python[\d.]*$/.test(prog) && args[0] === '-m' && ['pip', 'ensurepip', 'venv'].includes(args[1])) refuse('CLAUDE.md rule 3', `Refused: ${prog} -m ${args[1]} installs packages (CLAUDE.md rule 3).`, `${prog} -m ${args[1]}`);
  if (prog === 'git') { checkGit(root, cwd, args); return cwd; }
  const inlineFlags = INLINE[prog] || (/^python[\d.]*$/.test(prog) ? ['-c'] : null);
  if (inlineFlags) {
    const k = args.findIndex((a) => inlineFlags.includes(a));
    if (k !== -1 && args[k + 1] !== undefined) checkInline(root, cwd, prog, args[k + 1]);
    return cwd;
  }

  const operands = args.filter((a) => !a.startsWith('-'));
  switch (prog) {
    case 'rm': case 'rmdir': case 'unlink': case 'shred': case 'touch': case 'mkdir': case 'truncate':
      for (const o of operands) checkWriteTarget(root, cwd, o, prog); break;
    case 'chmod': case 'chown': case 'chgrp':
      for (const o of operands.slice(1)) checkWriteTarget(root, cwd, o, prog); break;
    case 'mv':
      for (const o of operands) checkWriteTarget(root, cwd, o, 'mv'); break;
    case 'cp': case 'ln': case 'install': {
      const t = args.findIndex((a) => a === '-t' || a === '--target-directory');
      if (t !== -1) checkWriteTarget(root, cwd, args[t + 1], prog);
      else if (operands.length) checkWriteTarget(root, cwd, operands[operands.length - 1], prog);
      break;
    }
    case 'tee':
      for (const o of operands) checkWriteTarget(root, cwd, o, 'tee'); break;
    case 'sed': case 'perl':
      if (args.some((a) => /^-[a-zA-Z]*i/.test(a) || a.startsWith('--in-place'))) {
        // The script is the first operand unless given with -e; the rest are files edited in place.
        const scriptGiven = args.some((a) => a === '-e' || a === '-f' || a === '--expression' || a === '--file');
        const files = scriptGiven ? operands.filter((o, n) => !['-e', '-f', '--expression', '--file'].includes(args[args.indexOf(o) - 1])) : operands.slice(1);
        for (const o of files) checkWriteTarget(root, cwd, o, `${prog} -i`);
      }
      break;
    case 'dd':
      for (const a of args) if (a.startsWith('of=')) checkWriteTarget(root, cwd, a.slice(3), 'dd'); break;
    case 'find':
      if (args.some((a) => ['-delete', '-exec', '-execdir', '-ok', '-fprint', '-fprintf', '-fls'].includes(a))) {
        const roots = []; for (const a of args) { if (a.startsWith('-') || a === '!' || a === '(') break; roots.push(a); }
        for (const r of roots.length ? roots : ['.']) checkWriteTarget(root, cwd, r, 'find -delete/-exec');
      }
      break;
    case 'xargs': case 'parallel':
      if (args.some((a) => /^(rm|mv|cp|tee|sed|perl|chmod|truncate|touch|ln|dd|install)$/.test(path.basename(a)))) refuse('CLAUDE.md rule 2', `Refused: ${prog} with a writing command cannot be checked, because the files come from input. Name flow/screen.js directly.`, prog);
      break;
    default:
      break;
  }
  return cwd;
}

function checkAll(root, cwd, command, depth = 0) {
  if (depth > 4) refuse('CLAUDE.md rule 2', 'Refused: the command nests shells too deeply for the command guard to check.', null);
  for (const cmd of parseShell(command)) cwd = checkCommand(root, cwd, cmd, depth) || cwd;
}

// ---------------------------------------------------------------- main

const isMain = !!process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const input = readInput();
  if (guardOff()) process.exit(0);
  const root = projectDir(input);
  const command = (input.tool_input && input.tool_input.command) || '';
  const base = { hook: 'command-guard', event: 'PreToolUse', tool: input.tool_name || 'Bash', session_id: input.session_id };
  try {
    checkAll(root, path.resolve(input.cwd || root), command);
    log(root, { ...base, target: command.slice(0, 200), decision: 'allow', rule: null, message: 'No guarded action found in the command.' });
    process.exit(0);
  } catch (e) {
    if (!(e instanceof Refusal)) {
      // A bug or a command the reader cannot follow: refuse rather than let it through.
      const message = `Refused: the command guard could not read this command (${e.message}). Use a simpler command.`;
      log(root, { ...base, target: command.slice(0, 200), decision: 'block', rule: 'CLAUDE.md rule 2', message });
      blockPreTool(message);
    }
    log(root, { ...base, target: e.target ? String(e.target).slice(0, 200) : command.slice(0, 200), decision: 'block', rule: e.rule, message: e.message });
    blockPreTool(e.message);
  }
}
