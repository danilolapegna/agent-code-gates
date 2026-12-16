/**
 * PROJECT_TESTS: the project's own suite, actually run.
 *
 * Every other gate here is a cheap structural check. None of them replaces the
 * tests the team already wrote, so this gate runs them and refuses one specific
 * excuse.
 *
 * The excuse is this: "the test runner would not start, so the tests were
 * skipped." That sentence describes an environment that is broken, and an
 * environment that is broken is a bug with a fix, usually a one-line one. It is
 * never a property of the change being committed. Left unchallenged it becomes
 * the default: the suite stops running, stays green in everyone's memory, and
 * nobody notices for weeks.
 *
 * So the skip directive is honoured for reasons of *scope* ("documentation
 * only", "no executable code here") and rejected for reasons of *environment*
 * ("cannot boot", "module not found", "runner missing"). This is the one gate
 * that inspects its own skip directive instead of letting the runner apply it.
 *
 * @module gates/project-tests
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { matchesAnyGlob } from '../glob.js';

/**
 * The environment the suite deserves: the caller's, minus git's hook handoff.
 *
 * When this gate runs from a pre-commit hook, git exports GIT_DIR, GIT_INDEX_FILE,
 * GIT_WORK_TREE and GIT_PREFIX. A suite that shells out to git (`git init` in a
 * fixture, a temp repo per case) then has every one of those calls silently
 * redirected at the repository being committed to, and fails for a reason that has
 * nothing to do with the change under test. The suite must start where a developer
 * starts it: from a terminal, with no repository already chosen for it.
 */
function gitFreeEnv() {
  return Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')),
  );
}

/** Skip reasons that describe a broken environment rather than an irrelevant suite. */
const ENVIRONMENT_EXCUSE = /\b(?:can(?:no|')?t\s+(?:boot|run|start)|could\s?n[o']t\s+(?:boot|run|start)|did\s?n[o']t\s+(?:boot|run|start)|won[o']?t\s+(?:boot|run|start)|fail(?:s|ed)?\s+to\s+(?:boot|run|start)|module\s+not\s+found|not\s+installed|command\s+not\s+found|no\s+(?:runner|binary|interpreter)|runner\s+(?:missing|broken|unavailable)|native\s+module|environment\s+(?:issue|problem|broken)|missing\s+dependenc)/i;

/** Runner output that indicates the process never got as far as running tests. */
const BOOT_FAILURE = /\b(?:Cannot find module|ERR_MODULE_NOT_FOUND|command not found|No such file or directory|ModuleNotFoundError|ImportError|is not recognized as an internal)\b/i;

/** npm's placeholder script, which is not a test command. */
const NPM_PLACEHOLDER = /no test specified/i;

/** Lines of output that usually name the failure, kept for the report. */
const INTERESTING_LINE = /fail|error|✗|×|✖|not ok|assert/i;

/**
 * Bytes read from each end of a long log. A suite that prints megabytes is
 * normal; the start and the end are where the runner says what happened.
 */
const LOG_WINDOW = 128 * 1024;

export default {
  id: 'PROJECT_TESTS',
  title: "The project's own test suite",
  description: "Runs the project's configured test command and rejects environment-shaped excuses for skipping it.",
  severity: 'error',
  honorsSkipDirective: false,

  defaults: {
    /** Command to run. When null, the `test` script in package.json is used. */
    command: null,
    /** Milliseconds before the run is abandoned. */
    timeoutMs: 300000,
    /** Lines of failing output included in the report. */
    outputLines: 25,
    /**
     * When every changed path matches one of these, the suite is not run:
     * prose cannot change what the tests test. Set to [] to always run it.
     */
    docsOnlyPaths: [
      '**/*.md', '**/*.markdown', '**/*.rst', '**/*.adoc',
      'LICENSE', 'LICENSE.*', 'LICENCE', 'LICENCE.*', 'COPYING', 'NOTICE',
    ],
  },

  /**
   * Relevant when a test command can be determined.
   *
   * @param {object} ctx Gate context.
   * @returns {boolean} True when there is something to run.
   */
  appliesTo(ctx) {
    return resolveCommand(ctx) !== null;
  },

  /**
   * @param {object} ctx Gate context.
   * @returns {{status: string, message: string, findings: object[]}} Gate result.
   */
  run(ctx) {
    const options = ctx.config.gates[this.id];
    const directive = ctx.skipDirectiveFor(this.id);

    if (directive) {
      if (ENVIRONMENT_EXCUSE.test(directive.reason)) {
        return {
          status: 'fail',
          message:
            `The skip reason "${directive.reason}" describes a broken environment, not a reason this ` +
            `change does not need tests. A runner that will not start is a bug with a fix. Repair it, ` +
            `or use a scope reason such as "documentation only".`,
          findings: [],
        };
      }
      return { status: 'skip', message: `skipped by directive: ${directive.reason}`, findings: [] };
    }

    if (isDocumentationOnly(ctx, options.docsOnlyPaths)) {
      return {
        status: 'skip',
        message: 'documentation-only change, so the suite was not run '
          + '(set gates.PROJECT_TESTS.docsOnlyPaths to [] to run it on every change)',
        findings: [],
      };
    }

    if (ctx.judgedChangeIsCheckedOut === false) {
      return {
        status: 'skip',
        message: `the suite runs on the files on disk, and they are not ${ctx.ref}. `
          + `Check out ${ctx.ref} and run again to test it.`,
        findings: [],
      };
    }

    const command = resolveCommand(ctx);
    const outcome = runCommand(command, ctx.root, options.timeoutMs);
    if (outcome.error && outcome.error.code !== 'ETIMEDOUT') {
      return {
        status: 'fail',
        message: `\`${command}\` could not be started (${outcome.error.code ?? outcome.error.message}).`,
        findings: [],
      };
    }
    if (!outcome.error && outcome.status === 0) {
      return { status: 'pass', message: `\`${command}\` passed`, findings: [] };
    }

    const output = outcome.output;
    const interesting = output
      .split('\n')
      .filter((line) => INTERESTING_LINE.test(line))
      .slice(0, options.outputLines)
      .map((line) => ({ file: null, line: null, excerpt: line.trim().slice(0, 160), detail: null }));
    const where = outcome.logPath ? ` Full output: ${outcome.logPath}` : '';

    if (outcome.error?.code === 'ETIMEDOUT') {
      return {
        status: 'fail',
        message: `\`${command}\` did not finish within ${options.timeoutMs} ms and was stopped. `
          + `Raise gates.PROJECT_TESTS.timeoutMs or make the suite faster.${where}`,
        findings: interesting,
      };
    }

    const ending = outcome.signal
      ? `was killed by signal ${outcome.signal}`
      : `exited with status ${outcome.status}`;
    const message = BOOT_FAILURE.test(output)
      ? `\`${command}\` ${ending} and never reached the tests: the runner failed to start. Fix the environment; do not skip the suite.`
      : `\`${command}\` ${ending}.`;

    return { status: 'fail', message: `${message}${where}`, findings: interesting };
  },
};

/**
 * Whether a change touches nothing but documentation.
 *
 * Reads every changed path, including the ones the ignore list hides from the
 * other gates: a lockfile is ignored for scanning, but a dependency update is
 * exactly the kind of change a suite exists to catch.
 *
 * @param {object} ctx Gate context.
 * @param {string[]} patterns Documentation globs.
 * @returns {boolean} True when there is at least one path and all of them are documentation.
 */
function isDocumentationOnly(ctx, patterns) {
  const paths = ctx.allChangedPaths ?? ctx.changedFiles.map((file) => file.path);
  return paths.length > 0 && paths.every((filePath) => matchesAnyGlob(filePath, patterns));
}

/**
 * Run the suite with its output going to a private log file.
 *
 * The log file, rather than an in-memory buffer, is deliberate: a large suite
 * prints megabytes, and a buffer limit would turn a passing run into a failure
 * that has nothing to do with the code. The file is removed when the run
 * passes and kept when it does not, so the whole output is there to read.
 *
 * @param {string} command Shell command.
 * @param {string} cwd Repository root.
 * @param {number} timeoutMs Milliseconds before the run is stopped.
 * @returns {{status: number|null, signal: string|null, error: Error|undefined, output: string, logPath: string|null}} Outcome.
 */
function runCommand(command, cwd, timeoutMs) {
  let directory = null;
  let logPath = null;
  let result;
  try {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-code-gates-tests-'));
    logPath = path.join(directory, 'project-tests.log');
    const fd = fs.openSync(logPath, 'wx', 0o600);
    try {
      result = spawnSync(command, {
        cwd,
        shell: true,
        stdio: ['ignore', fd, fd],
        timeout: timeoutMs,
        env: { ...gitFreeEnv(), CI: process.env.CI ?? '1' },
        windowsHide: true,
      });
    } finally {
      fs.closeSync(fd);
    }
  } catch (error) {
    if (directory) fs.rmSync(directory, { recursive: true, force: true });
    return { status: null, signal: null, error, output: '', logPath: null };
  }

  if (!result.error && result.status === 0) {
    fs.rmSync(directory, { recursive: true, force: true });
    return { status: 0, signal: null, error: undefined, output: '', logPath: null };
  }
  return {
    status: result.status,
    signal: result.signal,
    error: result.error,
    output: readLogExcerpt(logPath),
    logPath,
  };
}

/**
 * Read a log, or its first and last windows when it is long.
 *
 * @param {string} logPath Log file.
 * @returns {string} Log text.
 */
function readLogExcerpt(logPath) {
  let fd;
  try {
    fd = fs.openSync(logPath, 'r');
    const size = fs.fstatSync(fd).size;
    if (size <= 2 * LOG_WINDOW) return fs.readFileSync(fd, 'utf8');
    const head = Buffer.alloc(LOG_WINDOW);
    const tail = Buffer.alloc(LOG_WINDOW);
    const first = head.subarray(0, fs.readSync(fd, head, 0, LOG_WINDOW, 0)).toString('utf8');
    const last = tail.subarray(0, fs.readSync(fd, tail, 0, LOG_WINDOW, size - LOG_WINDOW)).toString('utf8');
    return `${first.slice(0, first.lastIndexOf('\n'))}\n${last.slice(last.indexOf('\n') + 1)}`;
  } catch {
    return '';
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/**
 * Determine which command to run.
 *
 * Explicit configuration wins. Otherwise the npm `test` script is used, unless
 * it is the placeholder npm generates, which exists precisely to be replaced
 * and would otherwise report a passing suite that does not exist.
 *
 * @param {object} ctx Gate context.
 * @returns {string|null} Shell command, or null when none is configured.
 */
function resolveCommand(ctx) {
  const configured = ctx.config.gates.PROJECT_TESTS?.command;
  if (typeof configured === 'string' && configured.trim() !== '') return configured;

  const manifest = path.join(ctx.root, 'package.json');
  if (!fs.existsSync(manifest)) return null;
  try {
    const script = JSON.parse(fs.readFileSync(manifest, 'utf8'))?.scripts?.test;
    if (typeof script !== 'string' || script.trim() === '' || NPM_PLACEHOLDER.test(script)) return null;
    return 'npm test --silent';
  } catch {
    return null;
  }
}
