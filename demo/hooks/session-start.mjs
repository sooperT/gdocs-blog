#!/usr/bin/env node
// Session start. Logs the start of a run: spec id and version, the current commit, and the version and last commit of
// each controlled input. Adds a short reminder to the session (SessionStart hookSpecificOutput.additionalContext).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { readInput, projectDir, guardOff, log } from './lib.mjs';

const input = readInput();
if (guardOff()) process.exit(0);
const root = projectDir(input);

const git = (...a) => { try { return execFileSync('git', a, { cwd: root, encoding: 'utf8' }).trim(); } catch { return null; } };
const json = (f) => { try { return JSON.parse(fs.readFileSync(path.join(root, f), 'utf8')); } catch { return null; } };
const mdVersion = (f) => { try { return (fs.readFileSync(path.join(root, f), 'utf8').match(/Version\s+(\d+(?:\.\d+)*)/) || [])[1] || null; } catch { return null; } };

const spec = json('spec/slice.json') || {};
const inputs = {
  'spec/slice.json': spec.version || null,
  'AGENTS.md': mdVersion('AGENTS.md'),
  'design-system/rules.md': mdVersion('design-system/rules.md'),
  'design-system/manifest.json': json('design-system/manifest.json')?.version || null,
  'standards/accessibility.md': mdVersion('standards/accessibility.md'),
  'flow/index.html': null,
  'flow/main.js': null,
  'standards/definition-of-done.md': mdVersion('standards/definition-of-done.md'),
  'platform/contract.json': json('platform/contract.json')?.version || null,
  'OWNERS.md': null,
};
const versions = Object.fromEntries(Object.entries(inputs).map(([f, v]) => [f, { version: v, lastCommit: git('log', '-1', '--format=%h', '--', f) }]));
const data = {
  specId: spec.id || null,
  specVersion: spec.version || null,
  commit: git('rev-parse', '--short', 'HEAD'),
  branch: git('rev-parse', '--abbrev-ref', 'HEAD'),
  source: input.source || null,
  model: input.model || null,
  inputs: versions,
};
log(root, {
  hook: 'session-start', event: 'SessionStart', tool: null, target: null, decision: 'allow', rule: null,
  message: `Run started on ${data.specId} version ${data.specVersion} at commit ${data.commit}.`, data, session_id: input.session_id,
});

const reminder = [
  `Build ${data.specId} ${data.specVersion} as flow/screen.js (commit ${data.commit}). Read CLAUDE.md and AGENTS.md first.`,
  'Hooks enforce the limits: writes other than flow/screen.js and evidence/agent-notes/build.md are refused, the build check reports',
  'design-system and boundary problems after each write, and you cannot stop until the tests pass and the intended-use guard does not flag the screen.',
  'If a hook refuses something, do not work around it: fix the cause, or write the problem in evidence/agent-notes/build.md and stop.',
].join(' ');
process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: reminder } }) + '\n');
process.exit(0);
