// Each role unit under workflows/refine/src/roles/, workflows/decide/src/roles/, workflows/investigate/src/roles/,
// workflows/brainstorm/src/roles/ and workflows/docs/src/roles/ builds its prompt from its input record alone, so
// plain Node imports it here and renders each prompt with no engine around it.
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
import { RELAYED_REQUEST } from '../workflows/shared/relay-field.mjs';
import {
  formatAddress, formatWriteStepWithFolder, formatWriteStep, REPLACE_NOTE_REPLAY, REPLACE_NOTE_RELAUNCH, WROTE_NOTE, FILE_WRITE_NOTE, READ_FIRST_NOTE,
} from '../workflows/shared/bus/file-transport.mjs';
import { section, ok, eq } from './harness.mjs';

const STATE_DIR = 'E:/state/runs/r-refine';
const SHARED = {
  ENV: 'ENV-TEXT\n', TEXT_KINDS: 'TEXT-KINDS', STATE_DIR, LAUNCH_N: 2,
  NEEDS_USER: formatAddress(STATE_DIR, 'NEEDS-USER.md'), DISMISSED: formatAddress(STATE_DIR, 'DISMISSED-PLAN.md'),
  WROTE_NOTE, FILE_WRITE_NOTE, READ_FIRST_NOTE,
};
const CRITIC_INPUT = {
  ...SHARED, SEVERITY: 'major', VALID_SEVERITY: ['blocking', 'major', 'minor'],
  critiqueFile: (r) => formatAddress(`${STATE_DIR}/launch-2`, `plan-critique-${r}.md`), formatWriteStepWithFolder, REPLACE_NOTE_REPLAY,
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
  eq(JSON.stringify(EDITOR_SCHEMA.required), JSON.stringify(['wrote_file', 'folded', 'declined', 'plan_parses', 'needs_user', 'questions']),
    'the schema requires its six fields');
}

// Each decide record holds only the names its entry wrapper passes, so a builder that reads another name renders undefined or throws.
const LAUNCH_DIR = 'E:/state/runs/r-decide/launch-1';
const invFile = (k) => formatAddress(`${LAUNCH_DIR}/investigations`, `i${k}.md`);
const list = (paths) => paths.map((p) => `  - ${p}`).join('\n');
const NOTES = { REPLACE_NOTE_REPLAY, WROTE_NOTE, FILE_WRITE_NOTE, READ_FIRST_NOTE };
const NOTE_TAIL = `${REPLACE_NOTE_REPLAY} ${WROTE_NOTE} ${FILE_WRITE_NOTE} ${READ_FIRST_NOTE}`;
const RULES = { CONTRIBUTION_DEFECT: 'CONTRIBUTION-DEFECT', TIE_RULE: 'TIE-RULE', FLIP_RULE: 'FLIP-RULE' };
const DECISION_FILE = formatAddress(LAUNCH_DIR, 'decision.md');
const REVIEW_FILE = formatAddress(LAUNCH_DIR, 'review.md');
const OPEN_INPUT = { ENV: 'ENV-TEXT', REPO: 'E:/repo', invFile, formatWriteStepWithFolder, ...NOTES };
const CHALLENGE_INPUT = { ENV: 'ENV-TEXT', list, invFile, formatWriteStep, ...NOTES };
const DECIDE_INPUT = { ENV: 'ENV-TEXT', REPO: 'E:/repo', list, ...RULES, DECISION_FILE, formatWriteStep, ...NOTES };
const REVIEW_INPUT = {
  ENV: 'ENV-TEXT', TESTBED: 'a testbed', list, ...RULES, DECISION_FILE, REVIEW_FILE,
  SCRIPTS_DIR: formatAddress(LAUNCH_DIR, 'scripts'), formatWriteStep, ...NOTES,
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
  ok(text.includes(`WRITE ${REVIEW_FILE}. ${NOTE_TAIL}`), 'the write step names the review file and the four notes');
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
  const reviewFields = ['wrote_file', 'defects', 'edits', 'flags', 'ranking', 'flip'];
  eq(JSON.stringify(schemaFields(REVIEW_SCHEMA)), JSON.stringify({ required: reviewFields, properties: reviewFields }),
    'the reviewer schema holds and requires its six fields');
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
  WROTE_NOTE, FILE_WRITE_NOTE, READ_FIRST_NOTE,
});
const investigatorRecord = (priorRounds) => ({
  ...searchRecord(priorRounds), LAST_ROUND: priorRounds + 3, STATE_DIR: INV_STATE_DIR,
  REPLACE_NOTE_RELAUNCH: 'OPTION-REPLACE-NOTE', DETERMINATION_REPLACE_NOTE: 'DETERMINATION-REPLACE-NOTE',
});
const acceptanceCriticRecord = (priorRounds) => ({
  ...searchRecord(priorRounds), reviewFile: (r) => formatAddress(INV_LAUNCH_DIR, `acceptance-review-r${r}.md`),
  newLines: (round, since) => `NEW-LINES ${since}-${round}`, formatWriteStepWithFolder, REPLACE_NOTE_REPLAY,
});
// The run's first round, a later round and its last round, each with and without a review path.
const investigatorRenders = (record, priorRounds) => [1, 2, 3].flatMap((k) =>
  ['', INV_REVIEW].map((reviewPath) => investigatePrompt(record, priorRounds + k, reviewPath)));
const acceptanceCriticRenders = (record, priorRounds) => [1, 2].flatMap((k) => [[], ['opt-a']].flatMap((ids) =>
  ['', 'coverage', 'saturation'].flatMap((claimKind) => [false, true].map((det) =>
    critiquePrompt(record, priorRounds + k, ids, claimKind, det, priorRounds + 1)))));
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
  ok(critiquePrompt(acceptanceCriticRecord(0), 3, [], '', false, 1).includes(`WRITE ${INV_LAUNCH_DIR}/acceptance-review-r3.md (create ${INV_LAUNCH_DIR}/ if needed). ${NOTE_TAIL} Per option`),
    'the write step names the round\'s review file, the folder to create and the four notes');
  ok(critiquePrompt(acceptanceCriticRecord(3), 4, [], '', true, 4).includes('This search resumes after round 3'),
    'a resumed first round names the prior rounds');
}

section('investigator.mjs: investigatePrompt');
{
  const text = investigatePrompt(investigatorRecord(0), 1, '');
  ok(text.includes(`\n${WROTE_NOTE} ${FILE_WRITE_NOTE} ${READ_FIRST_NOTE}\nReturn via the schema, option_ids included.`),
    'the last note line holds the three write notes');
  ok(text.includes('OPTION-REPLACE-NOTE'), 'the prompt sends the option replace note of its record');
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
  REPLACE_NOTE_REPLAY, WROTE_NOTE, FILE_WRITE_NOTE,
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
const DOCS_NOTES = { REPLACE_NOTE_RELAUNCH, WROTE_NOTE, FILE_WRITE_NOTE, READ_FIRST_NOTE };
const GATHERER_INPUT = { ENV: 'ENV-TEXT', TESTBED_ENV: '\nTESTBED-TEXT', KIND_GUIDE, OUT_DIR: DOCS_OUT, ...DOCS_NOTES };
const GAP_GATHERER_INPUT = { ...GATHERER_INPUT, INDEX_FILE: DOCS_INDEX, SCRUB_RULES: 'SCRUB-RULES' };
const SCRUBBER_INPUT = {
  OUT_DIR: DOCS_OUT, VERBATIM_RULE: 'VERBATIM-RULE', WRITE_BOUNDARY: 'WRITE-BOUNDARY', SCRUB_RULES: 'SCRUB-RULES', FILE_WRITE_NOTE, READ_FIRST_NOTE,
};
const CURATOR_INPUT = { ENV: 'ENV-TEXT', TESTBED_ENV: '\nTESTBED-TEXT', OUT_DIR: DOCS_OUT, INDEX_FILE: DOCS_INDEX, FIDELITY_N: 3, ...DOCS_NOTES };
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
