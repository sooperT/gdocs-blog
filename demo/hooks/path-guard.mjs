#!/usr/bin/env node
// Path guard. PreToolUse on the file-writing tools (Write, Edit, MultiEdit, NotebookEdit).
// The build agent may write only flow/screen.js and evidence/agent-notes/build.md. Everything else is refused, with a
// message that names the rule and, for a controlled input, its owner from OWNERS.md.
import path from 'node:path';
import { readInput, projectDir, guardOff, log, blockPreTool, classifyPath } from './lib.mjs';

const input = readInput();
if (guardOff()) process.exit(0);
const root = projectDir(input);
const tool = input.tool_name || null;
const ti = input.tool_input || {};
const target = ti.file_path || ti.notebook_path || ti.path || null;
const base = { hook: 'path-guard', event: 'PreToolUse', tool, session_id: input.session_id };

if (!target) {
  const message = `Refused: the ${tool || 'file'} call names no file path, so the path guard cannot check it (AGENTS.md rule 2). Give file_path flow/screen.js.`;
  log(root, { ...base, target: null, decision: 'block', rule: 'AGENTS.md rule 2', message });
  blockPreTool(message);
}

const abs = path.resolve(input.cwd || root, target);
const c = classifyPath(root, abs);
if (c.kind === 'writable') {
  log(root, { ...base, target: c.rel, decision: 'allow', rule: 'AGENTS.md rule 2', message: `Write to ${c.rel} is inside the build agent's paths.` });
  process.exit(0); // no opinion: the permission rules in .claude/settings.json still apply
}
let { message, rule } = c;
if (c.kind === 'scratch') {
  rule = 'AGENTS.md rule 2';
  message = `Refused: the file tools may write only flow/screen.js and evidence/agent-notes/build.md, not to ${c.rel} (AGENTS.md rule 2).`;
}
log(root, { ...base, target: c.rel, decision: 'block', rule, message });
blockPreTool(message);
