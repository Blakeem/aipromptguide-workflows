// Each role unit under workflows/refine/src/roles/ and workflows/decide/src/roles/ builds its prompt from its
// input record alone, so plain Node imports it here and renders each prompt with no engine around it.
import { CRITIC_SCHEMA, criticPrompt } from '../workflows/refine/src/roles/critic.mjs';
import { EDITOR_SCHEMA, editorPrompt } from '../workflows/refine/src/roles/editor.mjs';
import { OPEN_SCHEMA, openPrompt } from '../workflows/decide/src/roles/opening-investigator.mjs';
import { CHALLENGE_SCHEMA, challengePrompt } from '../workflows/decide/src/roles/challenger.mjs';
import { RANKING, FLIP_GRADES, DECIDE_SCHEMA, decidePrompt } from '../workflows/decide/src/roles/decider.mjs';
import { REVIEW_SCHEMA, reviewPrompt } from '../workflows/decide/src/roles/reviewer.mjs';
import { formatAddress, formatWriteStepWithFolder, formatWriteStep, REPLACE_NOTE_REPLAY, WROTE_NOTE, FILE_WRITE_NOTE, READ_FIRST_NOTE } from '../workflows/shared/bus/file-transport.mjs';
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
