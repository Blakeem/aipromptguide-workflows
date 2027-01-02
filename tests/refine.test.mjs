// refine/refine-cycle.mjs — the convergence loop's failure battery.
// Focus: everything that is NOT a clean round. This loop's ONLY success signal is "a critic ran, read the
// ledger, and found nothing at or above the floor", and every case below is a way that signal can be
// forged — a critic that died, a critic that reports findings it never wrote down, an editor that reports
// folds that reached no file, a fold that left the plan unparseable, and garbage counts that would make a
// NaN ledger read as a clean one. The happy path is exercised by real runs (tests/CLAUDE.md §6).
//
// Deliberately NOT duplicated here, because each is a CROSS-ENGINE table a per-engine copy would drift
// from: the per-role dead-agent sweep (dead-agent.test.mjs), the numeric-bound sweep (static.test.mjs),
// and role/throw/terminal coverage (flow-coverage.test.mjs). What the arg cases below add is the ROUND
// ordering those tables cannot see — the throw lands before the first opus critic is ever spawned.
import { readFileSync } from 'node:fs';
import { runEngine, runTrace, throwsWith, readMeta, REPO_ROOT, section, ok, eq } from './harness.mjs';
import { pinRoleMaps, pinWriteNotes, pinFileWriteNote } from './role-map-pin.mjs';

const ENGINE = 'workflows/refine/refine-cycle.mjs';

// planPath resolves OUTSIDE the target repo, which is what keeps the plan and the critique files away
// from develop-cycle's blind reviewer. A path inside the repo only warns, so it would prove nothing here.
const baseArgs = { runId: 't', root: 'E:/r', target: { repo: 'E:/repo' }, planPath: 'E:/plans/bus.md', blockTool: 'E:/r/tools/plan-block.mjs', launchDir: 'E:/r/runs/t-refine/launch-1' };
const run = (respond, args = baseArgs, budget) => runEngine(ENGINE, { args, respond, budget });

// The healthy returns of tools/flows/refine.flow.mjs less fyi_count, relayed_request and the editor's
// needs_user, limits_cut and questions, with the editor's `declined` pinned to 0 so the ledger-sum case below is the
// only place that varies it.
const CLEAN     = { wrote_file: true, gap_count: 0, question_count: 0 };
const GAPS      = { wrote_file: true, gap_count: 2, question_count: 0 };
const QUESTIONS = { wrote_file: true, gap_count: 0, question_count: 1 };
const UNWRITTEN = { wrote_file: false, gap_count: 2, question_count: 0 };
const FOLD_OK   = { wrote_file: true, folded: 2, declined: 0, plan_parses: true };

// Every terminal state is its own fact, so each is asserted verbatim rather than by a substring: folding
// any pair of them together is how an unconverged plan gets handed to a build engine as a finished one.
const CONVERGED     = 'converged (one clean round: no gaps at or above the floor, no questions)';
const NEEDS_ANSWERS = 'needs-answers (the critic or the editor raised questions only the operator can settle)';
const CONTESTED     = 'dismissal-contested (the editor escalated a contested dismissal to NEEDS-USER.md)';
const EXHAUSTED     = 'rounds-exhausted (the confirm round at the round budget found gaps, left open in the plan - the plan is NOT converged)';
const EDITOR_DEAD   = 'BLOCKED (the plan editor returned nothing - it was skipped or died and may have partly edited the plan file)';
const NO_CRITIQUE   = 'BLOCKED (the critic did not confirm writing its critique file, which every round writes - the round has no record)';
const NO_FOLD       = 'BLOCKED (the editor reported folded gaps but did not confirm writing the plan file - the fold exists nowhere)';
const PLAN_BROKEN   = 'BLOCKED (the folded plan file no longer parses - every later consumer reads it)';

// Each terminal's instructions live in nextStep, never in status, so its clauses are asserted with
// baseArgs' real paths.
const STATE    = 'E:/r/runs/t-refine';
const LDIR     = `${STATE}/launch-1`;
const LIST     = `node 'E:/r/tools/plan-block.mjs' 'E:/plans/bus.md' --list`;
// A relaunch reserves a new launch folder, and a replay keeps its launch's folder and reserves none.
const relaunchFrom = (launchDir) => `A relaunch takes the same args and runId with a newly reserved launchDir in place of ${launchDir}, and no resumeFromRunId, which keeps the stateDir and its ledger ${STATE}/DISMISSED-PLAN.md.`;
const RELAUNCH = relaunchFrom(LDIR);
const LAUNCH_PATH = 'start the pre-launch command with run_in_background, end the turn, and call the Workflow tool in the turn its notification starts';
const LAUNCH = `run node 'E:/r/tools/plan-block.mjs' 'E:/plans/bus.md' --list in the foreground, and once it exits 0, ${LAUNCH_PATH}. That pre-launch command is node 'E:/r/tools/launch.mjs' reserve '${STATE}' --keep 'E:/plans/bus.md', and launchDir is the folder it prints`;
const REPLAY = `${LAUNCH_PATH}. A replay keeps its launchDir, so that pre-launch command is ${LIST}, which reserves no launch folder`;
const REPLACE_NOTE = 'The file exists before you write it only when an interrupted attempt of this launch left it, which a replay meets, so Read it first, if it exists, and then replace its entire content.';
const DEVELOP_CLAUSE = 'Then build the plan through the develop guide\'s §0, which takes the user\'s approval of E:/plans/bus.md at its step 12, once its steps 10 and 11 give the approval summary\'s values: continue at develop §0 step 9 when develop §0 step 8 started this refine run, or else work develop §0 from its step 1.';
const handBack = (out, halted, clauses, where) => {
  eq(out.halted, halted, `${where}: halted`);
  ok(halted ? /\bround \d+\b/.test(out.haltReason) : out.haltReason === '',
    `${where}: haltReason ${halted ? 'names the round it halted in' : 'is empty'} (got ${JSON.stringify(out.haltReason)})`);
  for (const c of clauses) ok(String(out.nextStep).includes(c), `${where}: nextStep says "${c.slice(0, 70)}"`);
  eq(JSON.stringify(out.failed), '[]', `${where}: failed is empty`);
};

const firstRound = (a, b) => (label) => (/r1$/.test(label) ? a : b);

// ---------------------------------------------------------------------------------------------
// Convergence — the two shapes that legitimately end the loop
// ---------------------------------------------------------------------------------------------
section('a clean first round converges, and is the one path that spawns no editor at all');
{
  const { out, labels, byLabel } = await run({ 'plan-critic': CLEAN });
  eq(byLabel('plan-critic').length, 1, 'one critic ran');
  ok(!labels.some((l) => l.startsWith('plan-editor')), 'and no editor — a clean round has nothing to fold');
  eq(out.status, CONVERGED, 'status');
  eq(out.rounds, 1, 'on round 1');
  eq(out.openGaps, 0, 'with no open gaps');
  eq(out.lastCritique, 'E:/r/runs/t-refine/launch-1/plan-critique-1.md', 'and the clean round\'s critique file is named, since every round writes one');
  handBack(out, false, [
    `Audit ${STATE}/DISMISSED-PLAN.md before trusting the converge, since each declined gap and each part of a folded gap the editor left out is a judgment call.`,
    DEVELOP_CLAUSE,
  ], 'converged');
  // The refine guide's checklist audits the ledger before develop's §0 takes the approval.
  const step = String(out.nextStep ?? '');
  ok(step.indexOf('Audit ') !== -1 && step.indexOf('Audit ') < step.indexOf(DEVELOP_CLAUSE),
    'the audit clause comes before the develop clause');
  ok(!step.includes('Hand the plan') && !step.includes('plan-edit.mjs args'),
    'and nextStep takes no approval and derives no args, since develop\'s checklist owns both');
  ok(typeof out.nextStep === 'string' && !/FYI|relaunch/.test(out.nextStep),'a converge with no below-floor findings sends nobody to an FYI section and relaunches nothing');
}

section('an FYI-only round writes its critique file and still converges, naming that file');
// One rule for the critic: below-floor findings need the file, so an FYI-only round writes it and returns
// zero counts. The engine must read that as convergence, not as a round with something to fold.
{
  const { out, labels, prompt } = await run({ 'plan-critic': { wrote_file: true, gap_count: 0, question_count: 0, fyi_count: 2 } });
  const p = prompt('plan-critic').replace(/\s+/g, ' ');
  ok(p.includes('A round with FYI items and no gaps or questions writes the file'),
    'the critic is told an FYI-only round writes the file');
  ok(p.includes('Write the file EVERY round and return wrote_file=true.'),
    'the critic is told to write its file every round');
  ok(p.includes('A round with nothing at all writes the one line "No gaps." and returns all three counts 0.')
    && !p.includes('writes NOTHING') && !p.includes('wrote_file=false'),
    'and that a round with nothing at all writes "No gaps.", never nothing');
  ok(p.includes('and count them in fyi_count'), 'the critic is told to count its FYI items');
  eq(out.status, CONVERGED, 'status');
  ok(!labels.some((l) => l.startsWith('plan-editor')), 'with no editor spawned for FYI items');
  eq(out.lastCritique, 'E:/r/runs/t-refine/launch-1/plan-critique-1.md', 'and the FYI file is named as the last critique');
  eq(out.belowFloor, 2, 'and the return carries the FYI count, so the operator knows that file holds findings');
  handBack(out, false, [
    `Show the user the FYI section of ${LDIR}/plan-critique-1.md with the plan, since no editor folded its 2 item(s).`,
    'The user can add an item to a block before approving.',
    DEVELOP_CLAUSE,
  ], 'converged with FYI items');
  const step = String(out.nextStep ?? '');
  ok(step.indexOf('Audit ') < step.indexOf('Show the user the FYI') && step.indexOf('Show the user the FYI') < step.indexOf(DEVELOP_CLAUSE),
    'the clauses run audit, FYI, then develop, in the refine checklist\'s order');
}

section('the critic writes the FYI section only in a round with no gap and no question, grouped by location');
{
  const { prompt } = await run({ 'plan-critic': CLEAN });
  const p = prompt('plan-critic').replace(/\s+/g, ' ');
  const fyi = p.slice(p.indexOf('THE FYI SECTION is'), p.indexOf('SETTLED DECISIONS -'));
  ok(fyi.length > 0, 'the prompt has an FYI section paragraph before the settled decisions');
  ok(p.includes('Below-floor findings are wrong plan text graded minor, never an omission. EXCLUDE them from gap_count and write them only in the FYI section.'),
    'a below-floor finding is wrong plan text, never an omission, and stays out of gap_count');
  ok(fyi.includes('Write it ONLY in a round with no gap at or above the floor and no question, which is the converged round. A round with any gap or question leaves it out and returns fyi_count 0.'),
    'the FYI section is written only in the converged round, and any other round returns fyi_count 0');
  ok(!p.includes('Re-list') && !p.includes('earlier FYI') && !p.includes('plan-critique-0'),
    'no sentence tells the critic to re-list an earlier FYI item or points at a previous critique file');
  ok(fyi.includes('Head it "## FYI", number its items F1, F2 across the entire section, and count them in fyi_count.'),
    'the section is headed FYI, numbered F1, F2 across the entire section, and counted in fyi_count');
  const at = ['One subsection per block that has below-floor findings, headed by the block id.', '"File preamble":', '"Outside the plan":'].map((s) => fyi.indexOf(s));
  ok(at.every((i) => i > 0) && at.every((i, n) => n === 0 || i > at[n - 1]),
    'the subsections run per block, then File preamble, then Outside the plan');
  ok(fyi.includes('A below-floor item names its class, its evidence and one suggested change, or each correction when SCOPE RULE 5 makes it an FYI item.'),
    'a below-floor item names its class, its evidence and one suggested change, or each correction that SCOPE RULE 5 leaves');
  ok(fyi.includes('"File preamble": a finding in plan text above the first block, other than the file keys, at any grade, since no developer reads that text. A file-key finding below the floor goes here too.'),
    'a finding in plan text above the first block, other than the file keys, goes in File preamble at any grade, and so does a file-key finding below the floor');
  ok(!/"Preamble"/.test(p), 'no subsection is named bare Preamble, which the block metadata paragraph already uses for a block\'s key run');
  ok(fyi.includes('"Outside the plan": a real defect that no plan text holds, in a file you read to judge the plan, with its file and line. Write it at every floor, minor included. Never search further for one.'),
    'Outside the plan holds defects no plan text holds, in a file the critic read for the plan, each with its file and line, at every floor, and the critic never searches further');
  ok(!p.includes('A gap never invites the editor to fold an FYI item.') && !p.includes('then the FYI section, then a QUESTIONS section'),
    'the critique file layout puts no FYI section beside the gaps the editor reads');
  ok(p.includes('You write only your critique file E:/r/runs/t-refine/launch-1/plan-critique-1.md, E:/r/runs/t-refine/NEEDS-USER.md, and a probe\'s files'),
    'the opening write list names the critique file by its path');
}

section('the critic\'s required actions are numbered steps, the ledger read first');
// A critic that skips the ledger re-raises declined or USER-RULED gaps, which costs a round each time.
{
  const { prompt } = await run({ 'plan-critic': CLEAN });
  const p = prompt('plan-critic').replace(/\s+/g, ' ');
  const steps = ['PROCEDURE:', `1. (when ${STATE}/DISMISSED-PLAN.md exists) READ it FIRST`, '3. WRITE', '4. (when you have a question)',
    '5. (in the converged round', '6. Do NOT modify the plan file', '7. Return via the schema.', 'THE DEFECT BAR -'].map((s) => p.indexOf(s));
  ok(steps.every((at, i) => at !== -1 && (i === 0 || at > steps[i - 1])),
    `the procedure opens the prompt in run order, before the rules it cites: ${steps}`);
  ok(!p.includes('READ E:/r/runs/t-refine/DISMISSED-PLAN.md FIRST if it exists'), 'and the ledger read no longer sits in the settled-decisions paragraph');
}

section('at the minor floor the critic has no below-floor subsection and still writes Outside the plan');
{
  const { prompt } = await run({ 'plan-critic': CLEAN }, { ...baseArgs, critiqueSeverity: 'minor' });
  const p = prompt('plan-critic').replace(/\s+/g, ' ');
  ok(p.includes('"Outside the plan": a real defect that no plan text holds, in a file you read to judge the plan, with its file and line. Write it at every floor, minor included. Never search further for one.'),
    'a minor-floor critic is told to write Outside the plan');
  ok(p.includes('"File preamble": a finding in plan text above the first block, other than the file keys, at any grade'),
    'and File preamble');
  ok(p.includes('No grade sits below this floor, so every gap you find counts.')
    && !p.includes('Below-floor findings are') && !p.includes('One subsection per block'),
    'but no grade sits below the minor floor, so it has no below-floor finding and no per-block subsection');
}

section('the fyi_count schema description and the Critique phase detail say when the FYI section is written');
{
  const { byLabel } = await run({ 'plan-critic': CLEAN });
  const description = String(byLabel('plan-critic')[0]?.opts?.schema?.properties?.fyi_count?.description ?? '');
  ok(description.includes('which you write only in a round with no gaps and no questions (0 in any other round)'),
    'the fyi_count description says the FYI section is written only with no gaps and no questions');
  ok(!description.includes('below floor'), 'and no longer calls the section a below-floor section');
  const critique = (readMeta(readFileSync(`${REPO_ROOT}/${ENGINE}`, 'utf8'))?.phases ?? []).find((ph) => ph.title === 'Critique');
  const detail = String(critique?.detail ?? '');
  ok(detail.includes('an FYI section only in a round with no gaps and no questions'),
    'the Critique phase detail says the same');
  ok(!detail.includes('a below-floor FYI section'), 'and no longer lists a below-floor FYI section beside the gaps');
}

section('belowFloor is the LAST round\'s FYI count, never a run total');
// Only the converged round writes FYI items, so an earlier round's count is never carried.
{
  const { out } = await run({ 'plan-critic': firstRound({ ...GAPS, fyi_count: 3 }, CLEAN), 'plan-editor': FOLD_OK });
  eq(out.status, CONVERGED, 'status');
  eq(out.belowFloor, 0, 'the clean final round reported no FYI items, so the round-1 count is not carried');
}

section('the critic prompt settles gates, grading and one-fix-per-gap');
{
  const { prompt } = await run({ 'plan-critic': CLEAN });
  const p = prompt('plan-critic').replace(/\s+/g, ' ');
  ok(p.includes('You MAY run read-only commands, including a build or test command you find in the repo'),
    'read-only is defined as never editing, with read-only commands allowed');
  ok(p.includes('You MAY read any file the plan cites, such as a design note or another plan file, to judge a claim about it.'),
    'the critic may read a file the plan cites');
  ok(p.includes('a finding whose fix is a text edit inside ONE todo block is a GAP, whatever its class'),
    'a text edit inside one block is a gap');
  ok(p.includes('A WRONG PRESCRIPTION is major or higher, since the developer builds what the text prescribes.'),
    'a wrong prescription is major, with no clause about the gate');
  ok(!p.includes('whether or not the gate would catch it'), 'and no grade rule names the gate');
  ok(!p.includes('An OMISSION the block\'s own green gate') && !p.includes('Only the gate counts as a catch'),
    'an omission the gate catches is no longer a grade rule, since an omission is no gap');
  ok(p.includes('1. A CONTRADICTION: two statements in the plan that cannot both hold'),
    'a self-contradiction is a CONTRADICTION');
  ok(!p.includes('WRONG INSTRUCTION'), 'no line still names a WRONG INSTRUCTION');
  ok(p.includes('EXACTLY ONE smallest change that closes it (never alternatives)')
    && p.includes('every other gap whose change touches the same plan lines'),
    'one fix per gap, with overlapping gaps named');
  ok(p.includes('Exactly four classes qualify') && !p.includes('seven classes') && !p.includes('six classes'),
    'the bar counts four classes, and no line still counts six or seven');
}

section('the critic judges only whether the plan\'s text is correct, and a lean block passes');
{
  const { prompt } = await run({ 'plan-critic': CLEAN });
  const p = prompt('plan-critic').replace(/\s+/g, ' ');
  ok(p.includes('THE DEFECT BAR - the plan states what the user wants. Judge only whether what it SAYS is correct. A gap names plan text that is wrong. Exactly four classes qualify:'),
    'the bar opens on the plan as what the user wants');
  const classes = ['1. A CONTRADICTION:', '2. A WRONG PRESCRIPTION:', '3. A BAD PRACTICE BY PRESCRIPTION:', '4. A DEPENDENCY-ORDERING ERROR between blocks:'];
  const at = classes.map((c) => p.indexOf(c));
  ok(at.every((i) => i > 0) && at.every((i, n) => n === 0 || i > at[n - 1]),
    'the four classes are listed in order');
  for (const gone of ['WIRING POINT', 'BLOCK TOO BIG', 'REFERENCE OUTSIDE THE BLOCK', 'ACCEPTANCE CRITERION WITH NO IMPLEMENTING STEP', 'FAILURE ON ACCEPTED INPUT', 'WRONG or ABSENT FILE']) {
    ok(!p.includes(gone), `the completeness class "${gone}" is gone`);
  }
  const neverGap = p.indexOf('WHAT THE PLAN DOES NOT SAY IS NEVER A GAP. A missing step, test, wiring point, edge case, file, doc update or detail is the developer\'s call, and develop\'s own reviews catch what it misses. A lean block that states its requirements and leaves the how to the developer passes.');
  ok(neverGap > at[3] && neverGap < p.indexOf('IMPROVEMENTS, ALTERNATIVES and STYLE are OUT OF SCOPE'),
    'the never-a-gap paragraph sits after the class list and before the out-of-scope paragraph');
  ok(p.includes('Every gap\'s change corrects or removes the wrong text, as A GAP\'S CHANGE BY KIND below says. It never adds a requirement, step, file, test or detail the plan does not already state.'),
    'a gap\'s change corrects or removes text by its kind and never adds to the plan');
  ok(p.includes('never adds a requirement, step, file, test or detail the plan does not already state. In requirement text, a clause that makes a stated sentence true is a correction, and a new obligation is an addition.'),
    'the critic bar calls a clause that makes a stated requirement sentence true a correction and a new obligation an addition, as the editor guard does');
  ok(p.includes('A command, flag, or library, tool or API behavior the block prescribes counts too. Confirm each one the repo does not already use the same way, against the dependency\'s own docs or source, or a probe in a temporary directory outside the repo and the state dir. A confirmed prescription needs no source cited in the plan.'),
    'a prescribed command or dependency behavior is confirmed against its docs, source or a probe');
  ok(p.includes('You write only your critique file E:/r/runs/t-refine/launch-1/plan-critique-1.md, E:/r/runs/t-refine/NEEDS-USER.md, and a probe\'s files in a temporary directory outside the target repo and the state dir E:/r/runs/t-refine.'),
    'the write list names the critique file by its path and the probe\'s temporary directory');
  ok(p.includes('Judge the plan file against the REAL repo and find plan text that is wrong.') && !p.includes('find what would BUILD WRONG'),
    'the opener looks for wrong plan text');
  ok(p.includes('EVERY gap carries evidence - the plan line it is about, and the repo line, plan line, cited file\'s line, dependency doc or probe output that contradicts it. NO EVIDENCE, NO GAP.'),
    'evidence may be a plan line, a cited file\'s line, a dependency doc or a probe output');
  ok(p.includes('a plan statement the repo or a file the plan cites contradicts'),
    'a contradiction class admits a plan statement that a cited file contradicts');
  ok(p.includes('For a requirement the plan states without exception, and for a check or mechanism the plan removes with a stated reason, try each value that the flag, setting or location it names accepts, and report a contradiction only with the value that breaks it.'),
    'the critic runs an absolute requirement and a removed check against each value its flag, setting or location accepts');
  ok(p.includes('SCOPE RULE 2 - a DEPENDENCY-ORDERING ERROR (class 4) whose fix splits, merges, adds or reorders blocks is reported as a QUESTION'),
    'only an ordering error becomes a structural question');
  ok(p.includes('which of the four classes it is') && p.includes('The one change may touch several lines of one block, such as a Files line, a Docs bullet and a criterion, and still names no alternatives. It names every plan line the change makes stale.'),
    'the write list asks for one of four classes and one change that names what it makes stale');
}

section('the critic judges text the block tells the developer to write as output');
{
  const { prompt } = await run({ 'plan-critic': CLEAN });
  const p = prompt('plan-critic').replace(/\s+/g, ' ');
  const textIsOutput = p.indexOf('Text the block tells the developer to write, such as an engine prompt sentence, a principle, a guide or README sentence or a comment, is output: a sentence the repo contradicts once the plan\'s steps are applied is wrong output and a WRONG PRESCRIPTION.');
  ok(textIsOutput > p.indexOf('2. A WRONG PRESCRIPTION:')
    && textIsOutput < p.indexOf('3. A BAD PRACTICE BY PRESCRIPTION:'),
    'a false sentence the block prescribes is a wrong prescription, stated as class 2\'s continuation');
  const gradeRules = p.slice(p.indexOf('These rules settle the grade'), p.indexOf('Gaps graded'));
  ok(gradeRules.includes('When an earlier block\'s steps make an existing sentence false and a LATER block rewrites it, that is a DEPENDENCY-ORDERING ERROR graded major, since the earlier block\'s acceptance counts the sentence before the later block runs.'),
    'a stale sentence a later block rewrites is a major ordering error, so the default floor cannot hide it');
  ok(!p.includes('OMISSION graded minor'), 'a stale sentence the block leaves unchanged is no longer a graded omission');
  ok(!/(Three|Four) rules settle the grade/.test(p), 'no line counts the grade rules');
  ok(gradeRules.includes('A contradiction is on what to build only when a developer who builds from the text would build other code. A wrong count, line or location in a repo-state, baseline or evidence section that no build step reads is minor.'),
    'a wrong fact that no build step reads is minor, by a grade rule');
}

section('the critic grades by impact on accepted input, never by fix size');
{
  const { byLabel } = await run({ 'plan-critic': firstRound(GAPS, CLEAN), 'plan-editor': FOLD_OK });
  const prompts = byLabel('plan-critic').map((c) => c.prompt.replace(/\s+/g, ' '));
  const bar = (p) => p.slice(p.indexOf('THE SEVERITY FLOOR is'), p.indexOf('THE FYI SECTION is'));
  eq(prompts.length, 2, 'two critic rounds ran');
  ok(prompts[0].includes('crashes, loses or corrupts data, or gives wrong output on an input the repo or the plan accepts'),
    'a runtime failure on accepted input is major by definition, whether or not a criterion names it');
  ok(prompts[0].includes('the plan contradicts itself, the repo or a file it cites on what to build, or it prescribes a bad practice'),
    'a contradiction about what to build and a prescribed bad practice are major by definition');
  ok(!prompts[0].includes('a named acceptance criterion or wiring point is not met'),
    'an unmet criterion or wiring point no longer defines major');
  ok(prompts[0].includes('The size of the fix never lowers a grade'), 'a one-line fix does not make a crash minor');
  ok(prompts[0].includes('A one-word fix to a crash on an accepted input is major.'), 'the crash example stays major');
  ok(!prompts[0].includes('that the gate would not catch'), 'the fix-size rule no longer names a gate-catch condition');
  ok(!prompts[0].includes('blast radius is one line'), 'minor is no longer defined by the size of the fix');
  ok(bar(prompts[0]).length > 0 && bar(prompts[0]) === bar(prompts[1]),
    'every round\'s critic grades under the same bar');
}

section('a round-2 critic is pointed at no earlier critique file, and a file-key defect is a question');
{
  const { byLabel } = await run({ 'plan-critic': firstRound(GAPS, CLEAN), 'plan-editor': FOLD_OK });
  const [r1, r2] = byLabel('plan-critic').map((c) => c.prompt.replace(/\s+/g, ' '));
  ok(!r2.includes(`${LDIR}/plan-critique-1.md`) && r2.includes(`${LDIR}/plan-critique-2.md`),
    'the round-2 prompt names only its own critique file, never the round-1 file');
  ok(!r1.includes('plan-critique-0') && !r1.includes('plan-critique-2'),
    'the round-1 prompt names no other round\'s critique');
  ok(r1.includes('SCOPE RULE 4 - a defect in a file key (goal, ordered, suite, sweep) at or above the floor is reported as a QUESTION, never as a gap, since no block\'s text holds it. One below the floor goes to the FYI "File preamble" subsection.')
    && r1.indexOf('SCOPE RULE 4') > r1.indexOf('SCOPE RULE 3'),
    'a file-key defect at or above the floor is a question and one below it is an FYI item, stated after SCOPE RULE 3');
}

section('a gapped round then a clean one converges on round 2, with exactly one editor');
{
  const { out, byLabel } = await run({ 'plan-critic': firstRound(GAPS, CLEAN), 'plan-editor': FOLD_OK });
  eq(out.rounds, 2, 'the clean round is a second round, not a continuation of the first');
  eq(byLabel('plan-editor').length, 1, 'the editor ran once — the clean round folds nothing');
  eq(out.status, CONVERGED, 'status');
  eq(out.lastCritique, `${LDIR}/plan-critique-2.md`,
    'and lastCritique names the clean round\'s file, since every round writes one');
}

section('the editor checks every gap against the plan and the repo before it folds one, in every round');
{
  const { byLabel } = await run(
    { 'plan-critic': GAPS, 'plan-editor': FOLD_OK }, { ...baseArgs, maxRounds: 3 });
  const prompts = byLabel('plan-editor').map((c) => c.prompt.replace(/\s+/g, ' '));
  eq(prompts.length, 2, 'two editor rounds ran');
  for (const [n, p] of prompts.entries()) {
    const r = `round ${n + 1}`;
    const [guardAt, procedureAt] = [p.indexOf('THE ONE GUARD THAT MATTERS'), p.indexOf('PROCEDURE:')];
    ok(guardAt >= 0 && procedureAt > guardAt, `${r}: the guard paragraph sits before the PROCEDURE`);
    const guard = p.slice(guardAt, procedureAt);
    ok(guard.includes('Never add a requirement, step, file, test or detail the plan does not already state, even when a gap\'s change asks for one.'),
      `${r}: the guard forbids adding to the plan even when a gap's change asks for it`);
    ok(guard.includes('In requirement text, a clause that makes a stated sentence true is a correction, and a new obligation is an addition. Never add METHOD TEXT.'),
      `${r}: the guard calls a clause that makes a stated requirement sentence true a correction, and forbids adding method text`);
    ok(guard.includes('not an extra step you think a block needs, and not a criterion you would have phrased differently.'),
      `${r}: the guard's list of changes the editor may not make ends on the criterion`);
    ok(!/FYI/i.test(p), `${r}: the editor prompt never mentions an FYI section, since no round the editor reads holds one`);
    const steps = ['1. CHECK each numbered gap before you fold it. Open the plan line',
      '2. For each numbered gap, make the smallest edit to E:/plans/bus.md that closes it',
      '3. A gap you DECLINE under the CHECK step gets ONE line',
      '4. A gap prefixed "CONTESTS DISMISSAL:" may NOT be declined a second time.',
      '5. MANDATORY FINAL STEP'];
    const at = steps.map((s) => p.indexOf(s));
    ok(at.every((i) => i > 0) && at.every((i, k) => k === 0 || i > at[k - 1]),
      `${r}: the CHECK step is step 1, before the fold step, and the later steps are renumbered in order`);
    const check = p.slice(at[0], at[1]);
    for (const c of ['Open the plan line and the evidence it cites (a repo line, a plan line, a cited file\'s line, a dependency doc or a probe output) and confirm each says what the gap claims.',
      'Confirm the gap names text the plan states, never text it lacks.',
      'Re-run every probe whose output decides a WRONG PRESCRIPTION gap, and any other probe the critic ran when you doubt its result.',
      `Put a probe's files in a temporary directory outside the target repo and the state dir ${STATE}.`,
      'Treat the gap\'s change as a hint, and confirm which kind of text the gap is in. Write the correction that closes the confirmed defect: it corrects, removes or moves text the plan states, and adds nothing the plan does not already state.',
      'Confirm every path, symbol and quote your new text introduces against the repo.',
      'Find every plan line that states the same fact, and count a line your correction would make false as named by the gap.',
      'DECLINE a gap only when its defect is not confirmed, when no correction, as opposed to an addition, closes it, or when its only closing edit adds METHOD TEXT. Its reason names which.',
      `A gap prefixed "CONTESTS DISMISSAL:" is never declined here and goes to ${STATE}/NEEDS-USER.md under the contested-dismissal step.`]) {
      ok(check.includes(c), `${r}: the CHECK step says "${c.slice(0, 60)}"`);
    }
    ok(!check.includes('A gap that fails any check is DECLINED') && !check.includes('as a spot check of the critic'),
      `${r}: the CHECK step no longer declines a gap for a change it can correct`);
    ok(p.slice(at[1], at[2]).includes('The critique\'s plan line numbers predate this round\'s edits, so find each cited plan line by its quoted text.'),
      `${r}: the fold step finds each cited plan line by its quoted text`);
    ok(p.slice(at[2], at[3]).includes('so a vague reason buys the same gap again. When you fold a gap and leave out a part of its change because that part adds something the plan does not state, append ONE line for that part too: `<block id> - <the part left out> - PART-DROPPED: <reason, 15 words or fewer>`'),
      `${r}: the ledger step records a part of a folded gap's change that the editor left out`);
    ok(p.slice(at[2], at[3]).includes('Count that gap in folded and not in declined.'),
      `${r}: a gap with a left-out part counts as folded`);
  }
  for (const [n, c] of byLabel('plan-critic').entries()) {
    const flat = c.prompt.replace(/\s+/g, ' ');
    ok(flat.includes('its evidence with the plan line quoted verbatim'),
      `critic round ${n + 1}: each gap quotes its plan line, so the editor can find it after earlier folds`);
    ok(flat.includes(`SETTLED DECISIONS - ${STATE}/DISMISSED-PLAN.md is the editor's ledger. A line marked \`LIMIT-CUT\` names a limit the editor chose to take out of the plan. That choice is settled, so raise no gap because the plan lacks the limit. Judge a limit the plan still holds as any other. Every other line holds a reason: a declined gap, or a part of a folded gap's change that the editor left out, marked \`PART-DROPPED:\`. SKIP each such item FOR THE STATED REASON.`),
      `critic round ${n + 1}: the critic skips declined gaps and left-out parts, and still judges a cut limit that the plan holds`);
  }
}

section('both roles sort plan text into requirement text and method text, and a method gap closes by removal');
// A run launched from another project loads no guide, so each prompt must carry the rule of the two kinds of plan text itself.
{
  const { byLabel } = await run({ 'plan-critic': firstRound(GAPS, CLEAN), 'plan-editor': FOLD_OK });
  const critic = byLabel('plan-critic')[0].prompt.replace(/\s+/g, ' ');
  const editor = byLabel('plan-editor')[0].prompt.replace(/\s+/g, ' ');
  const kinds = [
    'THE TWO KINDS OF PLAN TEXT. A plan block states the end goal, the requirements and the user\'s decisions, and leaves the method to the developer. Every plan sentence is one of two kinds:',
    '- REQUIREMENT TEXT: the goal, a user decision, an acceptance criterion, the tables and notes of the `### Design` section, text the block gives the developer to write word for word, a choice that must agree across blocks or with the repo and that a developer working one block cannot see (a name, a data shape, a file location, which existing pattern to follow), and a tool, dependency, command or API that the user chose or that research for the plan chose.',
    '- METHOD TEXT: every other statement of how the developer builds the block, such as a step order, an internal structure, an algorithm or code.',
    'A block\'s preamble `key: value` lines, such as `gate` and `test_selector`, are REQUIREMENT TEXT.',
  ];
  for (const k of kinds) {
    ok(critic.includes(k), `the critic prompt defines "${k.slice(0, 50)}"`);
    ok(editor.includes(k), `the editor prompt defines "${k.slice(0, 50)}"`);
  }
  ok(critic.includes('Per gap: the block id, which of the four classes it is, which kind of text it is in (REQUIREMENT TEXT or METHOD TEXT), its grade,'),
    'each gap in the critique file names the kind of text it is in');
  ok(critic.includes('- A gap in METHOD TEXT: the change removes the wrong text. When no other plan line states the requirement the removed text served, the change cuts the text back to that requirement. The change never states a corrected method.'),
    'the critic closes a gap in method text by removing it, never by a corrected method');
  ok(critic.includes('- A gap in REQUIREMENT TEXT: the change corrects the text in place, to the one correct text the repo, the plan or a file the plan cites settles.'),
    'the critic corrects a gap in requirement text in place');
  ok(critic.includes('SCOPE RULE 5 - a gap in REQUIREMENT TEXT at or above the floor whose evidence leaves more than one correction, where the corrections differ in user-visible behavior, stored data or a public contract, is reported as a QUESTION, never as a gap, since the choice between them is the user\'s.')
    && critic.includes('SCOPE RULE 3 - a finding whose fix is a text edit inside ONE todo block is a GAP, whatever its class, unless SCOPE RULE 5 makes it a question.'),
    'a requirement gap whose corrections differ for the user is a question, and SCOPE RULE 3 yields to it');
  ok(critic.includes('The question names each correction. One below the floor is an FYI item that names each correction.'),
    'a below-floor requirement gap whose corrections differ for the user is an FYI item, so it never ends the run');
  ok(editor.includes('Close a gap in METHOD TEXT by removing the wrong text. When no other plan line states the requirement the removed text served, cut the text back to that requirement. Never state a corrected method. Correct a gap in REQUIREMENT TEXT in place, to the one correct text the repo, the plan or a file the plan cites settles.'),
    'the editor removes wrong method text and corrects requirement text in place');
  ok(editor.includes('when its only closing edit adds METHOD TEXT'),
    'the editor declines a gap whose only closing edit adds method text');
  ok(critic.includes('A sentence the REQUIREMENT TEXT list does not plainly name is REQUIREMENT TEXT when, without it, a developer who reads only this block and the repo would build something the user or another block rejects, since it then carries a user decision or a choice that developer cannot see. Any other such sentence is METHOD TEXT.')
    && editor.includes('Any other such sentence is METHOD TEXT.'),
    'both roles sort a sentence the list does not name by one test: requirement text when a developer would otherwise build something rejected, method text otherwise');
  ok(editor.includes(`A gap in REQUIREMENT TEXT whose evidence leaves more than one correction that differ in user-visible behavior, stored data or a public contract is the user's choice, so neither fold nor decline it. Append a full self-contained entry to ${STATE}/NEEDS-USER.md that opens with the line \`## launch 1 r1 editor\` and names each correction, and count it in questions.`),
    'the editor sends a requirement gap that is the user\'s choice to NEEDS-USER.md, never to the ledger');
  for (const [name, p] of [['critic', critic], ['editor', editor]]) {
    ok(!p.includes('. A clause that makes a stated sentence true is a correction'),
      `the ${name} prompt no longer calls an unqualified clause a correction, which would let a method sentence grow`);
  }
}

section('a limit that names no source is a bad practice, and both roles close it by one rule');
{
  const { byLabel } = await run({ 'plan-critic': firstRound(GAPS, CLEAN), 'plan-editor': FOLD_OK });
  const critic = byLabel('plan-critic')[0].prompt.replace(/\s+/g, ' ');
  const editor = byLabel('plan-editor')[0].prompt.replace(/\s+/g, ' ');
  const class3 = critic.slice(critic.indexOf('3. A BAD PRACTICE BY PRESCRIPTION:'), critic.indexOf('4. A DEPENDENCY-ORDERING ERROR'));
  ok(class3.includes('or holding the work to A LIMIT THAT NAMES NO SOURCE, as defined below.'), 'class 3 covers a limit that names no source');
  const rule = [
    'A LIMIT THAT NAMES NO SOURCE. A limit is a number, value or threshold that a requirement, a test or a criterion fails on. An expected output that follows from its input is no limit.',
    'A source is the user\'s words, such as a number the plan marks as the user\'s, a hardware or platform bound, a standard, a value of the repo that covers this behavior, such as a shared constant the new code reuses, or a measured value that must not get worse. What a prototype did is no source, and neither is a number that the repo holds for another thing, such as the time limit of a similar test.',
    'The gap has one correction, in either kind of plan text:',
    '- A source that is found goes beside the number.',
    '- With no source, the text states the behavior without the number and keeps the number only as a value to report. A value the code needs in order to run stays as a start value that nothing fails on.',
  ];
  for (const [name, p] of [['critic', critic], ['editor', editor]]) {
    for (const r of rule) eq(p.split(r).length - 1, 1, `the ${name} prompt holds "${r.slice(0, 50)}" once`);
  }
  ok(critic.includes('Before you name a limit gap, look for the source in the plan, the files it cites, the repo and its history. The gap\'s evidence is the plan line and the places you searched.'),
    'the critic searches for the source first, and its evidence is the plan line and the places it searched');
  ok(critic.includes('a new obligation is an addition. A limit\'s source is the one addition allowed.')
    && editor.includes('Never add METHOD TEXT. A limit\'s source is the one addition allowed, here and in the CHECK step.'),
    'a source beside a limit is the one addition each role allows');
  ok(editor.includes('Confirm a limit gap by searching the places it lists.'), 'the editor confirms a limit gap by a search of its own');
  // The line comes ahead of the edit, since the replay of an editor that died after the edit no longer finds the number.
  const { byLabel: third } = await run({ 'plan-critic': (label) => (/r3$/.test(label) ? CLEAN : GAPS), 'plan-editor': FOLD_OK },
    { ...baseArgs, launchDir: `${STATE}/launch-3` });
  for (const [n, c] of third('plan-editor').entries()) {
    ok(c.prompt.replace(/\s+/g, ' ').includes(`Before you take a limit out, also when its number stays as a value to report or a start value, append ONE line for it to ${STATE}/DISMISSED-PLAN.md (create it if needed), and count it in limits_cut: \`<block id> - <the number and its clause> - LIMIT-CUT: launch 3 r${n + 1}\` When an interrupted attempt at this round left that line, count it and add no second one.`),
      `editor round ${n + 1}: the editor logs each limit with its launch and round before it takes the limit out`);
  }
  eq(third('plan-editor').length, 2, 'both editors of the third launch ran');
}

section('a converge names the limits the editors of the launch took out, summed over its rounds');
{
  const thirdLaunch = { ...baseArgs, launchDir: `${STATE}/launch-3` };
  const CUT_CLAUSE = (n) => `Show the user each LIMIT-CUT line of that file with the plan, since it names a limit an editor took out because no source was found. This launch's editors counted ${n}, and each of their lines ends with "LIMIT-CUT: launch 3 r<round>", so tell the user when fewer are there. The file also keeps the lines of earlier launches. The user can put a limit back, marked as the user's.`;
  const { out, logs } = await run({
    'plan-critic': (label) => (/r3$/.test(label) ? { ...CLEAN, fyi_count: 1 } : GAPS),
    'plan-editor r1': { ...FOLD_OK, limits_cut: 2 },
    'plan-editor r2': { ...FOLD_OK, limits_cut: 1 },
  }, thirdLaunch);
  eq(out.status, CONVERGED, 'status');
  eq(out.limitsCut, 3, 'the return sums the cut limits of both folds');
  ok(logs.some((l) => l.includes('r1: folded 2, declined 0, took out 2 limit(s)')), 'the round line names the round\'s own count');
  const step = String(out.nextStep ?? '');
  const at = ['Audit ', CUT_CLAUSE(3), 'Show the user the FYI section', DEVELOP_CLAUSE].map((c) => step.indexOf(c));
  ok(at.every((i) => i !== -1) && at.every((i, n) => n === 0 || i > at[n - 1]),
    `nextStep shows the cut limits after the audit and before the FYI section and the approval: ${at}`);

  // An earlier launch may have cut limits, and the engine cannot read the ledger, so the clause stands at 0 too.
  const { out: none } = await run({ 'plan-critic': CLEAN }, thirdLaunch);
  eq(none.limitsCut, 0, 'a launch with no fold took out no limit');
  ok(String(none.nextStep ?? '').includes(CUT_CLAUSE(0)), 'and nextStep still points at the lines of earlier launches');
}

// ---------------------------------------------------------------------------------------------
// Questions — the exit that is never the minimal-fold editor's to fold
// ---------------------------------------------------------------------------------------------
section('questions end the run on any round, and the editor never sees them');
{
  const { out, labels } = await run({ 'plan-critic': QUESTIONS });
  eq(out.status, NEEDS_ANSWERS, 'status on round 1');
  eq(out.questions, 1, 'the count is handed back');
  ok(!labels.some((l) => l.startsWith('plan-editor')), 'nothing was folded');
  handBack(out, true, [
    `Read the QUESTIONS section of ${LDIR}/plan-critique-1.md and the new entries headed "## launch 1 r1 critic" at the end of ${STATE}/NEEDS-USER.md, settle the questions with the user and restructure or correct E:/plans/bus.md by the answers, where new blocks take fresh kebab ids. Record an answer that keeps the plan text by appending "<block id> - <gap gist> - USER-RULED: <reason>" to ${STATE}/DISMISSED-PLAN.md. Then relaunch.`,
    RELAUNCH,
    'A replay returns the cached agents and halts the same way.',
  ], 'needs-answers');
  // A relaunch from a user turn relays that message to every agent, and the engine sees it only after the critic's round.
  ok(String(out.nextStep ?? '').includes(`To relaunch, ${LAUNCH}.`), 'the relaunch names the notification-turn launch path');

  const { out: later, byLabel } = await run({ 'plan-critic': firstRound(GAPS, QUESTIONS), 'plan-editor': FOLD_OK });
  eq(later.status, NEEDS_ANSWERS, 'a question raised after a fold lands on the same status');
  eq(later.rounds, 2, 'on the round that raised it');
  ok(String(later.nextStep ?? '').includes(`the new entries headed "## launch 1 r2 critic" at the end of ${STATE}/NEEDS-USER.md`),
    'and nextStep names that launch and round as the ones whose NEEDS-USER entries are new');
  const [q1, q2] = byLabel('plan-critic').map((c) => c.prompt.replace(/\s+/g, ' '));
  ok(q1.includes(`QUESTIONS also go to ${STATE}/NEEDS-USER.md IN FULL (append, create it if needed). Each question you append there opens with the line \`## launch 1 r1 critic\`.`)
    && q2.includes('opens with the line \`## launch 1 r2 critic\`.'),
    'each round\'s critic heads its NEEDS-USER entries with its launch and its own round');

  // Rounds restart at 1 in each launch, so only the launch number keeps a later launch's heading apart.
  const { out: second, prompt: secondPrompt } = await run({ 'plan-critic': QUESTIONS }, { ...baseArgs, launchDir: `${STATE}/launch-2` });
  ok(secondPrompt('plan-critic').replace(/\s+/g, ' ').includes('opens with the line \`## launch 2 r1 critic\`.'),
    'a critic of launch 2 heads its entries with launch 2');
  ok(String(second.nextStep ?? '').includes(`the new entries headed "## launch 2 r1 critic"`),
    'and nextStep names launch 2');
  eq(byLabel('plan-editor').length, 1, 'the round-1 fold ran; the round-2 question spawned no second editor');
}

section('an editor that leaves a requirement gap to the user ends the run needs-answers on its own round');
// A later round could fold the gap or let its critic skip it, without the user's ruling.
{
  const { out, byLabel } = await run({ 'plan-critic': firstRound(GAPS, CLEAN), 'plan-editor': { ...FOLD_OK, questions: 1 } });
  eq(out.status, NEEDS_ANSWERS, 'status');
  eq(out.rounds, 1, 'on the round the editor raised it');
  eq(out.questions, 1, 'the editor\'s count is handed back');
  eq(byLabel('plan-critic').length, 1, 'and no second critic ran to report a clean round over the open question');
  handBack(out, true, [
    `Read the new entries headed "## launch 1 r1 editor" at the end of ${STATE}/NEEDS-USER.md, settle the questions with the user`,
    RELAUNCH,
  ], 'needs-answers');
  ok(!String(out.nextStep ?? '').includes('QUESTIONS section'), 'nextStep sends the operator to no QUESTIONS section the critic left empty');

  const { out: last, byLabel: lastBy } = await run({ 'plan-critic': GAPS, 'plan-editor': { ...FOLD_OK, questions: 1 } }, { ...baseArgs, maxRounds: 2 });
  eq(last.status, NEEDS_ANSWERS, 'the editor\'s question before the confirm round ends needs-answers, not rounds-exhausted');
  eq(lastBy('plan-critic').length, 1, 'and the confirm round\'s critic never runs');
}

section('an editor that escalates a contested dismissal ends the run dismissal-contested, not converged');
// The escalated question lives only in NEEDS-USER.md. The next critic would skip the original DISMISSED
// line, find nothing else, and report converged with a user-only call still open. The ruling must land in
// DISMISSED-PLAN.md, the file the next critic reads, or a relaunch contests and escalates it again.
{
  const { out, byLabel, prompt } = await run({ 'plan-critic': firstRound(GAPS, CLEAN), 'plan-editor': { ...FOLD_OK, needs_user: true } });
  ok(prompt('plan-editor').includes('needs_user=true'), 'the editor is told which field reports the escalation');
  ok(prompt('plan-editor').replace(/\s+/g, ' ').includes(`append a full self-contained entry to ${STATE}/NEEDS-USER.md that opens with the line \`## launch 1 r1 editor\`, and set needs_user=true.`),
    'the editor heads its NEEDS-USER entry with its round');
  eq(out.status, CONTESTED, 'status');
  eq(out.rounds, 1, 'on the round the editor escalated');
  handBack(out, true, [
    `Read the new entries headed "## launch 1 r1 editor" at the end of ${STATE}/NEEDS-USER.md and record the user's ruling, by folding the gap into E:/plans/bus.md or by appending "<block id> - <gap gist> - USER-RULED: <reason>" to ${STATE}/DISMISSED-PLAN.md. Then relaunch.`,
    RELAUNCH,
  ], 'dismissal-contested');
  eq(byLabel('plan-critic').length, 1, 'and no second critic ran to report a clean round over the open question');
  ok(/A line marked `USER-RULED:` is the user's\s+own ruling: never contest it\./.test(prompt('plan-critic')), 'the critic is told a USER-RULED line is never contested');
}

section('a gap in a closed block arrives as a question, never as a gap to fold');
// Scope rule 1: folding into a done block rewrites the spec that already-staged code was built against.
// The engine cannot enforce that — the critic does — so what is asserted is the contract on both ends:
// the rule and the file are in the prompt, and the return it produces ends the run without an editor.
{
  const { out, labels, prompt } = await run({ 'plan-critic': { wrote_file: true, gap_count: 0, question_count: 1 } });
  const p = prompt('plan-critic');
  ok(p.includes('SCOPE RULE 1'), 'the critic is told which blocks are closed to it');
  const whenToUse = String(readMeta(readFileSync(`${REPO_ROOT}/${ENGINE}`, 'utf8'))?.whenToUse ?? '');
  ok(whenToUse.includes('a gap in a closed block, which is a block with any status but todo') && !whenToUse.includes('already-done'),
    'the engine header names a closed block as any status but todo, as the critic prompt closes them');
  ok(p.includes('E:/r/runs/t-refine/NEEDS-USER.md'), 'and where the operator reads the question');
  eq(out.openGaps, 0, 'the finding counts as no gap');
  eq(out.status, NEEDS_ANSWERS, 'and the run ends for the operator to restructure');
  ok(!labels.some((l) => l.startsWith('plan-editor')), 'with no editor spawned against a closed block');
}

// ---------------------------------------------------------------------------------------------
// The round budget
// ---------------------------------------------------------------------------------------------
section('the round budget ends on a confirm round whose gaps stay open for the user');
// A fold after the last critic would end the launch on text no critic read.
{
  const { out, byLabel } = await run({
    'plan-critic': GAPS, 'plan-critic r3': { ...GAPS, gap_count: 3 }, 'plan-editor': FOLD_OK,
  }, { ...baseArgs, maxRounds: 3 });
  eq(byLabel('plan-critic').length, 3, 'the loop ran maxRounds critics');
  eq(byLabel('plan-editor').length, 2, 'and maxRounds minus 1 editors, none after the confirm round');
  eq(out.status, EXHAUSTED, 'status');
  eq(out.rounds, 3, 'rounds');
  eq(out.openGaps, 3, 'the confirm round\'s gaps, which no editor folded');
  eq(out.lastCritique, 'E:/r/runs/t-refine/launch-1/plan-critique-3.md',
    'and the file named is the confirm round\'s, under the -refine state dir that keeps it out of develop\'s');
  handBack(out, false, [
    `The confirm round's critic found 3 gap(s), and no editor folded them, so they are open in E:/plans/bus.md. Show the user ${LDIR}/plan-critique-3.md and relaunch only on the user's ruling.`,
    `The user rules each gap one of three ways: a relaunch folds it, a "<block id> - <gap gist> - USER-RULED: <reason>" line appended to ${STATE}/DISMISSED-PLAN.md declines it, or the user edits the plan.`,
    RELAUNCH,
  ], 'rounds-exhausted');
  ok(!String(out.nextStep ?? '').includes('raising maxRounds'), 'and with maxRounds above 1, nextStep sends the operator to no bigger budget');
}

section('a launch with maxRounds 1 runs one critic and no editor');
{
  const { out, labels } = await run({ 'plan-critic': GAPS, 'plan-editor': FOLD_OK }, { ...baseArgs, maxRounds: 1 });
  eq(labels.filter((l) => l.startsWith('plan-critic')).length, 1, 'one critic ran');
  ok(!labels.some((l) => l.startsWith('plan-editor')), 'and no editor, since its one round is the confirm round');
  eq(out.status, EXHAUSTED, 'its gaps end the launch rounds-exhausted');
  eq(out.openGaps, 2, 'with the confirm round\'s gap count');
  ok(String(out.nextStep ?? '').includes('The user rules each gap one of three ways: a relaunch with maxRounds 2 or more in place of 1 folds it, a "'),
    'and nextStep names the bigger budget a folding relaunch needs, since the same args run no editor');
}

section('a relaunch writes its critique files in its own launch folder, so it writes no earlier launch\'s file');
{
  const L2 = `${STATE}/launch-2`;
  const { out, byLabel, logs } = await run({
    'plan-critic': firstRound(GAPS, CLEAN), 'plan-editor': FOLD_OK,
  }, { ...baseArgs, launchDir: L2 });
  const critics = byLabel('plan-critic');
  eq(critics.map((c) => c.label).join(), 'plan-critic r1,plan-critic r2', 'the launch counts its rounds from 1');
  ok(critics[0].prompt.includes(`You write only your critique file ${L2}/plan-critique-1.md,`),
    'the first critic writes plan-critique-1.md inside launch-2');
  const prompts = [...critics, ...byLabel('plan-editor')].map((c) => c.prompt);
  const named = prompts.flatMap((p) => p.match(/\S*plan-critique-\d+\.md/g) ?? []);
  ok(named.length > 0 && named.every((path) => path.startsWith(`${L2}/`)),
    `every critique file a prompt of the launch names lies in launch-2: ${[...new Set(named)].join(', ')}`);
  ok(String(byLabel('plan-editor')[0]?.prompt ?? '').includes(`THE GAPS TO FOLD (read it verbatim): ${L2}/plan-critique-1.md`),
    'the editor folds round 1\'s file of launch-2');
  eq(out.status, CONVERGED, 'status');
  eq(out.rounds, 2, 'rounds counts this launch\'s critic rounds');
  eq(out.lastCritique, `${L2}/plan-critique-2.md`, 'and lastCritique names this launch\'s last confirmed file');
  ok(logs.some((l) => l.includes(`→ ${L2}`)), 'the launch line names the launch folder');
  ok(String(out.stateDir) === STATE, 'and the stateDir stays the folder that holds every launch');

  const { out: spent } = await run({ 'plan-critic': GAPS, 'plan-editor': FOLD_OK }, { ...baseArgs, launchDir: L2, maxRounds: 2 });
  eq(spent.status, EXHAUSTED, 'a launch\'s budget counts its own rounds');
  ok(String(spent.nextStep ?? '').includes(relaunchFrom(L2)), 'and its relaunch names a newly reserved launchDir in place of launch-2');
}

section('a launch without a valid launchDir throws, naming the arg, and a launch that passes priorRounds throws');
{
  const { launchDir: _, ...NO_LAUNCH } = baseArgs;
  for (const args of [NO_LAUNCH, { ...baseArgs, launchDir: null }, { ...baseArgs, launchDir: ' ' }, { ...baseArgs, launchDir: 3 }]) {
    const msg = await throwsWith(ENGINE, { args });
    ok(msg.startsWith('Missing args.launchDir: pass the launchDir that the reserve command of the workflow guide\'s pre-launch step prints'),
      `launchDir ${JSON.stringify(args.launchDir)} throws naming the arg: ${msg.slice(0, 50)}`);
  }
  const BAD_DIRS = [
    ['E:/r/runs/other-refine/launch-1', 'a launch folder of another stateDir'],
    ['E:/r/runs/t-refine/launch-1/x', 'a folder below a launch folder'],
    ['E:/r/runs/t-refine', 'the stateDir itself'],
    ['E:/r/runs/t-refine/run-1', 'a folder not named launch-<n>'],
    ['E:/r/runs/t-refine/launch-0', 'launch-0, since launches count from 1'],
    ['E:/r/runs/t-refine/launch-01', 'a launch number with a leading zero'],
    ['runs/t-refine/launch-1', 'a relative path'],
  ];
  for (const [launchDir, what] of BAD_DIRS) {
    const msg = await throwsWith(ENGINE, { args: { ...baseArgs, launchDir } });
    ok(msg.startsWith(`Invalid args.launchDir: it must be a folder named launch-<n> directly inside the stateDir ${STATE}`),
      `${what} throws: ${msg.slice(0, 70)}`);
  }
  // Windows folds case in a drive path, and the tool prints forward slashes whatever the caller passed.
  for (const launchDir of ['e:\\R\\runs\\t-refine\\launch-3\\', 'E:/r/runs/t-refine/launch-3']) {
    const { out } = await run({ 'plan-critic': CLEAN }, { ...baseArgs, launchDir });
    ok(String(out.lastCritique).toLowerCase() === 'e:/r/runs/t-refine/launch-3/plan-critique-1.md',
      `${launchDir} is accepted as launch-3 of the stateDir: ${out.lastCritique}`);
  }
  // The operator may spell the stateDir for reserve another way than the engine does.
  const RESOLVED = [
    ['E:/r/x/../runs/t-refine', 'E:/r/runs/t-refine/launch-2', 'a stateDir with a .. segment'],
    ['E:/r//runs/./t-refine/', 'E:/r/runs/t-refine/launch-2', 'a stateDir with a repeated slash and a . segment'],
    ['/srv/a/../state', '/srv/state/launch-2', 'a POSIX stateDir with a .. segment'],
    ['E:/r/runs/t-refine', 'E:/r/runs/x/../t-refine/launch-2', 'a launchDir with a .. segment'],
  ];
  for (const [stateDir, launchDir, what] of RESOLVED) {
    const { out } = await run({ 'plan-critic': CLEAN }, { ...baseArgs, stateDir, launchDir });
    ok(out.lastCritique === `${launchDir}/plan-critique-1.md`, `${what} is accepted as launch-2 of its stateDir: ${out.lastCritique}`);
  }
  for (const [stateDir, launchDir, what] of [
    ['E:/r/runs/t-refine', 'E:/r/runs/t-refine/../other-refine/launch-1', 'a launchDir whose .. leads to another stateDir'],
    ['/srv/state', '/SRV/state/launch-1', 'a POSIX launchDir that differs in case'],
  ]) {
    const msg = await throwsWith(ENGINE, { args: { ...baseArgs, stateDir, launchDir } });
    ok(msg.startsWith('Invalid args.launchDir: it must be a folder named launch-<n> directly inside the stateDir'), `${what} throws: ${msg.slice(0, 70)}`);
  }
  for (const priorRounds of [0, 4, null]) {
    const msg = await throwsWith(ENGINE, { args: { ...baseArgs, priorRounds } });
    ok(msg.startsWith('Retired arg: args.priorRounds is retired, since each launch counts its rounds from 1')
      && msg.includes('args.launchDir') && msg.includes('`node <launch.mjs> reserve <stateDir> --keep <planPath>`'),
      `priorRounds ${JSON.stringify(priorRounds)} throws, naming launchDir and the reserve command: ${msg.slice(0, 60)}`);
  }
}

section('conventionFiles reach the critic and the editor, and a bad value throws');
// The distilled conventions line is an index, so both roles read the target's own instruction files in full.
{
  const HEAD = "CONVENTION FILES (the target's own rules, which the CONVENTIONS line above indexes. Read each one in full):";
  const none = await run({ 'plan-critic': firstRound(GAPS, CLEAN), 'plan-editor': FOLD_OK });
  ok(!none.prompt('plan-critic').includes('CONVENTION FILES') && !none.prompt('plan-editor').includes('CONVENTION FILES'), 'without the arg, no prompt carries the section');
  const set = await run({ 'plan-critic': firstRound(GAPS, CLEAN), 'plan-editor': FOLD_OK }, { ...baseArgs, conventionFiles: [' CLAUDE.md', ' E:/home/.claude/CLAUDE.md '] });
  for (const role of ['plan-critic', 'plan-editor']) {
    ok(set.prompt(role).includes(`${HEAD}
  - E:/repo/CLAUDE.md
  - E:/home/.claude/CLAUDE.md
`), `the ${role} prompt lists each file trimmed, a relative one resolved against target.repo`);
  }
  for (const bad of ['CLAUDE.md', [' '], [null]]) {
    const msg = await throwsWith(ENGINE, { args: { ...baseArgs, conventionFiles: bad } });
    ok(msg.startsWith('Invalid args.conventionFiles: it must be an array of file paths') && msg.includes(JSON.stringify(bad)),
      `conventionFiles ${JSON.stringify(bad)} throws naming the value: ${msg.slice(0, 120)}`);
  }
}

section('a launch without blockTool throws, naming the check that runs the tool');
// An installed plugin keeps run-state (root) apart from tools/, so no path derived from root names the tool.
{
  const { blockTool: _, ...NO_TOOL } = baseArgs;
  for (const [args, what] of [[NO_TOOL, 'a missing path'], [{ ...baseArgs, blockTool: '' }, 'an empty path'], [{ ...baseArgs, blockTool: 7 }, 'a path that is not a string']]) {
    const msg = await throwsWith(ENGINE, { args });
    ok(msg.startsWith('Missing args.blockTool: pass the path of the plan-block.mjs that the check `node <plan-block.mjs> <planPath> --list` runs before the pre-launch command'),
      `${what} throws, naming the arg and the check: ${msg.slice(0, 70)}`);
  }
  const { out, prompt } = await runEngine(ENGINE, { args: { ...baseArgs, blockTool: 'C:\\plug\\tools\\plan-block.mjs' }, respond: { 'plan-critic': firstRound(GAPS, QUESTIONS), 'plan-editor': FOLD_OK } });
  ok(prompt('plan-editor').includes("node 'C:/plug/tools/plan-block.mjs' 'E:/plans/bus.md' --list"), 'the editor re-validates through the passed path, backslashes normalized');
  // A home folder may hold an apostrophe, which would end the quote and break the editor's last step.
  const home = "C:/Users/O'Brien";
  const quotedHome = "C:/Users/O'\\''Brien";
  const apostrophe = await run({ 'plan-critic': GAPS, 'plan-editor': FOLD_OK }, { ...baseArgs, maxRounds: 2, planPath: `${home}/p.md`, blockTool: `${home}/tools/plan-block.mjs` });
  ok(apostrophe.prompt('plan-editor').includes(`node '${quotedHome}/tools/plan-block.mjs' '${quotedHome}/p.md' --list`), 'an apostrophe in the tool and plan paths is escaped in the editor\'s list command');
  ok(apostrophe.out.nextStep.includes(`--keep '${quotedHome}/p.md'`), 'and in the reserve command');
  ok(String(out.nextStep ?? '').includes("node 'C:/plug/tools/launch.mjs' reserve "),
    'and a relaunch reserves through the launch.mjs beside it');
}

section('args.toolForm command renders the plan-block call as its launcher, the launch.mjs call keeps its path, and any other value throws');
// A run whose agents find the plugin's bin/ launchers on their path calls plan-block.mjs by its command, whose allow
// rule names no folder. Only the operator runs launch.mjs, which ships no launcher.
{
  const COMMAND_ARGS = { ...baseArgs, toolForm: 'command' };
  const asCommand = (text) => text.replaceAll(LIST, "aipg-plan-block 'E:/plans/bus.md' --list");
  const BROKEN = { 'plan-critic': GAPS, 'plan-editor': { ...FOLD_OK, plan_parses: false } };
  const folded = await run({ 'plan-critic': firstRound(GAPS, QUESTIONS), 'plan-editor': FOLD_OK }, COMMAND_ARGS);
  ok(folded.prompt('plan-editor').includes(asCommand(LIST)) && !folded.prompt('plan-editor').includes("node 'E:/r/tools/plan-block.mjs'"),
    'the editor re-validates through the launcher, and its prompt holds no path-form call');
  const broken = await run(BROKEN, COMMAND_ARGS);
  ok(String(broken.out.nextStep).includes(asCommand(`Repair E:/plans/bus.md by hand until ${LIST} exits 0, then relaunch.`))
    && String(broken.out.nextStep).includes(asCommand(`To relaunch, ${LAUNCH}.`))
    && String(broken.out.nextStep).includes("That pre-launch command is node 'E:/r/tools/launch.mjs' reserve "),
  'plan-broken: nextStep checks the parse and relaunches through the launcher, and keeps the path form of launch.mjs');
  ok(broken.logs.some((l) => l.includes(`(${asCommand(LIST)} must exit 0)`)), 'plan-broken: the log line names the launcher');
  const dead = await run({ 'plan-critic': GAPS, 'plan-editor': null }, COMMAND_ARGS);
  ok(String(dead.out.nextStep).includes(asCommand(`Run ${LIST} first, since the editor may have partly edited the plan.`))
    && String(dead.out.nextStep).includes(asCommand(`To replay, ${REPLAY}.`)),
  'agent-dead: nextStep checks the parse and replays through the launcher');
  for (const respond of [{ 'plan-critic': CLEAN }, BROKEN]) {
    const plain = await run(respond);
    const path = await run(respond, { ...baseArgs, toolForm: 'path' });
    const texts = (r) => JSON.stringify({ prompts: r.calls.map((c) => [c.label, c.prompt]), out: r.out, logs: r.logs });
    ok(texts(path) === texts(plain), `toolForm path renders the ${plain.out.status.split(' ')[0]} run as a run without the arg`);
  }
  for (const value of ['bare', '', 7]) {
    const { terminal, calls } = await runTrace(ENGINE, { args: { ...baseArgs, toolForm: value } });
    ok(terminal.kind === 'throw' && calls.length === 0
      && terminal.message.startsWith(`Invalid args.toolForm: it must be one of path, command; got ${JSON.stringify(value)}. Pass the toolForm that \`node <launch.mjs> tools\` prints`),
    `toolForm ${JSON.stringify(value)} throws before any agent, naming both values and the command that prints the arg: ${terminal.message.slice(0, 90)}`);
  }
}

// ---------------------------------------------------------------------------------------------
// The two death policies — deliberately different, and neither reads as a finished round
// ---------------------------------------------------------------------------------------------
section('a dead critic throws on every round — zero gaps from an agent that died is not convergence');
{
  const r1 = await throwsWith(ENGINE, { args: baseArgs, respond: { 'plan-critic': null } });
  ok(/Plan critic returned nothing in round 1/.test(r1) && /resumeFromRunId/.test(r1),
    `round 1 throws with the resume hint: ${r1.slice(0, 50)}`);
  ok(r1.includes(`To replay, ${REPLAY}.`) && !r1.includes('launch.mjs'),
    'and names the notification-turn launch path, whose pre-launch command reserves no new folder');
  const resumed = await throwsWith(ENGINE, { args: { ...baseArgs, launchDir: `${STATE}/launch-4` }, respond: { 'plan-critic': null } });
  ok(resumed.includes('Plan critic returned nothing in round 1')
    && resumed.includes(`Replay with the same args and runId, launchDir ${STATE}/launch-4 included, plus the Workflow tool's resumeFromRunId, so the cached agents return and the critic of round 1 runs again.`),
    `the replay names this launch's launchDir: ${resumed.slice(0, 50)}`);

  const r2 = await throwsWith(ENGINE, {
    args: baseArgs,
    respond: { 'plan-critic': firstRound(GAPS, null), 'plan-editor': FOLD_OK },
  });
  ok(/Plan critic returned nothing in round 2/.test(r2),
    `a critic that dies AFTER a fold throws too — a fold nobody re-read is not a clean plan: ${r2.slice(0, 50)}`);
}

section('a dead editor halts instead, because the round\'s critique file survives it');
{
  const { out, byLabel } = await run({ 'plan-critic': GAPS, 'plan-editor': null });
  eq(out.status, EDITOR_DEAD, 'status');
  eq(out.rounds, 1, 'it halts in the round it died in, not at the budget');
  eq(byLabel('plan-critic').length, 1, 'and no further critic re-read a plan nothing folded into');
  ok(out.lastCritique.endsWith('plan-critique-1.md'), 'the file a relaunch resumes the fold from is named');
  handBack(out, true, [
    `Run ${LIST} first, since the editor may have partly edited the plan.`,
    `Then replay with the same args and runId, launchDir ${LDIR} included, plus the Workflow tool's resumeFromRunId, so the cached critic returns and only the fold of ${LDIR}/plan-critique-1.md runs again.`,
    `To replay, ${REPLAY}.`,
    'A relaunch without resumeFromRunId takes a newly reserved launchDir instead and runs a critic before any fold.',
  ], 'agent-dead');
  const { out: resumed } = await run({ 'plan-critic': GAPS, 'plan-editor': null }, { ...baseArgs, launchDir: `${STATE}/launch-4` });
  handBack(resumed, true, [
    `Then replay with the same args and runId, launchDir ${STATE}/launch-4 included, plus the Workflow tool's resumeFromRunId, so the cached critic returns and only the fold of ${STATE}/launch-4/plan-critique-1.md runs again.`,
  ], 'agent-dead in launch 4');
}

// ---------------------------------------------------------------------------------------------
// Self-contradictory returns — a count saying work happened, with no file to hold it
// ---------------------------------------------------------------------------------------------
section('a critic that reports findings it never wrote halts before the editor');
{
  const { out, labels } = await run({ 'plan-critic': UNWRITTEN });
  eq(out.status, NO_CRITIQUE, 'status');
  ok(!labels.some((l) => l.startsWith('plan-editor')), 'the editor is never spawned against a file that does not exist');
  eq(out.lastCritique, '', 'and no file is named — nothing confirmed writing one');
  handBack(out, true, ['Relaunch to redo the round.', RELAUNCH], 'critique-unwritten');

  const { out: asked } = await run({ 'plan-critic': { wrote_file: false, gap_count: 0, question_count: 1 } });
  eq(asked.status, NO_CRITIQUE, 'an unwritten QUESTION halts the same way, ahead of the needs-answers branch');
}

section('a relayed user request relaunches in a newly reserved launch folder');
{
  const { out } = await run({ 'plan-critic': { ...GAPS, relayed_request: true } }, { ...baseArgs, launchDir: `${STATE}/launch-3` });
  ok(String(out.nextStep ?? '').includes(relaunchFrom(`${STATE}/launch-3`)) && String(out.nextStep ?? '').includes(`To relaunch, ${LAUNCH}.`),
    'the relaunch reserves a new launch folder in place of launch-3');
}

section('a critic that reports a clean round it never wrote halts instead of converging');
// A clean round writes "No gaps.", so a clean return with no file confirmed has no record that a critic looked.
{
  const { out, labels } = await run({ 'plan-critic': { ...CLEAN, wrote_file: false } });
  eq(out.status, NO_CRITIQUE, 'status');
  ok(!labels.some((l) => l.startsWith('plan-editor')), 'and no editor is spawned');
  eq(out.lastCritique, '', 'and no file is named');
  const { out: later } = await run({ 'plan-critic': firstRound(GAPS, { ...CLEAN, wrote_file: false }), 'plan-editor': FOLD_OK });
  eq(later.status, NO_CRITIQUE, 'an unwritten clean round after a fold halts the same way');
  eq(later.lastCritique, `${LDIR}/plan-critique-1.md`, 'and names the last file a critic confirmed writing');
}

section('a critic that reports FYI items it never wrote halts instead of converging');
// Below-floor findings never drive a fold, but the critique file is still their only record.
{
  const { out, labels } = await run({ 'plan-critic': { wrote_file: false, gap_count: 0, question_count: 0, fyi_count: 1 } });
  eq(out.status, NO_CRITIQUE, 'status');
  ok(!labels.some((l) => l.startsWith('plan-editor')), 'and no editor is spawned');
}

section('an editor that reports folds it never wrote halts, and a broken parse halts separately');
{
  const { out } = await run({ 'plan-critic': GAPS, 'plan-editor': { ...FOLD_OK, wrote_file: false } });
  eq(out.status, NO_FOLD, 'the fold exists nowhere, so the next critic would re-find the same gaps');
  eq(out.rounds, 1, 'halted on the round that claimed it');
  handBack(out, true, ['Inspect E:/plans/bus.md, then relaunch.', RELAUNCH], 'fold-unattested');

  const { out: broken } = await run({ 'plan-critic': GAPS, 'plan-editor': { ...FOLD_OK, plan_parses: false } });
  eq(broken.status, PLAN_BROKEN, 'a file every later consumer reads is repaired by hand, not by another round');
  handBack(broken, true, [`Repair E:/plans/bus.md by hand until ${LIST} exits 0, then relaunch.`, RELAUNCH], 'plan-broken');

  // The guard is scoped to a NONZERO fold: an editor that declined every gap wrote nothing to the plan
  // file, and reporting that honestly must not be read as an unattested fold.
  const { out: allDeclined } = await run({
    'plan-critic': firstRound(GAPS, CLEAN),
    'plan-editor': { wrote_file: false, folded: 0, declined: 2, plan_parses: true },
  }, { ...baseArgs, maxRounds: 2 });
  eq(allDeclined.status, CONVERGED, 'folded 0 with wrote_file false is legal and the loop carries on');
  eq(allDeclined.dismissedCount, 2, 'with the declines still on the ledger total');
}

// ---------------------------------------------------------------------------------------------
// The ledger totals
// ---------------------------------------------------------------------------------------------
section('garbage counts from the editor do not poison the ledger total');
// `dismissedCount += NaN` is permanently NaN, and every later round adds to a number that can no longer
// report anything. The coercion guards must survive a null, a string and a negative alike.
{
  for (const bad of [{ folded: null, declined: 'two', limits_cut: 'one' }, { folded: 'nine', declined: null, limits_cut: null }, { folded: -3, declined: -4, limits_cut: -2 }]) {
    const { out, logs } = await run({
      'plan-critic': GAPS,
      'plan-editor': { wrote_file: true, plan_parses: true, ...bad },
    }, { ...baseArgs, maxRounds: 2 });
    eq(out.dismissedCount, 0, `${JSON.stringify(bad)} collapses to 0, never NaN`);
    eq(out.limitsCut, 0, `${JSON.stringify(bad)} leaves no limit counted`);
    ok(out.status === EXHAUSTED && logs.some((l) => /folded 0, declined 0/.test(l)),
      'the run reaches its normal terminal and the round line reports the coerced numbers');
  }
}

section('dismissedCount sums the editor\'s declines across every round, not just the last');
{
  const { out } = await run({
    'plan-critic': GAPS,
    'plan-editor r1': { ...FOLD_OK, declined: 1 },
    'plan-editor r2': { ...FOLD_OK, declined: 2 },
    'plan-editor r3': { ...FOLD_OK, declined: 4 },
  }, { ...baseArgs, maxRounds: 4 });
  eq(out.rounds, 4, 'three rounds folded before the confirm round');
  eq(out.dismissedCount, 7, 'and the total is their sum');
}

section('run-state and plan files inside the target repo each draw their own warning');
// Either one inside the repo is a route to the spec for develop-cycle's blind reviewer later. Each guard
// asserts on a substring the OTHER guard's line lacks: two guards that match one assertion prove nothing.
const planWarnings = (logs) => logs.filter((l) => l.includes('resolves inside the target repo'));
const stateWarnings = (logs) => logs.filter((l) => l.includes('INSIDE the target repo'));
{
  const { logs } = await run({ 'plan-critic': CLEAN }, { ...baseArgs, stateDir: 'E:/repo/runs/t-refine', launchDir: 'E:/repo/runs/t-refine/launch-1' });
  eq(stateWarnings(logs).length, 1, 'run-state inside the repo warns once');
  eq(planWarnings(logs).length, 0, 'and does not also fire the plan guard');
}
{
  const { logs } = await run({ 'plan-critic': CLEAN }, { ...baseArgs, planPath: 'E:\\repo\\docs\\bus.md' });
  const warn = planWarnings(logs);
  eq(warn.length, 1, 'a plan file inside the repo warns once');
  ok((warn[0] ?? '').includes('E:/repo/docs/bus.md'), `and names the normalized path: ${(warn[0] ?? '(none)').slice(0, 60)}`);
  eq(stateWarnings(logs).length, 0, 'and is not the run-state guard firing');
}
{
  const { logs } = await run({ 'plan-critic': CLEAN });
  eq(stateWarnings(logs).length + planWarnings(logs).length, 0, 'both outside the repo draw nothing');
}
{
  // Windows folds case in a drive or UNC path, so a path that spells the repo in another case is still
  // inside it. A POSIX path keeps its case.
  const CASES = [
    ['E:/repo', 'E:\\repo\\', 1, 'the repo root itself, in backslashes with a trailing slash'],
    ['E:/repo', 'e:/REPO/runs/t', 1, 'a drive path in another case'],
    ['//server/share/repo', '//SERVER/share/Repo/runs/t', 1, 'a UNC path in another case'],
    ['/srv/repo', '/srv/REPO/runs/t', 0, 'a POSIX path in another case, so a macOS spelling draws no warning'],
    ['E:/repo', 'E:/repo-state/t', 0, 'a folder beside the repo whose name extends the repo\'s'],
  ];
  for (const [repo, path, warns, what] of CASES) {
    const { logs } = await run({ 'plan-critic': CLEAN }, { ...baseArgs, target: { repo }, stateDir: path, launchDir: `${path.replace(/[\\/]+$/, '')}/launch-1`, planPath: `${path}/bus.md` });
    eq(stateWarnings(logs).length, warns, `run-state: ${what} warns ${warns} time(s)`);
    eq(planWarnings(logs).length, warns, `plan file: ${what} warns ${warns} time(s)`);
  }
}

// ---------------------------------------------------------------------------------------------
// Arg validation — every one of these throws BEFORE an opus critic is spawned
// ---------------------------------------------------------------------------------------------
section('a payload the loop cannot trust throws instead of running a round');
// Each responder below would report a CLEAN round, so an engine that defaulted any of these would hand
// back `converged` for a plan no critic ever read — the single worst thing this file can say.
{
  const BAD = [
    ['runId', { ...baseArgs, runId: undefined }],
    ['root', { ...baseArgs, root: undefined }],
    ['planPath', { ...baseArgs, planPath: undefined }],
    ['target.repo', { ...baseArgs, target: {} }],
    ['critiqueSeverity', { ...baseArgs, critiqueSeverity: 'nit' }],
    ['launchDir', { ...baseArgs, launchDir: undefined }],
    ['launchDir outside the stateDir', { ...baseArgs, launchDir: 'E:/r/runs/t/launch-1' }],
    ['priorRounds', { ...baseArgs, priorRounds: 0 }],
  ];
  for (const [name, args] of BAD) {
    const { terminal, calls } = await runTrace(ENGINE, { args, respond: { 'plan-critic': CLEAN } });
    ok(terminal.kind === 'throw' && calls.length === 0,
      `${name} throws before the first critic: ${terminal.message.slice(0, 45)}`);
  }
  const noRepo = await throwsWith(ENGINE, { args: { ...baseArgs, target: {} } });
  ok(noRepo.startsWith('args.target.repo is required') && noRepo.endsWith('an omitted repo would resolve under root, so the critic would clear a plan it never checked.'),
    `a missing repo names the folder it would resolve to: ${noRepo}`);
}

await pinRoleMaps({
  engine: ENGINE, name: 'refine', defaults: { critic: 'opus', editor: 'opus' },
  runs: [{ args: { ...baseArgs, maxRounds: 2 }, respond: { 'plan-critic': GAPS, 'plan-editor': FOLD_OK }, labels: { critic: 'plan-critic', editor: 'plan-editor' } }],
});

// A replay meets the files its interrupted attempt left in the launch folder, and the Write tool refuses to overwrite one the agent has not read.
section('every prompt that writes a file says to Read a file an interrupted attempt left first, and a rejected write is not a write');
{
  const { prompt } = await run({ 'plan-critic': GAPS, 'plan-editor': FOLD_OK }, { ...baseArgs, maxRounds: 2 });
  const sites = [
    ["the critic's critique file", prompt('plan-critic'), 1, 1],
    ["the editor's plan edits", prompt('plan-editor'), 0, 1],
  ];
  pinWriteNotes(sites, REPLACE_NOTE);
  pinFileWriteNote(sites);
  ok(!prompt('plan-critic').includes("earlier launch's text"), 'and no prompt says a file may hold an earlier launch\'s text');
}
