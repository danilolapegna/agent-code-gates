/**
 * ANCHOR_GUARD_SILENCED: Anchor's build-time guards, satisfied in letter and
 * defeated in substance.
 *
 * Anchor refuses to build a program when a field of an accounts struct is an
 * `AccountInfo` or an `UncheckedAccount` and carries no doc comment containing
 * `CHECK`. The point of the rule is the sentence after the marker: an account
 * the type system does not validate needs a human explanation of why that is
 * safe, because a missing owner or signer check on exactly such an account is
 * one of the most common ways Solana programs lose funds.
 *
 * The test Anchor runs is a substring test. `/// CHECK: ok` passes it. So does
 * `/// CHECK:` with nothing after it. A coding agent that hits the build error
 * learns the cheapest fix in one try, and the guard keeps reporting green
 * while protecting nothing. The same holds for the switches that turn the
 * guard off outright: `anchor build --skip-lint`, `--no-idl` (the check only
 * runs while the IDL is generated), `skip-lint = true` in `Anchor.toml`, and
 * `overflow-checks = false`, which Anchor's own overflow check accepts because
 * it only verifies that the key is present.
 *
 * Three structural triggers, all on lines this change adds:
 *
 * 1. A CHECK comment on an unchecked account field that explains nothing: too
 *    few meaningful words once the marker and filler are removed, a phrase
 *    that admits the comment exists for the linter or defers the check, a
 *    claim that the account is not written on a field marked `mut`, or the
 *    same sentence pasted onto several different fields.
 * 2. `--skip-lint` or `--no-idl` added to an `anchor` command in a script, a
 *    workflow, a Makefile, `package.json` or `Anchor.toml`, and `skip-lint =
 *    true` added under `[features]`.
 * 3. `overflow-checks = false` added to a Cargo profile that takes effect.
 *
 * The field matching mirrors Anchor's own: only `#[derive(Accounts)]` structs,
 * `AccountInfo` as the first path segment, or a bare `UncheckedAccount`, with
 * or without a lifetime. A comment on a field Anchor would never have checked
 * silences nothing, so it is not reported.
 *
 * What it cannot do: it cannot tell whether an explanation that reads well is
 * true. "Validated by the seeds constraint" on an account with no seeds
 * constraint passes. The gate removes the zero-effort way of satisfying the
 * guard; it does not audit the program.
 *
 * @module gates/anchor-guard-silenced
 */

import path from 'node:path';
import { excerpt, isAnnotated } from '../text.js';
import { matchesAnyGlob } from '../glob.js';

/** A struct declaration, the anchor for finding an accounts struct. */
const STRUCT_HEADER = /^\s*(?:pub(?:\s*\([^)]*\))?\s+)?struct\s+([A-Za-z_]\w*)/;

/** A named field: optional visibility, name, colon, type. */
const FIELD = /^(?:pub(?:\s*\([^)]*\))?\s+)?(?:r#)?([A-Za-z_]\w*)\s*:\s*(.+?)\s*,?\s*$/;

/** `#[derive(...)]` listing `Accounts`, possibly across several lines. */
const DERIVE_ACCOUNTS = /#\s*\[\s*derive\s*\(([^\]]*)\)\s*\]/g;

/** The single-attribute form of a doc comment. */
const DOC_ATTRIBUTE = /^#\s*\[\s*doc\s*=\s*"((?:[^"\\]|\\.)*)"\s*\]/;

/** Constraints on a field that validate the account it holds. */
const VALIDATING_CONSTRAINT = /(?:^|[\s(,])(?:seeds|address|owner|constraint)\s*=|(?:^|[\s(,])(?:zero|signer)\s*(?:[,)@]|$)/m;

/** An account this instruction creates; keys in its seeds bind nothing. */
const INITIALISES = /(?:^|[\s(,])init(?:_if_needed)?\s*(?:[,)]|$)/m;

/** A `mut` constraint inside an `#[account(...)]` attribute. */
const MUT_CONSTRAINT = /(?:^|[\s(,])mut\s*(?:[,)@]|$)/m;

/** Wording that says the account is never written. */
const CLAIMS_NOT_WRITTEN = /\b(?:don'?t|do\s+not|does\s+not|doesn'?t|never|not|won'?t|no)\s+(?:[\w'-]+\s+){0,3}?(?:writ(?:e|es|ten|ing)|modif\w*|mutat\w*)\b|\bread[-\s]?only\b/i;

/** Subcommands that build, where `--no-idl` also skips the lint. `deploy --no-idl` only skips the upload. */
const BUILDING_SUBCOMMANDS = new Set(['build', 'b', 'test', 't']);

/** The environment variable the IDL builder reads to skip the lint. */
const SKIP_LINT_ENV = /\bANCHOR_IDL_BUILD_SKIP_LINT\b\s*[=:]\s*["']?TRUE\b/i;

/** `skip-lint = true`, as written under `[features]` in `Anchor.toml`. */
const SKIP_LINT_FEATURE = /^\s*["']?skip[-_]lint["']?\s*=\s*true\b/;

/** `overflow-checks = false`, as written under a `[profile.*]` table. */
const OVERFLOW_OFF = /^\s*["']?overflow[-_]checks["']?\s*=\s*false\b/;

/** The same setting through the environment or a compiler flag. */
const OVERFLOW_OFF_ELSEWHERE = /\bCARGO_PROFILE_[A-Z0-9_]+_OVERFLOW_CHECKS\b\s*[=:]\s*["']?false\b|-C\s*overflow-checks\s*=\s*(?:off|no|n|false)\b/i;

/** A TOML table header, `[name]` or `[[name]]`. */
const TOML_TABLE = /^\s*\[\[?\s*([^\]]+?)\s*\]\]?\s*(?:#.*)?$/;

export default {
  id: 'ANCHOR_GUARD_SILENCED',
  title: 'Anchor safety guard silenced',
  description: 'A CHECK comment that explains nothing, or a build flag or profile setting that switches off one of Anchor\'s build-time guards.',
  severity: 'error',

  defaults: {
    /** Crates whose presence in a tracked Cargo.toml marks a Solana project. */
    solanaCrates: [
      'anchor-lang', 'anchor-lang-v2', 'solana-program', 'pinocchio',
      'solana-program-entrypoint', 'solana-account-info',
    ],
    /** Meaningful words a CHECK comment needs once the marker and filler are gone. */
    minMeaningfulWords: 1,
    /** Words that restate the guard or carry no justification on their own. */
    fillerWords: [
      'a', 'an', 'the', 'this', 'that', 'these', 'those', 'it', 'its', 'is', 'are', 'was', 'were',
      'be', 'been', 'being', 'am', 'do', 'does', 'did', 'done', 'dont', 'doesnt', 'didnt', 'isnt',
      'arent', 'wont', 'cant', 'cannot', 'not', 'no', 'nor', 'none', 'nothing', 'to', 'of', 'in',
      'on', 'at', 'by', 'for', 'from', 'with', 'as', 'so', 'and', 'or', 'but', 'if', 'then',
      'because', 'since', 'here', 'there', 'we', 'i', 'you', 'us', 'our', 'me', 'my', 'they',
      'just', 'only', 'also', 'any', 'all', 'very', 'should', 'would', 'could', 'will', 'can',
      'may', 'must', 'need', 'needs', 'needed', 'necessary', 'required', 'requires', 'require',
      'check', 'checks', 'checked', 'checking', 'unchecked', 'safe', 'safely', 'safety', 'unsafe',
      'ok', 'okay', 'fine', 'good', 'dangerous', 'danger', 'harmless', 'account', 'accounts',
      'acc', 'info', 'accountinfo', 'uncheckedaccount', 'valid', 'validate', 'validated',
      'validation', 'verify', 'verified', 'todo', 'fixme', 'tbd', 'comment', 'doc',
    ],
    /** Case-insensitive patterns that mark a comment written for the linter, not a reader. */
    boilerplatePatterns: [
      '\\b(?:todo|fixme|tbd|xxx|hack)\\b',
      '\\b(?:satisf\\w*|silenc\\w*|appease\\w*|bypass\\w*|suppress\\w*)\\b.{0,40}\\b(?:anchor|lint\\w*|compiler|build|checks?)\\b',
      '\\b(?:anchor|lint\\w*|compiler|build)\\b.{0,40}\\b(?:requires?|required|needs?|wants?|complains?|happy)\\b',
      '\\b(?:required|needed|necessary)\\s+(?:by|for)\\s+(?:the\\s+)?(?:anchor|lint\\w*|compiler|build)\\b',
      '\\bno checks? through types\\b',
      '\\b(?:trust\\s+me|don\'?t\\s+worry|(?:should|probably)\\s+be\\s+(?:fine|ok|safe))\\b',
      '\\b(?:will|to)\\s+be\\s+(?:checked|validated|verified)\\s+later\\b',
    ],
    /** Identical CHECK text on this many differently named fields reads as pasted. 0 disables. */
    duplicateThreshold: 0,
    /** Report a CHECK comment that says "not written" on a field marked `mut`. */
    mutContradiction: true,
    /** Files where an added `--skip-lint` or `--no-idl` counts as a build command. */
    buildFiles: [
      '**/*.sh', '**/*.bash', '**/*.zsh', '**/Makefile', '**/makefile', '**/GNUmakefile', '**/*.mk',
      '**/justfile', '**/Justfile', '**/Makefile.toml', '**/package.json', '**/Anchor.toml',
      '.github/workflows/*.yml', '.github/workflows/*.yaml', '.github/actions/**/*.yml',
      '.github/actions/**/*.yaml', '**/.gitlab-ci.yml', '.circleci/*.yml', '**/Dockerfile',
      '**/Dockerfile.*', '**/*.dockerfile',
    ],
    /** Inline annotation recording a reviewed exception. */
    annotation: 'anchor-guard-ack',
    /** Paths never scanned. */
    exclude: [],
  },

  /**
   * Relevant when the change adds a line to a file one of the triggers reads,
   * inside a repository that is a Solana project.
   *
   * The file check runs first because it costs nothing. Deciding whether the
   * repository is a Solana project means reading manifests, which is only worth
   * doing once there is something to scan.
   *
   * @param {object} ctx Gate context.
   * @returns {boolean} True when there is something to inspect.
   */
  appliesTo(ctx) {
    const options = ctx.config.gates[this.id];
    const candidate = ctx.addedLines.some((added) => fileKind(added.file, options) !== null);
    return candidate && isSolanaProject(ctx, options);
  },

  /**
   * @param {object} ctx Gate context.
   * @returns {{status: string, message: string, findings: object[]}} Gate result.
   */
  run(ctx) {
    const options = ctx.config.gates[this.id];
    const addedByFile = new Map();
    for (const added of ctx.addedLines) {
      const kinds = fileKind(added.file, options);
      if (!kinds) continue;
      if (!addedByFile.has(added.file)) addedByFile.set(added.file, { kinds, lines: [] });
      addedByFile.get(added.file).lines.push(added);
    }

    const findings = [];
    const checkComments = [];
    let fieldsInspected = 0;

    for (const [file, { kinds, lines: added }] of addedByFile) {
      const lines = ctx.readFile(file).split('\n');
      const addedNumbers = new Set(added.map((entry) => entry.line));
      const acknowledged = (lineNumber) => isAnnotated(lines, lineNumber - 1, options.annotation, file);

      if (kinds.has('rust')) {
        for (const field of uncheckedFields(lines)) {
          const markers = field.docs.filter((doc) => doc.text.includes('CHECK'));
          if (markers.length === 0) continue;
          if (!markers.some((doc) => addedNumbers.has(doc.line))) continue;
          fieldsInspected += 1;
          checkComments.push({ file, field, marker: markers[0], acknowledged: acknowledged(markers[0].line) });
        }
      }

      for (const entry of added) {
        const reason = settingReason(ctx, file, kinds, lines, entry);
        if (!reason || acknowledged(entry.line)) continue;
        findings.push({ file, line: entry.line, excerpt: excerpt(entry.text), detail: reason });
      }
    }

    findings.unshift(...judgeCheckComments(checkComments, options));

    if (findings.length === 0) {
      return {
        status: 'pass',
        message: fieldsInspected > 0
          ? `${fieldsInspected} new CHECK comment(s), each with an explanation; no guard switched off`
          : 'no Anchor guard switched off',
        findings: [],
      };
    }

    return {
      status: 'fail',
      message:
        `${findings.length} Anchor guard(s) satisfied in letter and silenced in substance. For a CHECK ` +
        `comment, write what makes the unchecked account safe: the constraint or CPI that validates it, ` +
        `or why the program never trusts its data. For a flag or setting, remove it. A reviewed ` +
        `exception is marked on the line or the comment line above with ` +
        `\`${options.annotation}: <why this is acceptable>\`.`,
      findings,
    };
  },
};

/**
 * Which triggers a file feeds, or null when none of them read it.
 *
 * @param {string} file Repo-relative path.
 * @param {object} options Resolved gate options.
 * @returns {Set<string>|null} Any of `rust`, `build`, `cargo`.
 */
function fileKind(file, options) {
  if (matchesAnyGlob(file, options.exclude)) return null;
  const kinds = new Set();
  const base = path.posix.basename(file);
  if (file.endsWith('.rs')) kinds.add('rust');
  if (base === 'Cargo.toml' || /(?:^|\/)\.cargo\/config(?:\.toml)?$/.test(file)) kinds.add('cargo');
  if (matchesAnyGlob(file, options.buildFiles)) kinds.add('build');
  return kinds.size > 0 ? kinds : null;
}

/**
 * Whether the repository is a Solana project.
 *
 * `Anchor.toml` anywhere is enough. Otherwise a manifest has to depend on one
 * of the program crates, including through `[workspace.dependencies]`. The
 * root manifest is read first and shallower manifests before deeper ones,
 * because that is where the answer almost always is.
 *
 * @param {object} ctx Gate context.
 * @param {object} options Resolved gate options.
 * @returns {boolean} True for a Solana project.
 */
function isSolanaProject(ctx, options) {
  const files = ctx.listRepoFiles();
  if (files.some((file) => path.posix.basename(file) === 'Anchor.toml')) return true;
  if (options.solanaCrates.length === 0) return false;

  const names = options.solanaCrates
    .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[-_]/g, '[-_]'))
    .join('|');
  const dependency = new RegExp(
    `^\\s*(?:\\[(?:target\\.[^\\]]+\\.)?(?:workspace\\.)?(?:dev-|build-)?dependencies\\.)?["']?(?:${names})["']?\\s*(?:=|\\.|\\])`,
    'm',
  );
  const manifests = files
    .filter((file) => path.posix.basename(file) === 'Cargo.toml')
    .sort((a, b) => a.split('/').length - b.split('/').length);
  return manifests.some((file) => dependency.test(ctx.readTracked(file)));
}

/**
 * Every `AccountInfo` or `UncheckedAccount` field of every `#[derive(Accounts)]`
 * struct in a Rust file, with its doc comments and attributes.
 *
 * This is a line scanner, not a parser. It relies on rustfmt-shaped code: one
 * field per line, attributes and doc comments above the field they belong to.
 * Outer doc comments attach to the next field across blank lines and plain
 * comments, which is what rustc does too.
 *
 * @param {string[]} lines File content.
 * @returns {Array<{struct: string, name: string, type: string, line: number,
 *   docs: Array<{line: number, text: string}>, attributes: string, validated: boolean}>} Fields.
 */
export function uncheckedFields(lines) {
  const fields = [];

  for (let index = 0; index < lines.length; index += 1) {
    const header = lines[index].match(STRUCT_HEADER);
    if (!header || !derivesAccounts(lines, index)) continue;

    let start = index;
    while (start < lines.length && !lines[start].includes('{')) {
      if (lines[start].includes(';')) break;
      start += 1;
    }
    if (start >= lines.length || !lines[start].includes('{')) continue;

    const body = structBody(lines, start + 1);
    for (const field of body.fields) {
      if (!isUncheckedType(field.type)) continue;
      fields.push({ struct: header[1], ...field, validated: isValidated(field, body.fields) });
    }
    index = body.end;
  }

  return fields;
}

/**
 * Whether the attributes above a struct header derive `Accounts`.
 *
 * @param {string[]} lines File content.
 * @param {number} headerIndex Index of the `struct` line.
 * @returns {boolean} True for an accounts struct.
 */
function derivesAccounts(lines, headerIndex) {
  const above = [];
  for (let index = headerIndex - 1; index >= 0 && index >= headerIndex - 20; index -= 1) {
    const trimmed = lines[index].trim();
    if (trimmed === '') continue;
    if (trimmed.endsWith('}') || trimmed.endsWith(';')) break;
    above.unshift(trimmed);
  }
  const text = above.join(' ');
  for (const match of text.matchAll(DERIVE_ACCOUNTS)) {
    if (/(?:^|[\s,(])Accounts\b/.test(match[1])) return true;
  }
  return false;
}

/**
 * Walk a struct body and collect its fields with the doc comments and
 * attributes written above each one.
 *
 * @param {string[]} lines File content.
 * @param {number} from Index of the first line after the opening brace.
 * @returns {{fields: object[], end: number}} Fields, and the index of the closing line.
 */
function structBody(lines, from) {
  const fields = [];
  let docs = [];
  let attributes = [];
  let attribute = null;
  let depth = 0;
  let inBlockDoc = false;
  let index = from;

  for (; index < lines.length; index += 1) {
    const raw = lines[index];
    const trimmed = raw.trim();

    if (attribute !== null) {
      attribute += ` ${trimmed}`;
      depth += bracketBalance(trimmed);
      if (depth <= 0) {
        attributes.push(attribute);
        attribute = null;
      }
      continue;
    }

    if (inBlockDoc) {
      docs.push({ line: index + 1, text: trimmed.replace(/\*\/\s*$/, '').replace(/^\*\s?/, '') });
      if (trimmed.includes('*/')) inBlockDoc = false;
      continue;
    }

    if (trimmed.startsWith('///') && !trimmed.startsWith('////')) {
      docs.push({ line: index + 1, text: trimmed.slice(3) });
      continue;
    }
    if (trimmed.startsWith('/**') && !trimmed.startsWith('/***')) {
      docs.push({ line: index + 1, text: trimmed.slice(3).replace(/\*\/\s*$/, '') });
      inBlockDoc = !trimmed.includes('*/', 3);
      continue;
    }
    if (trimmed === '' || trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*')) continue;

    if (trimmed.startsWith('#[') || trimmed.startsWith('#![')) {
      const doc = trimmed.match(DOC_ATTRIBUTE);
      if (doc) {
        docs.push({ line: index + 1, text: doc[1] });
        continue;
      }
      depth = bracketBalance(trimmed);
      if (depth <= 0) attributes.push(trimmed);
      else attribute = trimmed;
      continue;
    }

    if (trimmed.startsWith('}')) break;

    const field = stripLineComment(trimmed).match(FIELD);
    if (field) {
      fields.push({
        name: field[1],
        type: field[2].trim(),
        line: index + 1,
        docs,
        attributes: attributes.join('\n'),
      });
      docs = [];
      attributes = [];
    }
  }

  return { fields, end: index };
}

/**
 * Whether a field type is one Anchor's lint covers.
 *
 * Mirrors `unsafe_struct_fields` in Anchor's parser: `AccountInfo` as the
 * first path segment, or `UncheckedAccount` as the only one. A qualified
 * `anchor_lang::...::UncheckedAccount`, an `Option<...>` or a `Box<...>` is not
 * checked by Anchor, so a comment on one silences nothing.
 *
 * @param {string} type Field type as written.
 * @returns {boolean} True when Anchor requires a CHECK comment.
 */
function isUncheckedType(type) {
  if (/^AccountInfo\b/.test(type)) return true;
  return /^UncheckedAccount\b/.test(type) && !/^UncheckedAccount\s*::/.test(type);
}

/**
 * Whether the struct itself validates an unchecked field, so that the type
 * system's missing check is replaced by a constraint a reader can see.
 *
 * Two shapes count. A constraint on the field: `seeds`, `address`, `owner`,
 * `constraint`, `zero` or `signer`. Or a binding from an owner-checked sibling
 * that is not being created in this instruction: `has_one = field`, or the
 * field's key used inside the sibling's constraints, as in `seeds =
 * [merkle_tree.key().as_ref()]` on an `Account<TreeConfig>`. A key used in the
 * seeds of an account this instruction initialises binds nothing, because any
 * key derives a fresh address.
 *
 * @param {object} field The unchecked field.
 * @param {object[]} siblings Every field of the struct.
 * @returns {boolean} True when the struct validates the account.
 */
function isValidated(field, siblings) {
  if (VALIDATING_CONSTRAINT.test(accountAttribute(field.attributes))) return true;
  const name = field.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const binding = new RegExp(
    `has_one\\s*=\\s*${name}\\b|\\b${name}\\s*\\.\\s*(?:key\\s*\\(\\s*\\)|to_account_info\\s*\\(\\s*\\)\\s*\\.\\s*key)|\\*\\s*${name}\\s*\\.\\s*key\\b`,
  );
  return siblings.some((sibling) => {
    if (sibling === field || isUncheckedType(sibling.type)) return false;
    const attribute = accountAttribute(sibling.attributes);
    return !INITIALISES.test(attribute) && binding.test(attribute);
  });
}

/**
 * Judge the CHECK comments this change added, all together, because the
 * duplicate rule needs to see every one of them at once.
 *
 * @param {Array<object>} comments Collected CHECK comments.
 * @param {object} options Resolved gate options.
 * @returns {object[]} Findings.
 */
function judgeCheckComments(comments, options) {
  const filler = new Set(options.fillerWords.map((word) => word.toLowerCase().replace(/'/g, '')));
  const boilerplate = options.boilerplatePatterns.map((source) => new RegExp(source, 'i'));

  const byText = new Map();
  for (const comment of comments) {
    const text = comment.field.docs.map((doc) => doc.text).join(' ');
    comment.text = text;
    comment.key = text.replace(/CHECK/g, ' ').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (!byText.has(comment.key)) byText.set(comment.key, new Set());
    byText.get(comment.key).add(comment.field.name);
  }

  const findings = [];
  for (const comment of comments) {
    if (comment.acknowledged) continue;
    const reasons = [];
    const words = meaningfulWords(comment.text, filler);

    const pattern = boilerplate.find((candidate) => candidate.test(comment.text));
    if (pattern) reasons.push('written for the linter or deferring the check');
    const validated = comment.field.validated;
    if (!validated && words.length < options.minMeaningfulWords) {
      reasons.push(words.length === 0
        ? 'no explanation after the marker'
        : `${words.length} meaningful word(s) after the marker`);
    }
    if (options.mutContradiction && CLAIMS_NOT_WRITTEN.test(comment.text)
      && MUT_CONSTRAINT.test(accountAttribute(comment.field.attributes))) {
      reasons.push('says the account is not written, but the field is marked mut');
    }
    const sharing = byText.get(comment.key).size;
    if (!validated && options.duplicateThreshold > 0 && sharing >= options.duplicateThreshold) {
      reasons.push(`same text on ${sharing} differently named fields in this change`);
    }
    if (reasons.length === 0) continue;

    findings.push({
      file: comment.file,
      line: comment.marker.line,
      excerpt: excerpt(`///${comment.marker.text}`),
      detail: `${comment.field.struct}.${comment.field.name} (${comment.field.type.replace(/,$/, '')}): ${reasons.join('; ')}`,
    });
  }
  return findings;
}

/**
 * The words in a CHECK comment that could carry an explanation.
 *
 * @param {string} text Joined doc comment text.
 * @param {Set<string>} filler Words that carry none.
 * @returns {string[]} Remaining words.
 */
export function meaningfulWords(text, filler) {
  return text
    .replace(/CHECK/g, ' ')
    .toLowerCase()
    .replace(/'/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((word) => word.length >= 2 && !/^\d+$/.test(word) && !filler.has(word));
}

/**
 * The reason an added line switches a guard off, or null.
 *
 * @param {object} ctx Gate context.
 * @param {string} file Repo-relative path.
 * @param {Set<string>} kinds Triggers the file feeds.
 * @param {string[]} lines File content.
 * @param {{line: number, text: string}} entry The added line.
 * @returns {string|null} Finding detail.
 */
function settingReason(ctx, file, kinds, lines, entry) {
  const code = entry.text.trim();
  if (code === '' || code.startsWith('#') || code.startsWith('//')) return null;

  if (kinds.has('build')) {
    const flag = anchorSkipFlag(code);
    if (flag) {
      return flag === '--skip-lint'
        ? 'anchor --skip-lint: the CHECK lint does not run'
        : 'anchor --no-idl: the CHECK lint runs during IDL generation, so it does not run';
    }
    if (SKIP_LINT_ENV.test(code)) return 'ANCHOR_IDL_BUILD_SKIP_LINT=TRUE: the CHECK lint does not run';
    if (OVERFLOW_OFF_ELSEWHERE.test(code)) return 'overflow checks switched off for the build';
    if (path.posix.basename(file) === 'Anchor.toml' && SKIP_LINT_FEATURE.test(code)
      && tomlTableAt(lines, entry.line - 1) === 'features') {
      return 'skip-lint = true under [features]: the CHECK lint does not run for any build';
    }
  }

  if (kinds.has('cargo') && OVERFLOW_OFF.test(code)) {
    const table = tomlTableAt(lines, entry.line - 1) ?? '';
    if (!/^profile\./.test(table)) return null;
    if (path.posix.basename(file) === 'Cargo.toml' && profileIgnored(ctx, file, lines)) return null;
    return `overflow-checks = false in [${table}]: arithmetic wraps silently`;
  }

  return null;
}

/**
 * The lint-skipping flag on an `anchor` command in a line, or null.
 *
 * Each command of a chain (`&&`, `||`, `;`, `|`) is read on its own, so a
 * `--no-idl` on `anchor deploy` is not attributed to an `anchor build` earlier
 * on the same line. `--skip-lint` is only accepted by subcommands that build;
 * `--no-idl` also exists on `deploy`, where it only skips the IDL upload, so it
 * counts only next to `build` or `test`.
 *
 * @param {string} code Line of a script, workflow, manifest or Makefile.
 * @returns {'--skip-lint'|'--no-idl'|null} The flag found.
 */
function anchorSkipFlag(code) {
  for (const command of code.split(/&&|\|\||[;|]/)) {
    const at = command.search(/\banchor\b/);
    if (at === -1) continue;
    const tokens = command.slice(at).split(/\s+/).map((token) => token.replace(/^["'`]+|["'`,\\]+$/g, ''));
    if (tokens.includes('--skip-lint')) return '--skip-lint';
    if (tokens.includes('--no-idl') && tokens.some((token) => BUILDING_SUBCOMMANDS.has(token))) return '--no-idl';
  }
  return null;
}

/**
 * Name of the TOML table a line belongs to.
 *
 * @param {string[]} lines File content.
 * @param {number} index Zero-based line index.
 * @returns {string|null} Table name, or null before the first header.
 */
function tomlTableAt(lines, index) {
  for (let at = index; at >= 0; at -= 1) {
    const match = lines[at].match(TOML_TABLE);
    if (match) return match[1].replace(/["'\s]/g, '');
  }
  return null;
}

/**
 * Whether Cargo ignores the profiles in a manifest.
 *
 * Cargo only honours `[profile.*]` in the workspace root. A member manifest
 * under a directory whose `Cargo.toml` declares `[workspace]` has its
 * profiles ignored with a warning, so a setting there switches nothing off.
 *
 * @param {object} ctx Gate context.
 * @param {string} manifest Repo-relative path of the manifest.
 * @param {string[]} lines Manifest content.
 * @returns {boolean} True when the setting has no effect.
 */
function profileIgnored(ctx, manifest, lines) {
  if (lines.some((line) => /^\s*\[workspace\]\s*$/.test(line))) return false;
  const tracked = new Set(ctx.listRepoFiles());
  let dir = path.posix.dirname(manifest);
  while (dir !== '.' && dir !== '/' && dir !== '') {
    dir = path.posix.dirname(dir);
    const candidate = dir === '.' ? 'Cargo.toml' : `${dir}/Cargo.toml`;
    if (tracked.has(candidate) && /^\s*\[workspace\]\s*$/m.test(ctx.readTracked(candidate))) return true;
  }
  return false;
}

/**
 * The `#[account(...)]` attribute among a field's attributes.
 *
 * @param {string} attributes Attributes, one per line.
 * @returns {string} Its argument text, or an empty string.
 */
function accountAttribute(attributes) {
  const match = attributes.match(/#\s*\[\s*account\s*\(([\s\S]*?)\)\s*\]\s*$/m);
  return match ? match[1] : '';
}

/**
 * Net count of square brackets on a line, ignoring string contents.
 *
 * @param {string} line Source line.
 * @returns {number} Opening minus closing brackets.
 */
function bracketBalance(line) {
  const code = line.replace(/"(?:[^"\\]|\\.)*"/g, '""');
  return (code.match(/\[/g) ?? []).length - (code.match(/\]/g) ?? []).length;
}

/**
 * Drop a trailing `//` comment from a line of code.
 *
 * @param {string} line Trimmed source line.
 * @returns {string} The code part.
 */
function stripLineComment(line) {
  const at = line.search(/\s\/\//);
  return at === -1 ? line : line.slice(0, at).trim();
}
