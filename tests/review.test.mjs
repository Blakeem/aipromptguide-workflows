// audit/audit.mjs's defects kind — the read-only fan-out that builds the inventory.
// Focus: the lens ARRAY (several angles over the same files, one issue file, one verifier), the review
// files that carry each reviewer's findings to the verifier, and the issue file the verifier writes, the
// triaged inventory a develop fix-mode block is built from.
import { runEngine, runTrace, throwsWith, section, ok, eq } from './harness.mjs';
import { pinRoleMaps, pinWriteNotes, pinFileWriteNote } from './role-map-pin.mjs';
import { emitList, parseBlocks, parseFileKeys, validate } from '../tools/plan-block.mjs';

const ENGINE = 'workflows/audit/audit.mjs';

const UNIT = { id: 'u1', hash: 'h', files: [{ path: 'a.js', loc: 10 }] };
const baseArgs = { runId: 't', root: 'E:/r', launchDir: 'E:/r/runs/t/launch-1', target: { repo: 'E:/repo' }, conventions: 'c' };
const run = (args, respond) => runEngine(ENGINE, { args: { ...baseArgs, units: [UNIT], ...args }, respond });

const DESTRUCT = { id: 'destructive', mandate: 'auditing for DESTRUCTIVE behavior', categories: ['data-loss', 'irreversible-op'], findingNoun: 'destructive DEFECTS', matters: ' unattended' };
const FLOW     = { id: 'control-flow', mandate: 'auditing CONTROL-FLOW', categories: ['control-flow', 'null-handling'] };

const MATRIX  = { clarity: 'clear', size: 'small', blast_radius: 'local', scope: 'in-scope', architectural: false };
const keep    = (id, extra = {}) => ({ finding_id: id, file: 'a.js', is_real: true, severity: 'high', decision: 'ACTIONABLE', matrix: MATRIX, ...extra });
// A reviewer return carries only its count and its write attestations: the findings are in its review file.
const found   = (count) => ({ finding_count: count, wrote_file: true, wrote_clean_marker: false });
const NO_FINDINGS = { finding_count: 0, wrote_file: false, wrote_clean_marker: false };
const CLEAN   = { finding_count: 0, wrote_file: false, wrote_clean_marker: true };
const REVIEWS = 'E:/r/runs/t/launch-1/reviews';

section('only a lens whose categories include convention is told to file convention findings');
// A lens category list without 'convention' would have the reviewer file a category its lens does not define.
{
  const MAP = "File deviations from CONVENTIONS as 'convention' findings.";
  const { calls } = await run({ units: [{ ...UNIT, lens: [DESTRUCT, { id: 'base' }] }] }, { 'review': NO_FINDINGS });
  ok(!calls[0].prompt.includes(MAP), 'a lens enum without convention carries no convention mapping');
  ok(calls[1].prompt.includes(MAP), 'the base enum keeps it');
  ok(calls.every((c) => c.prompt.includes('CONVENTIONS (judge against these):')), 'the shared rubric line names no category');
}

section('a lens array spawns one reviewer per lens and exactly ONE verifier');
{
  const { out, calls, logs, byLabel, prompt } = await run({ units: [{ ...UNIT, lens: [DESTRUCT, FLOW] }] }, {
    'review:u1/destructive':  found(1),
    'review:u1/control-flow': found(1),
    'verify': { wrote_file: true, verdicts: [keep('u1-a1'), keep('u1-b1', { severity: 'medium' })] },
  });
  const revs = byLabel('review');
  eq(revs.length, 2, 'two reviewers');
  eq(byLabel('verify').length, 1, 'exactly ONE verifier for the unit, however many lenses ran');
  eq(out.unitsReviewed, 1, 'one unit, so one issue file');
  eq(out.inventory.total, 2, 'both lenses\' findings kept');
  ok(revs[0].prompt.includes('- category: <one of data-loss | irreversible-op>'), 'reviewer 1 got its own category list');
  ok(revs[1].prompt.includes('- category: <one of control-flow | null-handling>'), 'reviewer 2 got its own category list');
  ok(revs[0].prompt.includes(DESTRUCT.mandate) && revs[1].prompt.includes(FLOW.mandate), 'each reviewer got its own mandate');
  ok(revs[0].prompt.includes('destructive DEFECTS'), 'the lens findingNoun reached the severity floor');
  ok(revs[1].prompt.includes('production DEFECTS'), 'an un-set lens field falls back to the base default');
  const v = prompt('verify');
  ok(v.includes('REVIEWERS\' BRIEFS') && v.includes('[destructive] auditing') && v.includes('[control-flow] auditing'), 'the verifier sees BOTH briefs, labelled');
  ok(v.includes(`  - [destructive] ${REVIEWS}/u1-destructive.md (u1-a1 to u1-a1)\n  - [control-flow] ${REVIEWS}/u1-control_flow.md (u1-b1 to u1-b1)`),
    'each review file is listed with the lens that wrote it and the ids it holds');
  ok(v.includes('FOLD DUPLICATES FIRST'), 'the verifier is told to fold cross-lens duplicates');
  ok(/spawn ceiling: ≤ 3 agents \(2 reviewer/.test(logs.join('\n')), `the logged spawn ceiling counts lenses: ${logs[1]}`);
  eq(calls.length, 3, 'two reviewers + one verifier is the whole run — no organizer, no scribe');
}

section('each reviewer writes its findings with evidence to its own review file and returns only counts');
// Content handed from the reviewer to the verifier travels as a file read by path, never through the harness.
{
  const { byLabel, prompt } = await run({ units: [{ ...UNIT, lens: [DESTRUCT, FLOW] }] }, {
    'review:u1/destructive':  found(2),
    'review:u1/control-flow': found(1),
    'verify': { wrote_file: true, verdicts: [keep('u1-a1'), keep('u1-a2'), keep('u1-b1')] },
  });
  const revs = byLabel('review');
  eq(Object.keys(revs[0].opts.schema.properties).join(), 'relayed_request,finding_count,wrote_file,wrote_clean_marker', 'the reviewer schema holds a count, two write flags and the relay flag');
  ok(!('findings' in revs[0].opts.schema.properties), 'and no findings array');
  ok(revs[0].prompt.includes(`WRITE ${REVIEWS}/u1-destructive.md (create ${REVIEWS}/ if`), 'lens 1 writes its own review file');
  ok(revs[1].prompt.includes(`WRITE ${REVIEWS}/u1-control_flow.md (create ${REVIEWS}/ if`), 'lens 2 writes its own review file');
  ok(revs[0].prompt.includes('Number your findings u1-a1, u1-a2 and on'), 'lens 1 numbers under its tag a');
  ok(revs[1].prompt.includes('Number your findings u1-b1, u1-b2 and on'), 'lens 2 numbers under its own tag, whatever count lens 1 returned');
  const r = revs[0].prompt;
  ok(r.includes('\n- file: <repo-relative path>:<line number or range>\n- category: <one of data-loss | irreversible-op>\n- severity: <critical | high | medium | low>\n'), 'the entry carries file, category and severity lines');
  ok(r.includes('\n**Evidence:** <the input or path that reaches it, the lines that show it, or the check you ran and its output>\n'), 'and an evidence line');
  ok(r.includes('\n**Suggested fix:** <a minimal suggested fix direction>\n'), 'and a suggested fix line');
  ok(r.includes('If you report no finding, write no review file and return finding_count=0 and wrote_file=false.'), 'a clean lens writes no review file');
  ok(prompt('verify').includes(`${REVIEWS}/u1-destructive.md (u1-a1 to u1-a2)`) && prompt('verify').includes(`${REVIEWS}/u1-control_flow.md (u1-b1 to u1-b1)`),
    'the verifier reads each file by path with its id range');
  ok(prompt('verify').includes('1. Read each review file under CANDIDATE FINDINGS in full.'), 'and is told to read each one');
}

section('a lens whose count is below its entries cannot mint a later lens\'s ids');
// Numbering on from an earlier lens's returned count gave two findings one id, which plan-block rejects.
{
  const { out, logs, byLabel } = await run({ units: [{ ...UNIT, lens: [DESTRUCT, FLOW] }] }, {
    'review:u1/destructive':  found(2),   // its file holds a third entry, u1-a3
    'review:u1/control-flow': found(1),
    'verify': { wrote_file: true, verdicts: [keep('u1-a1'), keep('u1-a2'), keep('u1-a3'), keep('u1-b1')] },
  });
  ok(byLabel('review')[1].prompt.includes('Number your findings u1-b1, u1-b2 and on'), 'lens 2 numbers under its own tag');
  eq(JSON.stringify(out.failed), JSON.stringify([{ id: 'u1', stage: 'verify', unmatched: ['u1-a3'], unverdicted: [] }]), 'the uncounted entry surfaces as unmatched');
  ok(logs.some((l) => l.includes('(unmatched: u1-a3, no usable verdict: none)')), 'and is logged');
  eq(out.inventory.total, 3, 'the counted findings stay in the totals');
}

section('a lens past the 26th takes a two-letter tag');
{
  const lenses = Array.from({ length: 27 }, (_, i) => ({ id: `l${i}` }));
  const { calls } = await run({ units: [{ ...UNIT, lens: lenses }] }, { 'review': NO_FINDINGS });
  ok(calls[25].prompt.includes('Number your findings u1-z1, u1-z2 and on'), 'the 26th lens is z');
  ok(calls[26].prompt.includes('Number your findings u1-aa1, u1-aa2 and on'), 'the 27th lens is aa');
}

section('two lenses whose ids share a file-safe form get a review file each');
{
  const { byLabel } = await run({ units: [{ ...UNIT, lens: [{ id: 'data-loss' }, { id: 'data_loss' }] }] }, { 'review': NO_FINDINGS });
  const revs = byLabel('review');
  ok(revs[0].prompt.includes(`WRITE ${REVIEWS}/u1-data_loss.md (`), 'the first keeps the plain name');
  ok(revs[1].prompt.includes(`WRITE ${REVIEWS}/u1-data_loss-2.md (`), 'the second takes its position as a suffix');
}

section('a lens id passed twice for one unit gets a review file of its own');
// Both reviewers would otherwise write one path, and the second overwrites the findings of the first.
{
  const { byLabel, prompt } = await run({ units: [{ ...UNIT, lens: [DESTRUCT, DESTRUCT] }] }, {
    'review': found(1),
    'verify': { wrote_file: true, verdicts: [keep('u1-a1'), keep('u1-b1')] },
  });
  const revs = byLabel('review');
  ok(revs[0].prompt.includes(`WRITE ${REVIEWS}/u1-destructive.md (`), 'the first keeps the plain name');
  ok(revs[1].prompt.includes(`WRITE ${REVIEWS}/u1-destructive-2.md (`), 'the second takes its position as a suffix');
  ok(prompt('verify').includes(`${REVIEWS}/u1-destructive.md (u1-a1 to u1-a1)`) && prompt('verify').includes(`${REVIEWS}/u1-destructive-2.md (u1-b1 to u1-b1)`), 'the verifier reads both');
}

section('no harness dedup: every finding a lens reports reaches verify');
// A file:category key dropped every finding after the first, and the inventory is CLOSED, so a dropped
// defect was never fixed or shown. Folding true duplicates is the verifier's job, not the harness's.
{
  const { out, prompt } = await run({}, {
    'review': found(2),
    'verify': { wrote_file: true, verdicts: [keep('u1-1'), keep('u1-2')] },
  });
  const v = prompt('verify');
  ok(v.includes(`  - ${REVIEWS}/u1-lens1.md (u1-1 to u1-2)`), 'both findings are verifier candidates');
  ok(v.includes('FOLD DUPLICATES FIRST. One reviewer can surface'), 'a single-lens verifier is told to fold duplicates too, since the harness does not');
  eq(out.inventory.total, 2, 'both kept');
}

section('a single lens object offers the clean marker and skips verify entirely');
{
  const { out, calls } = await run({ lens: DESTRUCT }, { 'review': CLEAN });
  eq(calls.length, 1, 'one reviewer, no verifier for a clean unit');
  eq(calls[0].label, 'review:u1', 'no lens suffix on the label when there is only one lens');
  ok(calls[0].prompt.includes('CLEAN-UNIT MARKER'), 'the only lens may write the marker');
  eq(out.inventory.total, 0, 'clean');
}

section('only the LAST lens may write the clean marker');
// An earlier lens writing it could leave a premature "clean" file as the terminal on-disk state if a
// later lens throws — and resume trusts that file, silently dropping whatever the later lens found.
{
  const { calls } = await run({ units: [{ ...UNIT, lens: [DESTRUCT, FLOW] }] }, { 'review': NO_FINDINGS });
  ok(!calls[0].prompt.includes('CLEAN-UNIT MARKER'), 'lens 1 may NOT write the marker');
  ok(calls[1].prompt.includes('CLEAN-UNIT MARKER'), 'lens 2 (the last) may');
}

section('the write rule names the marker only when the marker section is present');
// A non-final lens was told to write the marker "described below" with nothing below, so a zero-finding
// reviewer could not tell whether it must write a file.
{
  const NO_MARKER = 'The only files you may write are your review file, described below, in the run-state dir. Another pass decides the unit\'s marker. Return wrote_clean_marker=false.';
  const { calls } = await run({ units: [{ ...UNIT, lens: [DESTRUCT, FLOW] }] }, { 'review': NO_FINDINGS });
  ok(calls[0].prompt.includes(NO_MARKER), 'the non-final lens may write only its review file');
  ok(!calls[0].prompt.includes('clean-unit marker'), 'and is never pointed at a missing marker section');
  ok(calls[1].prompt.includes('The only files you may write are your review file and the clean-unit marker, both described below, in the run-state dir.'), 'the final lens keeps the marker clause');
  ok(!calls[1].prompt.includes(NO_MARKER), 'and is not told another pass decides the marker');
}

section('ALREADY FOUND names the earlier lenses\' review files, and a set lens is named');
// A later lens reads what the earlier ones found from their files, so it does not re-report one rephrased.
{
  const { calls } = await run({ units: [{ ...UNIT, lens: [DESTRUCT, FLOW, { id: 'third' }] }] }, {
    'review:u1/destructive':  found(1),
    'review:u1/control-flow': NO_FINDINGS,
    'review:u1/third': NO_FINDINGS,
    'verify': { wrote_file: true, verdicts: [keep('u1-a1')] },
  });
  ok(!calls[0].prompt.includes('ALREADY FOUND'), 'the first lens has nothing already found');
  ok(calls[1].prompt.includes(`\nPROCEDURE:\n1. ALREADY FOUND in a prior pass over this unit. Read each of these review files before you review:\n  - [destructive] ${REVIEWS}/u1-destructive.md\n`), 'the second reads the first lens\'s file in a numbered step');
  ok(calls[1].prompt.indexOf('1. ALREADY FOUND') < calls[1].prompt.indexOf('Assess against these criteria:'), 'and that step comes before the review work');
  ok(calls[0].prompt.includes('\nPROCEDURE:\n1. Review the FILES TO REVIEW against the criteria and RULES below. Output: your findings.\n2. WRITE the REVIEW FILE below when you report a finding. Output: the file, or none.\n3. Return via the schema. Output: finding_count, wrote_file, wrote_clean_marker and relayed_request.\n'),
    'the first lens, which may not write the marker, numbers its review, write and return with no ALREADY FOUND step');
  ok(calls[2].prompt.includes('\n2. Review the FILES TO REVIEW against the criteria and RULES below. Output: your findings.\n3. WRITE the REVIEW FILE below when you report a finding. Output: the file, or none.\n4. Return via the schema.'),
    'a later lens reads first, then reviews, writes its file and returns');
  ok(calls[1].prompt.includes('or anything an ALREADY FOUND file above holds, even rephrased'), 'and may not re-report what it holds');
  ok(!calls[2].prompt.includes('u1-control_flow.md'), 'a lens that found nothing hands on no file');
  ok(calls[0].prompt.includes('\nLENS: destructive\n') && calls[1].prompt.includes('\nLENS: control-flow\n'), 'each reviewer is told its lens id');
  const { prompt } = await run({}, { 'review': NO_FINDINGS });
  ok(!prompt('review').includes('\nLENS: '), 'an unset lens names no placeholder id');
  ok(prompt('review').includes('\n2. WRITE the REVIEW FILE below when you report a finding, or the CLEAN-UNIT MARKER below when you report none. Output: the file, or none.\n3. Return via the schema.'),
    'a reviewer that may write the marker has a step that writes its file or the marker');
}

section('the verifier gets each unit file\'s LOC for the entry loc line');
// With no source for `- loc:`, verifiers ran wc -l themselves.
{
  const TWO = { ...UNIT, files: [{ path: 'a.js', loc: 10 }, { path: 'lib/b.js', loc: 37 }] };
  const { prompt } = await run({ units: [TWO] }, {
    'review': found(1),
    'verify': { wrote_file: true, verdicts: [keep('u1-1', { file: 'lib/b.js' })] },
  });
  const v = prompt('verify');
  ok(v.includes('  - a.js (10 LOC)\n  - lib/b.js (37 LOC)'), 'every unit file reaches the verifier with its LOC');
  ok(v.includes('- loc: <that file\'s LOC from UNIT FILES>'), 'the template points loc at that list');
  ok(v.includes('write its first line (840)'), 'a range collapses to its first line');
}

section('an empty lens array reads as unset, never as zero reviewers');
// `[]` is truthy, so without normalization it would replace a real lens set with nothing: the unit gets
// no reviewer, contributes 0 to every count, and still looks processed. Silent zero coverage.
{
  const cases = [
    ['unit.lens=[] falls back to args.lens', { units: [{ ...UNIT, lens: [] }], lens: DESTRUCT }, DESTRUCT.mandate],
    ['unit.lens=[] with no args.lens falls back to the default', { units: [{ ...UNIT, lens: [] }] }, 'examining ONE bounded unit'],
    ['args.lens=[] falls back to the default', { lens: [] }, 'examining ONE bounded unit'],
  ];
  for (const [name, args, mandate] of cases) {
    const { calls, logs } = await run(args, { 'review': NO_FINDINGS });
    eq(calls.length, 1, `${name}: one reviewer ran`);
    ok(calls[0].prompt.includes(mandate), `${name}: with the expected mandate`);
    ok(logs.some((l) => /1 reviewer\(s\)/.test(l)), `${name}: the reviewer count logged matches`);
  }
}

section('a DEAD lens reviewer is named, not silently counted as a clean lens');
// A dead lens read as zero findings is identical to a clean one: the surviving lens keeps the unit's
// count above zero, the unit is verified and logged with a ✓, its issue file is written with the unit
// hash — and hash-based resume then SKIPS a unit one of whose lenses never looked at it.
{
  const { out, calls, logs, prompt } = await run({ units: [{ ...UNIT, lens: [DESTRUCT, FLOW] }] }, {
    'review:u1/destructive': null,                                  // dead agent
    'review:u1/control-flow': found(1),
    'verify': { wrote_file: true, verdicts: [keep('u1-b1')] },
  });
  const text = logs.join('\n');
  ok(/⚠ u1\/destructive: reviewer returned nothing/.test(text), `the dead lens is named: ${text}`);
  ok(text.includes('contributed NO coverage'), 'and the log says the coverage is missing, not clean');
  eq(calls.length, 3, 'the surviving lens still verifies — the unit is not dropped');
  eq(out.inventory.total, 1, 'only the live lens\'s finding is in the inventory');
  ok(!calls[1].prompt.includes('CLEAN-UNIT MARKER'), 'the surviving final lens is not offered the marker');
  ok(calls[1].prompt.includes('Number your findings u1-b1, u1-b2 and on'), 'the live lens keeps its own tag after a dead one');
  ok(!prompt('verify').includes('u1-destructive.md'), 'the verifier is not handed the dead lens\'s path');
  ok(prompt('verify').includes('\nhash: incomplete\n'), 'the inventory is stamped incomplete, so hash resume re-reviews the unit');
  ok(!prompt('verify').includes(`hash: ${UNIT.hash}\n`), 'and never with the real unit hash');
  eq(JSON.stringify(out.failed), JSON.stringify([{ id: 'u1', stage: 'review', lens: 'destructive' }]), 'the dead lens is in the return');
  eq(out.unitsReviewed, 0, 'a unit with a dead lens is not counted as reviewed');
}

section('a reviewer whose count and review file disagree counts as a lens with no coverage');
// The verifier reads the findings from the review file, so a count with no confirmed file hands it nothing,
// or a file an interrupted attempt of the launch left at the same path, and a confirmed file with a zero count is never handed to it.
{
  const cases = [
    ['findings with wrote_file false', { finding_count: 2, wrote_file: false, wrote_clean_marker: false }, 'finding_count 2 with wrote_file false', { finding_count: 2, wrote_file: false }],
    ['a count that is not a whole number', { finding_count: 1.5, wrote_file: true, wrote_clean_marker: false }, 'finding_count 1.5 with wrote_file true', { finding_count: 1.5, wrote_file: true }],
    ['a missing count', { wrote_file: true, wrote_clean_marker: true }, 'finding_count undefined with wrote_file true', { finding_count: null, wrote_file: true }],
    ['findings with no file attestation', { finding_count: 1, wrote_clean_marker: false }, 'finding_count 1 with wrote_file undefined', { finding_count: 1, wrote_file: null }],
    ['a review file with a zero count', { finding_count: 0, wrote_file: true, wrote_clean_marker: false }, 'finding_count 0 with wrote_file true', { finding_count: 0, wrote_file: true }],
  ];
  for (const [name, ret, said, returned] of cases) {
    const { out, calls, logs } = await run({ units: [{ ...UNIT, lens: [DESTRUCT, FLOW] }] }, {
      'review:u1/destructive': ret,
      'review:u1/control-flow': found(1),
      'verify': { wrote_file: true, verdicts: [keep('u1-b1')] },
    });
    const text = logs.join('\n');
    ok(text.includes(`⚠ u1/destructive: reviewer returned ${said}, so its count and its review file ${REVIEWS}/u1-destructive.md disagree — this lens contributed NO coverage`), `${name}: the lens is named with its file: ${text.split('\n').find((l) => l.includes('destructive:'))}`);
    // The entry keeps what the reviewer returned, so an operator can tell a bad count from a missing file.
    eq(JSON.stringify(out.failed), JSON.stringify([{ id: 'u1', stage: 'review', lens: 'destructive', ...returned }]), `${name}: it is in failed with the values the reviewer returned`);
    ok(!calls[1].prompt.includes('ALREADY FOUND'), `${name}: the next lens is handed no unconfirmed file`);
    ok(calls[2].prompt.includes('\nhash: incomplete\n'), `${name}: the inventory is stamped incomplete`);
    ok(out.nextStep.startsWith('1. First re-review u1:'), `${name}: nextStep leads with the re-review`);
    ok(out.nextStep.split('\n')[0].endsWith('rewrites each re-reviewed unit\'s issue file. To relaunch, start the pre-launch command with run_in_background, end the turn, and call the Workflow tool in the turn its notification starts. That pre-launch command is node <launch.mjs> reserve \'E:/r/runs/t\' --keep issues, and launchDir is the folder it prints.'),
      `${name}: and the re-review names the notification-turn launch path`);
  }
  // The marker it claims carries the real hash, so resume would skip the unit unless the operator names it.
  const { logs: claimed } = await run({}, { 'review': { finding_count: 1, wrote_file: false, wrote_clean_marker: true } });
  ok(claimed.some((l) => l.includes(`⚠ u1: the reviewer also says it wrote the clean marker E:/r/runs/t/issues/u1.md — resume reads a unit with that marker as unchanged`)),
    `a claimed marker beside unconfirmed findings is named: ${claimed.join(' | ')}`);
  ok(claimed.some((l) => l.includes('⚠ u1: no confirmed findings, but a lens contributed no coverage (logged above) — re-review this unit')),
    'and the unit line names the lost coverage, not a dead reviewer');
  ok(!claimed.some((l) => l.includes('reviewer died')), 'with no claim that the reviewer died');

  const { calls, logs } = await run({}, { 'review': { finding_count: 0, wrote_file: false, wrote_clean_marker: true } });
  eq(calls.length, 1, 'a clean lens with no review file is not a failure');
  ok(!logs.some((l) => l.includes('disagree')), 'and draws no warning');

  // On the final lens of a single-lens unit this return also claims the marker, which carries the real hash.
  const zero = await run({}, { 'review': { finding_count: 0, wrote_file: true, wrote_clean_marker: true } });
  eq(zero.calls.length, 1, 'a review file with a zero count is handed to no verifier');
  eq(JSON.stringify(zero.out.failed), JSON.stringify([{ id: 'u1', stage: 'review', lens: 'lens1', finding_count: 0, wrote_file: true }]), 'it is in failed with the values the reviewer returned');
  ok(!zero.logs.some((l) => l.includes('clean (0 findings)')), `the unit is not logged clean: ${zero.logs.join(' | ')}`);
  ok(zero.logs.some((l) => l.includes('the reviewer also says it wrote the clean marker E:/r/runs/t/issues/u1.md')), 'the claimed marker is named for the re-review');
}

section('a dead lens followed by a clean final lens never offers the clean marker');
// The marker carries the real hash, so writing it after a dead lens would let resume skip a unit that
// lens never looked at.
{
  const { calls } = await run({ units: [{ ...UNIT, lens: [DESTRUCT, FLOW] }] }, {
    'review:u1/destructive': null,
    'review:u1/control-flow': NO_FINDINGS,
  });
  eq(calls.length, 2, 'two reviewers, no verifier');
  ok(!calls[1].prompt.includes('CLEAN-UNIT MARKER'), 'the final lens may NOT write the marker when a sibling died');
}

section('a dead SOLE reviewer is not reported as a clean unit');
// The no-findings path prints "clean but the reviewer did NOT write …", which misdiagnoses a
// dead agent as a clean unit that merely lost its marker.
{
  const { out, calls, logs } = await run({ lens: DESTRUCT }, { 'review': null });
  eq(calls.length, 1, 'no verifier — there are no findings to verify');
  ok(/⚠ u1: reviewer returned nothing/.test(logs.join('\n')), 'the death is logged before the clean-unit line');
  eq(JSON.stringify(out.failed), JSON.stringify([{ id: 'u1', stage: 'review', lens: 'destructive' }]), 'the dead reviewer is in the return');
  eq(out.unitsReviewed, 0, 'and the unit is not counted as reviewed');
}

section('the verifier\'s required wrote_file attestation is actually read');
// It is `required` in REVIEW_VERIFY_SCHEMA and instructed in the prompt; unread, a verifier that wrote nothing
// still logs a ✓ pointing at a file that does not exist.
{
  const { logs } = await run({}, {
    'review': found(1),
    'verify': { verdicts: [keep('u1-1')] },                          // verdicts, but no wrote_file
  });
  const text = logs.join('\n');
  ok(/⚠ u1: verifier did NOT confirm writing E:\/r\/runs\/t\/issues\/u1\.md \(no wrote_file\)/.test(text), `the missing attestation is named with the path: ${text}`);
}

section('a DEAD verifier is named and says how many findings were dropped');
// A dead verifier yields no kept issues, so all four counts are 0 and the ✓ line reads as a
// normal clean-ish unit — while the unit's real findings vanish from the returned counts the operator
// triages from. Nothing downstream can notice: those issues never reach a fix-mode block, so develop's
// no-issue-entries halt never fires for them.
{
  const { out, logs } = await run({}, {
    'review': found(2),
    'verify': null,
  });
  const text = logs.join('\n');
  ok(/⚠ u1: verifier did NOT confirm writing/.test(text), 'the dead verifier is named');
  ok(text.includes('agent returned nothing — its 2 finding(s) were DROPPED'), `the drop count is stated: ${text}`);
  eq(out.inventory.total, 0, 'no verdicts, so nothing is kept');
  eq(JSON.stringify(out.failed), JSON.stringify([{ id: 'u1', stage: 'verify' }]), 'the dead verifier is in the return');
  eq(out.unitsReviewed, 0, 'and its unit is not counted as reviewed');
}

section('a verifier that did not attest its write never names that file in needsUserFiles');
// Its per-unit file is null, so the operator is never pointed at an issue file that may not exist.
{
  const { out } = await run({}, {
    'review': found(1),
    'verify': { verdicts: [keep('u1-1', { decision: 'NEEDS_USER' })] },   // no wrote_file
  });
  eq(out.inventory.needsUser, 1, 'the NEEDS_USER verdict is counted');
  eq(out.needsUserFiles.length, 0, 'but no unwritten path is handed out');
  eq(JSON.stringify(out.failed), JSON.stringify([{ id: 'u1', stage: 'verify' }]), 'the unattested write is in the return');
}

section('the return carries no issues index, and the verifier is asked for no theme');
// The issue files are the triage surface: nothing reads a returned index or a theme keyword.
{
  const { out, byLabel, prompt } = await run({}, {
    'review': found(1),
    'verify': { wrote_file: true, verdicts: [keep('u1-1', { severity: 'medium', file: 'lib/x.js' })] },
  });
  const verdictProps = byLabel('verify')[0]?.opts.schema?.properties?.verdicts?.items?.properties || {};
  const v = prompt('verify');
  eq(out.issues, undefined, 'the return has no issues field');
  ok(!('theme' in verdictProps), 'the verdict schema has no theme property');
  ok(!v.includes('- theme:'), 'the verifier template has no theme line');
  ok(!v.includes('`theme` keyword'), 'the verifier is not asked for a theme keyword');
  eq(out.inventory.bySeverity.medium, 1, 'severity is the VERIFIER\'s');
  eq(JSON.stringify(out.hottest), JSON.stringify([{ area: 'lib', issues: 1 }]), 'the finding counts in the area of the file its verdict names');
  eq(out.inventory.actionable, 1, 'counted actionable');
}

section('the matrix field is named size in the verdict schema, the decision matrix and the entry template');
{
  const { byLabel, prompt } = await run({}, {
    'review': found(1),
    'verify': { wrote_file: true, verdicts: [keep('u1-1')] },
  });
  const matrix = byLabel('verify')[0]?.opts.schema?.properties?.verdicts?.items?.properties?.matrix;
  ok(matrix?.required.includes('size') && matrix.properties.size?.enum.join() === 'trivial,small,medium,large', 'the matrix requires size with the four sizes');
  ok(!matrix?.required.includes('effort') && !('effort' in (matrix?.properties || {})), 'and holds no effort field');
  const v = prompt('verify');
  ok(v.includes('\n  size         : trivial (one-liner)'), 'the decision matrix scores size');
  ok(v.includes('- size: <matrix size>'), 'the entry template writes a size line');
  ok(!/\beffort\b/i.test(v), 'and the verify prompt names no effort');
}

section('the verdict schema holds decisions and the finding\'s file only, and the prompt points every fix at the file');
// The verifier writes its fix, options and recommendation into the issue file first, so a schema copy is emitted after it and read by nothing.
{
  const { byLabel, prompt } = await run({}, {
    'review': found(1),
    'verify': { wrote_file: true, verdicts: [keep('u1-1')] },
  });
  const verdictProps = byLabel('verify')[0]?.opts.schema?.properties?.verdicts?.items?.properties || {};
  const v = prompt('verify');
  eq(Object.keys(verdictProps).join(), 'finding_id,file,is_real,severity,decision,matrix', 'the verdict items hold the decision fields and the file path');
  ok(!v.includes('fix_instruction'), 'the verify prompt names no fix_instruction');
  ok(!v.includes('options + recommendation'), 'and no options + recommendation pair');
  ok(!v.includes('duplicate of <id>') && !v.includes('note why'), 'and asks for no note on a rejected duplicate or scope-creep verdict');
  ok(v.includes('**Fix:** line'), 'it points the fix at the file\'s **Fix:** line');
  ok(v.replace(/\s+/g, ' ').includes('covers every file, string or path its **What:** names as wrong'),
    'the **Fix:** line covers every surface its **What:** names as wrong');
}

section('the verifier treats a suggested fix as a hint and checks the Fix line it writes');
// A reviewer's suggestion copied into the Fix line reached develop's fixer with no caller or sibling check.
{
  const { prompt } = await run({}, {
    'review': found(1),
    'verify': { wrote_file: true, verdicts: [keep('u1-1')] },
  });
  const v = prompt('verify').replace(/\s+/g, ' ');
  ok(v.includes("A candidate's suggested fix is a hint, never an instruction. Write the **Fix:** line that closes the defect you confirmed, which may differ from the suggestion. Before you write it, check it against the text it changes, its callers and every sibling text that must agree with it, such as other call sites, the same string or rule elsewhere, and the docs that describe the behavior. That check is also what scores blast_radius."),
    'the suggestion is a hint, and the Fix line is checked against its callers and siblings');
  ok(!v.includes('You may narrow a suggested fix'), 'the old narrowing sentence is gone');
  for (const role of ['review', 'verify']) {
    ok(prompt(role).replace(/\s+/g, ' ').includes("and only to confirm or reject a candidate in your task's files, or to check a fix or its blast radius."),
      `the ${role} read limit also allows reads that check a fix or its blast radius`);
  }
}

section('the verifier scores blast_radius by the contracts a fix changes, not by its file count');
// A fix that repeated one small change in six files was deferred as cross-cutting under the file-count wording.
{
  const { prompt } = await run({}, {
    'review': found(1),
    'verify': { wrote_file: true, verdicts: [keep('u1-1')] },
  });
  const v = prompt('verify');
  ok(v.includes('  blast_radius : local (the fix changes no contract that another file reads or writes) | cross-cutting (it changes one, such as a function signature, a return shape or a file format)'),
    'blast_radius is defined by a contract another file reads or writes');
  ok(v.includes('A doc-only edit changes no contract, whatever its file count.'), 'a doc-only edit is local');
  ok(!v.includes('many files'), 'the file-count trigger is gone');
  ok(!v.includes('this unit)'), 'the unit a fix lies in is no part of its size or blast radius');
}

section('the verifier confirms a behavior a **Fix:** line prescribes, and its one other write is a temporary probe');
// develop's fixer builds the **Fix:** line as written, so an unconfirmed flag or API behavior reaches code as fact.
{
  const { prompt } = await run({}, {
    'review': found(1),
    'verify': { wrote_file: true, verdicts: [keep('u1-1')] },
  });
  const v = prompt('verify').replace(/\s+/g, ' ');
  ok(/\n6\. When a \*\*Fix:\*\* line prescribes a command, flag, or library, tool or API behavior/.test(prompt('verify')) && v.includes("When a **Fix:** line prescribes a command, flag, or library, tool or API behavior the repo does not already use the same way, confirm that behavior against the dependency's own docs or source, or a probe in a temporary directory outside the repo, before step 9 writes it. Never prescribe a behavior you did not confirm."),
    'step 6 holds the prescription check');
  ok(v.includes('- its **Fix:** line rests on a behavior step 6 left unconfirmed -> NEEDS_USER (its **Options:** line names that behavior and the check that would settle it) - otherwise -> ACTIONABLE'),
    'a fix that rests on an unconfirmable behavior routes to NEEDS_USER, in the ROUTING row ahead of ACTIONABLE');
  // Verifiers run concurrently, so two probes in one shared directory would overwrite each other.
  ok(v.includes('you write exactly one inventory file and nothing else, except a probe that confirms a **Fix:** line (PROCEDURE step 6).'),
    'the write sentence names the probe and the step that makes it');
  ok(v.includes('Make that probe in a fresh directory you create for it alone (such as `mktemp -d`), outside the target repo and the run-state dir E:/r/runs/t, and remove that directory before you return. Output: each behavior a draft **Fix:** line rests on, confirmed or unconfirmed.'),
    'step 6 names the probe, its fresh temporary directory and its removal');
}

section('each issue entry carries the evidence the verifier confirmed');
// The probe directory is removed before the verifier returns, so the entry is the only place its evidence survives.
{
  const { prompt } = await run({}, {
    'review': found(1),
    'verify': { wrote_file: true, verdicts: [keep('u1-1')] },
  });
  ok(prompt('verify').includes("\n**What:** <detail — what's wrong and why it matters in production>\n**Evidence:** <what you confirmed: the triggering input, the probe command and its output, or the cited document>\n**Fix:** "),
    'the template puts an evidence line between What and Fix');
}

section('each entry records the lens that found it, and only when the lenses are set');
// A lens id is the only trace of which brief raised a finding once the verifier folds candidates.
{
  const LENS_LINE = '\n- category: <category>\n- lens: <the lens id, without brackets, of the review file that holds the kept candidate>\n- size:';
  const FOLD = "A fold across lenses lists each folded candidate's lens id on its `- lens:` line, comma-separated.";
  const two = await run({ units: [{ ...UNIT, lens: [DESTRUCT, FLOW] }] }, {
    'review': found(1),
    'verify': { wrote_file: true, verdicts: [keep('u1-a1'), keep('u1-b1')] },
  });
  ok(two.prompt('verify').includes(LENS_LINE), 'two set lenses: the template takes the lens id of the kept candidate\'s review file');
  ok(two.prompt('verify').includes(', and its [lens] is the lens of every candidate it holds:'), 'and each file\'s lens tag is the lens of its candidates');
  ok(two.prompt('verify').includes(FOLD), 'and a fold across lenses lists each lens id');

  const one = await run({ lens: DESTRUCT }, {
    'review': found(1),
    'verify': { wrote_file: true, verdicts: [keep('u1-1')] },
  });
  ok(one.prompt('verify').includes('\n- category: <category>\n- lens: destructive\n- size:'), 'one set lens: the template names its id');
  ok(!one.prompt('verify').includes(FOLD), 'and carries no fold rule, since one lens cannot fold across lenses');
  ok(one.prompt('verify').includes(`  - ${REVIEWS}/u1-destructive.md (u1-1 to u1-1)`), 'and lists its one file with no lens tag');

  const unset = await run({}, {
    'review': found(1),
    'verify': { wrote_file: true, verdicts: [keep('u1-1')] },
  });
  ok(!unset.prompt('verify').includes('- lens:'), 'unset lenses: the template has no lens line, since the default id means nothing');
}

section('the verifier writes a fix-mode PLAN block, and its own template parses as one');
// The issue file IS the plan file develop consumes through tools/plan-block.mjs, so the `## Plan:`
// header, its mode/gate/status preamble and every entry's `- status: open` are contract. The unit id is
// PATH-SHAPED on purpose: gen-units mints `workflows/audit#p1`, which plan-block rejects as a block id —
// only unitSlug(unit.id) is legal there, and an already-kebab unit id would sidestep the entire question.
{
  const PATH_UNIT = { id: 'workflows/audit#p1', hash: 'h', files: [{ path: 'a.js', loc: 10 }] };
  const { prompt } = await run({ units: [PATH_UNIT] }, {
    'review': found(1),
    'verify': { wrote_file: true, verdicts: [keep('workflows-audit-p1-1')] },
  });
  const v = prompt('verify');
  ok(v.includes('## Plan: workflows-audit-p1 - review findings'), 'the block id is unitSlug(unit.id), not the path-shaped unit id');
  ok(v.includes('\nmode: fix\ngate: green\nstatus: todo\n'), 'the preamble declares the fix mode, its only legal gate, and todo');
  ok(v.includes('\n- status: open\n'), 'every entry carries the status the fix bus reads');
  ok(v.includes(`unit: ${PATH_UNIT.id}\nhash: h\nreviewed: true`), 'the frontmatter stamp gen-units resumes on is unchanged');
  ok(prompt('review').includes(`WRITE E:/r/runs/t/launch-1/reviews/workflows_audit_p1-lens1.md (`), 'the review file name is fileSafe(unit.id) and the lens id');

  // A fixture assembled from the prompt's OWN template: the parenthetical instruction dropped, every
  // <placeholder> filled. Asserting the template's lines proves the words; parsing it proves the format.
  const FILL = {
    id: 'workflows-audit-p1-1', status: 'open', file: 'a.js:1', loc: '10',
    severity: 'high', category: 'correctness', size: 'small', decision: 'ACTIONABLE',
  };
  const fixture = v.split('\n-----\n')[1].split('\n')
    .filter((l) => !l.startsWith('(for EACH'))
    .map((l) => {
      const hit = l.match(/^- ([a-z_]+): /);
      if (hit) return `- ${hit[1]}: ${FILL[hit[1]]}`;
      return l.replace('### [<finding_id>] <title>', '### [workflows-audit-p1-1] T');
    })
    .join('\n');
  const unfilled = fixture.split('\n').filter((l) => l.includes('undefined'));
  ok(!unfilled.length, `every templated key has a fixture value${unfilled.length ? ` — ${unfilled.join(' | ')}` : ''}`);

  const blocks = validate(parseBlocks(fixture), 'verifier template');
  const list = JSON.parse(emitList(blocks, 'verifier template', parseFileKeys(fixture)));
  eq(list.blocks.length, 1, 'one block — the frontmatter above it is skipped, not read as file keys');
  eq(list.blocks[0].id, 'workflows-audit-p1', 'listed under the slug id');
  eq(list.blocks[0].mode, 'fix', 'mode fix');
  eq(list.blocks[0].gate, 'green', 'gate green, read from the preamble');
  eq(list.blocks[0].status, 'todo', 'status todo');
  eq(blocks[0].issues.length, 1, 'the entry parses as a fix-mode issue');
  eq(blocks[0].issues[0].values.status, 'open', 'and carries status open');
  eq(blocks[0].issues[0].values.file, 'a.js:1', 'the file:line value survives its own colon');

  // The verifier closes the file with its rejections, which the fix bus must read as body, not entries.
  const REJECTED = '\n\n## Rejected\n\nworkflows-audit-p1-2 [a.js:3] A title: a.js:5\nworkflows-audit-p1-3 [a.js:1] T again: workflows-audit-p1-1\n';
  const rejectedBlocks = validate(parseBlocks(fixture + REJECTED), 'verifier template + rejected');
  const lastRun = (bs) => JSON.stringify(bs[0].issues.at(-1).keys);
  eq(rejectedBlocks[0].issues.map((i) => i.id).join(), blocks[0].issues.map((i) => i.id).join(), 'a trailing ## Rejected section adds no entry');
  eq(lastRun(rejectedBlocks), lastRun(blocks), 'and leaves the last entry\'s - key run unchanged');
  eq(emitList(rejectedBlocks, 'verifier template + rejected', parseFileKeys(fixture + REJECTED)), emitList(blocks, 'verifier template + rejected', parseFileKeys(fixture)), '--list accepts it and lists the same block');
}

section('a verifier with zero kept verdicts writes the clean-marker bytes, never a plan header');
// A `## Plan:` block with no entries fails `plan-block --list`, and a file with no
// gate throws in plan-block — so the all-REJECTED case must land on the clean marker instead.
{
  const CLEAN_MARKER = '---\nunit: u1\nhash: h\nreviewed: true\n---\n# Review: u1\n\nNo issues found.\n-----';
  const { prompt } = await run({}, {
    'review': found(1),
    'verify': { wrote_file: true, verdicts: [keep('u1-1', { is_real: false, decision: 'REJECT' })] },
  });
  ok(prompt('review').includes(CLEAN_MARKER), 'the reviewer\'s clean-marker instruction is byte-for-byte unchanged');
  const v = prompt('verify');
  ok(v.includes('write NO `## Plan:` header at all'), 'the verifier is told the zero-verdict file is not a plan');
  ok(v.includes('then `# Review: u1`, then the single line "No issues found."'), 'and is given the clean-marker bytes verbatim');
}

section('the verifier writes each rejection with the finding and what refutes it, and routes an unsettled finding to the user');
// The inventory is closed after review, so a wrongly refuted defect is otherwise lost with no record of what it was or why.
{
  const { prompt } = await run({}, {
    'review': found(1),
    'verify': { wrote_file: true, verdicts: [keep('u1-1')] },
  });
  const v = prompt('verify').replace(/\s+/g, ' ');
  ok(v.includes("When you reject at least one candidate, end the file with a `## Rejected` heading and one line per rejection, in the inventory and in the clean marker alike: `<finding_id> [<its file:line>] <its title>: <the file:line that refutes it, the id it duplicates, scope-creep, or below-floor>`. When you reject none, write no `## Rejected` heading."), 'every rejection names the finding\'s id, file:line and title and what refutes it, in the file format');
  ok(v.includes("7. Before routing a finding that reverses a documented design choice, check the gotchas in the CLAUDE.md nearest the unit's files. Output: the gotcha that bears on it, or none. 8. Route each finding by ROUTING."), 'the design-choice check is the step before routing');
  const r = prompt('review').replace(/\s+/g, ' ');
  ok(r.includes('FILES TO REVIEW (read each one in full, in as many reads as its length needs. The token target never shortens that read):'), 'the reviewer reads each listed file in full, whatever the token target');
  for (const [role, text] of [['review', r], ['verify', v]]) {
    ok(text.includes('BE TOKEN-ECONOMICAL (target ~250k tokens for your entire turn): review and report ONLY the files your task names. The target limits your reads of files beyond those: read them only by targeted search or short reads, and only to confirm or reject a candidate in your task\'s files'),
      `the ${role} token line covers the entire turn and limits only the reads beyond the task's files`);
  }
  ok(v.includes('A candidate the code leaves unsettled keeps is_real=true, and ROUTING sends it to NEEDS_USER.')
    && v.includes('- scope == scope-creep -> REJECT (do not pursue) - the code neither confirms nor refutes it -> NEEDS_USER with is_real=true, never REJECT (its **Options:** line names the check that would settle it) - architectural == true'),
  'an unsettled finding goes to the user, never to REJECT, in the ROUTING row after scope-creep');
  ok(v.includes('then the single line "No issues found." When you reject at least one candidate, end the file with a `## Rejected` heading and one line per rejection, in the inventory and in the clean marker alike:'), 'the clean marker allows the rejections after its line');
}

section('the clean-marker rule is relative to the severity floor');
// A reviewer returning only sub-floor findings would otherwise write no marker and get no verifier, so
// every resume re-reviews the unit at full cost.
{
  const { prompt } = await run({ reviewSeverity: 'high' }, { 'review': NO_FINDINGS });
  const r = prompt('review');
  ok(r.includes('if AND ONLY IF you find ZERO high+ findings'), 'the marker condition names the floor');
  ok(r.includes('If you report ANY high+ finding, write NO marker'), 'and so does the no-marker condition');
}

section('the verifier rejects a candidate its review file grades below the floor');
// The harness never sees a reviewer's grades, so the floor the harness once applied is the verifier's routing rule.
{
  const VERIFY = { 'review': found(1), 'verify': { wrote_file: true, verdicts: [keep('u1-1')] } };
  const def = await run({}, VERIFY);
  ok(def.prompt('verify').includes('\n  - is_real == false -> REJECT\n  - its review file grades it below medium -> REJECT (below-floor)\n  - scope == scope-creep'), 'the default floor is a routing line right after is_real');
  const high = await run({ reviewSeverity: 'high' }, VERIFY);
  ok(high.prompt('verify').includes('  - its review file grades it below high -> REJECT (below-floor)'), 'and names the configured floor');
}

section('reviewer and verifier grade by impact, never by fix size');
// An unanchored scale lets a crash be graded below the floor, and the verifier rejects a sub-floor grade.
{
  const SCALE = [
    'When two grades fit, take the higher.',
    'critical - loses or corrupts data, opens a security hole, or breaks the main path on every input.',
    'high - crashes or gives wrong output on an input the code accepts.',
    'medium - a real defect with a bounded impact',
    'low - a real defect with no effect on any input the code accepts today.',
  ];
  const { prompt } = await run({}, {
    'review': found(1),
    'verify': { wrote_file: true, verdicts: [keep('u1-1')] },
  });
  for (const role of ['review', 'verify']) {
    const text = prompt(role).replace(/\s+/g, ' ');
    for (const line of SCALE) ok(text.includes(line), `the ${role} prompt defines the grade: ${line}`);
    ok(!text.includes('is high or critical'), `the ${role} prompt maps no case to two grades`);
  }
}

section('a unit whose agent call throws lands in failed at the stage that threw, and never reads as reviewed');
// The runtime throws from agent() once the token target is spent, and a pipeline drops the item of a stage that
// throws, so the unit was in no count, no log line and no failed entry.
{
  const spent = () => { throw new Error('token target reached'); };
  const { out, logs } = await run({ units: ['u1', 'u2', 'u3'].map((id) => ({ ...UNIT, id })) }, {
    'review:u1': CLEAN, 'review:u2': found(1), 'review:u3': spent, 'verify:u2': spent,
  });
  eq(JSON.stringify(out.failed), JSON.stringify([{ id: 'u2', stage: 'verify' }, { id: 'u3', stage: 'review', lens: 'lens1' }]),
    'failed holds the thrown verifier and the thrown reviewer, each in the row shape of its dead twin');
  eq(out.unitsReviewed, 1, 'only the clean unit counts as reviewed');
  for (const [id, stage] of [['u2', 'verify'], ['u3', 'review']]) {
    ok(logs.some((l) => l.includes(`⚠ ${id}: its ${stage} agent call threw`) && l.includes('Re-review this unit')), `the log names ${id}, its ${stage} stage and the re-review`);
  }
  ok(!logs.some((l) => /u1: its/.test(l)), 'and names no thrown call for the clean unit');
  ok(out.nextStep.startsWith('1. First re-review u2, u3:'), `nextStep leads with the re-review: ${out.nextStep.slice(0, 60)}`);
}
{
  const { out } = await run({ units: [{ ...UNIT, id: 'constructor', lens: [DESTRUCT, FLOW] }] }, {
    'review:constructor/destructive': null,
    'review:constructor/control-flow': () => { throw new Error('token target reached'); },
  });
  eq(JSON.stringify(out.failed), JSON.stringify([{ id: 'constructor', stage: 'review', lens: 'destructive' }, { id: 'constructor', stage: 'review', lens: 'control-flow' }]),
    'a thrown later lens is named beside the dead one, for a unit id named like an Object member too');
}

section('a unit the reviewer could not read throws before any agent, naming its place, its id and the shape');
{
  const SHAPE = 'gen-units.mjs prints each unit as { id, hash, files: [{ path, loc }] }.';
  const cases = [
    ['path strings', { ...UNIT, files: ['a.js', 'b.js'] }, 'args.units[1].files must be a non-empty array of { path, loc } entries', '["a.js","b.js"]', 'The unit\'s id is "u1".'],
    ['no files', { id: 'u2', hash: 'h' }, 'args.units[1].files must be', 'got undefined.', 'The unit\'s id is "u2".'],
    ['an empty files', { ...UNIT, files: [] }, 'args.units[1].files must be', 'got [].', 'The unit\'s id is "u1".'],
    ['a blank path', { ...UNIT, files: [{ path: ' ', loc: 1 }] }, 'args.units[1].files must be', '[{"path":" ","loc":1}]', 'The unit\'s id is "u1".'],
    ['a null file', { ...UNIT, files: [null] }, 'args.units[1].files must be', 'got [null].', 'The unit\'s id is "u1".'],
    ['no id', { hash: 'h', files: UNIT.files }, 'args.units[1].id must be a string with text', 'got undefined.', SHAPE],
    ['a null unit', null, 'args.units[1] must be an object', 'got null.', SHAPE],
  ];
  for (const [what, unit, ...pieces] of cases) {
    const args = { ...baseArgs, units: [{ ...UNIT, id: 'first' }, unit] };
    const msg = await throwsWith(ENGINE, { args, respond: { review: CLEAN } });
    ok(msg.startsWith('Invalid arg: ') && msg.includes(SHAPE) && pieces.every((p) => msg.includes(p)), `${what} throws: ${msg}`);
    eq((await runTrace(ENGINE, { args, respond: { review: CLEAN } })).calls.length, 0, `${what}: no agent runs`);
  }
  const { hash: _, ...noHash } = UNIT;
  eq((await run({ units: [noHash] }, { review: CLEAN })).out.unitsReviewed, 1, 'a unit with no hash still runs, since a resume reviews it again');
  const { prompt } = await run({ units: [{ ...UNIT, files: [{ path: 'a.js' }, { path: 'b.js', loc: 0 }] }] }, { review: found(1), verify: { wrote_file: true, verdicts: [keep('u1-1')] } });
  for (const role of ['review', 'verify']) ok(prompt(role).includes('\n  - a.js\n  - b.js (0 LOC)\n'), `the ${role} prompt lists a file with no loc by its path alone`);
  const LEAVE_OUT = '\nLeave the `- loc:` line out of an entry whose file UNIT FILES lists with no LOC.\n';
  ok(prompt('verify').includes(LEAVE_OUT), 'the verifier leaves the loc line out for a file with no loc');
  const { prompt: allLoc } = await run({}, { review: found(1), verify: { wrote_file: true, verdicts: [keep('u1-1')] } });
  ok(!allLoc('verify').includes(LEAVE_OUT), 'a unit whose files all have a loc gets no such sentence');
}

section('a lens the engine cannot read throws before any agent, and an unset lens stays unset');
{
  const HINT = 'Every lens field is optional, and `mandate` holds what the lens hunts.';
  const FIELDS = 'must be an object whose keys are all among id, mandate, criteria, categories, findingNoun, matters';
  const cases = [
    ['a string', 'data loss on a failed write', `args.lens ${FIELDS}; got "data loss on a failed write".`],
    ['an empty string', '', `args.lens ${FIELDS}; got "".`],
    ['an array of strings', ['data loss', 'concurrency'], `args.lens[0] ${FIELDS}; got "data loss".`],
    ['a focus key', { id: 'data-loss', focus: 'data loss' }, `args.lens ${FIELDS}; got {"id":"data-loss","focus":"data loss"}.`],
    ['a null entry', [DESTRUCT, null], `args.lens[1] ${FIELDS}; got null.`],
    ['a string categories', { categories: 'data-loss' }, 'args.lens.categories must be an array of strings, each with text; got "data-loss".'],
    ['a blank mandate', [{ mandate: ' ' }], 'args.lens[0].mandate must be a string with text; got " ".'],
    ['a numeric matters', { matters: 3 }, 'args.lens.matters must be a string; got 3.'],
  ];
  for (const [what, lens, text] of cases) {
    for (const [where, args] of [['args.lens', { ...baseArgs, units: [UNIT], lens }], ['a unit.lens', { ...baseArgs, units: [{ ...UNIT, lens }] }]]) {
      const msg = await throwsWith(ENGINE, { args, respond: { review: CLEAN } });
      const expected = where === 'args.lens' ? `Invalid arg: ${text} ${HINT}` : `Invalid arg: ${text.replace('args.lens', 'args.units[0].lens')} The unit's id is "u1". ${HINT}`;
      eq(msg, expected, `${what} in ${where} throws`);
      eq((await runTrace(ENGINE, { args, respond: { review: CLEAN } })).calls.length, 0, `${what} in ${where}: no agent runs`);
    }
  }
  for (const lens of [null, [], {}, [{}], { ...DESTRUCT, matters: '' }, { ...DESTRUCT, categories: [] }, { id: 'a', criteria: null }]) {
    eq(await throwsWith(ENGINE, { args: { ...baseArgs, units: [{ ...UNIT, lens }], lens }, respond: { review: CLEAN } }), '', `lens ${JSON.stringify(lens)} is legal`);
  }
}

section('a state folder with an apostrophe reaches each hand-back command quoted for the shell');
{
  const stateDir = "E:/O'Brien/t";
  const { out } = await run({ stateDir, launchDir: `${stateDir}/launch-1` }, { review: null });
  const quoted = "'E:/O'\\''Brien/t'";
  ok(out.nextStep.includes(`node <launch.mjs> reserve ${quoted} --keep issues`), 'the reserve command');
  ok(out.nextStep.includes("--issues-dir 'E:/O'\\''Brien/t/issues', then pass"), 'the gen-units resume flag');
  ok(out.nextStep.includes(`--reserve ${quoted}\` prints`), 'and the develop args command');
}

section('an unknown reviewSeverity throws instead of disabling the floor');
// A plain-object lookup resolves an inherited name to a value that no comparison drops, so each one needs its own case.
{
  for (const bad of ['Medium', 'constructor', 'toString', '__proto__']) {
    const msg = await throwsWith(ENGINE, { args: { ...baseArgs, units: [UNIT], reviewSeverity: bad }, respond: {} });
    ok(msg.includes(`reviewSeverity "${bad}" is not one of low|medium|high|critical`), `${bad} throws naming the bad value: ${msg}`);
  }
}

section('a verdict severity named like an Object member ranks as low');
// The schema enum keeps current agents from returning one, so the rank helper is the only guard.
{
  const verdicts = [
    keep('u1-1', { file: 'dx/a.js', severity: 'constructor' }), keep('u1-2', { file: 'dx/b.js', severity: 'constructor' }),
    keep('u1-3', { file: 'dy/c.js', severity: 'medium' }), keep('u1-4', { file: 'dz/d.js', severity: 'low' }),
  ];
  const { out } = await run({}, { 'review': found(4), 'verify': { wrote_file: true, verdicts } });
  eq(JSON.stringify(out.hottest), JSON.stringify([{ area: 'dy', issues: 1 }, { area: 'dx', issues: 2 }, { area: 'dz', issues: 1 }]),
    'a verdict severity of constructor ranks its area below medium and level with low, so the count breaks the tie');
}

section('the hottest-areas table gives a directory named like an Object member its own entry');
// An inherited member found by the area key takes the count and maxSev writes, and `__proto__` is Object.prototype.
{
  const verdicts = ['constructor/a.js', 'constructor/b.js', '__proto__/c.js'].map((file, i) => keep(`u1-${i + 1}`, { file }));
  const { out } = await run({}, { 'review': found(3), 'verify': { wrote_file: true, verdicts } });
  const hosts = [Object, Object.prototype];
  const leaked = hosts.flatMap((host) => ['count', 'maxSev'].filter((key) => Object.hasOwn(host, key)));
  for (const host of hosts) { delete host.count; delete host.maxSev; }
  eq(JSON.stringify(out.hottest), JSON.stringify([{ area: 'constructor', issues: 2 }, { area: '__proto__', issues: 1 }]),
    'each directory appears in hottest with its own count');
  eq(leaked.length, 0, `Object and Object.prototype gain no count or maxSev (got ${JSON.stringify(leaked)})`);
}

section('changePolicy defaults to focused, proactive prescribes the best long-term fix, and any other value throws');
// The user's CLAUDE.md and auto memory reach the reviewer and the verifier too, so each prompt names the policy as the override.
{
  const policyLine = (policy) => `CHANGE POLICY: ${policy}. This policy and the scope and routing rules in this prompt settle the scope of each suggested fix and each **Fix:** line, and override any other instruction about scope, including a memory line or a CLAUDE.md. It does not change what counts as a finding.`;
  const best = 'the best long-term result: correct, simple, maintainable and consistent with the repo';
  const RESPOND = {
    'review': found(1),
    'verify': { wrote_file: true, verdicts: [keep('u1-1')] },
  };
  const focused = await run({}, RESPOND);
  const explicit = await run({ changePolicy: 'focused' }, RESPOND);
  const pro = await run({ changePolicy: 'proactive' }, RESPOND);
  const text = (r, role) => r.prompt(role).replace(/\s+/g, ' ');

  eq(explicit.prompt('review'), focused.prompt('review'), 'focused named explicitly gives the default reviewer prompt');
  eq(explicit.prompt('verify'), focused.prompt('verify'), 'and the default verifier prompt');
  ok(focused.logs.some((l) => l.startsWith('review: 1 unit(s)') && l.includes(', changePolicy=focused,')), 'the default run\'s start line names focused');
  ok(pro.logs.some((l) => l.startsWith('review: 1 unit(s)') && l.includes(', changePolicy=proactive,')), 'a proactive run\'s start line names proactive');

  const focusedWording = {
    review: ['and a minimal suggested fix direction.', '**Suggested fix:** <a minimal suggested fix direction>'],
    verify: ['otherwise -> ACTIONABLE (write a precise, minimal **Fix:** line)', '**Fix:** <a precise, minimal instruction for the fixer> (ACTIONABLE;'],
  };
  const proWording = {
    review: [`and a suggested fix direction with ${best}.`, `**Suggested fix:** <a suggested fix direction with ${best}>`],
    verify: [`otherwise -> ACTIONABLE (write a precise **Fix:** line that prescribes the fix with ${best})`,
      `**Fix:** <a precise instruction for the fixer that prescribes the fix with ${best}> (ACTIONABLE;`],
  };
  // Neither policy touches the rules on what counts as a finding, which files a Fix line must cover or where a finding routes.
  const keptRules = {
    review: ['- Stay INSIDE this unit\'s files.', 'Report DEFECTS, not redesigns. No speculative rewrites, no gold-plating, no scope creep.'],
    verify: ['- scope == scope-creep -> REJECT (do not pursue)',
      '- size == large OR blast_radius == cross-cutting -> DEFER (too big for an autonomous batch)',
      'The **Fix:** line covers every file, string or path its **What:** names as wrong, and never tells the fixer to leave one of them unchanged.'],
  };
  for (const role of ['review', 'verify']) {
    const s = text(focused, role);
    const p = text(pro, role);
    ok(s.includes(policyLine('focused')) && !s.includes(policyLine('proactive')), `focused ${role}: the prompt names the policy and its override`);
    ok(p.includes(policyLine('proactive')) && !p.includes(policyLine('focused')), `proactive ${role}: the prompt names the policy and its override`);
    for (const w of focusedWording[role]) ok(s.includes(w) && !p.includes(w), `${role}: the focused wording "${w}" is only in the focused prompt`);
    for (const w of proWording[role]) ok(p.includes(w) && !s.includes(w), `${role}: the proactive wording "${w.slice(0, 60)}" is only in the proactive prompt`);
    ok(!s.includes('best long-term'), `focused ${role}: no proactive text`);
    ok(!p.includes('minimal'), `proactive ${role}: no "minimal" in the prompt`);
    for (const w of keptRules[role]) ok(s.includes(w) && p.includes(w), `${role}: the rule "${w.slice(0, 50)}" stays under both policies`);
  }

  for (const bad of ['lenient', 'Focused', '']) {
    const msg = await throwsWith(ENGINE, { args: { ...baseArgs, units: [UNIT], changePolicy: bad }, respond: {} });
    ok(msg.startsWith('Invalid args.changePolicy: it must be one of focused, proactive') && msg.includes(JSON.stringify(bad)),
      `changePolicy ${JSON.stringify(bad)} throws naming the value: ${msg.slice(0, 90)}`);
    ok(!msg.includes('now named focused'), `changePolicy ${JSON.stringify(bad)} carries no rename sentence`);
  }

  const retired = await throwsWith(ENGINE, { args: { ...baseArgs, units: [UNIT], changePolicy: 'strict' }, respond: {} });
  ok(retired.startsWith('Invalid args.changePolicy: it must be one of focused, proactive; got "strict".')
    && retired.includes('The policy strict is now named focused, so pass "focused" instead.'),
  `changePolicy "strict" throws the rename message: ${retired.slice(0, 160)}`);
}

section('conventionFiles reach the reviewer and the verifier, and a bad value throws');
// The distilled conventions text is an index, so each agent reads the project's own instruction files in full.
{
  const HEAD = "CONVENTION FILES (the project's own rules, which the CONVENTIONS text above indexes. Read each one in full, whatever the token target below):";
  const none = await run({}, { 'review': found(1), 'verify': { wrote_file: true, verdicts: [keep('u1-1')] } });
  ok(!none.prompt('review').includes('CONVENTION FILES') && !none.prompt('verify').includes('CONVENTION FILES'), 'without the arg, no prompt carries the section');

  const set = await run({ conventionFiles: [' CLAUDE.md', 'src\\CLAUDE.md', ' E:/home/.claude/CLAUDE.md '] }, { 'review': found(1), 'verify': { wrote_file: true, verdicts: [keep('u1-1')] } });
  for (const role of ['review', 'verify']) {
    ok(set.prompt(role).includes(`${HEAD}\n  - E:/repo/CLAUDE.md\n  - E:/repo/src/CLAUDE.md\n  - E:/home/.claude/CLAUDE.md\nGATES`),
      `the ${role} prompt lists each file trimmed, a relative one resolved against target.repo`);
  }

  for (const bad of ['CLAUDE.md', [''], ['CLAUDE.md', 3], {}]) {
    const msg = await throwsWith(ENGINE, { args: { ...baseArgs, units: [UNIT], conventionFiles: bad }, respond: {} });
    ok(msg.startsWith('Invalid args.conventionFiles: it must be an array of file paths') && msg.includes(JSON.stringify(bad)),
      `conventionFiles ${JSON.stringify(bad)} throws naming the value: ${msg.slice(0, 120)}`);
  }
}

section('run-state inside the target repo draws a warning, whatever case a drive or UNC path spells the repo in');
// The issue files hold each finding's detail, so run-state in the repo's tree is in the blind reviewer's reach.
{
  const CASES = [
    ['E:/repo', 'E:/repo/runs/t', 1, 'a folder inside the repo'],
    ['E:/repo', 'E:\\repo\\', 1, 'the repo root itself, in backslashes with a trailing slash'],
    ['E:/repo', 'e:/REPO/runs/t', 1, 'a drive path in another case'],
    ['//server/share/repo', '//SERVER/share/Repo/runs/t', 1, 'a UNC path in another case'],
    ['/srv/repo', '/srv/REPO/runs/t', 0, 'a POSIX path in another case, so a macOS spelling draws no warning'],
    ['E:/repo', 'E:/repo-state/t', 0, 'a folder beside the repo whose name extends the repo\'s'],
    ['E:/repo', 'E:/r/runs/t', 0, 'a folder outside the repo'],
  ];
  for (const [repo, stateDir, warns, what] of CASES) {
    const { logs } = await run({ target: { repo }, stateDir, launchDir: `${stateDir.replace(/[\\/]+$/, '')}/launch-1` }, { 'review': NO_FINDINGS });
    eq(logs.filter((l) => l.includes('INSIDE the target repo')).length, warns, `${what} warns ${warns} time(s)`);
  }
}

section('long unit ids sharing a 60-char prefix get distinct plan ids; short ids are unchanged');
{
  const prefix = 'src/' + 'a'.repeat(60);
  const units = [
    { id: `${prefix}#1`, hash: 'h1', files: [{ path: 'a.js', loc: 10 }] },
    { id: `${prefix}#2`, hash: 'h2', files: [{ path: 'a.js', loc: 10 }] },
  ];
  const { byLabel } = await run({ units }, {
    'review': found(1),
    'verify': { wrote_file: true, verdicts: [] },
  });
  const ids = byLabel('verify').map((c) => c.prompt.match(/## Plan: (\S+) - review findings/)?.[1]);
  eq(ids.length, 2, 'both units verified');
  ok(ids[0] && ids[1] && ids[0] !== ids[1], `distinct plan ids: ${ids.join(' | ')}`);
  ok(ids.every((id) => id.length <= 60 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)), 'each stays a legal kebab id of at most 60 chars');
}

section('two unit ids that map to one issue file throw before any reviewer spawns');
{
  const units = [{ ...UNIT, id: 'src/foo-bar' }, { ...UNIT, id: 'src/foo_bar' }];
  const { terminal, calls } = await runTrace(ENGINE, { args: { ...baseArgs, units }, respond: {} });
  eq(terminal.kind, 'throw', 'the run throws');
  ok(terminal.message.includes('"src/foo-bar" and "src/foo_bar" both map to issue file src_foo_bar.md'), `names both ids and the file: ${terminal.message}`);
  eq(calls.length, 0, 'no agent spawned');
}

// The 'required args throw rather than silently defaulting' section (runId, root, target.repo, units)
// moved to required-args.test.mjs, which sweeps the same keys across EVERY engine — the axis this defect
// class actually travels on.

section('a mis-copied verdict id is logged and recorded, not silently dropped from the totals');
// The issue file still holds the finding, but the returned totals the operator triages from do not.
{
  const { out, logs } = await run({}, {
    'review': found(2),
    'verify': { wrote_file: true, verdicts: [keep('u1-1'), keep('u-2')] },
  });
  ok(logs.some((l) => /⚠ u1: verifier verdicts do not cover the findings \(unmatched: u-2, no usable verdict: u1-2\) — the returned totals are incomplete; read E:\/r\/runs\/t\/issues\/u1\.md/.test(l)),
    'the gap is logged with both id lists and the issue file');
  eq(JSON.stringify(out.failed), JSON.stringify([{ id: 'u1', stage: 'verify', unmatched: ['u-2'], unverdicted: ['u1-2'] }]), 'and recorded in failed');
  eq(out.unitsReviewed, 0, 'so the unit is not counted as fully reviewed');

  // A repeated id is a miscopy of another: counted twice, it inflated the totals.
  const { out: twice } = await run({}, {
    'review': found(2),
    'verify': { wrote_file: true, verdicts: [keep('u1-1'), keep('u1-1')] },
  });
  eq(JSON.stringify(twice.failed), JSON.stringify([{ id: 'u1', stage: 'verify', unmatched: ['u1-1'], unverdicted: ['u1-2'] }]), 'a repeated verdict id is unmatched');
  eq(twice.inventory.total, 1, 'and counted once');

  const { out: full } = await run({}, {
    'review': found(1),
    'verify': { wrote_file: true, verdicts: [keep('u1-1')] },
  });
  eq(JSON.stringify(full.failed), '[]', 'full coverage records nothing');
}

section('a defects verdict that says not real with a decision other than REJECT is unverdicted, never counted as rejected');
// The issue file may hold the entry as ACTIONABLE, and develop builds from that file.
{
  for (const decision of ['ACTIONABLE', 'NEEDS_USER', 'DEFER']) {
    const { out, logs } = await run({}, {
      'review': found(2),
      'verify': { wrote_file: true, verdicts: [keep('u1-1'), keep('u1-2', { is_real: false, decision })] },
    });
    eq(JSON.stringify(out.failed), JSON.stringify([{ id: 'u1', stage: 'verify', unmatched: [], unverdicted: ['u1-2'] }]), `${decision}: the finding is unverdicted`);
    eq(out.inventory.total, 1, `${decision}: and in no total`);
    ok(logs.some((l) => l.includes('⚠ u1: the verifier\'s verdict for u1-2 returned is_real false with a decision other than REJECT, which contradicts itself') && l.includes('issues/u1.md')),
      `${decision}: the log names the finding, the contradiction and the file`);
    ok(logs.some((l) => l.includes('1 actionable') && l.includes('0 rejected')), `${decision}: and the unit line counts no rejection`);
    ok(out.nextStep.startsWith('1. Count the findings of u1 from their issue files'), `${decision}: nextStep sends the operator to the issue file`);
    ok(out.nextStep.includes('leave those findings out. Before triage, check u1-2 against the code, since the verifier called each one not real under a decision other than REJECT and its entry may read ACTIONABLE. Set the entry\'s decision to SKIP when the defect is not real.\n2. Present the inventory'),
      `${decision}: and has the operator settle the contradicted finding before triage: ${out.nextStep.slice(0, 600)}`);
  }

  // A re-review rewrites the issue file, so a unit that needs one sends no finding of it to a check.
  const { out: unwritten } = await run({ units: [UNIT, { ...UNIT, id: 'u2' }] }, {
    'review': found(1),
    'verify:u1': { wrote_file: false, verdicts: [keep('u1-1', { is_real: false })] },
    'verify:u2': { wrote_file: true, verdicts: [keep('u2-1', { is_real: false })] },
  });
  ok(unwritten.nextStep.startsWith('1. First re-review u1:') && unwritten.nextStep.includes('Before triage, check u2-1 against the code'),
    `a contradicted finding of a unit to re-review is left to the re-review: ${unwritten.nextStep.slice(0, 900)}`);

  // A second verdict on the same finding cannot settle which half the issue file holds.
  const { out: again } = await run({}, {
    'review': found(1),
    'verify': { wrote_file: true, verdicts: [keep('u1-1', { is_real: false }), keep('u1-1')] },
  });
  eq(JSON.stringify(again.failed), JSON.stringify([{ id: 'u1', stage: 'verify', unmatched: ['u1-1'], unverdicted: ['u1-1'] }]), 'a repeated verdict after a contradicted one leaves the finding unverdicted');
  eq(again.inventory.total, 0, 'and in no total');
  const { out: rejected, logs: rejectedLogs } = await run({}, {
    'review': found(1),
    'verify': { wrote_file: true, verdicts: [keep('u1-1', { is_real: false, decision: 'REJECT' })] },
  });
  eq(JSON.stringify(rejected.failed), '[]', 'is_real false with REJECT is no contradiction');
  ok(rejectedLogs.some((l) => l.includes('1 rejected')), 'and counts as rejected');
}

section('a clean reviewer that did not attest its marker is recorded in failed');
// Unrecorded, the unit counted as reviewed while a prior run's issue file stayed in issues/ as current.
{
  const { out } = await run({}, { 'review': NO_FINDINGS });
  eq(JSON.stringify(out.failed), JSON.stringify([{ id: 'u1', stage: 'review', marker: false }]), 'the unattested marker is in failed');
  eq(out.unitsReviewed, 0, 'and the unit is not counted as reviewed');

  const { out: marked } = await run({}, { 'review': CLEAN });
  eq(JSON.stringify(marked.failed), '[]', 'an attested marker records nothing');
  eq(marked.unitsReviewed, 1, 'and counts the unit');
}

section('the reviewer count check, its marker claim and the verifier file check count only the literal true');
// The schemas type each wrote flag as a boolean. The clean path's marker read takes any truthy value, so no row reads it.
{
  const MARKER_CLAIM = 'also says it wrote the clean marker';
  const textFile = await run({}, { 'review': { finding_count: 2, wrote_file: 'true', wrote_clean_marker: false } });
  ok(textFile.out.failed.some((f) => f.id === 'u1' && f.stage === 'review'), `findings with the file flag as the text true are in failed at the review stage: ${JSON.stringify(textFile.out.failed)}`);
  ok(!textFile.calls.some((c) => c.label.startsWith('verify')), 'and no verifier runs');

  const textMarker = await run({}, { 'review': { finding_count: 0, wrote_file: true, wrote_clean_marker: 'yes' } });
  ok(!textMarker.logs.some((l) => l.includes(MARKER_CLAIM)), `a marker flag as the text yes is not named as a claimed marker: ${textMarker.logs.join(' | ')}`);
  const trueMarker = await run({}, { 'review': { finding_count: 0, wrote_file: true, wrote_clean_marker: true } });
  ok(trueMarker.logs.some((l) => l.includes('u1') && l.includes(MARKER_CLAIM)), 'a marker flag as true is named as a claimed marker');

  const textVerify = await run({}, { 'review': found(1), 'verify': { wrote_file: 'true', verdicts: [keep('u1-1')] } });
  ok(textVerify.out.failed.some((f) => f.id === 'u1' && f.stage === 'verify'), `a verifier file flag as the text true is in failed at the verify stage: ${JSON.stringify(textVerify.out.failed)}`);
  ok(textVerify.logs.some((l) => l.includes('u1') && l.includes('verifier did NOT confirm writing')), 'and the unconfirmed write is logged');
}

section('nextStep leads with the re-review when a failed unit has no trustworthy issue file');
// A unit in failed without `unmatched` needs a re-review, which rewrites its issue file, so a nextStep that
// opens on triage would have the operator edit a file the resume then overwrites.
{
  const { out: deadLens } = await run({ units: [{ ...UNIT, lens: [DESTRUCT, FLOW] }] }, {
    'review:u1/destructive': null,
    'review:u1/control-flow': found(1),
    'verify': { wrote_file: true, verdicts: [keep('u1-b1')] },
  });
  ok(deadLens.nextStep.startsWith('1. First re-review u1:'), `a dead lens reviewer leads with the re-review: ${deadLens.nextStep.slice(0, 80)}`);
  ok(deadLens.nextStep.includes('playbook step "Resume the review"'), 'and names the playbook step by its title');

  const { out: unattested } = await run({}, { 'review': NO_FINDINGS });
  ok(unattested.nextStep.startsWith('1. First re-review u1:'), `an unattested clean marker leads with the re-review: ${unattested.nextStep.slice(0, 80)}`);

  const { out: unmatchedOnly } = await run({}, {
    'review': found(1),
    'verify': { wrote_file: true, verdicts: [keep('u-1')] },
  });
  eq(unmatchedOnly.failed.length, 1, 'the only failed entry is the unmatched one');
  ok(unmatchedOnly.nextStep.startsWith('1. Count the findings of u1'), 'an unmatched-only failure is triaged from its issue file, not re-reviewed');
  ok(unmatchedOnly.nextStep.includes('1. Count the findings of u1 from their issue files, since those units\' verifier verdicts did not match every finding id or contradicted themselves, and the returned totals leave those findings out.\n2. Present the inventory'),
    `nextStep names the unmatched unit and sends it to its issue file: ${unmatchedOnly.nextStep.slice(0, 400)}`);

  // An unwritten issue file is re-reviewed, so the same unit's unmatched entry must not send it to triage.
  const { out: unwrittenUnmatched } = await run({}, {
    'review': found(1),
    'verify': { wrote_file: false, verdicts: [keep('u-1')] },
  });
  ok(unwrittenUnmatched.nextStep.startsWith('1. First re-review u1:'), 'an unwritten issue file leads with the re-review');
  ok(!unwrittenUnmatched.nextStep.includes('Count the findings of'), 'and is not sent to triage from that file');

  const { out: clean } = await run({}, { 'review': CLEAN });
  ok(clean.nextStep.startsWith('1. Present the inventory'), 'a clean run with an attested marker opens on the inventory');
  ok(!clean.nextStep.includes('Count the findings of'), 'a clean run names no unit to triage from its issue file');
  ok(!('phase' in clean), 'the return carries no constant phase');
}

section('nextStep carries the presentation rules the guide held');
// The playbook defers its presentation step to nextStep, so a rule missing here reaches no operator.
{
  const { out: clean } = await run({}, { 'review': CLEAN });
  ok(clean.nextStep.startsWith('1. Present the inventory'), 'a clean run opens on the inventory');
  ok(clean.nextStep.includes('totals by severity and decision'), 'the totals are broken down by severity and decision');
  ok(clean.nextStep.includes('This is a scoping conversation.'), 'the presentation is framed as a scoping conversation');

  const { out: two } = await run({ units: [UNIT, { ...UNIT, id: 'u2' }] }, { 'review': CLEAN });
  ok(two.nextStep.includes('cover only the 2 unit(s) this run reviewed'), `the counts are scoped to this run's units: ${two.nextStep.slice(0, 200)}`);
}

section('the defects nextStep numbers its steps, and sets the model, skip and gates before the build');
// A file whose entries were all triaged to SKIP still matched the build command, and a block with no model line built on the run default.
{
  const { out: clean } = await run({}, { 'review': CLEAN });
  const next = String(clean.nextStep ?? '');
  const at = (text) => next.indexOf(text);
  const steps = ['\n2. Triage by EDITING those files', '\n3. Set each issue file\'s developer model with `node <plan-edit.mjs> set <file> <block-id> model=<model>`, where `<plan-edit.mjs>` is `tools/plan-edit.mjs` of the aipg checkout or installed plugin, never of your cwd.',
    '\n4. Set `status: skip` on each issue file with no `- decision: ACTIONABLE` entry, or leave that file out of the build.',
    '\n5. Confirm the gates are green in the user\'s checkout.',
    '\n6. Build the triaged files with develop-cycle.mjs in fix mode, under this run\'s `runId` and `root`, and its `stateDir` when this run set one, so develop\'s state dir is this run\'s state dir. Launch it with the args `node <plan-edit.mjs> args <the issue files that keep an ACTIONABLE entry> --pack <target.repo> --reserve \'E:/r/runs/t\'` prints, where `--reserve` reserves develop\'s launch folder'];
  for (const s of steps) ok(at(s) > 0, `nextStep holds the step: ${s.trim().slice(0, 60)}`);
  ok(steps.every((s, i) => i === 0 || at(steps[i - 1]) < at(s)), 'in that order');
  ok(next.endsWith('\nworkflows/audit/CLAUDE.md §0 "After a defects run" holds each of these steps with its output, and the steps after the build.'), 'and ends on the guide checklist by its heading');
  ok(!next.includes('<issue files with findings>'), 'the build names only the files that keep an ACTIONABLE entry');
}

section('the verifier prompt opens with its numbered procedure in run order');
// A rule left in a paragraph between the blocks is skipped as often as it is read, such as the gotcha check before a design reversal.
{
  const { prompt } = await run({}, {
    'review': found(1),
    'verify': { wrote_file: true, verdicts: [keep('u1-1')] },
  });
  const v = prompt('verify');
  const heads = ['\nPROCEDURE - work these steps in order.', '\n1. Read each review file', '\n2. FOLD DUPLICATES', '\n3. Inspect the ACTUAL code',
    '\n4. Correct each real finding\'s severity', '\n5. Draft the **Fix:** line', '\n6. When a **Fix:** line prescribes', '\n7. Before routing', '\n8. Route each finding',
    '\n9. WRITE the INVENTORY FILE', '\n10. Return all verdicts', '\nSEVERITY - grade by impact'];
  for (const h of heads) ok(v.includes(h), `the verifier prompt holds: ${h.trim().slice(0, 50)}`);
  ok(heads.every((h, i) => i === 0 || v.indexOf(heads[i - 1]) < v.indexOf(h)), 'in run order, ahead of the blocks the steps cite');
  const flat = v.replace(/\s+/g, ' ');
  ok(flat.split('reverses a documented design choice').length === 2, 'the design-choice check appears once');
  ok(flat.split('neither confirms nor refutes').length === 2, 'the unsettled-finding rule appears once');
  ok(flat.split('end the file with a `## Rejected` heading').length === 2, 'the Rejected format appears once');
}

await pinRoleMaps({
  engine: ENGINE, name: 'review', defaults: { review: 'opus', verify: 'opus' },
  runs: [{
    args: { ...baseArgs, units: [UNIT] },
    respond: { review: found(1), verify: { wrote_file: true, verdicts: [keep('u1-1')] } },
    labels: { review: 'review', verify: 'verify' },
  }],
});

// A relaunch with the same runId finds the earlier launch's issue files, and the Write tool refuses to overwrite one the agent
// has not read. A launch folder holds a review file only from an interrupted attempt of the same launch.
section("every prompt that writes a file says when the file may already exist and to Read it first, and a rejected write is not a write");
{
  const clean = await run({}, { review: NO_FINDINGS });
  const lensed = await run({ units: [{ ...UNIT, lens: [DESTRUCT, FLOW] }] }, { review: NO_FINDINGS });
  const verified = await run({}, { review: found(1), verify: { wrote_file: true, verdicts: [keep('u1-1')] } });
  const LAUNCH_NOTE = 'The file exists before you write it only when an interrupted attempt of this launch left it, so Read it first, if it exists, and then replace its entire content.';
  // [the stateDir note's count, the launch folder note's count] in each prompt
  const sites = (counts) => [
    ['the review file and the clean-unit marker', clean.prompt('review'), counts[0], 1],
    ['the review file of a lens that may not write the marker', lensed.calls[0].prompt, counts[1], 1],
    ["the verifier's inventory file", verified.prompt('verify'), counts[2], 1],
  ];
  pinWriteNotes(sites([1, 0, 1]));
  pinWriteNotes(sites([1, 1, 0]), LAUNCH_NOTE);
  pinFileWriteNote(sites([1, 0, 1]), false);
}
