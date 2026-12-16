# agent-code-gates

Mechanical git gates that block AI-written code from being declared done without evidence.

Zero runtime dependencies. Node 18 or later, which the hook needs in every
repository, JavaScript or not. The checks on commit messages, secrets, change
size and your own test command work in any language; the ones that read code
know specific ecosystems, listed under [Which languages](#which-languages).

```
$ git commit -m "feat: checkout" -m "Checkout is production-ready and works end to end."

agent-code-gates staged 12 gate(s)

  FAIL  DEBUG_RESIDUE         1 debug statement(s) added to production source. Remove them,
                              route them through your logger, or mark a deliberate one with
                              `SAFE-LOG: <why this stays>` on the line or the line above.
                              src/checkout.js:3  console.log('resp', resp);  (console debug call)

  FAIL  DELIVERED_LOCK        The commit claims a release but declares no runtime status.
                              Declare exactly one of:
                              RUNTIME-VERIFIED + ## Runtime observation (data: real / observed:
                              <what you saw> / url: <deployed address>)
                              CODE-COMPLETE, RUNTIME-UNVERIFIED + ## Runtime handoff (cannot-run
                              / owner / to-verify), and drop the release wording.
                              (this commit)  Checkout is production-ready and works end to end.  (release claim)

  5 passed, 2 blocking, 5 skipped in 0.03s
  BLOCKED  fix the failures above, or record a single exception in the commit body:
           agent-code-gates-skip: <GATE_ID> <why this one, this time>
```

The first failure is a debug statement left in production code. The second is
the one the tool is built around: the commit message claims a release
("production-ready"), so it must be backed by `RUNTIME-VERIFIED` and a note of
what was seen on the running app. Without that note, the way through is to drop
the release wording and declare `RUNTIME-UNVERIFIED`, with the name of whoever
will check it. [`DELIVERED_LOCK`](#delivered_lock) shows both. The full output
also lists the ten gates that passed or did not apply.

---

## The problem

LLM coding agents produce code that compiles, passes the test suite, and is still
not shippable. The gaps are specific, and they recur:

- The feature is 80 percent built and the last 20 percent is a comment that says
  `// TODO: handle the empty case`.
- Three of the five planned items shipped. The summary describes the three. The
  other two are not mentioned as missing, they are simply not mentioned.
- A test was disabled in the same commit as the feature it covered, so the suite
  is green and proves nothing.
- A key was inlined because the environment variable was not set yet and the
  code needed to run.
- A module was deleted and the type checker was satisfied, while four dynamic
  call sites survived and now fail at run time.
- Nothing was ever executed, and the commit message says "production-ready".

Every one of those passes CI. Every one of them is reported as complete.

### Why prose does not fix it

The usual response is to write it down: a checklist in the contributing guide, a
paragraph in the agent's system prompt, a definition of done in the wiki. This
does not work, and the reason it does not work is structural rather than moral.
Guidance is read at the moment of least attention, competes with the actual task,
and has no consequence when skipped. Under time pressure, a rule that costs
something and enforces nothing is the first thing dropped, by humans and models
alike.

A command that exits non-zero has none of those properties. It runs every time,
it costs nothing to remember, and it cannot be skipped by being busy.

That is the entire thesis of this tool: **the check has to be a command that
fails, not a sentence someone is supposed to remember.**

### The evidence

You do not have to take the argument on faith. Once the [Quick start](#quick-start)
is done, run the tool over your own recent history and read what it finds:

```bash
npx agent-code-gates --commit HEAD~1
git log --format=%H -20 | xargs -I{} npx agent-code-gates --commit {} --json \
  | grep -c '"ok": false'
```

The second command counts how many of your last 20 commits the gates would have
blocked. Run `npx agent-code-gates --commit <sha>` on any of them to read the
findings, each with its file and line, and check them against the code before
deciding whether the tool earns its place. `PROJECT_TESTS` runs only for the
commit that is checked out; for the others it says so, instead of testing
today's files in their name.

---

## Quick start

This page describes 0.2.0, the version on GitHub, and that is the one to install.
As of 16 December 2026, npm still serves 0.1.0, which lacks the
[evidence binding](#evidence-in-files-instead-of-the-commit-message) and the
[documentation-only skip](#project_tests) described below,
rejects a test command set in the configuration file, and can report a passing
suite as failed when it prints more than about 1 MB; the
[changelog](CHANGELOG.md) lists every difference.

In your repository, with Node 18 or later, read the current commit of `main`
and try the tool before installing anything:

```bash
SHA=$(git ls-remote https://github.com/danilolapegna/agent-code-gates refs/heads/main | cut -f1)
npx --yes "github:danilolapegna/agent-code-gates#$SHA" --list          # see every gate
npx --yes "github:danilolapegna/agent-code-gates#$SHA" --commit HEAD   # judge your last commit
```

Judging a commit runs your test suite too, unless the commit changes only
documentation. To install the tool, pin the dependency to the same commit and
add the hook:

```bash
npm install --save-dev "github:danilolapegna/agent-code-gates#$SHA"
npx agent-code-gates --version        # 0.2.0
npx agent-code-gates --install-hooks
```

Pinning the dependency to a commit keeps every laptop and every CI run on the
code you tried, which a branch name cannot promise. From the next commit on,
the hook runs the gates, and that includes your test suite: `PROJECT_TESTS` runs
`npm test` on every commit that changes more than documentation. If the suite is
too slow for that, see [`PROJECT_TESTS`](#project_tests).

Once a release newer than 0.1.0 is on npm, `npm install --save-dev
agent-code-gates` does the same job.

### In a repository without package.json

The tool needs Node, not a Node project. In a Python, Go or Java repository,
install it once per machine and tell `PROJECT_TESTS` which command runs your
tests:

```bash
SHA=$(git ls-remote https://github.com/danilolapegna/agent-code-gates refs/heads/main | cut -f1)
npm install --global "github:danilolapegna/agent-code-gates#$SHA"
agent-code-gates --install-hooks
agent-code-gates --init               # writes a starter .agentgatesrc.json
```

Then add the test command to the `gates` object in `.agentgatesrc.json`:

```json
{
  "gates": {
    "PROJECT_TESTS": { "command": "python3 -m pytest -q" }
  }
}
```

Without a `command`, and with no `package.json` test script to fall back on,
`PROJECT_TESTS` has nothing to run and reports itself as not applicable; the
other gates run as usual. The hook calls the global install by its full path,
because tools that run git hooks often have a shorter `PATH` than your terminal;
`node` itself must still be on that `PATH`. Run `--install-hooks` again if the
install path changes. Do not install the hook from
an `npx` run: npx keeps packages in a cache that can be emptied, and the hook
would then point at nothing.

### Every clone needs its own hook

Git does not version hooks. A teammate who clones the repository gets the
package with `npm install`, and no hook until they run
`npx agent-code-gates --install-hooks` once, so put that line in your setup
instructions. The [CI job](#continuous-integration) still judges the head commit
of everything they push.

If the repository already has a `commit-msg` hook, from Husky, commitlint or
lefthook for example, `--install-hooks` leaves it alone and prints the line to
add to it:

```
npx --no-install agent-code-gates --staged --message-file "$1"
```

With Husky the line goes in `.husky/commit-msg`. `--force` replaces the
existing hook instead.

### Next steps

1. Judge your last 20 commits with the two commands under
   [The evidence](#the-evidence), and read the findings.
2. Point `SMOKE_EVIDENCE` at the directories that hold your user-facing code
   ([configuration](#configuration)), then decide whether it should block.
3. Add the [CI job](#continuous-integration), so the head of every push and pull
   request is judged, hook or not.

### Why the hook is `commit-msg` and not `pre-commit`

At `pre-commit` time the commit message does not exist yet. Git has staged the
tree, but the message has not been written anywhere a hook can read it, and
`.git/COMMIT_EDITMSG` still contains the *previous* commit's text.

Four of the twelve gates read the message: the release claim
([`DELIVERED_LOCK`](#delivered_lock)), the plan statuses
([`PLAN_DELIVERABLES`](#plan_deliverables)), the size justification
([`COMMIT_SIZE`](#commit_size)) and the evidence block
([`SMOKE_EVIDENCE`](#smoke_evidence)). The [escape hatch](#the-escape-hatch)
lives there too. Running them at `pre-commit` means judging the wrong text while
appearing to work, which is the exact class of failure this tool exists to
prevent. At `commit-msg` time both inputs are final. One hook, both inputs, no
stale reads.

The hook is installed at `$(git rev-parse --git-dir)/hooks/commit-msg`, or into
`core.hooksPath` when your project sets one.

---

## The gates

| Gate | What it catches | Default |
|---|---|---|
| `TODO_DENSITY` | `TODO`, `FIXME`, `HACK`, `XXX` added with no annotation | error |
| `DEBUG_RESIDUE` | `console.log`, `debugger`, `print()`, `pdb` in changed production source | error |
| `SKIPPED_TESTS` | `.skip`, `xit`, `test.todo`, `@pytest.mark.skip`, `[Ignore]`, `.only` added | error |
| `SECRET_SHAPED_LITERAL` | API keys, tokens, passwords, JWTs and private keys committed as literals | error |
| `COMMIT_SIZE` | More than 5 files or 500 changed lines with no stated reason | warning |
| `PLAN_DELIVERABLES` | Items in a referenced plan the commit never accounts for | error |
| `TEST_FOR_NEW_LOGIC` | New file with branching logic that no test exercises | warning |
| `DROP_IMPACT` | Deleted file or exported symbol that surviving code still references | error |
| `EPHEMERAL_LIFECYCLE` | New table with an expiry column, no index, no cleanup, no retention policy | error |
| `SMOKE_EVIDENCE` | User-facing change with no record of the feature being exercised | warning |
| `DELIVERED_LOCK` | Release claim with no observation behind it | error |
| `PROJECT_TESTS` | The project's own suite, with environment-shaped excuses rejected | error |

Each one is explained below, including why it fires where it does and what it
deliberately does not look at.

### Which languages

Five gates never read code. They look at the commit message, the size of the
change, a list of paths or your own test command, so they work in any
repository: `COMMIT_SIZE`, `PLAN_DELIVERABLES`, `SMOKE_EVIDENCE`,
`DELIVERED_LOCK` and `PROJECT_TESTS`.
`SECRET_SHAPED_LITERAL` looks for patterns that are the same in every language.
The rest read code, and know these ecosystems:

| Gate | Recognises |
|---|---|
| `TODO_DENSITY` | comments in source files of JavaScript and TypeScript, Python, Ruby, Go, Rust, Java, Kotlin, Swift, C, C++, C#, PHP, Scala, Dart, Elixir, Vue, Svelte, shell and SQL |
| `DEBUG_RESIDUE` | JavaScript and TypeScript, Python, PHP; rules for Go, Java and Rust ship switched off |
| `SKIPPED_TESTS` | JavaScript test runners, pytest and unittest, Go, Rust, C#, and `pending` in RSpec style |
| `TEST_FOR_NEW_LOGIC` | branch keywords in any language; test-file names for JavaScript and TypeScript, Python, Go, Ruby, Java and C# |
| `DROP_IMPACT` | imports in JavaScript, TypeScript and Python; exported names in those plus Go, Rust and Java |
| `EPHEMERAL_LIFECYCLE` | SQL migration files |

The default `SMOKE_EVIDENCE` paths follow common web front-end layouts
(`src/components/**`, `app/**`, `*.jsx`, `*.vue` and similar); set `paths` for
any other layout.

### `TODO_DENSITY`

A comment is not work. An agent that writes `// TODO: validate the input` has not
validated the input, but everything compiles and the summary says the feature is
finished. The marker is the only trace, and nothing reads it.

Only lines this change *adds* are scanned. Flagging pre-existing debt would
surface hundreds of findings the author did not create, which is the fastest way
to teach a team to bypass a check.

A deliberate deferral stays legal. Annotate it, and it becomes a decision someone
can find:

```js
// SAFE-TODO: bulk pricing lands with the ISSUE-412 migration, not before
```

Documentation is not scanned. Planning documents are full of these words by
design.

### `DEBUG_RESIDUE`

A `console.log` in production is rarely a crash. It is noise in the log pipeline,
occasionally a customer identifier printed where it should not be, and a reliable
sign that whoever wrote the code stopped at "it worked when I ran it". Agents
produce these constantly, because printing state is how they observe their own
work.

Default rules cover statements that are unambiguously debugging artifacts.
`print()` in Python is included but suppressed on paths that are conventionally
entry points (`bin/`, `scripts/`, `cli.py`, `__main__.py`), where printing is the
program's purpose. Rules for languages whose print statement is routinely
legitimate output (Go, Java, Rust) ship disabled and can be enabled per project.

Deliberate statements are annotated with `SAFE-LOG:`. Test files are never
scanned.

### `SKIPPED_TESTS`

"All tests pass" and "all tests ran" are different claims, and only the first one
gets reported. A `.skip` added in the same commit as the feature it was supposed
to cover produces a green suite that proves nothing.

Focused markers (`it.only`) are reported for the same reason: one left in a file
silently disables every other test in it, which is a bigger hole than a single
skip. Turn that off with `includeFocused: false` if your workflow relies on it.

A genuine quarantine is annotated with `SAFE-SKIP:` and names where it is
tracked.

### `SECRET_SHAPED_LITERAL`

Agents inline credentials for a reason that is almost sympathetic: they are
optimising for the code running, and an environment variable that is not set yet
makes the code not run. So the key goes in the file, the demo works, and the key
is in git history forever.

Detection runs in two tiers. Issuer-prefixed tokens (`AKIA...`, `ghp_...`,
`sk-...`, `xox...`, PEM blocks, JWTs) are matched on shape alone. Credential
shaped assignments (`api_key`, `password`, `client_secret` and friends bound to a
literal) additionally require the value to survive a placeholder filter and carry
real entropy, so `"<your-api-key>"`, `"changeme"` and `${...}` interpolation stay
quiet.

Reported excerpts are masked, because the report itself ends up in terminals, CI
logs and pull request comments, and echoing the key verbatim would copy the leak
into all three.

A reviewed false positive is marked with `allowlist-secret:`.

### `COMMIT_SIZE`

A commit that changes more than 5 files, or more than 500 lines counting
insertions and deletions, needs a line in its message that starts with
`Why monolith:`. The limits are the `maxFiles` and `maxLines` options.

Size is a proxy, not a defect, and this gate ships as a warning because of that.
A 900-line commit is sometimes the honest shape of a rename. Blocking it would
only teach people to reach for the bypass, and a bypass reflex costs more than
the occasional large commit.

What it actually buys is a forced sentence. Writing `Why monolith: the generated
client and its call sites have to move together` takes ten seconds and is the
difference between a reviewer who knows what to look for and one who scrolls.

Set `severity: "error"` if you want it to block.

### `PLAN_DELIVERABLES`

The most expensive habit in agent-assisted work is the silent omission. Given a
five-item plan, an agent delivers three, writes a summary about the three, and
never mentions the other two. Nothing said is false. Two items simply stop
existing, and absence is the one thing a reader cannot notice.

So the gate makes absence loud. If the commit points at a plan file, every open
item in it needs an explicit word: `DONE`, `PARTIAL`, `NOT-STARTED` or `SKIPPED`.
Saying `NOT-STARTED` costs nothing. Saying nothing is how work disappears.

```
feat: checkout tax rules

Plan: docs/checkout-plan.md
- Apply regional tax rules at checkout: DONE
- Send the confirmation email: NOT-STARTED, waiting on template copy
- Record the order in the audit log: PARTIAL, writes but does not redact
```

The plan is the file named on a `Plan: <path>.md` line, or any Markdown path in
the message whose file name contains "plan"; git must track it, or at least have
it staged. Its items are the unchecked `- [ ]` lines or, in a plan without
checkboxes, the numbered lines. A plan written as plain bullets has no items, so
it passes. A line of the message accounts for an item when it carries a status
word and either the item's number (`3. DONE`) or at least half of the item's
significant words: those of three letters or more, minus common ones such as
"the" and "with". The half is the `matchThreshold` option, `0.5`.

Items already checked off in the plan file are treated as reported: the file is
the tracker, and re-declaring closed items in every commit would be busywork.

### `TEST_FOR_NEW_LOGIC`

Agents write tests enthusiastically when asked and almost never when not. The
result is a repository where the suite is green, the coverage number looks
respectable because the old code is well covered, and the module added this week
has never been executed by anything but the author's happy path.

Fires only on *new* files containing *branching* logic. A constants file, a
barrel re-export or a type declaration has nothing to test. Coverage is satisfied
by a sibling test file in any common naming convention, or by any test in the
repository that references the module.

Ships as a warning. An untested new module is a smell, and smells belong in the
report, not in the way. Acknowledge a deliberate gap in the file with
`test-debt-ack:`.

### `DROP_IMPACT`

Deleting is the operation agents are worst at, because the evidence that a
deletion is safe lives everywhere except the file being deleted. The usual shape:
remove a module, fix whatever the type checker complains about, declare it done.
Dynamic references, string-keyed lookups, tests and untyped call sites survive,
and they fail at run time rather than at build time.

Two searches run per removed path, both tuned hard against noise:

- Import specifiers are **resolved** against the importing file rather than
  string-matched, so deleting `src/lib/utils.ts` does not flag every other
  `./utils` in the repository.
- Exported symbols are matched as whole words, and any symbol still defined
  somewhere else is dropped from the search entirely, which is what makes a
  move-and-rename land clean instead of drowning in false positives.

Comment-only references and documentation do not count. Renames are checked too:
the old path stops existing, and imports of it break.

### `EPHEMERAL_LIFECYCLE`

A column called `expires_at` is a promise, and the promise is usually kept in
exactly one place: the read query filters on it. The rows stay. Nothing fails,
nothing alerts, and eighteen months later a table of one-time tokens is the
largest object in the database and a four-millisecond query takes four seconds.

The fix is nearly free when the migration is written and expensive at any later
moment, because the cleanup job needs a maintenance window and the index needs
one on a table that is now large. So three things belong in the same migration as
the table:

```sql
-- Retention: rows are kept for 24 hours past expiry
-- Cleanup: the nightly reaper in ops/reaper.py removes expired rows
CREATE TABLE login_tokens (
  id uuid PRIMARY KEY,
  expires_at timestamptz NOT NULL
);
CREATE INDEX login_tokens_expires_at_idx ON login_tokens (expires_at);
```

Plain SQL, no vendor extensions assumed. Scheduling primitives differ between
databases, so a comment declaring where cleanup runs counts, as long as it says
where. Migrations that only alter an existing table are ignored: their lifecycle
was decided elsewhere.

### `SMOKE_EVIDENCE`

A component that mounts is not a feature that works. The evidence offered for
user-facing work is almost always mount-shaped: "renders", "no console errors",
"builds clean". All three are true of a screen showing an empty list because the
query returned nothing, and of a screen that will throw the moment the deployed
backend answers instead of the local stub.

So the gate asks for three things a mount cannot fake:

```
## Smoke evidence
data: real
success criteria: the orders table shows 3 rows and the total reads 148.20
url: https://app.example.com/orders
```

A success criterion that only says "renders" or "no errors" is rejected. Name the
content.

Deferring is a legitimate engineering decision. Leaving it unsaid is not:

```
## Smoke evidence
PENDING-VERIFY: the totals row against production data, once the tax service ships
owner: @maria
```

Ships as a warning, because it fires on a file-path signal rather than on
something the author chose to write, and the path list needs tuning per project.
Promote it to `error` once `gates.SMOKE_EVIDENCE.paths` matches your layout.

The block can also live in a file instead of the commit message, as long as the
file is stamped for this change: see
[Evidence in files](#evidence-in-files-instead-of-the-commit-message).

### `DELIVERED_LOCK`

This is the gate the rest of the tool exists to support.

Every other check catches a defect in code. This one catches a defect in the
*claim about* the code, which is the failure that actually costs money. An agent
finishes a feature, sees a green build, and writes "production-ready". Nothing
ran. Nobody looked. The sentence is free to write, it is what the human reads,
and it is wrong often enough that the human eventually stops reading any of them.

The fix is not to ban the sentence. It is to price it.

**Claiming a release** costs an observation:

```
feat: order totals

RUNTIME-VERIFIED

## Runtime observation
data: real
observed: the totals row reads 148.20 and the tax line shows 21 percent
url: https://app.example.com/orders
```

**Being honest**, without the release wording, costs one token and a short
handoff:

```
feat: order totals

CODE-COMPLETE, RUNTIME-UNVERIFIED

## Runtime handoff
cannot-run: this environment has no staging credentials
owner: @maria
to-verify: open /orders and confirm the tax line shows a value, not a dash
```

Honest is cheap. Dishonest is expensive. The gate never has to judge anyone's
intent. Either block can sit in a stamped evidence file as well, which suits a
long observation better than a commit message does.

It fires on release phrases such as "production-ready", "fully functional",
"works end to end", "ready for users", "live in production" and "deployed to
production"; the full list is the `RELEASE_CLAIM` pattern in
`src/gates/delivered-lock.js`. The bare words *shipped* and *delivered* never
fire: they are ordinary vocabulary in commerce and logistics code. A line that
also contains a negation or a condition word (such as not, can't, never, no
longer, before, until, once, unless) does not fire either, even when its claim is
positive: "deployed to production before the freeze" goes unchecked. The trade
is deliberate, so that "not production-ready until the migration lands" never
blocks.

**What it cannot do:** it cannot know whether the observation you wrote is true.
It makes the claim traceable to a person and a URL. That is what a mechanical
check can honestly promise, and pretending otherwise would be the same failure it
is built to catch.

### What the evidence blocks must contain

| Block | Field | Accepted when |
|---|---|---|
| `## Smoke evidence` | `data:` | `real`, or `stubbed` to say the run used fake data |
| | `success criteria:` | it names content you saw, not "renders" or "no errors" |
| | `url:` | it is a deployed address |
| | `PENDING-VERIFY:` with `owner:` | both are filled in; they replace the three fields above when the check is deferred |
| `## Runtime observation` | `data:` | `real` |
| | `observed:` | at least 12 characters naming a value or behaviour, not a mount |
| | `url:` or `verified-at:` | it holds a deployed address |
| | the whole block | it has no pending marker such as `PENDING-VERIFY` or `TO-VERIFY` |
| `## Runtime handoff` | `owner:` and `to-verify:` | both are filled in; `cannot-run:` is recommended |

`RUNTIME-VERIFIED` and `RUNTIME-UNVERIFIED` go in the commit message itself. The
blocks can sit there too, or in an
[evidence file](#evidence-in-files-instead-of-the-commit-message). A deployed
address is any URL except `localhost`, `127.0.0.1`, `0.0.0.0`, `[::1]`, a
`.local` host, or a usual development port (3000, 3001, 4000, 4173, 5000, 5173,
5174, 8000, 8080, 8081, 9000). Set `requireDeployedUrl: false` on the gate to
accept local addresses.

### `PROJECT_TESTS`

Runs the project's own suite, and refuses one specific excuse.

The excuse is: "the test runner would not start, so the tests were skipped." That
sentence describes a broken environment, which is a bug with a fix, usually a
one-line one. It is never a property of the change being committed. Left
unchallenged it becomes the default: the suite stops running, stays green in
everyone's memory, and nobody notices for weeks.

So the skip directive is honoured for reasons of **scope** and rejected when the
reason describes a **runner that would not start**:

```
agent-code-gates-skip: PROJECT_TESTS documentation only, no executable code   accepted
agent-code-gates-skip: PROJECT_TESTS the runner cannot boot in this container  rejected
```

The command comes from `gates.PROJECT_TESTS.command`, or from the `test` script
in `package.json` when there is a real one.

A change that touches only documentation (Markdown, reStructuredText, AsciiDoc and
licence files, the `docsOnlyPaths` list) does not run the suite: prose cannot
change what the tests test, and a three-minute wait on a typo fix is how people
learn `--no-verify`. One file outside the list, a lockfile included, runs the
whole suite.

When the suite fails, the message gives the exit status, or the signal that
stopped the process, and the failing lines it found. The complete output is kept
in a log file readable only by you, and the message prints its path, so a suite
that prints megabytes never loses the part you need. The log is deleted when the
suite passes.

The suite runs on the files on disk, including edits that are not part of the
change: in the hook, anything you have not staged; with `--commit HEAD`,
anything not yet committed. When a commit holds only part of your changes, set
the rest aside with `git stash push --keep-index --include-untracked` before
committing and bring it back with `git stash pop`. For the same reason, in `--commit` mode the suite runs
only when the judged commit is the one checked out, as in CI. Judging an older
commit, in an audit for example, skips it and says why, rather than reporting
today's results under that commit's name.

The hook waits for the suite on every commit that is not documentation-only. If
yours is too slow for that, point `command` at a faster subset, or switch the
gate off (`"enabled": false`) and let the test step of your CI run the suite.

### Evidence in files instead of the commit message

`SMOKE_EVIDENCE` and `DELIVERED_LOCK` look for their block in the commit message
first, then in the Markdown files of the evidence directories (`.gates-evidence/`
unless `evidenceDirs` says otherwise). A file suits a long observation, a list of
checked screens, or evidence written by a script rather than typed by hand.

A file has a weakness the message does not: it stays in the tree after the commit
it described. In 0.1.0, a file left over from last week's feature satisfied the
gate for every later commit. Since 0.2.0, a file counts only for the change it was
written for, and proves it with a `change-fingerprint:` line. The value is a
hash of the change: the parent commit, and every changed path with its content
hash and file mode, evidence directories excluded. You never compute it by hand.

#### A release commit, start to finish

You changed the orders screen, checked it on staging, and want the commit to say
it is production-ready. Stage the change, write down what you saw, stamp the
file, stage it, and commit:

```bash
git add src/components/Orders.jsx
mkdir -p .gates-evidence
cat > .gates-evidence/orders-count.md <<'EOF'
## Smoke evidence
data: real
success criteria: the orders screen reads "3 orders" for the account with three orders
url: https://staging.example.com/orders

## Runtime observation
data: real
observed: the orders screen reads "3 orders" for the account with three orders
url: https://staging.example.com/orders
EOF
npx agent-code-gates --fingerprint >> .gates-evidence/orders-count.md
git add .gates-evidence/orders-count.md
git commit -m "feat: orders count is production-ready" -m "RUNTIME-VERIFIED"
```

The stamp command appends one line to the file, such as
`change-fingerprint: ed5271943d007f20ae1d4d9e896b8fc433bc91e15bc840e9fab71e86a98ac846`,
and prints a note on what it covers:

```
# binds 1 changed file(s) on top of 559572261227: src/components/Orders.jsx
```

The commit then passes:

```
agent-code-gates staged 12 gate(s)

  PASS  TODO_DENSITY          no unannotated TODO/FIXME/HACK/XXX added
  PASS  DEBUG_RESIDUE         no debug statements added to production source
  PASS  SKIPPED_TESTS         no tests disabled by this change
  PASS  SECRET_SHAPED_LITERAL no credential-shaped literals added
  PASS  COMMIT_SIZE           2 file(s), 11 line(s) changed, within the review budget
  SKIP  PLAN_DELIVERABLES     not applicable to this change
  PASS  TEST_FOR_NEW_LOGIC    no new modules with branching logic
  SKIP  DROP_IMPACT           not applicable to this change
  SKIP  EPHEMERAL_LIFECYCLE   not applicable to this change
  PASS  SMOKE_EVIDENCE        smoke evidence recorded (.gates-evidence/orders-count.md)
  PASS  DELIVERED_LOCK        release claim backed by a runtime observation (.gates-evidence/orders-count.md)
  PASS  PROJECT_TESTS         `npm test --silent` passed

  9 passed, 3 skipped in 0.21s
  PASSED  nothing is blocking this commit.
```

`RUNTIME-VERIFIED` stays in the commit message, where `DELIVERED_LOCK` looks for
the runtime status; the blocks behind it live in the file.

Stamp last. Staging another source file after the stamp changes the fingerprint,
and the gate then sets the file aside and says why: delete the old
`change-fingerprint:` line and run the stamp command again. A file left over from
an earlier commit is set aside the same way, which is the case the stamp exists
to catch; leave it alone, since it still vouches for its own commit, and write a
new file for the new change. Editing an evidence file is safe, because evidence
directories are excluded from the hash. A file with two stamps is rejected rather
than allowed to vouch for two changes.

Evidence files are read from the working tree, so stage them with the change:
the hook would see an unstaged file, while CI, which checks out the commit, would
not. To add evidence for a commit that already exists, stamp a new file with
`npx agent-code-gates --fingerprint --commit <sha>` and commit it on the same
branch. From then on, `agent-code-gates --commit <sha>` finds it in any checkout
that contains the file.

Rebasing or squashing gives a commit a new parent, so its stamp no longer
matches and the gate sets the file aside. Evidence in the commit message travels
with a rebase, and with a squash as long as the merged message keeps it. For a
file, stamp a new one for the rewritten commit, as above. If your team
squash-merges release claims, the commit message is the simpler home for the
evidence.

---

## Configuration

Drop a `.agentgatesrc.json` at the repository root. Everything is optional.

```json
{
  "ignore": ["legacy/**", "**/*.generated.ts"],
  "evidenceDirs": [".gates-evidence"],
  "strict": false,
  "gates": {
    "SMOKE_EVIDENCE": {
      "severity": "error",
      "paths": ["app/views/**", "resources/js/**"]
    },
    "COMMIT_SIZE": { "maxFiles": 8, "maxLines": 800 },
    "DEBUG_RESIDUE": { "rules": { "goPrint": true } },
    "PROJECT_TESTS": { "command": "make test", "timeoutMs": 600000 },
    "EPHEMERAL_LIFECYCLE": { "enabled": false }
  }
}
```

Generate a starter file with `agent-code-gates --init`.

### Top level

| Key | Type | Meaning |
|---|---|---|
| `ignore` | `string[]` | Globs never scanned. `node_modules`, `dist`, `build`, `vendor`, lockfiles and minified files are always ignored. |
| `evidenceDirs` | `string[]` | Directories whose Markdown files may hold evidence blocks, in addition to the commit message. A file counts only when stamped for the change being judged ([how](#evidence-in-files-instead-of-the-commit-message)). Default `[".gates-evidence"]`. |
| `strict` | `boolean` | Treat warnings as blocking. Same as `--strict`. |
| `gates` | `object` | Per-gate options, keyed by gate id. |

Glob syntax is `*` (within a path segment), `**` (across segments) and `?` (one
character). Anything else is literal.

### Every gate accepts

| Key | Type | Meaning |
|---|---|---|
| `enabled` | `boolean` | Turn the gate off entirely. |
| `severity` | `"error"` or `"warning"` | Whether a failure blocks the commit. |

### Per-gate options

| Gate | Option | Default |
|---|---|---|
| `TODO_DENSITY` | `tokens` | `["TODO", "FIXME", "HACK", "XXX"]` |
| | `annotation` | `"SAFE-TODO"` |
| | `includeTests` | `true` |
| | `sourceOnly` | `true` |
| | `exclude` | `[]` |
| `DEBUG_RESIDUE` | `rules` | `console`, `debugger`, `pythonDebugger`, `pythonPrint`, `phpDump` on; `goPrint`, `javaPrint`, `rustPrint` off |
| | `annotation` | `"SAFE-LOG"` |
| | `exclude` | `[]` |
| `SKIPPED_TESTS` | `annotation` | `"SAFE-SKIP"` |
| | `includeFocused` | `true` |
| | `sourceOnly` | `true` |
| | `exclude` | `[]` |
| `SECRET_SHAPED_LITERAL` | `minLength` | `12` |
| | `annotation` | `"allowlist-secret"` |
| | `exclude` | example, sample, template and dist files |
| | `allow` | `[]` (regular expressions) |
| `COMMIT_SIZE` | `maxFiles` | `5` |
| | `maxLines` | `500` |
| | `justification` | `"Why monolith:"` |
| | `listFiles` | `8` |
| `PLAN_DELIVERABLES` | `planFilePattern` | `"plan"` |
| | `statuses` | `["DONE", "PARTIAL", "NOT-STARTED", "SKIPPED"]` (separators matched loosely) |
| | `matchThreshold` | `0.5` |
| `TEST_FOR_NEW_LOGIC` | `minBranches` | `2` |
| | `annotation` | `"test-debt-ack"` |
| | `exclude` | declarations, migrations, generated files |
| `DROP_IMPACT` | `minSymbolLength` | `4` |
| | `ignoreSymbols` | generic names such as `index`, `config`, `handler` |
| | `includeDocs` | `false` |
| | `exclude` | archive and backup paths |
| | `maxFindingsPerPath` | `6` |
| `EPHEMERAL_LIFECYCLE` | `paths` | migration directories |
| | `retentionKeyword` | `"Retention"` |
| | `cleanupKeyword` | `"Cleanup"` |
| `SMOKE_EVIDENCE` | `paths` | common user-facing directories and component extensions |
| | `heading` | `"Smoke evidence"` |
| | `requireDeployedUrl` | `true` |
| `DELIVERED_LOCK` | `observationHeading` | `"Runtime observation"` |
| | `handoffHeading` | `"Runtime handoff"` |
| | `minObservationLength` | `12` |
| | `requireDeployedUrl` | `true` |
| `PROJECT_TESTS` | `command` | `null` (falls back to `npm test`) |
| | `timeoutMs` | `300000` |
| | `outputLines` | `25` |
| | `docsOnlyPaths` | Markdown, reStructuredText, AsciiDoc and licence files; `[]` runs the suite on every change |

Configuration is validated strictly. An unknown gate id, an unknown option name
or a wrong type is a hard error with exit code 2, never a silent shrug. The
failure mode of leniency is worse than the failure mode of strictness: a team
believes a gate is configured, the option never takes effect, and the gate waves
through exactly what it was added to catch.

---

## The escape hatch

One line in the commit body skips exactly one gate:

```
fix: restore checkout during the incident

agent-code-gates-skip: PROJECT_TESTS the payment sandbox is down, re-running at 09:00
```

Four rules, and each one defends the same idea.

1. **A reason is required.** A gate name alone is rejected. The reason is the
   entire artifact: it is what a reviewer reads and what the author has to look
   at while typing.
2. **One at a time.** Two directives in one commit fail the run. One is an
   exception; several is a bypass wearing an exception's clothes.
3. **It is reported loudly.** Every skip appears in the output, in CI logs, and
   in the JSON under `directives`. Nothing about it is quiet.
4. **`PROJECT_TESTS` inspects its own reason.** It rejects reasons that say the
   local runner or its dependencies would not start: "cannot boot", "module not
   found", "not installed", "command not found", "missing dependency" and
   similar wording. That is the excuse that becomes permanent, and the repair is
   usually one command. A reason about something outside your machine, such as
   the payment sandbox in the example above, is accepted and reported like any
   other skip. The check is a list of phrases, so it catches the habit, not
   every possible wording of it.

### Why an escape hatch at all

Because the alternative is worse. A gate with no exit is a gate people route
around: `--no-verify`, which disables every hook the repository has, including
the ones nobody was trying to skip. A documented, single-use, loudly-reported
exception keeps the pressure valve inside the system where it leaves a trace.

There is also `AGENT_CODE_GATES_SKIP=1 git commit ...`, which turns the hook off
for one commit. It exists for the same reason, and it is visible in shell
history rather than invisible in a config file.

---

## Calibration

**A noisy gate trains people to bypass it.** After the third false positive,
`--no-verify` becomes muscle memory, and at that point the tool is worse than
nothing: it costs time and provides no protection, while everyone believes it is
providing protection.

Every gate here is therefore built around one rule: **fire on a structural
signal, not on a guess.**

That principle produced specific, deliberate decisions:

- **Only added lines are scanned.** Pre-existing debt is not this commit's fault,
  and reporting it buries the finding that is.
- **Import references are resolved, not string-matched.** `DROP_IMPACT`
  understands relative paths so it cannot confuse two files with the same name.
- **A symbol still defined elsewhere is not an orphan.** Moving a file is not a
  deletion, and a gate that cannot tell the difference is useless during any
  refactor.
- **`DELIVERED_LOCK` fires on a sentence the author wrote,** not on a directory
  they touched. A false positive would need a release claim the author did not
  mean.
- **`COMMIT_SIZE` and `TEST_FOR_NEW_LOGIC` are warnings.** Both measure proxies.
  Blocking on a proxy is how you get a bypass reflex.
- **Bare "shipped" and "delivered" never trigger anything.** They are ordinary
  domain vocabulary in commerce, logistics and messaging code.
- **`print()` is suppressed on entry-point paths**, `.only` can be switched off,
  and print rules for languages where printing is normal ship disabled.
- **Documentation is not scanned** for deferral or skip markers. Planning
  documents contain those words on purpose.
- **A detector's own test fixtures need exempting.** This repository's
  `.agentgatesrc.json` excludes `test/**` from `SKIPPED_TESTS` and
  `SECRET_SHAPED_LITERAL`, because its fixtures contain those patterns as data.
  If you build detectors, you will need the same exemption.

If a gate is noisy in your codebase, tune it or turn it off. A gate that is off
is honest. A gate that is bypassed by reflex is a lie you tell yourself in every
standup.

---

## Command line

```
agent-code-gates [options]

  --staged                 Evaluate the staged change (default)
  --commit <ref>           Evaluate a finished commit, for CI or an audit
  --message-file <path>    Read the commit message from a file (hooks pass "$1")
  --cwd <path>             Run against a repository other than the current one

  --gate <ID>              Run only this gate; repeatable
  --list                   List every gate with its default severity
  --config <path>          Use a config file other than .agentgatesrc.json

  --json                   Machine-readable result on stdout
  --verbose                Do not grey out passing and skipped gates
  --no-color               Disable ANSI colour (also honours NO_COLOR)
  --strict                 Treat warnings as blocking

  --fingerprint            Print the change-fingerprint line that binds an
                           evidence file to the staged change (or to --commit)

  --install-hooks          Write the commit-msg hook into this repository
  --init                   Write a starter .agentgatesrc.json
  --force                  Allow --install-hooks and --init to overwrite

  -h, --help               Show this text
  -v, --version            Show the version
```

### Exit codes

| Code | Meaning |
|---|---|
| `0` | Nothing is blocking. Warnings are still reported; `--strict` makes them block. |
| `1` | At least one gate is blocking this change. |
| `2` | The tool could not run: bad arguments, bad configuration, not a repository. |

The distinction between `1` and `2` is load-bearing. A `2` means fix the
pipeline; a `1` means fix the code. Conflating them produces the worst outcome
available: a broken setup that reports clean.

### Gates that need the commit message

When run as `--staged` without `--message-file`, there is no commit message to
read, and `COMMIT_SIZE`, `PLAN_DELIVERABLES`, `SMOKE_EVIDENCE` and
`DELIVERED_LOCK` are skipped with that stated as the reason. This is why the
installed hook is `commit-msg`. In CI, use `--commit <ref>`, where the message
always exists.

---

## Continuous integration

```yaml
name: gates

on:
  pull_request:
  push:
    branches: [main]

jobs:
  agent-code-gates:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          ref: ${{ github.event.pull_request.head.sha || github.sha }}
          fetch-depth: 0

      - uses: actions/setup-node@v4
        with:
          node-version: 20

      - run: npm ci

      - run: npx agent-code-gates --commit HEAD
```

Two settings in the checkout step matter. `ref` checks out the commit being
judged: on a pull request, GitHub would otherwise check out a merge commit, and
`PROJECT_TESTS` only runs the suite on the commit it judges. `fetch-depth: 0`
fetches the history, because the gates diff a commit against its parent and a
shallow clone may not have one. `npm ci` installs the version pinned in your
lockfile, so CI applies the same rules as the local hook.

In a repository without a `package.json`, replace the last two steps with the
pinned version called directly, using the commit sha from the
[Quick start](#quick-start):

```yaml
      - run: npx --yes "github:danilolapegna/agent-code-gates#<commit-sha>" --commit HEAD
```

If `PROJECT_TESTS` runs your suite in this job, install what the suite needs
first, as your usual test job does; a suite that cannot import its own
dependencies fails the gate.

The job judges one commit: the head of the push or pull request. Earlier commits
in the same push were judged only by the hook on the machine that made them, and
not at all if that machine had no hook or the commit used `--no-verify`. To
judge every commit of a branch, loop over them; `PROJECT_TESTS` runs only for
the one that is checked out:

```bash
for sha in $(git rev-list --reverse origin/main..HEAD); do
  npx agent-code-gates --commit "$sha" || exit 1
done
```

On `main`, the job judges the commit the merge produced, under the message the
merge gave it. A merge commit adds no change of its own, so the gates that look
at the change have nothing to report there; its message is still judged, and
`PROJECT_TESTS` runs the suite on the merged code. GitHub's default merge
message includes the pull request title, so a title such as "Checkout is
production-ready" fails the job on `main` even though the pull request passed.
Keep release wording out of titles, or write the status and its block into the
merge message. With squash merging, the commit on `main` is the whole pull
request as one change, and every gate judges it again: under `--strict`, the
size warning of a large pull request blocks there unless the squash message
has a `Why monolith:` line. If every change reaches `main` through a pull
request, you can also drop the `push` trigger and judge pull requests only.

To have CI hold a higher bar than local commits, add `--strict` there and leave
the hook permissive. Warnings then block a merge without blocking a work in
progress commit.

For a review bot, take the JSON. Findings from the commit message or the test
output have no file or line, so the example labels them with their gate instead
of printing `null`:

```bash
npx agent-code-gates --commit HEAD --json > gates.json
jq -r '.gates[] | select(.blocking) | .id as $gate | .findings[] | "\(.file // $gate):\(.line // "") \(.excerpt)"' gates.json
```

---

## Writing your own gate

A gate is a plain object with two functions. Nothing is registered, subclassed or
decorated: `runGates` takes an array, and your gate behaves like a built-in one:
its `defaults` become its options, and the escape hatch and severity work the
same way.

### The contract

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | `string` | yes | Stable identifier. Uppercase with underscores by convention; it is what users write in skip directives, and in config for built-in gates. |
| `title` | `string` | yes | Short human name. |
| `description` | `string` | yes | One sentence, shown by `--list`. |
| `severity` | `"error"` or `"warning"` | yes | Default consequence of a failure. |
| `defaults` | `object` | no | Configurable options. The shape here *is* the validation schema. |
| `appliesTo(ctx)` | `boolean` | yes | Is this gate relevant to this change? Keep it cheap. |
| `run(ctx)` | result or promise | yes | The check. May be async. |
| `needsCommitMessage` | `boolean` | no | Skip the gate when no message is available. |
| `honorsSkipDirective` | `boolean` | no | Set `false` to inspect the skip directive yourself. |

`run` returns:

```js
{
  status: 'pass' | 'fail' | 'skip',
  message: 'what happened and what to do about it',
  findings: [{ file, line, excerpt, detail }],   // optional
}
```

The runner maps `fail` to blocking or non-blocking using severity. A gate that
throws is reported as an error and blocks, so a bug in a gate can never be read
as a pass.

### What the context gives you

| Member | Type | Notes |
|---|---|---|
| `changedFiles` | `array` | `{ path, status, oldPath, insertions, deletions, binary }`. Status is `A`, `M`, `D` or `R`. |
| `allChangedPaths` | `string[]` | Every path the change touches, both sides of a rename, before the ignore list is applied. |
| `mode`, `ref` | `string` | `staged` or `commit`, and the short sha being judged (`staged` in staged mode). |
| `judgedChangeIsCheckedOut` | `boolean` | Whether the change being judged is the one checked out: true in staged mode and, in commit mode, only when the judged commit is `HEAD`. The files on disk can still hold edits outside the change. Check it before running anything against the working tree. |
| `addedLines` | `array` | `{ file, line, text }`, with real file line numbers. |
| `stats` | `object` | `{ files, insertions, deletions, linesChanged }`. |
| `commitMessage` | `string` | Full message. `hasCommitMessage` says whether there is one. |
| `readFile(path)` | `string` | Content as it will be committed (the index, not the working tree). |
| `readFileBefore(path)` | `string` | Content before this change. The only way to see a deleted file. |
| `readTracked(path)` | `string` | Cached read of any tracked file, for repository-wide searches. |
| `listRepoFiles()` | `string[]` | Surviving tracked files, ignore list applied. |
| `evidenceDocuments()` | `array` | `{ text, source }` for the message and every evidence file stamped for this change. |
| `ignoredEvidence()` | `array` | `{ source, reason, text }` for evidence files that were found but set aside, so a gate can say why. |
| `changeFingerprint()` | `object` or `null` | `{ value, base, files }`: the hash evidence files are stamped with, or `null` when git cannot describe the change. |
| `isTestPath(path)` | `boolean` | Recognises test conventions across ecosystems. |
| `isSourcePath(path)` | `boolean` | Program source rather than documentation or data. |
| `config.gates[id]` | `object` | Your resolved options. |

### A complete example

Catching a real failure: a feature flag introduced with no way to ever remove it.

```js
// gates/flag-without-owner.mjs
import { excerpt } from 'agent-code-gates';

const FLAG = /\b(?:featureFlag|isEnabled|useFlag)\s*\(\s*['"]([\w.-]+)['"]/;

export default {
  id: 'FLAG_WITHOUT_OWNER',
  title: 'Feature flag with no owner or removal date',
  description: 'A new feature flag that nobody is on the hook for deleting.',
  severity: 'warning',

  defaults: {
    annotation: 'flag-owner',
    exclude: [],
  },

  appliesTo(ctx) {
    return ctx.addedLines.some((added) => FLAG.test(added.text));
  },

  run(ctx) {
    const { annotation } = ctx.config.gates[this.id];
    const findings = [];

    for (const added of ctx.addedLines) {
      const match = added.text.match(FLAG);
      if (!match) continue;

      const lines = ctx.readFile(added.file).split('\n');
      const above = lines[added.line - 2] ?? '';
      if (above.includes(`${annotation}:`)) continue;

      findings.push({
        file: added.file,
        line: added.line,
        excerpt: excerpt(added.text),
        detail: `flag "${match[1]}" has no owner`,
      });
    }

    if (findings.length === 0) {
      return { status: 'pass', message: 'every new flag names an owner', findings: [] };
    }

    return {
      status: 'fail',
      message:
        `${findings.length} new feature flag(s) with nobody accountable for removing them. ` +
        `Add a comment above each one: \`${annotation}: @who, remove after 2026-06-01\`.`,
      findings,
    };
  },
};
```

Run it alongside the built-ins with a short script. With a message file it
judges the staged change, as the hook does; without one it judges the commit
that is checked out, as CI does:

```js
// scripts/gates.mjs
import {
  buildContext, loadConfig, runGates, renderHuman, exitCodeFor, gateRegistry,
} from 'agent-code-gates';
import flagWithoutOwner from '../gates/flag-without-owner.mjs';

const messageFile = process.argv[2];
const cwd = process.cwd();
const { config } = loadConfig(cwd);
const ctx = messageFile
  ? buildContext({ cwd, mode: 'staged', messageFile, config })
  : buildContext({ cwd, mode: 'commit', ref: 'HEAD', config });
const run = await runGates(ctx, { gates: [...gateRegistry, flagWithoutOwner] });

// process.stdout.write rather than console.log, which DEBUG_RESIDUE would flag
process.stdout.write(`${renderHuman(run, { color: Boolean(process.stdout.isTTY) })}\n`);
process.exit(exitCodeFor(run));
```

The script imports the package, so install it as a dependency. The `.mjs`
extension makes Node load both files as ES modules, whatever your `package.json`
says. Because the script runs the built-in gates as well, it replaces the CLI in
the hook. Write `.git/hooks/commit-msg` (or the file in your `core.hooksPath`) by
hand, make it executable, and in CI call `node scripts/gates.mjs` after the
checkout:

```sh
#!/bin/sh
exec node scripts/gates.mjs "$1"
```

Git runs hooks from the root of the working tree, so the relative path
resolves. A custom gate takes its options from its own `defaults`:
`.agentgatesrc.json` knows only the built-in gates and rejects any other id, so
change a custom gate's options in its file.

### Guidelines that matter more than the API

- **Scan added lines, not whole files.** Debt the author did not create is noise.
- **Pick a structural trigger.** "This file was added" is a fact. "This code
  looks risky" is a guess, and guesses generate bypasses.
- **Say what to do, in the message.** A gate that reports a problem without a fix
  is a gate people learn to ignore.
- **Give it an escape hatch.** An inline annotation costs you five lines and buys
  every user a way to be right when you are wrong.
- **Test the failing case.** A detector that has never seen a true positive is
  unproven. Both directions, every gate, no exceptions.

---

## Programmatic API

Everything the CLI does is exported from the package root: `buildContext`,
`loadConfig`, `runGates`, `renderHuman`, `renderJson`, `renderList`,
`exitCodeFor`, `gateRegistry`, `installHook`, the evidence-binding functions
`computeChangeFingerprint`, `readFingerprintStamps` and `bindingProblem`, plus the
text and glob helpers gates are built from. See `src/index.js`.

---

## What this is not

- **Not a linter.** It has no opinion about style, formatting or naming. Use
  ESLint, Ruff, gofmt or whatever your language provides.
- **Not a security scanner.** `SECRET_SHAPED_LITERAL` catches the common case of
  a credential pasted into source. It is not a replacement for secret scanning,
  dependency auditing or SAST.
- **Not a test framework.** `PROJECT_TESTS` runs yours.
- **Not a lie detector.** `DELIVERED_LOCK` cannot verify that your observation is
  true. It makes the claim traceable to a person and a URL, and makes the honest
  status cheaper than the dishonest one. That is the honest limit of a
  mechanical check, and overstating it would be the same failure the tool exists
  to catch.

---

## Contributing

```bash
git clone https://github.com/danilolapegna/agent-code-gates
cd agent-code-gates
node --test
node bin/agent-code-gates.js --commit HEAD
```

No build step, no dependencies to install. A new gate needs a module in
`src/gates/`, an entry in `src/gates/index.js`, a test file with both a passing
and a failing fixture, and a row in the table above.

---

## License

MIT. Copyright (c) 2026 Danilo Lapegna. See [LICENSE](LICENSE).
