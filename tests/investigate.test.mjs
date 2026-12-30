// investigate/investigate-cycle.mjs — bounded exhaustive search with memory.
// Focus: the EIGHT terminal statuses, each asserted as a whole literal. "Ran out of rounds", "ran out of
// tokens", "nothing can qualify", "stopped on diminishing returns" and "the round added nothing" are five
// different facts, and a test that asserts only "the loop ended" passes just as well when the engine
// reports the wrong one — which is exactly how fatigue would come to masquerade as a proof. After that:
// the critic gate, dead agents (a dead investigator must never read as an exhausted search), and what the
// prompts actually name.
import { readFileSync } from 'node:fs';
import { runEngine, throwsWith, readMeta, REPO_ROOT, section, ok, eq } from './harness.mjs';
import { pinRoleMaps, pinWriteNotes, pinFileWriteNote } from './role-map-pin.mjs';

const ENGINE = 'workflows/investigate/investigate-cycle.mjs';

const LDIR = 'E:/r/runs/t/launch-1';
const baseArgs = { runId: 't', root: 'E:/r', planPath: 'E:/r/plans/t/criteria.md', priorRounds: 0, launchDir: LDIR };
const RUN_LAUNCH = "start the pre-launch command with run_in_background, end the turn, and call the Workflow tool in the turn its notification starts. That pre-launch command is node <launch.mjs> reserve 'E:/r/runs/t' --keep options, and launchDir is the folder it prints";
const REPLAY = 'start the pre-launch command with run_in_background, end the turn, and call the Workflow tool in the turn its notification starts. A replay keeps its launchDir, so that pre-launch command is node --version, which reserves no launch folder';
const run = (respond, args = baseArgs, budget) => runEngine(ENGINE, { args, respond, budget });

// An EMPTY round: nothing found, nothing ruled out, nothing claimed. Spread over it to script the
// interesting cases — but note that on its own it now STALLS the run at r1, so a scenario that needs a
// second round scripts LEARN instead.
const INV  = { wrote_files: true, disqualified_added: 0, rediscovered: 0, next_avenue_confidence: 'low', claim: 'none', needs_user: false, option_ids: [] };
const CRIT = { wrote_file: true, upheld: [], verified_ids: [], disqualified: [], contests_claim: false, agree: false, needs_user: false, reopened: 0 };
// A LEARNING round: it qualifies nothing but closes candidates in the ledger. Answer-neutral and still
// legitimate — a real run does this constantly — so it must not trip the stalled backstop.
const LEARN = { ...INV, disqualified_added: 1 };

section('a dead investigator throws — it must never read as an exhausted search');
// "Found nothing, swept everything" is the exact shape of a dead agent's return. Laundering it would
// report a proof of absence the engine never obtained.
{
  const msg = await throwsWith(ENGINE, { args: baseArgs, respond: { 'investigate': null } });
  ok(/Investigator returned nothing/.test(msg) && /NOT an exhausted search/.test(msg) && /resumeFromRunId/.test(msg),
    `throws, says it is not exhaustion, and carries the resume hint: ${msg.slice(0, 60)}`);
}

section('a dead run-phase critic throws — its options are unverified, not upheld');
{
  const msg = await throwsWith(ENGINE, {
    args: baseArgs,
    respond: { 'investigate': { ...INV, option_ids: ['opt-a'] }, 'critique': null },
  });
  ok(/Acceptance critic returned nothing/.test(msg) && /resumeFromRunId/.test(msg),
    `throws with the resume hint: ${msg.slice(0, 60)}`);
}

section('a dead refine-phase criteria critic throws rather than passing the criteria');
// The one phase whose entire job is finding what is missing: "no gaps" and "no critic" must never look
// the same to the caller (a `critique?.verdict ?? 'ready'` fallback is what NOT to copy).
{
  const msg = await throwsWith(ENGINE, { args: { ...baseArgs, phase: 'refine' }, respond: { 'criteria-critic': null } });
  ok(/Criteria critic returned nothing/.test(msg) && /NOT a clean bill of health/.test(msg),
    `throws instead of reporting sound criteria: ${msg.slice(0, 60)}`);
}

section('phase:"refine" stops at its critic and writes nothing');
// Case 3 alone cannot catch a refine phase that spawns its critic and then falls through into the search
// loop — it throws on the null either way. This is the case that pins the phase boundary.
{
  const { out, calls } = await run({
    'criteria-critic': {
      gaps: [{ title: 'no evidence standard' }],
      questions: [{ question: 'which runtime?' }],
      unfalsifiable: [{ criterion: 'must be maintainable', why: 'no evidence settles it' }],
    },
  }, { ...baseArgs, phase: 'refine' });
  eq(calls.length, 1, 'one critic, and the phase stops there — no investigator');
  eq(out.gaps.length, 1, 'gaps come back on the return');
  eq(out.questions.length, 1, 'questions too');
  eq(out.unfalsifiable.length, 1, 'and the unfalsifiable criteria — this phase\'s distinctive finding');
  ok(!/runs\/[^\s'"]*\.md/.test(JSON.stringify(out)), 'the return names no written file — refine writes nothing');
  ok(/AskUserQuestion/.test(out.nextStep) && /phase:"run"/.test(out.nextStep),
    'nextStep relays the blocking questions first, then routes back into the criteria file');
  ok(out.nextStep.includes('REPLACING every unfalsifiable criterion with one that evidence can settle')
    && out.nextStep.includes('A criterion nothing can decide never converges.'),
    'beside a question, an unfalsifiable criterion still gets the replace rule');
  const { out: asked } = await run({
    'criteria-critic': { gaps: [], questions: [{ question: 'which runtime?' }], unfalsifiable: [] },
  }, { ...baseArgs, phase: 'refine' });
  ok(!asked.nextStep.includes('REPLACING'), 'a question with no unfalsifiable criterion carries no replace rule (guard)');

  // An unfalsifiable criterion with no blocking question still has to be routed: it is the one finding
  // that makes the search loop unable to converge at all, so it may not fall through as "sound".
  const { out: quiet } = await run({
    'criteria-critic': { gaps: [], questions: [], unfalsifiable: [{ criterion: 'must be popular' }] },
  }, { ...baseArgs, phase: 'refine' });
  ok(/REPLACE every unfalsifiable criterion/.test(quiet.nextStep), 'an unfalsifiable criterion alone still routes back into the criteria');

  // A run launched from a user turn relays that message to the investigator, and the engine sees it only after the round.
  const { out: sound } = await run({ 'criteria-critic': { gaps: [], questions: [], unfalsifiable: [] } }, { ...baseArgs, phase: 'refine' });
  for (const [what, step] of [['a question', out.nextStep], ['an unfalsifiable criterion', quiet.nextStep], ['sound criteria', sound.nextStep]]) {
    const s = String(step ?? '');
    ok(s.includes('launch phase:"run" with this SAME runId, a newly reserved launchDir and priorRounds: 0 for a new search'),
      `after ${what}, the run launch takes a newly reserved launchDir: ${s.slice(-200)}`);
    ok(s.includes(`To launch, ${RUN_LAUNCH}.`),
      `after ${what}, the run launch names the notification-turn path and the reserve command: ${s.slice(-200)}`);
    ok(/priorRounds: 0 for a new search, or, to continue an earlier search, the value its last run's nextStep names, the value its last run took when it threw, or with neither at hand the highest <N> among the acceptance-review-r<N>\.md files in the stateDir and in its launch folders, 0 when there are none\./.test(s),
      `after ${what}, the run launch names the priorRounds of a continued search: ${s.slice(-200)}`);
  }
}

section('the investigator\'s required reads are numbered steps ahead of the search');
// A skipped memory or review read re-proposes closed candidates or re-runs swept avenues.
{
  const { byLabel } = await run({ 'investigate': (label) => (/r1$/.test(label) ? LEARN : INV), 'critique': CRIT }, { ...baseArgs, maxRounds: 2 });
  const [i1, i2] = byLabel('investigate').map((c) => c.prompt.replace(/\s+/g, ' '));
  const order = (p, steps) => steps.map((s) => p.indexOf(s)).every((at, i, all) => at !== -1 && (i === 0 || at > all[i - 1]));
  ok(order(i1, ['SEARCH MEMORY — the three files step 2 reads:', 'PROCEDURE:', '1. Read the criteria', '2. READ ALL THREE SEARCH MEMORY files',
    'Round 1: none of them may exist yet.', '3. Round 1 has no review.', '4. SEARCH', '10. THE DETERMINATION', '11. (when a criteria contradiction']),
    'round 1 reads the memory files at step 2, says it has no review at step 3, and escalates at step 11');
  ok(order(i2, ['2. READ ALL THREE SEARCH MEMORY files', '3. The critic reviewed the last round. READ', 'and answer EVERY point it raises', '4. SEARCH']),
    'a reviewed round reads its review at step 3, before it searches');
  ok(!i2.includes('Round 1: none of them may exist yet.'), 'and a later round carries no round-1 sentence');
}

section('a contested exhaustion claim buys another round, and the search can still run out of rounds');
{
  const { out, labels, byLabel } = await run({
    'investigate': { ...INV, claim: 'exhausted' },
    'critique': { ...CRIT, contests_claim: true },
  }, { ...baseArgs, maxRounds: 3 });
  ok(labels.includes('investigate r2'), 'the contested claim forced a second investigator round');
  eq(byLabel('investigate').length, 3, 'and it spun to the round bound');
  eq(out.status, 'not exhaustive (round budget spent)', 'status');
  ok(out.exhaustive === false, 'nothing is reported as exhaustive');
  // The last round CLAIMED exhaustion, so the prompt never told it to label the file partial. The
  // caveat has to say the file asserts a rejected claim, or the operator relays it as a finished answer.
  ok(out.determination.endsWith('DETERMINATION.md'), 'the partial determination is surfaced');
  ok(/asserts the exhaustion claim the run did NOT accept \(see .*acceptance-review-r3\.md\): it is NOT labelled partial and may lack WHERE NEXT, so label it a PARTIAL result/.test(out.nextStep),
    'nextStep says the file asserts a rejected claim and must be labelled partial');
  ok(!/it says so at the top/.test(out.nextStep), 'and never claims the file already says it is partial');
  ok(/not.*complete answer/i.test(out.nextStep), 'and says plainly that it is not a complete answer');

  const { out: quiet } = await run({ 'investigate': { ...INV, option_ids: ['o'] }, 'critique': CRIT }, { ...baseArgs, maxRounds: 1 });
  eq(quiet.status, 'not exhaustive (round budget spent)', 'a quiet last round runs out of rounds too');
  ok(/DETERMINATION\.md was written as a PARTIAL result \(it says so at the top\)/.test(quiet.nextStep),
    'and keeps the partial wording, since the prompt told it to label the file');

  // A claim rejected before the last round leaves a file the last round rewrote as partial.
  const { out: early } = await run({
    'investigate': (label) => (/r1$/.test(label) ? { ...INV, claim: 'exhausted' } : LEARN),
    'critique': { ...CRIT, contests_claim: true },
  }, { ...baseArgs, maxRounds: 3 });
  eq(early.status, 'not exhaustive (round budget spent)', 'an early contested claim then learning rounds run out of rounds');
  const earlyStep = String(early.nextStep ?? '');
  ok(earlyStep.includes('was written as a PARTIAL result (it says so at the top)'),
    `the last round's partial file keeps the partial wording: ${earlyStep.slice(0, 400)}`);
  ok(!earlyStep.includes('asserts the'), 'and never says the file asserts round 1\'s rejected claim');
}

section('an uncontested exhaustion claim ends the loop before the round budget');
{
  const { out, byLabel } = await run({
    'investigate': { ...INV, claim: 'exhausted' },
    'critique': { ...CRIT, agree: true, determination_defects: 2 },
  }, { ...baseArgs, maxRounds: 4 });
  eq(byLabel('investigate').length, 1, 'ended on round 1, well inside maxRounds=4');
  eq(out.status, 'exhaustive (search closed, critic agreed)', 'status');
  ok(out.exhaustive === true && out.determination.endsWith('DETERMINATION.md'), 'the determination file is surfaced');
  ok(out.determinationDefects === 2, 'the critic\'s determination defects are counted on the return');
  ok(out.nextStep.includes('The critic found 2 defect(s) in the determination') && out.nextStep.includes(out.reviewFile),
    'nextStep states the count and names the review file that holds them');
  ok(out.nextStep.startsWith('The search is CLOSED: the critic agreed it is exhaustive. Present the determination:'),
    'nextStep leads with the terminal state');
  ok(out.nextStep.includes("The return's `options` holds the verified set of 0 option(s)."), 'nextStep names the verified option set');
  ok(out.nextStep.includes('run decide-cycle over this option set, not a re-run here'), 'and routes ranking to decide over that set');
}

section('an agreed saturation claim is a STOPPED search with its own terminal, never a closed one');
// The failure this exists to prevent: a critic agrees to "I am not finding more", and the run reports it
// with the same word it uses for a search that was PROVED complete. They are different facts.
{
  const { out, byLabel } = await run({
    'investigate': { ...INV, option_ids: ['opt-a'], claim: 'saturated' },
    'critique': { ...CRIT, upheld: ['opt-a'], verified_ids: ['opt-a'], agree: true, determination_defects: 2 },
  }, { ...baseArgs, maxRounds: 4 });
  eq(byLabel('investigate').length, 1, 'the agreed claim ended the loop on round 1, well inside maxRounds=4');
  eq(out.status, 'stopped on saturation (diminishing returns, critic agreed — the search is open, not closed)', 'status');
  ok(out.saturated === true, 'the return carries the flag');
  ok(out.exhaustive === false && out.noSolution === false,
    'and nothing on the return claims the search was closed — that is the whole reason it is its own terminal');
  ok(out.determination.endsWith('DETERMINATION.md'), 'the claiming round was told to write one, so it is named');
  ok(/WHERE NEXT/.test(out.nextStep) && /OPEN, not closed/.test(out.nextStep),
    'nextStep leads with WHERE NEXT and says plainly that the search is open');
  eq(out.options.join(), 'opt-a', 'the upheld option is still a valid answer — stopping does not invalidate what was found');
  ok(out.reviewFile.endsWith('acceptance-review-r1.md') && out.nextStep.includes(out.reviewFile),
    'nextStep points at the review, the only place a determination linking a disqualified option is recorded');
  ok(out.determinationDefects === 2, 'the critic\'s determination defects are counted on the return');
  ok(out.nextStep.includes('The critic found 2 defect(s) in the determination'), 'and nextStep states the count');
  ok(!/ANSWER may still link an option the critic disqualified/.test(out.nextStep),
    'no disqualified-option warning: the critic corrects ANSWER to its verdicts, and a failed correction counts as a defect');
  ok(out.nextStep.includes('Offer E:/r/runs/t/DISQUALIFIED.md for what was ruled out and why.'), 'nextStep offers the ledger as an artifact');
  ok(out.nextStep.includes(`re-invoke phase:"run" with the same runId, a newly reserved launchDir in place of ${LDIR} and priorRounds: 1`)
    && out.nextStep.includes(`To re-invoke, ${RUN_LAUNCH}.`),
    'a continuation reserves a new launch folder');
}

section('a contested saturation claim buys another round');
{
  const { out, labels, byLabel } = await run({
    'investigate': { ...INV, option_ids: ['opt-a'], claim: 'saturated' },
    'critique': { ...CRIT, contests_claim: true },
  }, { ...baseArgs, maxRounds: 3 });
  ok(labels.includes('investigate r2'), 'the contested claim forced a second investigator round');
  eq(byLabel('investigate').length, 3, 'and it spun to the round bound');
  eq(out.status, 'not exhaustive (round budget spent)', 'status');
  ok(out.saturated === false, 'a contested claim never reaches the saturated terminal');
}

section('one claim field and one contest flag: the schemas carry each fact once');
// One enum carries exactly one claim, and one contest flag covers whichever claim the round made, so no
// second copy of either fact needs reconciling.
{
  const { calls } = await run({ 'investigate': { ...INV, option_ids: ['opt-a'] }, 'critique': CRIT }, { ...baseArgs, maxRounds: 1 });
  const invSchema = calls.find((c) => c.label === 'investigate r1').opts.schema;
  const critSchema = calls.find((c) => c.label === 'critique r1').opts.schema;
  ok(invSchema.required.includes('claim') && invSchema.required.includes('option_ids'), 'the investigator schema requires claim and option_ids');
  eq(JSON.stringify(invSchema.properties.claim.enum), JSON.stringify(['none', 'exhausted', 'no_solution', 'saturated']), 'claim is one enum over the three claims and none');
  for (const gone of ['new_options', 'exhausted', 'no_solution', 'saturated', 'near_misses']) {
    ok(!(gone in invSchema.properties) && !invSchema.required.includes(gone), `the investigator schema has no ${gone}`);
  }
  ok(critSchema.required.includes('contests_claim'), 'the critic schema requires contests_claim');
  for (const gone of ['contests_exhaustion', 'contests_saturation', 'near_misses']) {
    ok(!(gone in critSchema.properties) && !critSchema.required.includes(gone), `the critic schema has no ${gone}`);
  }

  // A claim outside the enum is no claim, the way an off-scale confidence is no signal (guard).
  const { out: closed } = await run({
    'investigate': { ...INV, claim: 'closed' },
    'critique': { ...CRIT, agree: true },
  }, { ...baseArgs, maxRounds: 1 });
  eq(closed.status, 'not exhaustive (round budget spent)', 'an unknown claim word ends on the round budget');
  ok(closed.exhaustive === false, 'and is never reported as exhaustive');

  // The one flag is read for either claim kind, even beside an agree.
  for (const [kind, inv, logged] of [['coverage', { ...INV, claim: 'exhausted' }, 'termination'], ['saturation', { ...LEARN, claim: 'saturated' }, 'saturation']]) {
    const { out, labels, logs } = await run({
      'investigate': inv,
      'critique': { ...CRIT, agree: true, contests_claim: true },
    }, { ...baseArgs, maxRounds: 2 });
    ok(labels.includes('investigate r2'), `contests_claim buys another round for a ${kind} claim`);
    ok(logs.some((l) => new RegExp(`r1: ${logged} claim CONTESTED`).test(l)), `and the ${kind} claim is logged as CONTESTED`);
    eq(out.status, 'not exhaustive (round budget spent)', `and the contested ${kind} claim never reaches its terminal`);
  }
}

section('a round that adds NOTHING stalls the run rather than buying another empty one');
// The backstop. An empty round leaves the next round nothing to diverge FROM, so another one costs full
// price for the same result. A run's first round always gets a critic, so the critic-less stall is r2.
{
  const { out, labels, logs } = await run({
    'investigate': (label) => (/r1$/.test(label) ? LEARN : INV),
    'critique': CRIT,
  }, { ...baseArgs, maxRounds: 5 });
  eq(labels.join(), 'investigate r1,critique r1,investigate r2', 'it stopped at r2 — no third round, and no critic spawned over nothing');
  eq(out.status, 'stalled (a round added nothing new and claimed nothing)', 'status');
  eq(out.rounds, 2, 'two rounds ran');
  ok(/No critic ran in round 2/.test(out.nextStep), 'nextStep says the stalled round had no critic');
  ok(out.nextStep.includes("No critic ran in round 2, and the return's `options` holds the verified set of 0 option(s)."),
    'and names the verified option set the last critic left');
  eq(out.determination, '', 'and NO determination is named — nothing was claimed, none was due, none was written');
  ok(/SEARCHED\.md/.test(out.nextStep) && /NEXT:/.test(out.nextStep),
    'nextStep points at the avenue log\'s own NEXT: lines — the only record left of where to go');
  ok(/same runId/.test(out.nextStep) && /criteria\/premise/.test(out.nextStep),
    'and offers the two real continuations: resume from the memory, or change the question');
  ok(logs.some((l) => /added NOTHING/.test(l)), 'and the round is called out in the log');
  ok(!/no critic checked/.test(out.nextStep), 'round 1\'s critic checked every line, so no line is named unchecked (guard)');
  ok(out.nextStep.includes(`re-invoke phase:"run" with the same runId, a newly reserved launchDir in place of ${LDIR} and priorRounds: 2`)
    && out.nextStep.includes(`To re-invoke, ${RUN_LAUNCH}.`),
    'a re-invoke reserves a new launch folder');

  // A critic-less learning round before the stall leaves ledger lines no critic checked.
  const late = await run({ 'investigate': (label) => (/r[12]$/.test(label) ? LEARN : INV), 'critique': CRIT }, { ...baseArgs, maxRounds: 5 });
  eq(late.labels.join(), 'investigate r1,critique r1,investigate r2,investigate r3', 'round 2 learns with no critic, and round 3 stalls');
  ok(String(late.out.nextStep ?? '').includes('(what is already closed, apart from the lines tagged `r2 inv`, which no critic checked and a re-invoke\'s first critic checks)'),
    'the stalled nextStep names round 2\'s lines as unchecked');
  ok(late.logs.some((l) => /added NOTHING/.test(l) && /No critic checked the ledger lines tagged `r2 inv`/.test(l)), 'and so does the stall log line');
  ok(String(out.nextStep ?? '').includes('Round 2 wrote no determination, so there is no product file to relay.'),
    'a stall after no claim says the stalled round wrote no determination');
  ok(String(out.nextStep ?? '').includes('say plainly that round 2 found nothing new.'),
    'and says only the stalled round found nothing new, since an earlier round of the launch may have');

  // A contested claim in round 1 owed a determination, and the stall in round 2 leaves that file on disk.
  const contested = await run({
    'investigate': (label) => (/r1$/.test(label) ? { ...INV, claim: 'exhausted' } : INV),
    'critique': { ...CRIT, contests_claim: true },
  }, { ...baseArgs, maxRounds: 5 });
  eq(contested.labels.join(), 'investigate r1,critique r1,investigate r2', 'the contested claim buys round 2, which stalls');
  eq(contested.out.determination, '', 'the return names no determination');
  const contestedStep = String(contested.out.nextStep ?? '');
  ok(contestedStep.includes(`Round 2 wrote no determination. ${LDIR}/DETERMINATION.md is round 1's determination for the exhaustion claim the run did NOT accept (see ${LDIR}/acceptance-review-r1.md): it is an unaccepted determination, so do not relay it as a result.`),
    `the stalled nextStep names round 1's file as unaccepted and not to be relayed: ${contestedStep.slice(0, 400)}`);
  ok(!contestedStep.includes('no product file'), 'and never says no file exists (guard)');

  // A claim the critic merely did not agree to, without a contest, leaves the same file and gets the same words.
  const unagreed = await run({
    'investigate': (label) => (/r1$/.test(label) ? { ...INV, claim: 'saturated' } : INV),
    'critique': CRIT,
  }, { ...baseArgs, maxRounds: 5 });
  eq(unagreed.labels.join(), 'investigate r1,critique r1,investigate r2', 'the unagreed claim buys round 2, which stalls');
  const unagreedStep = String(unagreed.out.nextStep ?? '');
  ok(unagreedStep.includes(`${LDIR}/DETERMINATION.md is round 1's determination for the saturation claim the run did NOT accept`),
    `the stalled nextStep names round 1's file for an uncontested rejection too: ${unagreedStep.slice(0, 400)}`);
  ok(!/contested/i.test(unagreedStep), 'and never calls a claim no critic contested "contested"');
}

section('a LEARNING round is not a stall — ruling candidates out is progress');
// The real-run finding this protects: a round that qualifies nothing but closes several candidates is
// high-yield and answer-neutral. Counting it as "nothing" would end runs that were working.
{
  const { out, byLabel, labels } = await run({ 'investigate': LEARN, 'critique': CRIT }, { ...baseArgs, maxRounds: 3 });
  eq(byLabel('investigate').length, 3, 'a round that only appends to the ledger keeps the loop going');
  ok(!labels.includes('critique r2'), 'and after the first round spawns no critic — there is no option to check');
  eq(out.status, 'not exhaustive (round budget spent)', 'so it ends on the round budget, not on the backstop');
}

section('the FINAL round is never relabelled a stall — it owes a determination');
// The `!det` guard. With maxRounds: 1 EVERY quiet run is a final round, and calling it 'stalled' would
// hide the partial determination that round was just ordered to write and had verified.
{
  const { out, labels } = await run({ 'investigate': INV, 'critique': CRIT }, { ...baseArgs, maxRounds: 1 });
  eq(out.status, 'not exhaustive (round budget spent)', 'status — the round budget, not the backstop');
  ok(labels.includes('critique r1'), 'the determination gate still opened, so the file reaching the user was checked');
  ok(out.determination.endsWith('DETERMINATION.md'), 'and the partial determination is NAMED, not hidden behind a stall');
}

section('the critic gate: skipped over nothing, but never over a determination');
// Both halves matter. Spawning a critic over an empty round buys a meaningless verdict; NOT spawning one
// on the last round would let the determination — the file the user actually reads — reach them unchecked.
{
  const { labels } = await run({ 'investigate': LEARN, 'critique': CRIT }, { ...baseArgs, maxRounds: 3 });
  ok(labels.includes('investigate r2'), 'the investigator ran');
  ok(!labels.includes('critique r2'), 'round 2 added no OPTION and claimed nothing — no critic spawned over it');
  ok(labels.includes('critique r3'), 'but the LAST round owes a determination, so its critic runs even though the round was just as quiet');
}

section('an escalation with new options is vetted BEFORE the halt is honored');
// The one exit that could otherwise hand the user an option nobody checked. The critic runs first, and
// only its upheld ids reach the return.
{
  const { out, labels } = await run({
    'investigate': { ...INV, option_ids: ['opt-good', 'opt-bad'], needs_user: true },
    'critique': { ...CRIT, upheld: ['opt-good'], verified_ids: ['opt-good'], disqualified: ['opt-bad'] },
  });
  ok(labels.includes('critique r1'), 'the critic ran before the halt');
  eq(out.status, 'BLOCKED (needs user input)', 'status');
  eq(out.options.join(), 'opt-good', 'only the upheld option is surfaced');
  ok(!JSON.stringify(out).includes('opt-bad'), 'the disqualified id appears NOWHERE in the return');
  ok(out.needsUserFile.endsWith('NEEDS-USER.md'), 'the escalation file is named');
}

section('an escalation names the priorRounds that re-runs any round no critic answered');
// A quiet escalated round writes no review, so resuming after it would hand the next investigator a
// missing file instead of the review the escalated round never answered.
{
  const { out: byInv, labels } = await run({
    'investigate': (label) => (/r1$/.test(label) ? LEARN : { ...INV, needs_user: true }),
    'critique': CRIT,
  }, { ...baseArgs, maxRounds: 3 });
  ok(!labels.includes('critique r2'), 'the escalated round 2 ran no critic');
  eq(byInv.status, 'BLOCKED (needs user input)', 'status');
  ok(/priorRounds: 1\b/.test(byInv.nextStep) && !/priorRounds: 2\b/.test(byInv.nextStep),
    `an investigator escalation in round 2 resumes after round 1: ${byInv.nextStep.slice(0, 220)}`);
  ok(/Round 2 re-runs from its start/.test(byInv.nextStep), 'and says round 2 re-runs');
  ok(byInv.nextStep.includes(`re-invoke phase:"run" with the same runId, a newly reserved launchDir in place of ${LDIR} and priorRounds: 1`)
    && byInv.nextStep.includes(`To re-invoke, ${RUN_LAUNCH}.`),
    'the resume reserves a new launch folder, so round 2\'s rerun never writes into launch-1');

  const { out: byCrit } = await run({
    'investigate': (label) => (/r1$/.test(label) ? LEARN : { ...INV, option_ids: ['o'] }),
    'critique': (label) => (/r2$/.test(label) ? { ...CRIT, needs_user: true } : CRIT),
  }, { ...baseArgs, maxRounds: 3 });
  eq(byCrit.status, 'BLOCKED (needs user input)', 'a critic escalation halts on the same status');
  ok(/priorRounds: 2\b/.test(byCrit.nextStep) && !/re-runs from its start/.test(byCrit.nextStep),
    'and resumes after round 2, since that critic wrote round 2\'s review (guard)');

  // priorRounds: 0 would relaunch as a fresh search, which skips the resumed round's criteria re-judge.
  const { out: first, labels: firstLabels } = await run({
    'investigate': { ...LEARN, needs_user: true },
    'critique': CRIT,
  }, { ...baseArgs, maxRounds: 3 });
  ok(firstLabels.includes('critique r1'), 'the escalated round 1 still ran its critic');
  ok(/priorRounds: 1\b/.test(first.nextStep) && !/re-runs from its start/.test(first.nextStep),
    `an investigator escalation in round 1 resumes after round 1: ${first.nextStep.slice(0, 220)}`);
  const { prompt: relaunched } = await run({ 'investigate': LEARN, 'critique': CRIT },
    { ...baseArgs, priorRounds: 1, maxRounds: 1 });
  ok(relaunched('critique').replace(/\s+/g, ' ').includes('re-open in your review file every line whose named failing criterion no longer disqualifies'),
    'and the relaunched critique r2 re-opens the ledger lines the edited criteria no longer disqualify');
}

section('each escalation heads its NEEDS-USER entry with its round and role, and nextStep names that heading');
{
  const flat = (s) => s.replace(/\s+/g, ' ');
  const { out: byInv, byLabel } = await run({
    'investigate': (label) => (/r1$/.test(label) ? LEARN : { ...INV, needs_user: true }),
    'critique': CRIT,
  }, { ...baseArgs, maxRounds: 3 });
  const [i1, i2] = byLabel('investigate').map((c) => flat(c.prompt));
  ok(/Append a full entry to \S+NEEDS-USER\.md that opens with the line `## launch 1 r1 investigator`, and set needs_user=true\./.test(i1)
    && i2.includes('that opens with the line `## launch 1 r2 investigator`, and set needs_user=true.'),
    'each investigator round heads its escalation with its own round');
  ok(i1.includes('as well, opening the entry with the line `## launch 1 r1 investigator`. That entry is informational'),
    'and heads the informational no_solution entry the same way');
  ok(/Read the new entries headed "## launch 1 r2 investigator" at the end of \S+NEEDS-USER\.md/.test(byInv.nextStep),
    `the investigator halt names the round and role of the new entries: ${byInv.nextStep.slice(0, 200)}`);

  const { out: byCrit, byLabel: critLabels } = await run({
    'investigate': (label) => (/r1$/.test(label) ? LEARN : { ...INV, option_ids: ['o'] }),
    'critique': (label) => (/r2$/.test(label) ? { ...CRIT, needs_user: true } : CRIT),
  }, { ...baseArgs, maxRounds: 3 });
  const [c1, c2] = critLabels('critique').map((c) => flat(c.prompt));
  ok(/append it to \S+NEEDS-USER\.md, opening the entry with the line `## launch 1 r1 critic`, and set needs_user=true\./.test(c1)
    && c2.includes('opening the entry with the line `## launch 1 r2 critic`, and set needs_user=true.'),
    'each critic round heads its escalation with its own round');
  ok(/Read the new entries headed "## launch 1 r2 critic" at the end of \S+NEEDS-USER\.md/.test(byCrit.nextStep),
    `the critic halt names the round and role of the new entries: ${byCrit.nextStep.slice(0, 200)}`);

  const { out: byCritNoSol } = await run({
    'investigate': { ...INV, claim: 'no_solution' },
    'critique': { ...CRIT, needs_user: true },
  }, { ...baseArgs, maxRounds: 3 });
  ok(/Read the new entries headed "## launch 1 r1 critic" and "## launch 1 r1 investigator" at the end of \S+NEEDS-USER\.md/.test(byCritNoSol.nextStep),
    `a critic halt on a no_solution round also names the investigator's informational entry: ${byCritNoSol.nextStep.slice(0, 200)}`);

  const { out: byBoth } = await run({
    'investigate': { ...INV, needs_user: true },
    'critique': { ...CRIT, needs_user: true },
  }, { ...baseArgs, maxRounds: 3 });
  ok(/Read the new entries headed "## launch 1 r1 investigator" and "## launch 1 r1 critic" at the end of \S+NEEDS-USER\.md/.test(byBoth.nextStep),
    `an investigator halt also names the critic's entry when the round's critic escalated too: ${byBoth.nextStep.slice(0, 200)}`);

  // A relaunch that reruns a halted round appends under the same round and role, so only the launch number tells the entries apart.
  const { out: relaunched, byLabel: relaunchedLabels } = await run({
    'investigate': { ...INV, needs_user: true },
    'critique': CRIT,
  }, { ...baseArgs, launchDir: 'E:/r/runs/t/launch-3', maxRounds: 3 });
  ok(flat(relaunchedLabels('investigate')[0].prompt).includes('that opens with the line `## launch 3 r1 investigator`, and set needs_user=true.'),
    'a launch-3 investigator heads its escalation with launch 3');
  ok(/Read the new entries headed "## launch 3 r1 investigator" at the end of \S+NEEDS-USER\.md/.test(relaunched.nextStep),
    `and its halt names launch 3: ${relaunched.nextStep.slice(0, 200)}`);
}

section('a resumed run\'s first round re-judges every verdict and ledger line against the criteria as they read now');
// The criteria may change between runs, so verdicts and ledger lines an earlier run wrote can be stale.
{
  const flat = (s) => s.replace(/\s+/g, ' ');
  const REJUDGE = 'Then EVERY other file in';
  const NOW = 'against the criteria as they read now';
  const REOPEN = 're-open in your review file every line whose named failing criterion no longer disqualifies the candidate as the criteria read now';
  const LEDGER_OPEN = 'a line whose named failing criterion no longer disqualifies the candidate as the criteria read now is OPEN, so re-propose that candidate';
  const KEEP = 'Leave every other verdict line as it is.';

  const { byLabel } = await run({ 'investigate': { ...INV, option_ids: ['o'] }, 'critique': CRIT },
    { ...baseArgs, priorRounds: 2, maxRounds: 2 });
  const [c3, c4] = byLabel('critique').map((c) => flat(c.prompt));
  const [i3, i4] = byLabel('investigate').map((c) => flat(c.prompt));
  ok(c3.includes(REJUDGE) && c3.includes('whatever verdict line it carries') && c3.includes(NOW), 'critique r3 judges every file in options/ against the criteria as they read now');
  ok(c3.includes(REOPEN), 'critique r3 re-opens every ledger line the criteria no longer disqualify');
  ok(!c3.includes(KEEP), 'critique r3 is not told to leave earlier verdicts alone');
  ok(i3.includes(LEDGER_OPEN), 'investigate r3 re-proposes a ledger candidate the criteria no longer disqualify');
  ok(c4 && c4.includes(KEEP) && !c4.includes(REJUDGE) && !c4.includes(REOPEN), 'critique r4 keeps the unverified-only rule (guard)');
  ok(i4 && !i4.includes(LEDGER_OPEN), 'investigate r4 carries no ledger rule (guard)');

  const { prompt } = await run({ 'investigate': { ...INV, option_ids: ['o'] }, 'critique': CRIT }, { ...baseArgs, maxRounds: 1 });
  const c1 = flat(prompt('critique'));
  ok(c1.includes(KEEP) && !c1.includes(REJUDGE) && !c1.includes(REOPEN), 'a fresh run\'s critique r1 keeps the unverified-only rule (guard)');
  ok(!flat(prompt('investigate')).includes(LEDGER_OPEN), 'and its investigator carries no ledger rule (guard)');
}

section('a verified no-solution gets its own status, not the round-budget one');
{
  const { out } = await run({
    'investigate': { ...INV, claim: 'no_solution' },
    'critique': { ...CRIT, agree: true, determination_defects: 2 },
  });
  eq(out.status, 'no qualifying option exists (verified)', 'status');
  ok(out.noSolution === true && out.exhaustive === false, 'reported as a verified dead end, not as an exhaustive search');
  ok(/relaxing one criterion|relaxing a criterion|relax/.test(out.nextStep), 'nextStep tells the operator the only thing that changes the answer');
  ok(out.reviewFile.endsWith('acceptance-review-r1.md') && out.nextStep.includes(out.reviewFile),
    'nextStep points at the review, the only place a defect the critic found in the determination is recorded');
  ok(out.determinationDefects === 2, 'the critic\'s determination defects are counted on the return');
  ok(out.nextStep.includes('The critic found 2 defect(s) in the determination'), 'and nextStep states the count');
  ok(out.nextStep.includes('this is a real answer, not a failure'), 'nextStep says a verified dead end is an answer');
}

section('a determination count of 0 reads as clean, and a missing one as unknown, never as clean');
// The critic writes determination defects into its review file without changing agree, so the count is
// the operator's only signal. A missing count must keep pointing at the review file.
{
  const TERMINALS = {
    'exhausted':   { ...INV, claim: 'exhausted' },
    'saturated':   { ...INV, claim: 'saturated' },
    'no-solution': { ...INV, claim: 'no_solution' },
  };
  for (const [name, inv] of Object.entries(TERMINALS)) {
    const { out: clean } = await run({ 'investigate': inv, 'critique': { ...CRIT, agree: true, determination_defects: 0 } });
    ok(clean.determinationDefects === 0, `${name}: a count of 0 is returned as 0`);
    ok(clean.nextStep.includes('The critic found no defect in the determination.') && !clean.nextStep.includes(clean.reviewFile),
      `${name}: nextStep says the determination is clean and sends no one to the review file for it`);

    const { out: unknown } = await run({ 'investigate': inv, 'critique': { ...CRIT, agree: true } });
    ok(unknown.determinationDefects === null, `${name}: an omitted count is null, not 0`);
    ok(unknown.nextStep.includes(unknown.reviewFile) && !/The critic found/.test(unknown.nextStep),
      `${name}: nextStep still points at the review file and claims no count`);
    ok(unknown.nextStep.includes('correct any defect it notes in the determination before you relay it'),
      `${name}: nextStep says to correct before relaying`);
  }

  // The round-budget terminal owes a partial determination too, so it states the critic's count.
  const { out: spent } = await run({
    'investigate': { ...INV, option_ids: ['o'] },
    'critique': { ...CRIT, determination_defects: 2 },
  }, { ...baseArgs, maxRounds: 1 });
  eq(spent.status, 'not exhaustive (round budget spent)', 'a last round with no claim runs out of rounds');
  ok(spent.nextStep.includes('The critic found 2 defect(s) in the determination'), 'and its nextStep states the count');

  // A critic with no determination due is told to return 0, and that 0 must not read as a checked file.
  const { out: early } = await run({
    'investigate': (label) => (label === 'investigate r1' ? { ...INV, option_ids: ['opt-a'] } : INV),
    'critique r1': { ...CRIT, upheld: ['opt-a'], determination_defects: 0 },
  }, { ...baseArgs, maxRounds: 3 });
  eq(early.status, 'stalled (a round added nothing new and claimed nothing)', 'the run stalls after a critic that owed no determination');
  ok(early.determinationDefects === null, 'a count from a round that owed no determination is ignored');

  // A later determination with no count must not inherit an earlier determination's count.
  const { out: stale } = await run({
    'investigate': { ...INV, claim: 'exhausted' },
    'critique r1': { ...CRIT, contests_claim: true, determination_defects: 3 },
    'critique r2': { ...CRIT, agree: true },
  }, { ...baseArgs, maxRounds: 3 });
  ok(stale.determinationDefects === null, 'a count describes only the determination the critic last checked');
}

section('the determination is NEVER named where no investigator was told to write it');
// The negative side of the flag is the whole risk surface, and it is what a positive-only test misses:
// `haltKind` is INITIALISED to 'rounds', so any exit before the loop body inherits a terminal state that
// means "the last round wrote a determination" when no round ran at all.
{
  // A non-numeric bound used to coerce to NaN, make `round < NaN` false, and return a zero-agent run
  // carrying a DETERMINATION.md path. It now throws instead — the run never happened, so it may not be
  // reported as one that ran out of rounds.
  const msg = await throwsWith(ENGINE, { args: { ...baseArgs, maxRounds: 'three' } });
  ok(/Invalid numeric arg: args\.maxRounds/.test(msg) && /zero-round run/.test(msg),
    `a non-numeric maxRounds throws rather than silently running nothing: ${msg.slice(0, 60)}`);
  // The message must LEAD with a static clause: gen-flows.mjs labels a throw node with the first clause of
  // its static prefix, and starting with `args.${name}` rendered six maps' node as "throw: args.".
  ok(/^Invalid numeric arg: /.test(msg), 'and it leads with a static clause, so the flow-map node is legible');
  ok(/Invalid numeric arg: args\.minRoundBudget/.test(await throwsWith(ENGINE, { args: { ...baseArgs, minRoundBudget: {} } })),
    'a non-numeric budget floor throws too');
  ok(/Invalid numeric arg: args\.maxRounds/.test(await throwsWith(ENGINE, { args: { ...baseArgs, maxRounds: 0 } })),
    'zero rounds is rejected — it is the same silent no-op by another route');
  // `Number('')` and `Number([])` are 0 and finite, so a COERCING guard waves them through. On a floor
  // whose legal minimum IS 0 that silently disables the floor rather than shortening a loop.
  ok(/Invalid numeric arg: args\.minRoundBudget/.test(await throwsWith(ENGINE, { args: { ...baseArgs, minRoundBudget: '' } })),
    'and so is a value that merely COERCES to a legal 0');

  // The two halts that name nothing: no agent ran (budget), or the investigator escalated (needs-user).
  const { out: budget } = await run({}, baseArgs, { total: 400_000, spent: () => 0, remaining: () => 40_000 });
  eq(budget.determination, '', 'a token-budget stop before round 1 names no determination');

  const { out: escalated } = await run({
    'investigate': { ...INV, option_ids: ['opt-a'], needs_user: true },
    'critique': { ...CRIT, upheld: ['opt-a'] },
  }, { ...baseArgs, maxRounds: 3 });
  eq(escalated.status, 'BLOCKED (needs user input)', 'status');
  eq(escalated.determination, '', 'and an escalation names no determination — the investigator escalated instead of concluding');
}

section('a later critic can REMOVE an option an earlier round upheld');
// The answer set is not append-only. The widened gate routes a full re-verification pass through quiet
// last rounds, so an option upheld in r1 can be broken in r2 — and "only upheld ids reach the caller" is
// worth nothing if the id cannot be taken back out.
{
  const { out, logs: removeLogs } = await run({
    'investigate': (label) => (/r1$/.test(label) ? { ...INV, option_ids: ['opt-a'] } : INV),
    'critique': (label) => (/r1$/.test(label)
      ? { ...CRIT, upheld: ['opt-a'], verified_ids: ['opt-a'] }
      : { ...CRIT, disqualified: ['opt-a'] }),
  }, { ...baseArgs, maxRounds: 2 });
  eq(out.options.length, 0, 'the option upheld in r1 and knocked out in r2 is gone from the answer set');
  ok(!removeLogs.some((l) => /out of verified_ids/.test(l)), 'and a disqualified id is never reported as left unlisted');
  ok(!JSON.stringify(out).includes('opt-a'), 'and appears nowhere in the return');

  // ...and it STAYS out. A later critic cannot resurrect it by listing it in `upheld`: the last round
  // always spawns a critic now, that critic is told to verify anything no earlier review cleared, and it
  // has no memory of the round that knocked the option out. Without this the answer set hands the user an
  // option their own DISQUALIFIED.md says fails a criterion — two artifacts contradicting, silently.
  // r1 finds opt-a and the critic upholds it. r2 finds opt-b, and ITS critic knocks opt-a back out. r3 is
  // the last round — quiet, but a determination is due, so a critic runs with no memory of r2 and upholds
  // opt-a again. (r2 must add an option of its own, or its critic never spawns and there is nothing to
  // disqualify — the gate is what makes this sequence reachable at all.)
  const { out: zombie, logs: zLogs } = await run({
    'investigate': (label) => (/r1$/.test(label) ? { ...INV, option_ids: ['opt-a'] }
      : /r2$/.test(label) ? { ...INV, option_ids: ['opt-b'] } : INV),
    'critique': (label) => (/r1$/.test(label) ? { ...CRIT, upheld: ['opt-a'], verified_ids: ['opt-a'] }
      : /r2$/.test(label) ? { ...CRIT, upheld: ['opt-b'], verified_ids: ['opt-b'], disqualified: ['opt-a'] }
        : { ...CRIT, verified_ids: ['opt-a', 'opt-b'] }),
  }, { ...baseArgs, maxRounds: 3 });
  eq(zombie.options.join(), 'opt-b', 'r3 upholding an id r2 disqualified does NOT put it back');
  ok(zLogs.some((l) => /IGNORED/.test(l) && /opt-a/.test(l)), 'and the attempt is logged, not silently dropped');

  // The legitimate re-open path stays open: a later round that RE-PROPOSES the option as a fresh
  // options/<id>.md gets it re-verified on its merits, and an upholding critic brings it back. That is
  // the channel the critic prompt actually documents (flag it in the review file → next investigator
  // re-proposes), which is why the block above keys on "did THIS round re-propose it".
  const { out: reopened } = await run({
    'investigate': (label) => (/r2$/.test(label) ? { ...INV, option_ids: ['opt-b'] }
      : { ...INV, option_ids: ['opt-a'] }),
    'critique': (label) => (/r2$/.test(label) ? { ...CRIT, upheld: ['opt-b'], verified_ids: ['opt-b'], disqualified: ['opt-a'] }
      : /r3$/.test(label) ? { ...CRIT, upheld: ['opt-a'], verified_ids: ['opt-a', 'opt-b'] }
        : { ...CRIT, upheld: ['opt-a'], verified_ids: ['opt-a'] }),
  }, { ...baseArgs, maxRounds: 3 });
  ok(reopened.options.includes('opt-a'), 're-proposed in r3 and re-verified, it is genuinely back');

  // A critic that lists the same id both ways contradicts itself; "broken" is the only safe reading.
  const { out: both, logs } = await run({
    'investigate': { ...INV, option_ids: ['opt-a'] },
    'critique': { ...CRIT, upheld: ['opt-a'], verified_ids: ['opt-a'], disqualified: ['opt-a'] },
  }, { ...baseArgs, maxRounds: 1 });
  eq(both.options.length, 0, 'an id in BOTH lists is treated as disqualified, not upheld');
  ok(logs.some((l) => /BOTH upheld and disqualified/.test(l)), 'and the contradiction is logged rather than swallowed');
}

section('the deduplicated option ids are the round\'s option count');
// The ids are the only option count, so a quiet middle round that names an option still gets its critic
// and never stalls with an unjudged option file on disk.
{
  const { out, labels } = await run({
    'investigate': (label) => (/r2$/.test(label) ? { ...INV, option_ids: ['opt-x'] } : LEARN),
    'critique': CRIT,
  }, { ...baseArgs, maxRounds: 3 });
  ok(labels.includes('critique r2'), 'a quiet middle round that names an option spawns its critic');
  ok(labels.includes('investigate r3'), 'and does not stall');
  eq(out.status, 'not exhaustive (round budget spent)', 'status');

  const { out: dup, logs } = await run({
    'investigate': { ...INV, option_ids: ['opt-x', 'opt-x'] },
    'critique': CRIT,
  }, { ...baseArgs, maxRounds: 1 });
  ok(logs.some((l) => /r1: \+1 option\(s\)/.test(l)), 'an id listed twice logs +1 option(s)');
  eq(dup.trajectory[0].options, 1, 'and records options: 1 in the trajectory');
}

section('required args throw, and the two throws cannot pass on each other\'s message');
{
  const rootMsg = await throwsWith(ENGINE, { args: { runId: 't', planPath: baseArgs.planPath } });
  ok(/args\.root is required/.test(rootMsg) && !/args\.planPath is required/.test(rootMsg), `missing root: ${rootMsg.slice(0, 50)}`);
  const critMsg = await throwsWith(ENGINE, { args: { runId: 't', root: 'E:/r' } });
  ok(/args\.planPath is required/.test(critMsg) && !/args\.root is required/.test(critMsg), `no planPath: ${critMsg.slice(0, 50)}`);
  // The criteria guard is UNCONDITIONAL, so refine hits the very same one. A refine-only "with neither"
  // branch would be dead code sitting behind this throw, and its test would pass on this error.
  const refineMsg = await throwsWith(ENGINE, { args: { runId: 't', root: 'E:/r', phase: 'refine' } });
  eq(refineMsg, critMsg, 'refine hits the same guard — there is no second, drift-prone copy of it');
  for (const phase of ['run', 'refine']) {
    const inlineMsg = await throwsWith(ENGINE, { args: { runId: 't', root: 'E:/r', criteria: 'c', priorRounds: 0, phase } });
    ok(/^args\.planPath is required/.test(inlineMsg), `an inline criteria arg with no planPath throws the planPath message in phase ${phase}: ${inlineMsg.slice(0, 50)}`);
  }
}

section('priorRounds continues the round numbers of a resumed search');
// The review files and SEARCHED.md's r<N> lines are keyed by round number, so a resume that restarted at
// r1 would overwrite the earlier rounds' reviews and hand its first investigator no critique.
{
  const msg = await throwsWith(ENGINE, { args: { runId: 't', root: 'E:/r', planPath: baseArgs.planPath } });
  ok(/args\.priorRounds is required/.test(msg), `a run without priorRounds throws: ${msg.slice(0, 50)}`);
  ok(/pass 0 for a new search, or, to continue an earlier search, the value its last run's nextStep names, the value its last run took when it threw, or with neither at hand the highest <N> among the acceptance-review-r<N>\.md files in the stateDir and in its launch folders, 0 when there are none\./.test(msg),
    `the throw names the thrown-run value and the fallback when neither is at hand: ${msg.slice(-80)}`);
  ok(/Invalid numeric arg: args\.priorRounds/.test(await throwsWith(ENGINE, { args: { ...baseArgs, priorRounds: '2' } })),
    'a priorRounds that only coerces to a number throws too');
  const { calls: refine } = await run({ 'criteria-critic': { gaps: [], questions: [], unfalsifiable: [] } },
    { runId: 't', root: 'E:/r', planPath: baseArgs.planPath, phase: 'refine' });
  eq(refine.length, 1, 'refine runs no rounds, so it needs no priorRounds');

  const { out, byLabel } = await run({
    'investigate': { ...INV, option_ids: ['opt-a'] },
    'critique': CRIT,
  }, { ...baseArgs, priorRounds: 2, maxRounds: 2 });
  eq(byLabel('investigate').map((c) => c.label).join(), 'investigate r3,investigate r4',
    'the rounds continue at r3, and maxRounds counts only this run\'s rounds');
  const [p3, p4] = byLabel('investigate').map((c) => c.prompt);
  ok(/resumes after round 2/.test(p3) && p3.includes('acceptance-review-r2.md') && /round 3 of at most 4/.test(p3),
    'the first resumed investigator is pointed at the last run\'s review');
  ok(p4.includes(`${LDIR}/acceptance-review-r3.md`) && !/resumes after/.test(p4) && /round 4 is this run's LAST/.test(p4),
    'the next round reads this run\'s review and owes the determination');
  const [f3, f4] = [p3, p4].map((p) => p.replace(/\s+/g, ' '));
  ok(f3.includes('that round ran no critic, and this round\'s critic checks its ledger lines. Change the avenue'),
    'a missing review on resume means the last round ran no critic, and this round\'s critic checks its lines');
  ok(f3.includes('gets a FLAG, never a re-proposal, unless the resumed-search rule above makes the line OPEN.')
    && f4.includes('gets a FLAG, never a re-proposal. APPEND:'),
  'only the resumed round lets an OPEN line be re-proposed instead of flagged');
  eq(byLabel('critique').map((c) => c.label).join(), 'critique r3,critique r4', 'the critics write r3 and r4, never over r1 or r2');
  eq(out.rounds, 4, 'rounds counts the whole search');
  ok(/priorRounds: 4/.test(out.nextStep), 'nextStep names the priorRounds that continues the search');
  const LAUNCH = 'To re-invoke, start the pre-launch command with run_in_background, end the turn, and call the Workflow tool in the turn its notification starts.';
  ok(String(out.nextStep ?? '').includes(LAUNCH), 'and the re-invoke names the notification-turn launch path');

  const { out: stopped } = await run({}, { ...baseArgs, priorRounds: 3 }, { total: 400_000, spent: () => 0, remaining: () => 40_000 });
  ok(/Stopped before round 4/.test(stopped.haltReason) && /priorRounds: 3/.test(stopped.haltReason),
    'a budget stop names the round it did not start and the priorRounds to pass');
  ok(String(stopped.nextStep ?? '').includes(LAUNCH), 'and so does a budget stop\'s re-invoke');
  eq(stopped.determination, '', 'and names no determination, since no round of this run wrote one');
}

section('a run-phase launch writes its reviews and determination in its own launch folder');
// A relaunch that runs a halted round again, and each launch that ends a search, would otherwise replace the
// review or the determination an earlier launch wrote.
{
  const { launchDir: _, ...NO_LAUNCH } = baseArgs;
  for (const args of [NO_LAUNCH, { ...baseArgs, launchDir: null }, { ...baseArgs, launchDir: ' ' }, { ...baseArgs, launchDir: 3 }]) {
    const msg = await throwsWith(ENGINE, { args });
    ok(msg.startsWith('Missing args.launchDir: pass the launchDir that the reserve command of the workflow guide\'s pre-launch step prints'),
      `a run with launchDir ${JSON.stringify(args.launchDir)} throws naming the arg: ${msg.slice(0, 50)}`);
  }
  for (const [launchDir, what] of [
    ['E:/r/runs/other/launch-1', 'a launch folder of another stateDir'],
    ['E:/r/runs/t/launch-1/x', 'a folder below a launch folder'],
    ['E:/r/runs/t/launch-0', 'launch-0, since launches count from 1'],
    ['E:/r/runs/t', 'the stateDir itself'],
  ]) {
    const msg = await throwsWith(ENGINE, { args: { ...baseArgs, launchDir } });
    ok(msg.startsWith('Invalid args.launchDir: it must be a folder named launch-<n> directly inside the stateDir E:/r/runs/t'),
      `${what} throws: ${msg.slice(0, 70)}`);
  }
  const { calls: refine } = await run({ 'criteria-critic': { gaps: [], questions: [], unfalsifiable: [] } }, { ...NO_LAUNCH, phase: 'refine' });
  eq(refine.length, 1, 'a refine-phase launch writes nothing and runs without a launchDir');
  const { out: spelled } = await run({ 'investigate': { ...INV, option_ids: ['o'] }, 'critique': CRIT },
    { ...baseArgs, launchDir: 'e:\\R\\runs\\t\\launch-3\\', maxRounds: 1 });
  eq(String(spelled.reviewFile).toLowerCase(), 'e:/r/runs/t/launch-3/acceptance-review-r1.md', 'a Windows spelling of a launch folder is accepted');

  const L2 = 'E:/r/runs/t/launch-2';
  const { out, calls, prompt } = await run({
    'investigate': (label) => (/r5$/.test(label) ? { ...INV, option_ids: ['opt-a'], claim: 'exhausted' } : { ...INV, option_ids: ['opt-a'] }),
    'critique': (label) => (/r5$/.test(label) ? { ...CRIT, upheld: ['opt-a'], verified_ids: ['opt-a'], contests_claim: true } : { ...CRIT, upheld: ['opt-a'], verified_ids: ['opt-a'] }),
  }, { ...baseArgs, priorRounds: 3, launchDir: L2, maxRounds: 3 });
  ok(prompt('critique r4').includes(`WRITE ${L2}/acceptance-review-r4.md (create ${L2}/ if needed).`),
    'the critic of round 4 writes its review in launch-2');
  const p4 = prompt('investigate r4').replace(/\s+/g, ' ');
  ok(p4.includes('This search resumes after round 3, whose review is acceptance-review-r3.md in an earlier launch\'s folder E:/r/runs/t/launch-<n>/, or directly in E:/r/runs/t/ when an engine from before launch folders wrote it.'),
    `the resumed investigator is told where the review of round 3 lies: ${p4.slice(p4.indexOf('3. '), p4.indexOf('3. ') + 200)}`);
  ok(p4.includes('The review is the copy in the highest-numbered launch folder that holds one, or, when no launch folder holds one, the copy directly in E:/r/runs/t/.'),
    'and which copy wins when more than one launch folder holds it');
  ok(prompt('investigate r5').includes(`READ ${L2}/acceptance-review-r4.md`), 'the next investigator reads this launch\'s review');
  const written = calls.flatMap((c) => c.prompt.match(/E:\/r\/runs\/t\/[^\s`'"()]*?(?:acceptance-review-r\d+|DETERMINATION)\.md/g) ?? []);
  ok(written.length > 0 && written.every((p) => p.startsWith(`${L2}/`)),
    `every review and determination a prompt of the launch names lies in launch-2: ${[...new Set(written)].join(', ')}`);
  eq(out.determination, `${L2}/DETERMINATION.md`, 'the return names the determination in launch-2');
  eq(out.reviewFile, `${L2}/acceptance-review-r6.md`, 'and the latest review in launch-2');
  ok(String(out.nextStep ?? '').includes(`re-invoke with the same runId, a newly reserved launchDir in place of ${L2} and priorRounds: 6`)
    && String(out.nextStep ?? '').includes(`To re-invoke, ${RUN_LAUNCH}.`),
    'a relaunch reserves a new launch folder');
  ok(String(out.searchTrail ?? '').includes(`acceptance-review-rN.md in ${L2}/ shows each round this launch's critic judged, and the launch-<n> folders of E:/r/runs/t/ hold each earlier launch's reviews.`),
    'the search trail names this launch\'s reviews and the earlier launches\' folders');

  for (const [respond, what] of [
    [{ 'investigate': null }, 'Investigator returned nothing in round 1'],
    [{ 'investigate': { ...INV, option_ids: ['o'] }, 'critique': null }, 'Acceptance critic returned nothing in round 1'],
  ]) {
    const msg = await throwsWith(ENGINE, { args: { ...baseArgs, launchDir: L2 }, respond });
    ok(msg.startsWith(what) && msg.includes(`Replay with the same args and runId, launchDir ${L2} included, plus the Workflow tool's resumeFromRunId`)
      && msg.endsWith(`To replay, ${REPLAY}.`), `"${what}" replays with the same launchDir: ${msg.slice(-120)}`);
  }
  const repoMsg = await throwsWith(ENGINE, { args: { ...baseArgs, target: { repo: 'E:/repo' } }, respond: { 'investigate': null } });
  ok(repoMsg.includes("A replay keeps its launchDir, so that pre-launch command is git -C 'E:/repo' status --short, which reserves no launch folder."),
    'a run with a target repo replays through its git status pre-launch command');
  const relayed = await throwsWith(ENGINE, { args: baseArgs, respond: { 'investigate': { ...INV, relayed_request: true } } });
  ok(relayed.endsWith(`${RUN_LAUNCH}. Pass that newly reserved launchDir in place of ${LDIR}.`),
    `a relayed request relaunches in a new launch folder: ${relayed.slice(-120)}`);
}

section('the token budget stops cleanly between rounds');
{
  const { out, calls } = await run({}, baseArgs, { total: 400_000, spent: () => 0, remaining: () => 40_000 });
  eq(calls.length, 0, 'stopped before spawning anything');
  eq(out.status, 'stopped on token budget (rounds remain, and the ledgers carry the search)', 'status');
  ok(out.haltReason.includes(`same args, a newly reserved launchDir in place of ${LDIR} and priorRounds: 0`) && /DISQUALIFIED\.md/.test(out.haltReason),
    'halt reason carries the resume hint and names the ledger the resume reads');
}

section('the per-round log counts BOTH writers into the ledger');
// This line is the only consumer of disqualified_added + disqualified, and the operator's only signal
// that the search is learning rather than circling. Without it both schema fields are unread.
{
  const { logs } = await run({
    'investigate': { ...INV, disqualified_added: 3, option_ids: ['opt-a'] },
    'critique': { ...CRIT, upheld: ['opt-a'], disqualified: ['opt-b'] },
  }, { ...baseArgs, maxRounds: 1 });
  ok(logs.some((l) => /\+1 option\(s\), 4 disqualified/.test(l)),
    'the round line sums the investigator\'s 3 and the critic\'s 1');
}

section('near misses reach the operator through the determination\'s NEAR MISSES section');
// A count would be per invocation and unverified. The section is cumulative and critic-checked. The critic
// adds its own NEAR-MISS: lines to it and drops each candidate it re-opened.
{
  const { out: dead } = await run({
    'investigate': { ...INV, claim: 'no_solution' },
    'critique': { ...CRIT, agree: true },
  }, { ...baseArgs, maxRounds: 1 });
  eq(dead.status, 'no qualifying option exists (verified)', 'status');
  ok(!('nearMisses' in dead), 'the return has no nearMisses key');

  const { out: stopped } = await run({
    'investigate': { ...LEARN, claim: 'saturated' },
    'critique': { ...CRIT, agree: true },
  }, { ...baseArgs, maxRounds: 1 });
  const { out: spent, prompt } = await run({ 'investigate': LEARN, 'critique': CRIT }, { ...baseArgs, maxRounds: 1 });
  eq(stopped.status, 'stopped on saturation (diminishing returns, critic agreed — the search is open, not closed)', 'saturated status');
  eq(spent.status, 'not exhaustive (round budget spent)', 'round-budget status');
  for (const [name, o] of [['no-solution', dead], ['saturated', stopped], ['round-budget', spent]]) {
    ok(/NEAR MISSES section/.test(o.nextStep), `the ${name} nextStep names the NEAR MISSES section`);
    ok(!/\d+ NEAR MISS/i.test(o.nextStep) && !/\d+ near-miss/i.test(o.nextStep), `and quotes no near-miss count`);
  }

  const rule = 'every candidate whose latest FAILS or UNPROVEN ledger line carries `NEAR-MISS:` and that ANSWER does not link';
  const flatPrompt = (label) => prompt(label).replace(/\s+/g, ' ');
  ok(flatPrompt('critique').includes(`NEAR MISSES holds ${rule}, your own lines included, less each candidate you re-opened this round,`),
    'with a determination due, critic step 6 adds its own NEAR-MISS: lines and drops each candidate it re-opened, since no later round re-proposes it on the last one');
  ok(flatPrompt('investigate').includes(`NEAR MISSES — ${rule}:`),
    'and the investigator lists the same set, so a FLAG line or a corrected line decides the same way for both');
  ok(!/Its NEAR MISSES lack a `NEAR-MISS:` line/.test(prompt('critique')), 'instead of counting them as defects for the operator');
}

section('the LAST round is told to write the determination; earlier rounds are not');
// The engine cannot write the file itself (the harness has no tools), so "a determination exists on a
// round-budget exit" is only true if the prompt asks for it. That makes this a contract, not a hope.
{
  const { byLabel } = await run({ 'investigate': LEARN, 'critique': CRIT }, { ...baseArgs, maxRounds: 2 });
  const [p1, p2] = byLabel('investigate').map((c) => c.prompt);
  ok(!/this run's LAST/.test(p1), 'round 1 is not told it is last');
  ok(/this run's LAST/.test(p2) && /PARTIAL result/.test(p2),
    'the final round is, and is told to label the file a partial result when it cannot claim termination');
  ok(p1.includes('DETERMINATION.md') && p2.includes('DETERMINATION.md'), 'both rounds are told where it goes');
}

section('the determination has a specified shape, and the critic is pointed at it');
// The defect this fixes: "the cross-option comparison" was the whole spec, so what a multi-option run
// produced was whatever that investigator felt like writing. Each named section is load-bearing.
{
  const { prompt } = await run({
    'investigate': { ...INV, option_ids: ['opt-a', 'opt-b'], claim: 'exhausted' },
    'critique': { ...CRIT, upheld: ['opt-a', 'opt-b'], agree: true },
  }, { ...baseArgs, maxRounds: 1 });
  const inv = prompt('investigate');
  for (const s of ['ANSWER', 'COMPARISON', 'WHICH TO PICK WHEN', 'NEAR MISSES', 'COVERAGE']) {
    ok(inv.includes(s), `the investigator is told to write the ${s} section`);
  }
  ok(/NOT the criteria/.test(inv), 'and told NOT to table the criteria every qualifier passes — that compares nothing');
  ok(/UNRANKED/.test(inv), 'the options are explicitly unranked — ranking pass/fail qualifiers is decide-cycle\'s job');
  ok(/NEAR-MISS: /.test(inv), 'the ledger marker is spelled out so the determination can be built from it');

  const crit = prompt('critique');
  ok(crit.includes('DETERMINATION.md') && /smuggles in a ranking/.test(crit),
    'the critic reads the product file and is told the specific ways it goes wrong');
  ok(/NEAR-MISS/.test(crit), 'and re-checks the near-miss markers — an over-claimed one poisons the determination');
}

section('SEARCHED.md is the SECOND memory file, and both roles are pointed at it every round');
// The ledger closes CANDIDATES; this closes GROUND. Without it, which avenues were already walked lives
// only in the TERMINATING round's DETERMINATION — so every non-terminating round re-runs the last round's
// searches with the same terms and calls the same candidates new.
{
  const { byLabel, prompt } = await run({
    'investigate': { ...INV, option_ids: ['opt-a'] },
    'critique': CRIT,
  }, { ...baseArgs, maxRounds: 2 });
  const [p1, p2] = byLabel('investigate').map((c) => c.prompt);
  ok(p1.includes('SEARCHED.md') && p2.includes('SEARCHED.md'),
    'every investigator round names it — memory re-read at the top of the round, like the ledger');
  ok(/r1 SWEPT: /.test(p1) && /r2 SWEPT: /.test(p2), 'the SWEPT line is templated with the round number');
  ok(/r1 NEXT: /.test(p1) && /confidence: high\|medium\|low\|none/.test(p1),
    'and exactly one NEXT line, carrying the same scale the schema enumerates');
  // Append-only is what makes a shared memory file safe, and it is stated for the ledger already. A
  // SEARCHED.md without it would be rewritten each round and stop being memory at all.
  eq((p1.match(/never rewrite, reorder or prune/g) || []).length, 2,
    'append-only discipline is spelled out for BOTH memory files, in the same terms');
  ok(prompt('critique').includes('SEARCHED.md'),
    'the critic reads it too — it is the record its coverage attack is checked against');
}

section('a coverage contest costs a citation — an uncited one is not a contest');
// "Name ONE avenue" was free: a bare "you missed something" can be said about any search that ever ended,
// and it buys a whole round. The citation is what makes the contest falsifiable.
{
  const { prompt } = await run({
    'investigate': { ...INV, claim: 'exhausted' },
    'critique': { ...CRIT, contests_claim: true },
  }, { ...baseArgs, maxRounds: 1 });
  const crit = prompt('critique');
  ok(/An UNCITED contest is not a contest\./.test(crit), 'the critic is told so in those words');
  ok(/the source plus the exact locator/.test(crit), 'the citation must carry a source AND a locator');
  ok(/which criterion or search-space bound/.test(crit),
    'and connect to the criterion or search-space bound it puts back in play');
  ok(/contests_claim=true only\s+with that citation/.test(crit), 'and the contest flag is gated on that citation');
}

section('a criterion no source settles is UNPROVEN, not FAILS, and a re-open costs a citation');
// A FAILS line closes the candidate for every later round, so an unsettled criterion logged as one stops
// anyone looking for the missing source. A re-open buys a round, so it carries a citation like a contest.
{
  const flat = (p) => p.replace(/\s+/g, ' ');
  const UNPROVEN = 'A criterion no checked source settles either way is UNPROVEN, not failed: its ledger line reads `UNPROVEN` in place of `FAILS`, and its locator names the sources checked that leave it unsettled and the source that would settle it.';
  const NEAR = 'For the NEAR-MISS marker, an UNPROVEN criterion counts as a failed one.';
  const NOISE = 'A measured difference smaller than the spread across repeated runs settles nothing: the criterion it bears on is UNPROVEN.';
  const script = { 'investigate': { ...INV, option_ids: ['opt-a'] }, 'critique': { ...CRIT, upheld: ['opt-a'] } };
  const plain = await run(script, { ...baseArgs, maxRounds: 1 });
  const bench = await run(script, { ...baseArgs, maxRounds: 1, testbed: 'node bench.mjs' });
  const [inv, crit] = [flat(plain.prompt('investigate')), flat(plain.prompt('critique'))];
  ok(inv.includes(UNPROVEN) && crit.includes(UNPROVEN), 'both roles read the UNPROVEN rule in the shared fragment');
  ok(inv.includes(NEAR) && crit.includes(NEAR), 'and both count an UNPROVEN criterion toward the NEAR-MISS marker');
  const criteria = await run({ 'criteria-critic': { gaps: [], questions: [], unfalsifiable: [] } }, { ...baseArgs, phase: 'refine' });
  ok([inv, crit, flat(criteria.prompt('criteria-critic'))].every((p) => p.includes(`A NEAR MISS is a candidate that fails exactly one criterion. ${NEAR}`)),
    'every role that reads the shared fragment, the criteria critic included, gets the NEAR MISS definition beside the marker rule');
  ok(inv.includes("A FAILS line's locator is the exact passage, section, line or command output that shows the failure. An UNPROVEN line's locator follows the UNPROVEN rule above."),
    'the investigator\'s REJECTS step gives each line kind its own locator rule');
  ok(crit.includes('confirm it supports the FAILS the line states, or, on an UNPROVEN line, that the sources it cites leave the criterion unsettled.'),
    'and the critic confirms an UNPROVEN line by the sources leaving the criterion unsettled');
  ok(!inv.includes(NOISE) && !crit.includes(NOISE), 'with no testbed there is no measurement to call noise (guard)');
  ok(flat(bench.prompt('investigate')).includes(NOISE) && flat(bench.prompt('critique')).includes(NOISE),
    'with a testbed, a difference inside the run-to-run spread settles nothing');
  ok(crit.includes('A citation that does not check out leaves the criterion it was offered for UNPROVEN, or FAILS it when the cited passage contradicts the claim, so an option standing on one is disqualified'),
    'CHECK item 2 calls an unchecked citation unproven, and still disqualifies the option');
  ok(!crit.includes('fails the criterion it was offered for'), 'the old wording is gone');
  ok(crit.includes('should be re-opened. A re-open cites the passage the original reading got wrong, or, on a resumed search, the criterion as it reads now. An uncited re-open is not one.'),
    'CHECK item 3 gives a re-open the same citation bar as a contest');
}

section('saturation is a standing instruction from round 2 — round 1 has nothing to compare against');
{
  const { byLabel } = await run({ 'investigate': LEARN, 'critique': CRIT }, { ...baseArgs, maxRounds: 2 });
  const [p1, p2] = byLabel('investigate').map((c) => c.prompt);
  ok(!/DIMINISHING RETURNS/.test(p1), 'round 1 has no earlier round to measure a collapse against, so it is never offered the claim');
  ok(/saturated = DIMINISHING RETURNS/.test(p2), 'round 2 is');
  ok(/SEARCHED\.md/.test(p2) && /well under half/.test(p2),
    'and is told what to measure against and where — a threshold in numbers, checked against the avenue log');
  const flat2 = p2.replace(/\s+/g, ' ');
  ok(/return claim=saturated/.test(flat2), 'the saturation bullet names the claim value it returns');
  ok(flat2.includes('If you can EVIDENCE exhaustion or no_solution instead, claim that'),
    'and points the investigator at the stronger claim whenever it can evidence one');
  ok(!/never both/.test(p2), 'and one claim field leaves no "never both" to state');
}

section('WHERE NEXT is part of the determination shape, and the critic checks for it');
// The section that makes a STOPPED result resumable. Without it a saturation, a no-solution and a partial
// round all read like finished searches with nothing left to do.
{
  const { prompt } = await run({
    'investigate': { ...INV, option_ids: ['opt-a'], claim: 'no_solution' },
    'critique': { ...CRIT, upheld: ['opt-a'], agree: true },
  }, { ...baseArgs, maxRounds: 1 });
  const inv = prompt('investigate');
  ok(/WHERE NEXT — REQUIRED/.test(inv), 'the investigator is told to write it, and exactly when it is required');
  ok(/confidence: high\|medium\|low\|none/.test(inv), 'one line per unswept avenue, on the scale the schema enumerates');
  ok(/premise or the criteria/.test(inv), 'plus the change that would open search space this run could not reach');
  ok(/WHERE NEXT/.test(prompt('critique')), 'and the critic\'s determination checklist covers it');
}

section('a saturation contest costs a citation too, and attacks different evidence');
{
  const crit = (await run({
    'investigate': { ...LEARN, claim: 'saturated' },
    'critique': { ...CRIT, contests_claim: true },
  }, { ...baseArgs, maxRounds: 1 })).prompt('critique');
  ok(/ATTACK THE SATURATION CLAIM/.test(crit), 'the critic gets the saturation branch');
  ok(!/ATTACK THE COVERAGE CLAIM/.test(crit), 'and only that one — the two claims are checked against different things');
  ok(/It is NOT that the search is CLOSED/.test(crit),
    'it is told what saturation does NOT assert, so it cannot attack a weaker claim as if it were exhaustion');
  ok(/An UNCITED contest is not a contest\./.test(crit), 'an uncited contest is refused in the same words as the coverage one');
  ok(/the source plus the exact locator/.test(crit) && /criterion or a search-space bound/.test(crit),
    'the citation carries a source, a locator, and the bound it puts back in play');
  ok(/contests_claim=true/.test(crit), 'and the flag it must set is named');
}

section('the trajectory carries the search\'s shape round by round');
// A single round cannot tell a search still opening ground from one grinding over what the ledger already
// closed — 0 new options looks identical either way. Both new schema fields are consumed HERE and in the
// round log; a field the harness never reads is attestation theater (tests/CLAUDE.md §3).
{
  const { out, logs } = await run({
    'investigate': (label) => (/r1$/.test(label)
      ? { ...INV, option_ids: ['opt-a'], disqualified_added: 3, rediscovered: 3, next_avenue_confidence: 'medium' }
      : { ...INV, rediscovered: 7, next_avenue_confidence: 'none' }),
    'critique': (label) => (/r1$/.test(label) ? { ...CRIT, upheld: ['opt-a'], disqualified: ['opt-b'] } : CRIT),
  }, { ...baseArgs, maxRounds: 2 });
  eq(out.trajectory.length, 2, 'one entry per investigator round');
  eq(JSON.stringify(out.trajectory[0]),
    JSON.stringify({ round: 1, options: 1, disqualified: 4, rediscovered: 3, confidence: 'medium' }),
    'counts and the enum only — the findings stay in the files');
  eq(out.trajectory[1].confidence, 'none',
    'a round reporting no unswept avenue left is visible in the shape, not only in a prose file');
  ok(logs.some((l) => /\+1 option\(s\), 4 disqualified, 3 rediscovered, next: medium/.test(l)),
    'and the round line shows both new numbers beside the ledger growth');
  ok(out.searchTrail.includes('SEARCHED.md'), 'searchTrail points the operator at the avenue log too');

  // Garbage in the control plane must not reach the operator, and must not reach a stop rule reading the
  // trajectory as measurements.
  const { out: junk, logs: junkLogs } = await run({
    'investigate': { ...INV, rediscovered: -8, disqualified_added: -3, flagged: -2, next_avenue_confidence: 'pretty sure', claim: 'no_solution' },
    'critique': { ...CRIT, agree: true },
  }, { ...baseArgs, maxRounds: 1 });
  eq(junk.trajectory[0].rediscovered, 0, 'a negative rediscovered count floors at 0');
  eq(junk.trajectory[0].disqualified, 0, 'so does a negative disqualified_added count');
  ok(!junkLogs.some((l) => /flagged/.test(l)), 'and a negative flagged count logs as no flag');
  eq(junk.trajectory[0].confidence, '', 'a value outside the enum is taken as NO signal rather than passed through');
  ok(!junkLogs.some((l) => /pretty sure/.test(l)), 'and it is never printed into the round log');
  ok(!junkLogs.some((l) => /next:/.test(l)),
    'which drops the field entirely rather than logging "next: " with nothing behind it');
  ok(!junkLogs.some((l) => /rediscovered/.test(l)), 'a zero rediscovered count stays out of the line too');
}

section('the investigator prompt names the ledger every round, and a review file only when one exists');
{
  const quiet = await run({ 'investigate': LEARN, 'critique': CRIT }, { ...baseArgs, maxRounds: 3 });
  const [p1, p2, p3quiet] = quiet.byLabel('investigate').map((c) => c.prompt);
  ok(p1.includes('DISQUALIFIED.md') && p1.includes('/options'), 'r1 names the ledger + the options dir');
  ok(p2.includes('DISQUALIFIED.md') && p2.includes('/options'), 'r2 names them again — the memory is re-read every round');
  ok(!/acceptance-review-r\d/.test(p3quiet), 'after a skipped-critic round it names NO review file');

  const busy = await run({
    'investigate': { ...INV, option_ids: ['opt-a'] },
    'critique': CRIT,
  }, { ...baseArgs, maxRounds: 2 });
  ok(busy.byLabel('investigate')[1].prompt.includes('acceptance-review-r1.md'),
    'and it DOES name the review file after a round that wrote one');
  ok(busy.prompt('critique').includes('opt-a'), 'the critic is told exactly which option ids to verify');

  // A learning round skips the critic and has already answered r1's review, so r3 must not be sent back
  // to re-answer it as if it were fresh.
  const stale = await run({
    'investigate': (label) => (/r1$/.test(label) ? { ...INV, option_ids: ['opt-a'] } : LEARN),
    'critique': { ...CRIT, upheld: ['opt-a'] },
  }, { ...baseArgs, maxRounds: 4 });
  const p3 = stale.byLabel('investigate')[2].prompt;
  ok(p3.includes('NO critique was written'), 'after a critic-less learning round r3 is told no critique was written');
  ok(!p3.includes('acceptance-review-r1.md'), 'and r3 does NOT name the r1 review the learning round already answered');
  ok(stale.logs.some((l) => /r2: search continues/.test(l) && /DISQUALIFIED\.md/.test(l) && !/acceptance-review-r1/.test(l)),
    'the r2 continue log names the ledger, not the stale r1 review');
}

section('every role prompt carries the read-only contract');
// Read-only is the whole license this workflow runs under; asserting it makes it testable rather than
// aspirational. prompt(prefix) returns the FIRST matching call, so refine needs its own run.
{
  const runPhase = await run({
    'investigate': { ...INV, option_ids: ['opt-a'] },
    'critique': CRIT,
  }, { ...baseArgs, maxRounds: 1 });
  const refinePhase = await run({ 'criteria-critic': {} }, { ...baseArgs, phase: 'refine' });
  const LINE = 'Do NOT modify any repo, stage, or commit.';
  ok(runPhase.prompt('investigate').includes(LINE), 'investigator');
  ok(runPhase.prompt('critique').includes(LINE), 'critic');
  ok(refinePhase.prompt('criteria-critic').includes(LINE), 'criteria critic');
}

section('an unknown phase throws instead of silently running the full search');
// 'Refine' is the meta.phases title, so it is the plausible typo, and it skipped the mandatory criteria refine.
{
  for (const bad of ['Refine', 'search', 7]) {
    const msg = await throwsWith(ENGINE, { args: { ...baseArgs, phase: bad }, respond: {} });
    ok(/^Invalid phase: args\.phase must be refine \| run/.test(msg), `phase ${JSON.stringify(bad)} throws: ${msg.slice(0, 70)}`);
  }
  const { calls } = await run({ 'criteria-critic': { gaps: [], questions: [], unfalsifiable: [] } }, { ...baseArgs, phase: 'refine' });
  eq(calls.length, 1, 'refine still runs');
}

section('an investigator that did not attest its files halts before any critic spawns');
// The critic and the return would name those files, and a same-runId re-run can leave stale ones there.
{
  const { out, labels } = await run({ 'investigate': { ...INV, wrote_files: false, option_ids: ['o'], claim: 'exhausted' }, 'critique': { ...CRIT, agree: true } });
  ok(!labels.some((l) => l.startsWith('critique')), 'no critic spawned');
  eq(out.status, 'BLOCKED (an agent did not confirm writing its files)', 'status');
  ok(out.halted === true, 'reported halted');
  ok(/investigator did not confirm writing its files in round 1: .*options\/, .*DISQUALIFIED\.md, .*SEARCHED\.md and .*DETERMINATION\.md/.test(out.haltReason),
    `the reason names every owed file: ${out.haltReason}`);
  eq(out.determination, '', 'no determination is named');
  ok(out.nextStep.includes(`FRESH run with the same runId, a newly reserved launchDir in place of ${LDIR}, priorRounds: 0 and no resumeFromRunId`),
    'nextStep relaunches in a new launch folder so the halted round re-runs');

  const { out: escalated } = await run({ 'investigate': { ...INV, wrote_files: false, needs_user: true }, 'critique': CRIT });
  eq(escalated.status, 'BLOCKED (needs user input)', 'an escalation keeps its own terminal');
}

section('a critic that did not attest its review file halts before its verdict is applied');
{
  const { out, labels } = await run({
    'investigate': { ...INV, option_ids: ['o'], claim: 'exhausted' },
    'critique': { ...CRIT, wrote_file: false, upheld: ['o'], agree: true },
  }, { ...baseArgs, maxRounds: 3 });
  eq(out.status, 'BLOCKED (an agent did not confirm writing its files)', 'status');
  ok(!labels.includes('investigate r2'), 'no next investigator is sent to the unwritten review');
  eq(out.reviewFile, '', 'no review file is named');
  eq(out.determination, '', 'no determination is named');
  eq(out.options.length, 0, 'its upheld list was never applied');
  ok(out.haltReason.includes(`critic did not confirm writing ${LDIR}/acceptance-review-r1.md in round 1`), 'the reason names the file in the launch folder');

  // The halted round's options and claim were never verified, so the relaunch must re-run it, not skip it.
  const { out: resumed } = await run({
    'investigate': { ...INV, option_ids: ['o'], claim: 'exhausted' },
    'critique': { ...CRIT, wrote_file: false, upheld: ['o'], agree: true },
  }, { ...baseArgs, priorRounds: 2, maxRounds: 3 });
  eq(resumed.rounds, 3, 'the resumed run halted in r3');
  ok(resumed.nextStep.includes(`FRESH run with the same runId, a newly reserved launchDir in place of ${LDIR}, priorRounds: 2 and no resumeFromRunId`),
    `nextStep names the priorRounds that re-runs r3: ${resumed.nextStep.slice(0, 160)}`);
}

section('a critic that agrees but re-opens a candidate buys another round');
// A written but uncounted re-open finding let an agreed claim end the run as a closed search.
{
  const { out, labels, logs } = await run({
    'investigate': { ...INV, claim: 'exhausted' },
    'critique': (label) => (/r1$/.test(label) ? { ...CRIT, agree: true, reopened: 1 } : { ...CRIT, agree: true }),
  }, { ...baseArgs, maxRounds: 3 });
  ok(labels.includes('investigate r2'), 'another investigator round ran');
  ok(logs.some((l) => /termination claim not accepted \(the critic re-opened 1 disqualified candidate\(s\)\)/.test(l)), 'the log names the re-open count');
  eq(out.status, 'exhaustive (search closed, critic agreed)', 'round 2 closes once nothing is re-opened');

  const { labels: missing, logs: missingLogs } = await run({
    'investigate': { ...INV, claim: 'exhausted' },
    'critique': (label) => {
      if (!/r1$/.test(label)) return { ...CRIT, agree: true };
      const { reopened, ...noCount } = { ...CRIT, agree: true };
      return noCount;
    },
  }, { ...baseArgs, maxRounds: 3 });
  ok(missing.includes('investigate r2'), 'a missing count is unknown, never zero, so it buys a round too');
  ok(missingLogs.some((l) => /the critic returned no re-open count/.test(l)), 'and the log says why');
}

section('a no-solution claim ends the run only when no option is upheld');
// "Nothing qualifies" beside an upheld option told the operator that a verified option does not exist.
{
  const claimNone = { ...INV, claim: 'no_solution' };
  const { verified_ids: _unset, ...NO_LIST } = CRIT;
  const REFUTING = [
    ['a listed option', { ...CRIT, agree: true, verified_ids: ['opt-a'] }, 'left upheld opt-a, which refutes the claim', 'opt-a'],
    ['an upheld option left off the list', { ...CRIT, agree: true, upheld: ['opt-a'] }, 'left upheld opt-a, which refutes the claim', ''],
    ['a missing list', { ...NO_LIST, agree: true }, 'returned no verified set, so an upheld option may exist', undefined],
    ['a re-open beside a listed option', { ...CRIT, agree: true, reopened: 1, verified_ids: ['opt-a'] }, 're-opened 1 disqualified candidate(s) and left upheld opt-a, which refutes the claim', 'opt-a'],
  ];
  for (const [name, crit, why, options] of REFUTING) {
    const { out, labels, logs } = await run({
      'investigate': claimNone,
      'critique': (label) => (/r1$/.test(label) ? crit : { ...CRIT, agree: true, disqualified: ['opt-a'] }),
    }, { ...baseArgs, maxRounds: 3 });
    ok(labels.includes('investigate r2'), `${name}: another investigator round runs`);
    ok(logs.some((l) => l.includes(`r1: termination claim not accepted (the critic ${why})`)), `${name}: the log says why`);
    eq(out.status, 'no qualifying option exists (verified)', `${name}: and round 2 ends no-solution once the set is empty`);

    const { out: last } = await run({ 'investigate': claimNone, 'critique': crit }, { ...baseArgs, maxRounds: 1 });
    eq(last.status, 'not exhaustive (round budget spent)', `${name}: on the last round the search ends unproven`);
    eq(last.noSolution, false, `${name}: and is not reported as a verified dead end`);
    eq(last.options?.join(), options, `${name}: and options holds the verified set`);
    // The critic agreed, so its review may name no open avenue, and only this text carries the cause.
    ok(last.nextStep.includes(`asserts the no-solution claim the run did NOT accept, since the critic agreed but ${why} (see ${LDIR}/acceptance-review-r1.md): it is NOT labelled partial and may lack WHERE NEXT, so label it a PARTIAL result and add that reason before relaying it`),
      `${name}: and nextStep names the claim as not accepted, with the reason: ${last.nextStep.slice(0, 600)}`);
    ok(!last.nextStep.includes('open avenue'), `${name}: and sends the operator to no open avenue`);

    const { out: stalled } = await run({
      'investigate': (label) => (/r1$/.test(label) ? claimNone : INV), 'critique': crit,
    }, { ...baseArgs, maxRounds: 5 });
    ok(stalled.nextStep.includes(`determination for the no-solution claim the run did NOT accept, since the critic agreed but ${why} (see ${LDIR}/acceptance-review-r1.md): it is an unaccepted determination`),
      `${name}: and a later stall gives the same reason: ${stalled.nextStep.slice(0, 600)}`);
  }

  // An option an earlier critic upheld still reads upheld when this critic neither lists nor disqualifies it.
  const { out: earlier, logs: earlierLogs } = await run({
    'investigate': (label) => (/r1$/.test(label) ? { ...INV, option_ids: ['opt-a'] } : claimNone),
    'critique': (label) => (/r1$/.test(label) ? { ...CRIT, upheld: ['opt-a'], verified_ids: ['opt-a'] } : { ...CRIT, agree: true }),
  }, { ...baseArgs, maxRounds: 2 });
  eq(earlier.status, 'not exhaustive (round budget spent)', 'an earlier round\'s upheld option left unlisted refutes the claim too');
  ok(earlierLogs.some((l) => /the critic left upheld opt-a, which refutes the claim\)/.test(l)), 'and the log names it');

  // The upheld option was forgotten after one omission, so the next repeat of the claim was accepted.
  const OMITTING = { ...CRIT, agree: true };
  const OMISSIONS = [
    ['upheld in a round of its own', { ...INV, option_ids: ['opt-a'] }, { ...CRIT, upheld: ['opt-a'], verified_ids: ['opt-a'] }],
    ['upheld in the first claiming round', claimNone, { ...OMITTING, upheld: ['opt-a'] }],
    ['listed in the first claiming round', claimNone, { ...OMITTING, verified_ids: ['opt-a'] }],
    ['upheld by a critic that returned no list', claimNone, { ...NO_LIST, agree: true, upheld: ['opt-a'] }],
  ];
  for (const [name, inv1, crit1] of OMISSIONS) {
    const investigate = (label) => (/r1$/.test(label) ? inv1 : claimNone);
    const { out, logs } = await run({
      'investigate': investigate, 'critique': (label) => (/r1$/.test(label) ? crit1 : OMITTING),
    }, { ...baseArgs, maxRounds: 4 });
    eq(out.status, 'not exhaustive (round budget spent)', `${name}: an option three critics in a row leave out still refutes the claim`);
    ok(logs.some((l) => l.includes('r4: termination claim not accepted (the critic left upheld opt-a, which refutes the claim)')), `${name}: and the last round's log names it`);

    const { out: settled } = await run({
      'investigate': investigate,
      'critique': (label) => (/r1$/.test(label) ? crit1 : /r3$/.test(label) ? { ...OMITTING, disqualified: ['opt-a'] } : OMITTING),
    }, { ...baseArgs, maxRounds: 4 });
    eq(`${settled.status} r${settled.rounds}`, 'no qualifying option exists (verified) r3', `${name}: until a critic disqualifies it`);
  }

  // A critic that follows its prompt withholds agreement over an upheld option, and its review names that option and no avenue.
  const { out: withheld } = await run({ 'investigate': claimNone, 'critique': { ...CRIT, verified_ids: ['opt-a'] } }, { ...baseArgs, maxRounds: 1 });
  ok(withheld.nextStep.includes('claim the run did NOT accept, since the critic did not agree and left upheld opt-a, which refutes the claim (see') && !withheld.nextStep.includes('open avenue'),
    `a claim refused over an upheld option gives that reason too: ${withheld.nextStep.slice(0, 600)}`);

  // A later contested claim's review does name an avenue, so an earlier round's reason must not reach its text.
  const { out: contestedLater } = await run({
    'investigate': claimNone,
    'critique': (label) => (/r1$/.test(label) ? { ...CRIT, agree: true, verified_ids: ['opt-a'] } : { ...CRIT, contests_claim: true, verified_ids: ['opt-a'] }),
  }, { ...baseArgs, maxRounds: 2 });
  ok(contestedLater.nextStep.includes(`the no-solution claim the run did NOT accept (see ${LDIR}/acceptance-review-r2.md)`) && contestedLater.nextStep.includes("add that review's open avenue before relaying it"),
    `a contested claim after a refused one points at its review's open avenue: ${contestedLater.nextStep.slice(0, 600)}`);

  // A disqualified option stays out on a later critic's say-so, so it refutes nothing.
  const { out: dead } = await run({
    'investigate': (label) => (/r1$/.test(label) ? { ...INV, option_ids: ['opt-a'] } : claimNone),
    'critique': (label) => (/r1$/.test(label) ? { ...CRIT, disqualified: ['opt-a'] } : { ...CRIT, agree: true, upheld: ['opt-a'] }),
  }, { ...baseArgs, maxRounds: 2 });
  eq(dead.status, 'no qualifying option exists (verified)', 'an id an earlier critic disqualified does not refute the claim');

  const { out: closed } = await run({
    'investigate': { ...INV, claim: 'exhausted' }, 'critique': { ...CRIT, agree: true, verified_ids: ['opt-a'] },
  }, { ...baseArgs, maxRounds: 1 });
  eq(closed.status, 'exhaustive (search closed, critic agreed)', 'an upheld option refutes no exhaustion claim');

  const { prompt } = await run({ 'investigate': claimNone, 'critique': { ...CRIT, agree: true } }, { ...baseArgs, maxRounds: 1 });
  ok(prompt('critique').replace(/\s+/g, ' ').includes('The claim is no_solution, that nothing can qualify. An option whose file reads `verdict: upheld` refutes it: leave agree false and name that option in your review file.'),
    'the critic is told that an upheld option refutes the claim');
  const { prompt: exhaustedPrompt } = await run({ 'investigate': { ...INV, claim: 'exhausted' }, 'critique': { ...CRIT, agree: true } }, { ...baseArgs, maxRounds: 1 });
  ok(!/refutes it|The claim is no_solution/.test(exhaustedPrompt('critique')), 'and a critic of an exhaustion claim, where upheld options are the normal result, is not');
}

section('an option id returned as a file name or a path reads as its bare id');
// The engine builds each option path from the id, so opt-a.md named options/opt-a.md.md, and the two spellings never matched.
{
  const FORMS = ['opt-a.md', ' opt-a ', 'options/opt-a.md', 'E:\\r\\runs\\t\\options\\opt-a.MD'];
  for (const form of FORMS) {
    const name = JSON.stringify(form);
    // The critic answers a disqualified option's re-proposal with the bare id, which must match the investigator's spelling.
    const { out, logs, byLabel } = await run({
      'investigate': (label) => (/r2$/.test(label) ? { ...INV, option_ids: [form], claim: 'exhausted' } : { ...INV, option_ids: ['opt-a'] }),
      'critique': (label) => (/r1$/.test(label) ? { ...CRIT, disqualified: ['opt-a'] } : { ...CRIT, upheld: ['opt-a'], verified_ids: ['opt-a'], agree: true }),
    }, { ...baseArgs, maxRounds: 3 });
    eq(out.options.join(), 'opt-a', `${name}: an option both agents accepted is in options`);
    ok(!logs.some((l) => /IGNORED/.test(l)), `${name}: and its listing is not ignored`);
    const r2 = byLabel('critique').find((c) => c.label === 'critique r2').prompt;
    ok(r2.includes('\n  - E:/r/runs/t/options/opt-a.md\n') && !/opt-a\.md\.md/i.test(r2), `${name}: the critic is sent to the option's file`);

    const { out: listed } = await run({
      'investigate': { ...INV, option_ids: ['opt-a'] }, 'critique': { ...CRIT, upheld: [form], verified_ids: [form, 'opt-a'] },
    }, { ...baseArgs, maxRounds: 1 });
    eq(JSON.stringify(listed.optionFiles), JSON.stringify(['E:/r/runs/t/options/opt-a.md']), `${name}: a critic's spelling names the one file`);
  }
  const { out: odd } = await run({
    'investigate': { ...INV, option_ids: ['.md', '  ', 'options/', 7, 'node.js', 'node.js.md'] }, 'critique': CRIT,
  }, { ...baseArgs, maxRounds: 1 });
  eq(odd.trajectory[0].options, 1, 'an id with no name left is dropped, a dot inside an id stays, and two spellings count once');

  const { out: counted, logs: countedLogs } = await run({
    'investigate': LEARN, 'critique': { ...CRIT, upheld: ['opt-b', 'opt-b.md'], verified_ids: ['opt-b'], disqualified: ['opt-a', 'options/opt-a.md'] },
  }, { ...baseArgs, maxRounds: 1 });
  eq(counted.trajectory[0].disqualified, 2, 'two spellings of one disqualified option count once beside the one the investigator closed');
  ok(countedLogs.some((l) => /\+0 option\(s\), 2 disqualified, next: low \(critic upheld 1\)/.test(l)), 'and the round log counts each upheld option once');

  const { calls } = await run({ 'investigate': { ...INV, option_ids: ['opt-a'] }, 'critique': CRIT }, { ...baseArgs, maxRounds: 1 });
  const describe = (label, field) => calls.find((c) => c.label === label).opts.schema.properties[field].description;
  for (const [label, field] of [['investigate r1', 'option_ids'], ['critique r1', 'verified_ids']]) {
    ok(/<id> of (each|every) options\/<id>\.md/.test(describe(label, field)) && describe(label, field).includes('without the folder and the .md'), `${field} asks for the bare id`);
  }
}

section('each option file carries the critic\'s verdict, and the run\'s result comes from the files');
// The answer set used to be this run's `upheld` lists, so a resumed run dropped every option an earlier
// run verified, and option files an interrupted round left behind reached no critic.
{
  const { prompt } = await run({
    'investigate': { ...INV, option_ids: ['opt-a'], claim: 'exhausted' },
    'critique': { ...CRIT, upheld: ['opt-a'], verified_ids: ['opt-a'], agree: true },
  }, { ...baseArgs, maxRounds: 1 });
  const crit = prompt('critique');
  ok(crit.includes('`verdict: upheld r1`') && crit.includes('`verdict: disqualified r1`') && /FIRST line/.test(crit),
    'the critic is told the exact verdict line, its round included, and where it goes');
  ok(crit.includes('options/opt-a.md') && /every other file in \S+\/options\/ that is UNVERIFIED/.test(crit),
    'and judges this round\'s ids plus every unverified file in options/');
  ok(/ANSWER links every option whose file reads `verdict: upheld` and no other\./.test(crit),
    'its determination correction removes a link to an option not upheld and adds an upheld option left unlinked');
  const inv = prompt('investigate');
  ok(/Never write\s+a verdict line yourself/.test(inv) && /rewrite its whole file with no verdict line/.test(inv),
    'the investigator reads the verdict lines, never writes one, and re-proposes by rewriting the file');

  // The forced first-round critic: an interrupted round's files are judged by the next run's first critic.
  const resumed = await run({ 'investigate': INV, 'critique': CRIT }, { ...baseArgs, priorRounds: 2, maxRounds: 3 });
  ok(resumed.labels.includes('critique r3'), 'a resumed run\'s quiet first round still spawns critique r3');
  eq(resumed.out.status, 'stalled (a round added nothing new and claimed nothing)', 'and then stalls');
  ok(/critic judged the files in \S+\/options\//.test(resumed.out.nextStep) && /`options` holds the verified set/.test(resumed.out.nextStep),
    'the stalled nextStep says the critic judged the option files and `options` holds the verified set');
  ok(!/no critic ran/i.test(resumed.out.nextStep) && !/nothing here is verified/i.test(resumed.out.nextStep),
    'and never says that no critic ran');
  ok(resumed.logs.some((l) => /added NOTHING/.test(l) && /critic judged the files/.test(l)), 'the stalled log line says so too');
  // The forced critic may rule a leftover file out, so the stall texts must not deny that ledger line.
  const pruned = await run({ 'investigate': INV, 'critique': { ...CRIT, disqualified: ['opt-leftover'] } }, { ...baseArgs, priorRounds: 2, maxRounds: 3 });
  eq(pruned.out.status, 'stalled (a round added nothing new and claimed nothing)', 'a quiet first round whose critic disqualifies a leftover file still stalls');
  ok(/investigator added NOTHING/.test(pruned.out.nextStep) && /disqualified 1 of them/.test(pruned.out.nextStep) && !/produced nothing/.test(pruned.out.nextStep),
    'its nextStep scopes the nothing to the investigator, names the critic\'s disqualification and never says the search produced nothing');
  ok(pruned.logs.some((l) => /investigator added NOTHING/.test(l) && /disqualified 1 of them/.test(l)), 'its stalled log line names the disqualification too');
  const { verified_ids: _unread, ...noList } = CRIT;
  const unread = await run({ 'investigate': INV, 'critique': noList }, { ...baseArgs, priorRounds: 2, maxRounds: 3 });
  ok(/`options` is null/.test(unread.out.nextStep) && !/`options` holds/.test(unread.out.nextStep),
    'a stall after a critic that returned no verified_ids says `options` is null, never that it holds the verified set');
  const fresh = await run({ 'investigate': INV, 'critique': CRIT }, { ...baseArgs, maxRounds: 3 });
  ok(fresh.labels.includes('critique r1'), 'a fresh run\'s quiet first round spawns critique r1');
  const later = await run({ 'investigate': LEARN, 'critique': CRIT }, { ...baseArgs, maxRounds: 3 });
  ok(!later.labels.includes('critique r2'), 'a quiet round after the run\'s first round still skips the critic');

  // The return reads the latest critic's verified_ids, an earlier run's upheld option included.
  const { out: carried } = await run({
    'investigate': { ...INV, option_ids: ['opt-new'], claim: 'exhausted' },
    'critique': { ...CRIT, upheld: ['opt-new'], verified_ids: ['opt-old', 'opt-new'], agree: true },
  }, { ...baseArgs, priorRounds: 2, maxRounds: 2 });
  eq(carried.options.join(), 'opt-old,opt-new', 'out.options is the last critic\'s verified_ids');
  eq(carried.optionFiles.map((f) => f.replace(/^.*\//, '')).join(), 'opt-old.md,opt-new.md', 'and optionFiles is derived from it');

  const { out: both, logs: bothLogs } = await run({
    'investigate': { ...INV, option_ids: ['opt-a'] },
    'critique': { ...CRIT, verified_ids: ['opt-a', 'opt-b'], disqualified: ['opt-a'] },
  }, { ...baseArgs, maxRounds: 1 });
  eq(both.options.join(), 'opt-b', 'an id in both verified_ids and disqualified of one critic is dropped');
  ok(bothLogs.some((l) => /opt-a/.test(l) && /BOTH upheld and disqualified/.test(l)), 'and logged');

  // Neither verified id may vanish unnamed: one this critic upheld, or one an earlier critic of this run verified.
  const { out: self, logs: selfLogs } = await run({
    'investigate': { ...INV, option_ids: ['opt-a'] },
    'critique': { ...CRIT, upheld: ['opt-a'], verified_ids: [] },
  }, { ...baseArgs, maxRounds: 1 });
  eq(self.options.join(), '', 'an id the critic upheld but left out of verified_ids stays out');
  ok(selfLogs.some((l) => /opt-a/.test(l) && /out of verified_ids/.test(l)), 'and the log names it');
  const { out: dropped, logs: droppedLogs } = await run({
    'investigate': (label) => (/r1$/.test(label) ? { ...INV, option_ids: ['opt-a'] }
      : { ...INV, option_ids: ['opt-b'], claim: 'exhausted' }),
    'critique': (label) => (/r1$/.test(label) ? { ...CRIT, upheld: ['opt-a'], verified_ids: ['opt-a'] }
      : { ...CRIT, upheld: ['opt-b'], verified_ids: ['opt-b'], agree: true }),
  }, { ...baseArgs, maxRounds: 3 });
  eq(dropped.options.join(), 'opt-b', 'an id an earlier critic verified stays out when the latest critic leaves it unlisted');
  ok(droppedLogs.some((l) => /r2: critic left opt-a out of verified_ids without disqualifying it/.test(l)), 'and the log names it');
  ok(!droppedLogs.some((l) => /opt-b/.test(l) && /out of verified_ids/.test(l)), 'and names no listed id');

  const { verified_ids: _omitted, ...NO_SET } = CRIT;
  const { out: unknown, logs: unknownLogs } = await run({
    'investigate': { ...INV, option_ids: ['opt-a'] },
    'critique': { ...NO_SET, upheld: ['opt-a'] },
  }, { ...baseArgs, maxRounds: 1 });
  ok(unknown.options === null && unknown.optionFiles === null, 'a critic return without verified_ids gives out.options === null');
  ok(/an unknown number of option\(s\) qualified so far/.test(unknown.nextStep), 'the round-budget nextStep says the count is unknown');
  ok(unknownLogs.some((l) => /round budget spent/.test(l) && /an unknown number of option\(s\) qualified/.test(l)),
    'and so does the last-round log');
  ok(unknownLogs.some((l) => /^investigate: .*an unknown number of qualifying option\(s\)/.test(l)), 'and the final log');

  // One new option a round, so no round stalls and each round's critic runs.
  const adds = (label) => ({ ...INV, option_ids: [`opt-${label.slice(-1)}`] });
  const { out: restored } = await run({
    'investigate': adds,
    'critique': (label) => (/r1$/.test(label) ? { ...CRIT, upheld: ['opt-1'], verified_ids: ['opt-1'] }
      : /r2$/.test(label) ? { ...CRIT, upheld: ['opt-2'], verified_ids: ['opt-2'] }
        : { ...CRIT, upheld: ['opt-3'], verified_ids: ['opt-1', 'opt-2', 'opt-3'] }),
  }, { ...baseArgs, maxRounds: 3 });
  eq(restored.options.join(), 'opt-1,opt-2,opt-3', 'a later critic that lists a dropped id restores it');

  const { out: revived, logs: revivedLogs } = await run({
    'investigate': (label) => (/r3$/.test(label) ? { ...INV, option_ids: ['opt-c'] } : { ...INV, option_ids: ['opt-a'] }),
    'critique': (label) => (/r1$/.test(label) ? { ...CRIT, disqualified: ['opt-a'] }
      : /r2$/.test(label) ? { ...CRIT, upheld: ['opt-a'], verified_ids: [] }
        : { ...CRIT, upheld: ['opt-c'], verified_ids: ['opt-a', 'opt-c'] }),
  }, { ...baseArgs, maxRounds: 3 });
  eq(revived.options.join(), 'opt-a,opt-c', 'a re-proposal the critic upheld but left unlisted is no longer dead, so a later listing restores it');
  ok(!revivedLogs.some((l) => /IGNORED/.test(l)), 'and that later listing is not ignored');

  const { logs: gapLogs } = await run({
    'investigate': adds,
    'critique': (label) => (/r1$/.test(label) ? { ...CRIT, upheld: ['opt-1'], verified_ids: ['opt-1'] }
      : /r2$/.test(label) ? { ...NO_SET, upheld: ['opt-2'] }
        : { ...CRIT, upheld: ['opt-3'], verified_ids: ['opt-2', 'opt-3'] }),
  }, { ...baseArgs, maxRounds: 3 });
  ok(gapLogs.some((l) => /r3: critic left opt-1 out of verified_ids/.test(l)), 'a drop is still named after a critic that returned no list');
  ok(!gapLogs.some((l) => /opt-2/.test(l) && /out of verified_ids/.test(l)), 'and the id that no-list critic upheld draws no warning once a later critic lists it');

  const { logs: noListUpheldLogs } = await run({
    'investigate': adds,
    'critique': (label) => (/r1$/.test(label) ? { ...NO_SET, upheld: ['opt-1'] } : { ...CRIT, upheld: ['opt-2'], verified_ids: ['opt-2'] }),
  }, { ...baseArgs, maxRounds: 2 });
  ok(noListUpheldLogs.some((l) => /r2: critic left opt-1 out of verified_ids/.test(l)), 'an id a no-list critic upheld is named when a later critic omits it');

  const { out: listedOnly, logs: listedOnlyLogs } = await run({
    'investigate': (label) => (/r3$/.test(label) ? { ...INV, option_ids: ['opt-c'] } : { ...INV, option_ids: ['opt-a'] }),
    'critique': (label) => (/r1$/.test(label) ? { ...CRIT, disqualified: ['opt-a'] }
      : /r2$/.test(label) ? { ...CRIT, verified_ids: ['opt-a'] }
        : { ...CRIT, upheld: ['opt-c'], verified_ids: ['opt-a', 'opt-c'] }),
  }, { ...baseArgs, maxRounds: 3 });
  eq(listedOnly.options.join(), 'opt-a,opt-c', 'a re-proposal the critic lists without upholding is back');
  ok(!listedOnlyLogs.some((l) => /IGNORED/.test(l)), 'and no listing of it is ignored');

  const { logs: deadUpheldLogs } = await run({
    'investigate': (label) => (/r1$/.test(label) ? { ...INV, option_ids: ['opt-a'] } : { ...INV, option_ids: ['opt-b'] }),
    'critique': (label) => (/r1$/.test(label) ? { ...CRIT, disqualified: ['opt-a'] } : { ...CRIT, upheld: ['opt-a', 'opt-b'], verified_ids: ['opt-b'] }),
  }, { ...baseArgs, maxRounds: 2 });
  ok(deadUpheldLogs.some((l) => /r2: critic left opt-a out of verified_ids/.test(l)), 'a dead id the critic upheld without listing is still named');

  const { logs: lateKnockLogs } = await run({
    'investigate': adds,
    'critique': (label) => (/r1$/.test(label) ? { ...CRIT, upheld: ['opt-1'], verified_ids: ['opt-1'] }
      : /r2$/.test(label) ? { ...NO_SET, upheld: ['opt-2'] }
        : { ...CRIT, upheld: ['opt-3'], verified_ids: ['opt-2', 'opt-3'], disqualified: ['opt-1'] }),
  }, { ...baseArgs, maxRounds: 3 });
  ok(lateKnockLogs.some((l) => /r3: "opt-1" was upheld in an earlier round and is now DISQUALIFIED/.test(l)), 'a knock after a no-list critic is still named as a drop');

  const { logs: prunedLogs } = await run({
    'investigate': adds,
    'critique': (label) => (/r1$/.test(label) ? { ...CRIT, upheld: ['opt-1'], verified_ids: ['opt-1'] }
      : /r2$/.test(label) ? { ...NO_SET, disqualified: ['opt-1'] }
        : { ...CRIT, verified_ids: [] }),
  }, { ...baseArgs, maxRounds: 3 });
  ok(!prunedLogs.some((l) => /opt-1/.test(l) && /out of verified_ids/.test(l)), 'an id a no-list critic knocked is never reported as left unlisted');

  const BUDGET = { total: 400_000, spent: () => 0, remaining: () => 40_000 };
  const { out: resumedStop } = await run({}, { ...baseArgs, priorRounds: 2 }, BUDGET);
  ok(resumedStop.options === null, 'a resumed run that stops on budget before its first round gives null: the files may hold upheld options');
  const { out: freshStop } = await run({}, baseArgs, BUDGET);
  ok(Array.isArray(freshStop.options) && freshStop.options.length === 0, 'a fresh run that stops the same way gives [] (guard)');

  // The relaunch re-runs the halted round as its first round, whose critic always runs and rewrites that review.
  const { out: unattested1 } = await run({
    'investigate': { ...INV, option_ids: ['o'] },
    'critique': { ...CRIT, wrote_file: false },
  }, { ...baseArgs, maxRounds: 3 });
  const { out: unattested2 } = await run({
    'investigate': { ...INV, option_ids: ['o'] },
    'critique': (label) => (/r2$/.test(label) ? { ...CRIT, wrote_file: false } : CRIT),
  }, { ...baseArgs, maxRounds: 3 });
  for (const [r, o] of [[1, unattested1], [2, unattested2]]) {
    ok(o.halted === true && new RegExp(`in round ${r}`).test(o.haltReason), `the critic-unattested halt fires in round ${r}`);
    ok(!/Move that file aside/.test(o.haltReason) && !/Move that file aside/.test(o.nextStep), `and round ${r}'s haltReason no longer says "Move that file aside"`);
  }
}

await pinRoleMaps({
  engine: ENGINE, name: 'investigate', defaults: { criteria: 'opus', investigate: 'opus', critique: 'opus' },
  runs: [
    { args: { ...baseArgs, phase: 'refine' }, respond: { 'criteria-critic': { gaps: [], questions: [], unfalsifiable: [] } }, labels: { criteria: 'criteria-critic' } },
    { args: baseArgs, respond: { investigate: { ...INV, option_ids: ['opt-a'] }, critique: { ...CRIT, upheld: ['opt-a'], verified_ids: ['opt-a'] } }, labels: { investigate: 'investigate', critique: 'critique' } },
  ],
});

// A relaunch with the same runId finds the earlier launch's option files, and the Write tool refuses to overwrite one the
// agent has not read. A launch folder holds a review or a determination only from a replay or an earlier round of the launch.
section("every prompt that writes a file says when the file may already exist and to Read it first, and a rejected write is not a write");
{
  const { prompt } = await run({ investigate: { ...INV, option_ids: ['opt-a'] }, critique: { ...CRIT, upheld: ['opt-a'], verified_ids: ['opt-a'] } });
  const REVIEW_NOTE = 'The file exists before you write it only when an interrupted attempt of this launch left it, which a replay meets, so Read it first, if it exists, and then replace its entire content.';
  const DETERMINATION_NOTE = 'The file exists before you write it only when an earlier round of this launch or an interrupted attempt of this launch left it, so Read it first, if it exists, and then replace its entire content.';
  // [the note's count in the investigator's prompt, its count in the critic's prompt]
  const sites = (investigator, critic) => [
    ["the investigator's options and determination files", prompt('investigate r1'), investigator, 1],
    ["the critic's review file", prompt('critique r1'), critic, 1],
  ];
  pinWriteNotes(sites(1, 0));
  pinWriteNotes(sites(0, 1), REVIEW_NOTE);
  pinWriteNotes(sites(1, 0), DETERMINATION_NOTE);
  pinFileWriteNote(sites(1, 1));
  ok(prompt('investigate r1').replace(/\s+/g, ' ').includes('rewriting an unverified file (no verdict line, or one naming round 1 or later) for the same candidate'),
    'the options-file slug rule lets a relaunch rewrite an unverified file of the same candidate');
}

section('every ledger line carries its round, writer and locator, and a critic checks the lines no critic has checked');
// A learning round runs no critic, so its lines wait for the next critic: the range starts after the last one.
{
  const flat = (p) => String(p ?? '').replace(/\s+/g, ' ');
  const line = (r, w) => `\`r${r} ${w} — <candidate> — FAILS|UNPROVEN <criterion> — <≤15-word why> — <source and locator>\``;
  const { byLabel, labels, logs } = await run({
    'investigate r1': { ...INV, option_ids: ['opt-a'] }, 'investigate': LEARN, 'critique': CRIT,
  }, { ...baseArgs, maxRounds: 3 });
  eq(labels.filter((l) => l.startsWith('critique')).join(), 'critique r1,critique r3', 'round 2 learns with no critic, and round 3 owes a determination');
  ok(logs.some((l) => /r2: \+0 option\(s\), 1 disqualified, next: low — no critic this round: its ledger lines wait for the next critic/.test(l)),
    'the critic-less learning round says its lines wait for the next critic');
  const [i1, i2] = byLabel('investigate').map((c) => flat(c.prompt));
  const [c1, c3] = byLabel('critique').map((c) => flat(c.prompt));
  ok(i1.includes(line(1, 'inv')) && i2.includes(line(2, 'inv')), 'the investigator\'s ledger line carries its round, writer and locator');
  ok(c1.includes(line(1, 'crit')) && c3.includes(line(3, 'crit')), 'and so does the critic\'s');
  ok(![i1, c1].some((p) => p.includes('`<candidate> — FAILS <criterion>')), 'the untagged line shape is gone');
  ok(i1.includes('Write `NEAR-MISS: ` in front of the <candidate> of a NEAR MISS')
    && c1.includes('Write `NEAR-MISS: ` in front of the <candidate> of a NEAR MISS'),
  'both writers place the NEAR-MISS marker the same way');
  ok(i2.includes('`r2 inv — FLAG <candidate> — <criterion> — <why the line is wrong> — <source and locator>`')
    && i2.includes('The next critic rules on it, and a flag it upholds re-opens the candidate. Return their count as flagged.'),
  'the investigator flags a line it can contradict, and the next critic rules on it');
  ok(c1.includes('the ones tagged `r1 inv`. Open each line\'s source at its locator and confirm it supports the FAILS the line states,'),
    'the round-1 critic checks round 1\'s lines against their locators');
  ok(c3.includes('the ones tagged `r<K> inv` for K from 2 to 3.'), 'the round-3 critic checks every line since the round-1 critique, the critic-less round 2 included');
  ok(c1.includes('Rule on each FLAG line among them') && c1.includes('check every `NEAR-MISS: ` line among the lines step 3 checks.'),
    'the critic rules on each flag and re-checks the near-miss markers among those lines');
  ok(!c1.includes('line this round added'), 'and no longer only the markers this round added');

  ok(c3.includes('no critic has checked the lines the investigator appended since the last critique,'), 'a fresh run\'s critic checks the lines since the last critique');
  const { byLabel: resumed } = await run({ 'investigate': { ...INV, option_ids: ['opt-a'] }, 'critique': CRIT }, { ...baseArgs, priorRounds: 3, maxRounds: 1 });
  const rc = flat(resumed('critique')[0]?.prompt);
  ok(rc.includes('no critic of this run has checked the lines the investigator appended, the ones tagged `r<K> inv` for K from 1 to 4.'),
    'a resumed run\'s first critic checks every tagged line, which no critic of this run has checked');
  ok(!rc.includes('no critic has checked'), 'and is not told that no earlier run\'s critic checked them');
}

section('a quiet first round whose critic re-opened a candidate, or gave no count, buys the next round');
// The next investigator reads the review that holds the re-open, so it has something to diverge from.
{
  const later = { ...INV, disqualified_added: 1 };
  const { reopened: _, ...noCount } = CRIT;
  for (const [what, crit, text] of [
    ['two re-opens', { ...CRIT, reopened: 2 }, 're-opened 2 disqualified candidate(s)'],
    ['no count', noCount, 'returned no re-open count'],
    ['a negative count', { ...CRIT, reopened: -1 }, 'returned no re-open count'],
  ]) {
    const { out, labels, logs, prompt } = await run({ 'investigate r4': INV, investigate: later, critique: crit }, { ...baseArgs, priorRounds: 3, maxRounds: 2 });
    eq(labels.slice(0, 3).join(), 'investigate r4,critique r4,investigate r5', `${what}: round 5 runs`);
    ok(!/^stalled/.test(out.status), `${what}: the run does not stall`);
    ok(logs.some((l) => l.includes(`r4: the investigator added nothing, but the critic ${text} → another investigator round`)), `${what}: the log names the reason`);
    ok(!logs.some((l) => l.includes('r4: search continues')), `${what}: the round logs its next step once`);
    ok(prompt('investigate r5').includes('acceptance-review-r4.md'), `${what}: the next investigator reads the review`);
  }
  const quiet = await run({ investigate: INV, critique: { ...CRIT, reopened: 0 } }, { ...baseArgs, priorRounds: 3 });
  eq(quiet.labels.join(), 'investigate r4,critique r4', 'with no re-open the quiet first round stalls after its critic');
  eq(quiet.out.status, 'stalled (a round added nothing new and claimed nothing)', 'and keeps the stalled status');
  ok(!quiet.logs.some((l) => l.includes('added nothing, but the critic')), 'and logs no exception');
}

section('a source the engine cannot read throws, and is never dropped from the starting set');
{
  for (const [sources, at] of [[['the registry', {}], 'sources[1]'], [[null], 'sources[0]'], [{}, 'sources[0]']]) {
    const msg = await throwsWith(ENGINE, { args: { ...baseArgs, sources } });
    ok(msg.startsWith(`Invalid arg: args.${at} must be a string with text, or an object whose`), `sources ${JSON.stringify(sources)} throws: ${msg.slice(0, 60)}`);
  }
  for (const [sources, at] of [[['the registry', { id: 'x', foucs: 'y' }], 'sources[1]'], [{ id: 'x', foucs: 'y' }, 'sources[0]']]) {
    eq(await throwsWith(ENGINE, { args: { ...baseArgs, sources } }), `Invalid arg: args.${at} must be a string, or an object whose keys are all among id, focus; got {"id":"x","foucs":"y"}. Unknown key(s): "foucs".`, `sources ${JSON.stringify(sources)} throws, naming the key no source reads`);
  }
  const { prompt } = await run({ investigate: INV, critique: CRIT }, { ...baseArgs, sources: ['the registry', { id: 'docs' }, { id: 'x', focus: 'the forum' }, { id: 1, focus: 'the wiki' }] });
  ok(prompt('investigate r1').includes('  - the registry\n  - docs\n  - the forum\n  - the wiki\n'), 'a string, an id alone and a focus, beside a numeric id too, each name an avenue');
}

section('a state folder and a repo with an apostrophe reach the hand-back commands quoted for the shell');
{
  const stateDir = "E:/O'Brien/t";
  const args = { ...baseArgs, stateDir, launchDir: `${stateDir}/launch-1`, target: { repo: "E:/O'Brien/app" } };
  const { out } = await run({ investigate: INV, critique: CRIT }, args);
  ok(out.nextStep.includes("reserve 'E:/O'\\''Brien/t' --keep options"), 'the reserve command');
  const dead = await throwsWith(ENGINE, { args, respond: { investigate: null } });
  ok(dead.includes("git -C 'E:/O'\\''Brien/app' status --short"), 'and the replay command');
}

section('a round whose only ledger lines are flags runs its critic and is not a stall');
// Left to a later critic, a flag dies unruled when the next round stalls.
{
  const { out, labels, logs } = await run({
    'investigate r1': { ...INV, option_ids: ['opt-a'] }, 'investigate r2': { ...INV, flagged: 1 }, 'investigate': INV, 'critique': CRIT,
  }, { ...baseArgs, maxRounds: 4 });
  eq(labels.join(), 'investigate r1,critique r1,investigate r2,critique r2,investigate r3', 'the flag\'s own round runs the critic that rules on it');
  eq(out.status, 'stalled (a round added nothing new and claimed nothing)', 'and only the empty round after it stalls');
  ok(logs.some((l) => /r2: \+0 option\(s\), 0 disqualified, 1 flagged, next: low \(critic upheld 0\)/.test(l)), 'the round log counts the flag');
  const gate = readMeta(readFileSync(`${REPO_ROOT}/${ENGINE}`, 'utf8'))?.phases?.find((ph) => ph.title === 'Critique')?.detail ?? '';
  ok(gate.includes('skipped only in a round that adds no option, flags no ledger line,'), 'the meta names the flag among what runs the critic');
  const { out: quiet } = await run({ 'investigate r1': { ...INV, option_ids: ['opt-a'] }, 'investigate': INV, 'critique': CRIT }, { ...baseArgs, maxRounds: 3 });
  eq(quiet.status, 'stalled (a round added nothing new and claimed nothing)', 'a round with no flag still stalls (guard)');
}

section('the critic corrects the determination to its verdicts and counts only what it leaves');
{
  const flat = (p) => String(p ?? '').replace(/\s+/g, ' ');
  const { prompt } = await run({ 'investigate': { ...INV, option_ids: ['opt-a'], claim: 'exhausted' }, 'critique': { ...CRIT, agree: true } }, { ...baseArgs, maxRounds: 2 });
  const c = flat(prompt('critique'));
  for (const s of ['so after your verdict writes and ledger appends, CORRECT these sections in place to match them.',
    'COMPARISON and WHICH TO PICK WHEN hold a row or line for each ANSWER option and no other, taken from its file.',
    'When ANSWER links exactly one option, COMPARISON says so and holds no table.',
    'When it links none, ANSWER says so and the file has no COMPARISON or WHICH TO PICK WHEN.',
    'Then read it for these defects, which you report and do not correct.',
    'A correction the tool rejected was not made, so it is a defect too.',
    'Write each correction and each defect in your review file, and count the defects in determination_defects.']) {
    ok(c.includes(s), `critic step 6 says "${s.slice(0, 60)}"`);
  }
  const phases = readMeta(readFileSync(`${REPO_ROOT}/${ENGINE}`, 'utf8'))?.phases ?? [];
  const critique = String(phases.find((ph) => ph.title === 'Critique')?.detail ?? '');
  ok(critique.includes('re-checks every NEAR-MISS marker among those lines') && critique.includes('corrects its ANSWER, COMPARISON, WHICH TO PICK WHEN and NEAR MISSES to match its verdicts'),
    'the meta describes the near-miss re-check and the correction the critic runs');
}

section('each criteria gap quotes the criteria line it rests on, and the operator checks it before folding');
{
  const GAP = { gaps: [{ title: 'no evidence standard', evidence: 'absent: Evidence Standard' }], questions: [], unfalsifiable: [] };
  const CHECK = 'Check each gap against the criteria file before you fold it: confirm its quoted evidence line is there and says what the gap claims, or, for an `absent:` gap, that the section is missing, and treat its suggestion as a hint, never as text to paste.';
  const { out, calls } = await run({ 'criteria-critic': GAP }, { ...baseArgs, phase: 'refine' });
  const items = calls[0]?.opts?.schema?.properties?.gaps?.items;
  ok(Array.isArray(items?.required) && items.required.includes('evidence') && typeof items.properties?.evidence?.description === 'string',
    'the schema requires a quoted evidence line on each gap');
  ok(calls[0]?.prompt.replace(/\s+/g, ' ').includes('Each gap\'s evidence quotes, verbatim, the line of the criteria file it rests on, or reads "absent: <section>" when the gap is a section the file lacks.'),
    'and the prompt says what the line is');
  ok(calls[0]?.prompt.replace(/\s+/g, ' ').includes('a gap with neither a line nor an absent section behind it is not one'),
    'and an absent-section gap survives the discard rule in the prompt');
  ok(String(out.nextStep ?? '').startsWith(CHECK) && !out.nextStep.includes('directly'), 'nextStep checks each gap before folding it');
  ok(!out.nextStep.includes('unfalsifiable'), 'and a gap-only result says nothing about unfalsifiable criteria');
  const { out: asked } = await run({ 'criteria-critic': { ...GAP, questions: [{ question: 'which runtime?' }] } }, { ...baseArgs, phase: 'refine' });
  ok(String(asked.nextStep ?? '').includes(`(AskUserQuestion). ${CHECK} Fold the answers + the confirmed gap fixes into the criteria (planPath)`),
    'beside a question, the gaps are checked before they are folded');
  const { out: none } = await run({ 'criteria-critic': { gaps: [], questions: [{ question: 'which runtime?' }], unfalsifiable: [] } }, { ...baseArgs, phase: 'refine' });
  ok(!String(none.nextStep ?? '').includes('Check each gap'), 'no gap, no gap check');
  const { out: mixed } = await run({ 'criteria-critic': { ...GAP, unfalsifiable: [{ criterion: 'must be popular' }] } }, { ...baseArgs, phase: 'refine' });
  ok(String(mixed.nextStep ?? '').startsWith(CHECK)
    && mixed.nextStep.includes('Fold the confirmed gap fixes into the criteria (planPath) and REPLACE every unfalsifiable criterion with one that evidence can settle'),
    'gaps beside an unfalsifiable criterion with no question: the gaps are checked, then both fixes fold');
}
