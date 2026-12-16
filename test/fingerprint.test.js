import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { TempRepo } from './fixtures/repo.js';
import { buildContext } from '../src/context.js';
import { defaultConfig } from '../src/config.js';
import {
  bindingProblem,
  computeChangeFingerprint,
  isEvidencePath,
  readFingerprintStamps,
} from '../src/fingerprint.js';

const CLI = fileURLToPath(new URL('../bin/agent-code-gates.js', import.meta.url));
const EVIDENCE_DIRS = ['.gates-evidence'];

const SMOKE = [
  '## Smoke evidence',
  'data: real',
  'success criteria: the orders table shows 3 rows and the total reads 148.20',
  'url: https://app.example.com/orders',
].join('\n');

/**
 * Run the CLI inside a repository.
 *
 * @param {string[]} args Arguments.
 * @param {string} cwd Repository root.
 * @returns {{code: number, stdout: string, stderr: string}} Result.
 */
function cli(args, cwd) {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
  return { code: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

/**
 * A repository with one commit and a staged user-facing change.
 *
 * @returns {TempRepo} Repository.
 */
function repoWithStagedChange() {
  const repo = TempRepo.create();
  repo.write('src/components/Orders.jsx', 'export const Orders = () => null;\n');
  repo.commit('chore: base');
  repo.write('src/components/Orders.jsx', 'export const Orders = ({ rows }) => rows.length;\n');
  repo.stage();
  return repo;
}

test('the staged fingerprint equals the fingerprint of the commit it becomes', () => {
  const repo = repoWithStagedChange();
  try {
    const staged = computeChangeFingerprint({ root: repo.root, mode: 'staged', evidenceDirs: EVIDENCE_DIRS });
    repo.commit('feat: orders count');
    const committed = computeChangeFingerprint({ root: repo.root, mode: 'commit', ref: 'HEAD', evidenceDirs: EVIDENCE_DIRS });
    assert.equal(committed.value, staged.value);
    assert.deepEqual(committed.files, ['src/components/Orders.jsx']);
    assert.match(staged.value, /^[0-9a-f]{64}$/);
  } finally {
    repo.destroy();
  }
});

test('staging the evidence file itself does not move the fingerprint', () => {
  const repo = repoWithStagedChange();
  try {
    const before = computeChangeFingerprint({ root: repo.root, evidenceDirs: EVIDENCE_DIRS }).value;
    repo.write('.gates-evidence/orders.md', `${SMOKE}\nchange-fingerprint: ${before}\n`);
    repo.stage();
    const after = computeChangeFingerprint({ root: repo.root, evidenceDirs: EVIDENCE_DIRS }).value;
    assert.equal(after, before);
  } finally {
    repo.destroy();
  }
});

test('editing source after the stamp changes the fingerprint', () => {
  const repo = repoWithStagedChange();
  try {
    const before = computeChangeFingerprint({ root: repo.root, evidenceDirs: EVIDENCE_DIRS }).value;
    repo.write('src/components/Orders.jsx', 'export const Orders = ({ rows }) => rows.length + 1;\n');
    repo.stage();
    const after = computeChangeFingerprint({ root: repo.root, evidenceDirs: EVIDENCE_DIRS }).value;
    assert.notEqual(after, before);
  } finally {
    repo.destroy();
  }
});

test('the very first commit can be fingerprinted in both modes', () => {
  const repo = TempRepo.create();
  try {
    repo.write('index.js', 'export default 1;\n');
    repo.stage();
    const staged = computeChangeFingerprint({ root: repo.root });
    assert.equal(staged.base, null);
    repo.commit('chore: first');
    const committed = computeChangeFingerprint({ root: repo.root, mode: 'commit', ref: 'HEAD' });
    assert.equal(committed.value, staged.value);
  } finally {
    repo.destroy();
  }
});

test('a stamped evidence file counts for its own change, before and after the commit', () => {
  const repo = repoWithStagedChange();
  try {
    const config = defaultConfig();
    const stamp = cli(['--fingerprint'], repo.root);
    assert.equal(stamp.code, 0, stamp.stderr);
    assert.match(stamp.stdout, /^change-fingerprint: [0-9a-f]{64}\n$/);
    assert.match(stamp.stderr, /binds 1 changed file/);
    repo.write('.gates-evidence/orders.md', `${SMOKE}\n${stamp.stdout}`);
    repo.stage();

    const staged = buildContext({ cwd: repo.root, mode: 'staged', config });
    assert.deepEqual(staged.evidenceDocuments().map((doc) => doc.source), ['commit message', '.gates-evidence/orders.md']);

    repo.commit('feat: orders count');
    const committed = buildContext({ cwd: repo.root, mode: 'commit', ref: 'HEAD', config });
    assert.equal(committed.evidenceDocuments().length, 2);
    assert.deepEqual(committed.ignoredEvidence(), []);
  } finally {
    repo.destroy();
  }
});

test('an evidence file left over from an earlier commit is set aside, with the reason', () => {
  const repo = repoWithStagedChange();
  try {
    const config = defaultConfig();
    const stamp = cli(['--fingerprint'], repo.root).stdout;
    repo.write('.gates-evidence/orders.md', `${SMOKE}\n${stamp}`);
    repo.commit('feat: orders count');

    repo.write('src/components/Invoices.jsx', 'export const Invoices = () => null;\n');
    repo.stage();
    const next = buildContext({ cwd: repo.root, mode: 'staged', config });
    assert.deepEqual(next.evidenceDocuments().map((doc) => doc.source), ['commit message']);
    const [ignored] = next.ignoredEvidence();
    assert.equal(ignored.source, '.gates-evidence/orders.md');
    assert.match(ignored.reason, /different change/);
  } finally {
    repo.destroy();
  }
});

test('an unstamped evidence file is never used', () => {
  const repo = repoWithStagedChange();
  try {
    repo.write('.gates-evidence/orders.md', SMOKE);
    repo.stage();
    const ctx = buildContext({ cwd: repo.root, mode: 'staged', config: defaultConfig() });
    assert.equal(ctx.evidenceDocuments().length, 1);
    assert.match(ctx.ignoredEvidence()[0].reason, /no "change-fingerprint:" line/);
  } finally {
    repo.destroy();
  }
});

test('the hook rejects stale evidence and accepts it once re-stamped', () => {
  const repo = repoWithStagedChange();
  try {
    repo.write('.gates-evidence/orders.md', `${SMOKE}\nchange-fingerprint: ${'a'.repeat(64)}\n`);
    repo.stage();
    const message = repo.messageFile('feat: orders count');
    const refused = cli(['--staged', '--message-file', message, '--gate', 'SMOKE_EVIDENCE', '--strict'], repo.root);
    assert.equal(refused.code, 1);
    assert.match(refused.stdout, /\.gates-evidence\/orders\.md: it was stamped for a different change/);
    assert.match(refused.stdout, /--fingerprint >> \.gates-evidence\/orders\.md/);
    assert.match(refused.stdout.replace(/\s+/g, ' '), /delete its "change-fingerprint:" line/,
      'a file that already has a stamp is told to drop it, not to collect a second one');

    // Follow the advice literally: drop the old line, then append the new stamp.
    const stamp = cli(['--fingerprint'], repo.root).stdout;
    repo.write('.gates-evidence/orders.md', `${SMOKE}\n${stamp}`);
    repo.stage();
    const accepted = cli(['--staged', '--message-file', message, '--gate', 'SMOKE_EVIDENCE', '--strict'], repo.root);
    assert.equal(accepted.code, 0, accepted.stdout);
  } finally {
    repo.destroy();
  }
});

test('--fingerprint refuses to bind an empty change', () => {
  const repo = TempRepo.create();
  try {
    repo.write('a.js', 'export const a = 1;\n');
    repo.commit('chore: base');
    const result = cli(['--fingerprint'], repo.root);
    assert.equal(result.code, 2);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /nothing to bind/);
  } finally {
    repo.destroy();
  }
});

test('stamps are read loosely and judged strictly', () => {
  const value = 'b'.repeat(64);
  assert.deepEqual(readFingerprintStamps(`x\n- change-fingerprint: ${value.toUpperCase()}\n`), [value]);
  assert.equal(bindingProblem(`change-fingerprint: ${value}`, value), null);
  assert.match(bindingProblem('no stamp here', value), /no "change-fingerprint:" line/);
  assert.match(bindingProblem(`change-fingerprint: ${value}\nchange-fingerprint: ${value}`, value), /2 "change-fingerprint:" lines/);
  assert.match(bindingProblem('change-fingerprint: not-hex', value), /64-character/);
  assert.match(bindingProblem(`change-fingerprint: ${value}`, null), /could not be fingerprinted/);
  assert.match(bindingProblem(`change-fingerprint: ${value}`, 'c'.repeat(64)), /different change/);
  assert.match(bindingProblem('change-fingerprint:\nnext: line', value), /64-character/);
});

test('evidence directories are matched on whole path segments', () => {
  assert.equal(isEvidencePath('.gates-evidence/a.md', ['.gates-evidence']), true);
  assert.equal(isEvidencePath('.gates-evidence/a.md', ['./.gates-evidence/']), true);
  assert.equal(isEvidencePath('.gates-evidence-old/a.md', ['.gates-evidence']), false);
  assert.equal(isEvidencePath('src/a.js', ['.gates-evidence']), false);
});
