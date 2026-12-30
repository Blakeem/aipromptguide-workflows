# tests

```bash
node tests/run.mjs              # everything, several files at once
node tests/run.mjs develop      # files matching "develop", plus build-check.test.mjs
node tests/run.mjs --jobs 1     # one file at a time
node tests/run.mjs --reuse      # everything but the wt-*.test.mjs files that passed on the same inputs
```

Exit 0 green, 1 red. The suite needs no config or network. Its one dependency is dwfb, which
`build-check.test.mjs` runs to check each built engine against its source. `scenario-returns.test.mjs` runs
each scenario of each table under `tools/flows/` through dwfb's `simulate`, which stops at a scripted return
that breaks the schema of its call, as the runtime rejects one. Run `npm ci` once in the repo root
to install the version that `package.json` pins. `DWFB` names a dwfb checkout, or the
`node_modules/dynamic-workflow-bundler` folder of a checkout where `npm ci` ran, to run in its place, and
`DWFB=none` skips both dwfb checks.

The runner runs each test file in its own child process, at most `--jobs` at once. The default is the CPU count,
capped at the number of files that run. A `--jobs` value that is not a positive integer exits 1, and so does an
empty or blank filter. Each file's output prints as one chunk, in sorted file order. A file fails when its process
ends without reporting its assertions, ends on a signal, or exits with a code its reported failures do not
explain.

The `wt-*.test.mjs` files hold most of the suite's time, and `--reuse` leaves them out when a run passed them on
the same inputs. Their inputs are those files, the runner, every file under `tests/fixtures/`, and every file those
import by a literal path that starts with `./` or `../`, or name by a literal relative path in a
`new URL(<path>, import.meta.url)`. A file so named that is no JavaScript or TypeScript module, such as
`tools/trash-windows.ps1`, is an input whose text is not searched, and a folder so named adds no input.
The key of a record hashes each input's path and bytes, the Node version,
the output of `git --version`, the platform and the CPU architecture. A plain run, a filtered run or a
`--reuse` run in which every `wt-*.test.mjs` file ran and passed on inputs it left unchanged writes the record
`<git common dir>/aipg-test-reuse/<key>`, and a run in which one failed removes it. Every worktree of the repo
shares that folder. A `--reuse` run leaves the files out only when the record of the current key exists, and
prints a line that names the count and the key. Otherwise it runs them and prints why, such as a folder outside
a git repo. `--reuse` takes no filter. A run without `--reuse` runs every file and prints no reuse line.

A test file runs beside every other test file. It must not depend on another file's module state and must not
share a resource with one. Keep fixtures in a `mkdtemp` folder of its own. Never write into the checkout,
use a fixed path or port, or change a global git config. `tempDir` of `tests/harness.mjs` makes a folder that
the file's process removes when it exits, also after the file throws.
A killed process runs no exit handler, so at its start the runner removes each folder directly under
`os.tmpdir()` whose name is the one `mkdtemp` makes from a prefix that starts with `aipg-`, holds at least one
more character and ends with `-`, such as `aipg-run-`. It removes such a folder once it was last modified
over a day ago, unless it holds a `.git` entry or the runner itself. An export that
`node tools/red-run.mjs --keep` kept is one such folder.

**This is also the gate.** When you run a workflow *against this repo*, point both gates at it:

```json
"gates": { "build": "node /abs/path/to/aipg/tests/run.mjs",
           "test":  "node /abs/path/to/aipg/tests/run.mjs" }
```

A workflow run against this repo may instead set `gates.build` to `npx --no dwfb build --check` and
`gates.test` to `node tests/run.mjs --reuse`. The develop workflow passes its `gates.test`, else its
`gates.build`, to `tools/wt.mjs close` as the landing gate, so such a run lands with `--reuse`. For every
file to run on the commit that lands, the person who starts the run tells develop to pass
`node tests/run.mjs` to `close` in place of that `gates.test`, or runs `node tests/run.mjs` in the checkout
once the run landed.

## How it works

An engine never runs its agents here. `tests/harness.mjs` loads the engine **as text**, rewrites
`export const meta` to a plain `const` so it stops being an ES module, and wraps the body in an async
function with the harness globals injected as parameters, in the same shape the real runtime uses. Then it
passes an `agent()` that returns **scripted objects** instead of spawning a model.

That works because *the harness routes control signals and never interprets content*.
An engine's control plane is therefore a pure function of what its agents return. Script the returns and
you can drive the engine down any path you like. That includes paths a real run would take months to
hit, like an acceptance verifier reporting `pass: true` and `regression: true` in the same breath.

**What this proves:** the engine's logic of which agents it spawns, in what order, what it puts in their
prompts, what it does with their answers, and when it halts, parks, stages, or throws.

**What it does not:** whether a prompt is any good, or whether a real model would obey it. It tests the
engine, never the agents. Prompt quality is what the review loops are for.

## Adding a case

Edit the matching `<engine>.test.mjs`, or drop in a new `*.test.mjs` and the runner finds it.

```js
import { runEngine, throwsWith, section, ok } from './harness.mjs';

section('a block that acceptance fails parks and the plan carries on');
const plan = 'E:/plans/bus.md';
const { out, labels } = await runEngine('workflows/develop/develop-cycle.mjs', {
  args: { runId: 't', root: 'E:/r', target: { repo: 'E:/repo' }, gates: { build: 'b', test: 't' },
          backlogDir: 'E:/r/backlog/repo-0a1b2c3d', maxRounds: 1,
          plans: [{ id: 'plan-a', planPath: plan, mode: 'feature', gate: 'build-only' },
                  { id: 'plan-b', planPath: plan, mode: 'feature', gate: 'build-only' }] },
  respond: {
    'develop': { build_passed: true, test_outcome: 'passed', unstaged_confirmed: true },
    'quality': { wrote_file: true, clean: true, issue_count: 0 },
    'acceptance plan-a': { wrote_file: true, pass: false, staged: false, gap_count: 1 },   // longest matching prefix wins
    'acceptance': { wrote_file: true, pass: true, staged: true, reachable: true, regression: false, gap_count: 0 },
    'park': { saved: true, cleared: true, gates_green: true, commit_sha: 'd1e2f3a4b5c60718293a4b5c6d7e8f9012345678', entry_written: true },
  },
});
ok(labels.includes('park:plan-a'), 'plan-a parked');
ok(labels.some((l) => l.includes('plan-b')), 'the plan carried on');
```

`respond` keys are matched against the agent's **label** by prefix, longest first. A value can be a
function `(label, prompt, calls) => response` when the answer depends on the round. An unmatched label
returns `{}`. An explicit `null` simulates a **dead agent**, which is what `parallel()`/`pipeline()` hand
back on failure. A dead agent is worth testing, since several real defects lived there.

`runEngine` returns `{ out, calls, logs, labels, prompt(prefix), byLabel(prefix) }`. Use `prompt()` to
assert what an agent was actually told, and `byLabel()` when you need a call's `.opts` (its schema, model,
or phase). `throwsWith()` returns the thrown message for arg-validation cases, or `''` if it did not
throw.

`runTrace()` takes the same arguments and **never throws**. Reach for it when you want the entire path,
including one that dies halfway. On top of `runEngine`'s shape:

- `calls[i].seq` is the 0-based call index.
- `calls[i].group` is `null` outside a fan-out, else `{ id, kind: 'parallel'|'pipeline', item, stage }`.
  Several calls may share one `(id, item, stage)` triple: `audit.mjs` loops its lenses sequentially
  inside one stage. Compare `item` to tell a sequential repeat from concurrency.
- `phases` is `[{ title, beforeCall }]` from `phase()`. `beforeCall` is the `seq` the next call will take.
  **`[]` is a correct result** for `audit.mjs`: it carries the phase on
  each agent's `opts.phase` and never calls `phase()`.
- `groups` holds one entry per fan-out, `{ id, kind, items, stages }`.
- `terminal` is `{ kind: 'return'|'throw', status, message }`. On a throw `out` is `undefined` and
  `status` is `''`, but every call made **before** the throw is still in `calls`.

Four readers answer questions about an engine from its **source text**, no run needed, alongside
`ENGINES` (the seven engine paths):

- `readMeta(src)` returns the evaluated `meta` object.
- `readRoles(src)` returns the static label prefixes (an engine's roles) in source order, deduped.
  For `develop-cycle` it returns `['develop','quality','acceptance','park','final-sweep']`.
- `readThrows(src)` returns `[{ line, prefix }]` per `throw new Error(` site. A message that starts with
  an interpolation yields `prefix: ''` and is still returned, since a dropped site would count as covered.
- `readHaltStatus(src)` returns the evaluated `HALT_STATUS` map, or `{}` for an engine without one.

## What belongs here

Failure paths, mostly. The happy path is what a real run exercises constantly. The halt, park, dead-agent,
contradictory-return and bad-arg paths are the ones that rot silently. Write the case that would have
caught the bug, and comment **why** it matters when that is not obvious from the assertion.
