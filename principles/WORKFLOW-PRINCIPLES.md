# Workflow Principles

Design rules for Claude Code Workflows, the background `Workflow` engines such as `develop-cycle.mjs`.
Use them to write new workflows and to review existing ones. The goal is the simplest, lowest-friction
path to the outcome, with no fluff or extra agents.

Two terms used throughout:
- **Harness / conductor**: the JS workflow script. It is not an LLM and has no context window. It has no
  tools, so it cannot read files, run git, or write anything. It only sequences `agent()` calls and
  passes small control values.
- **Agent**: one `agent()` call. It starts with a context that holds its prompt and the startup context #3
  names. It works with its own tools, returns one structured value, and is then destroyed. Agents cannot
  message each other or keep context warm across calls.

---

## Principles

### 1. The harness routes and never reinterprets
The conductor sequences agents and passes only control signals, such as a round number, a file path, or a
boolean verdict. It never reads, summarizes, rewrites, or re-encodes the content agents exchange. Once the
harness or a middleman agent paraphrases a message, fidelity is lost and bias creeps in.

### 2. Content travels verbatim between agents through files
Each consuming agent reads the approved plan and every review from its source file. Nothing is parsed
into fields and rebuilt. The text an agent reads is the exact text its author wrote, so the plan the
developer reads is byte for byte the plan the user approved.

### 3. Need-to-know by file placement, not instruction
An agent that must not see a document is never given its path, and the document never sits in a
directory the agent reads. Do not rely on an instruction such as "don't read X." For example, the plan
from plan mode lives at `~/.claude/plans/<random-name>.md`. The blind reviewer is given no path to it and
works only inside the repo and its own review directory, so the plan cannot enter its context. Every
other rule a prompt carries follows the enforcement order #20 states. A prompt states the step the agent
takes. A prohibition stays only where no placement, tool, schema field or engine check enforces the rule
and no step the agent takes prevents the act.

Every agent, the blind reviewer included, receives three files at startup: the user `CLAUDE.md`, the
project `CLAUDE.md` and the launching session's auto-memory index (`MEMORY.md`). The index is the copy
the launching session loaded at its start, so an edit to `MEMORY.md` made later in that session reaches
no agent until a new session starts. Three more sources reach an agent. When the launching session's
working directory is a git repository, the git status snapshot taken at the session's start reaches every
agent: the branch, the working-tree status lines and the latest commit subjects. A run launched from this
checkout also loads a folder's `CLAUDE.md` once an agent reads a file in that folder. A run launched from
a turn that carries a user message copies that message into every agent's prompt, ahead of its task, so
launch from a notification turn (root `CLAUDE.md`, "Launch from a notification turn"). So placement keeps
a document out of an agent's reach only when none of these sources names it or restates it.

### 4. No busy work
The main agent does every preparatory or clerical step with the user before the run, such as cleaning
the working tree, config, supplying the plan, and deciding the gate. If the harness or the main agent can
do a job without hurting quality, no agent is spawned for it. Never invent a role another agent already
covers. A "loader", a "scribe", or a "baseline-prep" agent is a smell, so fold it in or remove it.

The same rule covers the operator's steps between runs. Anything carried between runs, such as a status,
a pending decision, or a launch condition, lives in durable state that an already-required step reads or
writes. It is never a step someone must remember. For example, develop's statuses reach the plan file
through `plan-edit.mjs args`, which every launch needs. A block waiting on the user stays `blocked`, so
`args` never selects it until someone flips it, and the launch waits on that same command's
notification. When a new need appears, fold it into the required step, or make it a required argument so
that it is a decision and cannot be skipped. Never add an agent or a checklist line for it.

The rule also covers an agent's attention. When a tool or runtime limit gets in an agent's way, fix it
at the source, in the tool or the engine. No prompt carries a workaround for a limit the tool or engine
can lift, so the agent's attention stays on its task. For example, develop splits its status lines to
fit the runtime's log line cap, so no agent or operator ever handles a cut line. A limit that no tool or
engine code can lift, such as a shell tool's timeout and output cut, is handled once per command, in
one engine constant that renders how every agent runs that command, so no agent decides how to work
around it.

When a tool parses, counts or routes on a file an agent writes, that tool owns the file's format. It
supplies the file's skeleton, prints the shape each section allows and reads the file back by the same
grammar, so the format exists once, in the tool, and no prompt restates it. The agent fills in the
content with its file tools and never passes content as command arguments, since a shell changes quotes
and backticks. For example, `tools/risk-check.mjs` holds develop's risk file format. It prints a missing
risk file's skeleton and the format and checks the file, and all three use the same heading and line
constants, so the developer's prompt holds only the content rules. A file that only agents read, such as
a ledger of one line per entry, keeps its format in the prompt that writes it, unless a defect shows it
needs a tool.

### 5. Staged, escalating reviews
When building to a spec, gate the work in stages that must each pass:
1. an unbiased pure-code review with no spec, goal, or plan, which judges the code on its own merits, then
2. a plan-aware acceptance review, which verifies every requirement is met, the feature is reachable, and
   nothing regressed.

Stage 1 runs on a block's first build and on each change the developer judges as needing review, and it
must be clean before stage 2 runs, apart from develop's closing pass, whose stage 2 sorts the findings of
its stage 1. A change the developer judges low risk goes to stage 2 directly with its risk answers, and
stage 2 checks each answer against the code. A wrong answer sends the developer's next change to stage 1.

**Reviewer memory.** Reviewers stay fresh but keep the settled decisions. A blind reviewer that reruns
each round would otherwise re-flag every finding the developer declined on purpose, and that
re-litigation never converges. So the blind reviewer reads the dismissed-findings ledger. Per #3, it
reads the ledger from its own `gate/` directory, and develop's blind stage writes its review in the
`gate/` directory of its launch folder. Those are the only run-state paths its prompt discloses. User
notes, amendments, critiques, and every plan-adjacent file live outside them. The plan-aware
acceptance stage reads the ledger and the user-notes file (#6). The blind stage never reads the prior
review files, apart from its own round file left by an interrupted attempt of its launch, or by an earlier
launch in an engine that keeps no launch folders, which it reads at its write step, once its findings are
final, so the Write tool accepts the overwrite. Reading the last review anchors a reviewer to that one
finding, and it misses the similar bug two lines away. Reading only the
dismissed list lets it re-review the entire current diff fresh, so it skips settled noise and catches
nearby or similar issues. The acceptance stage reads every earlier review file of its block after its
own first check. It confirms each earlier finding stays closed on every sibling path or sits in the
ledger, so it is the block's regression check and the blind stage stays lean.

A reviewer may contest, once, a dismissal it believes is wrong (`CONTESTS DISMISSAL: <why>`) at any tier. The
developer must then fix or escalate it and never silently re-dismiss it. No developer follows develop's
closing pass, so its acceptance counts a contest from that pass's blind review as a gap, unless the contested
line is an escalation it holds.
This bounds the loop and keeps a wrongly dismissed real defect from being suppressed.

### 6. Only messages, ledgers, user notes, and product are written
The numbered, stage-named review files (`quality-review-N.md`, `acceptance-review-N.md`) are the
reviewers' messages. They also form the progress trail, since the count of each file shows how many
times each loop ran. develop's numbered `risk-<id>-rN.md` is the developer's message to acceptance,
which holds its risk answers for round N (#5). debug's `reviews/<unit>-<lens>.md` is a reviewer's
message to its unit's verifier and later lenses, which holds its findings and the evidence for each.

Narration about the run is forbidden, such as status files, run summaries, progress logs, and "what I
did" reports. A run writes only three kinds of file. These are the inter-agent messages, numbered by
round or keyed by unit like enhance's `candidates/<lens>.md`, the ledgers and user notes below, and the
workflow's own product, the thing the run exists to produce. The
product files are `issues/`, `proposals/`, `variations/`, decide's `investigations/` and `scripts/` and
its decision files, investigate's `options/` and `DETERMINATION.md`, the docs set and `INDEX.md`, develop's
`SWEEP.md` and backlog files, and a parked block's commit on its `aipg-unfinished/<backlog file id>`
branch, whose earlier parks stay in that branch's history.
`DETERMINATION.md` earns its place the same way develop's `SWEEP.md` does. It holds the cross-option
comparison and the coverage evidence, which no per-option file contains, and it links to
`options/<id>.md` instead of restating them.

A file that restates numbers the harness already has is narration whatever its title, so "product" cannot be
stretched to license a status file. Develop's `SWEEP.md` is product, since its sweep re-derives the change
surface from the goal by grep and produces findings no per-block agent could reach.

Besides code, develop's risk files, a block's `question-<id>.md` and its backlog records, the developer's only
outputs are four append files:
- **`DISMISSED-<id>.md`**, the dismissed-findings ledger, one per plan, section, or batch. It holds one
  terse line per review finding the developer declined (false positive, intentional, conflicts with
  spec, not a real path), with just enough context that a reviewer is not in the dark. The line format
  is `<file:line, or the class of places it covers> — <gist> — SKIPPED: <≤15-word reason>`, and its
  reason holds for every place it names. The ledger is an inter-agent message from the developer to the
  reviewers and the user's end-of-run audit of every judgment call. A relaunch's developer retires a line
  that no longer applies with the mark `RETIRED launch <n>: ` and removes none, so the ledger only grows,
  and every reader skips a retired line. The same mark retires an `AMENDED-<id>.md` entry and its
  `DECISIONS.md` pointer line.
- **`AMENDED-<id>.md`**, one entry per plan clause the developer overrode because it prescribes a real
  defect. Each entry quotes the clause, names the defect's file:line, and says what was built instead.
  It is an inter-agent message from the developer to the acceptance stage and the sweep. It is kept
  outside `gate/` because it quotes plan text (#3). `DECISIONS.md` gets a pointer line to it.
- **`NEEDS-USER.md`**, the user-facing notes of blockers and questions only the user can answer. These
  may be as full as the user needs to decide. #7 routes each question between this file and a block's
  `question-<id>.md`.
- **`DECISIONS.md`**, the record of each default the developer took on an escalated choice and each
  plan amendment pointer. Under either change policy (develop's `CLAUDE.md` §4, 'Choosing the change policy',
  defines the change policies), it also records each fix of a defect the accepted baseline already had that
  develop's developer made and its block did not require. The user reads it at run end, and the acceptance
  stage reads it. It is never a question.

A search-shaped workflow carries two more ledgers on the same terms, investigate's **`DISQUALIFIED.md`**
and **`SEARCHED.md`**. `DISQUALIFIED.md` holds one terse line per rejected candidate, naming the
criterion it fails. `SEARCHED.md` holds the avenues each round swept, with the terms used, and the one
still untried. Like `DISMISSED-<id>.md` they are inter-agent messages, since each round's investigator
reads both before searching so that the round diverges from what already failed and from ground already
covered. They are the run's convergence mechanism, not a record of it. Their writers are strictly
sequential, which is the only reason a shared append-only file is safe.

The developer writes no "what I did" report, since its code is its output (#8). In develop, the developer also
records what it leaves for later in its block's file in the project's backlog folder, an issue inventory.
`workflows/develop/CLAUDE.md` §10 "Working the backlog" says what is recorded and which records a later run
builds. Each park also appends one entry that links the branch holding its block's work. The developer adds a
closing line to an entry in any file in that folder whose defect a fix it logs closes. Reviewers write only
their numbered review files. One exception is develop's fix-mode acceptance verifier, which appends a harm
with a separate cause to its source block's backlog file. Another is develop's closing acceptance, which
appends each gap it leaves when it lands a block. A critic, an editor or a verifier may write one scratch
probe beside the listed files. Its temporary directory sits outside the repo and the run-state dir. Nothing
outside this list is written.

### 7. The developer owns the decision matrix and is the only escalation point
The developer resolves ambiguity itself, with a decision matrix, before flagging anything. It logs a
declined finding tersely to `DISMISSED-<id>.md` (#6) so that reviewers don't re-raise it. It must fix or
escalate a contested dismissal (#5). It escalates only a choice that changes user-visible behavior,
stored data or a public contract and that the plan, the code, the conventions and a quick check cannot
settle, or a blocker it cannot resolve in scope. If the developer cannot proceed without the answer, the
question goes to `NEEDS-USER.md` in an ordered run and to the block's question file in an unordered
one, and its block stops immediately and is parked. Park copies the question into the block's backlog
entry in either run. A default the
developer can proceed with goes to `DECISIONS.md`. The run halts only when later work depends on
that block (an ordered run), and independent blocks continue. Reviewers report to the developer through
their review files and never halt the run.

### 8. Control plane and data plane
Thin structured returns drive the loop (`clean?`, `pass?`, `needs_user?`). Rich content lives in files.
Every schema holds only decisions, never prose. A return value exists so that the harness can branch, not
to carry a message.

### 9. One staging, at the end
Only the final acceptance gate stages (`git add`), and only on pass. Nothing is committed, since the
user commits, unless the user chose commit delivery. There that gate also commits each block it
stages, with the repo's hooks and signing. The accepted baseline is what is staged, or HEAD in commit
delivery, and the unstaged tree is the work under review. That boundary at the end is the regression
boundary, and it lets features be built back to back without overlap.

A build runs in a worktree of its own on an `aipg/*` branch, so the user's edits stay out of the diff
under review. A deterministic script the operator invokes may write commits on the `aipg/*` branches it
owns, since no agent decides those commits. These are the accept, sync, and landing commits of
`tools/wt.mjs land`, the carrier commit of `tools/wt.mjs close --stage`, and the rebased commits of
`close`. The rebase of `close` adds no change of its own, and `close` moves the user's branch only by
fast-forward, or stages the change in the user's checkout without moving the branch. So every change
that reaches the user's own branches is one the user committed, an accepted block that the commit
delivery the user chose committed, or a landing fix. A landing fix is a conflict resolution or gate fix
the operator commits on `aipg/<runId>` when close refuses. It passes close's gate before it lands, and
the operator names each file it changed to the user.

### 10. Statelessness is a feature
Each agent starts cold and re-reads what it needs, which keeps every review independent and unanchored.
Never keep an agent warm to save the re-read. The cold start has a price, which #12 weighs when it sizes
agents.

### 11. Single source of truth
Each piece of working information lives in one canonical place. Every agent that needs it is handed the
path and reads it there (#2). No agent receives a copy pasted into its prompt or re-saved into a second
file, and no prompt restates a document's content. An agent may be handed more than one source when
each is distinct, such as a research agent comparing several references, since the rule forbids
duplication, not a second link. Make duplication structurally impossible with one path per fact, so
that nothing drifts out of sync. Copy only when the copy has a clearly different purpose with a
stated reason, such as a snapshot of the plan into `runs/<id>/PLAN.md` for a long-delayed resume. #2
governs content that moves verbatim when it moves. This principle governs not duplicating content unless
the copy earns its place. A file format a tool parses, counts or routes on lives in that tool (#4).

### 12. Right-size before you run
Each block builds one bounded change, which may join several small features as the next paragraph
says. A job too small to deserve a reviewed plan, such as a one-liner or a rename, is too small for the
workflow, so make the edit directly. A job too big, such as a breadth-spanning migration, is split or
built as section-mode blocks.

Every agent pays a fixed startup cost of about 50k tokens before it reads its task. The cost is the
runtime's system prompt and tool definitions plus the startup context #3 names. A new agent writes those
tokens to cache. A running agent reads its own context from cache at a tenth of the price. So each
agent gets enough work to earn its start. Join work that edits the same files and can be judged together
into one block or pass. Split it only where the parts cannot be judged together, or where a reviewer's
independence needs a fresh agent.

### 13. Laconic by subtraction
Every prompt, review file, ledger line, user note, and message maximizes signal, not shortness. Brevity
comes from deletion, never compression. Delete only three things:
- filler, such as preambles, sign-posting, self-narration, and the request restated back
- what the reader already knows, such as general knowledge, the spec quoted back, and anything already
  in the code, diff, or file in front of them
- what is not directly relevant to the action or decision at hand

Never cut information the reader needs to act. That is compression, and it is forbidden. The test is binary,
per sentence. Does the reader need this to act? If not, cut it. If so, keep all of it. A prompt gives its
agent concise instructions and does not restate content a linked file holds (#11).

The same test governs code comments and guides. A comment in an engine or tool states only the why the
code cannot show, such as a constraint, a workaround, or a measured decision, in one or two lines. It
never narrates what the code does, records history (what a line used to be, which review found it, a
date), or repeats the workflow's `CLAUDE.md`, which loads for anyone editing a file in that folder. A
guide never repeats another guide. For prompts, a guide does not count as something the reader already
has. A run launched from another project never loads this repo's `CLAUDE.md` files. A run launched from
this checkout loads a workflow guide only as #3 says. So a prompt states each rule its agent needs, once,
and cutting that rule because a guide holds it is compression.

### 14. Evidence-grounded judgment
Every score, severity, verdict, and finding names the evidence it rests on, such as a `file:line`, a lens
claim, a test output, or a source URL. The citation is precise enough that a checker can verify it
exists and supports the judgment without trusting the judge. Where no evidence exists, such as a
legitimate synthesis or an estimate, the judge marks the claim as its own judgment with its confidence
and never fabricates support. This makes review loops converge on substance, since an objection states
"cell X cites lens Y, but Y says Z" instead of one assertion against another. For reviewers the rule
reads "no evidence, no gap". For researchers it reads "a claim without a source is a hypothesis, so mark
it as one".

A severity floor that filters defects sits on a written scale. Each grade is defined by its impact on
the product, every case maps to one grade, and the size of the fix never lowers a grade. A judge never
dismisses a defect it can cite. It counts the defect as a gap, so the agent that owns the fix acts on it.
A finding a judge writes but does not count is a dismissal with no ledger line. The one exception is a
section the workflow declares and returns by count, such as refine's FYI section and investigate's
determination defects.

### 15. A missing result is its own outcome
An agent that returns nothing (died mid-run, killed, empty output) is a distinct outcome. It is never
conflated with success, a clean verdict, or a legitimately empty result set. The defect shape is the
absorbing idiom, such as `r?.findings || []`, `verdict ?? 'ready'`, or `?? -1`. Each makes the dead
path byte-identical to a real one, so a run that lost an agent reports as a run that finished. Three
rules close it:
- **Every `agent()` consumption site states its death policy.** A solo critical agent, the only
  producer of the run's product, throws, since a dead searcher looks the same as a completed one. An
  agent inside a build loop halts and parks through the same park path any failure takes. An auxiliary
  agent, such as a sweep or one lens of many, logs the death and records it in the return's `failed`
  list, or a needs-attention entry, so degraded coverage is reported and never absorbed.
- **Success is attested, and the harness reads the attestation.** An agent asked to write a file
  confirms it (`wrote_file`), and the harness reads that field. A required field that nothing reads has
  no effect (#8). The file bus then shows a death by absence, since the stage's expected file does not
  exist, and nothing downstream may fabricate a path to one.
- **Failure resumes through the normal mechanism.** There is no special recovery path. Every exit
  keeps the clean-exit invariant of Mechanics "Resume", so a run that lost an agent at any stage resumes like
  a fresh run that reads the durable trail of staging, numbered files, and ledgers, and nothing is lost. If a
  failure needs bespoke cleanup to resume, the exit path is wrong, not the resume.

### 16. Ruling out
Proving a negative needs a bound. A judge that rules something out, such as a claim it calls false, a
finding it rejects or an option it disqualifies, cites what rules it out. That is an item inside the
checked scope that contradicts the claim, cited by locator, or a complete search of that scope that found
no support. A judge that chose its own search area names it, such as the files, sources or search terms
it covered. Absence outside the checked scope is unknown, not false.

A claim that no evidence decides either way is open. The judge records it as open, with its confidence, and
never as false. A gate that requires proof, such as develop's acceptance or investigate's qualification,
still withholds its pass from an open claim, and records it as unproven, never as refuted. A measured
difference smaller than the spread across repeated measurements decides nothing, so the claim it bears
on stays open.

Every ruling names its flip, the one observation that would reverse it, so the next checker knows what
to look for. A ruling that prescribes a fix needs no separate flip, since the fix is that observation. A
ruling that cites the item contradicting the claim needs none either, since that item is what the next
checker re-reads. A sentence about the project is judged against the project's code and docs.

A choice among options has a flip too. It is the smallest change to one input, such as a score, a weight
or a measurement, that changes the winner. The choice is ROBUST when that change is larger than the
input's uncertainty, and FRAGILE when it is not. A dispute inside a fragile margin, such as one point between
two variants of the winner, is a close call that another round cannot decide without new evidence.

### 17. Judgment first
An agent judges each case against named questions and cites its evidence (#14). A fixed cutoff in place of
that judgment encodes what today's model can judge, so a more capable model then does worse than it could.

A fixed value stays only where the agent that would judge lacks the information to judge. The round budget
is one such value, since no agent inside a run's loop sees the run's trajectory. A hard limit of this kind
ends the work loudly, with the work saved and the reason recorded, and never decides an outcome in silence.
In develop, a block that hits the round budget gets one closing pass. It ships when the closing acceptance
finds no blocking gap, and each gap it leaves goes to the backlog. Otherwise it parks. The orchestrating
agent, which sees the trajectory, then judges with the user what comes next, and the record shows how to
improve the next run.

A written scale, such as the severity scale (#14), is the shared vocabulary judgments use, and is not a
cutoff. When an agent judges its own work, a doubtful case takes the safer outcome, and another agent can
audit the judgment (#5).

### 18. Verify, never trust
Every agent treats what another agent hands it as a claim, never as a fact. A claim is a finding, a
suggested fix, a fix line in an issue or backlog entry, a dismissal and its reason, a status such as FIXED
or passed, a report, a cited line, or any file an earlier agent, round or launch wrote. Before an agent
acts on a claim, it checks the claim against the source itself, such as the code, a command it runs or the
cited document, and acts on what it found. A citation tells the agent where to look and is never the
evidence itself (#14).

A suggested fix is a hint. The agent confirms that the defect the fix targets exists. It then checks the
fix against the text the fix changes, the plan and every sibling text that must agree with it. It builds
the fix that closes the confirmed cause, which may differ from the hint. A claim the agent cannot check
stays unverified. The agent says so and never acts as if the claim held (#16).

The approved plan is the one trusted input, as the statement of what the user wants. When the approved
plan is a triaged list of defects, the triage decision and the defect each entry names are the trusted
statement. Each entry's fix line stays a hint. In a workflow that runs from no plan, the brief the user
set for the launch, such as its criteria or its requirements, stands as the approved plan. Either text
can still be wrong or incomplete. An agent that finds such a gap reports it through its workflow's
route, such as develop's amendment, and never builds around it in silence.

An agent that passes a claim on unchecked is doing busy work (#4).

### 19. Lose nothing at a handoff
A handoff loses work when a fact the sending agent held does not reach the receiving agent, or when the
receiver reads a stale file as current. The sender writes the evidence, the constraint and the reason the
receiver needs to check the claim (#18) and act on it, never only the conclusion.

A file a later agent reads is provably current. A reader can tell a file this launch or round wrote from
one an earlier launch or round left, through an attestation the harness reads (#15) or a value the file
must carry. A reader never treats a file it cannot place as current.

When a run shows a loss, such as a re-raised finding, a fix that breaks text it did not read, or an agent
that re-derives what an earlier agent knew, the fix goes into the workflow's files and prompts so the next
run does not repeat it.

### 20. Required steps are an ordered list, and every choice is labeled
An agent follows prose only part of the time. A required action written as a sentence inside a paragraph is
skipped in some share of runs, and nothing shows it was skipped. So every text an agent or the operator acts
on, such as a prompt, a guide, a returned `nextStep` or a plan's Fix line, sorts its text into one of three
kinds:
- **Required steps.** Every action that must happen is a numbered step in one ordered list, placed where the
  reader starts. A step names one action and the output that shows it was done, such as a file, a line or a
  command's result. A step that runs only in some cases states its condition inside the step. A prohibition
  that #3 keeps sits inside the step it limits, or stands as a step of its own when it limits every step, and
  names no output. A step whose rule needs explaining cites the section that states the rule, in a file the
  reader is handed (#11, #13).
- **Choices.** A point where the agent decides is labeled as its choice. It names the questions to judge by,
  the evidence to cite (#14, #17) and the safer default for a doubtful case. When they direct the agent, the
  words may, can and consider mark a choice, never a required step.
- **Background.** Text that explains a step or a choice holds no required action.

Enforcement runs cheapest first. A rule that a placement or a schema field enforces costs the agent nothing
and needs no instruction (#3). Every other required action is a numbered step, which costs no tool call and
little context. A step that is still missed, or whose miss costs a run, moves into the engine or a tool that
checks it (#3), and leaves the list once that check enforces it. Anything carried between runs follows #4
instead. It rides a step the operator runs anyway and never becomes a numbered step of its own.

### 21. A plan states requirements and leaves the method to the developer
A plan block states the end goal, the requirements and the user's decisions. It leaves the method to the
developer. Every plan sentence is one of two kinds:
- **Requirement text.** The goal, a user decision, an acceptance criterion, text the block gives the
  developer to write word for word, a choice that must agree across blocks or with the repo and that a
  developer working one block cannot see (a name, a data shape, a file location, which existing pattern to
  follow), and a tool, dependency, command or API that the user chose or that research for the plan chose.
- **Method text.** Every other statement of how the developer builds the block, such as a step order, an
  internal structure, an algorithm or code.

A block's preamble `key: value` lines, such as `gate` and `test_selector`, are requirement text.

A requirement may name a tool, and the tool then fixes part of the method. Code, a command or a prescribed
method in method text enters a block only with its source or probe, from research into what the developer's
model does not already know. Routine method stays out, since the developer writes it anyway. A fix entry's
`**Fix:**` line is the one exception. It stays without a source, since #18 makes it a hint the developer
checks.

The plan author asks one question of a sentence the requirement list does not plainly name: without this
sentence, would a developer who reads only this block and the repo build something the user or another
block rejects? A yes means the sentence carries a user decision or a choice that developer cannot see, so it
is requirement text. A no makes it method text, which stays only with its source or probe.

Each plan sentence has a cost. The developer departs from a plan sentence only through a plan
amendment (#18), refine must prove each sentence against the repo, and a correction that elaborates a
sentence gives the next critic more to prove. So refine corrects plan text by kind:
- A gap in method text closes by removing the wrong text. When no other plan line states the requirement
  the removed text served, the change cuts the text back to that requirement. The change never states a
  corrected method.
- A gap in requirement text is corrected in place when the repo, the plan or a file the plan cites settles
  the one correct text. When the evidence leaves more than one correction and they differ in user-visible
  behavior, stored data or a public contract, a gap at or above refine's severity floor is a question for
  the user and ends the run `needs-answers`.

### 22. State the goal, and leave the case to the agent
A prompt gives its agent four things: the goal of its role, its tools and how to use them, who reads its
output and what they do with it, and the steps that must happen (#20). The agent judges each case from
those (#17). The aim is a short prompt that keeps the agent on its goal, and a workflow that does not grow
a rule for each case a run turns up.

A goal sentence narrows a prompt. It stands in for the case rules it implies, so it is written to replace
them, and those rules are cut with it. A goal that only adds length is bloat too.

A rule written for one case costs context in every run and makes the cases it does not name look
permitted. A required step that an agent missed follows #20. Any other gap that a run shows is closed by
the first of these that works:
1. Remove or reword the text that misled the agent.
2. State the goal that covers the case, or name the reader the output serves, and cut the rules that
   sentence now implies.
3. Put the check in the engine, a tool, a schema or a placement (#3). This fits a systemic gap, one that
   recurs across runs or whose miss costs a run, and not a single case.
4. Add a case rule.

A case rule earns its place in two ways. It states a fact the agent cannot work out, such as a path, a
format or a decision of the user. Or it raises the quality of the work, on evidence: a run or a review
shows that agents miss the case with the goal stated, and the miss costs wrong work, lost work or an extra
round. Naming a specific thing can improve what an agent produces, and such a rule stays. A change that
adds a case rule, or keeps one that a review challenges, cites that evidence (#14).

Quality outranks length. No text is cut when the cut would let work go missing, waste work or cost a run a
round it did not need. The test for a sentence is whether the agent, given its goal, its tools and its
reader, does the right thing without it. If it does, cut the sentence (#13).

This is a direction for each change, not an order to rewrite. A change that touches a prompt leaves it
shorter or the same size, or says why the added text is worth its cost.

---

## Scope

Principles #1 to #4, #6, #8, #11 to #20 and #22 are core, and every workflow honors them. #21 applies to the
workflows that build from a plan file or converge one, which are develop and refine. The rest are build-loop
rules and apply only where they fit.

- **Build loops** produce code (develop, plus audit's defects kind that feeds it). They honor every principle,
  including the staged escalating review (#5), developer-owned escalation (#7), and one staging at the end
  (#9), apart from #21 in audit's defects kind. In develop, the developer's risk judgment decides which rounds
  get a blind review (#5), and each blind review reports every finding at every tier.
- **Generative and read-only workflows** do creative divergence, information provisioning, or read-only
  auditing (brainstorm, docs, audit's enhancements kind). They write no code, stage nothing, and never
  commit, so #7 and #9 don't apply. The user is the judge, and there is no AI review gate unless the
  workflow needs one. An audit that produces an inventory still gates it (the enhancements kind verifies
  every proposal against the real code). That gate keeps the list honest and approves no change.
- **An open-ended inventory never drives an autonomous fixer.** A closed inventory, such as the defects
  kind's, which is fixed at triage, is what makes a fix loop converge. A proposal list has no such
  property, since there is always another enhancement. So a workflow that generates one stops at the
  inventory and hands it to a human. For this reason the enhancements kind has no fix-mode output and
  writes to `proposals/`, never `issues/`.
- **Convergence workflows** reach a conclusion (decide, investigate, refine). investigate and refine run
  a review loop in the spirit of #5, non-blind by design: the reviewer must see the conclusion and the
  requirements it is judged against. decide runs a bounded chain with no review loop. Each of the three
  shapes ends on something different:
  - **Bounded chain** (decide) ends at a fixed bound rather than at agreement, since a decision has no
    clean convergence point. At most `maxInvestigators` investigators run one at a time, each reading
    every earlier file and required to beat or improve it, and the chain stops early at the first one that
    shows it can add nothing. One decider then ranks every option against a fixed requirements rubric, and
    one final reviewer verifies the ranking against its sources and corrects each error it can prove. No
    stage loops back, so the most agents the run starts is known at launch.
  - **Plan review** (refine) converges on one round in which a read-only critic finds no gap at or above
    a fixed defect floor. The critic judges only whether the plan's text is correct, so what the plan
    does not say never counts. Its editor checks each gap against the plan and the repo before folding
    it, and declines one that fails the check. The editor changes only the plan file, and only what a
    gap names. It closes each gap by its kind of text, and declines a gap whose only closing edit adds
    method text (#21).
  - **Search** (investigate) converges on coverage, an evidenced claim that nothing qualifying was left
    unsearched, which an adversarial critic may contest. Candidates are found round by round instead of
    generated up front. The ledger of what already failed makes each round diverge instead of circling.
    Since the product is a claim about absence, the engine keeps its terminal states distinct. Running
    out of rounds, running out of tokens, and proving nothing can qualify are three different facts, and
    folding any pair together lets fatigue pass as proof. For the same reason every solo critical agent
    throws when it returns nothing (#15).

## Mechanics

- **How files iterate.** The harness tracks the round number and hands each reviewer the exact output
  path (`…/quality-review-<round>.md`). The reviewer writes its findings there verbatim and returns a
  thin verdict. The developer is handed the path of the most recent review that flagged issues and reads
  it directly. Round N+1's developer is a fresh agent that rediscovers state from the working tree and
  that one review file. develop writes each launch's round files in a launch folder of their own, so a
  relaunch that numbers its rounds from 1 never replaces a round file an earlier launch wrote.
- **First round.** The working tree must be clean of unstaged changes at the start. The main agent
  ensures this beforehand (#4), and the round-1 developer confirms it as its first act. If the tree is
  dirty, the developer halts before any reviewer is spawned. The check exists because the unstaged tree
  is the reviewers' scope, so a dirty start attributes someone else's work to the run. Verifying a
  precondition differs from an agent that establishes it, so there is no baseline agent or progress
  file. On round 1 there is no review file and nothing to address, and the developer implements the
  plan.
- **Park, don't discard.** Work that cannot pass within its round budget is saved as a commit on a
  branch and then cleared from the tree. It is never deleted or left unstaged. Clearing is required,
  since the next unit's blind diff must be clean and the tree must be buildable. Destroying the work
  never is. One backlog entry links the branch. The parked commit is the work itself, so it is
  product, one of #6's listed outputs.
- **Resume.** There is no progress file by design (#6). Durable progress is git staging plus the
  numbered review trail, which develop keeps in one launch folder per launch. Every terminal exit
  leaves the tree clean, with accepted work staged and unfinished work parked. So a resumed run starts
  from the same clean baseline as a fresh one, and the round-1 precondition applies unconditionally,
  including on resume. A parked unit's work lives on its
  branch. develop continues the unit from that branch through the backlog entry that links it. This invariant
  is load-bearing, since an engine that halts leaving work in the tree would false-halt its own resume.
- **Run identity and relaunch.** A `runId` names one piece of work. Every launch of that work keeps
  it. A plan, its refine runs and every develop run that builds it share one `runId`. A debug review
  and the develop runs that fix its issue files share one too. A relaunch keeps the `runId` and passes
  no `resumeFromRunId`. An engine hand-back that says "fresh run" means a relaunch, never cleared
  state. A replay is a relaunch that also passes the Workflow tool's `resumeFromRunId`, so agents whose
  prompts are unchanged return from cache. Unrelated new work takes a new `runId`. Nobody clears
  run-state, so a halted run keeps its ledgers and user notes, and a new `runId` never reads stale
  ones. `DISMISSED-<id>.md`, `AMENDED-<id>.md`, `NEEDS-USER.md` and `DECISIONS.md` are cumulative across
  every launch of one `runId`, and develop's relaunch retires a line or an amendment there and removes
  none (#6).
  Choosing the `runId` is pre-run setup (#4), not an engine job.
  Six engines write each launch's record files in a launch folder of its own: refine, investigate's run
  phase, develop, audit, decide and brainstorm. The pre-launch command `tools/launch.mjs reserve
  <stateDir>` creates the next `<stateDir>/launch-<n>/` and prints it, and develop reserves it through
  `plan-edit.mjs args --reserve <stateDir>`. Each such engine takes that folder as its required `launchDir`
  arg and throws when it is missing or is not a `launch-<n>` folder directly inside its own stateDir. A
  launch writes its records only there: refine's critique files, investigate's reviews and determination,
  develop's round files, audit's review and candidates files, and every file decide and brainstorm write.
  So no launch replaces a record an earlier launch wrote, and a file in a launch folder exists before its
  writer runs only when an interrupted attempt of the same launch left it. The state a later launch reads
  stays in the stateDir: refine's `DISMISSED-PLAN.md` and `NEEDS-USER.md`, investigate's `options/`,
  `DISQUALIFIED.md`, `SEARCHED.md` and `NEEDS-USER.md`, develop's `gate/DISMISSED-<id>.md`,
  `AMENDED-<id>.md`, `NEEDS-USER.md`, `question-<id>.md` and `DECISIONS.md`, and audit's issue and proposal
  files. decide and brainstorm carry no state from one launch to the next. A `--keep <path>` of the reserve
  command copies a file or folder into the launch folder's `kept/` as it was before the launch. A replay
  passes the replayed launch's `launchDir`, and every other launch passes a newly reserved one. docs takes
  no launch folder, since every file it writes belongs to the doc set it curates in place, and a new set
  goes to a new `outDir`.
- **Shared return fields.** Every return of every engine carries `nextStep` and `failed`.
  - `nextStep` is a non-empty string holding the operator's next action, such as present, triage,
    relaunch or replay, with the files and caveats that action needs. It names the id of every `failed`
    entry, so an operator who reads only `nextStep` still learns what is missing.
  - `failed` is an array, empty when no auxiliary agent died, failed to attest its file, or returned a
    result the engine could not fully match. Each entry is `{ id, stage }` plus any keys the engine
    needs. `id` is the lens, source or unit id the agent served, or the role name of a single agent
    such as develop's `sweep`. `stage` is the lowercased title of the phase the agent ran under.
  - An engine or phase that can halt (develop, refine, decide and investigate's run phase) also returns
    `status`, `halted` and `haltReason` on every return. `status` reads `<token> (<meaning>)`, and the
    meaning describes the state without instructing the operator. Every instruction lives in
    `nextStep`. A per-block status a return carries, such as each develop `ledger` entry's `status`,
    reads `<token> (<meaning>)` the same way. `haltReason` is a non-empty cause when `halted` is true,
    and an empty string otherwise.
  - No return carries a field whose value never changes, such as a constant `phase`. investigate's
    `phase` names which of its two phases ran, so it stays.

---

## Workflow review checklist

Use these as yes/no checks when reviewing any workflow.

- [ ] Does the harness pass only control signals (paths, counts, booleans) and never paraphrased
      content? (#1)
- [ ] Does every agent that needs the spec or plan read it verbatim from its file, with no
      parse-and-rebuild step? (#2)
- [ ] Is every blind agent blind by placement (no path, not in its directories) instead of by instruction?
      Does every prohibition left in a prompt guard a rule that nothing else enforces? (#3)
- [ ] Could any agent be eliminated, with its job folded into another agent, the harness, or the main
      agent's pre-run setup, without losing quality? If yes, eliminate it. Does everything carried
      between runs ride a step the operator must run anyway, with nothing left for someone to
      remember? Is every tool or runtime limit an agent would hit that the tool or engine can lift
      fixed there? Is every limit no code can lift handled once per command, in one engine constant
      that renders how agents run that command, with no other workaround in a prompt? Does every file
      format a tool parses, counts or routes on live in that tool, which supplies the skeleton and
      prints the format, with no prompt restating it? (#4)
- [ ] Must an unbiased code review pass before the plan-aware acceptance review runs, on a block's
      first build, on each change judged as needing review and on the next change after the acceptance
      review finds a risk answer wrong? (#5)
- [ ] Are the only files written the numbered inter-agent reviews, develop's risk files and debug's
      `reviews/<unit>-<lens>.md` reviewer messages, the developer's terse
      `DISMISSED-<id>.md` ledger and `AMENDED-<id>.md` (or investigate's `DISQUALIFIED.md` and
      `SEARCHED.md`), the full user-facing `NEEDS-USER.md` and develop's `question-<id>.md`, `DECISIONS.md`,
      and the workflow's own product (`issues/`, `proposals/`, `variations/`, decide's `investigations/`,
      `scripts/` and decision files, investigate's `options/` and `DETERMINATION.md`, the docs set and
      `INDEX.md`, develop's `SWEEP.md` and backlog files, a parked block's commit)? Any status, summary,
      progress, or "what I did" file is narration and a violation, including one that restates numbers the
      harness already has. (#6)
- [ ] Does the blind reviewer read the dismissed ledger from its own `gate/` directory (#3) and no prior
      review file (its own round file that an interrupted attempt of its launch left, or an earlier launch
      in an engine that keeps no launch folders, is read only at its write step), and the acceptance stage
      the ledger, user notes and every earlier review file of its block? (#5)
- [ ] Can a reviewer contest a wrong dismissal, and must the developer then fix or escalate it and never
      silently re-dismiss it? (#5)
- [ ] Does the developer own ambiguity resolution and log declines tersely? Is it the only thing that
      stops for the user, stopping its block immediately on a hard blocker and halting the run only when
      later work depends on that block? (#7)
- [ ] Do return schemas hold decisions only, with content in files? (#8)
- [ ] Does every return carry the shared return fields (Mechanics)?
- [ ] Is there a single staging step, at the end, on pass, with a commit only in the commit delivery the
      user chose, and does a build reach the user's branch only through `wt.mjs close`? (#9)
- [ ] Does every terminal outcome leave the working tree clean, with unfinished work saved as a commit
      on a branch instead of discarded or left unstaged? Does a backlog entry link that branch?
      (Mechanics)
- [ ] Is each fact kept in one canonical place, with agents linked to it and never handed copies or
      restated content? Does every copy serve a clearly different, stated purpose? (#11)
- [ ] Is every prompt, review, and ledger line laconic by subtraction, with filler, known context, and
      irrelevant detail cut and nothing the reader needs to act on compressed away? Does every code
      comment state only a why the code cannot show, with no history and nothing the folder's
      `CLAUDE.md` already says? (#13)
- [ ] Does every score, severity, verdict, and finding cite checkable evidence (file:line, source, lens
      claim) or mark itself the judge's own judgment with a confidence? Are there no asserted numbers
      and no fabricated citations? Does every severity floor sit on a written impact scale where the
      size of the fix never lowers a grade? Does every judge count each defect it writes, with no notes
      section outside a declared section returned by count? (#14)
- [ ] Does every `agent()` consumption site have an explicit death policy (solo critical throws, build
      loop halts and parks, auxiliary logs and records it in the return)? Is there no absorbing idiom
      (`|| []`, `?? default`) that makes a dead agent identical to a legitimate outcome? Does the harness
      read every write-attestation field? (#15)
- [ ] Can a run that lost an agent at any stage resume through the same mechanism as a normal resume
      (clean tree and durable trail), with no bespoke recovery step and nothing lost? (#15)
- [ ] Does every ruling-out verdict cite its evidence, keep an unsettled claim open and name its flip?
      (#16)
- [ ] Does a fixed cutoff decide something an agent with the information could judge? Does each hard
      limit end the work loudly, with its state saved? (#17)
- [ ] Does every agent check each claim it receives (finding, suggested fix, fix line, dismissal, status,
      report, an earlier agent's file) against its source before acting on it, with the approved plan the
      one trusted input and a gap in it reported, never built around? (#18)
- [ ] Does every handoff carry the evidence, constraint and reason the receiver needs, and can every reader
      tell a current file from one an earlier launch or round left? (#19)
- [ ] Is every required action that no placement, schema field, engine or tool check enforces a numbered
      step in one ordered list, with the output that shows it was done? Does each prohibition #3 keeps sit
      inside the step it limits, or stand as a step of its own when it limits every step? Is every choice
      labeled with its questions, the evidence to cite and its default, and does no background paragraph
      hold a required action? (#20)
- [ ] Does every plan block hold requirement text and leave routine method to the developer, with each
      prescribed method other than a fix entry's `**Fix:**` line carrying its source or probe? Does plan
      review close a gap in method text by removing text, never by stating a corrected method? (#21)
- [ ] Does each prompt state its role's goal, its tools and the reader of its output, with no rule left that
      the goal implies? Is each rule for one case that the change under review adds a fact the agent
      cannot work out, or a rule with cited evidence of the miss it prevents? (#22)
