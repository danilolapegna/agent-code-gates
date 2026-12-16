import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import gate from '../../src/gates/project-tests.js';
import { runGate } from '../fixtures/context.js';

/** A directory with no package.json, so only an explicit command applies. */
const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-code-gates-tests-'));

test('skips when no test command can be determined', async () => {
  const result = await runGate(gate, { root: SANDBOX });
  assert.equal(result.status, 'skip');
});

test('passes when the configured command succeeds', async () => {
  const result = await runGate(gate, {
    root: SANDBOX,
    gates: { PROJECT_TESTS: { command: 'node -e "process.exit(0)"' } },
  });
  assert.equal(result.status, 'pass');
});

test('fails when the configured command fails', async () => {
  const result = await runGate(gate, {
    root: SANDBOX,
    gates: { PROJECT_TESTS: { command: 'node -e "console.error(\'1 test failed\'); process.exit(1)"' } },
  });
  assert.equal(result.status, 'fail');
  assert.match(result.message, /failed/);
});

test('accepts a skip whose reason is about scope', async () => {
  const result = await runGate(gate, {
    root: SANDBOX,
    message: 'docs: fix a typo\n\nagent-code-gates-skip: PROJECT_TESTS documentation only, no executable code changed',
    gates: { PROJECT_TESTS: { command: 'node -e "process.exit(1)"' } },
  });
  assert.equal(result.status, 'skip');
  assert.match(result.message, /documentation only/);
});

test('rejects a skip whose reason is a broken environment', async () => {
  const result = await runGate(gate, {
    root: SANDBOX,
    message: 'feat: pricing\n\nagent-code-gates-skip: PROJECT_TESTS the runner cannot boot in this container',
    gates: { PROJECT_TESTS: { command: 'node -e "process.exit(0)"' } },
  });
  assert.equal(result.status, 'fail');
  assert.match(result.message, /broken environment/);
});

test('rejects a module-not-found excuse as well', async () => {
  const result = await runGate(gate, {
    root: SANDBOX,
    message: 'feat: pricing\n\nagent-code-gates-skip: PROJECT_TESTS module not found when starting vitest',
    gates: { PROJECT_TESTS: { command: 'node -e "process.exit(0)"' } },
  });
  assert.equal(result.status, 'fail');
});

test('names a runner that never started, rather than blaming the tests', async () => {
  const result = await runGate(gate, {
    root: SANDBOX,
    gates: { PROJECT_TESTS: { command: 'node -e "require(\'a-module-that-does-not-exist\')"' } },
  });
  assert.equal(result.status, 'fail');
  assert.match(result.message, /never reached the tests/);
});

test('reports a timeout distinctly from a failure', async () => {
  const result = await runGate(gate, {
    root: SANDBOX,
    gates: {
      PROJECT_TESTS: { command: 'node -e "setTimeout(() => {}, 5000)"', timeoutMs: 300 },
    },
  });
  assert.equal(result.status, 'fail');
  assert.match(result.message, /did not finish/);
});

test('a documentation-only change does not run the suite', async () => {
  const result = await runGate(gate, {
    root: SANDBOX,
    files: { 'README.md': '# usage\n', 'docs/guide.md': 'text\n' },
    gates: { PROJECT_TESTS: { command: 'node -e "process.exit(1)"' } },
  });
  assert.equal(result.status, 'skip');
  assert.match(result.message, /documentation-only change/);
});

test('a lockfile next to the README still runs the suite, even though scanning ignores it', async () => {
  const result = await runGate(gate, {
    root: SANDBOX,
    files: { 'README.md': '# usage\n' },
    allChangedPaths: ['README.md', 'package-lock.json'],
    gates: { PROJECT_TESTS: { command: 'node -e "process.exit(1)"' } },
  });
  assert.equal(result.status, 'fail');
});

test('docsOnlyPaths set to [] runs the suite on every change', async () => {
  const result = await runGate(gate, {
    root: SANDBOX,
    files: { 'README.md': '# usage\n' },
    gates: { PROJECT_TESTS: { command: 'node -e "process.exit(1)"', docsOnlyPaths: [] } },
  });
  assert.equal(result.status, 'fail');
});

test('a failure names the exit status and keeps the full output in a private log', async () => {
  const result = await runGate(gate, {
    root: SANDBOX,
    gates: { PROJECT_TESTS: { command: 'node -e "console.log(\'not ok 7 - totals\'); process.exit(3)"' } },
  });
  assert.equal(result.status, 'fail');
  assert.match(result.message, /exited with status 3/);
  const log = result.message.match(/Full output: (\S+)/)?.[1];
  assert.ok(log && fs.existsSync(log), 'the log file exists');
  assert.match(fs.readFileSync(log, 'utf8'), /not ok 7 - totals/);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(log).mode & 0o077, 0, 'the log is private to the user');
  }
  assert.equal(result.findings[0].excerpt, 'not ok 7 - totals');
  fs.rmSync(path.dirname(log), { recursive: true, force: true });
});

test('a passing suite that prints megabytes still passes', async () => {
  const result = await runGate(gate, {
    root: SANDBOX,
    gates: { PROJECT_TESTS: { command: 'node -e "process.stdout.write(\'x\'.repeat(3 * 1024 * 1024))"' } },
  });
  assert.equal(result.status, 'pass', result.message);
});

test('a suite killed by a signal says so', { skip: process.platform === 'win32' && 'POSIX signals only' }, async () => {
  const result = await runGate(gate, {
    root: SANDBOX,
    gates: { PROJECT_TESTS: { command: 'node -e "process.kill(process.pid, \'SIGKILL\')"' } },
  });
  assert.equal(result.status, 'fail');
  assert.match(result.message, /(killed by signal SIGKILL|exited with status 137)/);
});

test('an audit of a commit that is not checked out does not run the suite on other files', async () => {
  const marker = path.join(SANDBOX, 'ran.txt');
  fs.rmSync(marker, { force: true });
  const result = await runGate(gate, {
    root: SANDBOX,
    files: { 'src/pricing.js': 'export const price = 1;\n' },
    judgedChangeIsCheckedOut: false,
    gates: { PROJECT_TESTS: { command: `node -e "require('fs').writeFileSync('ran.txt', 'x')"` } },
  });
  assert.equal(result.status, 'skip');
  assert.match(result.message, /files on disk/);
  assert.match(result.message, /Check out/);
  assert.equal(fs.existsSync(marker), false);
});
