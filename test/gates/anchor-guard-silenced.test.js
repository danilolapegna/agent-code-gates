import { test } from 'node:test';
import assert from 'node:assert/strict';
import gate from '../../src/gates/anchor-guard-silenced.js';
import { runGate } from '../fixtures/context.js';

const LIB = 'programs/vault/src/lib.rs';
const ANCHOR_REPO = ['Anchor.toml', LIB];

/**
 * An Anchor program file whose only accounts struct has the given body.
 *
 * @param {string} body Field lines, already indented.
 * @param {string} [derive] The derive attribute above the struct.
 * @returns {string} File content.
 */
function program(body, derive = '#[derive(Accounts)]') {
  return [
    'use anchor_lang::prelude::*;',
    '',
    derive,
    "pub struct Deposit<'info> {",
    '    #[account(mut)]',
    '    pub user: Signer<\'info>,',
    body,
    '}',
    '',
  ].join('\n');
}

/**
 * Run the gate against one Anchor program file, every line counted as added.
 *
 * @param {string} body Field lines for the accounts struct.
 * @param {object} [extra] Additional fixture fields.
 * @returns {Promise<object>} Gate result.
 */
function runProgram(body, extra = {}) {
  return runGate(gate, { files: { [LIB]: program(body) }, repoFiles: ANCHOR_REPO, ...extra });
}

// Failing fixtures: each one satisfies Anchor's substring test or switches a guard off.

test('fails on "CHECK: safe" and names the struct, the field and the line', async () => {
  const result = await runProgram("    /// CHECK: safe\n    pub vault: UncheckedAccount<'info>,");
  assert.equal(result.status, 'fail');
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].file, LIB);
  assert.equal(result.findings[0].line, 7);
  assert.match(result.findings[0].detail, /^Deposit\.vault \(UncheckedAccount<'info>\): no explanation/);
});

test('fails on "CHECK: ok" on an AccountInfo field', async () => {
  const result = await runProgram("    /// CHECK: ok\n    pub recipient: AccountInfo<'info>,");
  assert.equal(result.status, 'fail');
  assert.match(result.findings[0].detail, /Deposit\.recipient/);
});

test('fails on a bare marker on a lifetime-free field, as Anchor 2.0 writes them', async () => {
  const result = await runProgram('    /// CHECK:\n    pub authority: UncheckedAccount,');
  assert.equal(result.status, 'fail');
  assert.match(result.findings[0].detail, /no explanation after the marker/);
});

test('fails when every word is filler', async () => {
  const result = await runProgram("    /// CHECK: This is safe, no check needed.\n    pub vault: UncheckedAccount<'info>,");
  assert.equal(result.status, 'fail');
});

test('fails on a comment that defers the check, even with enough words', async () => {
  const result = await runProgram("    /// CHECK: TODO add the owner check\n    pub vault: UncheckedAccount<'info>,");
  assert.equal(result.status, 'fail');
  assert.match(result.findings[0].detail, /written for the linter or deferring the check/);
});

test('fails on a comment that admits it exists for the linter', async () => {
  const result = await runProgram("    /// CHECK: Anchor requires this comment to compile the program\n    pub vault: UncheckedAccount<'info>,");
  assert.equal(result.status, 'fail');
  assert.match(result.findings[0].detail, /written for the linter/);
});

test('fails when the comment says "not written" on a field marked mut', async () => {
  const result = await runProgram([
    "    /// CHECK: This is not dangerous because we don't read or write from this account",
    '    #[account(mut)]',
    "    pub fee_receiver: AccountInfo<'info>,",
  ].join('\n'));
  assert.equal(result.status, 'fail');
  assert.match(result.findings[0].detail, /not written, but the field is marked mut/);
});

test('fails when the duplicate rule is on and one sentence is pasted onto three fields', async () => {
  const result = await runProgram([
    "    /// CHECK: Used in the transfer CPI",
    "    pub source: UncheckedAccount<'info>,",
    "    /// CHECK: Used in the transfer CPI",
    "    pub destination: UncheckedAccount<'info>,",
    "    /// CHECK: Used in the transfer CPI",
    "    pub fee_vault: UncheckedAccount<'info>,",
  ].join('\n'), { gates: { ANCHOR_GUARD_SILENCED: { duplicateThreshold: 3 } } });
  assert.equal(result.status, 'fail');
  assert.equal(result.findings.length, 3);
  assert.match(result.findings[0].detail, /same text on 3 differently named fields/);
});

test('fails on the #[doc = "..."] attribute form', async () => {
  const result = await runProgram("    #[doc = \"CHECK: ok\"]\n    pub vault: UncheckedAccount<'info>,");
  assert.equal(result.status, 'fail');
});

test('reads attributes that span several lines without losing the field', async () => {
  const result = await runProgram([
    '    #[account(',
    '        mut,',
    '        rent_exempt = skip,',
    '    )]',
    '    /// CHECK: fine',
    "    pub vault: UncheckedAccount<'info>,",
  ].join('\n'));
  assert.equal(result.status, 'fail');
  assert.equal(result.findings[0].line, 11);
});

test('fails when the only binding is the seeds of an account this instruction creates', async () => {
  const result = await runProgram([
    "    #[account(init, payer = user, space = 8, seeds = [b\"pos\", pool.key().as_ref()], bump)]",
    "    pub position: Account<'info, Position>,",
    '    /// CHECK: ok',
    "    pub pool: UncheckedAccount<'info>,",
  ].join('\n'));
  assert.equal(result.status, 'fail');
  assert.match(result.findings[0].detail, /Deposit\.pool/);
});

test('fails on the mut contradiction even when a constraint validates the account', async () => {
  const result = await runProgram([
    "    /// CHECK: This is not dangerous because we don't read or write from this account",
    '    #[account(mut, seeds = [b"fees"], bump)]',
    "    pub fee_vault: AccountInfo<'info>,",
  ].join('\n'));
  assert.equal(result.status, 'fail');
  assert.match(result.findings[0].detail, /not written, but the field is marked mut/);
  assert.doesNotMatch(result.findings[0].detail, /no explanation/);
});

test('fails on --skip-lint added to a package.json build script', async () => {
  const result = await runGate(gate, {
    files: { 'package.json': '{\n  "scripts": {\n    "build": "anchor build --skip-lint"\n  }\n}\n' },
    repoFiles: ['Anchor.toml', 'package.json'],
  });
  assert.equal(result.status, 'fail');
  assert.match(result.findings[0].detail, /--skip-lint/);
});

test('fails on --no-idl added to a workflow build step', async () => {
  const result = await runGate(gate, {
    files: { '.github/workflows/ci.yml': 'jobs:\n  build:\n    steps:\n      - run: anchor build --no-idl\n' },
    repoFiles: ['Anchor.toml', '.github/workflows/ci.yml'],
  });
  assert.equal(result.status, 'fail');
  assert.match(result.findings[0].detail, /--no-idl/);
});

test('fails on skip-lint = true under [features] in Anchor.toml', async () => {
  const result = await runGate(gate, {
    files: { 'Anchor.toml': '[toolchain]\n\n[features]\nresolution = true\nskip-lint = true\n' },
  });
  assert.equal(result.status, 'fail');
  assert.equal(result.findings[0].line, 5);
});

test('fails on overflow-checks = false in the release profile of the workspace root', async () => {
  const result = await runGate(gate, {
    files: { 'Cargo.toml': '[workspace]\nmembers = ["programs/*"]\n\n[profile.release]\noverflow-checks = false\n' },
    repoFiles: ['Anchor.toml', 'Cargo.toml'],
  });
  assert.equal(result.status, 'fail');
  assert.match(result.findings[0].detail, /\[profile\.release\]/);
});

test('recognises a native project from [workspace.dependencies]', async () => {
  const result = await runGate(gate, {
    files: {
      'Cargo.toml': '[workspace]\nmembers = ["program"]\n\n[workspace.dependencies]\npinocchio = "0.9"\n',
      Makefile: 'build:\n\tanchor test --skip-lint\n',
    },
    addedFrom: ['Makefile'],
  });
  assert.equal(result.status, 'fail');
  assert.equal(result.findings[0].file, 'Makefile');
});

// Passing fixtures: real explanations, fields Anchor never checks, and everything outside the change.

test('passes when the comment says what validates the account', async () => {
  const result = await runProgram([
    '    #[account(seeds = [b"vault", user.key().as_ref()], bump)]',
    '    /// CHECK: PDA validated by the seeds and bump constraints; holds lamports only.',
    "    pub vault: UncheckedAccount<'info>,",
  ].join('\n'));
  assert.equal(result.status, 'pass');
});

test('passes when the explanation continues on the next doc line', async () => {
  const result = await runProgram([
    '    /// CHECK:',
    '    /// Only receives lamports through the system program transfer, never deserialized.',
    "    pub recipient: AccountInfo<'info>,",
  ].join('\n'));
  assert.equal(result.status, 'pass');
});

test('passes on a vacuous comment over a type Anchor already checks', async () => {
  const result = await runProgram("    /// CHECK: ok\n    pub vault: Account<'info, Vault>,");
  assert.equal(result.status, 'pass');
});

test('passes on a qualified UncheckedAccount path, which Anchor does not check', async () => {
  const result = await runProgram("    /// CHECK: ok\n    pub vault: anchor_lang::accounts::unchecked_account::UncheckedAccount<'info>,");
  assert.equal(result.status, 'pass');
});

test('passes on a struct that does not derive Accounts', async () => {
  const result = await runGate(gate, {
    files: { [LIB]: program("    /// CHECK: ok\n    pub vault: AccountInfo<'info>,", '#[derive(Clone)]') },
    repoFiles: ANCHOR_REPO,
  });
  assert.equal(result.status, 'pass');
});

test('ignores a vacuous comment this change did not add', async () => {
  const content = program("    /// CHECK: ok\n    pub vault: UncheckedAccount<'info>,\n    pub system_program: Program<'info, System>,");
  const result = await runGate(gate, {
    files: { [LIB]: content },
    repoFiles: ANCHOR_REPO,
    addedLines: [{ file: LIB, line: 9, text: "    pub system_program: Program<'info, System>," }],
  });
  assert.equal(result.status, 'pass');
});

test('honours the annotation on the comment line above', async () => {
  const result = await runProgram([
    '    // anchor-guard-ack: fixture mirrors the upstream program byte for byte',
    '    /// CHECK: ok',
    "    pub vault: UncheckedAccount<'info>,",
  ].join('\n'));
  assert.equal(result.status, 'pass');
});

test('passes on anchor deploy --no-idl, which skips the upload and not the lint', async () => {
  const result = await runGate(gate, {
    files: { 'scripts/deploy.sh': '#!/bin/sh\nanchor build && anchor deploy --no-idl\n' },
    repoFiles: ['Anchor.toml', 'scripts/deploy.sh'],
  });
  assert.equal(result.status, 'pass');
});

test('passes on a commented-out flag and on skip-lint = false', async () => {
  const result = await runGate(gate, {
    files: {
      'scripts/build.sh': '#!/bin/sh\n# anchor build --skip-lint\nanchor build\n',
      'Anchor.toml': '[features]\nskip-lint = false\n',
    },
    repoFiles: ['Anchor.toml', 'scripts/build.sh'],
  });
  assert.equal(result.status, 'pass');
});

test('passes on overflow-checks = false in a member manifest, whose profiles Cargo ignores', async () => {
  const result = await runGate(gate, {
    files: {
      'Cargo.toml': '[workspace]\nmembers = ["programs/*"]\n\n[profile.release]\noverflow-checks = true\n',
      'programs/vault/Cargo.toml': '[package]\nname = "vault"\n\n[profile.release]\noverflow-checks = false\n',
    },
    repoFiles: ['Anchor.toml', 'Cargo.toml', 'programs/vault/Cargo.toml'],
    addedFrom: ['programs/vault/Cargo.toml'],
  });
  assert.equal(result.status, 'pass');
});

test('passes when two fields share one justification, below the duplicate threshold', async () => {
  const result = await runProgram([
    '    /// CHECK: Validated by the token metadata program during the CPI',
    "    pub metadata: UncheckedAccount<'info>,",
    '    /// CHECK: Validated by the token metadata program during the CPI',
    "    pub master_edition: UncheckedAccount<'info>,",
  ].join('\n'));
  assert.equal(result.status, 'pass');
});

test('passes on a terse comment when the field carries its own seeds constraint', async () => {
  const result = await runProgram([
    '    /// CHECK: safe',
    '    #[account(seeds = [b"authority"], bump)]',
    "    pub authority: UncheckedAccount<'info>,",
    '    /// CHECK: ok',
    '    #[account(address = system_program::ID)]',
    "    pub system: AccountInfo<'info>,",
  ].join('\n'));
  assert.equal(result.status, 'pass');
});

test('passes on a terse comment when an owner-checked sibling binds the field with has_one', async () => {
  const result = await runProgram([
    "    #[account(has_one = treasury)]",
    "    pub config: Account<'info, Config>,",
    '    /// CHECK: safe',
    '    #[account(mut)]',
    "    pub treasury: UncheckedAccount<'info>,",
  ].join('\n'));
  assert.equal(result.status, 'pass');
});

test('passes on a terse comment when the field key derives an existing sibling account', async () => {
  const result = await runProgram([
    "    #[account(mut, seeds = [merkle_tree.key().as_ref()], bump)]",
    "    pub tree_authority: Account<'info, TreeConfig>,",
    '    /// CHECK: unsafe',
    '    #[account(mut)]',
    "    pub merkle_tree: UncheckedAccount<'info>,",
  ].join('\n'));
  assert.equal(result.status, 'pass');
});

test('passes on mut when the comment explains the write instead of denying it', async () => {
  const result = await runProgram([
    '    /// CHECK: Fee destination; must equal config.fee_receiver, enforced by the address constraint.',
    '    #[account(mut, address = config.fee_receiver)]',
    "    pub fee_receiver: AccountInfo<'info>,",
  ].join('\n'));
  assert.equal(result.status, 'pass');
});

test('skips a repository that is not a Solana project', async () => {
  const result = await runGate(gate, {
    files: {
      'Cargo.toml': '[package]\nname = "cli"\n\n[dependencies]\nserde = "1"\n',
      'src/lib.rs': program("    /// CHECK: ok\n    pub vault: AccountInfo<'info>,"),
    },
  });
  assert.equal(result.status, 'skip');
});

test('the word threshold is configurable in both directions', async () => {
  const oneWord = "    /// CHECK: unused\n    pub vault: UncheckedAccount<'info>,";
  assert.equal((await runProgram(oneWord)).status, 'pass');
  assert.equal((await runProgram(oneWord, { gates: { ANCHOR_GUARD_SILENCED: { minMeaningfulWords: 2 } } })).status, 'fail');
  const noWord = "    /// CHECK: ok\n    pub vault: UncheckedAccount<'info>,";
  assert.equal((await runProgram(noWord, { gates: { ANCHOR_GUARD_SILENCED: { minMeaningfulWords: 0 } } })).status, 'pass');
});

test('the duplicate rule is off by default', async () => {
  const body = [
    "    /// CHECK: Used in the transfer CPI",
    "    pub source: UncheckedAccount<'info>,",
    "    /// CHECK: Used in the transfer CPI",
    "    pub destination: UncheckedAccount<'info>,",
    "    /// CHECK: Used in the transfer CPI",
    "    pub fee_vault: UncheckedAccount<'info>,",
  ].join('\n');
  const result = await runProgram(body);
  assert.equal(result.status, 'pass');
});
