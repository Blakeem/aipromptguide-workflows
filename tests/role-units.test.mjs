// Each role unit under workflows/refine/src/roles/ builds its prompt from its input record alone, so plain Node
// imports it here and renders each prompt with no engine around it.
import { CRITIC_SCHEMA, criticPrompt } from '../workflows/refine/src/roles/critic.mjs';
import { EDITOR_SCHEMA, editorPrompt } from '../workflows/refine/src/roles/editor.mjs';
import { address, write, REPLACE_NOTE_REPLAY, WROTE_NOTE, FILE_WRITE_NOTE, READ_FIRST_NOTE } from '../workflows/shared/bus/file-transport.mjs';
import { section, ok, eq } from './harness.mjs';

const STATE_DIR = 'E:/state/runs/r-refine';
const SHARED = {
  ENV: 'ENV-TEXT\n', TEXT_KINDS: 'TEXT-KINDS', STATE_DIR, LAUNCH_N: 2,
  NEEDS_USER: address(STATE_DIR, 'NEEDS-USER.md'), DISMISSED: address(STATE_DIR, 'DISMISSED-PLAN.md'),
  WROTE_NOTE, FILE_WRITE_NOTE, READ_FIRST_NOTE,
};
const CRITIC_INPUT = {
  ...SHARED, SEVERITY: 'major', VALID_SEVERITY: ['blocking', 'major', 'minor'],
  critiqueFile: (r) => address(`${STATE_DIR}/launch-2`, `plan-critique-${r}.md`), write, REPLACE_NOTE_REPLAY,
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
