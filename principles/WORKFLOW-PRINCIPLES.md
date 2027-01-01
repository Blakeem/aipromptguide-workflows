# Workflow Principles

Design rules for workflows that run agents from a script. Use them to write a workflow and to review one.

Three terms:
- **Harness**: the workflow script. It has no context window or tools. It sequences agents and branches on
  the values they return.
- **Agent**: one call from the harness. It starts cold with its prompt, works with its tools, returns one
  structured value and ends.
- **Operator**: whoever launches a run and acts on its result, a person or the session agent that launched
  it.

## What belongs in this file

A principle holds for any workflow, in any repo. It names no file, tool or workflow of this repo. It is one
paragraph: the rule, why it holds, and a test a reviewer can apply. A rule for one workflow lives with that
workflow, as a comment at the code it explains or in that workflow's guide. Cite a principle by its name.

This file changes only by the owner's decision. A gap found in it is recorded in the backlog, and a test
pins the file's content.

## Principles

### The harness routes, and files carry content
The harness sequences agents and passes only control values, such as a path, a round number or a verdict.
Agents exchange content through files, and each reader reads the file its author wrote. A return holds only
the control values the harness branches on or passes to a later agent. **Why:** a paraphrase or a rebuilt
copy between agents loses fidelity and adds bias. **Test:** every return field is read by a harness branch
or passed on by the harness, and no content passes through the harness.

### One path per fact
Each fact lives in one place, and an agent that needs it is handed the path. A copy exists only for a
different purpose that is stated, such as a prompt that states a rule for an agent that may load no guide.
A file format that code parses lives in that code, which prints the format and checks the file by the same
grammar. **Why:** two copies drift apart. **Test:** each fact a prompt or file shares with another reaches
its reader as a path, or as a copy whose purpose is stated beside it, and no prompt restates a format that
code parses.

### Hide by placement
An agent that must not see a document never receives its path, and the document never sits where that agent
reads. Its prompt does not mention the document. **Why:** an instruction not to read a document tells the
agent the document exists, and it fails in some share of runs. **Test:** nothing the agent is handed, and
nothing the runtime gives every agent at startup, names or restates the document.

### Enforce before you prohibit
A rule is carried by the cheapest thing that makes it hold. Placement or a schema field comes first, since
it costs the agent nothing. Every other action that must happen is a numbered step in the prompt. A step
that agents still miss, or whose miss costs a run, moves into a check in the harness or a tool. A
prohibition stays in a prompt only where none of these enforces the rule and no step the agent takes
prevents the act. A limit of a tool or of the runtime that code can lift is fixed in the tool or the
harness, never worked around in a prompt. A limit no code can lift is handled once, in one harness value
that renders how every agent runs the command it limits. **Why:** an enforced rule costs the agent no
attention and cannot be skipped. **Test:** each "do not" left in a prompt guards something that nothing
else enforces.

### No busy work
No agent runs for a job that the harness or the operator can do without loss of quality, and no role only
loads, copies or records. State carried between runs is read or written by a step the operator runs anyway,
never by a step someone must remember. **Why:** each agent and each manual step costs tokens, time and a
chance of error. **Test:** removing any agent would lose a judgment, and each state carried between runs is
read or written by a step that no launch can skip.

### Cold agents, split only for an independent judgment
Every agent starts cold and reads its inputs again. No agent is held open to skip a reread. Each start has
a fixed cost, so work that can be judged together is joined, and it is split only where a judgment needs
independence. **Why:** a cold start keeps each judgment independent of the last one. **Test:** each split
names the judgment that needs a fresh agent.

### Blind review before informed review
This principle applies to a workflow that builds to a spec. The work passes a review that sees only the
work before a review judges it against the spec. Each round's blind reviewer is fresh. It reads the ledger
of declined findings and never an earlier review. The informed review reads every earlier finding after its
own first judgment and confirms each stays closed, so it is the regression check. A reviewer may contest a
dismissal once, and the builder then fixes or escalates it. A builder skips the blind review only on a
recorded risk judgment that the informed review audits. **Why:** a reviewer that knows the goal reads the
code as the plan intended. A fresh reviewer catches the defect beside the last finding, and the ledger
keeps settled findings from returning. One contest per dismissal bounds the loop and keeps a wrong
dismissal from hiding a real defect. **Test:** the blind reviewer is handed the ledger, and no spec or earlier
review. Each skipped review has an audited risk record, and the informed review confirms every
earlier finding closed.

### One owner of judgment calls
This principle applies to a workflow that builds to a spec. One role decides each ambiguity on cited
evidence and is the only role that stops for the user. It escalates only a choice that changes user-visible
behavior, stored data or a public contract and that no evidence it can read or check decides, or a blocker
outside its scope. It records each default it takes where the user reads it. A blocked unit stops itself
and the work that depends on it. **Why:** questions from several roles stall a run on what one informed
role could decide. **Test:** every question that reached the user changes behavior, data or a contract.

### Accepted work stays apart from work under review
This principle applies to a workflow that builds to a spec. Work under review holds only the run's own
changes, so a run starts from a clean tree or a checkout of its own. Only the last check a unit of work
must pass moves it into the accepted baseline, the state later work is compared against, and only on pass.
Every exit leaves a clean state. Accepted work is in the baseline. Unfinished work is saved where a later
run can continue it, never discarded or left in the working tree. Each change the workflow puts on the
user's branch was accepted, in the form the user chose, such as staged or committed. **Why:** the baseline
is the regression boundary, and a clean exit lets a relaunch start as a fresh run does. **Test:** a run
that stops at any point can be relaunched with no cleanup step, and a review never sees a change the run
did not make.

### A run writes messages, ledgers, user notes and product
A run writes four kinds of file: the messages agents exchange, the ledgers of settled judgments, the notes
the user must read, and the product the run exists to make. It writes no narration, such as a status file,
a summary or a report of what an agent did. A ledger only grows. A line that stops applying is marked
retired, not removed. A shared ledger has one writer at a time, and agents that run in parallel each write
a file of their own. **Why:** narration restates what the harness or the files already hold, and nobody
checks it. **Test:** each file a run writes has a named reader that acts on it.

### Evidence for every judgment
Every score, severity, verdict and finding names evidence a checker can verify without trusting the judge,
or is marked as the judge's own with its confidence. A severity grade comes from a written scale of impact,
and the size of the fix never lowers it. A judge counts every defect it writes as a gap. A finding it
writes and does not count is a dismissal with no ledger line, unless it sits in a section the workflow
declares and returns by count. **Why:** a review converges when an objection cites evidence against
evidence. A grade with no written scale, or one lowered for a small fix, lets a real defect fall under the
floor unfixed. **Test:** a second agent can open each citation and find the support. Each judgment with no
citation is marked as the judge's own, and every finding a judge writes is counted or sits in a declared
section.

### Ruling out needs a bound
Ruling something out cites an item that contradicts it, or a complete search of a named scope. Absence
outside that scope is unknown, and a claim that no evidence decides stays open. A gate that requires proof
withholds its pass from an open claim. A difference smaller than its input's uncertainty, such as the
spread of repeated measurements, decides nothing. A choice among options is fragile when the smallest input
change that flips its winner lies inside that input's uncertainty, and another round cannot decide a
fragile choice without new evidence. A ruling names the observation that would reverse it. **Why:** a
search that found nothing proves nothing about where it did not look. **Test:** each ruling names its scope
and what would reverse it, and no pass or winner rests on a margin inside its input's uncertainty.

### Verify, never trust
An agent treats what another agent wrote as a claim, and checks it against the source before it acts. A
suggested fix is a hint. The agent confirms the defect, checks the fix against every text that must agree
with the text it changes, and builds the fix for the confirmed cause. The statement of what the user wants,
such as an approved plan, is the one trusted input. An agent that finds a gap in it reports the gap through
the workflow's route, and departs from the statement only on verified evidence and with a record the user
reads. **Why:** an unchecked claim passes one agent's error to every agent after it. **Test:** each action
on a claim follows a check of that claim, and each departure from the approved statement has a record the
user reads.

### A missing result is its own outcome
An agent that returns nothing is never read as success, as a clean verdict or as an empty result. Each
place that uses an agent's return states what happens when the agent dies. An agent confirms each file it
was asked to write, and the harness reads that confirmation. A fixed limit that ends the work reports it to
the user as its own outcome, with the work saved and the reason recorded. **Why:** a default value makes a
dead agent look the same as a finished one. **Test:** killing any agent changes the outcome the run
reports.

### Lose nothing at a handoff
A sender writes the evidence, the constraint and the reason the receiver needs, never only the conclusion.
A reader can tell a file this launch or round wrote from one an earlier launch left, and treats a file it
cannot place as stale. **Why:** a fact that does not cross the handoff is found again or missed, and a
stale file read as current misleads. **Test:** the receiver can check and act with what it was handed, and
each file a reader reads can be placed in this launch or round, such as by a write confirmation the harness
reads or a value the file carries.

### Judgment over fixed cutoffs
An agent judges each case against named questions. A fixed cutoff, such as a round budget, stays only where
the judging agent lacks the information to judge. A doubtful case takes the safer outcome. **Why:** a
cutoff encodes what one model could judge, and a more capable model then does worse than it could.
**Test:** each fixed value names what the judging agent cannot see.

### Process is explicit, and problem solving is the agent's
A text that directs an agent, such as a prompt or a plan, states what agents share: the goal and
requirements, the user's decisions, the tools and how to run them, each name, shape or location that must
agree across parts, the place and form of each output, and who reads it. A plan also states the owner of
each shared thing and the outcome of each case that can go wrong. A sentence that says to do
something names what to do it with and where the result goes. Each action that must happen is a numbered
step that names its output, and each point where the agent decides is labeled as its choice. How to meet
the requirements is left to the agent. A method is written down only when the agent's model lacks it, with
its source. **Why:** agents cannot guess what they share, and a prescribed method stops a capable agent
from finding a better one. An agent follows prose only part of the time, so a required action inside a
paragraph is skipped in some runs with no sign of the skip. **Test:** an agent that reads only this text
and the repo knows what to produce, with what and for whom. Each action that must happen is a numbered
step, and each sentence that tells the agent how to solve the problem names its source.

### Write concisely, and edit by subtraction
This principle covers the words an agent or a user reads: a prompt, a plan, a guide, a README, a comment or
a message. A concise text holds each sentence its reader needs to act and no other. Cut filler, what the
reader already knows and what is not relevant, and never compress what the reader needs. Each sentence has
a named reader and sits in the cheapest place that reader loads: a comment at the code, a document read on
demand, a guide that loads for a folder, then a prompt. A prompt still states every rule its agent needs,
since the agent may load no guide. Change such a text by the smallest edit that works, and prefer a cut. A
gap that a run shows in a text closes by the first of these that works: remove or reword the words that
misled, state the goal that covers the case and cut the rules it implies, enforce the rule as "Enforce
before you prohibit" orders, and last add a rule for the case. A rule for one case stays only when it
states a fact the reader cannot work out, or when evidence shows that agents miss the case with the goal
stated. Quality outranks length, so no cut is made that lets work go missing or costs a round. **Why:**
every sentence costs each reader context in every run, and a rule added for each case makes the cases it
does not name look permitted. **Test:** for any sentence, name the reader who acts on it, and for any added
sentence, the reason it was added.

### A workflow builds only what the user approved
A workflow changes code without asking the user only for work the user approved, such as a plan, a list of
defects the user triaged, or a class of small fixes with one clear answer that a standing setting of the
user allows. A workflow that searches for improvements as its job ends at its list and hands the list to
the user. It applies none of them. **Why:** a triaged list of defects is finite, so a loop that fixes it
ends. A list of possible improvements always has another item, so a loop on it never ends and changes what
nobody asked for. **Test:** every change a workflow makes traces to a plan, a triaged list or a standing
setting the user chose, and no workflow builds from a list of improvements it was launched to find.
