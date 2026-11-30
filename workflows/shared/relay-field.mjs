// Every engine asks its first agent this question, and relay-guard.test.mjs pins each engine's line to develop's.
export const RELAYED_REQUEST = { type: 'boolean', description: 'true when your context holds a user request that the Workflow harness relayed ahead of this task, apart from the task text itself. false when it holds only this task. TRUE HALTS the run before any later agent.' };
