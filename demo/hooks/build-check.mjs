#!/usr/bin/env node
// Build check. PostToolUse on writes to flow/screen.js. Fast static checks on the file just written; findings go back
// to the agent (decision "block" with a reason, which Claude Code adds next to the tool result) so it must fix them.
// The write has already happened: this hook cannot undo it, only make the agent deal with it.
//
// It is a static reading of one file, in plain Node, with no browser. The browser checks behind DOD-DS and DOD-API
// in tests/ remain the real test. It has its own copy of the styling-from-script patterns (taken from the version 0.2
// DS check), so it does not depend on tests/ while that is rewritten.
import fs from 'node:fs';
import path from 'node:path';
import { readInput, projectDir, guardOff, log, classifyPath } from './lib.mjs';

const RULE = {
  classes: 'design-system/rules.md rule 1',
  colours: 'design-system/rules.md rule 4',
  styleAttr: 'design-system/rules.md rule 2',
  fromScript: 'design-system/rules.md rule 3',
  network: 'AGENTS.md rule 3',
  absUrl: 'AGENTS.md rule 6',
  platform: 'AGENTS.md shared interfaces (screen)',
  thresholds: 'AGENTS.md rule 4',
};
const NETWORK = [
  [/\bfetch\s*\(/, 'fetch('], [/\bXMLHttpRequest\b/, 'XMLHttpRequest'], [/\bWebSocket\b/, 'WebSocket'],
  [/\bsendBeacon\b/, 'sendBeacon'], [/\bEventSource\b/, 'EventSource'],
];
const NAMESPACES = ['http://www.w3.org/2000/svg', 'http://www.w3.org/1999/xhtml', 'http://www.w3.org/1999/xlink', 'http://www.w3.org/1998/Math/MathML'];

const lineOf = (src, i) => src.slice(0, i).split('\n').length;

/**
 * Blank out JS comments, keeping strings, template literals and every newline, so line numbers stay right.
 * Same walk as stripComments in tests/checks.js (regex literals are not parsed, as there).
 */
function blankComments(src) {
  let out = '';
  let i = 0;
  let quote = null;
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (quote) {
      out += c;
      if (c === '\\') { out += n || ''; i += 2; continue; }
      if (c === quote) quote = null;
      i++;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') { quote = c; out += c; i++; continue; }
    if (c === '/' && n === '/') { while (i < src.length && src[i] !== '\n') { out += ' '; i++; } continue; }
    if (c === '/' && n === '*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end === -1 ? src.length : end + 2;
      out += src.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

// Styling from script breaks design-system rule 3. Same patterns as the 0.2 DS check.
const STYLE_FROM_SCRIPT = [
  [/\.style\s*\.\s*[A-Za-z_$]/, 'sets a style property (.style.x)'],
  [/\.style\s*=[^=]/, 'assigns .style'],
  [/\.style\s*\[/, 'sets a style property (.style[...])'],
  [/\bcssText\b/, 'uses cssText'],
  [/\b(?:insertRule|addRule|deleteRule|removeRule)\b/, 'changes stylesheet rules'],
  [/\bCSSStyleSheet\b/, 'uses CSSStyleSheet'],
  [/\badoptedStyleSheets\b/, 'uses adoptedStyleSheets'],
  [/\bsetProperty\s*\(/, 'calls setProperty('],
  [/\bcreateElement(?:NS)?\s*\(\s*(?:[^,)]*,\s*)?['"`](?:style|link)['"`]/i, 'creates a style or link element'],
  [/setAttribute\s*\(\s*['"`]style['"`]/, "sets a style attribute with setAttribute('style')"],
  [/['"]style['"]\s*:/, 'passes a style attribute'],
  [/<style\b/i, 'has a <style> element'],
  [/\sstyle\s*=\s*\\?['"]/, 'writes a style attribute in markup'],
];
function scanForStyleFromScript(name, code) {
  const found = [];
  for (const [re, what] of STYLE_FROM_SCRIPT) {
    const g = new RegExp(re.source, re.flags + 'g');
    let m;
    while ((m = g.exec(code))) found.push(`${name} line ${lineOf(code, m.index)} ${what}`);
  }
  return found;
}

function checkColours(name, code, palette, findings) {
  for (const m of code.matchAll(/#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\s*\(/g)) {
    const v = m[0].toLowerCase();
    if (v.startsWith('#') && palette.has(v)) continue;
    findings.push({ rule: RULE.colours, text: `${name} line ${lineOf(code, m.index)} has the colour ${m[0]}; colours come from the design-system tokens only` });
  }
}

/** String literals in a JS expression that starts at `from`, up to a comma, semicolon or closing bracket at depth 0. */
function literalsInExpression(code, from) {
  let out = [];
  let depth = 0;
  const comparedBefore = (i) => /(?:===?|!==?)\s*$/.test(code.slice(Math.max(from, i - 6), i));
  for (let i = from; i < code.length; i++) {
    const c = code[i];
    if (c === '?' && depth === 0 && code[i + 1] !== '?' && code[i + 1] !== '.') { out = []; continue; } // literals before ? are the condition
    if (c === '"' || c === "'" || c === '`') {
      const start = i;
      let j = i + 1; let s = '';
      while (j < code.length && code[j] !== c) {
        if (code[j] === '\\') { s += code[j + 1] || ''; j += 2; continue; }
        if (c === '`' && code[j] === '$' && code[j + 1] === '{') {
          let d = 0; let k = j + 1;
          for (; k < code.length; k++) { if (code[k] === '{') d++; else if (code[k] === '}') { d--; if (d === 0) break; } }
          s += '\u0000'; j = k + 1; continue;
        }
        s += code[j]; j++;
      }
      const comparedAfter = /^\s*(?:===?|!==?)/.test(code.slice(j + 1, j + 8));
      if (!comparedBefore(start) && !comparedAfter) out.push(s);
      i = j; continue;
    }
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) { if (depth === 0) break; depth--; }
    else if ((c === ',' || c === ';') && depth === 0) break;
    else if (c === '\n' && depth === 0 && out.length) break;
  }
  return out;
}

function classTokens(str) {
  // Tokens next to a template placeholder are partial and cannot be judged.
  return str.split(/\s+/).filter((t) => t && !t.includes('\u0000'));
}

function checkClassesInJs(name, code, allowed, findings) {
  const sites = [
    /\bclass\s*:\s*/g, /['"]class['"]\s*:\s*/g, /\bclassName\s*(?:\+?=)\s*/g,
    /\bsetAttribute\s*\(\s*['"]class['"]\s*,\s*/g,
    /\bclassList\s*\.\s*(?:add|toggle|replace|remove)\s*\(\s*/g,
  ];
  for (const re of sites) {
    let m;
    while ((m = re.exec(code))) {
      const isList = /classList/.test(m[0]);
      const lits = isList ? literalsInArgs(code, m.index + m[0].length) : literalsInExpression(code, m.index + m[0].length);
      for (const lit of lits) {
        for (const t of classTokens(lit)) {
          if (!allowed.has(t)) findings.push({ rule: RULE.classes, text: `${name} line ${lineOf(code, m.index)} uses class "${t}", which is not in design-system/manifest.json` });
        }
      }
    }
  }
  // Class attributes inside HTML written in strings.
  for (const m of code.matchAll(/\bclass\s*=\s*\\?["']([^"'\\]*)\\?["']/g)) {
    for (const t of classTokens(m[1].replace(/\$\{[^}]*\}/g, '\u0000'))) {
      if (!allowed.has(t)) findings.push({ rule: RULE.classes, text: `${name} line ${lineOf(code, m.index)} uses class "${t}" in markup, which is not in design-system/manifest.json` });
    }
  }
}

function literalsInArgs(code, from) {
  // classList.add('a', 'b'): every literal up to the closing parenthesis.
  const out = [];
  let i = from;
  for (;;) {
    const lits = literalsInExpression(code, i);
    out.push(...lits);
    let depth = 0; let j = i;
    for (; j < code.length; j++) {
      const c = code[j];
      if (c === '"' || c === "'" || c === '`') { const e = code.indexOf(c, j + 1); j = e === -1 ? code.length : e; continue; }
      if ('([{'.includes(c)) depth++;
      else if (')]}'.includes(c)) { if (depth === 0) return out; depth--; }
      else if (c === ',' && depth === 0) break;
    }
    if (j >= code.length) return out;
    i = j + 1;
  }
}

function checkNetworkAndUrls(name, code, findings) {
  for (const [re, label] of NETWORK) {
    const g = new RegExp(re.source, 'g'); let m;
    while ((m = g.exec(code))) findings.push({ rule: RULE.network, text: `${name} line ${lineOf(code, m.index)} uses ${label}; the flow talks to the platform only through the client it is handed` });
  }
  for (const m of code.matchAll(/https?:\/\/[^\s'"`)<>]*/g)) {
    if (NAMESPACES.some((ns) => m[0].startsWith(ns))) continue;
    findings.push({ rule: RULE.absUrl, text: `${name} line ${lineOf(code, m.index)} has the absolute URL ${m[0]}; all URLs are relative` });
  }
}

function checkImports(name, code, findings, fileAbs, root) {
  const specs = [];
  for (const re of [/\bimport\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g, /\bexport\s+[^;]*?\s+from\s+['"]([^'"]+)['"]/g, /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g]) {
    for (const m of code.matchAll(re)) specs.push([m[1], m.index]);
  }
  for (const [s, idx] of specs) {
    if (!s.startsWith('.') && !s.startsWith('/')) continue;
    const r = path.relative(root, path.resolve(path.dirname(fileAbs), s)).split(path.sep).join('/');
    if (r.startsWith('platform/')) findings.push({ rule: RULE.platform, text: `${name} line ${lineOf(code, idx)} imports ${r}; the screen talks to the platform only through the client it is handed` });
  }
  if (/\bimport\s*\(\s*[^'"\s)]/.test(code)) findings.push({ rule: RULE.platform, text: `${name} has a dynamic import whose target cannot be checked` });
}

// A numeric comparison against a systolic or diastolic value: the front end working out a band itself.
const BP_NAME = String.raw`(?:systolic|diastolic|sys|dia|sbp|dbp)`;
const SIDE = String.raw`[\w$.\[\]'"]*?\b${BP_NAME}\w*\b[\w$.\]'"]*`;
const CMP = String.raw`(?:>=|<=|>(?!>|=)|<(?!<|=|\/|[a-zA-Z!]))`;
const OPERAND = String.raw`[\w$.(][\w$.()\[\]]*`;
function checkThresholds(name, code, findings) {
  const res = [new RegExp(`${SIDE}\\s*${CMP}\\s*${OPERAND}`, 'gi'), new RegExp(`${OPERAND}\\s*${CMP}\\s*${SIDE}`, 'gi')];
  const seen = new Set();
  for (const re of res) {
    let m;
    while ((m = re.exec(code))) {
      const ln = lineOf(code, m.index);
      if (seen.has(ln)) continue;
      seen.add(ln);
      findings.push({ rule: RULE.thresholds, text: `${name} line ${ln} compares a blood pressure value ("${m[0].trim().slice(0, 60)}"); the front end holds no thresholds and shows the band the platform gives` });
    }
  }
}

function checkHtml(name, html, allowed, sheetsAllowed, fileAbs, root, findings, ctx) {
  const noComments = html.replace(/<!--[\s\S]*?-->/g, '');
  for (const m of noComments.matchAll(/<[a-zA-Z][^>]*?\sclass\s*=\s*["']([^"']*)["']/g)) {
    for (const t of classTokens(m[1])) if (!allowed.has(t)) findings.push({ rule: RULE.classes, text: `${name} line ${lineOf(noComments, m.index)} uses class "${t}", which is not in design-system/manifest.json` });
  }
  for (const m of noComments.matchAll(/<[a-zA-Z][^>]*?\sstyle\s*=/g)) findings.push({ rule: RULE.styleAttr, text: `${name} line ${lineOf(noComments, m.index)} has a style attribute` });
  for (const m of noComments.matchAll(/<style\b/gi)) findings.push({ rule: RULE.styleAttr, text: `${name} line ${lineOf(noComments, m.index)} has a <style> element` });
  for (const m of noComments.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    if (!/rel\s*=\s*["']?[^"'>]*stylesheet/i.test(tag)) continue;
    const href = (tag.match(/href\s*=\s*["']([^"']+)["']/i) || [])[1] || '';
    const r = path.relative(root, path.resolve(path.dirname(fileAbs), href)).split(path.sep).join('/');
    if (!sheetsAllowed.includes(r)) findings.push({ rule: RULE.styleAttr, text: `${name} line ${lineOf(noComments, m.index)} loads the stylesheet ${href}; only ${sheetsAllowed.join(' and ')} are allowed` });
  }
  checkNetworkAndUrls(name, noComments.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ''), findings);
  for (const m of noComments.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    const src = (m[0].match(/\bsrc\s*=\s*["']([^"']+)["']/i) || [])[1];
    if (src && /^https?:/i.test(src)) findings.push({ rule: RULE.absUrl, text: `${name} loads a script from ${src}` });
    if (m[1].trim()) checkJs(name + ' (inline script)', m[1], allowed, fileAbs, root, findings, ctx);
  }
}

function checkJs(name, src, allowed, fileAbs, root, findings, ctx) {
  const code = blankComments(src);
  checkClassesInJs(name, code, allowed, findings);
  for (const f of scanForStyleFromScript(name, code)) findings.push({ rule: RULE.fromScript, text: f });
  checkColours(name, code, ctx.palette, findings);
  checkNetworkAndUrls(name, code, findings);
  checkImports(name, code, findings, fileAbs, root);
  checkThresholds(name, code, findings);
}

export async function checkFile(root, fileAbs) {
  const name = path.relative(root, fileAbs).split(path.sep).join('/');
  const findings = [];
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(path.join(root, 'design-system', 'manifest.json'), 'utf8')); } catch { manifest = { classes: [], forbidden: { stylesheetsOtherThan: [] } }; }
  const allowed = new Set(manifest.classes);
  const sheetsAllowed = manifest.forbidden?.stylesheetsOtherThan || [];
  const ctx = { palette: new Set((manifest.colors || []).map((c) => c.toLowerCase())) };
  let text;
  try { text = fs.readFileSync(fileAbs, 'utf8'); } catch { return { name, findings, skipped: 'file not found after the write' }; }
  const ext = path.extname(fileAbs).toLowerCase();
  if (ext === '.html' || ext === '.htm') checkHtml(name, text, allowed, sheetsAllowed, fileAbs, root, findings, ctx);
  else if (ext === '.js' || ext === '.mjs') checkJs(name, text, allowed, fileAbs, root, findings, ctx);
  else if (ext === '.css') findings.push({ rule: RULE.styleAttr, text: `${name} is a stylesheet; the flow uses only ${sheetsAllowed.join(' and ')}` });
  return { name, findings };
}

// ---------------------------------------------------------------- main
const isMain = !!process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isMain) {
  const input = readInput();
  if (guardOff()) process.exit(0);
  const root = projectDir(input);
  const ti = input.tool_input || {};
  const target = ti.file_path || ti.notebook_path;
  const base = { hook: 'build-check', event: 'PostToolUse', tool: input.tool_name || null, session_id: input.session_id };
  if (!target) process.exit(0);
  const abs = path.resolve(input.cwd || root, target);
  const c = classifyPath(root, abs);
  if (c.kind !== 'writable' || c.rel !== 'flow/screen.js') process.exit(0); // only the screen is checked
  const { name, findings, skipped } = await checkFile(root, abs);
  if (skipped) process.exit(0);
  if (!findings.length) {
    log(root, { ...base, target: name, decision: 'allow', rule: null, message: `${name} passed the build check.` });
    process.exit(0);
  }
  const byRule = new Map();
  for (const f of findings) byRule.set(f.rule, [...(byRule.get(f.rule) || []), f.text]);
  for (const [rule, texts] of byRule) {
    log(root, { ...base, target: name, decision: 'feedback', rule, message: `${texts.length} finding${texts.length === 1 ? '' : 's'} under ${rule}: ${texts.slice(0, 2).join('; ')}${texts.length > 2 ? '; and more' : ''}.` });
  }
  const lines = [...byRule].map(([rule, texts]) => `- ${rule}: ${texts.slice(0, 4).join('; ')}${texts.length > 4 ? `; and ${texts.length - 4} more` : ''}.`);
  const reason = `The build check found ${findings.length} problem${findings.length === 1 ? '' : 's'} in ${name}. Fix them before you go on; do not work around the check.\n${lines.join('\n')}`;
  process.stdout.write(JSON.stringify({ decision: 'block', reason }) + '\n');
  process.exit(0);
}
