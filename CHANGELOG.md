# Changelog

All notable changes to this project are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and
this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Within a major version, two things are treated as public API and will not break
without a major bump: the `--json` output shape, and the gate contract
(`id`, `title`, `description`, `severity`, `defaults`, `appliesTo`, `run`).

## [0.2.0] - 2026-12-16

Published on GitHub; the npm registry still serves 0.1.0 until this version is
released there.

### Changed

- **Evidence files are bound to the change they describe.** A file in an
  evidence directory now counts for `SMOKE_EVIDENCE` and `DELIVERED_LOCK` only
  when it carries a `change-fingerprint:` line equal to the fingerprint of the
  change being judged. Before, any file in the directory counted for every later
  change, so evidence left over from one commit could vouch for an unrelated
  one, and it did, more than once, in day-to-day use. Evidence written in the
  commit message is unaffected. Files that are found but not bound are named in
  the failure message, with the reason and the command that binds them.
  **Upgrade note:** stamp existing evidence files, or move the block into the
  commit message.
- `PROJECT_TESTS` no longer runs the suite when every changed path is
  documentation (`docsOnlyPaths`, Markdown, reStructuredText, AsciiDoc and
  licence files by default). A lockfile or any other path in the change keeps
  the suite running, even when the ignore list hides it from the other gates.
  Set `docsOnlyPaths` to `[]` to run the suite on every change.
- `PROJECT_TESTS` writes the suite's output to a private log file instead of a
  memory buffer, and reports how the run ended: the exit status, the signal
  that killed it, or the timeout. The log is deleted when the suite passes and
  kept, with its path in the message, when it does not.
- `--help` describes `--verbose` as what it does: it stops greying out the
  passing and skipped gates, whose messages are always printed.

### Added

- `--fingerprint` prints the `change-fingerprint:` line for the staged change,
  or for `--commit <ref>`, ready to append to an evidence file.
- `computeChangeFingerprint`, `readFingerprintStamps`, `bindingProblem`,
  `isEvidencePath` and `FINGERPRINT_FIELD` in the programmatic API, and
  `allChangedPaths`, `judgedChangeIsCheckedOut`, `changeFingerprint()` and
  `ignoredEvidence()` in the gate context.

### Fixed

- `gates.PROJECT_TESTS.command` in `.agentgatesrc.json` was rejected as the
  wrong type ("must be a object"), because its default is `null`; the only test
  command that worked was the `npm test` script. It now takes a string, or
  `null` to fall back to `npm test` again.
- `PROJECT_TESTS` no longer runs the suite when the commit being judged is not
  the one checked out, as in `--commit HEAD~3` during an audit. It used to test
  the files on disk and report the result as that commit's; it now skips and
  says why. **Upgrade note:** a CI job that judges a pull request's head commit
  while GitHub checks out the merge commit now skips the suite. Check out the
  judged commit (`ref:` in `actions/checkout`), as the README's example does.
- A passing suite that printed more than about one megabyte of output was
  reported as a failure, because the output buffer overflowed.
- `npm run test:coverage` called Vitest, which is not a dependency of this
  package; it now uses the coverage report built into Node's test runner.
- The release date of 0.1.0 in this file.

## [0.1.0] - 2026-08-28

First release.

### Added

- Twelve stack-agnostic gates, each individually enable-able, configurable and
  severity-adjustable:
  - `TODO_DENSITY`, unannotated deferral markers in added lines.
  - `DEBUG_RESIDUE`, print, log and breakpoint calls in changed production
    source, with per-language rules and entry-point suppression.
  - `SKIPPED_TESTS`, skip, todo and focus markers across common frameworks.
  - `SECRET_SHAPED_LITERAL`, issuer-prefixed tokens and credential-shaped
    assignments, with placeholder filtering and masked reporting.
  - `COMMIT_SIZE`, oversized changes with no stated reason.
  - `PLAN_DELIVERABLES`, open items in a referenced plan the commit never
    accounts for.
  - `TEST_FOR_NEW_LOGIC`, new branching modules no test exercises.
  - `DROP_IMPACT`, deleted paths and symbols that surviving code still
    references, with resolved import specifiers and moved-symbol suppression.
  - `EPHEMERAL_LIFECYCLE`, new tables with an expiry column and no index,
    cleanup or retention policy.
  - `SMOKE_EVIDENCE`, user-facing changes with no record of the feature being
    exercised.
  - `DELIVERED_LOCK`, release claims with no runtime observation behind them.
  - `PROJECT_TESTS`, the project's own suite, with environment-shaped skip
    reasons rejected.
- Command line with `--list`, `--json`, `--gate`, `--staged`, `--commit`,
  `--message-file`, `--strict`, `--verbose`, `--config`, `--cwd` and
  `--no-color`.
- `--install-hooks`, writing a `commit-msg` hook that respects `core.hooksPath`
  and refuses to overwrite a hook it did not write.
- `--init`, writing a starter `.agentgatesrc.json`.
- Strict configuration validation: unknown gate ids, unknown option names and
  wrong types are hard errors rather than silent no-ops.
- Documented escape hatch, `agent-code-gates-skip: <GATE_ID> <reason>`, limited
  to one gate per commit and reported in every output format.
- Programmatic API, including support for passing custom gates to `runGates`.
- Zero runtime dependencies; tests run on `node --test` with no dev
  dependencies.

[0.2.0]: https://github.com/danilolapegna/agent-code-gates/compare/v0.1.0...main
[0.1.0]: https://github.com/danilolapegna/agent-code-gates/releases/tag/v0.1.0
