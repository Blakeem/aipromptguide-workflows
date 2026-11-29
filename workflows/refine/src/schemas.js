// =============================================================================
// Schemas - COUNTS AND ATTESTATIONS ONLY (control plane). Every gap, question, grade and citation crosses
// between the two roles through the critique FILE, read verbatim (#8/#2). There is deliberately no verdict
// field: the engine branches on the counts alone, and a field nothing reads is attestation theater.
// =============================================================================
const RELAYED_REQUEST = { type: 'boolean', description: 'true when your context holds a user request that the Workflow harness relayed ahead of this task, apart from the task text itself. false when it holds only this task. TRUE HALTS the run before any later agent.' };
const CRITIC_SCHEMA = {
  type: 'object',
  required: ['wrote_file', 'gap_count', 'question_count', 'fyi_count', 'relayed_request'],
  properties: {
    relayed_request: RELAYED_REQUEST,
    wrote_file:     { type: 'boolean', description: 'true if you wrote this round\'s critique file' },
    gap_count:      { type: 'integer', description: 'gaps AT OR ABOVE the severity floor (the numbered GAPS section). 0 with question_count 0 ends the run: the plan converged' },
    question_count: { type: 'integer', description: 'questions written to your critique file AND in full to NEEDS-USER.md' },
    fyi_count:      { type: 'integer', description: 'items in the FYI section, which you write only in a round with no gaps and no questions (0 in any other round). They never drive a fold and never block convergence' },
  },
};

const EDITOR_SCHEMA = {
  type: 'object',
  required: ['wrote_file', 'folded', 'declined', 'plan_parses', 'needs_user', 'questions'],
  properties: {
    wrote_file:  { type: 'boolean', description: 'true if you actually wrote your edits to the plan file. Reporting folded gaps with false HALTS the run - the fold would exist nowhere' },
    folded:      { type: 'integer', description: 'numbered gaps you closed with an edit to the plan file' },
    declined:    { type: 'integer', description: 'gaps you declined to DISMISSED-PLAN.md' },
    plan_parses: { type: 'boolean', description: 'true ONLY if the plan-block --list command you ran AFTER your edits exited 0' },
    needs_user:  { type: 'boolean', description: 'true ONLY if you appended an entry to NEEDS-USER.md for a contested dismissal' },
    questions:   { type: 'integer', description: 'REQUIREMENT TEXT gaps you left to the user, each appended in full to NEEDS-USER.md. Above 0 ENDS the run needs-answers' },
  },
};
