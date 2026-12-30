export const meta = {
  name: 'investigate-cycle',
  description: 'Bounded exhaustive search, lean/file-bus design: ONE investigator per round hunts for an EXISTING answer that meets fixed PASS/FAIL criteria — writing each qualifier to options/<id>.md and every reject to an append-only DISQUALIFIED.md ledger it re-reads at the top of every round, so each round diverges from what already failed instead of circling — and an adversarial NON-BLIND critic verifies each new option against every criterion (and every citation against its source) before it counts. The loop ends when the investigator can EVIDENCE that no avenues remain and the critic agrees, not when the first answer works. Running out of rounds, running out of tokens, proving that nothing can qualify, stopping on critic-verified SATURATION (diminishing returns — the search stays OPEN, not closed) and STALLING on a round that added nothing at all are DIFFERENT terminal states and are never folded together. Each run-phase launch writes its round reviews and DETERMINATION.md in its own launch folder, the required launchDir arg that tools/launch.mjs reserves in the stateDir, so no launch replaces a review or a determination an earlier launch wrote. The harness only routes ids, paths + verdicts; every finding lives in files.',
  whenToUse: 'Find an answer that likely ALREADY EXISTS and qualify it against fixed pass/fail criteria — a library, tool, API, config, technique or precedent that must satisfy every constraint, plus the evidence that nothing better was left unsearched. The main agent authors the CRITERIA (the question, the pass/fail criteria, the evidence standard, the search space) in PLAN MODE, approves them with the user, runs MANDATORY phase:"refine" (an independent criteria critic returns gaps + blocking questions + criteria no evidence could settle), folds the answers back into the criteria file, then runs phase:"run" with the same runId. Use decide-cycle instead when no established answer exists and the real work is WEIGHING trade-offs among approaches the AI generates; brainstorm-cycle for creative variations a human picks between; to BUILD what the determination names, author it as a plan file, refine it with refine-cycle, then build it with develop-cycle.',
  phases: [
    { title: 'Refine', detail: 'MANDATORY first pass (refine phase only): an independent criteria critic reads the criteria and returns gaps, each quoting the criteria line it rests on or naming the section the criteria lack, blocking questions, and any criterion no evidence could settle either way. Writes nothing.' },
    { title: 'Investigate', detail: 'ONE investigator per round (sequential, which is what makes a single shared ledger safe): reads the criteria verbatim + the whole DISQUALIFIED.md ledger + the last critique, searches, self-checks every candidate against every criterion, writes options/<id>.md per qualifier, appends each reject to the ledger tagged with its round and carrying its source and locator (marking NEAR-MISS: the ones that failed exactly one criterion), flags a ledger line it can contradict with a citation, and writes DETERMINATION.md — the options, a comparison over the axes they DIFFER on, which to pick when, the near misses and the coverage evidence — on a terminating round AND on the last round the budget allows, where it is labelled a partial result.' },
    { title: 'Critique', detail: 'Adversarial non-blind critic — skipped only in a round that adds no option, flags no ledger line, claims no termination, owes no determination and is not this run\'s first round: verifies each new option and every unverified option file against every criterion and each citation against its source, writes its verdict as the first line of each file it judges, disqualifies what fails (appending to the same ledger), checks every ledger line added since the last critique against its source and locator and rules on each FLAG among them, re-checks every NEAR-MISS marker among those lines, attacks any exhaustion / no-solution / saturation claim, and, when a determination was written, corrects its ANSWER, COMPARISON, WHICH TO PICK WHEN and NEAR MISSES to match its verdicts and reports any other defect. Agreement on a claim ends the loop; a contested claim buys another round.' },
  ],
};
// Built by dynamic-workflow-bundler from src/entry.js. Edit the source, not this file.
// ../../shared/paths.mjs
const __dwfb_shared_paths_mjs_7178bf99 = Object.freeze(Object.defineProperty((() => {
const norm = (p) => String(p).replace(/\\/g, '/').replace(/\/+$/, '');
// The caller normalizes backslashes first.
const isAbsolutePath = (p) => /^([a-zA-Z]:)?\//.test(p);
const absUnder = (root, p) => { const n = norm(p); return (root && !isAbsolutePath(n)) ? `${root}/${n}` : n; };
// The one path identity rule: an operator may spell one folder with `.`, `..` or repeated slashes, and Windows
// folds case in a drive or UNC path. A POSIX path keeps its case, so a macOS spelling in another case is another path.
const pathKey = (p) => {
  const lead = /^(?:[a-zA-Z]:\/|\/\/|\/)?/.exec(p)[0];
  const segments = [];
  for (const segment of p.slice(lead.length).split('/')) {
    if (segment === '..') segments.pop();
    else if (segment && segment !== '.') segments.push(segment);
  }
  const path = `${lead}${segments.join('/')}`;
  return lead.length > 1 ? path.toLowerCase() : path;
};





;
return { __proto__: null, absUnder, isAbsolutePath, norm, pathKey }; })(), Symbol.toStringTag, { value: 'Module' }));
// ../../shared/args.mjs
const __dwfb_shared_args_mjs_1a74f874 = Object.freeze(Object.defineProperty((() => { const { norm, isAbsolutePath } = __dwfb_shared_paths_mjs_7178bf99;
;

// args arrives from the Workflow tool VERBATIM and unvalidated, so a structural typo in a hand-built
// payload dies here as a bare parse error naming the runtime. Name the payload and the fix instead.
const parseArgs = (raw) => {
  try {
    return typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch (e) {
    throw new Error('Invalid args JSON (' + e.message + '). The Workflow tool delivers args verbatim and unvalidated, so this is the payload the operator passed - validate the JSON locally (a missing } in a hand-built payload is the common cause) and relaunch.');
  }
};
// A form is { says, test }: `says` ends the sentence "args.<name> must be ...". A form only one
// engine needs lives in that engine's entry.
const RECORD = { says: 'an object', test: (v) => v !== null && typeof v === 'object' && !Array.isArray(v) };
// A free-text arg of another type would reach the prompts as [object Object] or a comma-joined list.
const STRING = { says: 'a string', test: (v) => typeof v === 'string' };
const TEXT = { says: 'a string with text', test: (v) => typeof v === 'string' && v.trim() !== '' };
;
// norm() cuts a bare root such as E:/ to a relative path, so the form refuses one.
const ABSOLUTE_PATH = { says: 'an absolute path below the file system root', test: (v) => typeof v === 'string' && isAbsolutePath(norm(v)) };
// An id may be a number, such as a position in a list. A number as the focus would give the agent no topic.
const FOCUS_ENTRY = {
  says: 'a string with text, or an object whose `focus` is a string when set and whose `id` is a string or a number when set, at least one of them a string with text',
  test: (v) => TEXT.test(v) || (RECORD.test(v)
    && ['string', 'undefined'].includes(typeof (v.focus ?? undefined))
    && ['string', 'number', 'undefined'].includes(typeof (v.id ?? undefined))
    && [v.focus, v.id].some(TEXT.test)),
};
// Every engine's value checks share this one throw site, so one scenario per flow spec covers it. Static lead
// clause: gen-flows labels the throw node from it. `consequence` is an optional sentence after the refused value.
const requireArg = (name, value, form, consequence = '') => {
  if (form.test(value)) return value;
  throw new Error(`Invalid arg: args.${name} must be ${form.says}; got ${JSON.stringify(value)}.${consequence ? ` ${consequence}` : ''}`);
};
const checkArg = (name, value, form, consequence) => ((value ?? null) === null ? value : requireArg(name, value, form, consequence));
// An optional repo may be absent or empty. An engine that needs one throws its own "required" message first.
// A target that is no object would read as an absent repo, so the run would never name the one it was given.
const checkTarget = (target) => {
  checkArg('target', target, RECORD, 'Pass { repo, lang, framework }.');
  if (target?.repo !== '') checkArg('target.repo', target?.repo, ABSOLUTE_PATH, 'Pass the absolute path of the repo, since a relative one would resolve under root.');
  for (const key of ['lang', 'framework']) checkArg(`target.${key}`, target?.[key], STRING);
};



;
;
// A lens or a source is a bare string or { id, focus }, and a missing part falls back to the other. A blank id
// beside a focus stays blank, so the caller's slug falls back to the entry's position. `keys` holds every key the
// caller reads, and another key throws, since an entry with a misspelled `focus` would run on its id alone.
const focusEntryOf = (name, value, keys) => {
  const unknown = RECORD.test(value) ? Object.keys(value).filter((key) => !keys.includes(key)) : [];
  const knownKeys = { says: `a string, or an object whose keys are all among ${keys.join(', ')}`, test: () => !unknown.length };

  requireArg(name, value, knownKeys, `Unknown key(s): ${unknown.map((key) => JSON.stringify(key)).join(', ')}.`);
  requireArg(name, value, FOCUS_ENTRY);
  if (typeof value === 'string') return { id: value, focus: value };
  const id = typeof value.id === 'number' ? String(value.id) : value.id;
  const focus = TEXT.test(value.focus) ? value.focus : id;
  return { id: (id ?? '') === '' ? focus : id, focus };
};
// norm() cuts a drive root such as E:/ to E:, and every run-state path under that is still absolute. It cuts a
// bare / to the empty text, and every run-state path under that is relative.
const ROOT_FOLDER = { says: 'an absolute path other than a bare /', test: (v) => ABSOLUTE_PATH.test(v) || (typeof v === 'string' && /^[a-zA-Z]:$/.test(norm(v))) };
// `extra` is the sentence an engine adds to the message, or the empty text.
const requireRoot = (A, extra) => {
  if (!A.root) {
    throw new Error(`args.root is required: pass the ABSOLUTE path the run-state should hang off (the checkout, or the plugin data dir the skill resolved, never the plugin install dir).${extra}`);
  }
  requireArg('root', A.root, ROOT_FOLDER, 'Every run-state path hangs off it, and an agent would resolve a relative one against its own working directory.');
};
// Static lead clause: gen-flows labels the throw node from it. No coercion: Number('') is a finite 0, and a
// fraction floored after its range check could become a 0 that switches a check off.
// `consequence` is the sentence that names what a bad bound does in the engine.
const numWith = (consequence) => (v, name, min, dflt, max = 1_000_000) => {
  if (v === undefined || v === null) return dflt;
  if (!Number.isInteger(v) || v < min || v > max) {
    throw new Error(`Invalid numeric arg: args.${name} must be an integer between ${min} and ${max}; got ${JSON.stringify(v)}. ${consequence}`);
  }
  return v;
};







;
return { __proto__: null, ABSOLUTE_PATH, FOCUS_ENTRY, RECORD, STRING, TEXT, checkArg, checkTarget, focusEntryOf, numWith, parseArgs, requireArg, requireRoot }; })(), Symbol.toStringTag, { value: 'Module' }));
// ../../shared/role-maps.mjs
const __dwfb_shared_role_maps_mjs_7699d660 = Object.freeze(Object.defineProperty((() => {
const VALID_MODELS = new Set(['opus', 'sonnet', 'haiku', 'fable']);
const VALID_EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max']);
const DEFAULT_EFFORT = 'high';
// Static lead clauses: gen-flows labels each throw node from them.
const roleMap = (keys, name, value, legal) => {
  if (value === undefined) return {};
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`Invalid role map: args.${name} must be an object that maps a role key to a value; got ${JSON.stringify(value)}.`);
  }
  const entries = Object.entries(value);
  for (const [role, setting] of entries) {
    if (!keys.includes(role)) {
      throw new Error(`Unknown role key in a role map: args.${name} names ${JSON.stringify(role)}, and the role keys are ${keys.join(' | ')}.`);
    }
    if (!legal.has(setting)) {
      throw new Error(`Illegal role value in a role map: args.${name}.${role} is ${JSON.stringify(setting)}, and it must be one of ${[...legal].join(' | ')}.`);
    }
  }
  return Object.fromEntries(entries);
};
// agentTypes values name subagents in the caller's registry, so only the keys have a fixed set. A key
// outside them must throw, or its subagent is dropped without a word.
const agentTypeMap = (value, keys) => {
  if (value === undefined) return {};
  const entries = (value !== null && typeof value === 'object' && !Array.isArray(value)) ? Object.entries(value) : null;
  const invalid = !entries || entries.some(([role, type]) => !keys.includes(role) || typeof type !== 'string' || !type.trim());
  if (invalid) {
    throw new Error(`Invalid agentTypes arg: args.agentTypes must map a role key (${keys.join(' | ')}) to a subagent type name; got ${JSON.stringify(value)}.`);
  }
  return Object.fromEntries(entries);
};
const roleOptsOf = (M, EF, AT) => (role, extra) => ({ model: M[role], effort: EF[role], ...(AT[role] ? { agentType: AT[role] } : {}), ...extra });
// A role with no default model gets no default effort either, since it follows another role.
const roleSettingsOf = (A, roleKeys, defaultModels, typedKeys = roleKeys) => {
  const defaultEfforts = Object.fromEntries(Object.keys(defaultModels).map((role) => [role, DEFAULT_EFFORT]));
  const M = { ...defaultModels, ...roleMap(roleKeys, 'models', A.models, VALID_MODELS) };
  const EF = { ...defaultEfforts, ...roleMap(roleKeys, 'efforts', A.efforts, VALID_EFFORTS) };
  const AT = agentTypeMap(A.agentTypes, typedKeys);
  return { M, EF, AT, roleOpts: roleOptsOf(M, EF, AT) };
};
const formatRoles = (roleKeys, M, EF, missing) => roleKeys.map((role) => `${role}=${M[role] ?? missing}/${EF[role] ?? missing}`).join(', ');
return { __proto__: null, DEFAULT_EFFORT, VALID_EFFORTS, VALID_MODELS, agentTypeMap, formatRoles, roleMap, roleOptsOf, roleSettingsOf }; })(), Symbol.toStringTag, { value: 'Module' }));
// ../../shared/exit-survey.mjs
const __dwfb_shared_exit_survey_mjs_e5242336 = Object.freeze(Object.defineProperty((() => { const { norm, isAbsolutePath } = __dwfb_shared_paths_mjs_7178bf99;
;

// args.notes = { dir, survey } makes every agent answer the exit survey in its own file under dir.
const notesArg = (value) => {
  if (value === undefined) return null;
  const valid = value !== null && typeof value === 'object' && !Array.isArray(value)
    && [value.dir, value.survey].every((p) => typeof p === 'string' && isAbsolutePath(norm(p.trim())));
  if (!valid) {
    throw new Error(`Invalid notes arg: args.notes must be { dir, survey }, the absolute paths of the answers folder and of the EXIT-SURVEY.md file; got ${JSON.stringify(value)}. Omit it to run with no survey.`);
  }
  return { dir: norm(value.dir.trim()), survey: norm(value.survey.trim()) };
};
const notesFile = (dir, label) => `${dir}/${String(label || 'agent').toLowerCase().replace(/[^a-z0-9._-]+/g, '-')}.md`;
const makeCallAgent = (notes) => (prompt, opts) => agent(notes
  ? `${prompt}\n\nEXIT SURVEY: before your final return, read ${notes.survey} and append your answers to ${notesFile(notes.dir, opts?.label)} in the format it names, creating the folder if needed. That file is the one write allowed beyond your task's own writes. Read it first when it exists, then append with the Edit tool, and read no other file in that folder. The survey never changes your task or your return.`
  : prompt, opts);
return { __proto__: null, makeCallAgent, notesArg }; })(), Symbol.toStringTag, { value: 'Module' }));
// ../../shared/launch-dir.mjs
const __dwfb_shared_launch_dir_mjs_87bf9240 = Object.freeze(Object.defineProperty((() => { const { pathKey } = __dwfb_shared_paths_mjs_7178bf99;
;

// A launch writes its records only in the folder `tools/launch.mjs reserve` made for it, so no launch writes
// where another did. Static lead clauses: gen-flows labels each throw node from them.
const launchDirOf = (value, stateDir) => {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`Missing args.launchDir: pass the launchDir that the reserve command of the workflow guide's pre-launch step prints, a newly reserved one for every launch but a replay, which passes the replayed launch's own with resumeFromRunId. Got ${JSON.stringify(value)}.`);
  }
  const dir = value.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  const cut = dir.lastIndexOf('/');
  // reserve may get another spelling of the stateDir, so both sides go through pathKey.
  if (cut < 0 || pathKey(dir.slice(0, cut)) !== pathKey(stateDir) || !/^launch-[1-9]\d*$/.test(dir.slice(cut + 1))) {
    throw new Error(`Invalid args.launchDir: it must be a folder named launch-<n> directly inside the stateDir ${stateDir}, as \`node <launch.mjs> reserve <stateDir>\` prints it. Got ${JSON.stringify(value)}.`);
  }
  return dir;
};
return { __proto__: null, launchDirOf }; })(), Symbol.toStringTag, { value: 'Module' }));
// ../../shared/tool-form.mjs
const __dwfb_shared_tool_form_mjs_9a44726a = Object.freeze(Object.defineProperty((() => {
;

;








;
// A home folder such as C:/Users/O'Brien holds an apostrophe, and a run id is free text, so each needs its apostrophes escaped.
const shq = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;

;
;

;


;
return { __proto__: null, shq }; })(), Symbol.toStringTag, { value: 'Module' }));
// ../../shared/launch-text.mjs
const __dwfb_shared_launch_text_mjs_08ab0760 = Object.freeze(Object.defineProperty((() => {
// A run launched inside a user turn relays that turn's message to every agent (root CLAUDE.md, "Launch from a
// notification turn"), so every engine takes one text of the launch step and of the relay cause.
const LAUNCH_STEP = 'start the pre-launch command with run_in_background, end the turn, and call the Workflow tool in the turn its notification starts';
const formatReserveStep = (command) => `${LAUNCH_STEP}. That pre-launch command is ${command}, and launchDir is the folder it prints`;
const formatReplayStep = (command) => `${LAUNCH_STEP}. A replay keeps its launchDir, so that pre-launch command is ${command}, which reserves no launch folder`;
const formatNewLaunchDir = (launchDir) => `a newly reserved launchDir in place of ${launchDir}`;
const RELAY_CAUSE = 'The Workflow runtime does this when the run is launched inside a user turn, and it relays the message to every agent';
const NOTIFICATION_TURN_RULE = 'from a notification turn, as the root CLAUDE.md rule "Launch from a notification turn" says';
// Static lead clause: gen-flows labels the throw node from it, and every caller in an engine shares that one node.
const refuseRelayedRequest = (who, relaunch) => {
  throw new Error(`A user request was relayed into the context of the ${who} ahead of its task. ${RELAY_CAUSE}. ${relaunch}`);
};
return { __proto__: null, LAUNCH_STEP, NOTIFICATION_TURN_RULE, RELAY_CAUSE, formatNewLaunchDir, formatReplayStep, formatReserveStep, refuseRelayedRequest }; })(), Symbol.toStringTag, { value: 'Module' }));
// ../../shared/bus/file-transport.mjs
const __dwfb_shared_bus_file_transport_mjs_e1d916a9 = Object.freeze(Object.defineProperty((() => {
// The hand-off unit of the file bus: where a message sits, and the sentences that tell an agent how to write one.
// Each wording is its own export, since dwfb keeps every key of an object literal an engine imports.
// A function is named `format` plus the noun of the text it gives, and `WithFolder` marks the step that also names the folder to create.
const formatAddress = (base, name) => `${base}/${name}`;
const formatWriteStepWithFolder = (file) => {
  const cut = file.lastIndexOf('/');
  return cut < 0 ? `WRITE ${file}.` : `WRITE ${file} (create ${file.slice(0, cut)}/ if needed).`;
};
;
// A replay meets the files its interrupted attempt left in the launch folder, and the Write tool refuses to
// overwrite a file the agent has not read. An agent that ignores the refusal reports a file it never wrote.
const REPLACE_NOTE_REPLAY = 'The file exists before you write it only when an interrupted attempt of this launch left it, which a replay meets, so Read it first, if it exists, and then replace its entire content.';
// A launch that writes where an earlier launch wrote meets that launch's files, which the Write tool refuses the same way as the replay's.
const REPLACE_NOTE_RELAUNCH = "The file may hold an earlier launch's text, so Read it first, if it exists, and then replace its entire content.";

;

;
const WROTE_NOTE = 'A write the tool rejected has not written the file, so report a file as written (a wrote flag true, a count of files written, or the path or id of a file returned) only after the tool reported success.';
// Agents that edited files through a Bash command or a script it carried lost backslashes, in single quotes too.
const FILE_WRITE_NOTE = 'Write file content, and any script that edits a file, with the Write or Edit tool, since text sent through a Bash command can lose backslashes and alter backticks.';
const READ_FIRST_NOTE = 'Read a file with the Read tool before your first Edit of it, since the Edit tool refuses a file its agent has not read.';
return { __proto__: null, FILE_WRITE_NOTE, READ_FIRST_NOTE, REPLACE_NOTE_RELAUNCH, REPLACE_NOTE_REPLAY, WROTE_NOTE, formatAddress, formatWriteStepWithFolder }; })(), Symbol.toStringTag, { value: 'Module' }));
// ../../shared/bus/attest.mjs
const __dwfb_shared_bus_attest_mjs_076f365c = Object.freeze(Object.defineProperty((() => {
// A write counts only when the agent's return attests it with the literal true, never a truthy value such as 'true' or 1.
const isAttested = (ret, field) => ret?.[field] === true;



;
return { __proto__: null, isAttested }; })(), Symbol.toStringTag, { value: 'Module' }));
// ../../shared/relay-field.mjs
const __dwfb_shared_relay_field_mjs_c4915ae9 = Object.freeze(Object.defineProperty((() => {
// Every engine asks its first agent this question, and relay-guard.test.mjs pins each built script's line to this one.
const RELAYED_REQUEST = { type: 'boolean', description: 'true when your context holds a user request that the Workflow harness relayed ahead of this task, apart from the task text itself. false when it holds only this task. TRUE HALTS the run before any later agent.' };
return { __proto__: null, RELAYED_REQUEST }; })(), Symbol.toStringTag, { value: 'Module' }));
// roles/criteria-critic.mjs
const __dwfb_roles_criteria_critic_mjs_4672d943 = Object.freeze(Object.defineProperty((() => { const { RELAYED_REQUEST } = __dwfb_shared_relay_field_mjs_c4915ae9;
;

// The criteria critic role: its return schema and its prompt builder, which reads only its input record.
// An attestation, the gaps, the blocking questions, the criteria no evidence could settle and optional notes. This role writes no file, so its return carries them.
const CRITERIA_SCHEMA = {
  type: 'object',
  required: ['gaps', 'questions', 'unfalsifiable', 'relayed_request'],
  properties: {
    relayed_request: RELAYED_REQUEST,
    gaps: {
      type: 'array',
      description: 'the GAPS you found (procedure step 1)',
      items: {
        type: 'object',
        required: ['title', 'evidence'],
        properties: {
          title:      { type: 'string' },
          evidence:   { type: 'string', description: 'the line of the criteria file the gap rests on, quoted verbatim, or "absent: <section>" when the gap is a section the file lacks' },
          why:        { type: 'string', description: 'what the search would get wrong without it' },
          suggestion: { type: 'string', description: 'how to fix the criteria file. The operator checks it against the file first' },
        },
      },
    },
    questions: {
      type: 'array',
      description: 'blocking questions only the USER can answer',
      items: {
        type: 'object',
        required: ['question'],
        properties: {
          question:     { type: 'string' },
          why_blocking: { type: 'string', description: 'why the search is not safe to start without an answer' },
        },
      },
    },
    unfalsifiable: {
      type: 'array',
      description: 'the UNFALSIFIABLE criteria you found (procedure step 2)',
      items: {
        type: 'object',
        required: ['criterion'],
        properties: {
          criterion: { type: 'string' },
          why:       { type: 'string', description: 'what evidence would be needed, and why none can exist as written' },
        },
      },
    },
    notes: { type: 'string' },
  },
};

const criteriaPrompt = ({ ENV }) => `
You are an INDEPENDENT CRITERIA CRITIC (read-only). A search is about to be judged ENTIRELY against these
criteria. Find what would make that judgement impossible or wrong, not what would make the criteria
prettier. An empty result is a GOOD outcome.
${ENV}

PROCEDURE — three failure modes, and only these:
1. GAPS: a constraint the question plainly implies but no criterion states, a missing EVIDENCE STANDARD
   (what would count as proof that a criterion is met), or a search space so unbounded that no exhaustion
   claim over it could ever be evidenced. Each gap's evidence quotes, verbatim, the line of the criteria
   file it rests on, or reads "absent: <section>" when the gap is a section the file lacks. The operator
   checks each gap against that line before folding it, so a gap with neither a line nor an absent section
   behind it is not one.
2. UNFALSIFIABLE: a criterion no evidence could settle either way as written ("must be maintainable",
   "should be popular"), or one that CONTRADICTS another so nothing could satisfy both.
3. QUESTIONS: only what genuinely BLOCKS the search and only the USER can answer.
Do NOT write any file. Do NOT modify any repo, stage, or commit.
Return via the schema.`;
return { __proto__: null, CRITERIA_SCHEMA, criteriaPrompt }; })(), Symbol.toStringTag, { value: 'Module' }));
// roles/investigator.mjs
const __dwfb_roles_investigator_mjs_4a4be99d = Object.freeze(Object.defineProperty((() => { const { RELAYED_REQUEST } = __dwfb_shared_relay_field_mjs_c4915ae9; const { REPLACE_NOTE_RELAUNCH, WROTE_NOTE, FILE_WRITE_NOTE, READ_FIRST_NOTE } = __dwfb_shared_bus_file_transport_mjs_e1d916a9;
;
;

// The investigator role: its return schema and its prompt builder, which reads only its input record, its call values and the hand-off unit's exports.
// Two attestations, option ids, counts, one claim, one confidence and one flag. Every finding crosses to the critic through the files.

// Each enum is stated ONCE: the schema advertises it and the harness normalizes against it, so the two
// can never drift into accepting different words. Anything outside it is NO signal, not a value.
const CONFIDENCE = ['high', 'medium', 'low', 'none'];
const CLAIMS = ['none', 'exhausted', 'no_solution', 'saturated'];

const INVESTIGATE_SCHEMA = {
  type: 'object',
  required: ['relayed_request', 'wrote_files', 'option_ids', 'disqualified_added', 'flagged', 'rediscovered', 'next_avenue_confidence', 'claim', 'needs_user'],
  properties: {
    relayed_request:    RELAYED_REQUEST,
    wrote_files:        { type: 'boolean', description: 'true if you wrote every file steps 6 to 10 call for this round' },
    option_ids:         { type: 'array', items: { type: 'string' }, description: 'the <id> of each options/<id>.md you wrote THIS round, without the folder and the .md, re-proposals included. [] is a legitimate round' },
    disqualified_added: { type: 'integer', description: 'candidates you appended to the DISQUALIFIED ledger this round' },
    flagged:            { type: 'integer', description: 'FLAG lines you appended to the DISQUALIFIED ledger this round (step 7), 0 if none' },
    rediscovered:       { type: 'integer', description: 'closed candidates you met again this round, not re-appended (step 7)' },
    next_avenue_confidence: { type: 'string', enum: CONFIDENCE, description: 'the confidence on this round\'s r<N> NEXT: line (step 8)' },
    claim:              { type: 'string', enum: CLAIMS, description: 'this round\'s termination claim (step 9): none unless you can evidence one' },
    needs_user:         { type: 'boolean', description: 'true ONLY if a criteria contradiction or a user-only call blocks you before you can claim anything; you wrote a full entry to NEEDS-USER.md and cannot proceed. A no_solution claim resting on a contradiction is not one: leave this false' },
  },
};

const investigatePrompt = ({ ENV, LAST_ROUND, PRIOR_ROUNDS, resumedRound, STATE_DIR, OPTIONS_DIR, LEDGER, SEARCHED, NEEDS_USER, DETERMINATION, LAUNCH_N, ledgerLine, NEAR_MISS_RULE, NEAR_MISSES_SET, DETERMINATION_REPLACE_NOTE }, round, reviewPath) => `
You are the INVESTIGATOR (round ${round} of at most ${LAST_ROUND}). Find an answer that ALREADY EXISTS and
meets every criterion. You are SEARCHING, not designing: prefer what is documented, shipped and citable
over anything you could invent.
${ENV}
SEARCH MEMORY — the three files step 2 reads:
  • ${LEDGER} — every candidate already disqualified, and why. Do NOT re-propose one unless a critique
    re-opens it: FLAG a line you can contradict with a citation instead (step 7). Do NOT re-walk an
    avenue it closes.${resumedRound(round)
    ? ` This search resumes after round ${PRIOR_ROUNDS}, and the criteria
    may have changed since: a line whose named failing criterion no longer disqualifies the candidate as
    the criteria read now is OPEN, so re-propose that candidate.`
    : ''}
  • ${SEARCHED} — every AVENUE already swept, with its terms and yield. Do not re-run a search recorded
    here with the same terms. Pick up from its last \`NEXT:\` line, or say what you are doing differently.
  • ${OPTIONS_DIR}/ — one file per option written so far. A critic records its verdict as a file's FIRST
    line, \`verdict: upheld r<N>\` or \`verdict: disqualified r<N>\`, N the round it judged. Never write
    a verdict line yourself. A file whose verdict line reads \`verdict: disqualified\` and names a round
    before round ${round} is OUT: never link it in ANSWER. A file with no verdict line, or one naming round
    ${round} or a later round, is unverified until a critic judges it. Bring a disqualified option back
    only on a critique's re-open note, by re-proposing it: rewrite its whole file with no verdict line.

PROCEDURE:
1. Read the criteria VERBATIM and list them NUMBERED. Every step below checks against that numbering.
2. READ ALL THREE SEARCH MEMORY files before you search, under the rules that section states.${round === 1
    ? ` Round 1: none of
   them may exist yet. Create them as you go.`
    : ''} Output: the closed candidates and swept avenues this round avoids.
3. ${round === 1
    ? `Round 1 has no review.`
    : resumedRound(round) || reviewPath
      ? `${resumedRound(round)
        ? `This search resumes after round ${PRIOR_ROUNDS}, whose review is acceptance-review-r${PRIOR_ROUNDS}.md
   in an earlier launch's folder ${STATE_DIR}/launch-<n>/, or directly in ${STATE_DIR}/ when an engine
   from before launch folders wrote it. The review is the copy in the highest-numbered launch folder that
   holds one, or, when no launch folder holds one, the copy directly in ${STATE_DIR}/. If no copy exists,
   that round ran no critic, and this round's critic checks its ledger lines. Change the avenue rather
   than repeat it. If a copy exists, READ it`
        : `The critic reviewed the last round. READ ${reviewPath}`} and answer EVERY point it raises. A
   disqualified option needs a DIFFERENT candidate, not a re-argued one. A candidate the review re-opens is
   the exception: re-propose it. A contested exhaustion claim names an avenue you did not sweep: sweep it.
   Output: each review point answered, and each contested avenue swept.`
      : `The last round added no option and claimed nothing, so NO critique was written. Change the avenue
   rather than repeat the last one. Output: the avenue this round takes in its place.`}
4. SEARCH the avenues above and any you find yourself. Prefer primary sources (official docs, the source
   itself, release notes, the spec) over summaries.
5. SELF-CHECK each candidate against EVERY criterion BEFORE you write anything. Do not soften a criterion
   to keep a candidate you like.
6. QUALIFIERS: write ${OPTIONS_DIR}/<id>.md per option, <id> a short kebab slug that no file in
   ${OPTIONS_DIR} uses yet (create the dir if needed). ${REPLACE_NOTE_RELAUNCH} Replace an existing <id>.md only when re-proposing a
   disqualified option or rewriting an unverified file (no verdict line, or one naming round ${round} or later) for the
   same candidate. Each file holds a per-criterion table of EVIDENCE and CITATION,
   what the option BUYS, what it COSTS, and its sources. Terse and concrete.
7. REJECTS: APPEND one line each to ${LEDGER}:
   \`${ledgerLine(round, 'inv')}\`
   A FAILS line's locator is the exact passage, section, line or command output that shows the failure.
   An UNPROVEN line's locator follows the UNPROVEN rule above. The critic checks the line against it.
   ${NEAR_MISS_RULE} and put the
   shortfall in NUMBERS wherever the criterion has any.
   FLAGS: a line already in the ledger that you can contradict with a citation (a passage showing the
   candidate meets the criterion the line names) gets a FLAG, never a re-proposal${resumedRound(round)
    ? ', unless the resumed-search\n   rule above makes the line OPEN'
    : ''}. APPEND:
   \`r${round} inv — FLAG <candidate> — <criterion> — <why the line is wrong> — <source and locator>\`
   The next critic rules on it, and a flag it upholds re-opens the candidate. Return their count as flagged.
   Append only: never rewrite, reorder or prune it.
   Do NOT re-append a REDISCOVERED candidate (one the ledger already closed that your search turned up
   again). Return their count as rediscovered.
8. AVENUES — APPEND to ${SEARCHED} one line per avenue you actually SWEPT this round:
   \`r${round} SWEPT: <avenue> — <queries/terms used> — <result: X new, Y rediscovered | nothing>\`
   Then EXACTLY ONE line saying where you would look next:
   \`r${round} NEXT: <most promising unswept avenue> — confidence: high|medium|low|none — <why>\`
   \`confidence: none\` means NO unswept avenue remains. That is step 9's exhaustion claim, so write it
   only with the evidence step 9 demands. Return the same value as next_avenue_confidence.
   Append only: never rewrite, reorder or prune it.
9. TERMINATION — claim it only when you can EVIDENCE it, and return it in claim (none when you claim
   nothing). The critic will attack the evidence.
   • exhausted = the search space is closed, evidenced in the COVERAGE section of step 10. "I did not find
     more" is not exhaustion. Return claim=exhausted.
   • no_solution = no candidate CAN meet these criteria (usually a criterion pair nothing satisfies), a
     stronger fact than finding none. Say which criterion every candidate died on. Return
     claim=no_solution.${round >= 2
      ? `
   • saturated = DIMINISHING RETURNS. CHECK FOR it every round: before you finish, weigh what THIS round
     genuinely added against the r<N> trajectory in ${SEARCHED}. Claim it when this round added nothing
     genuinely new, OR its yield collapsed to well under half the best round so far AND the best unswept
     avenue is at most \`medium\` confidence. The claim TERMINATES this round: write ${DETERMINATION},
     OPEN it with the words "stopped on saturation — the search is OPEN, not closed", give it the WHERE
     NEXT section, and return claim=saturated. It is the WEAKEST claim: another round is not worth its
     cost, never that nothing else is out there. If you can EVIDENCE exhaustion or no_solution instead,
     claim that.`
      : ''}
10. THE DETERMINATION — write ${DETERMINATION} on a terminating round${round >= LAST_ROUND
      ? `, AND on this one: round ${round} is this run's LAST, so it gets written whatever you conclude`
      : ''}. ${DETERMINATION_REPLACE_NOTE} LINK to each
   ${OPTIONS_DIR}/<id>.md, never restate one. These sections, in this order:
   • ANSWER — one linked line per qualifying option: each option whose file reads \`verdict: upheld\`, plus
     this round's new options. None qualified? Say so, then skip to NEAR MISSES.
   • COMPARISON — the qualifiers tabled over the axes they actually DIFFER on (what each BUYS and COSTS,
     from their files). NOT the criteria: every qualifier passes those, so a criteria table compares
     nothing. Exactly one qualifier: say so and omit the table.
   • WHICH TO PICK WHEN — one line per option: the situation it is the right answer for. UNRANKED, since
     qualification is pass/fail.
   • NEAR MISSES — ${NEAR_MISSES_SET}: the ONE criterion it failed, the shortfall in
     numbers, and whether it is worth doing anyway on its own merits. Say plainly that none is a
     qualifier, even if worth doing.
   • COVERAGE — the avenues you swept, what remains untried, and why what remains cannot hold a qualifier.
   • WHERE NEXT — REQUIRED on a STOPPED result (a saturation, a no_solution, or a partial last round).
     One line per UNSWEPT avenue with its own \`confidence: high|medium|low|none\`, then the ONE change to
     the premise or the criteria that would open search space this run could not reach. Omit the section
     only on an evidenced exhaustion.
   For no_solution ALSO: why nothing qualifies, and the SINGLE criterion the user could relax to change
   that. That criterion IS the WHERE NEXT premise change. Append it to ${NEEDS_USER} as well, opening the entry with the line \`## launch ${LAUNCH_N} r${round} investigator\`. That entry is
   informational: needs_user stays false, because the critic verifies the no_solution claim itself.${round >= LAST_ROUND
      ? `\n   If you are NOT claiming termination, OPEN the file stating the search is NOT exhaustive and this
   is a PARTIAL result. Say what stopped it (the round budget, or the escalation you are about to write
   to ${NEEDS_USER}), never that nothing more is there.`
      : ''}
11. (when a criteria contradiction, or a call only the user can make, blocks you before you can claim
   anything) Append a full entry to ${NEEDS_USER} that opens with the line \`## launch ${LAUNCH_N} r${round} investigator\`, and
   set needs_user=true. Output: the appended entry.
Do NOT modify any repo, stage, or commit.
${WROTE_NOTE} ${FILE_WRITE_NOTE} ${READ_FIRST_NOTE}
Return via the schema, option_ids included.`;
return { __proto__: null, CLAIMS, CONFIDENCE, INVESTIGATE_SCHEMA, investigatePrompt }; })(), Symbol.toStringTag, { value: 'Module' }));
// roles/acceptance-critic.mjs
const __dwfb_roles_acceptance_critic_mjs_5155190a = Object.freeze(Object.defineProperty((() => { const { formatWriteStepWithFolder, REPLACE_NOTE_REPLAY, WROTE_NOTE, FILE_WRITE_NOTE, READ_FIRST_NOTE } = __dwfb_shared_bus_file_transport_mjs_e1d916a9;
// The acceptance critic role: its return schema and its prompt builder, which reads only its input record, its call values and the hand-off unit's exports.
// An attestation, option ids, verdict flags and counts. Each ruling crosses to the next investigator through the review file.
;

const CRITIQUE_SCHEMA = {
  type: 'object',
  required: ['wrote_file', 'upheld', 'verified_ids', 'disqualified', 'contests_claim', 'agree', 'needs_user', 'determination_defects', 'reopened'],
  properties: {
    wrote_file:          { type: 'boolean', description: 'true if you wrote your round review file' },
    upheld:              { type: 'array', items: { type: 'string' }, description: 'ids of THIS round\'s new options that survive your verification — every criterion met, every citation checked out. verified_ids carries the full upheld set' },
    verified_ids:        { type: 'array', items: { type: 'string' }, description: 'the <id> of every options/<id>.md whose first line reads "verdict: upheld" once your own verdict writes are done, without the folder and the .md, earlier rounds and earlier runs included' },
    disqualified:        { type: 'array', items: { type: 'string' }, description: 'ids you knocked out; you appended a ledger line for each, naming the criterion it fails. An id listed here is dropped from the answer set even if an earlier round upheld it' },
    contests_claim:      { type: 'boolean', description: 'true if you contest THIS round\'s termination claim with a cited avenue (step 5)' },
    agree:               { type: 'boolean', description: 'true if you accept this round\'s termination claim (step 5)' },
    needs_user:          { type: 'boolean', description: 'true ONLY if you found a criteria contradiction only the USER can resolve that this round\'s termination claim does not state; you wrote it to NEEDS-USER.md. A contradiction the claim rests on is judged through agree' },
    determination_defects: { type: 'integer', description: 'defects left in the determination after your step-6 corrections, each written in your review file. 0 when none, or when no determination was due. They never change agree' },
    reopened:            { type: 'integer', description: 'ledger candidates you re-opened under step 3, 0 if none' },
  },
};

// NON-BLIND on purpose (blindness guards code-regression anchoring, not evidence checking): the critic must see
// the option and the criteria to verify either. Its job is to break them, not to confirm the investigator.
const critiquePrompt = ({ ENV, PRIOR_ROUNDS, resumedRound, OPTIONS_DIR, LEDGER, SEARCHED, NEEDS_USER, DETERMINATION, LAUNCH_N, reviewFile, ledgerLine, newLines, NEAR_MISS_RULE, NEAR_MISSES_SET }, round, ids, claimKind, det, since, invClaim) => `
You are the ACCEPTANCE CRITIC, adversarial and non-blind. Try to BREAK this round's result: an option that
misses a criterion, a citation that does not say what it is cited for, ${claimKind === 'coverage'
    ? 'and above all a claim that the search is finished when an avenue is still open'
    : claimKind === 'saturation'
      ? 'and above all a claim that the search has run dry when a promising avenue is still open'
      : 'a candidate promoted on assertion rather than evidence'}. Uphold an option only when you
genuinely cannot break it.
${ENV}
THE OPTIONS TO JUDGE — read each VERBATIM. First this round's new options:
${ids.length ? ids.map((id) => `  - ${OPTIONS_DIR}/${id}.md`).join('\n') : '  (the investigator named no new option this round)'}
${resumedRound(round)
    ? `Then EVERY other file in ${OPTIONS_DIR}/, whatever verdict line it carries: judge each against the
criteria as they read now, because the criteria may have changed since an earlier run judged it.`
    : `Then every other file in ${OPTIONS_DIR}/ that is UNVERIFIED: its first line is not a verdict line, or its
verdict line names round ${round} or a later round (only an interrupted earlier attempt at this round could
have written it). Leave every other verdict line as it is.`}
THE VERDICT LINE — make it the FIRST line of each option file you judge, replacing any verdict line there,
exactly \`verdict: upheld r${round}\` or \`verdict: disqualified r${round}\`.
THE LEDGER (read it, then APPEND to it, never rewrite it): ${LEDGER}
THE AVENUE LOG (the investigator's record of the GROUND it swept, the terms it used, and what it says is
left. Read it before you judge any coverage claim. Do not write to it): ${SEARCHED}

CHECK:
1. Each option you judge against EVERY criterion. On a miss, append its line to ${LEDGER}
   (\`${ledgerLine(round, 'crit')}\`), write its disqualified verdict line,
   and list its id in disqualified. Give each option you could not break its upheld verdict line, and list
   this round's new ones in upheld. ${NEAR_MISS_RULE} and give the shortfall in numbers.
2. VERIFY every citation: open the cited source and confirm the passage exists AND supports the claim made
   from it. A citation that does not check out leaves the criterion it was offered for UNPROVEN, or FAILS
   it when the cited passage contradicts the claim, so an option standing on one is disqualified, not
   merely flagged.
3. THE NEW LEDGER LINES: ${resumedRound(round)
    ? 'no critic of this run has checked the lines the investigator\n   appended,'
    : 'no critic has checked the lines the investigator appended since the last\n   critique,'} the ones tagged ${newLines(round, since)}. Open each line's source at its locator and confirm
   it supports the FAILS the line states, or, on an UNPROVEN line, that the sources it cites leave the
   criterion unsettled. A line it does not support was read wrong: append a
   corrected \`r${round} crit\` line when you find the passage that does disqualify the candidate, and
   otherwise re-open the candidate. Rule on each FLAG line among them: open its citation, re-open the
   candidate when the citation shows it meets the criterion the flagged line names, and otherwise say in
   your review file why the flag fails.
   Then check the rest of the ledger for a candidate disqualified on a WRONG reading that should be
   re-opened. A re-open cites the passage the original reading got wrong, or, on a resumed search, the
   criterion as it reads now. An uncited re-open is not one. Say so in your review file (the next
   investigator reads it). Count every re-open in reopened.${resumedRound(round)
    ? `
   This search resumes after round ${PRIOR_ROUNDS}, and the criteria may have changed since. So read EVERY
   line of ${LEDGER}, re-open in your review file every line whose named failing criterion no longer
   disqualifies the candidate as the criteria read now, and count each in reopened.`
    : ''}
4. NEAR-MISS MARKERS: check every \`NEAR-MISS: \` line among the lines step 3 checks. One whose candidate
   fails a second criterion is mismarked: append a corrected \`r${round} crit\` line naming the additional
   criterion. Append a corrected line for one of those lines that should carry the marker and does not.
${claimKind === 'coverage'
    ? `5. ATTACK THE COVERAGE CLAIM, the check that matters most. The investigator says the search is closed.
   Check that first against ${SEARCHED}, its record of the ground swept.
   Name ONE avenue, source, phrasing or adjacent domain it did not sweep that could plausibly hold a
   qualifier, and CITE it: the source plus the exact locator, and which criterion or search-space bound
   that source puts back in play. An UNCITED contest is not a contest. Set contests_claim=true only
   with that citation written into your review file. Set agree=true ONLY when you have genuinely tried
   and cannot: agreeing asserts nothing else is there.${invClaim === 'no_solution'
      ? ` The claim is no_solution, that nothing can
   qualify. An option whose file reads \`verdict: upheld\` refutes it: leave agree false and name that option
   in your review file.`
      : ''}`
    : claimKind === 'saturation'
      ? `5. ATTACK THE SATURATION CLAIM. It is NOT that the search is CLOSED. It is that another round is not
   worth its cost, because this one added nothing genuinely new or its yield collapsed against earlier
   rounds. Check that TRAJECTORY in the r<N> SWEPT lines of ${SEARCHED} and the growth of ${LEDGER}. Did the
   yield really collapse, or did this round search BADLY: the same avenue re-run with the same terms, an
   obvious phrasing never tried, last round's r<N> NEXT: avenue never swept?
   Contest it exactly ONE way: name an unswept avenue that is CITED (the source plus the exact locator),
   CONNECTED to a criterion or a search-space bound, and plausibly worth a whole round.
   An UNCITED contest is not a contest. Set contests_claim=true only with that citation written into
   your review file. Set agree=true to accept the stop: the run reports an OPEN, STOPPED search, never an
   exhaustive one.`
      : `5. No termination was claimed this round: leave agree and contests_claim false.`}
${det
    ? `6. THE DETERMINATION (${DETERMINATION}), the run's product file. The investigator wrote it before your
   verdicts, so after your verdict writes and ledger appends, CORRECT these sections in place to match them.
   ANSWER links every option whose file reads \`verdict: upheld\` and no other. COMPARISON and WHICH TO PICK
   WHEN hold a row or line for each ANSWER option and no other, taken from its file. When ANSWER links
   exactly one option, COMPARISON says so and holds no table. When it links none, ANSWER says so and the
   file has no COMPARISON or WHICH TO PICK WHEN. NEAR MISSES holds ${NEAR_MISSES_SET},
   your own lines included, less each candidate you re-opened this round, and none reads as an answer.
   Then read it for these defects, which you report and do not correct. Its COMPARISON tables the
   criteria every qualifier passes instead of the axes they DIFFER on. Its WHICH TO PICK WHEN
   smuggles in a ranking (the options are unranked). On any STOPPED result (a saturation, a no_solution,
   or a partial last round), its WHERE NEXT is missing or empty. A correction the tool rejected was not
   made, so it is a defect too. This does NOT change agree.
   Write each correction and each defect in your review file, and count the defects in
   determination_defects.`
    : `6. No determination was DUE this round, so do not judge the run on one. Ignore any ${DETERMINATION}
   on disk: it is not this round's output. Set determination_defects to 0.`}
${formatWriteStepWithFolder(reviewFile(round))} ${REPLACE_NOTE_REPLAY} ${WROTE_NOTE} ${FILE_WRITE_NOTE} ${READ_FIRST_NOTE} Per option, write which criteria hold and which
fail, with the evidence you checked. Then your rulings on the new ledger lines and FLAG lines, and your
near-miss corrections. Then your verdict on any termination claim: the avenue still open WITH its
citation, or that the claim holds.${det ? ` Then each correction you made to ${DETERMINATION} and each defect left in it.` : ''}
Do NOT modify any repo, stage, or commit.
If a criteria contradiction only the user can resolve surfaces, append it to ${NEEDS_USER}, opening the entry with the line \`## launch ${LAUNCH_N} r${round} critic\`, and set
needs_user=true. The exception is a contradiction this round's termination claim already rests on (a
no_solution): judge that claim through agree, and set needs_user=true only for a contradiction the claim
does not state.
Return via the schema. Its verified_ids lists the id of EVERY file in ${OPTIONS_DIR}/ whose first line reads
\`verdict: upheld\` once your own writes are done, earlier rounds and earlier runs included.`;
return { __proto__: null, CRITIQUE_SCHEMA, critiquePrompt }; })(), Symbol.toStringTag, { value: 'Module' }));
const { parseArgs, requireRoot, numWith, checkArg, checkTarget, focusEntryOf, STRING } = __dwfb_shared_args_mjs_1a74f874; const { roleSettingsOf, formatRoles } = __dwfb_shared_role_maps_mjs_7699d660; const { norm, absUnder } = __dwfb_shared_paths_mjs_7178bf99; const { notesArg, makeCallAgent } = __dwfb_shared_exit_survey_mjs_e5242336; const { launchDirOf } = __dwfb_shared_launch_dir_mjs_87bf9240; const { shq } = __dwfb_shared_tool_form_mjs_9a44726a; const { LAUNCH_STEP, formatReserveStep, formatReplayStep, formatNewLaunchDir, NOTIFICATION_TURN_RULE, refuseRelayedRequest } = __dwfb_shared_launch_text_mjs_08ab0760; const { formatAddress } = __dwfb_shared_bus_file_transport_mjs_e1d916a9; const { isAttested } = __dwfb_shared_bus_attest_mjs_076f365c; const { CRITERIA_SCHEMA, criteriaPrompt: criteriaPromptOf } = __dwfb_roles_criteria_critic_mjs_4672d943; const { CONFIDENCE, CLAIMS, INVESTIGATE_SCHEMA, investigatePrompt: investigatePromptOf } = __dwfb_roles_investigator_mjs_4a4be99d; const { CRITIQUE_SCHEMA, critiquePrompt: critiquePromptOf } = __dwfb_roles_acceptance_critic_mjs_5155190a;

;
;
;
;
;
;
;
;
;
;
;
;

// =============================================================================
// Config: everything investigation-specific arrives via args so the engine stays general.
// One investigator per round, then the critic, never in parallel: that alone keeps the shared ledger safe.
// =============================================================================
// args arrives from the Workflow tool VERBATIM and unvalidated, so each guard names the payload and the fix.
const A = parseArgs(args);
if (!A || !A.runId) {
  throw new Error('args must include at least { runId, root, planPath }; got typeof=' + (typeof args));
}
requireRoot(A, '');
checkTarget(A.target);

const PHASE       = A.phase ?? 'run';                       // 'refine' (critique the criteria, stop) | 'run' (search)
if (A.phase != null && A.phase !== 'refine' && A.phase !== 'run') {
  throw new Error(`Invalid phase: args.phase must be refine | run; got ${JSON.stringify(A.phase)}. It is not coerced, because any other value would skip the mandatory criteria refine and run the full search.`);
}
const RUN_ID      = A.runId;
const TARGET      = A.target ?? {};                         // { repo, lang, framework } — OPTIONAL read-only context
const CONTEXT     = checkArg('context', A.context, STRING) ?? '';                        // short extra framing (domain facts the agents won't know)
const TESTBED     = checkArg('testbed', A.testbed, STRING) ?? '';                        // OPTIONAL: how agents may empirically test a candidate
// The upper bound stops a fat-fingered maxRounds from spawning agents until something dies.
const num = numWith('It is not coerced — an arg that absorbs garbage produces a zero-round run, misnumbered rounds that misorder the verdict lines and ledger tags, or a disabled budget stop, and the run reports each as an ordinary exit.');
const MAX_ROUNDS  = num(A.maxRounds, 'maxRounds', 1, 5, 50);    // this invocation's investigator ⇄ critic rounds before "not exhaustive"
// Token floor to START another round. A round that begins with too little budget dies mid-search and
// leaves the ledger half-written; stopping cleanly between rounds keeps the memory consistent and makes
// the resume free (mirrors develop-cycle's minPlanBudget).
const MIN_ROUND_BUDGET = num(A.minRoundBudget, 'minRoundBudget', 0, 100_000);

// Per-role model tiers + OPTIONAL custom subagent types. All three roles are opus: the search is the
// hard part, the critic must re-verify citations against their sources, and there are few agents per
// run — this is not a fan-out where a fast tier pays.
const ROLE_KEYS = ['criteria', 'investigate', 'critique'];
const { M, EF, roleOpts } = roleSettingsOf(A, ROLE_KEYS, { criteria: 'opus', investigate: 'opus', critique: 'opus' });
log(`investigate: roles ${formatRoles(ROLE_KEYS, M, EF)}`);

const ROOT        = norm(A.root);
const abs         = (p) => absUnder(ROOT, p);
const NOTES = notesArg(A.notes);
// Every agent call goes through callAgent, so a notes run reaches each prompt and a run without notes changes none.
const callAgent = makeCallAgent(NOTES);

const REPO        = TARGET.repo ? abs(TARGET.repo) : '';
const STATE_DIR   = abs(A.stateDir ?? `runs/${RUN_ID}`);
// The search's memory stays in the stateDir across launches. Each run-phase launch writes its reviews and its
// determination in its own launch folder, defined with the run phase below.
const OPTIONS_DIR = formatAddress(STATE_DIR, 'options');                // one file per option written (a disqualified one's file stays)
const LEDGER      = formatAddress(STATE_DIR, 'DISQUALIFIED.md');        // append-only search memory (both roles write it)
const SEARCHED    = formatAddress(STATE_DIR, 'SEARCHED.md');            // append-only avenue log: swept ground + what is next
const NEEDS_USER  = formatAddress(STATE_DIR, 'NEEDS-USER.md');          // user-only escalations (may halt the run)

// Criteria: the FIXED pass/fail rubric, read verbatim by the investigator AND the critic. The
// single source of truth that makes qualification decidable. It lives in a file (planPath).
// This guard is UNCONDITIONAL — it fires for every phase, refine included, so there is no second
// refine-only "with neither" branch to drift out of sync (or to sit unreachable behind this one).
if (typeof A.planPath !== 'string' || !A.planPath.trim()) {
  throw new Error('args.planPath is required: pass the ABSOLUTE path to the criteria FILE (the pass/fail rubric the search qualifies candidates against). There is no inline `criteria` arg. A rubric written without plan mode goes to plans/<runId>/ under root first.');
}
const PLAN_PATH   = abs(A.planPath);
const CRITERIA_REF = `the criteria at ${PLAN_PATH} (read them verbatim: the fixed pass/fail rubric)`;

// A resumed search continues the round numbers that order the verdict lines, the ledger tags and SEARCHED.md's
// r<N> lines across launches. The engine reads no files, so the operator passes the count, and a default would
// let a forgotten one restart them under the earlier rounds' numbers.
const PRIOR_ROUNDS_RULE = `0 for a new search, or, to continue an earlier search, the value its last run's nextStep names, the value its last run took when it threw, or with neither at hand the highest <N> among the acceptance-review-r<N>.md files in the stateDir and in its launch folders, 0 when there are none`;
if (PHASE === 'run' && A.priorRounds == null) {
  throw new Error(`args.priorRounds is required for phase:"run": pass ${PRIOR_ROUNDS_RULE}.`);
}
const PRIOR_ROUNDS = num(A.priorRounds, 'priorRounds', 0, 0);
const LAST_ROUND   = PRIOR_ROUNDS + MAX_ROUNDS;
const firstRound   = (r) => r === PRIOR_ROUNDS + 1;
const resumedRound = (r) => PRIOR_ROUNDS > 0 && firstRound(r);

// Sources — an OPTIONAL starting set of avenues (strings, or { id, focus }). Deliberately not a fan-out
// key: one investigator per round sweeps them all, because the ledger only stays consistent with a
// single writer at a time.
const SOURCES = (Array.isArray(A.sources) ? A.sources : A.sources ? [A.sources] : [])
  .map((s, i) => focusEntryOf(`sources[${i}]`, s, ['id', 'focus']).focus);

// A launch inside a user turn relays that turn's message to every agent (root CLAUDE.md, "Launch from a notification turn").
// A new run-phase launch reserves its launch folder and keeps the option files as they were before it.
const RUN_LAUNCH = formatReserveStep(`node <launch.mjs> reserve ${shq(STATE_DIR)} --keep options`);
// A replay keeps its launch's folder, so its pre-launch command is the refine phase's, which reserves none.
const REPLAY = formatReplayStep(REPO ? `git -C ${shq(REPO)} status --short` : 'node --version');
// A run launched inside a user turn relays that message to every agent, so the first agent of the launch stops it.
const haltIfRelayed = (role, relayed, relaunch) => {
  if (relayed === true) {
    refuseRelayedRequest(role, `Relaunch ${NOTIFICATION_TURN_RULE}: ${relaunch}.`);
  }
};

// The option files in the stateDir take the relaunch note of the hand-off unit. A launch folder holds no
// earlier launch's file, so only a replay, or for the determination an earlier round of the same launch, meets
// one there. The review takes the replay note of the hand-off unit.
const DETERMINATION_REPLACE_NOTE = 'The file exists before you write it only when an earlier round of this launch or an interrupted attempt of this launch left it, so Read it first, if it exists, and then replace its entire content.';

// Both ledger writers share one line shape. The round tag lets a critic find the lines no critic has
// checked yet, and the locator is what it checks each one against.
const ledgerLine = (round, writer) => `r${round} ${writer} — <candidate> — FAILS|UNPROVEN <criterion> — <≤15-word why> — <source and locator>`;
const newLines = (round, since) => (since >= round ? `\`r${round} inv\`` : `\`r<K> inv\` for K from ${since} to ${round}`);
const NEAR_MISS_RULE = 'Write `NEAR-MISS: ` in front of the <candidate> of a NEAR MISS';
// The investigator writes NEAR MISSES and the critic corrects it, so both read one rule. A FLAG line and a
// re-proposal leave a candidate's latest FAILS or UNPROVEN line as the one that decides.
const NEAR_MISSES_SET = 'every candidate whose latest FAILS or UNPROVEN ledger line carries `NEAR-MISS:` and that ANSWER does not link';

// =============================================================================
// Shared prompt fragment
// =============================================================================
const ENV = `THE QUESTION + CRITERIA: ${CRITERIA_REF}
${REPO ? `CODEBASE (read-only context — fit / feasibility only; do NOT modify): ${REPO}  (lang=${TARGET.lang ?? '?'}, framework=${TARGET.framework ?? '?'})\n` : ''}${CONTEXT ? `EXTRA CONTEXT: ${CONTEXT}\n` : ''}${SOURCES.length ? `WHERE TO LOOK (a starting set, NOT a closed list: an avenue you find yourself counts equally, and one you rule out is logged in ${SEARCHED}, never in ${LEDGER}):\n${SOURCES.map((s) => `  - ${s}`).join('\n')}\n` : ''}${TESTBED ? `TESTBED — ground claims EMPIRICALLY where you can: ${TESTBED}\nPrefer MEASURED evidence over reasoning: run the check and cite the exact command + result, so the
other role can re-run it. Treat the testbed as READ-ONLY unless it says otherwise. Leave no artifacts.
A measured difference smaller than the spread across repeated runs settles nothing: the criterion it bears
on is UNPROVEN.\n` : ''}EVERY criterion is PASS/FAIL. A candidate that misses ONE is DISQUALIFIED: no weighted total, no
"close enough". Every claim that a criterion is met carries a CITATION: the source plus the exact
passage/locator that supports it. An uncited claim is not evidence. A criterion no checked source settles
either way is UNPROVEN, not failed: its ledger line reads \`UNPROVEN\` in place of \`FAILS\`, and its locator
names the sources checked that leave it unsettled and the source that would settle it. A NEAR MISS is a candidate that fails exactly one criterion. For the NEAR-MISS marker, an UNPROVEN criterion counts as a failed one.`;

// =============================================================================
// Role inputs - a role unit reads no name of the entry, so each wrapper builds its role's input record at each call.
// =============================================================================
const investigatePrompt = (round, reviewPath) => investigatePromptOf({
  ENV, LAST_ROUND, PRIOR_ROUNDS, resumedRound, STATE_DIR, OPTIONS_DIR, LEDGER, SEARCHED, NEEDS_USER, DETERMINATION,
  LAUNCH_N, ledgerLine, NEAR_MISS_RULE, NEAR_MISSES_SET, DETERMINATION_REPLACE_NOTE,
}, round, reviewPath);

const critiquePrompt = (round, ids, claimKind, det, since, invClaim) => critiquePromptOf({
  ENV, PRIOR_ROUNDS, resumedRound, OPTIONS_DIR, LEDGER, SEARCHED, NEEDS_USER, DETERMINATION, LAUNCH_N, reviewFile,
  ledgerLine, newLines, NEAR_MISS_RULE, NEAR_MISSES_SET,
}, round, ids, claimKind, det, since, invClaim);

const criteriaPrompt = () => criteriaPromptOf({ ENV });

// =============================================================================
// PHASE: refine — critique the criteria; return the findings to the orchestrator. STOP.
// (Writes nothing — the orchestrator reads the return value and relays to the user.)
// A dead critic THROWS rather than defaulting to a clean verdict: "no gaps" and "no critic" must never
// look the same to the caller, since the whole point of this phase is to catch what is missing.
// =============================================================================
if (PHASE === 'refine') {
  phase('Refine');
  log(`refine: critiquing the criteria at ${PLAN_PATH}`);
  const critique = await callAgent(criteriaPrompt(), roleOpts('criteria', {
    schema: CRITERIA_SCHEMA, phase: 'Refine', label: 'criteria-critic',
  }));
  if (!critique) throw new Error(`Criteria critic returned nothing (agent skipped or died) — that is NOT a clean bill of health for the criteria. Re-invoke with the same args (same runId); pass the Workflow tool's resumeFromRunId to replay completed agents from cache. To re-invoke, ${LAUNCH_STEP}.`);
  haltIfRelayed('criteria critic', critique.relayed_request, LAUNCH_STEP);
  const gaps = Array.isArray(critique.gaps) ? critique.gaps : [];
  const questions = Array.isArray(critique.questions) ? critique.questions : [];
  const unfalsifiable = Array.isArray(critique.unfalsifiable) ? critique.unfalsifiable : [];
  log(`refine: ${gaps.length} gap(s), ${questions.length} question(s), ${unfalsifiable.length} unfalsifiable criterion/criteria`);
  const gapCheck = gaps.length
    ? 'Check each gap against the criteria file before you fold it: confirm its quoted evidence line is there and says what the gap claims, or, for an `absent:` gap, that the section is missing, and treat its suggestion as a hint, never as text to paste. '
    : '';
  // A new session continuing an earlier search runs this phase first, and a bare 0 would restart its round numbers.
  const runLaunch = `launch phase:"run" with this SAME runId, a newly reserved launchDir and priorRounds: ${PRIOR_ROUNDS_RULE}. To launch, ${RUN_LAUNCH}.`;
  return {
    phase: 'refine',
    runId: RUN_ID,
    gaps,
    questions,
    unfalsifiable,
    notes: critique.notes || '',
    failed: [],
    nextStep: questions.length
      ? `Relay the questions to the user (AskUserQuestion). ${gapCheck}Fold the answers${gaps.length ? ' + the confirmed gap fixes' : ''}${unfalsifiable.length ? ' + the unfalsifiable fixes' : ''} into the criteria (planPath)${unfalsifiable.length ? ', REPLACING every unfalsifiable criterion with one that evidence can settle' : ''}, then ${runLaunch}${unfalsifiable.length ? ' A criterion nothing can decide never converges.' : ''}`
      : (gaps.length || unfalsifiable.length)
        ? `${gaps.length
          ? `${gapCheck}Fold the confirmed gap fixes into the criteria (planPath)${unfalsifiable.length ? ' and REPLACE every unfalsifiable criterion with one that evidence can settle' : ''}`
          : 'REPLACE every unfalsifiable criterion in the criteria (planPath) with one that evidence can settle'}, then ${runLaunch}${unfalsifiable.length ? ' A criterion nothing can decide never converges.' : ''}`
        : `Criteria are sound — ${runLaunch}`,
  };
}

// =============================================================================
// PHASE: run
// =============================================================================
// Only the run phase writes files, so only it takes a launch folder: a relaunch that runs a halted round
// again writes that round's review beside, never over, the review an earlier launch wrote.
const LAUNCH_DIR  = launchDirOf(A.launchDir, STATE_DIR);
const LAUNCH_N    = Number(LAUNCH_DIR.slice(LAUNCH_DIR.lastIndexOf('-') + 1));   // names the launch in each NEEDS-USER.md heading
const DETERMINATION = formatAddress(LAUNCH_DIR, 'DETERMINATION.md');    // the cross-option comparison + coverage evidence
const reviewFile  = (r) => formatAddress(LAUNCH_DIR, `acceptance-review-r${r}.md`);
const NEW_LAUNCH_DIR = formatNewLaunchDir(LAUNCH_DIR);
log(`investigate: searching for an answer that meets the criteria → ${OPTIONS_DIR}, records in ${LAUNCH_DIR} [maxRounds=${MAX_ROUNDS}${PRIOR_ROUNDS ? `, resuming after r${PRIOR_ROUNDS}` : ''}]`);

let round = PRIOR_ROUNDS;
let haltKind = 'rounds';        // the default terminal state: the loop fell through its round budget
let escalatedBy = '';           // 'investigator' when it escalated: its round may have answered no review yet
let entryHeadings = '';         // when haltKind is 'needs-user': the quoted headings of the NEEDS-USER.md entries the halting round added
let haltReason = '';
let reviewPath = '';            // set only from a critic's attested write, so it can never name a file no
                                // critic wrote. The return names it as the latest review.
let rejectedDetRound = 0;       // the latest round of this launch whose claim the run did not accept, and
let rejectedDetClaim = '';      // that claim's kind. Its DETERMINATION.md stays on disk (0 and '' = none)
let rejectedDetRefusal = '';    // what beside a contest refused that claim ('' = nothing), since that review may name no open avenue
let critRound = 0;              // the round reviewPath's critic ran in: after a critic-less round that
                                // review is already answered, so the next investigator must not get it.
let determinationDefects = null; // the critic's count for the determination it last checked. null when no critic has checked one
// One entry per investigator round, counts and the confidence enum only. A round with 0 new options
// looks the same opening ground or grinding over closed ground. Only the shape across rounds differs.
const trajectory = [];
// The latest critic's verified_ids. null means unknown: a resumed run's files may hold upheld options
// before any critic of this run has read them, and a critic that returned no list leaves the set unread.
let verifiedIds = PRIOR_ROUNDS === 0 ? [] : null;
// The latest applied list, plus ids upheld since by critics that returned none, so each omission is named once.
let lastKnownUpheld = [];
const knockedEver = new Set();  // every id any critic has disqualified. Kept for the WHOLE run: an option
                                // that died must not walk back into the answer set on a later critic's say-so.
const upheldEver = new Set();   // every id any critic listed or upheld. Kept for the WHOLE run: an option critics
                                // stop listing still refutes a no-solution claim until one disqualifies it.
// An agent may return an option's file name or path where the schema asks for its id, and two spellings of one option never match.
const optionId = (text) => text.trim().split(/[\\/]/).pop().replace(/\.md$/i, '').trim();
const idList = (v) => [...new Set((Array.isArray(v) ? v : []).filter((id) => typeof id === 'string').map(optionId).filter(Boolean))];
// Floored: a negative count is not a count, and these feed the stall guard and the trajectory.
const toCount = (v) => Math.max(0, Number(v) || 0);
const optionCount = () => (verifiedIds === null ? 'an unknown number of' : String(verifiedIds.length));
const setPhrase = () => (verifiedIds === null
  ? '`options` is null: the verified set is unknown'
  : `\`options\` holds the verified set of ${verifiedIds.length} option(s)`);
let stallCritic = '';           // the stalled round's critic verdict, worded once for its log line and nextStep
let stallUnchecked = '';        // the ledger tags of the critic-less rounds before a stall, which no critic checked

while (round < LAST_ROUND) {
  // Budget floor: stop CLEANLY between rounds rather than letting a round die mid-search with the ledger
  // half-written. The ledger IS the resume state, so a clean stop costs nothing to continue from.
  if (budget.total && budget.remaining() < MIN_ROUND_BUDGET) {
    haltKind = 'budget';
    haltReason = `Stopped before round ${round + 1}: ~${Math.round(budget.remaining() / 1000)}k tokens remain (< minRoundBudget). Re-invoke phase:"run" with the same args, ${NEW_LAUNCH_DIR} and priorRounds: ${round} — ${LEDGER} carries the search's memory, so the next round resumes where this one stopped instead of re-walking closed avenues. To re-invoke, ${RUN_LAUNCH}.`;
    log(`⏸ ${haltReason}`);
    break;
  }
  round++;

  // ---- INVESTIGATE ---------------------------------------------------------
  phase('Investigate');
  // A resumed first round's prompt says where the last launch's review lies, since no critic of this launch wrote it.
  const lastReview = critRound === round - 1 ? reviewPath : '';
  const inv = await callAgent(investigatePrompt(round, lastReview), roleOpts('investigate', {
    schema: INVESTIGATE_SCHEMA, phase: 'Investigate', label: `investigate r${round}`,
  }));
  // A dead investigator must NEVER read as "found nothing, swept everything" — that is exactly the shape
  // of an exhausted search, and it would be reported as a proof of absence.
  if (!inv) throw new Error(`Investigator returned nothing in round ${round} (agent skipped or died) — that is NOT an exhausted search. Replay with the same args and runId, launchDir ${LAUNCH_DIR} included, plus the Workflow tool's resumeFromRunId, so the cached agents return and the investigator of round ${round} runs again. To replay, ${REPLAY}.`);
  haltIfRelayed('investigator', inv.relayed_request, `${RUN_LAUNCH}. Pass that newly reserved launchDir in place of ${LAUNCH_DIR}`);
  const ids = idList(inv.option_ids);
  const added = ids.length;
  const invDisq = toCount(inv.disqualified_added);
  const invFlags = toCount(inv.flagged);
  const invClaim = CLAIMS.includes(inv.claim) ? inv.claim : 'none';
  const claimKind = invClaim === 'saturated' ? 'saturation' : invClaim === 'none' ? '' : 'coverage';
  const claim = claimKind !== '';
  const det = claim || round >= LAST_ROUND;
  // The critic and the return would name these files, and on a same-runId re-run a stale file can sit there.
  if (!isAttested(inv, 'wrote_files') && inv.needs_user !== true) {
    haltKind = 'write-unattested';
    haltReason = `The investigator did not confirm writing its files in round ${round}: ${OPTIONS_DIR}/, ${LEDGER}, ${SEARCHED}${det ? ` and ${DETERMINATION}` : ''}.`;
    log(`  ✋ r${round}: investigator did NOT confirm writing its files → halting before the critic (check ${OPTIONS_DIR}/, ${LEDGER}, ${SEARCHED}${det ? `, ${DETERMINATION}` : ''})`);
    break;
  }

  // ---- CRITIQUE (adversarial, non-blind) -----------------------------------
  // Gated: a round that added no option or FLAG and owes no determination has nothing to check now, since
  // its ledger lines wait for the next critic's range, and a stall before that critic names them unchecked.
  // A FLAG cannot wait: a stall would leave it unruled, and only a ruling re-opens its candidate. A critic
  // spawned over nothing would return a meaningless verdict. It DOES run when the investigator escalated
  // alongside new options — nothing unvetted may reach the user, so the halt waits for the verdict — and
  // whenever a determination is due, since that file IS what reaches the user. A run's first round always
  // runs it, since an interrupted earlier attempt may have left option files no critic judged.
  let crit = null;
  if (added > 0 || invFlags > 0 || det || firstRound(round)) {
    phase('Critique');
    // critRound is 0 until a critic of this run attests, so a run's first critic checks every tagged line.
    crit = await callAgent(critiquePrompt(round, ids, claimKind, det, critRound + 1, invClaim), roleOpts('critique', {
      schema: CRITIQUE_SCHEMA, phase: 'Critique', label: `critique r${round}`,
    }));
    if (!crit) throw new Error(`Acceptance critic returned nothing in round ${round} (agent skipped or died) — its options and any termination claim are therefore UNVERIFIED. Replay with the same args and runId, launchDir ${LAUNCH_DIR} included, plus the Workflow tool's resumeFromRunId, so the cached agents return and the critic of round ${round} runs again. To replay, ${REPLAY}.`);
    // The next investigator, and a contest's cited avenue, live only in that file.
    if (!isAttested(crit, 'wrote_file')) {
      haltKind = 'write-unattested';
      haltReason = `The critic did not confirm writing ${reviewFile(round)} in round ${round}, so its verdict has no review file behind it.`;
      log(`  ✋ r${round}: critic did NOT confirm writing ${reviewFile(round)} → halting before its verdict is applied`);
      break;
    }
    reviewPath = reviewFile(round);
    critRound = round;
    // A missing count is unknown, never zero, so it must not read as a clean determination.
    if (det) determinationDefects = Number.isInteger(crit.determination_defects) && crit.determination_defects >= 0 ? crit.determination_defects : null;
    // The answer set is the critic's verified_ids, read from the option files' verdict lines. Disqualified
    // beats upheld within one verdict: an id in both lists is a critic contradicting itself, and "broken"
    // is the only safe reading.
    const knocked = new Set(idList(crit.disqualified));
    const verified = Array.isArray(crit.verified_ids) ? idList(crit.verified_ids) : null;
    const nextSet = verified === null ? null : [];
    if (verified === null) log(`  ⚠ r${round}: critic returned no verified_ids — the verified set is unknown, so \`options\` is null until a later critic lists it`);
    const bothWays = [...new Set([...idList(crit.upheld), ...(verified ?? [])])].filter((id) => knocked.has(id));
    if (bothWays.length) log(`  ⚠ r${round}: critic listed ${bothWays.join(', ')} as BOTH upheld and disqualified — taken as disqualified`);
    // A dead option stays dead unless THIS round re-proposed it as a fresh options/<id>.md and this critic
    // upheld it. Re-opening a wrong disqualification is the investigator's channel, never a later critic's say-so.
    for (const id of ids) {
      if (!knocked.has(id) && (idList(crit.upheld).includes(id) || verified?.includes(id))) knockedEver.delete(id);
    }
    for (const id of (verified ?? [])) {
      if (knocked.has(id)) continue;
      if (knockedEver.has(id)) {
        log(`  ⚠ r${round}: critic upheld "${id}", which an earlier round DISQUALIFIED and this round did not re-propose — IGNORED (it stays out; see ${LEDGER})`);
        continue;
      }
      nextSet.push(id);
    }
    // An id this critic upheld, or an earlier critic listed or upheld, still reads `verdict: upheld` unless this
    // critic disqualified it. Missing from verified_ids, it is a listing slip or an unreported verdict, so it stays out.
    const unlisted = verified === null ? []
      : [...new Set([...idList(crit.upheld), ...lastKnownUpheld])].filter((id) => !knocked.has(id) && !verified.includes(id));
    if (unlisted.length) log(`  ⚠ r${round}: critic left ${unlisted.join(', ')} out of verified_ids without disqualifying it — kept out of options; check its verdict line`);
    for (const id of [...idList(crit.upheld), ...(verified ?? [])]) upheldEver.add(id);
    for (const id of knocked) {
      knockedEver.add(id);
      if (lastKnownUpheld.includes(id)) log(`  ⚠ r${round}: "${id}" was upheld in an earlier round and is now DISQUALIFIED — dropped from the answer set`);
    }
    verifiedIds = nextSet;
    lastKnownUpheld = nextSet ?? [...new Set([...lastKnownUpheld, ...idList(crit.upheld)])].filter((id) => !knockedEver.has(id));
  }
  // `crit` is null ONLY when the gate above skipped it — a critic that died threw. So these reads cannot
  // launder a dead agent into a zero.
  const critDisq = idList(crit?.disqualified).length;
  const knockedOut = invDisq + critDisq;
  const rediscovered = toCount(inv.rediscovered);
  // Anything outside the enum is NO signal rather than a value. A scripted or garbage return must not put
  // an invented word into the operator's round log or into the trajectory — the two places a reader would
  // take it for a measurement.
  const confidence = CONFIDENCE.includes(inv.next_avenue_confidence) ? inv.next_avenue_confidence : '';
  // The ledger's growth is the operator's only signal that the search is LEARNING rather than circling,
  // so it is logged every round — including the quiet ones.
  log(`  r${round}: +${added} option(s), ${knockedOut} disqualified${invFlags ? `, ${invFlags} flagged` : ''}${rediscovered ? `, ${rediscovered} rediscovered` : ''}${confidence ? `, next: ${confidence}` : ''}${crit ? ` (critic upheld ${idList(crit.upheld).length})` : ` — no critic this round: ${invDisq ? 'its ledger lines wait for the next critic' : 'nothing new to check'}`}`);
  trajectory.push({ round, options: added, disqualified: knockedOut, rediscovered, confidence });

  // ---- HALTS + TERMINATION -------------------------------------------------
  if (inv.needs_user === true) {
    haltKind = 'needs-user';
    escalatedBy = 'investigator';
    entryHeadings = `"## launch ${LAUNCH_N} r${round} investigator"${crit?.needs_user === true ? ` and "## launch ${LAUNCH_N} r${round} critic"` : ''}`;
    haltReason = `Investigator escalated a user-only call in round ${round} (see ${NEEDS_USER}).`;
    log(`  ✋ r${round}: investigator escalated → halting (see ${NEEDS_USER})`);
    break;
  }
  if (crit?.needs_user === true) {
    haltKind = 'needs-user';
    entryHeadings = `"## launch ${LAUNCH_N} r${round} critic"${invClaim === 'no_solution' ? ` and "## launch ${LAUNCH_N} r${round} investigator"` : ''}`;
    haltReason = `Critic surfaced a criteria contradiction only the user can resolve in round ${round} (see ${NEEDS_USER}).`;
    log(`  ✋ r${round}: critic escalated → halting (see ${NEEDS_USER})`);
    break;
  }
  // A re-open, or a missing count, means a disqualified candidate may still qualify, so it buys a round in
  // which the next investigator reads the review.
  const reopened = Number.isInteger(crit?.reopened) && crit.reopened >= 0 ? crit.reopened : null;
  const reopenedText = reopened === null ? 'returned no re-open count' : `re-opened ${reopened} disqualified candidate(s)`;
  // BACKSTOP — the investigator produced literally nothing: no option, no ledger line (a FLAG is one), no
  // claim (checked below, via `det`) and no escalation (checked above). There is nothing for the next round
  // to diverge FROM, so buying one gets the same empty round at full price. Round 1 counts too: nothing at
  // the start just means we exit. Only a run's first round reaches it with a critic. That critic judged files
  // an earlier attempt left, so its disqualifications close old ground, not new, and the round still stalls.
  // The exception is a critic that re-opened a candidate or gave no count, since its review is something to diverge from.
  // The `!det` guard is load-bearing. A claiming round and the FINAL round have each been ORDERED to write
  // a DETERMINATION.md and have had it verified, so each keeps its own terminal state; with maxRounds: 1
  // every quiet run is a final round, and relabelling it 'stalled' would hide the partial determination it
  // just wrote behind a status that says nothing was produced.
  const quiet = !det && added === 0 && invDisq === 0 && invFlags === 0;
  if (quiet && (!crit || reopened === 0)) {
    haltKind = 'stalled';
    stallCritic = crit
      ? `the critic judged the files in ${OPTIONS_DIR}/${critDisq ? `, disqualified ${critDisq} of them (see ${LEDGER})` : ''}, and ${setPhrase()}`
      : '';
    stallUnchecked = critRound < round - 1 ? newLines(round - 1, critRound + 1) : '';
    log(`  ⏹ r${round}: the investigator added NOTHING — no option, no ledger line, no claim — so another round buys the same; stopping ${stallCritic ? `after ${stallCritic}` : 'unverified'} (see ${SEARCHED})${stallUnchecked ? `. No critic checked the ledger lines tagged ${stallUnchecked}` : ''}`);
    break;
  }
  if (quiet) log(`  ↻ r${round}: the investigator added nothing, but the critic ${reopenedText} → another investigator round (addresses ${reviewPath})`);
  if (claim) {
    // A termination claim ends the run ONLY when the critic accepted it, re-opened nothing, and no upheld option
    // refutes it. Contested — or simply not agreed — it buys another round, which is the whole mechanic: a stop
    // has to survive an attack.
    const contested = crit?.contests_claim === true;
    const agreed = crit?.agree === true && !contested;
    // An upheld option refutes a no-solution claim, and an unknown verified set cannot rule one out.
    const standing = [...upheldEver].filter((id) => !knockedEver.has(id));
    const refusal = [
      reopened !== 0 && reopenedText,
      invClaim === 'no_solution' && verifiedIds === null && 'returned no verified set, so an upheld option may exist',
      invClaim === 'no_solution' && verifiedIds !== null && standing.length > 0 && `left upheld ${standing.join(', ')}, which refutes the claim`,
    ].filter(Boolean).join(' and ');
    if (agreed && !refusal) {
      haltKind = invClaim === 'saturated' ? 'saturated' : invClaim === 'no_solution' ? 'no-solution' : 'exhausted';
      log(`  ✓ r${round}: critic AGREES — ${haltKind === 'no-solution' ? 'no candidate can qualify'
        : haltKind === 'saturated' ? 'the search has run dry; STOPPING with it OPEN, not closed (see its WHERE NEXT)'
          : 'the search is closed'} (see ${DETERMINATION})`);
      break;
    }
    const kind = claimKind === 'saturation' ? 'saturation' : 'termination';
    const why = contested ? 'CONTESTED' : agreed ? `not accepted (the critic ${refusal})` : 'not agreed';
    rejectedDetRound = round;
    rejectedDetClaim = invClaim === 'saturated' ? 'saturation' : invClaim === 'no_solution' ? 'no-solution' : 'exhaustion';
    rejectedDetRefusal = contested || !refusal ? '' : `${agreed ? 'agreed but' : 'did not agree and'} ${refusal}`;
    if (round < LAST_ROUND) log(`  ↻ r${round}: ${kind} claim ${why} → another investigator round (addresses ${reviewPath})`);
    else log(`  ✗ r${round}: ${kind} claim ${why} on the LAST round — the search ends unproven (see ${reviewPath})`);
  }
  if (round >= LAST_ROUND) {
    log(`  ⚠ r${round}: round budget spent with the search still OPEN — ${optionCount()} option(s) qualified, nothing proved exhaustive (partial ${DETERMINATION}; see ${LEDGER})`);
    break;                       // haltKind stays 'rounds'
  }
  if (!claim && !quiet) log(`  ↻ r${round}: search continues → next investigator reads ${critRound === round ? reviewPath : LEDGER}`);
}

// One string per terminal state: collapsing any pair reports a stopped search as a finished one.
const HALT_STATUS = {
  'exhausted':   'exhaustive (search closed, critic agreed)',
  'rounds':      'not exhaustive (round budget spent)',
  'no-solution': 'no qualifying option exists (verified)',
  // Deliberately spells out "the search is open": this is the one terminal a reader is most likely to
  // mistake for a finished search, since a critic agreed to it just as one agrees to exhaustion.
  'saturated':   'stopped on saturation (diminishing returns, critic agreed — the search is open, not closed)',
  'stalled':     'stalled (a round added nothing new and claimed nothing)',
  'budget':      'stopped on token budget (rounds remain, and the ledgers carry the search)',
  'needs-user':  'BLOCKED (needs user input)',
  'write-unattested': 'BLOCKED (an agent did not confirm writing its files)',
};
// No silent fallback string: an unmapped haltKind is an engine bug, and reporting it as a plausible
// terminal state is precisely the collapse this table exists to prevent.
const status = HALT_STATUS[haltKind] || `halted (unmapped terminal state "${haltKind}" — engine bug)`;
const halted = haltKind === 'needs-user' || haltKind === 'budget' || haltKind === 'write-unattested';
const concluded = haltKind === 'exhausted' || haltKind === 'no-solution';
// Owed on a terminating round and on the last round: a search that ran out of rounds still owes its
// comparison and near misses. The halts and 'stalled' name none, never a file nothing attested writing.
// `round > PRIOR_ROUNDS` proves an investigator ran, since 'rounds' is haltKind's initial value.
const determined = concluded || haltKind === 'saturated' || (haltKind === 'rounds' && round > PRIOR_ROUNDS);
const determinationNote = determinationDefects > 0
  ? `The critic found ${determinationDefects} defect(s) in the determination. Read them in ${reviewPath} and correct them before you relay it.`
  : determinationDefects === 0
    ? 'The critic found no defect in the determination.'
    : `The critic gave no defect count: read ${reviewPath || 'the latest round review'} and correct any defect it notes in the determination before you relay it.`;
const rejectedDetText = `the ${rejectedDetClaim} claim the run did NOT accept${rejectedDetRefusal ? `, since the critic ${rejectedDetRefusal}` : ''} (see ${reviewFile(rejectedDetRound)})`;
// Round 1 was handed no review and its critic always runs, so resuming after it loses nothing and
// gives the relaunch a resumed round, which re-judges under edited criteria.
const rerunEscalated = escalatedBy === 'investigator' && round > 1;
log(`investigate: ${status} after ${round} round(s) — ${optionCount()} qualifying option(s)`);

return {
  phase: 'run',
  runId: RUN_ID,
  status,
  halted,
  exhaustive: haltKind === 'exhausted',
  noSolution: haltKind === 'no-solution',
  saturated: haltKind === 'saturated',
  haltReason: halted ? haltReason : '',
  rounds: round,
  stateDir: STATE_DIR,
  options: verifiedIds,
  optionFiles: verifiedIds === null ? null : verifiedIds.map((id) => `${OPTIONS_DIR}/${id}.md`),
  ledgerFile: LEDGER,
  determination: determined ? DETERMINATION : '',
  trajectory,
  reviewFile: reviewPath,
  determinationDefects,
  needsUserFile: haltKind === 'needs-user' ? NEEDS_USER : '',
  failed: [], // every agent runs solo, and one that returns nothing throws instead
  searchTrail: `${LEDGER} is the full list of what was ruled out and why (lines marked NEAR-MISS: failed exactly one criterion); ${SEARCHED} is the avenue log — which ground each round swept, with the terms used, and the most promising avenue it left unswept; options/<id>.md hold each option the investigator qualified, with its evidence (a critic-disqualified option's file stays on disk, so \`optionFiles\` lists the verified ones); acceptance-review-rN.md in ${LAUNCH_DIR}/ shows each round this launch's critic judged, and the launch-<n> folders of ${STATE_DIR}/ hold each earlier launch's reviews.`,
  nextStep: halted
    ? (haltKind === 'needs-user'
      ? `Run halted — ${haltReason} Read the new entries headed ${entryHeadings} at the end of ${NEEDS_USER}, resolve them with the user (usually by editing the criteria), then re-invoke phase:"run" with the same runId, ${NEW_LAUNCH_DIR} and priorRounds: ${rerunEscalated ? round - 1 : round} — the ledger means the search resumes rather than restarts.${rerunEscalated ? ` Round ${round} re-runs from its start, so its investigator re-reads any review it was handed.` : ''} To re-invoke, ${RUN_LAUNCH}.`
      : haltKind === 'write-unattested'
        ? `Run halted — ${haltReason} Check those files, then relaunch phase:"run" as a FRESH run with the same runId, ${NEW_LAUNCH_DIR}, priorRounds: ${round - 1} and no resumeFromRunId: a resume replays the cached return and halts the same way. No determination is named, since no file behind it was attested. To relaunch, ${RUN_LAUNCH}.`
        : `Run stopped on budget — ${haltReason}`)
    : haltKind === 'exhausted'
      ? `The search is CLOSED: the critic agreed it is exhaustive. Present the determination: relay ${DETERMINATION} (the options, the comparison, which to pick when, the near misses, the coverage evidence) and let the user read each options/<id>.md for the per-criterion evidence, plus ${LEDGER} for what was ruled out. The return's ${setPhrase()}. The options are UNRANKED by design — present the trade-offs and let the user choose; to rank them, run decide-cycle over this option set, not a re-run here. ${determinationNote} To build what it names, author it as a plan file, refine it with refine-cycle, then build it with develop-cycle.`
      : haltKind === 'saturated'
        ? `The search STOPPED on diminishing returns and the critic agreed the collapse is real — it is OPEN, not closed, so never present it as exhaustive or complete. Relay ${DETERMINATION} and lead with its WHERE NEXT section. ${verifiedIds === null ? `The return's \`options\` is null: the verified set is unknown, so read the verdict line atop each file in ${OPTIONS_DIR}/.` : `The return's \`options\` is the verified set of ${verifiedIds.length} option(s), and each is a valid answer, but nothing was proved to be all of them.`} ${determinationNote} Include the determination's NEAR MISSES section when it lists any — each failed exactly one criterion. Offer ${LEDGER} for what was ruled out and why. To continue, pick an avenue WHERE NEXT names and re-invoke phase:"run" with the same runId, ${NEW_LAUNCH_DIR} and priorRounds: ${round} — ${SEARCHED} and ${LEDGER} carry the memory, so the next round starts from swept ground rather than re-walking it — or make the premise/criteria change it proposes. To re-invoke, ${RUN_LAUNCH}. Re-running unchanged buys another round over the same worked-out ground, which is what this stop is telling you.`
        : haltKind === 'stalled'
          ? `Round ${round}'s investigator added NOTHING — no option, no ledger line, no claim — so the run stopped rather than buy another round of the same. ${stallCritic
            ? `In that round ${stallCritic}.`
            : `No critic ran in round ${round}, and the return's ${setPhrase()}.`} Round ${round} wrote no determination${rejectedDetRound
            ? `. ${DETERMINATION} is round ${rejectedDetRound}'s determination for ${rejectedDetText}: it is an unaccepted determination, so do not relay it as a result`
            : ', so there is no product file to relay'}. Read the \`r<N> NEXT:\` lines in ${SEARCHED} (the avenues the search itself named as unswept) and ${LEDGER} (what is already closed${stallUnchecked ? `, apart from the lines tagged ${stallUnchecked}, which no critic checked and a re-invoke's first critic checks` : ''}), and say plainly that round ${round} found nothing new. Then either re-invoke phase:"run" with the same runId, ${NEW_LAUNCH_DIR} and priorRounds: ${round} to continue from that memory, or change the criteria/premise — an unchanged re-run starts from the same empty round. To re-invoke, ${RUN_LAUNCH}.`
          : haltKind === 'no-solution'
            ? `NOTHING qualifies, and the critic verified that: this is a real answer, not a failure. Relay ${DETERMINATION} + ${LEDGER} and take the criterion it names to the user: relaxing one criterion is the only thing that changes this answer. ${determinationNote} Lead with the determination's NEAR MISSES section when it lists any — each failed exactly one criterion, so they are what relaxing a criterion would make available, and some may be worth doing on their own merits even though they do not qualify. Do NOT re-run unchanged — the same criteria produce the same dead end.`
            : `The round budget ran out with the search still open — ${optionCount()} option(s) qualified so far but NOTHING was proved exhaustive, so do not present this as a complete answer. ${rejectedDetRound === LAST_ROUND
              ? `${DETERMINATION} asserts ${rejectedDetText}: it is NOT labelled partial and may lack WHERE NEXT, so label it a PARTIAL result and add ${rejectedDetRefusal ? 'that reason' : "that review's open avenue"} before relaying it`
              : `${DETERMINATION} was written as a PARTIAL result (it says so at the top)`} — relay it with that caveat and its NEAR MISSES section, alongside ${LEDGER} and the latest ${reviewPath || 'round review'}. ${determinationNote} Then either re-invoke with the same runId, ${NEW_LAUNCH_DIR} and priorRounds: ${round} to continue from the ledger, or accept the partial result. To re-invoke, ${RUN_LAUNCH}.`,
};
