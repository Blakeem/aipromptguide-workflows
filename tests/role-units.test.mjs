// Each role unit under workflows/refine/src/roles/, workflows/decide/src/roles/, workflows/investigate/src/roles/,
// workflows/brainstorm/src/roles/, workflows/docs/src/roles/, workflows/audit/src/roles/ and
// workflows/develop/src/roles/ builds its prompt from its input record and the exports of the hand-off unit it
// imports, so plain Node imports it here and renders each prompt with no engine around it.
import { CRITIC_SCHEMA, criticPrompt } from '../workflows/refine/src/roles/critic.mjs';
import { EDITOR_SCHEMA, editorPrompt } from '../workflows/refine/src/roles/editor.mjs';
import { OPEN_SCHEMA, openPrompt } from '../workflows/decide/src/roles/opening-investigator.mjs';
import { CHALLENGE_SCHEMA, challengePrompt } from '../workflows/decide/src/roles/challenger.mjs';
import { RANKING, FLIP_GRADES, DECIDE_SCHEMA, decidePrompt } from '../workflows/decide/src/roles/decider.mjs';
import { REVIEW_SCHEMA, reviewPrompt } from '../workflows/decide/src/roles/reviewer.mjs';
import { CRITERIA_SCHEMA, criteriaPrompt } from '../workflows/investigate/src/roles/criteria-critic.mjs';
import { CONFIDENCE, CLAIMS, INVESTIGATE_SCHEMA, investigatePrompt } from '../workflows/investigate/src/roles/investigator.mjs';
import { CRITIQUE_SCHEMA, critiquePrompt } from '../workflows/investigate/src/roles/acceptance-critic.mjs';
import { GENERATE_SCHEMA, generatePrompt } from '../workflows/brainstorm/src/roles/generator.mjs';
import { GATHER_SCHEMA, gatherPrompt, gapGatherPrompt } from '../workflows/docs/src/roles/gatherer.mjs';
import { SCRUB_SCHEMA, scrubPrompt } from '../workflows/docs/src/roles/scrubber.mjs';
import { CURATE_SCHEMA, curatePrompt } from '../workflows/docs/src/roles/curator.mjs';
import { REVIEW_SCHEMA as DEFECTS_REVIEW_SCHEMA, reviewPrompt as defectsReviewPrompt } from '../workflows/audit/src/roles/defects-reviewer.mjs';
import { REVIEW_VERIFY_SCHEMA, reviewVerifyPrompt } from '../workflows/audit/src/roles/defects-verifier.mjs';
import { FIND_SCHEMA, findPrompt } from '../workflows/audit/src/roles/enhancements-finder.mjs';
import { ENHANCE_VERIFY_SCHEMA, enhanceVerifyPrompt } from '../workflows/audit/src/roles/enhancements-verifier.mjs';
import { QUALITY_SCHEMA, qualityPrompt } from '../workflows/develop/src/roles/quality-reviewer.mjs';
import { SWEEP_SCHEMA, sweepPrompt } from '../workflows/develop/src/roles/sweep-agent.mjs';
import { parkSchema, parkPrompt } from '../workflows/develop/src/roles/park-agent.mjs';
import { developSchema, developPrompt, featureDevelopPrompt, sectionDevelopPrompt, fixDevelopPrompt } from '../workflows/develop/src/roles/developer.mjs';
import { acceptanceSchema, acceptancePrompt, planAcceptancePrompt, fixAcceptancePrompt } from '../workflows/develop/src/roles/acceptance-verifier.mjs';
import { RELAYED_REQUEST } from '../workflows/shared/relay-field.mjs';
import {
  formatAddress, REPLACE_NOTE_REPLAY, REPLACE_NOTE_RELAUNCH, REPLACE_NOTE_ATTEMPT, KEEP_NOTE_REPLAY, WROTE_NOTE, FILE_WRITE_NOTE, READ_FIRST_NOTE,
} from '../workflows/shared/bus/file-transport.mjs';
import { section, ok, eq } from './harness.mjs';

const STATE_DIR = 'E:/state/runs/r-refine';
const SHARED = {
  ENV: 'ENV-TEXT\n', TEXT_KINDS: 'TEXT-KINDS', LIMITS: 'LIMIT-RULE', STATE_DIR, LAUNCH_N: 2,
  NEEDS_USER: formatAddress(STATE_DIR, 'NEEDS-USER.md'), DISMISSED: formatAddress(STATE_DIR, 'DISMISSED-PLAN.md'),
};
const CRITIC_INPUT = {
  ...SHARED, SEVERITY: 'major', VALID_SEVERITY: ['blocking', 'major', 'minor'],
  critiqueFile: (r) => formatAddress(`${STATE_DIR}/launch-2`, `plan-critique-${r}.md`),
};
const EDITOR_INPUT = { ...SHARED, MAX_ROUNDS: 4, PLAN_PATH: 'E:/state/plans/p/plan.md', LIST_CMD: "node 'E:/t/plan-block.mjs' 'E:/state/plans/p/plan.md' --list" };

section('critic.mjs: criticPrompt');
{
  const text = criticPrompt(CRITIC_INPUT, 3);
  ok(!text.includes('undefined'), 'the prompt from a complete input record holds no undefined');
  ok(text.includes(`3. WRITE ${STATE_DIR}/launch-2/plan-critique-3.md (create ${STATE_DIR}/launch-2/ if needed). ${REPLACE_NOTE_REPLAY}`),
    'the write step names the round\'s critique file and the replace note');
  ok(text.includes('## launch 2 r3 critic'), 'a question heading names the launch and the round');
  ok(text.includes('THE SEVERITY FLOOR is major.'), 'the floor sentence names the floor');

  const floors = {
    blocking: ['Gaps graded blocking COUNT', 'Below-floor findings are wrong plan text graded major or minor, never an omission.'],
    major: ['Gaps graded blocking or major COUNT', 'Below-floor findings are wrong plan text graded minor, never an omission.'],
    minor: ['Gaps graded blocking or major or minor COUNT', 'No grade sits below this floor, so every gap you find counts.'],
  };
  for (const [floor, sentences] of Object.entries(floors)) {
    const floorText = criticPrompt({ ...CRITIC_INPUT, SEVERITY: floor }, 1);
    for (const sentence of sentences) ok(floorText.includes(sentence), `the floor ${floor} renders "${sentence}"`);
    eq(floorText.includes('One subsection per block that has below-floor findings'), floor !== 'minor',
      `the floor ${floor} ${floor === 'minor' ? 'leaves out' : 'holds'} the FYI subsection for below-floor findings`);
  }
}

section('critic.mjs: CRITIC_SCHEMA');
{
  eq(JSON.stringify(CRITIC_SCHEMA.required), JSON.stringify(['wrote_file', 'gap_count', 'question_count', 'fyi_count', 'relayed_request']),
    'the schema requires its five fields');
  eq(CRITIC_SCHEMA.properties.relayed_request?.type, 'boolean', 'the relay field is a boolean');
}

section('editor.mjs: editorPrompt');
{
  const text = editorPrompt(EDITOR_INPUT, 2, `${STATE_DIR}/launch-2/plan-critique-2.md`);
  ok(!text.includes('undefined'), 'the prompt from a complete input record holds no undefined');
  ok(text.includes(`THE GAPS TO FOLD (read it verbatim): ${STATE_DIR}/launch-2/plan-critique-2.md`), 'the prompt names the critique file it folds');
  ok(text.includes('This is round 2 of at most 4.'), 'the prompt names the round and the round budget');
  ok(text.includes(`     ${EDITOR_INPUT.LIST_CMD}\n`), 'the final step names the plan-block list command');
}

section('editor.mjs: EDITOR_SCHEMA');
{
  eq(JSON.stringify(EDITOR_SCHEMA.required), JSON.stringify(['wrote_file', 'folded', 'declined', 'limits_cut', 'plan_parses', 'needs_user', 'questions']),
    'the schema requires its seven fields');
}

// Each decide record holds only the names its entry wrapper passes, so a builder that reads another name renders undefined or throws.
const LAUNCH_DIR = 'E:/state/runs/r-decide/launch-1';
const invFile = (k) => formatAddress(`${LAUNCH_DIR}/investigations`, `i${k}.md`);
const list = (paths) => paths.map((p) => `  - ${p}`).join('\n');
const NOTE_TAIL = `${REPLACE_NOTE_REPLAY} ${WROTE_NOTE} ${FILE_WRITE_NOTE} ${READ_FIRST_NOTE}`;
const RULES = { CONTRIBUTION_DEFECT: 'CONTRIBUTION-DEFECT', TIE_RULE: 'TIE-RULE', FLIP_RULE: 'FLIP-RULE' };
const DECISION_FILE = formatAddress(LAUNCH_DIR, 'decision.md');
const REVIEW_FILE = formatAddress(LAUNCH_DIR, 'review.md');
const OPEN_INPUT = { ENV: 'ENV-TEXT', REPO: 'E:/repo', invFile };
const CHALLENGE_INPUT = { ENV: 'ENV-TEXT', list, invFile };
const DECIDE_INPUT = { ENV: 'ENV-TEXT', REPO: 'E:/repo', list, ...RULES, DECISION_FILE };
const REVIEW_INPUT = {
  ENV: 'ENV-TEXT', TESTBED: 'a testbed', list, ...RULES, DECISION_FILE, REVIEW_FILE,
  SCRIPTS_DIR: formatAddress(LAUNCH_DIR, 'scripts'),
};
const TWO_FILES = [invFile(1), invFile(2)];
const schemaFields = (schema) => ({ required: schema.required, properties: Object.keys(schema.properties) });

section('opening-investigator.mjs: openPrompt');
{
  const text = openPrompt(OPEN_INPUT);
  ok(!text.includes('undefined'), 'the prompt from its wrapper\'s record holds no undefined');
  ok(text.includes(`WRITE ${invFile(1)} (create ${LAUNCH_DIR}/investigations/ if needed). ${NOTE_TAIL}`),
    'the write step names i1.md, the folder to create and the four notes');
}

section('challenger.mjs: challengePrompt');
{
  const text = challengePrompt(CHALLENGE_INPUT, 3);
  ok(!text.includes('undefined'), 'the prompt from its wrapper\'s record holds no undefined');
  ok(text.includes(`WRITE ${invFile(3)}. ${NOTE_TAIL}`), 'the write step names i3.md and the four notes');
  ok(!text.includes(`WRITE ${invFile(3)} (create`), 'the write step names no folder to create');
  ok(text.includes(`${list(TWO_FILES)}\n`), 'challenger 3 lists the two earlier files');
  ok(text.includes('CONTRIBUTION: one of five kinds:'), 'the prompt holds the contribution rule of its unit');
}

section('decider.mjs: decidePrompt');
{
  const text = decidePrompt(DECIDE_INPUT, TWO_FILES);
  ok(!text.includes('undefined'), 'the prompt from its wrapper\'s record holds no undefined');
  ok(text.includes(`WRITE ${DECISION_FILE}. ${NOTE_TAIL}`), 'the write step names the decision file and the four notes');
  ok(!text.includes(`WRITE ${DECISION_FILE} (create`), 'the write step names no folder to create');
  ok(text.includes("such as one that needs a testbed the run lacks, a source no agent can open or the user's own hardware"),
    'the prompt holds the no-agent check of its unit');
}

section('reviewer.mjs: reviewPrompt');
{
  const text = reviewPrompt(REVIEW_INPUT, TWO_FILES);
  ok(!text.includes('undefined'), 'the prompt from its wrapper\'s record holds no undefined');
  ok(text.includes(`WRITE ${REVIEW_FILE}. ${KEEP_NOTE_REPLAY} ${WROTE_NOTE} ${FILE_WRITE_NOTE} ${READ_FIRST_NOTE}`), 'the write step names the review file and the four notes, the keep note in place of the replace note');
  ok(!text.includes(REPLACE_NOTE_REPLAY), 'and no step tells the reviewer to replace its log');
  ok(!text.includes(`WRITE ${REVIEW_FILE} (create`), 'the write step names no folder to create');
  ok(text.includes(`Check each contribution of ${invFile(2)}, since no later investigator read it.`),
    'with two investigation files the reviewer checks each contribution of i2.md');
  ok(reviewPrompt(REVIEW_INPUT, [invFile(1)]).includes(`Check each option of ${invFile(1)}, since no later investigator read it.`),
    'with one investigation file the reviewer checks each option of i1.md');
}

section('decide role units: schemas');
{
  eq(JSON.stringify(schemaFields(OPEN_SCHEMA)), JSON.stringify({ required: ['wrote_file', 'relayed_request'], properties: ['wrote_file', 'relayed_request'] }),
    'the opening investigator schema holds and requires its two fields');
  eq(OPEN_SCHEMA.properties.relayed_request?.type, 'boolean', 'the relay field is a boolean');
  eq(JSON.stringify(schemaFields(CHALLENGE_SCHEMA)), JSON.stringify({ required: ['wrote_file', 'contributed'], properties: ['wrote_file', 'contributed'] }),
    'the challenger schema holds and requires its two fields');
  const decideFields = ['wrote_file', 'ranking', 'flip', 'user_checks'];
  eq(JSON.stringify(schemaFields(DECIDE_SCHEMA)), JSON.stringify({ required: decideFields, properties: decideFields }),
    'the decider schema holds and requires its four fields');
  const reviewFields = ['wrote_file', 'defects', 'edits', 'flags', 'ranking', 'flip', 'user_checks'];
  eq(JSON.stringify(schemaFields(REVIEW_SCHEMA)), JSON.stringify({ required: reviewFields, properties: reviewFields }),
    'the reviewer schema holds and requires its seven fields');
  eq(JSON.stringify(DECIDE_SCHEMA.properties.ranking), JSON.stringify(RANKING), 'the decider schema holds the ranking index of its unit');
  eq(JSON.stringify(REVIEW_SCHEMA.properties.ranking.items), JSON.stringify(RANKING.items), 'the reviewer ranks with the decider\'s ranking items');
  eq(JSON.stringify(DECIDE_SCHEMA.properties.flip.enum), JSON.stringify(FLIP_GRADES), 'the decider grades with the flip grades of its unit');
  eq(JSON.stringify(REVIEW_SCHEMA.properties.flip.enum), JSON.stringify(FLIP_GRADES), 'the reviewer grades with the decider\'s flip grades');
}

// Each investigate record holds only the names its entry wrapper passes. A resumed search (PRIOR_ROUNDS 3) reaches the
// branches of a resumed first round, which alone read PRIOR_ROUNDS and STATE_DIR.
const INV_STATE_DIR = 'E:/state/runs/r-investigate';
const INV_LAUNCH_DIR = `${INV_STATE_DIR}/launch-2`;
const INV_REVIEW = formatAddress(INV_LAUNCH_DIR, 'acceptance-review-r1.md');
const PRIOR_ROUNDS_CASES = [0, 3];
const searchRecord = (priorRounds) => ({
  ENV: 'ENV-TEXT', PRIOR_ROUNDS: priorRounds, resumedRound: (r) => priorRounds > 0 && r === priorRounds + 1,
  OPTIONS_DIR: formatAddress(INV_STATE_DIR, 'options'), LEDGER: formatAddress(INV_STATE_DIR, 'DISQUALIFIED.md'),
  SEARCHED: formatAddress(INV_STATE_DIR, 'SEARCHED.md'), NEEDS_USER: formatAddress(INV_STATE_DIR, 'NEEDS-USER.md'),
  DETERMINATION: formatAddress(INV_LAUNCH_DIR, 'DETERMINATION.md'), LAUNCH_N: 2,
  ledgerLine: (round, writer) => `r${round} ${writer} LEDGER-LINE`, NEAR_MISS_RULE: 'NEAR-MISS-RULE', NEAR_MISSES_SET: 'NEAR-MISSES-SET',
});
const investigatorRecord = (priorRounds) => ({
  ...searchRecord(priorRounds), LAST_ROUND: priorRounds + 3, STATE_DIR: INV_STATE_DIR,
  DETERMINATION_REPLACE_NOTE: 'DETERMINATION-REPLACE-NOTE',
});
const acceptanceCriticRecord = (priorRounds) => ({
  ...searchRecord(priorRounds), reviewFile: (r) => formatAddress(INV_LAUNCH_DIR, `acceptance-review-r${r}.md`),
  newLines: (round, since) => `NEW-LINES ${since}-${round}`,
});
// The run's first round, a later round and its last round, each with and without a review path.
const investigatorRenders = (record, priorRounds) => [1, 2, 3].flatMap((k) =>
  ['', INV_REVIEW].map((reviewPath) => investigatePrompt(record, priorRounds + k, reviewPath)));
const acceptanceCriticRenders = (record, priorRounds) => [1, 2].flatMap((k) => [[], ['opt-a']].flatMap((ids) =>
  [['', 'none'], ['coverage', 'exhausted'], ['coverage', 'no_solution'], ['saturation', 'saturated']].flatMap(([claimKind, invClaim]) => [false, true].map((det) =>
    critiquePrompt(record, priorRounds + k, ids, claimKind, det, priorRounds + 1, invClaim)))));
const INVESTIGATE_ROLES = [
  { name: 'criteria critic', record: () => ({ ENV: 'ENV-TEXT' }), renders: (record) => [criteriaPrompt(record)] },
  { name: 'investigator', record: investigatorRecord, renders: investigatorRenders },
  { name: 'acceptance critic', record: acceptanceCriticRecord, renders: acceptanceCriticRenders },
];
// A builder that reads a name its record lacks renders undefined, or throws on a missing function.
const renderBranches = (role, omitted) => PRIOR_ROUNDS_CASES.map((priorRounds) => {
  const record = Object.fromEntries(Object.entries(role.record(priorRounds)).filter(([name]) => name !== omitted));
  try { return role.renders(record, priorRounds).join('\n'); } catch (error) { return `undefined (${error.message})`; }
}).join('\n');

section('investigate role units: input records');
for (const role of INVESTIGATE_ROLES) {
  ok(!renderBranches(role).includes('undefined'), `the ${role.name} prompt from its wrapper's record holds no undefined in any branch`);
  for (const name of Object.keys(role.record(0))) {
    ok(renderBranches(role, name).includes('undefined'), `the ${role.name} prompt reads ${name} of its record in some branch`);
  }
}

section('acceptance-critic.mjs: critiquePrompt');
{
  ok(critiquePrompt(acceptanceCriticRecord(0), 3, [], '', false, 1, 'none').includes(`WRITE ${INV_LAUNCH_DIR}/acceptance-review-r3.md (create ${INV_LAUNCH_DIR}/ if needed). ${NOTE_TAIL} Per option`),
    'the write step names the round\'s review file, the folder to create and the four notes');
  ok(critiquePrompt(acceptanceCriticRecord(3), 4, [], '', true, 4, 'none').includes('This search resumes after round 3'),
    'a resumed first round names the prior rounds');
}

section('investigator.mjs: investigatePrompt');
{
  const text = investigatePrompt(investigatorRecord(0), 1, '');
  ok(text.includes(`\n${WROTE_NOTE} ${FILE_WRITE_NOTE} ${READ_FIRST_NOTE}\nReturn via the schema, option_ids included.`),
    'the last note line holds the three write notes');
  ok(text.includes(REPLACE_NOTE_RELAUNCH), 'the prompt sends the relaunch note of the hand-off unit for the option files');
  ok(text.includes('DETERMINATION-REPLACE-NOTE'), 'the prompt sends the determination replace note of its record');
  ok(investigatePrompt(investigatorRecord(3), 4, '').includes('This search resumes after round 3'),
    'a resumed first round names the prior rounds');
}

section('investigate role units: schemas');
{
  const investigateFields = ['relayed_request', 'wrote_files', 'option_ids', 'disqualified_added', 'flagged', 'rediscovered', 'next_avenue_confidence', 'claim', 'needs_user'];
  eq(JSON.stringify(schemaFields(INVESTIGATE_SCHEMA)), JSON.stringify({ required: investigateFields, properties: investigateFields }),
    'the investigator schema holds and requires its nine fields');
  const critiqueFields = ['wrote_file', 'upheld', 'verified_ids', 'disqualified', 'contests_claim', 'agree', 'needs_user', 'determination_defects', 'reopened'];
  eq(JSON.stringify(schemaFields(CRITIQUE_SCHEMA)), JSON.stringify({ required: critiqueFields, properties: critiqueFields }),
    'the acceptance critic schema holds and requires its nine fields');
  eq(JSON.stringify(schemaFields(CRITERIA_SCHEMA)),
    JSON.stringify({ required: ['gaps', 'questions', 'unfalsifiable', 'relayed_request'], properties: ['relayed_request', 'gaps', 'questions', 'unfalsifiable', 'notes'] }),
    'the criteria critic schema requires four fields and holds the optional notes');
  ok(INVESTIGATE_SCHEMA.properties.relayed_request === RELAYED_REQUEST, 'the investigator, a first agent, takes the shared relay field');
  ok(CRITERIA_SCHEMA.properties.relayed_request === RELAYED_REQUEST, 'the criteria critic, a first agent, takes the shared relay field');
  ok(!('relayed_request' in CRITIQUE_SCHEMA.properties), 'the acceptance critic, never a first agent, has no relay field');
  ok(INVESTIGATE_SCHEMA.properties.claim.enum === CLAIMS, 'the claim enum is the CLAIMS its unit exports');
  ok(INVESTIGATE_SCHEMA.properties.next_avenue_confidence.enum === CONFIDENCE, 'the next avenue confidence enum is the CONFIDENCE its unit exports');
}

// The generator record holds only the names its entry wrapper passes. REFERENCES, REPO and CONSTRAINTS each pick a branch,
// so the record renders once with all three set and once with all three empty. An omitted name stays omitted in both.
const VAR_DIR = 'E:/state/runs/r-brainstorm/launch-2/variations';
const LENS = { id: 'bold', focus: 'bold editorial' };
const GENERATOR_INPUT = {
  KIND: 'web design', BRIEF_REF: 'BRIEF-REF', REFERENCES: ['E:/refs/a.md'], REPO: 'E:/repo', TARGET: { lang: 'js' },
  CONSTRAINTS: 'CONSTRAINTS-TEXT', FORMAT: 'one HTML file', lensDir: (id) => formatAddress(VAR_DIR, id),
};
// A builder that reads a name its record lacks renders undefined, or throws on a missing array, object or function.
const renderGenerator = (omitted) => {
  const record = Object.fromEntries(Object.entries(GENERATOR_INPUT).filter(([name]) => name !== omitted));
  const emptied = { ...record, REFERENCES: record.REFERENCES && [], REPO: record.REPO && '', CONSTRAINTS: record.CONSTRAINTS && '' };
  try { return [record, emptied].map((r) => generatePrompt(r, LENS)).join('\n'); } catch (error) { return `undefined (${error.message})`; }
};

section('generator.mjs: input record');
{
  const full = renderGenerator();
  ok(!full.includes('undefined'), 'the generator prompt from its wrapper\'s record holds no undefined in any branch');
  // REPO and CONSTRAINTS left out drop their line and render no undefined, so a read shows as a changed prompt.
  for (const name of Object.keys(GENERATOR_INPUT)) {
    ok(renderGenerator(name) !== full, `the generator prompt reads ${name} of its record in some branch`);
  }
}

section('generator.mjs: generatePrompt');
{
  const text = generatePrompt(GENERATOR_INPUT, LENS);
  ok(text.includes(`2. WRITE it into ${VAR_DIR}/bold/ (create it): the main artifact at\n   ${VAR_DIR}/bold/index.<ext>`),
    'the write step names the lens folder and its main artifact');
  ok(text.includes(`3. LIST every file in ${VAR_DIR}/bold/ in a final`), 'the list step names the lens folder');
  ok(text.includes(`For each file: ${REPLACE_NOTE_REPLAY} ${WROTE_NOTE} ${FILE_WRITE_NOTE}\n`), 'the line "For each file:" holds the three write notes');
  ok(!text.includes(READ_FIRST_NOTE), 'the generator, which edits no file it did not write, sends no read-first note');
}

section('generator.mjs: GENERATE_SCHEMA');
{
  eq(JSON.stringify(schemaFields(GENERATE_SCHEMA)), JSON.stringify({ required: ['entry', 'summary', 'relayed_request'], properties: ['entry', 'summary', 'relayed_request'] }),
    'the generator schema holds and requires its three fields');
  ok(GENERATE_SCHEMA.properties.relayed_request === RELAYED_REQUEST, 'the generator, a first agent, takes the shared relay field');
}

// Each docs record holds only the names its entry wrapper passes. Each builder renders every branch its call values and
// its record pick: round-1 sources of two kinds, gaps of two kinds, and curate rounds 1 and 2 with the sample on and off.
const DOCS_OUT = 'E:/state/runs/r-docs/docs';
const DOCS_INDEX = formatAddress(DOCS_OUT, 'INDEX.md');
const KIND_GUIDE = { web: 'WEB-GUIDE', repo: 'REPO-GUIDE', files: 'FILES-GUIDE' };
const GATHERER_INPUT = { ENV: 'ENV-TEXT', TESTBED_ENV: '\nTESTBED-TEXT', KIND_GUIDE, OUT_DIR: DOCS_OUT };
const GAP_GATHERER_INPUT = { ...GATHERER_INPUT, INDEX_FILE: DOCS_INDEX, SCRUB_RULES: 'SCRUB-RULES' };
const SCRUBBER_INPUT = {
  OUT_DIR: DOCS_OUT, VERBATIM_RULE: 'VERBATIM-RULE', WRITE_BOUNDARY: 'WRITE-BOUNDARY', SCRUB_RULES: 'SCRUB-RULES',
};
const CURATOR_INPUT = { ENV: 'ENV-TEXT', TESTBED_ENV: '\nTESTBED-TEXT', OUT_DIR: DOCS_OUT, INDEX_FILE: DOCS_INDEX, FIDELITY_N: 3 };
const DOCS_SOURCES = [{ id: 'api', kind: 'web', focus: 'the API reference' }, { id: 'repo-docs', kind: 'repo', focus: 'the repo docs' }];
const DOCS_GAPS = [{ id: 'gap-r1-1', kind: 'web', gapId: 'gap-r1-1' }, { id: 'gap-r1-2', kind: 'files', gapId: 'gap-r1-2' }];
const NEW_DIRS = [`${DOCS_OUT}/gap-r1-1/ (gap gap-r1-1)`];
const DOCS_ROLES = [
  { name: 'gatherer', record: GATHERER_INPUT, renders: (r) => DOCS_SOURCES.map((src) => gatherPrompt(r, src)) },
  { name: 'gap-fill gatherer', record: GAP_GATHERER_INPUT, renders: (r) => [gapGatherPrompt(r, DOCS_GAPS)] },
  { name: 'scrubber', record: SCRUBBER_INPUT, renders: (r) => DOCS_SOURCES.map((src) => scrubPrompt(r, src)) },
  {
    name: 'curator', record: CURATOR_INPUT,
    renders: (r) => [1, 2].flatMap((round) => [r, { ...r, FIDELITY_N: r.FIDELITY_N && 0 }].map((rec) => curatePrompt(rec, round, round > 1 ? NEW_DIRS : []))),
  },
];
// A builder that reads a name its record lacks renders undefined, or throws on a missing object.
const renderDocs = (role, omitted) => {
  const record = Object.fromEntries(Object.entries(role.record).filter(([name]) => name !== omitted));
  try { return role.renders(record).join('\n'); } catch (error) { return `undefined (${error.message})`; }
};

section('docs role units: input records');
for (const role of DOCS_ROLES) {
  const full = renderDocs(role);
  ok(!full.includes('undefined'), `the ${role.name} prompt from its wrapper's record holds no undefined in any branch`);
  // FIDELITY_N left out picks the disabled branch and renders no undefined, so a read shows as a changed prompt.
  for (const name of Object.keys(role.record)) {
    ok(renderDocs(role, name) !== full, `the ${role.name} prompt reads ${name} of its record in some branch`);
  }
}

section('gatherer.mjs: gatherPrompt and gapGatherPrompt');
{
  const guard = `${REPLACE_NOTE_RELAUNCH} Replace it only when it\n   starts with a source header. Otherwise leave it and write under another name.`;
  const gatherer = gatherPrompt(GATHERER_INPUT, DOCS_SOURCES[0]);
  ok(gatherer.includes(`into ${DOCS_OUT}/api/ (create it)`), 'the round-1 gatherer names its source folder');
  ok(gatherer.includes(guard), 'the round-1 gatherer sends the relaunch note with its guard sentence');
  ok(gatherer.includes(`\n   ${WROTE_NOTE} ${FILE_WRITE_NOTE} ${READ_FIRST_NOTE}\nReturn files_written + skipped via the schema.`),
    'the last note line of the round-1 gatherer holds the three write notes');
  ok(gatherer.includes('KIND: web — WEB-GUIDE'), 'the round-1 gatherer takes the guide of its kind');
  const gapFill = gapGatherPrompt(GAP_GATHERER_INPUT, DOCS_GAPS);
  ok(gapFill.includes(`  - gap-r1-1 (web): write its captures into ${DOCS_OUT}/gap-r1-1/\n  - gap-r1-2 (files): write its captures into ${DOCS_OUT}/gap-r1-2/`),
    'the gap-fill gatherer lists one line per gap');
  ok(gapFill.includes('  - web: WEB-GUIDE\n  - files: FILES-GUIDE\n'), 'the gap-fill gatherer lists the guide of each kind once');
  ok(gapFill.includes(guard), 'the gap-fill gatherer sends the relaunch note with its guard sentence');
  ok(gapFill.includes(`under these rules:\nSCRUB-RULES\n`), 'the gap-fill gatherer sends the scrub rules of its record');
  ok(gapFill.includes(`\n${WROTE_NOTE} ${FILE_WRITE_NOTE} ${READ_FIRST_NOTE}\nReturn files_written + skipped via the schema, summed`),
    'the last note line of the gap-fill gatherer holds the three write notes');
  ok(gapFill.includes(`the Coverage notes of ${DOCS_INDEX}`), 'the gap-fill gatherer names the index path');
}

section('scrubber.mjs: scrubPrompt');
{
  const text = scrubPrompt(SCRUBBER_INPUT, DOCS_SOURCES[0]);
  ok(text.includes(`${DOCS_OUT}/api/ IN PLACE. ${FILE_WRITE_NOTE} ${READ_FIRST_NOTE}\n`), 'the scrubber names its source folder, the write-tool note and the read-first note');
  ok(text.includes('\nVERBATIM-RULE\nWRITE-BOUNDARY\nSCRUB-RULES\n'), 'the scrubber sends its three rule texts');
  ok(!text.includes(WROTE_NOTE), 'the scrubber, which attests no written file, sends no rejected-write note');
  ok(!text.includes(REPLACE_NOTE_RELAUNCH), 'the scrubber, which edits in place, sends no replace note');
}

section('curator.mjs: curatePrompt');
{
  const roundOne = curatePrompt(CURATOR_INPUT, 1, []);
  const roundTwo = curatePrompt(CURATOR_INPUT, 2, NEW_DIRS);
  ok(roundOne.includes(`5. INDEX — write ${DOCS_INDEX}. ${REPLACE_NOTE_RELAUNCH} ${WROTE_NOTE} ${FILE_WRITE_NOTE} ${READ_FIRST_NOTE} It holds one line per file`),
    'job 5 sends the relaunch note and the three write notes');
  ok(roundOne.includes('### [gap-r1-<n>] <short title>'), 'the gap entry format of round 1 names round 1');
  ok(roundTwo.includes('### [gap-r2-<n>] <short title>'), 'the gap entry format of round 2 names round 2');
  ok(roundTwo.includes(`were written under: ${NEW_DIRS[0]}\n`), 'a gap-fill round names its new folders');
  ok(!roundOne.includes('This is curate round'), 'round 1 names no gap-fill round');
  ok(roundOne.includes('Pick up to 3 captured file(s)'), 'the sample size reaches the prompt');
  ok(curatePrompt({ ...CURATOR_INPUT, FIDELITY_N: 0 }, 1, []).includes('The sample spot-check is disabled for this run'), 'a sample size of 0 disables the sample');
}

section('docs role units: schemas');
{
  eq(JSON.stringify(schemaFields(GATHER_SCHEMA)),
    JSON.stringify({ required: ['files_written', 'relayed_request'], properties: ['relayed_request', 'files_written', 'skipped', 'missing_entries'] }),
    'the gatherer schema requires two fields and holds two optional ones');
  eq(JSON.stringify(schemaFields(SCRUB_SCHEMA)), JSON.stringify({ required: ['files_cleaned'], properties: ['files_cleaned'] }),
    'the scrubber schema holds and requires one field');
  eq(JSON.stringify(schemaFields(CURATE_SCHEMA)), JSON.stringify({
    required: ['wrote_index', 'files', 'inconsistencies', 'gaps', 'fidelity_checked', 'foreign_content'],
    properties: ['wrote_index', 'files', 'deleted', 'inconsistencies', 'fidelity_checked', 'fidelity_failures', 'foreign_content', 'foreign_paths', 'gaps'],
  }), 'the curator schema requires six fields and holds three optional ones');
  ok(GATHER_SCHEMA.properties.relayed_request === RELAYED_REQUEST, 'the gatherer, a first agent, takes the shared relay field');
  ok(!('relayed_request' in SCRUB_SCHEMA.properties), 'the scrubber, never a first agent, has no relay field');
  ok(!('relayed_request' in CURATE_SCHEMA.properties), 'the curator, never a first agent, has no relay field');
}

// Each audit defects record holds only the names its entry wrapper passes. The reviewer renders the clean marker on and
// off, a prior file or none, a set lens or the default, and the convention category or not. The verifier renders one
// lens or several, a set lens or the default, and a dead lens or none. Each function is a stand-in with the entry's
// parameters.
const AUDIT_STATE_DIR = 'E:/state/runs/r-audit';
const AUDIT_ISSUES_DIR = formatAddress(AUDIT_STATE_DIR, 'issues');
const AUDIT_REVIEWS_DIR = formatAddress(`${AUDIT_STATE_DIR}/launch-2`, 'reviews');
const unitSlug = (s) => `slug-${s}`;
const auditLens = (id, more = {}) => ({
  id, mandate: `auditing ${id}`, criteria: `criteria of ${id}`, categories: ['correctness', 'convention'],
  findingNoun: 'production DEFECTS', matters: ' in production', isSet: true, ...more,
});
const AUDIT_LENSES = { u1: [auditLens('lens1', { isSet: false })], u2: [auditLens('alpha'), auditLens('beta')], u3: [auditLens('gamma')] };
const DEFECTS_SHARED = {
  REVIEW_SEV_NAME: 'high', SEVERITY_SCALE: 'SEVERITY-SCALE', ISSUES_DIR: AUDIT_ISSUES_DIR,
  issueFile: (unitId) => formatAddress(AUDIT_ISSUES_DIR, `${unitId}.md`), findingId: (unit, n, tag = '') => `${unitSlug(unit.id)}-${tag}${n}`,
  REVIEW_ENV: 'REVIEW-ENV', POLICY_LINE: 'POLICY-LINE',
};
const DEFECTS_REVIEWER_INPUT = {
  ...DEFECTS_SHARED, REVIEWS_DIR: AUDIT_REVIEWS_DIR, FIX_DIRECTION: 'FIX-DIRECTION',
  numberedSteps: (steps) => steps.filter(Boolean).map((s, i) => `${i + 1}. ${s}`).join('\n'),
};
const DEFECTS_VERIFIER_INPUT = {
  ...DEFECTS_SHARED, STATE_DIR: AUDIT_STATE_DIR, lensesOf: (unit) => AUDIT_LENSES[unit.id], unitSlug,
  FIX_CHECK: 'FIX-CHECK', ROUTED_FIX_LINE: 'ROUTED-FIX-LINE', TEMPLATE_FIX_LINE: 'TEMPLATE-FIX-LINE',
};
const auditUnit = (id) => ({ id, hash: `hash-${id}`, files: [{ path: `src/${id}.js`, loc: 120 }, { path: 'src/b.js', loc: 7 }] });
const AUDIT_PRIOR = [{ lens: 'alpha', path: formatAddress(AUDIT_REVIEWS_DIR, 'u2-alpha.md') }];
const auditSources = (lenses, counts) => lenses.map((lens, p) => ({
  lens, path: formatAddress(AUDIT_REVIEWS_DIR, `${lens.id}.md`), tag: lenses.length > 1 ? 'ab'[p] : '', count: counts[p],
}));
const DEFECTS_ROLES = [
  {
    name: 'defects reviewer', record: DEFECTS_REVIEWER_INPUT,
    renders: (r) => [
      defectsReviewPrompt(r, auditUnit('u1'), AUDIT_LENSES.u1[0], { reviewFile: formatAddress(AUDIT_REVIEWS_DIR, 'u1.md'), tag: '', prior: [], cleanEligible: true }),
      defectsReviewPrompt(r, auditUnit('u2'), auditLens('beta', { categories: ['correctness'] }),
        { reviewFile: formatAddress(AUDIT_REVIEWS_DIR, 'u2-beta.md'), tag: 'b', prior: AUDIT_PRIOR, cleanEligible: false }),
    ],
  },
  {
    name: 'defects verifier', record: DEFECTS_VERIFIER_INPUT,
    renders: (r) => [
      reviewVerifyPrompt(r, auditUnit('u1'), auditSources(AUDIT_LENSES.u1, [2]), false),
      reviewVerifyPrompt(r, auditUnit('u2'), auditSources(AUDIT_LENSES.u2, [1, 3]), true),
      reviewVerifyPrompt(r, auditUnit('u3'), auditSources(AUDIT_LENSES.u3, [1]), false),
    ],
  },
];
// A builder that reads a name its record lacks renders undefined, or throws on a missing array, object or function.
const renderRole = (role, omitted) => {
  const record = Object.fromEntries(Object.entries(role.record).filter(([name]) => name !== omitted));
  try { return role.renders(record).join('\n'); } catch (error) { return `undefined (${error.message})`; }
};

section('audit defects role units: input records');
for (const role of DEFECTS_ROLES) {
  const full = renderRole(role);
  ok(!full.includes('undefined'), `the ${role.name} prompt from its wrapper's record holds no undefined in any branch`);
  for (const name of Object.keys(role.record)) {
    ok(renderRole(role, name) !== full, `the ${role.name} prompt reads ${name} of its record in some branch`);
  }
}

section('defects-reviewer.mjs: reviewPrompt');
{
  const [clean, later] = DEFECTS_ROLES[0].renders(DEFECTS_REVIEWER_INPUT);
  ok(clean.includes(`WRITE ${AUDIT_REVIEWS_DIR}/u1.md (create ${AUDIT_REVIEWS_DIR}/ if\nneeded). ${REPLACE_NOTE_ATTEMPT} Number your findings slug-u1-1, slug-u1-2 and on`),
    'the review file step names the file, its folder, the launch note and the first two ids');
  ok(later.includes('Number your findings slug-u2-b1, slug-u2-b2 and on'), 'a lens tag sits in the finding ids');
  ok(!clean.includes(`if\nneeded). ${REPLACE_NOTE_RELAUNCH}`), 'the review file step, which writes in the launch folder, sends no relaunch note');
  ok(clean.includes(`wrote_file=false.\n${WROTE_NOTE} ${FILE_WRITE_NOTE}\n`) && later.includes(`wrote_file=false.\n${WROTE_NOTE} ${FILE_WRITE_NOTE}\n`),
    'the note line holds the two write notes');
  ok(clean.includes(`WRITE the file ${AUDIT_ISSUES_DIR}/u1.md (create\n${AUDIT_ISSUES_DIR}/ if needed). ${REPLACE_NOTE_RELAUNCH} Write EXACTLY this content`),
    'the marker step of an eligible pass names the issue file and the relaunch note');
  ok(clean.includes('---\nunit: u1\nhash: hash-u1\nreviewed: true\n---'), 'the marker of an eligible pass holds the unit hash');
  ok(!later.includes('CLEAN-UNIT MARKER') && !later.includes(REPLACE_NOTE_RELAUNCH), 'a pass that is not eligible holds no marker section and no relaunch note');
  ok(later.includes("Another pass decides the unit's marker. Return wrote_clean_marker=false."), 'a pass that is not eligible is told another pass decides the marker');
  ok(later.includes(`1. ALREADY FOUND in a prior pass over this unit.`) && later.includes(`  - [alpha] ${AUDIT_REVIEWS_DIR}/u2-alpha.md`),
    'a prior review file is step 1');
  ok(clean.includes('1. Review the FILES TO REVIEW') && !clean.includes('ALREADY FOUND'), 'with no prior file the review is step 1');
  ok(later.includes('\nLENS: beta\n') && later.includes('# Review: u2 / beta\n') && !clean.includes('\nLENS: ') && clean.includes('# Review: u1\n'),
    'only a set lens is named');
  ok(clean.includes("File deviations from CONVENTIONS as 'convention' findings.") && !later.includes("as 'convention' findings"),
    'the convention line follows the lens categories');
  ok(clean.includes('report ONLY high+ production DEFECTS') && clean.includes('\n- SEVERITY-SCALE\n'), 'the floor and the scale sit in the rules');
  const flatClean = clean.replace(/\s+/g, ' ');
  ok(flatClean.includes('if AND ONLY IF you find ZERO high+ findings, WRITE the file') && flatClean.includes('If you report ANY high+ finding, write NO marker'),
    'the marker step names the floor at both of its sites');
}

section('defects-verifier.mjs: reviewVerifyPrompt');
{
  const [single, multi, set] = DEFECTS_ROLES[1].renders(DEFECTS_VERIFIER_INPUT);
  ok(single.includes(`INVENTORY FILE: write ${AUDIT_ISSUES_DIR}/u1.md (create ${AUDIT_ISSUES_DIR}/ if needed). ${REPLACE_NOTE_RELAUNCH} ${WROTE_NOTE} ${FILE_WRITE_NOTE} Its format is EXACTLY this:`),
    'the inventory step names the issue file, the relaunch note and the two write notes');
  ok(single.includes('## Plan: slug-u1 - review findings\n\nmode: fix\ngate: green\nstatus: todo\n') && !single.includes('## Plan: u1 '),
    'the plan header holds the unit slug, not the unit id');
  ok(single.includes('hash: hash-u1\n') && multi.includes('hash: incomplete\n') && !multi.includes('hash: hash-u2'), 'a dead lens stamps the hash incomplete');
  ok(single.includes(`  - ${AUDIT_REVIEWS_DIR}/lens1.md (slug-u1-1 to slug-u1-2)`), 'a source line names its file and its id range');
  ok(multi.includes(`  - [alpha] ${AUDIT_REVIEWS_DIR}/alpha.md (slug-u2-a1 to slug-u2-a1)\n  - [beta] ${AUDIT_REVIEWS_DIR}/beta.md (slug-u2-b1 to slug-u2-b3)`),
    'a source line of several lenses names its lens and its tagged ids');
  ok(single.includes('- category: <category>\n- size: ') && set.includes('- lens: gamma\n- size: ') && multi.includes('- lens: <the lens id, without brackets'),
    'the lens line follows the lens count and isSet');
  ok(single.includes("THE REVIEWER'S BRIEF (context") && set.includes('one:\n  auditing gamma\n')
    && multi.includes("THE REVIEWERS' BRIEFS (context") && multi.includes('  [alpha] auditing alpha\n  [beta] auditing beta'),
    'the brief section follows the lens count');
  ok(single.includes(`outside the target repo and the run-state dir ${AUDIT_STATE_DIR}, and remove`), 'the probe step names the state dir');
  ok(single.includes('Before you write it, FIX-CHECK The') && single.includes('(write ROUTED-FIX-LINE)') && single.includes('**Fix:** <TEMPLATE-FIX-LINE>'),
    'the three fix texts sit at their sites');
  ok(single.includes('grades it below high -> REJECT') && single.includes('\nSEVERITY-SCALE\nPOLICY-LINE\nREVIEW-ENV\n'), 'the floor, the scale and the fragments reach the prompt');
}

section('audit defects role units: schemas');
{
  eq(JSON.stringify(schemaFields(DEFECTS_REVIEW_SCHEMA)), JSON.stringify({
    required: ['finding_count', 'wrote_file', 'wrote_clean_marker', 'relayed_request'],
    properties: ['relayed_request', 'finding_count', 'wrote_file', 'wrote_clean_marker'],
  }), 'the defects reviewer schema holds and requires its four fields');
  eq(JSON.stringify(schemaFields(REVIEW_VERIFY_SCHEMA)), JSON.stringify({ required: ['verdicts', 'wrote_file'], properties: ['wrote_file', 'verdicts'] }),
    'the defects verifier schema holds and requires its two fields');
  const verdict = REVIEW_VERIFY_SCHEMA.properties.verdicts.items;
  eq(JSON.stringify(schemaFields(verdict)), JSON.stringify({
    required: ['finding_id', 'file', 'is_real', 'severity', 'decision', 'matrix'],
    properties: ['finding_id', 'file', 'is_real', 'severity', 'decision', 'matrix'],
  }), 'a defects verdict holds and requires its six fields');
  eq(JSON.stringify(schemaFields(verdict.properties.matrix)), JSON.stringify({
    required: ['clarity', 'size', 'blast_radius', 'scope', 'architectural'],
    properties: ['clarity', 'size', 'blast_radius', 'scope', 'architectural'],
  }), 'the routing matrix holds and requires its five fields');
  ok(DEFECTS_REVIEW_SCHEMA.properties.relayed_request === RELAYED_REQUEST, 'the defects reviewer, a first agent, takes the shared relay field');
  ok(!('relayed_request' in REVIEW_VERIFY_SCHEMA.properties), 'the defects verifier, never a first agent, has no relay field');
}

// Each audit enhancements record holds only the names its entry wrapper passes. The finder renders a lens with criteria
// and one without, and the verifier a unit of one member and one of two. Each function is a stand-in with the entry's
// parameters.
const AUDIT_PROPOSALS_DIR = formatAddress(AUDIT_STATE_DIR, 'proposals');
const AUDIT_CANDIDATES_DIR = formatAddress(`${AUDIT_STATE_DIR}/launch-2`, 'candidates');
const ENHANCE_SHARED = {
  MIN_IMPACT_NAME: 'high', numberedSteps: DEFECTS_REVIEWER_INPUT.numberedSteps, PROPOSALS_DIR: AUDIT_PROPOSALS_DIR,
  proposalFile: (lensId) => formatAddress(AUDIT_PROPOSALS_DIR, `${lensId}.md`),
  candidatesFile: (lensId) => formatAddress(AUDIT_CANDIDATES_DIR, `${lensId}.md`),
  ENHANCE_ENV: 'ENHANCE-ENV',
};
const FINDER_INPUT = {
  ...ENHANCE_SHARED, CATEGORIES: ['efficiency', 'simplification'], CANDIDATES_DIR: AUDIT_CANDIDATES_DIR,
  candidatePrefix: (lensId) => `pfx-${lensId}-`,
};
const ENHANCE_LENSES = [{ id: 'speed', focus: 'speed focus', criteria: 'SPEED-CRITERIA' }, { id: 'removal', focus: 'removal focus', criteria: '' }];
const ENHANCE_UNITS = [
  [{ lens: ENHANCE_LENSES[0], ids: ['pfx-speed-1', 'pfx-speed-2'] }],
  [{ lens: ENHANCE_LENSES[0], ids: ['pfx-speed-1'] }, { lens: ENHANCE_LENSES[1], ids: ['pfx-removal-1', 'pfx-removal-2'] }],
];
const ENHANCE_ROLES = [
  { name: 'enhancements finder', record: FINDER_INPUT, renders: (r) => ENHANCE_LENSES.map((lens) => findPrompt(r, lens)) },
  { name: 'enhancements verifier', record: ENHANCE_SHARED, renders: (r) => ENHANCE_UNITS.map((unit) => enhanceVerifyPrompt(r, unit)) },
];

section('audit enhancements role units: input records');
for (const role of ENHANCE_ROLES) {
  const full = renderRole(role);
  ok(!full.includes('undefined'), `the ${role.name} prompt from its wrapper's record holds no undefined in any branch`);
  for (const name of Object.keys(role.record)) {
    ok(renderRole(role, name) !== full, `the ${role.name} prompt reads ${name} of its record in some branch`);
  }
}

section('enhancements-finder.mjs: findPrompt');
{
  const [criteria, plain] = ENHANCE_ROLES[0].renders(FINDER_INPUT);
  ok(criteria.includes(`WRITE the file ${AUDIT_CANDIDATES_DIR}/speed.md (create\n${AUDIT_CANDIDATES_DIR}/ if needed). ${REPLACE_NOTE_ATTEMPT} The verifier`),
    'the candidates step names the file, its folder and the launch note');
  ok(!criteria.includes(`if needed). ${REPLACE_NOTE_RELAUNCH} The verifier`), 'the candidates step, which writes in the launch folder, sends no relaunch note');
  ok(criteria.includes(`WRITE the file ${AUDIT_PROPOSALS_DIR}/speed.md\n(create ${AUDIT_PROPOSALS_DIR}/ if needed). ${REPLACE_NOTE_RELAUNCH} Write EXACTLY this content`),
    'the marker step names the proposal file, its folder and the relaunch note');
  ok(criteria.includes(`write no marker.\n${WROTE_NOTE} ${FILE_WRITE_NOTE}\nA clean lens`) && plain.includes(`write no marker.\n${WROTE_NOTE} ${FILE_WRITE_NOTE}\nA clean lens`),
    'the note line holds the two write notes');
  ok(criteria.includes('Number the candidates pfx-speed-1, pfx-speed-2 and so on') && plain.includes('Number the candidates pfx-removal-1, pfx-removal-2'),
    'the candidate ids carry the lens prefix');
  ok(criteria.includes('YOUR LENS: speed focus\nWHAT TO WEIGH UNDER THIS LENS: SPEED-CRITERIA\nPROCEDURE:'), 'a lens with criteria shows its weigh line');
  ok(plain.includes('YOUR LENS: removal focus\nPROCEDURE:') && !plain.includes('WHAT TO WEIGH'), 'a lens without criteria shows no weigh line');
  ok(criteria.includes('- category: <one of efficiency | simplification>'), 'the category line lists the run categories');
  ok(criteria.includes('\nENHANCE-ENV\n') && criteria.includes('above the high impact floor'), 'the fragment and the floor reach the prompt');
}

section('enhancements-verifier.mjs: enhanceVerifyPrompt');
{
  const [single, pair] = ENHANCE_ROLES[1].renders(ENHANCE_SHARED);
  const lensEntry = (id, ids) => `  - LENS ${id}: ${id} focus\n      candidates file: ${AUDIT_CANDIDATES_DIR}/${id}.md   (read it in full: every candidate with its evidence)\n`
    + `      candidate ids:   ${ids}\n      proposal file:   ${AUDIT_PROPOSALS_DIR}/${id}.md`;
  ok(single.includes(`${lensEntry('speed', 'pfx-speed-1, pfx-speed-2')}\nJudge only`), 'a unit of one member lists its lens entry');
  ok(pair.includes(`${lensEntry('speed', 'pfx-speed-1')}\n${lensEntry('removal', 'pfx-removal-1, pfx-removal-2')}\nJudge only`),
    'a unit of two members lists one lens entry per member');
  ok(single.includes(`(create ${AUDIT_PROPOSALS_DIR}/ if needed).\nIt holds that lens's candidates only. ${REPLACE_NOTE_RELAUNCH} ${WROTE_NOTE} ${FILE_WRITE_NOTE} Its format is EXACTLY this:`),
    'the proposal step names the folder, the relaunch note and the two write notes');
  ok(single.includes('\nENHANCE-ENV\n') && single.includes('"impact below the high floor -> REJECT (below floor)"'), 'the fragment and the floor reach the prompt');
  const flatSingle = single.replace(/\s+/g, ' ');
  ok(flatSingle.includes('A real candidate you score below the high floor keeps is_real=true')
    && flatSingle.includes('- impact below the high floor -> REJECT (below floor) -')
    && flatSingle.includes('"No enhancements found above the high impact floor." followed by'),
    'the scoring note, the routing rule and the nothing-survived line name the floor');
}

section('audit enhancements role units: schemas');
{
  const findFields = ['candidate_ids', 'wrote_candidates', 'wrote_clean_marker', 'relayed_request'];
  eq(JSON.stringify(schemaFields(FIND_SCHEMA)), JSON.stringify({ required: findFields, properties: findFields }),
    'the enhancements finder schema holds and requires its four fields');
  eq(JSON.stringify(schemaFields(ENHANCE_VERIFY_SCHEMA)), JSON.stringify({ required: ['verdicts', 'wrote_lenses'], properties: ['wrote_lenses', 'verdicts'] }),
    'the enhancements verifier schema holds and requires its two fields');
  eq(JSON.stringify(schemaFields(ENHANCE_VERIFY_SCHEMA.properties.verdicts.items)), JSON.stringify({
    required: ['candidate_id', 'is_real', 'impact', 'size', 'decision'],
    properties: ['candidate_id', 'is_real', 'impact', 'size', 'decision', 'is_defect', 'defect_split', 'too_risky', 'theme'],
  }), 'an enhancements verdict requires five fields and holds four optional ones');
  ok(FIND_SCHEMA.properties.relayed_request === RELAYED_REQUEST, 'the enhancements finder, a first agent, takes the shared relay field');
  ok(!('relayed_request' in ENHANCE_VERIFY_SCHEMA.properties), 'the enhancements verifier, never a first agent, has no relay field');
}

// Each develop record holds only the names its entry wrapper passes. The quality reviewer renders COMMIT on and off, both
// gates set and none, and a DISMISSED file present and absent. The sweep agent renders COMMIT on and off. The park agent
// renders every branch of its record, its block and its call values, a call that passes no `absent` included. The
// developer renders each mode, round 1, a later round and the closing round, COMMIT and PROACTIVE on and off, a review
// path set and none, and a DISMISSED file present and absent. Each function is a stand-in with the entry's parameters.
const DEV_STATE_DIR = 'E:/state/runs/r-develop';
const DEV_LAUNCH_DIR = `${DEV_STATE_DIR}/launch-2`;
const DEV_GATE_DIR = formatAddress(DEV_STATE_DIR, 'gate');
const DEV_QUALITY_DIR = formatAddress(DEV_LAUNCH_DIR, 'gate');
const DEV_SWEEP_FILE = formatAddress(DEV_LAUNCH_DIR, 'SWEEP.md');
const DEV_BLOCK = { id: 'blk-a', mode: 'feature' };
const QUALITY_INPUT = {
  CONVENTIONS: 'CONVENTIONS-TEXT', GATES: { build: 'BUILD-CMD', test: 'TEST-CMD' }, COMMIT: true, REPO: 'E:/repo', GIT: 'git -C E:/repo',
  CONVENTION_FILES_BLOCK: 'CONVENTION-FILES-BLOCK', GATE_DIR: DEV_GATE_DIR, QUALITY_DIR: DEV_QUALITY_DIR,
  qualityFile: (id, r) => formatAddress(DEV_QUALITY_DIR, `quality-review-${id}-r${r}.md`),
  dismissedFile: (id) => formatAddress(DEV_GATE_DIR, `DISMISSED-${id}.md`),
  SETTLED: (id, canContest, originLedgers = false, dismissedAbsent = false) => `SETTLED ${id} ${canContest} ${originLedgers} ${dismissedAbsent}`,
  DIFF_READ_ORDER: 'DIFF-READ-ORDER', ROUND_NOTE: (round, dir) => `ROUND-NOTE ${round} ${dir}`, TOOLS_LINE: 'TOOLS-LINE',
  SEVERITY_SCALE: 'SEVERITY-SCALE', FIX_DIRECTION: 'FIX-DIRECTION', REACH: 'REACH-STEP', CHECKLIST: 'CHECKLIST-TEXT',
};
const SWEEP_INPUT = {
  COMMIT: true, STATE_DIR: DEV_STATE_DIR, LAUNCH_DIR: DEV_LAUNCH_DIR, PLAN_FILES: ['E:/state/plans/a/plan.md', 'E:/state/plans/b/plan.md'],
  DECISIONS: formatAddress(DEV_STATE_DIR, 'DECISIONS.md'), SWEEP_FILE: DEV_SWEEP_FILE, RETIRED_LINES: 'RETIRED-LINES',
  RETIRED_AMENDMENTS: 'RETIRED-AMENDMENTS', ENV: 'ENV-TEXT', GATE_RUN: (name) => `GATE-RUN ${name}`, FIX_DIRECTION: 'FIX-DIRECTION',
  spotCheckStep: (commits) => `SPOT-CHECK ${commits.map((c) => c.sha).join(' ')}`,
};
const DEV_BACKLOG_DIR = 'E:/state/backlog/proj';
const PARK_INPUT = {
  PROACTIVE: true, COMMIT: true, slug: (s) => `slug-${s}`, GIT: 'git -C E:/repo', STATE_DIR: DEV_STATE_DIR, BACKLOG_DIR: DEV_BACKLOG_DIR,
  pulledMark: (blockId) => `r-develop#${blockId}`, shq: (s) => `'${s}'`, shPath: (s) => s, quotedCommands: (p) => `\`PLAN-BLOCK ${p.id}\``,
  dismissedFile: (id) => formatAddress(DEV_GATE_DIR, `DISMISSED-${id}.md`), amendedFile: (id) => formatAddress(DEV_STATE_DIR, `AMENDED-${id}.md`),
  pulledFile: (id) => formatAddress(DEV_LAUNCH_DIR, `PULLED-${id}.md`), parkIndexArg: (id) => `"${DEV_STATE_DIR}/scratch/park-${id}.index"`,
  parkMessageFile: (id) => `${DEV_STATE_DIR}/scratch/park-${id}.msg`, backlogFile: (id) => formatAddress(DEV_BACKLOG_DIR, `run-${id}.md`),
  unfinishedBranch: (id) => `aipg-unfinished/run-${id}`, RETIRED_MARK: (n) => `RETIRED launch ${n}: `, ENV: 'ENV-TEXT',
  GATE_RUN: (name) => `GATE-RUN ${name}`, entryNew: (file, blockId, flags) => `ENTRY-NEW ${file} ${blockId} ${flags}`,
  entryFill: (file, { title, what, fix = '', fixText = '' }, indent) => `${indent}ENTRY-FILL ${file} ${title} ${what} ${fix}${fixText}`,
  DECISION_RULE: 'DECISION-RULE', pulledLine: (ids) => `PULLED-LINE ${ids}`, BRANCH_ENTRIES: 'BRANCH-ENTRIES',
  ownContinues: (p) => p.continues === true, NOTHING_ABSENT: { dismissed: false, amended: false, pulled: false },
  parkReason: (haltKind, id) => `PARK-REASON ${haltKind} ${id}`,
  parkWhat: (p, { escalated, userOnly, kind, haltText, closingRecorded, lastReviewPath }) =>
    `PARK-WHAT ${p.id} ${escalated} ${userOnly} ${kind} ${haltText} ${closingRecorded.join(' ')} ${lastReviewPath}`,
  parkBuildable: (p) => p.gate !== 'red-baseline', unbuildableWhy: (p) => `UNBUILDABLE ${p.gate}`, originOf: (p) => `ORIGIN ${p.id}`,
  unreportedPulled: (known) => `UNREPORTED ${known.join(' ')}`,
};
// A feature block, a pass of a red-baseline block, a fix block that continues parked work and one that does not.
const PARK_BLOCKS = [
  { id: 'blk-a', mode: 'feature', gate: 'green', title: 'Block "A"', planPath: 'E:/state/plans/a/plan.md' },
  { id: 'blk-r', mode: 'section', gate: 'red-baseline', title: 'Block R', planPath: 'E:/state/plans/a/plan.md', blocks: [{ id: 'blk-r1', planPath: 'E:/state/plans/r/plan.md' }] },
  { id: 'blk-f', mode: 'fix', gate: 'green', title: 'Fix F', planPath: 'E:/state/plans/f/issues.md', continues: true },
  { id: 'blk-g', mode: 'fix', gate: 'green', title: 'Fix G', planPath: 'E:/state/plans/g/issues.md', continues: false },
];
const PARK_HALTS = [
  { escalated: true, needsUser: true, stopsRun: true, haltKind: 'needs-user', haltText: 'HALT-NEEDS-USER' },
  { escalated: true, needsUser: false, stopsRun: false, haltKind: 'agent-dead', haltText: 'HALT-AGENT-DEAD' },
  { escalated: false, needsUser: false, stopsRun: true, haltKind: '', haltText: '' },
];
// The first passes no `absent`, so the builder takes NOTHING_ABSENT of its record.
const PARK_FILES = [
  { fixedIds: ['e-1'], pulledIds: ['e-2'], pulledKnown: ['e-3'] },
  { fixedIds: [], pulledIds: [], pulledKnown: [], absent: { dismissed: true, amended: true, pulled: true } },
];
const PARK_RUNS = [
  { values: { PROACTIVE: true, COMMIT: true }, pulledNone: false },
  { values: { PROACTIVE: true, COMMIT: false }, pulledNone: true },
  { values: { PROACTIVE: false, COMMIT: false }, pulledNone: false },
];
const PARK_REVIEW = formatAddress(DEV_LAUNCH_DIR, 'acceptance-review-r3.md');
const PARK_CASES = PARK_BLOCKS.flatMap((p) => PARK_HALTS.flatMap((halt) => [false, true].flatMap((heldHalt) => PARK_FILES.flatMap((files) =>
  PARK_RUNS.map((run) => ({
    p, values: run.values,
    site: { lastReviewPath: PARK_REVIEW, ...halt, heldHalt, closingRecorded: ['e-4'], pulledNone: run.pulledNone, ...files },
  }))))));
const DEV_FRAME_KEYS = 'opening,ledgerNote,zones,staging,rework,lastFix,carryFrom,classifyBase';
// A stand-in frame returns its mode, its block, its round and the name and value of each part it is handed.
const devFrame = (mode) => (p, round, parts) =>
  `FRAME ${mode} ${p.id} r${round} KEYS ${Object.keys(parts).join(',')}\n${Object.entries(parts).map(([k, v]) => `${k}=${v}`).join('\n')}`;
const DEVELOPER_INPUT = {
  MAX_ROUNDS: 3, CHANGE_POLICY: 'focused', PROACTIVE: true, COMMIT: true, GIT: 'git -C E:/repo', STEP0_TREE: 'STEP0-TREE',
  dismissedFile: (id) => formatAddress(DEV_GATE_DIR, `DISMISSED-${id}.md`), amendedFile: (id) => formatAddress(DEV_STATE_DIR, `AMENDED-${id}.md`),
  RETIRED_LINES: 'RETIRED-LINES', RETIRED_AMENDMENTS: 'RETIRED-AMENDMENTS', CLOSING_ROUND: 4, CODE_ZONES: (mode) => `CODE-ZONES ${mode}`,
  POLICY_STANCE: { focused: 'STANCE-FOCUSED', proactive: 'STANCE-PROACTIVE' }, ZONE_ROUTING: (mode) => `ZONE-ROUTING ${mode}`,
  REVIEW_CLAIMS: 'REVIEW-CLAIMS', DEVELOP_FRAME: { feature: devFrame('feature'), section: devFrame('section'), fix: devFrame('fix') },
  fixOpening: (p) => `FIX-OPENING ${p.id}`, RISK_GAP_NOTE: 'RISK-GAP-NOTE', SORTED_REVIEW_NOTE: 'SORTED-REVIEW-NOTE',
  closingRework: (id, reviewPath, reviewSorted) => `CLOSING-REWORK ${id} ${reviewPath} ${reviewSorted}`,
  pullStep: (p) => `PULL-STEP ${p.id}`, ledgerRecheckStep: (p) => `LEDGER-RECHECK ${p.id}`,
  pulledLaterNote: (p, lastPulled, none) => `PULLED-LATER ${p.id} ${lastPulled.map(([id, status]) => `${id}:${status}`).join(' ')} ${none}`,
};
const DEVELOPER_REVIEW = formatAddress(DEV_LAUNCH_DIR, 'quality-review-blk-r2.md');
const DEVELOPER_NIT_REVIEW = formatAddress(DEV_LAUNCH_DIR, 'quality-review-blk-r1.md');
// A nit-only review comes only beside an acceptance review that sorts no gaps, so a case with a review alternates the two on COMMIT.
const DEVELOPER_CASES = ['feature', 'section', 'fix'].flatMap((mode) => [1, 2, DEVELOPER_INPUT.CLOSING_ROUND].flatMap((round) =>
  [DEVELOPER_REVIEW, null].flatMap((reviewPath) => [false, true].flatMap((dismissedNone) => [false, true].flatMap((amendedNone) =>
    [true, false].flatMap((PROACTIVE) => [true, false].map((COMMIT) => ({
      p: { id: `blk-${mode}`, mode }, round, reviewPath, values: { PROACTIVE, COMMIT },
      site: {
        lastFix: [['e-1', 'FIXED']], lastPulled: [['e-2', 'STALE']], pulledNone: false, dismissedNone, amendedNone, base: 'BASE-TREE', carryFrom: 'CARRY-FROM',
        nitPath: reviewPath && COMMIT ? DEVELOPER_NIT_REVIEW : '', reviewSorted: Boolean(reviewPath) && !COMMIT,
      },
    }))))))));
// A branch value overrides only a name its record holds, so a name left out of a record stays out in every branch.
const withBranch = (record, values) => ({ ...record, ...Object.fromEntries(Object.entries(values).filter(([name]) => name in record)) });
// Each frame record holds the names its entry wrapper passes. Every frame renders a rework set and empty and the gates
// with a test and a test setup and with neither. The feature and section frames also render PROACTIVE on and off and a
// green and a build-only gate, the section frame a red-baseline gate too, and the fix frame round 1 and a later round.
const FRAME_GATES = [{ build: 'BUILD-CMD', test: 'TEST-CMD', testSetup: 'TEST-SETUP' }, { build: 'BUILD-CMD' }];
const FRAME_SHARED_INPUT = {
  GATES: FRAME_GATES[0], blockRef: (p) => `BLOCK-REF ${p.id}`, ENV: 'ENV-TEXT', SUITE_LINE: 'SUITE-LINE',
  roundGateRun: (role, id, round) => `ROUND-GATE-RUN ${role} ${id} r${round}`, ROUND_NOTE: (round, dir = DEV_LAUNCH_DIR) => `ROUND-NOTE ${round} ${dir}`,
  POLICY_LINE: 'POLICY-LINE', SCOPE_LINE: { feature: 'SCOPE-FEATURE', section: 'SCOPE-SECTION', fix: 'SCOPE-FIX' },
  MATRIX: (p, round) => `MATRIX ${p.id} r${round}`, PHASES: 'PHASES-TEXT', CLASSIFY_STEP: (id, round, base) => `CLASSIFY ${id} r${round} ${base}`,
  PATTERN_STEP: 'PATTERN-STEP', PHASE_NOTES: (carryFrom) => `PHASE-NOTES ${carryFrom}`, HARDEN_STEP: 'HARDEN-STEP', SIBLING_STEP: 'SIBLING-STEP',
  SELF_REVIEW: (mode) => `SELF-REVIEW ${mode}`,
};
const FEATURE_FRAME_INPUT = { ...FRAME_SHARED_INPUT, PROACTIVE: true, PROACTIVE_BUILD: 'PROACTIVE-BUILD' };
const FIX_FRAME_INPUT = {
  ...FRAME_SHARED_INPUT, SUGGESTION_CHECK: 'SUGGESTION-CHECK', PULLED_ENTRY_RULE: 'PULLED-ENTRY-RULE',
  CLOSED_ENTRY_RULE: 'CLOSED-ENTRY-RULE', TRIAGE_RULE: 'TRIAGE-RULE',
  reportedLines: (pairs, none) => `REPORTED ${pairs.map(([id, status]) => `${id}:${status}`).join(' ') || none}`,
};
const FRAME_PARTS = {
  opening: 'OPENING-TEXT', ledgerNote: 'LEDGER-NOTE', zones: 'ZONES-TEXT', staging: 'STAGING-TEXT',
  lastFix: [['e-1', 'FIXED'], ['e-2', 'STALE']], carryFrom: 'CARRY-FROM', classifyBase: 'BASE-TREE',
};
const frameRole = (mode, frame, record, gates, rounds) => {
  const cases = gates.flatMap((gate) => rounds.flatMap((round) => ['REWORK-TEXT', ''].flatMap((rework) =>
    ('PROACTIVE' in record ? [true, false] : [undefined]).flatMap((PROACTIVE) => FRAME_GATES.map((GATES) => ({
      p: { id: `blk-${mode}`, mode, gate }, round, values: { PROACTIVE, GATES }, site: { ...FRAME_PARTS, rework },
    }))))));
  return { name: `${mode} frame`, mode, record, cases, renders: (r) => cases.map((c) => frame(withBranch(r, c.values), c.p, c.round, c.site)) };
};
const DEV_FRAMES = [
  frameRole('feature', featureDevelopPrompt, FEATURE_FRAME_INPUT, ['green', 'build-only'], [1]),
  frameRole('section', sectionDevelopPrompt, FEATURE_FRAME_INPUT, ['green', 'build-only', 'red-baseline'], [1]),
  frameRole('fix', fixDevelopPrompt, FIX_FRAME_INPUT, ['green'], [1, 2]),
];
// A stand-in acceptance frame returns its mode, its block, its round and the call values it is handed, as JSON.
const accFrame = (mode) => (p, round, values) => `ACCEPTANCE ${mode} ${p.id} r${round}\n${JSON.stringify(values)}`;
const ACCEPTANCE_INPUT = {
  ACCEPTANCE_FRAME: { feature: accFrame('feature'), section: accFrame('section'), fix: accFrame('fix') },
  NOTHING_ABSENT: { dismissed: 'NOTHING-ABSENT' },
};
const ACCEPTANCE_DEFAULTS = {
  claimedFixed: [], claimedStale: [], reportedSkipped: [], reportedFailed: [], unreportedIssues: null, earlierReviews: [], gradedReviews: [],
  reviewListed: false, riskRounds: [], riskSnapshots: {}, closingRecorded: [], pulledReported: [], indexTree: null, absent: ACCEPTANCE_INPUT.NOTHING_ABSENT,
};
const ACCEPTANCE_SET = {
  claimedFixed: ['e-1'], claimedStale: ['e-2'], reportedSkipped: ['e-3'], reportedFailed: ['e-4'], unreportedIssues: ['e-5'],
  earlierReviews: ['REVIEW-1'], gradedReviews: ['REVIEW-1'], reviewListed: true, riskRounds: [1], riskSnapshots: { 1: 'SNAP-1' }, closingRecorded: ['e-6'],
  pulledReported: ['e-7'], indexTree: 'INDEX-TREE', absent: { dismissed: true, amended: true, pulled: true },
};
const ACCEPTANCE_SET_NO_ABSENT = Object.fromEntries(Object.entries(ACCEPTANCE_SET).filter(([name]) => name !== 'absent'));
// A call with no site, a call with every value but `absent`, and a call with all fourteen, for each mode.
const ACCEPTANCE_CASES = ['feature', 'section', 'fix'].flatMap((mode) => [
  { site: undefined, values: ACCEPTANCE_DEFAULTS },
  { site: ACCEPTANCE_SET_NO_ABSENT, values: { ...ACCEPTANCE_SET, absent: ACCEPTANCE_DEFAULTS.absent } },
  { site: ACCEPTANCE_SET, values: ACCEPTANCE_SET },
].map((c) => ({ p: { id: `blk-${mode}`, mode }, round: 2, ...c })));
const ACCEPTANCE_ROLE = {
  name: 'acceptance verifier', record: ACCEPTANCE_INPUT,
  renders: (r) => ACCEPTANCE_CASES.map((c) => acceptancePrompt(r, c.p, c.round, c.site)),
};
// The plan acceptance record holds the names its entry wrapper passes. The frame renders each mode, a full round and one that
// sorts its gaps, a DISMISSED file present and absent, and the gates with a test and without one. `absent.pulled` differs
// from `absent.dismissed` in every case, so a frame that hands a function the wrong one renders another text.
const PLAN_ACCEPTANCE_INPUT = {
  designNotes: (id) => `DESIGN-NOTES ${id}`,
  GATES: { build: 'BUILD-CMD', test: 'TEST-CMD' }, GIT: 'git -C E:/repo', LAUNCH_DIR: DEV_LAUNCH_DIR, blockRef: (p) => `BLOCK-REF ${p.id}`,
  acceptanceFile: (id, r) => formatAddress(DEV_LAUNCH_DIR, `acceptance-review-${id}-r${r}.md`),
  dismissedFile: (id) => formatAddress(DEV_GATE_DIR, `DISMISSED-${id}.md`),
  SETTLED: (id, canContest, originLedgers = false, dismissedAbsent = false) => `SETTLED ${id} ${canContest} ${originLedgers} ${dismissedAbsent}`,
  ENV: 'ENV-TEXT', roundGateRun: (role, id, round) => `ROUND-GATE-RUN ${role} ${id} r${round}`, ACC_SUITE_LINE: 'ACC-SUITE-LINE',
  ACC_BASELINE_LINE: 'ACC-BASELINE-LINE', DIFF_READ_ORDER: 'DIFF-READ-ORDER', PROSE_HUNK_READ: 'PROSE-HUNK-READ', sortsGaps: (round) => round > 2,
  ROUND_NOTE: (round, dir = DEV_LAUNCH_DIR) => `ROUND-NOTE ${round} ${dir}`, TOOLS_LINE: 'TOOLS-LINE', FIX_DIRECTION: 'FIX-DIRECTION',
  regressionRule: (id, mode, dismissedAbsent, pulledNone) => `REGRESSION-RULE ${id} ${mode} ${dismissedAbsent} ${pulledNone}`,
  regressionStep: (p, round, indexTree) => `REGRESSION-STEP ${p.id} r${round} ${indexTree}`,
  earlierFindingsStep: (p, earlierReviews, dismissedAbsent, gradedReviews) =>
    `EARLIER-FINDINGS ${p.id} ${earlierReviews.join(' ')} ${dismissedAbsent} GRADED ${gradedReviews.join(' ')}`,
  riskAuditStep: (id, riskRounds, round, riskSnapshots, indexTree) =>
    `RISK-AUDIT ${id} ${riskRounds.join(',')} r${round} ${JSON.stringify(riskSnapshots)} ${indexTree}`,
  LEDGER_LINES: 'LEDGER-LINES',
  amendmentsSection: (id, { overridden, judged, unexcused, origin = false }, amendedAbsent = false) =>
    `AMENDMENTS ${id} ${overridden}/${judged}/${unexcused}/${origin} ${amendedAbsent}`,
  failBullet: (round) => `FAIL-BULLET r${round}`, ADD_NOTE: ' ADD-NOTE', indexCheck: (indexTree) => `INDEX-CHECK ${indexTree}`,
  gapBar: (mode, round, dismissedAbsent) => `GAP-BAR ${mode} r${round} ${dismissedAbsent}`,
  recordedEntriesCheck: (recorded) => ` RECORDED-CHECK ${JSON.stringify(recorded)}`,
  passBullet: (p, round, own, pulledNone) => `PASS-BULLET ${p.id} r${round} ${pulledNone} ${own}`,
  STEP8_GAP_NOTE: (round, pulledNone) => ` STEP8-GAP r${round} ${pulledNone}`, NO_OP_GAPS: (round) => ` NO-OP-GAPS r${round}`,
  NO_OP_COMMIT: ' NO-OP-COMMIT', commitStep: (p, round) => `\nCOMMIT-STEP ${p.id} r${round}`,
  pulledAcceptance: (p, round, reported, none = false) => `PULLED-ACCEPTANCE ${p.id} r${round} ${reported.join(' ')} ${none}`,
  PULLED_REVERT_NOTE: (round, none) => ` PULLED-REVERT r${round} ${none}`, reviewStatus: (round, riskRounds, reviewListed) => `REVIEW-STATUS r${round} ${riskRounds.join(',')} ${reviewListed}`,
  ACCEPTANCE_CHECK_RULE: 'ACCEPTANCE-CHECK-RULE',
};
const PLAN_ACCEPTANCE_CASES = ['feature', 'section'].flatMap((mode) => [2, 3].flatMap((round) => [
  { dismissed: false, amended: false, pulled: true },
  { dismissed: true, amended: true, pulled: false },
].flatMap((absent) => [PLAN_ACCEPTANCE_INPUT.GATES, { build: 'BUILD-CMD' }].map((GATES) => ({
  p: { id: `blk-${mode}`, mode, gate: 'green' }, round, values: { GATES },
  site: { earlierReviews: ['REVIEW-1'], gradedReviews: ['REVIEW-1'], reviewListed: true, riskRounds: [1, 2], riskSnapshots: { 1: 'SNAP-1' }, closingRecorded: ['e-6'], pulledReported: ['e-7'], indexTree: 'INDEX-TREE', absent },
})))));
const PLAN_ACCEPTANCE_ROLE = {
  name: 'plan acceptance frame', record: PLAN_ACCEPTANCE_INPUT,
  renders: (r) => PLAN_ACCEPTANCE_CASES.map((c) => planAcceptancePrompt(withBranch(r, c.values), c.p, c.round, c.site)),
};
// The fix acceptance record holds the names its entry wrapper passes. The frame renders PROACTIVE and COMMIT on and off,
// a full round and one that sorts its gaps, a DISMISSED file present and absent, a block that continues parked work, one whose
// origin text a pull may bring and one with neither, and an unreported list and the four reported lists empty and set.
// `absent.pulled` differs from `absent.dismissed` in every case,
// so a frame that hands a function the wrong one renders another text.
const FIX_ACCEPTANCE_INPUT = {
  ...Object.fromEntries(Object.entries(PLAN_ACCEPTANCE_INPUT).filter(([name]) => !['GATES', 'designNotes'].includes(name))),
  PROACTIVE: true, COMMIT: true,
  backlogRoute: (p, owner, { indent = '   ' } = {}) => `BACKLOG-ROUTE ${p.id} ${owner} [${indent}]`,
  BACKLOG_LIST: 'BACKLOG-LIST', backlogEntryTool: (p, item, indent) => `BACKLOG-ENTRY-TOOL ${p.id} ${item} [${indent}]`,
  DECISION_RULE: 'DECISION-RULE', RISK_GAPS: 'RISK-GAPS', PULLED_ENTRY_RULE: 'PULLED-ENTRY-RULE', CLOSED_ENTRY_RULE: 'CLOSED-ENTRY-RULE',
  TRIAGE_RULE: 'TRIAGE-RULE', LANDED_BRANCHES: 'LANDED-BRANCHES', ORIGIN_CRITERIA: 'ORIGIN-CRITERIA', ownContinues: (p) => p.continues === true,
  originMayApply: (p, pulledNone) => p.continues === true || (p.pulls === true && !pulledNone),
};
const FIX_ACCEPTANCE_BLOCKS = [
  { id: 'blk-cont', mode: 'fix', gate: 'green', continues: true },
  { id: 'blk-pull', mode: 'fix', gate: 'green', continues: false, pulls: true },
  { id: 'blk-own', mode: 'fix', gate: 'green', continues: false },
];
const FIX_ACCEPTANCE_LISTS = [
  { claimedFixed: ['e-1'], claimedStale: ['e-2'], reportedSkipped: ['e-3'], reportedFailed: ['e-4'], unreportedIssues: ['e-5'] },
  { claimedFixed: [], claimedStale: [], reportedSkipped: [], reportedFailed: [], unreportedIssues: [] },
  { claimedFixed: ['e-1'], claimedStale: [], reportedSkipped: ['e-3'], reportedFailed: [], unreportedIssues: null },
];
const FIX_ACCEPTANCE_CASES = [true, false].flatMap((PROACTIVE) => [true, false].flatMap((COMMIT) =>
  [2, 3].flatMap((round) => [
    { dismissed: false, amended: false, pulled: true },
    { dismissed: true, amended: true, pulled: false },
  ].flatMap((absent) => FIX_ACCEPTANCE_BLOCKS.flatMap((p) => FIX_ACCEPTANCE_LISTS.map((lists) => ({
    p, round, values: { PROACTIVE, COMMIT },
    site: { ...lists, earlierReviews: ['REVIEW-1'], gradedReviews: ['REVIEW-1'], reviewListed: true, riskRounds: [1, 2], riskSnapshots: { 1: 'SNAP-1' }, closingRecorded: ['e-6'], pulledReported: ['e-7'], indexTree: 'INDEX-TREE', absent },
  })))))));
const FIX_ACCEPTANCE_ROLE = {
  name: 'fix acceptance frame', record: FIX_ACCEPTANCE_INPUT,
  renders: (r) => FIX_ACCEPTANCE_CASES.map((c) => fixAcceptancePrompt(withBranch(r, c.values), c.p, c.round, c.site)),
};
const DEVELOP_ROLES = [
  {
    name: 'quality reviewer', record: QUALITY_INPUT,
    renders: (r) => [true, false].flatMap((commit) => [QUALITY_INPUT.GATES, {}].flatMap((gates) => [false, true].map((dismissed) =>
      qualityPrompt(withBranch(r, { COMMIT: commit, GATES: gates }), DEV_BLOCK, 2, { dismissed })))),
  },
  {
    name: 'sweep agent', record: SWEEP_INPUT,
    renders: (r) => [true, false].map((commit) => sweepPrompt(withBranch(r, { COMMIT: commit }), ['blk-a', 'blk-b'], [{ id: 'blk-a', sha: 'sha-a' }])),
  },
  {
    name: 'park agent', record: PARK_INPUT,
    renders: (r) => PARK_CASES.map((c) => parkPrompt(withBranch(r, c.values), c.p, c.site)),
  },
  {
    name: 'developer', record: DEVELOPER_INPUT,
    renders: (r) => DEVELOPER_CASES.map((c) => developPrompt(withBranch(r, c.values), c.p, c.round, c.reviewPath, c.site)),
  },
  ACCEPTANCE_ROLE,
  PLAN_ACCEPTANCE_ROLE,
  FIX_ACCEPTANCE_ROLE,
  ...DEV_FRAMES,
];

section('develop role units: input records');
for (const role of DEVELOP_ROLES) {
  const full = renderRole(role);
  ok(!full.includes('undefined'), `the ${role.name} prompt from its wrapper's record holds no undefined in any branch`);
  for (const name of Object.keys(role.record)) {
    ok(renderRole(role, name) !== full, `the ${role.name} prompt reads ${name} of its record in some branch`);
  }
}

section('quality-reviewer.mjs: qualityPrompt');
{
  const renders = DEVELOP_ROLES[0].renders(QUALITY_INPUT);
  const [committedFull, stagedBare] = [renders[0], renders[7]];
  const reviewFile = `${DEV_QUALITY_DIR}/quality-review-blk-a-r2.md`;
  ok(renders.every((text) => text.includes(`WRITE your findings to ${reviewFile} (create ${DEV_QUALITY_DIR}/ if needed). ${REPLACE_NOTE_ATTEMPT} ${WROTE_NOTE} ${FILE_WRITE_NOTE}\nGroup them`)),
    'the write step names the review file, its folder, the launch note, the wrote note and the file write note in every branch');
  ok(committedFull.includes(`read only ${DEV_GATE_DIR}/DISMISSED-blk-a.md there. At`) && committedFull.includes('\nSETTLED blk-a true false false\n')
    && stagedBare.includes('read no file there. At') && stagedBare.includes('\nSETTLED blk-a true false true\n'),
    'the DISMISSED file is read only when it exists, and the settled line knows when it is absent');
  ok(committedFull.includes('HEAD is the ACCEPTED baseline, each accepted block one commit')
    && stagedBare.includes('`git -C E:/repo diff --staged` is the ACCEPTED baseline'), 'COMMIT picks the baseline the scope names');
  ok(committedFull.includes('  build: BUILD-CMD\n  test:  TEST-CMD\n') && stagedBare.includes('  build: (none)\n  test:  (none)\n'), 'an absent gate reads (none)');
  ok(committedFull.includes(`the files in ${DEV_GATE_DIR}/ and ${DEV_QUALITY_DIR}/ that this prompt names.`) && committedFull.includes(`\nROUND-NOTE 2 ${DEV_QUALITY_DIR}\nTARGET REPO: E:/repo\n`)
    && committedFull.includes('CONVENTIONS (judge against these): CONVENTIONS-TEXT\nCONVENTION-FILES-BLOCK\n')
    && committedFull.includes('\nSEVERITY-SCALE\n') && committedFull.includes('\nREACH-STEP\n\nCHECKLIST-TEXT\n') && committedFull.includes('and FIX-DIRECTION.'),
    'the folders and the fragments reach the prompt');
}

section('sweep-agent.mjs: sweepPrompt');
{
  const [committed, staged] = DEVELOP_ROLES[1].renders(SWEEP_INPUT);
  ok([committed, staged].every((text) => text.includes(`4. WRITE ${DEV_SWEEP_FILE} (create ${DEV_LAUNCH_DIR}/ if needed). ${REPLACE_NOTE_ATTEMPT} ${WROTE_NOTE} It holds`)),
    'step 4 names the sweep file, the launch folder, the launch note and the wrote note in every branch');
  ok(committed.includes('its work is COMMITTED. Verify') && committed.includes("every file in this launch's commits")
    && staged.includes('its work is STAGED. Verify') && staged.includes('every file in the staged diff'), 'COMMIT picks committed or staged work');
  ok(committed.includes(': E:/state/plans/a/plan.md , E:/state/plans/b/plan.md.\nENV-TEXT\nCOMPLETED BLOCKS: blk-a, blk-b\n'),
    'the plan files, the fragment and the done blocks reach the prompt');
  ok(committed.includes(`READ ${DEV_STATE_DIR}/DECISIONS.md and every ${DEV_STATE_DIR}/AMENDED-<id>.md`)
    && committed.includes('only if it exists. RETIRED-LINES RETIRED-AMENDMENTS\n'), 'the ledger reads name the state dir and the retired rules');
  ok(committed.includes('real outcome. GATE-RUN sweep If') && committed.includes('3. SPOT-CHECK sha-a Look for') && committed.includes('gives FIX-DIRECTION)'),
    'the gate run, the spot check and the fix direction sit at their steps');
}

section('park-agent.mjs: parkPrompt');
{
  const renders = DEVELOP_ROLES[2].renders(PARK_INPUT);
  ok(PARK_CASES.every((c, i) => renders[i].includes(
    `with no quotes and no other line.\n      ${REPLACE_NOTE_RELAUNCH} When`) && renders[i].includes(`-F ${PARK_INPUT.parkMessageFile(c.p.id)}\``)),
  'the commit message step names the message file and holds the relaunch note in every branch');
  ok(renders.every((text) => !text.includes(REPLACE_NOTE_ATTEMPT)), 'no branch holds the attempt note');
  ok(renders.every((text) => text.includes(`Then return entry_written=true. ${WROTE_NOTE}`)), 'the entry step holds the wrote note in every branch');
  const flags = (p) => ` --ledger '${PARK_INPUT.dismissedFile(p.id)}' --amended '${PARK_INPUT.amendedFile(p.id)}'`;
  ok(PARK_CASES.every((c, i) => ('absent' in c.site) !== renders[i].includes(flags(c.p))),
    'a call that passes no absent renders the --ledger and --amended flags, and a call whose files are absent renders neither');
  ok(PARK_CASES.every((c, i) => (c.p.mode === 'fix') === renders[i].includes('entry_written + superseded_entries via the schema.')),
    'only a fix block returns superseded_entries');
}

section('developer.mjs: developPrompt');
{
  const renders = DEVELOP_ROLES[3].renders(DEVELOPER_INPUT);
  const each = (pick, has) => DEVELOPER_CASES.every((c, i) => !pick(c) || has(renders[i], c));
  ok(each(() => true, (text, c) => text.startsWith(`FRAME ${c.p.mode} ${c.p.id} r${c.round} KEYS ${DEV_FRAME_KEYS}\n`)),
    'the frame of the block\'s mode gets the round and the eight parts, in their order, in every branch');
  ok(each(() => true, (text) => text.includes('\ncarryFrom=CARRY-FROM\n')), 'the carry round of the call reaches the frame');
  ok(each(() => true, (text, c) => text.includes('\nlastFix=e-1,FIXED\n') && text.includes(`\nzones=STANCE-FOCUSED\nCODE-ZONES ${c.p.mode}\nZONE-ROUTING ${c.p.mode}\n`)),
    'the last fix results and the zones of the block\'s mode reach the frame');
  ok(each(() => true, (text, c) => text.endsWith(`\nclassifyBase=${c.round === 1 ? 'STEP0-TREE' : 'BASE-TREE'}`)),
    'round 1 classifies against the STEP 0 tree and a later round against its base');
  ok(each((c) => c.round === 1, (text, c) => text.includes(c.values.COMMIT ? 'report baseline_staged_files' : 'If it IS 0, run')
    && text.includes(c.p.mode === 'fix' ? `Then FIX-OPENING ${c.p.id}\nLEDGER-RECHECK ${c.p.id}` : `scratch on top of the accepted baseline.\nLEDGER-RECHECK ${c.p.id}`)
    && text.includes(`PULL-STEP ${c.p.id}`) === c.values.PROACTIVE && text.includes('Skip each line there that the LEDGER RE-CHECK calls retired.')),
    'round 1 opens with STEP 0 for COMMIT on and off, the fix opening of a fix block, the ledger re-check and, under PROACTIVE, the pull step');
  ok(each((c) => c.round > 1, (text, c) => text.includes(`PULLED-LATER ${c.p.id} e-2:STALE false`) === c.values.PROACTIVE
    && (c.site.dismissedNone ? text.includes(`${DEVELOPER_INPUT.dismissedFile(c.p.id)} does not exist`) : text.includes('RETIRED-LINES'))),
    'a later round carries the pulled note under PROACTIVE and the ledger note for a DISMISSED file present and absent');
  ok(each(() => true, (text, c) => text.includes(`READ ${DEVELOPER_INPUT.amendedFile(c.p.id)} too, if it exists. RETIRED-AMENDMENTS Treat each amendment in force`) === (c.round > 1 && !c.site.amendedNone)),
    'a later round reads its AMENDED file with the retire rule unless the engine knows the file is absent, and round 1 leaves it to its re-check');
  ok(each((c) => c.round === DEVELOPER_INPUT.CLOSING_ROUND, (text, c) => text.includes('Round 3 ended without a passed acceptance')
    && text.includes(`rework=CLOSING-REWORK ${c.p.id} ${c.reviewPath} ${c.site.reviewSorted}`)), 'the closing round opens as the closing pass and takes the closing rework');
  ok(each((c) => c.round === 2, (text, c) => (c.reviewPath
    ? text.includes(`A prior review flagged issues in ${c.reviewPath}.`) && text.includes(`rework=READ ${c.reviewPath}`) && text.includes('REVIEW-CLAIMS RISK-GAP-NOTE')
      && text.includes('gap under its "## Blocking gaps" heading through the DECISION MATRIX below: fix it or\n   log it. SORTED-REVIEW-NOTE REVIEW-CLAIMS') === c.site.reviewSorted
      && text.includes('every finding and gap in it, at every tier,') === !c.site.reviewSorted
    : text.includes('was not green') && text.includes('\nrework=\n'))), 'a later round reads its review when one flagged issues, works on the blocking gaps alone of one that sorts them, and reruns the gate when none did');
  ok(each(() => true, (text, c) => text.includes(`\n   READ ${DEVELOPER_NIT_REVIEW} too, a blind review that found only nits, and route each of its findings the same way.\n`)
    === Boolean(c.site.nitPath)), 'a nit-only review handed on beside the review ends the rework, in the closing pass too, and is absent when none is');
  ok(each(() => true, (text, c) => text.includes(c.values.COMMIT ? 'never commit, reset or revert' : 'never unstage, restage or revert')),
    'COMMIT picks the staging rule');
}

section('developer.mjs: featureDevelopPrompt, sectionDevelopPrompt and fixDevelopPrompt');
for (const role of DEV_FRAMES) {
  const renders = role.renders(role.record);
  const each = (has) => role.cases.every((c, i) => has(renders[i], c));
  ok(each((text) => ['OPENING-TEXT', 'LEDGER-NOTE', 'ZONES-TEXT', 'STAGING-TEXT'].every((part) => text.includes(part))),
    `the ${role.name} holds the opening, the ledger note, the zones and the staging rule in every branch`);
  ok(each((text, c) => text.includes('REWORK-TEXT') === (c.site.rework !== '')), `the ${role.name} holds a rework text only when one is set`);
  ok(each((text, c) => text.includes(`CLASSIFY blk-${role.mode} r${c.round} BASE-TREE`) && text.includes(`SELF-REVIEW ${role.mode}`)
    && text.includes(`SCOPE-${role.mode.toUpperCase()}.`)), `the ${role.name} hands its mode, its round and its classify base to its steps`);
  ok(each((text) => text.includes('\nPHASE-NOTES CARRY-FROM\n')), `the ${role.name} hands its carry round to the phase notes`);
  ok(each((text, c) => text.includes('TEST-CMD') === Boolean(c.values.GATES.test) && text.includes('no test gate configured') === !c.values.GATES.test),
    `the ${role.name} names the test gate when one is set and says none is configured otherwise`);
}
{
  const [feature, sectionFrame] = DEV_FRAMES;
  const harness = (text, c) => text.includes('If the harness is missing: TEST-SETUP.') === Boolean(c.values.GATES.testSetup && !c.site.rework);
  const featureGate = { green: 'until it is GREEN — build: BUILD-CMD', 'build-only': 'until it is GREEN (build-only: the build must pass; this block has no verification to run) — build: BUILD-CMD' };
  const sectionGate = {
    green: 'GATE EXPECTATION: green — this block\'s selector tests must RUN and PASS',
    'build-only': 'GATE EXPECTATION: build-only — no test pass/fail requirement',
    'red-baseline': 'GATE EXPECTATION: red-baseline — AUTHOR this block\'s tests',
  };
  const featureRenders = feature.renders(feature.record);
  const sectionRenders = sectionFrame.renders(sectionFrame.record);
  ok(feature.cases.every((c, i) => featureRenders[i].includes(featureGate[c.p.gate]) && harness(featureRenders[i], c)),
    'the feature frame runs the gate of the block\'s gate and names the harness setup only in a first build with a test setup');
  ok(sectionFrame.cases.every((c, i) => sectionRenders[i].includes(sectionGate[c.p.gate]) && harness(sectionRenders[i], c)),
    'the section frame states the expectation of the block\'s gate and names the harness setup only in a first build with a test setup');
}
{
  const fix = DEV_FRAMES[2];
  const renders = fix.renders(fix.record);
  ok(fix.cases.every((c, i) => renders[i].includes('\nREPORTED e-1:FIXED e-2:STALE\n') === (c.round > 1)),
    'the fix frame lists the last reported statuses in a later round alone');
}

section('developer.mjs: developPrompt over the three frames');
{
  const DEVELOP_FRAME = {
    feature: (p, round, site) => featureDevelopPrompt(FEATURE_FRAME_INPUT, p, round, site),
    section: (p, round, site) => sectionDevelopPrompt(FEATURE_FRAME_INPUT, p, round, site),
    fix: (p, round, site) => fixDevelopPrompt(FIX_FRAME_INPUT, p, round, site),
  };
  const modes = Object.keys(DEVELOP_FRAME);
  for (const mode of modes) {
    const text = developPrompt({ ...DEVELOPER_INPUT, DEVELOP_FRAME }, { id: `blk-${mode}`, mode, gate: 'green' }, 1, null, {});
    const head = mode === 'fix' ? `\nYou are the FIXER. Resolve the verified issues in BLOCK-REF blk-${mode}.` : `\nYou are the DEVELOPER. Implement BLOCK-REF blk-${mode}.`;
    ok(text.startsWith(head) && modes.every((m) => text.includes(`SCOPE-${m.toUpperCase()}.`) === (m === mode))
      && text.includes(`CLASSIFY blk-${mode} r1 STEP0-TREE`) && !text.includes('undefined'),
    `developPrompt renders the ${mode} frame for a ${mode} block, with the call values it builds`);
  }
}

section('acceptance-verifier.mjs: acceptancePrompt');
{
  const renders = ACCEPTANCE_ROLE.renders(ACCEPTANCE_INPUT);
  ok(ACCEPTANCE_CASES.every((c, i) => renders[i].startsWith(`ACCEPTANCE ${c.p.mode} ${c.p.id} r${c.round}\n`)),
    'each call renders the frame of its block\'s mode with its block and its round');
  ok(ACCEPTANCE_CASES.every((c, i) => renders[i].endsWith(`\n${JSON.stringify(c.values)}`)),
    'each call hands its frame the fourteen call values in their order, a default for each one the site leaves out');
  ok(ACCEPTANCE_CASES.every((c, i) => !c.site?.absent === renders[i].endsWith(`"absent":${JSON.stringify(ACCEPTANCE_INPUT.NOTHING_ABSENT)}}`)),
    'a call with no absent hands its frame NOTHING_ABSENT of its record, and a call with one hands that one');
}

section('acceptance-verifier.mjs: planAcceptancePrompt');
{
  const renders = PLAN_ACCEPTANCE_ROLE.renders(PLAN_ACCEPTANCE_INPUT);
  const each = (has) => PLAN_ACCEPTANCE_CASES.every((c, i) => has(renders[i], c));
  ok(each((text, c) => text.includes(`\n7. WRITE ${DEV_LAUNCH_DIR}/acceptance-review-${c.p.id}-r${c.round}.md (create ${DEV_LAUNCH_DIR}/ if needed) BEFORE step 8 STEP8-GAP r${c.round} ${c.site.absent.pulled}. ${REPLACE_NOTE_ATTEMPT} ${WROTE_NOTE} It holds the\n`)),
    'step 7 names the acceptance file of the block and round, the launch folder, the launch note and the wrote note in every branch');
  ok(each((text, c) => text.includes(`\n2. EARLIER-FINDINGS ${c.p.id} REVIEW-1 ${c.site.absent.dismissed} GRADED REVIEW-1\n`)
    && text.includes(`REVIEW-STATUS r${c.round} 1,2 true`)),
  'the earlier-findings step gets the block, the earlier reviews, whether the DISMISSED file is absent and the reviews it grades, and the review status whether the round\'s review held findings');
  ok(each((text, c) => text.includes(`\n6. RISK-AUDIT ${c.p.id} 1,2 r${c.round} {"1":"SNAP-1"} INDEX-TREE\n`)),
    'the risk audit step gets the block id, the risk rounds, the round, the snapshots and the index tree');
  ok(each((text, c) => {
    const isSection = c.p.mode === 'section';
    return text.includes('half-converted block is not done') === isSection && text.includes('Run the FULL gates (GATES above)') === !isSection
      && text.includes('TEST-CMD') === (isSection && Boolean(c.values.GATES.test)) && text.includes('(none)') === (isSection && !c.values.GATES.test);
  }), 'a section block takes the section reachability step and the scoped gate step, which names the test gate or (none), and a feature block the full gates');
}

section('acceptance-verifier.mjs: fixAcceptancePrompt');
{
  const renders = FIX_ACCEPTANCE_ROLE.renders(FIX_ACCEPTANCE_INPUT);
  const each = (has) => FIX_ACCEPTANCE_CASES.every((c, i) => has(renders[i], c));
  ok(each((text, c) => text.includes(`\n7. WRITE ${DEV_LAUNCH_DIR}/acceptance-review-${c.p.id}-r${c.round}.md (create ${DEV_LAUNCH_DIR}/ if needed) BEFORE step 8 STEP8-GAP r${c.round} ${c.site.absent.pulled}. ${REPLACE_NOTE_ATTEMPT} ${WROTE_NOTE} It holds the\n`)),
    'step 7 names the acceptance file of the block and round, the launch folder, the launch note and the wrote note in every branch');
  ok(each((text, c) => text.includes(`\n2. EARLIER-FINDINGS ${c.p.id} REVIEW-1 ${c.site.absent.dismissed} GRADED REVIEW-1\n`)
    && text.includes(`REVIEW-STATUS r${c.round} 1,2 true`)),
  'the fix frame hands the earlier-findings step the reviews it grades and the review status whether the round\'s review held findings');
  const listed = (ids, none) => ids.map((id) => `     - ${id}`).join('\n') || `     (${none})`;
  const lists = [
    ['claimedFixed', 'none claimed fixed', 'The developer claims these issues FIXED:\n', '\n   For EACH, read its full entry in its block'],
    ['claimedStale', 'none reported stale', 'The developer reports these issues STALE (already absent from the current code):\n', '\n   For EACH, read its full entry and confirm'],
    ['reportedSkipped', 'none reported skipped', 'The developer reports these issues SKIPPED:\n', "\n   Confirm each one's"],
    ['reportedFailed', 'none reported failed', 'The developer reports these issues FAILED, each a fix it reverted or could not make:\n', '\n   A FAILED entry'],
  ];
  for (const [name, none, head, tail] of lists) {
    ok(each((text, c) => text.includes(`${head}${listed(c.site[name], none)}${tail}`)), `the ${name} list renders its ids, or "(${none})" when it is empty`);
  }
  ok(each((text, c) => text.includes(c.site.unreportedIssues === null
    ? 'left open, and it fails acceptance. Read every entry of the block to find each one.\n'
    : `The developer reported none of these entries of the pass:\n${listed(c.site.unreportedIssues, 'none: it reported every entry')}\n4. `)),
  'an unreported list of null asks for every entry, and a list renders its ids or says the developer reported every entry');
  ok(each((text, c) => {
    const [number, other] = c.values.COMMIT ? ['10', '9'] : ['9', '10'];
    const kind = { true: c.values.COMMIT ? 'DELETE ' : 'LIST ', false: '' }[c.p.continues];
    return text.includes(`\n${number}. ${kind}LANDED BRANCHES`) && !text.includes(`\n${other}. `);
  }), 'the LANDED BRANCHES step is 10 in commit mode and 9 outside it, and deletes or lists branches only for a block that continues parked work');
  ok(each((text, c) => text.includes('An entry with an "- origin:" line holds') === (c.p.continues || (c.p.pulls === true && !c.site.absent.pulled))
    && text.includes('the developer restored that branch') === c.p.continues), 'the origin text follows originMayApply and the branch text follows ownContinues');
  ok(each((text, c) => text.includes('OVERRIDE: ') === !c.site.absent.dismissed && text.includes(' of an entry or a pulled entry') === c.values.PROACTIVE
    && text.includes(`GAP-BAR fix r3 ${c.site.absent.dismissed}`) === (c.round === 3) && text.includes('the GAP BAR above sorts as not blocking') === (c.round === 3)),
  'the override follows the DISMISSED file, the pulled-entry wording follows PROACTIVE, and the gap bar and its fix_check rule follow a round that sorts gaps');
}

section('develop role units: schemas');
{
  eq(JSON.stringify(schemaFields(QUALITY_SCHEMA)), JSON.stringify({
    required: ['wrote_file', 'clean', 'issue_count', 'defect_count'], properties: ['wrote_file', 'clean', 'issue_count', 'defect_count', 'contested_dismissals'],
  }), 'the quality reviewer schema requires four fields and holds the optional contested_dismissals');
  const sweepFields = ['wrote_file', 'complete', 'gap_count', 'suite_result'];
  eq(JSON.stringify(schemaFields(SWEEP_SCHEMA)), JSON.stringify({ required: sweepFields, properties: sweepFields }),
    'the sweep agent schema holds and requires its four fields');
  const parkFields = ['saved', 'cleared', 'gates_green', 'commit_sha', 'entry_written'];
  eq(JSON.stringify(schemaFields(parkSchema('fix'))), JSON.stringify({
    required: [...parkFields, 'superseded_entries'], properties: [...parkFields, 'superseded_entries', 'notes'],
  }), 'the park schema of a fix block holds and requires superseded_entries, beside five required fields and the optional notes');
  for (const mode of ['feature', 'section']) {
    eq(JSON.stringify(schemaFields(parkSchema(mode))), JSON.stringify({ required: parkFields, properties: [...parkFields, 'notes'] }),
      `the park schema of a ${mode} block holds five required fields and the optional notes, and no superseded_entries`);
  }
}

section('developer.mjs: developSchema');
{
  const statuses = ['FIXED', 'STALE', 'FAILED'];
  const schemaOf = (values, mode, closing, round1) => developSchema({ PROACTIVE: false, COMMIT: false, PULLED_STATUSES: statuses, ...values }, mode, closing, round1);
  const holds = (schema, field) => field in schema.properties && schema.required.includes(field);
  const lacks = (schema, field) => !(field in schema.properties) && !schema.required.includes(field);
  const baseRequired = ['plan_obtained', 'relayed_request', 'build_passed', 'test_outcome', 'tests_run_count', 'full_suite_outcome', 'unstaged_confirmed',
    'needs_user', 'plan_amendments', 'dismissed_count', 'backlog_entries', 'backlog_blocks', 'review_needed', 'risk_snapshot'];
  const baseOptional = ['verification_method', 'gate_output'];
  const calls = ['feature', 'section', 'fix'].flatMap((mode) => [false, true].flatMap((closing) => [true, false].flatMap((round1) =>
    [false, true].flatMap((PROACTIVE) => [false, true].map((COMMIT) => schemaOf({ PROACTIVE, COMMIT }, mode, closing, round1))))));
  ok(calls.every((s) => baseRequired.every((f) => holds(s, f)) && baseOptional.every((f) => f in s.properties && !s.required.includes(f))),
    'every call holds the fourteen required base fields and the optional verification_method and gate_output');
  const roundOne = ['baseline_dirty_files', 'baseline_index_tree', 'earlier_files'];
  const uncommitted = schemaOf({ COMMIT: false }, 'feature', false, true);
  ok(roundOne.every((f) => holds(uncommitted, f)) && lacks(uncommitted, 'baseline_staged_files'),
    'round 1 outside commit mode holds baseline_dirty_files, baseline_index_tree and earlier_files, and no baseline_staged_files');
  const committed = schemaOf({ COMMIT: true }, 'feature', false, true);
  ok([...roundOne, 'baseline_staged_files'].every((f) => holds(committed, f)), 'round 1 in commit mode also holds baseline_staged_files');
  const later = schemaOf({ COMMIT: true }, 'feature', false, false);
  ok([...roundOne, 'baseline_staged_files'].every((f) => lacks(later, f)), 'a later round holds none of the four round-1 fields');
  const proactive = schemaOf({ PROACTIVE: true }, 'feature', false, true);
  ok(holds(proactive, 'pulled_results') && proactive.properties.pulled_results.items.properties.status.enum === statuses
    && lacks(schemaOf({}, 'feature', false, true), 'pulled_results'), 'only PROACTIVE holds pulled_results, whose status names are PULLED_STATUSES');
  const fixFirst = schemaOf({}, 'fix', false, true);
  const fixLater = schemaOf({}, 'fix', false, false);
  ok(['results', 'restore_failed', 'restored_branches'].every((f) => holds(fixFirst, f)) && holds(fixLater, 'results')
    && lacks(fixLater, 'restore_failed') && lacks(fixLater, 'restored_branches') && lacks(schemaOf({}, 'section', false, true), 'results'),
    'a fix block holds results, and in round 1 restore_failed and restored_branches');
  ok(holds(schemaOf({}, 'feature', true, false), 'recorded_entries') && lacks(schemaOf({}, 'feature', false, false), 'recorded_entries'),
    'only the closing pass holds recorded_entries');
  ok(uncommitted.properties.relayed_request === RELAYED_REQUEST, 'the developer, a first agent, takes the shared relay field');
}

section('acceptance-verifier.mjs: acceptanceSchema');
{
  const TERMS = { SORTED_PASS_TERM: 'SORTED-PASS-TERM', STAGED_TERM: 'STAGED-TERM', SWEEP_GAP: 'SWEEP-GAP' };
  const optional = ['regression', 'gap_count', 'suite_result'];
  const commitFields = ['committed', 'commit_sha', 'commit_subject', 'tree_matches', 'tree_clean'];
  const backlogFields = ['backlog_entries', 'backlog_blocks'];
  // The fields the schema holds for each set of its inputs.
  const fieldsOf = ({ PROACTIVE, COMMIT }, mode, sorts) => [
    'index_matched', 'index_tree', 'plan_obtained', 'wrote_file', 'pass', 'staged', 'earlier_reviews_read', 'risk_misclassified', ...optional,
    ...(PROACTIVE ? ['pulled_checks'] : []), ...(COMMIT ? commitFields : []),
    ...(mode === 'fix' ? ['fix_checks', 'branches_kept', ...backlogFields] : ['reachable', 'evidence_recorded', ...(sorts ? backlogFields : [])]),
  ].sort();
  // A full round, a late round and the closing pass, by whether the round sorts its gaps and whether it is the closing pass.
  const calls = ['feature', 'section', 'fix'].flatMap((mode) => [[false, false], [true, false], [true, true]].flatMap(([sorts, closing]) => [false, true].flatMap((PROACTIVE) =>
    [false, true].map((COMMIT) => ({ values: { PROACTIVE, COMMIT }, mode, sorts, closing, schema: acceptanceSchema({ ...TERMS, PROACTIVE, COMMIT }, mode, sorts, closing) })))));
  for (const c of calls) {
    const name = `${c.mode}${c.sorts ? ' sorting' : ''}${c.closing ? ' closing' : ''} PROACTIVE=${c.values.PROACTIVE} COMMIT=${c.values.COMMIT}`;
    const expected = fieldsOf(c.values, c.mode, c.sorts);
    eq(JSON.stringify(Object.keys(c.schema.properties).sort()), JSON.stringify(expected), `the ${name} schema holds the fields its inputs gate and no other`);
    eq(JSON.stringify([...c.schema.required].sort()), JSON.stringify(expected.filter((f) => !optional.includes(f))),
      `the ${name} schema requires each of them but regression, gap_count and suite_result`);
  }
  ok(calls.every((c) => c.schema.properties.staged.description === TERMS.STAGED_TERM), 'the staged description is STAGED_TERM of the record in every mode');
  ok(calls.every((c) => c.schema.properties.pass.description.startsWith(TERMS.SORTED_PASS_TERM) === c.sorts
    && c.schema.properties.pass.description.includes('It is false when a pulled entry leaves a gap') === (c.values.PROACTIVE && !c.closing)),
  'the pass description is SORTED_PASS_TERM of the record in a round that sorts gaps, and a pulled gap fails every acceptance but the closing one');
  ok(calls.filter((c) => c.mode === 'fix').every((c) =>
    c.schema.properties.fix_checks.items.properties.actually_fixed.description.includes('A path your GAP BAR sorts as not blocking leaves either true') === c.sorts),
  'a fix_check stays true for a path that does not block only in a round that sorts gaps');
  ok(calls.every((c) => c.schema.properties.risk_misclassified.description.includes(TERMS.SWEEP_GAP)), 'the risk_misclassified description holds SWEEP_GAP of the record');
}
