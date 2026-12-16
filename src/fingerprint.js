/**
 * Change fingerprints: binding an evidence file to the change it describes.
 *
 * An evidence file is just a file. Once committed it stays in the tree, and a
 * gate that accepts "any evidence file in the directory" keeps accepting it for
 * every later change, including changes it says nothing about. This is not a
 * hypothetical: a smoke-evidence file left over from one commit can satisfy the
 * gate on unrelated user-facing changes for weeks, and it looks exactly like a
 * fresh one.
 *
 * The fingerprint closes that gap. It is a SHA-256 over the parent commit and,
 * for every changed path outside the evidence directories, its status, mode and
 * blob id. The same value comes out for a staged change (read from the index)
 * and for the finished commit (read from its tree), so a file stamped just
 * before committing still counts when CI judges the commit, and stops counting
 * at the next change.
 *
 * Evidence directories are left out of the fingerprint on purpose: stamping a
 * file and then staging it must not move the value it was stamped with.
 *
 * @module fingerprint
 */

import { createHash } from 'node:crypto';
import { git } from './git.js';
import { readSection } from './text.js';

/** Field an evidence file carries to declare which change it describes. */
export const FINGERPRINT_FIELD = 'change-fingerprint';

/** Version tag hashed into every fingerprint, so a future format cannot collide. */
const FORMAT = 'agent-code-gates/change-fingerprint/1';

/** Flags that keep raw diff output identical whatever the user's git config says. */
const RAW_DIFF = ['--raw', '--no-abbrev', '--no-renames', '--no-color', '--no-ext-diff', '-z'];

/**
 * Normalise an evidence directory entry into a path prefix.
 *
 * @param {string} dir Directory as written in the configuration.
 * @returns {string} Prefix ending in `/`, or an empty string for the root.
 */
function directoryPrefix(dir) {
  const trimmed = String(dir).replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/\/+$/, '');
  return trimmed === '' || trimmed === '.' ? '' : `${trimmed}/`;
}

/**
 * Whether a path lives inside one of the evidence directories.
 *
 * @param {string} filePath Repo-relative path.
 * @param {string[]} evidenceDirs Configured evidence directories.
 * @returns {boolean} True when the path is evidence rather than change content.
 */
export function isEvidencePath(filePath, evidenceDirs = []) {
  return evidenceDirs
    .map(directoryPrefix)
    .some((prefix) => prefix !== '' && filePath.startsWith(prefix));
}

/**
 * Parse `git diff --raw -z` output into entries.
 *
 * @param {string} output Raw, NUL-separated diff output.
 * @returns {Array<{path: string, mode: string, blob: string, status: string}>} Entries.
 */
export function parseRawDiff(output) {
  const tokens = output.split('\0');
  const entries = [];
  for (let i = 0; i + 1 < tokens.length; i += 2) {
    const header = tokens[i];
    if (!header.startsWith(':')) break;
    const [, mode, , blob, status] = header.slice(1).split(' ');
    entries.push({ path: tokens[i + 1], mode, blob, status: status.charAt(0) });
  }
  return entries;
}

/**
 * Read the base commit and the raw entries for the change being judged.
 *
 * Staged mode compares the index with `HEAD`, or with nothing at all before the
 * first commit. Commit mode compares the commit with its first parent, which is
 * also what a merge commit is measured against, or shows a root commit whole.
 *
 * @param {string} root Repository root.
 * @param {'staged'|'commit'} mode Evaluation mode.
 * @param {string} ref Revision, used in commit mode.
 * @returns {{base: string|null, entries: Array<object>}} Base commit and entries.
 */
function readChange(root, mode, ref) {
  if (mode === 'staged') {
    const base = tryRevParse(root, 'HEAD');
    return { base, entries: parseRawDiff(git(root, ['diff', '--cached', ...RAW_DIFF])) };
  }
  const commit = git(root, ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`]);
  const base = tryRevParse(root, `${commit}^1`);
  const output = base
    ? git(root, ['diff', ...RAW_DIFF, base, commit])
    : git(root, ['show', '--format=', ...RAW_DIFF, commit]);
  return { base, entries: parseRawDiff(output) };
}

/**
 * Resolve a revision to a full commit id, or null when it does not exist.
 *
 * @param {string} root Repository root.
 * @param {string} rev Revision.
 * @returns {string|null} Commit id.
 */
function tryRevParse(root, rev) {
  try {
    return git(root, ['rev-parse', '--verify', '-q', '--end-of-options', `${rev}^{commit}`]) || null;
  } catch {
    return null;
  }
}

/**
 * Compute the fingerprint of a change.
 *
 * @param {object} options Inputs.
 * @param {string} options.root Repository root.
 * @param {'staged'|'commit'} [options.mode='staged'] What to fingerprint.
 * @param {string} [options.ref='HEAD'] Revision, in commit mode.
 * @param {string[]} [options.evidenceDirs=[]] Directories left out of the value.
 * @returns {{value: string, base: string|null, files: string[]}} The fingerprint,
 *   the base commit it is anchored to, and the paths it binds.
 * @throws {import('./git.js').GitError} When git cannot describe the change.
 */
export function computeChangeFingerprint({ root, mode = 'staged', ref = 'HEAD', evidenceDirs = [] }) {
  const { base, entries } = readChange(root, mode, ref);
  const bound = entries
    .filter((entry) => !isEvidencePath(entry.path, evidenceDirs))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const canonical = [
    FORMAT,
    `base ${base ?? 'none'}`,
    ...bound.map((entry) => `${entry.status}\t${entry.mode}\t${entry.blob}\t${entry.path}`),
  ].join('\n');
  return {
    value: createHash('sha256').update(canonical).digest('hex'),
    base,
    files: bound.map((entry) => entry.path),
  };
}

/**
 * Read the fingerprint stamps an evidence document carries.
 *
 * Accepts the field with an optional list bullet, the way people write the
 * other evidence fields. Only horizontal whitespace separates the key from the
 * value, so an empty value can never borrow the next line.
 *
 * @param {string} text Evidence document.
 * @returns {string[]} Every stamped value, lower-cased, in order.
 */
export function readFingerprintStamps(text) {
  const pattern = new RegExp(`^[ \\t]*(?:[-*+][ \\t]*)?${FINGERPRINT_FIELD}[ \\t]*:[ \\t]*(.*?)[ \\t\\r]*$`, 'gim');
  return [...String(text ?? '').matchAll(pattern)].map((match) => match[1].toLowerCase());
}

/**
 * Decide whether an evidence document is bound to the current change.
 *
 * Fails closed: a missing, duplicated, malformed or different stamp all mean
 * "this file does not describe the change in front of us".
 *
 * @param {string} text Evidence document.
 * @param {string|null} current Fingerprint of the change, or null if it could not be computed.
 * @returns {string|null} Why the document is not bound, or null when it is.
 */
export function bindingProblem(text, current) {
  const stamps = readFingerprintStamps(text);
  if (stamps.length === 0) {
    return `it has no "${FINGERPRINT_FIELD}:" line, so nothing ties it to this change`;
  }
  if (stamps.length > 1) {
    return `it has ${stamps.length} "${FINGERPRINT_FIELD}:" lines; keep exactly one`;
  }
  if (!/^[0-9a-f]{64}$/.test(stamps[0])) {
    return `its "${FINGERPRINT_FIELD}:" value is not a 64-character hex digest`;
  }
  if (current === null) {
    return 'the change could not be fingerprinted, so no file can be bound to it';
  }
  if (stamps[0] !== current) {
    return 'it was stamped for a different change (files changed after the stamp, the parent commit moved, '
      + 'or the file is left over from an earlier commit)';
  }
  return null;
}

/**
 * Explain the evidence files a gate found but could not use.
 *
 * A gate that reports "no evidence" while a file with the right heading sits in
 * the evidence directory sends people looking for a bug in the tool. Saying
 * which file was set aside, why, and how to bind it turns that into a one-line
 * fix.
 *
 * @param {object} ctx Gate context.
 * @param {string} heading Heading the gate looks for, without leading hashes.
 * @returns {string} A paragraph to append to a failure message, or an empty string.
 */
export function describeUnboundEvidence(ctx, heading) {
  const relevant = (typeof ctx.ignoredEvidence === 'function' ? ctx.ignoredEvidence() : [])
    .filter((entry) => readSection(entry.text, heading) !== null);
  if (relevant.length === 0) return '';
  const lines = relevant.map((entry) => `  ${entry.source}: ${entry.reason}.`);
  const [first] = relevant;
  // Appending a second stamp to a file that already has one would only trade
  // this refusal for the "keep exactly one" refusal, so say which line goes.
  const advice = readFingerprintStamps(first.text).length > 0
    ? `If ${first.source} does describe this change, delete its "${FINGERPRINT_FIELD}:" line, `
      + 'then stamp it after `git add` and stage it again:\n'
      + `  npx agent-code-gates --fingerprint >> ${first.source}\n`
      + 'If it belongs to an earlier commit, leave it as it is and write a new file for this change.'
    : `If ${first.source} does describe this change, stamp it after \`git add\` and stage it again:\n`
      + `  npx agent-code-gates --fingerprint >> ${first.source}`;
  return (
    `\nNot used, because ${relevant.length === 1 ? 'it is' : 'they are'} not bound to this change:\n`
    + `${lines.join('\n')}\n${advice}`
  );
}
