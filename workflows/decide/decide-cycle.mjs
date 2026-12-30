export const meta = {
  name: 'decide-cycle',
  description: 'Convergent decision, lean/file-bus design, as a bounded chain with no loop back. An OPENING INVESTIGATOR searches for every option worth weighing and writes investigations/i1.md. Then up to maxInvestigators - 1 CHALLENGERS run one at a time: each reads the rubric and every earlier investigation file, tries to replace the leading option by rejecting one assumption it rests on, tries to improve any option, a combination of options included, and writes its own file of contributions. Every investigator records each defect it finds in an option as it goes, and a recorded defect counts as a contribution with or without a fix. The chain stops at the first challenger that shows it can add nothing, or at maxInvestigators. ONE DECIDER then scores the options the investigation files hold and the do-nothing option in one weighted matrix, builds no option of its own, and writes decision.md, a ranked list. ONE FINAL REVIEWER first opens review.md, the log of its defects, its edits and its flags, and logs each defect and edit there before it edits decision.md. It hunts defects in what would be built under the three top-ranked options and in the contributions no later investigator read, then verifies decision.md against the sources, reruns the saved scripts, recomputes the totals, records each defect it shows as a con or a ruled-out entry and corrects each error it can prove in place. The run starts at most maxInvestigators + 2 agents. Each launch writes every file, the investigation files, scripts/, decision.md and review.md, in its own launch folder, the required launchDir arg that tools/launch.mjs reserves in the stateDir, so no launch replaces a file an earlier launch wrote. The harness only routes paths + counts; rich content lives in files.',
  whenToUse: 'Have the AI reach a JUSTIFIED, RANKED answer among approaches, weighing real trade-offs. Rank 1 is the top answer, and the user may combine the entries marked as combinable. The main agent authors the REQUIREMENTS (non-negotiable constraints + weighted criteria, the rubric every agent judges against) in PLAN MODE and approves them with the user, then runs this engine. To explore open-ended creative variations for a HUMAN to pick (no AI verdict) use brainstorm-cycle; to find an answer that already exists against pass/fail criteria use investigate-cycle; to BUILD a pick, author it as a plan file, refine it with refine-cycle, then build it with develop-cycle.',
  phases: [
    { title: 'Investigate', detail: 'A serial chain of at most maxInvestigators agents. The opening investigator reads the requirements (verbatim), searches the web, and the codebase when target.repo is passed, for every option worth weighing and writes investigations/i1.md: the options with their pros and cons, each defect it finds and does not fix written as a con, the assumptions the leader rests on, the standing and the directions searched. Each challenger k reads the requirements and every earlier investigation file in order, tries to replace the leader and to improve any option, a combination of options included, records each defect it comes across, and writes investigations/i<k>.md with its contributions. The chain stops at the first challenger that returns contributed false (dry) or after maxInvestigators agents (cap).' },
    { title: 'Decide', detail: 'One decider reads the requirements and every investigation file, scores the options the files hold and the do-nothing option in one weighted matrix, every cell citing its source or marked own judgment, with each recorded defect no file fixes as a con, and writes decision.md: the ranking, the options, the matrix, the flip check, the options ruled out, the investigation facts its own research changed and the checks for the user, each combination the files do not hold among them as an untested combination. It builds no option and no combination. Returns the ranking index, the flip grade and the count of checks for the user.' },
    { title: 'Review', detail: 'One final reviewer reads the requirements, every investigation file and decision.md. It first opens review.md, the log of its defects, its edits and its flags, and logs each defect and edit there before it edits decision.md. Then it hunts defects: it tests what would be built under each of the three top-ranked options, checks that the parts of a combination fit together, and checks each contribution of the last investigation file (each option when that file is i1.md), since no later investigator read it. Each defect it shows with a concrete failure becomes a con or a ruled-out entry in decision.md and an entry under ## Defects in review.md, with the fix it would take but never written into the option. Then it opens the source behind every cell of the three top-ranked options, every must judgment and every ruled-out entry, reruns each saved script and testbed command they rest on, and recomputes every total. It corrects in decision.md each error a source, a rerun or the arithmetic proves, and redoes the flip check when an edit moves rank 1 or rank 2. Returns the counts, the ranking index and the flip grade after its edits.' },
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
;
;
// norm() cuts a bare root such as E:/ to a relative path, so the form refuses one.
const ABSOLUTE_PATH = { says: 'an absolute path below the file system root', test: (v) => typeof v === 'string' && isAbsolutePath(norm(v)) };







;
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













;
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
// Retired args throw, never ignored: an old payload would otherwise run a launch its operator never chose.
const refuseRetiredArgs = (A, retired) => {
  for (const [name, replacement] of Object.entries(retired)) {
    if (A[name] !== undefined) {
      throw new Error(`Retired arg: args.${name} is retired, since ${replacement}. Drop it and relaunch. Got ${name} ${JSON.stringify(A[name])}.`);
    }
  }
};
return { __proto__: null, ABSOLUTE_PATH, RECORD, STRING, checkArg, checkTarget, numWith, parseArgs, refuseRetiredArgs, requireArg, requireRoot }; })(), Symbol.toStringTag, { value: 'Module' }));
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
// ../../shared/relay-field.mjs
const __dwfb_shared_relay_field_mjs_c4915ae9 = Object.freeze(Object.defineProperty((() => {
// Every engine asks its first agent this question, and relay-guard.test.mjs pins each built script's line to this one.
const RELAYED_REQUEST = { type: 'boolean', description: 'true when your context holds a user request that the Workflow harness relayed ahead of this task, apart from the task text itself. false when it holds only this task. TRUE HALTS the run before any later agent.' };
return { __proto__: null, RELAYED_REQUEST }; })(), Symbol.toStringTag, { value: 'Module' }));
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
const formatWriteStep = (file) => `WRITE ${file}.`;
// A replay meets the files its interrupted attempt left in the launch folder, and the Write tool refuses to
// overwrite a file the agent has not read. An agent that ignores the refusal reports a file it never wrote.
const REPLACE_NOTE_REPLAY = 'The file exists before you write it only when an interrupted attempt of this launch left it, which a replay meets, so Read it first, if it exists, and then replace its entire content.';

;

;
// A log that is written ahead of the edits it names is the only record of them, so a replay keeps it where it would replace another file.
const KEEP_NOTE_REPLAY = 'The file exists before you write it only when an interrupted attempt of this launch left it, which a replay meets, so Read it first, if it exists, and never replace it unread, since the edits it logs may already be made.';
const WROTE_NOTE = 'A write the tool rejected has not written the file, so report a file as written (a wrote flag true, a count of files written, or the path or id of a file returned) only after the tool reported success.';
// Agents that edited files through a Bash command or a script it carried lost backslashes, in single quotes too.
const FILE_WRITE_NOTE = 'Write file content, and any script that edits a file, with the Write or Edit tool, since text sent through a Bash command can lose backslashes and alter backticks.';
const READ_FIRST_NOTE = 'Read a file with the Read tool before your first Edit of it, since the Edit tool refuses a file its agent has not read.';
return { __proto__: null, FILE_WRITE_NOTE, KEEP_NOTE_REPLAY, READ_FIRST_NOTE, REPLACE_NOTE_REPLAY, WROTE_NOTE, formatAddress, formatWriteStep, formatWriteStepWithFolder }; })(), Symbol.toStringTag, { value: 'Module' }));
// roles/opening-investigator.mjs
const __dwfb_roles_opening_investigator_mjs_0c883f16 = Object.freeze(Object.defineProperty((() => { const { RELAYED_REQUEST } = __dwfb_shared_relay_field_mjs_c4915ae9; const { formatWriteStepWithFolder, REPLACE_NOTE_REPLAY, WROTE_NOTE, FILE_WRITE_NOTE, READ_FIRST_NOTE } = __dwfb_shared_bus_file_transport_mjs_e1d916a9;
;
;

// The opening investigator role: its return schema and its prompt builder, which reads only its input record and the hand-off unit's exports.
// Attestations only. The options cross to the chain through the investigation file.
const OPEN_SCHEMA = {
  type: 'object',
  required: ['wrote_file', 'relayed_request'],
  properties: {
    wrote_file:      { type: 'boolean', description: 'true if you wrote your investigation file' },
    relayed_request: RELAYED_REQUEST,
  },
};

const openPrompt = ({ ENV, REPO, invFile }) => `
You are the OPENING INVESTIGATOR of a decision. Find the best answer: every option worth weighing, with
the evidence for and against each.
${ENV}

PROCEDURE:
1. Search the web${REPO ? ' and the codebase above' : ''} with the tools you have for the options that address the decision, including
   a simple baseline. Read the sources, search, and measure where you can. When the rubric holds
   \`## Given options\`, each entry there is an option of ${invFile(1)} under its own id, ahead of the
   options you find, and is judged like the rest.
2. Judge each option against every non-negotiable and weighted criterion of the rubric.
${formatWriteStepWithFolder(invFile(1))} ${REPLACE_NOTE_REPLAY} ${WROTE_NOTE} ${FILE_WRITE_NOTE} ${READ_FIRST_NOTE}
It holds these sections, in this order:
- \`## Options\`: every option you weighed, each under a run-wide id (O1, O2 and so on) with a description
  of what would be built or done, its pros and its cons. Each pro and con names the non-negotiable or
  criterion it bears on and its source. Each defect you find in one of your options and do not fix is a
  con of that option that states the failure. A defect you fix goes into that option's description, with
  the failure the fix removes.
- \`## Leader assumptions\`: the assumptions the leading option rests on.
- \`## Standing\`: every option in order, best first, one line each saying which criteria place it there.
- \`## Searched\`: each direction you tried that yielded no option, with why.
Be concrete and terse. A later investigator reads your file and tries to beat or improve its leader.
Do NOT modify any repo, stage, or commit.
Return via the schema.`;
return { __proto__: null, OPEN_SCHEMA, openPrompt }; })(), Symbol.toStringTag, { value: 'Module' }));
// roles/challenger.mjs
const __dwfb_roles_challenger_mjs_b44a50af = Object.freeze(Object.defineProperty((() => { const { formatWriteStep, REPLACE_NOTE_REPLAY, WROTE_NOTE, FILE_WRITE_NOTE, READ_FIRST_NOTE } = __dwfb_shared_bus_file_transport_mjs_e1d916a9;
// The challenger role: its return schema and its prompt builder, which reads only its input record, its call value, this module's names and the hand-off unit's exports.
// An attestation and one flag. The contributions cross to the chain through the investigation file.
;

// A challenger's contributions are what the next agent must beat, so the rule is stated where it is applied.
const contributionRule = (latest) => `CONTRIBUTION: one of five kinds:
- a NEW OPTION, which includes a COMBINATION of options that genuinely compose (no Frankenstein), naming
  each part by its option id
- a FEATURE ADDED to an option
- a FEATURE REMOVED from an option for a stated reason (it is overkill, or it serves an edge case too
  unlikely to justify its cost)
- a CORRECTION of an error in an earlier file
- a DEFECT in an option under the DEFECT RULE, with its fix when you have one
A NEW OPTION, FEATURE ADDED or FEATURE REMOVED is a change, inside the scope the rubric decides, to what
would be built or done. It must make the option better on at least one weighted criterion or on a plain
measure the rubric does not name, such as simpler, more efficient, faster, or more robust where robustness
is needed, and it cites its evidence. A CORRECTION fixes a false statement of an earlier file, a score
included, and names that statement and its evidence. A DEFECT counts with or without a fix, since it records a
failure that no later agent may build on. No size threshold applies, since several small contributions can
lift an option over another. A FEATURE ADDED, FEATURE REMOVED or CORRECTION contribution targets one of the
three leading options (every option when fewer stand) under \`## Standing\` in ${latest}, unless it names the shortcoming that holds a lower option down and gives evidence that the
contribution resolves it. A contribution that other options can carry unchanged names each of them under
\`also fits\`, by option id, and counts in each option it names. A DEFECT targets the option it is found in,
at any standing. A DEFECT in a contribution names that contribution's id and holds against every option
that carries it.`;

const CHALLENGE_SCHEMA = {
  type: 'object',
  required: ['wrote_file', 'contributed'],
  properties: {
    wrote_file:  { type: 'boolean', description: 'true if you wrote your investigation file' },
    contributed: { type: 'boolean', description: 'false only when your `## Contributions` section reads "None." and your `## Searched` section holds the attempts and the defect checks the prompt names. A DEFECT contribution with no fix is a contribution. false ends the chain.' },
  },
};

const challengePrompt = ({ ENV, list, invFile }, k) => `
You are CHALLENGER ${k} of an investigator chain on a decision. Each investigator reads every earlier
file of the chain and must beat or improve what it holds.
${ENV}
EARLIER INVESTIGATION FILES (read each VERBATIM, in this order):
${list(Array.from({ length: k - 1 }, (_, i) => invFile(i + 1)))}
${contributionRule(invFile(k - 1))}

PROCEDURE:
1. REPLACE THE LEADER: reject one assumption under \`## Leader assumptions\` in ${invFile(k - 1)} and
   search for an option that does better without it. Think past the framing the earlier files share.
2. IMPROVE: try to improve any option under the contribution rule above.
3. Contribute one or more things whenever you can. Record each defect you come across while you replace,
   improve or verify as a DEFECT contribution. Never build a contribution on a part a recorded defect
   names unless that contribution fixes it. Never repeat a contribution an earlier file holds, and never
   edit an earlier file.
${formatWriteStep(invFile(k))} ${REPLACE_NOTE_REPLAY} ${WROTE_NOTE} ${FILE_WRITE_NOTE} ${READ_FIRST_NOTE}
It holds these sections, in this order:
- \`## Contributions\`: each under an id C${k}.1, C${k}.2 and so on, with its kind, the option id it targets
  or, for a new option, the next free option id, the option ids under \`also fits\`, if any, what changes
  in what would be built or done, its pros and its cons (each naming the non-negotiable or criterion it
  bears on and its source), and the earlier statement it corrects, if any. With no contribution the
  section reads \`None.\`
- \`## Leader assumptions\`: the assumptions the leading option now rests on.
- \`## Standing\`: every option of the run in order after your contributions, with each recorded defect no
  file fixes yet weighed against its option, best first, one line each saying which criteria place it
  there.
- \`## Searched\`: each replacement attempt, improvement attempt and defect check that added nothing, with
  why.
Set contributed=false only when \`## Contributions\` reads \`None.\` and \`## Searched\` holds at least one
replacement attempt against the leader's assumptions, and an improvement attempt and a defect check for
each of the three leading options (every option when fewer stand) under \`## Standing\` in ${invFile(k - 1)}. A defect check on a design of software or a process names each of the five hostile inputs with its
result. A defect check on an option that states a rule or a pattern also names each case the rule covers
today and one case of each kind it would cover later, with its result. A defect check on the do-nothing option names no hostile inputs, and reports each defect in
today's design that you come across as a DEFECT contribution. Each attempt and check gives the reason it adds nothing under the
contribution rule.
contributed=false ends the chain, and the decider runs next.
Do NOT modify any repo, stage, or commit.
Return via the schema.`;
return { __proto__: null, CHALLENGE_SCHEMA, challengePrompt }; })(), Symbol.toStringTag, { value: 'Module' }));
// roles/decider.mjs
const __dwfb_roles_decider_mjs_feb459f4 = Object.freeze(Object.defineProperty((() => { const { formatWriteStep, REPLACE_NOTE_REPLAY, WROTE_NOTE, FILE_WRITE_NOTE, READ_FIRST_NOTE } = __dwfb_shared_bus_file_transport_mjs_e1d916a9;
// The decider role: its return schema and its prompt builder, which reads only its input record, its call value, this module's names and the hand-off unit's exports.
// The ranking index, the flip grade and one count. The matrix crosses to the reviewer through decision.md.
;

// The final reviewer's schema reads the ranking index and the flip grades too, and the entry reads the flip grades.
const RANKING = {
  type: 'array',
  description: 'the ranking, best first, as an INDEX only: the reasoning and the matrix live in the decision file',
  items: {
    type: 'object',
    required: ['rank', 'title'],
    properties: {
      rank:          { type: 'integer', description: '1 = the top answer' },
      title:         { type: 'string' },
      combines_with: { type: 'array', items: { type: 'integer' }, description: 'ranks of the other ranked options this one genuinely composes with' },
      excludes:      { type: 'array', items: { type: 'integer' }, description: 'ranks of the ranked options that are MUTUALLY EXCLUSIVE with this one' },
    },
  },
};
const FLIP_GRADES = ['robust', 'fragile'];

const NO_AGENT_CHECK = "such as one that needs a testbed the run lacks, a source no agent can open or the user's own hardware";

const DECIDE_SCHEMA = {
  type: 'object',
  required: ['wrote_file', 'ranking', 'flip', 'user_checks'],
  properties: {
    wrote_file:  { type: 'boolean', description: 'true if you wrote the decision file' },
    ranking:     RANKING,
    flip:        { type: 'string', enum: FLIP_GRADES, description: 'your flip-check grade from the decision file: robust = the smallest change that puts rank 2 above rank 1 is larger than the uncertainty of the input it moves, or no single change does so, or one option ranks alone, fragile = that change is not larger, or the tie rule sets no order between rank 1 and rank 2' },
    user_checks: { type: 'integer', description: 'count of entries under `## Checks for the user` in the decision file (0 if none)' },
  },
};

const decidePrompt = ({ ENV, REPO, list, CONTRIBUTION_DEFECT, TIE_RULE, FLIP_RULE, DECISION_FILE }, files) => `
You are the DECIDER. Rank every option the investigation files hold in one weighted decision matrix. You
rank only those options: the investigation chain builds every option and every combination.
${ENV}
INVESTIGATION FILES (read each VERBATIM, in this order):
${list(files)}
You MAY search the web${REPO ? ' and the codebase' : ''} to fill a gap the files leave.

PROCEDURE:
1. Collect every option of the investigation files under its id, with the contributions it carries. A
   contribution counts in the option it targets and in each option under its \`also fits\`. Each
   defect you find, or that an investigation file records and no file fixes, is a con of that option and
   bears on its cells. ${CONTRIBUTION_DEFECT} The option without that contribution goes under
   \`## Checks for the user\`, with the check that would rank it. A combination the files do not hold goes
   under \`## Checks for the user\` as an untested combination, with the option ids it would join, the
   check that would test it and the result that would change the ranking, and is not ranked. A
   \`combines with\` mark says only that two ranked options compose, and adds no check.
2. Build ONE decision matrix under the rubric: every option and, when not acting is possible, the
   do-nothing option, judged pass or fail on every non-negotiable and scored on every weighted criterion,
   with its weighted total. Each cell cites its source (the investigation file and the
   claim, with the original source it cites) or is marked "own judgment". Never fabricate a citation.
3. RANK every option that passes every non-negotiable by weighted total under the TIE RULE: ${TIE_RULE}
   The file says where a tie group puts a simpler option above a higher total. When the do-nothing
   option ranks first, the answer is not to act.
4. FLIP CHECK: ${FLIP_RULE}
${formatWriteStep(DECISION_FILE)} ${REPLACE_NOTE_REPLAY} ${WROTE_NOTE} ${FILE_WRITE_NOTE} ${READ_FIRST_NOTE}
It holds these sections, in this order:
- \`## Ranking\`: every option that passes every non-negotiable, best first, one line each with its rank,
  title, total, \`combines with\` (the ranks it genuinely composes with) and \`excludes\` (the ranks it is
  mutually exclusive with).
- \`## Options\`: per ranked option, what would be built or done, its pros, its cons and the contributions
  it carries, by id.
- \`## Matrix\`: the matrix table, every option scored.
- \`## Flip check\`: the swap, the grade and any check step 4 names.
- \`## Ruled out\`: each option that fails a non-negotiable, with the non-negotiable, the evidence that
  rules it out (a cited locator, or a complete search of a named scope that found no support) and the
  one observation that would reverse that.
- \`## Changes to investigation facts\`: each fact of an investigation file your own research changed,
  with the old fact, the new fact and the source, or \`None.\`
- \`## Checks for the user\`: each question no agent can settle, ${NO_AGENT_CHECK}, with
  the check and the result that would change the ranking, each option step 1 sends here and each untested
  combination of step 1, or \`None.\` When the decision is about what to test, these checks are part of
  the deliverable.
Every option an investigation file gives an option id, under \`## Options\`, \`## Contributions\` or
\`## Searched\`, appears under \`## Ranking\` or \`## Ruled out\`. A candidate named without an option id is
not an option. Each entry under the rubric's \`## Given options\` that no investigation file gives an
option id goes under \`## Checks for the user\` as a given option no agent weighed, with the check that
would weigh it.
Do NOT modify any repo, stage, or commit.
Return via the schema.`;
return { __proto__: null, DECIDE_SCHEMA, FLIP_GRADES, RANKING, decidePrompt }; })(), Symbol.toStringTag, { value: 'Module' }));
// roles/reviewer.mjs
const __dwfb_roles_reviewer_mjs_b0988435 = Object.freeze(Object.defineProperty((() => { const { RANKING, FLIP_GRADES } = __dwfb_roles_decider_mjs_feb459f4; const { formatWriteStep, KEEP_NOTE_REPLAY, WROTE_NOTE, FILE_WRITE_NOTE, READ_FIRST_NOTE } = __dwfb_shared_bus_file_transport_mjs_e1d916a9;
;
;

// The final reviewer role: its return schema and its prompt builder, which reads only its input record, its call value and the hand-off unit's exports.
// Counts, and the ranking, the flip grade and the check count as its edits leave them. Each defect crosses to the user through review.md.
const REVIEW_SCHEMA = {
  type: 'object',
  required: ['wrote_file', 'defects', 'edits', 'flags', 'ranking', 'flip', 'user_checks'],
  properties: {
    wrote_file: { type: 'boolean', description: 'true if your review file holds every defect, edit and flag you count and the decision file holds every edit it lists' },
    defects:    { type: 'integer', description: 'count of entries under `## Defects` in your review file (0 when it reads "None.")' },
    edits:      { type: 'integer', description: 'count of lines under `## Edits` in your review file (0 when it reads "None.")' },
    flags:      { type: 'integer', description: 'count of entries under `## Flags` in your review file (0 when it reads "None.")' },
    ranking:    { ...RANKING, description: 'the ranking of the decision file after your edits, best first, as an INDEX only' },
    flip:       { type: 'string', enum: FLIP_GRADES, description: 'the grade under `## Flip check` in the decision file after your edits: robust or fragile, as the prompt defines them' },
    user_checks: { type: 'integer', description: 'count of entries under `## Checks for the user` in the decision file after your edits (0 when it reads "None.")' },
  },
};

// review.md is written ahead of each edit it logs, so a replay can tell a dead reviewer's edits from the decider's text.
// The last investigation file reaches the ranking with no later investigator reading it, so the reviewer hunts there too.
const reviewPrompt = ({ ENV, TESTBED, list, CONTRIBUTION_DEFECT, TIE_RULE, FLIP_RULE, DECISION_FILE, REVIEW_FILE, SCRIPTS_DIR }, files) => `
You are the FINAL REVIEWER. Hunt defects in the top options first, then verify the decision file against
its sources and correct each error you can prove.
${ENV}
INVESTIGATION FILES (read each VERBATIM, in this order):
${list(files)}
THE DECISION FILE (read it verbatim): ${DECISION_FILE}

PROCEDURE:
1. OPEN THE LOG, before any edit to ${DECISION_FILE}. ${formatWriteStep(REVIEW_FILE)} ${KEEP_NOTE_REPLAY} ${WROTE_NOTE} ${FILE_WRITE_NOTE} ${READ_FIRST_NOTE}
   It holds these sections, in this order, and a section with no entry reads \`None.\`:
   - \`## Defects\`: each defect step 2 showed, with the option id, its failure and the fix it would take
     when one is within reach
   - \`## Edits\`: one line per edit you make to the decision file: the section, the text before, the text
     after and the evidence
   - \`## Flags\`: each score or order you would judge differently with no proven error, each option without
     a ruling-out contribution that step 2 flags, and each defect you suspect and cannot show, each with your
     reason
   When ${REVIEW_FILE} does not exist, write it with the three headings, each reading \`None.\`
   When it exists, ${DECISION_FILE} may already hold the edits it lists. Add each heading it lacks and
   compare each \`## Edits\` entry, in order, with ${DECISION_FILE}. Keep an entry whose text after the edit that
   file holds, or whose text a later entry changed again. For any other entry, make the edit when its
   evidence still proves it, and drop the entry when it does not. Keep each \`## Defects\` and \`## Flags\` entry
   that still holds, and drop the rest. A kept defect that lacks an edit step 2 asks for gets it in step 2.
   From here on, add each \`## Defects\` and \`## Edits\` entry to ${REVIEW_FILE} BEFORE you make the edit it names,
   so an interruption never leaves an edit no entry names.
2. DEFECT HUNT, before the source checks: test what would be built under each of the three top-ranked
   options against the DEFECT RULE. For a combination, check that its parts fit together. Check ${files.length > 1 ? 'each contribution' : 'each option'} of ${files[files.length - 1]}, since no later investigator read it.
   A defect you show with a concrete failure, cited to the option's text, is an edit to ${DECISION_FILE},
   made once its \`## Defects\` and \`## Edits\` entries are logged: add it as a con under that option in
   \`## Options\` and rescore the cells it bears on, or move the option to \`## Ruled out\` when the defect
   breaks a non-negotiable. Then update the totals, the order,
   the \`combines with\` and \`excludes\` ranks and \`## Flip check\` as steps 4 to 6 say. Never write the
   fix into the option, since no agent would check a fix added after the chain. ${CONTRIBUTION_DEFECT}
   Flag the option without that contribution. A defect you suspect and cannot show is a flag.
3. Open the source behind every cell of the three top-ranked options, behind every non-negotiable
   judgment of every ranked option and behind the evidence of every \`## Ruled out\` entry. Rerun each script under ${SCRIPTS_DIR}/${TESTBED ? ' and each testbed command' : ''} such a cell rests on.
   Sample the sources behind the other cells.
4. Recompute every total. Check that the order follows the TIE RULE: ${TIE_RULE}
   Check that every option an investigation file gives an option id is ranked or ruled out, that each
   entry under the rubric's \`## Given options\` is such an option or a check for the user, and that each
   \`combines with\` and \`excludes\` claim agrees with the entry it names.
5. Fix in ${DECISION_FILE}, with the Edit tool, each error a source, a rerun or the arithmetic proves, once
   its \`## Edits\` entry is logged. Such errors include a wrong citation, a fact the source contradicts, a wrong
   total, an order that does not follow the totals, a missing option, a ranked option that fails a
   non-negotiable (move it to \`## Ruled out\`), or a ruled-out option whose failing non-negotiable a source
   disproves (score it in \`## Matrix\` and rank it). Change no judgment you cannot prove wrong. An edit that moves an option
   to another rank or out of the ranking updates every \`combines with\` and \`excludes\` rank that names a
   moved option.
6. When an edit changes rank 1 or rank 2, a cell, weight or total either one rests on, the part count or
   build size of either one, or the tie group either one lies in, redo \`## Flip check\` in ${DECISION_FILE}
   once its \`## Edits\` entry is logged. The FLIP CHECK is ${FLIP_RULE}
\`defects\`, \`edits\` and \`flags\` count every entry the finished ${REVIEW_FILE} holds, the ones you kept from an
interrupted attempt included. \`wrote_file\` is true once that file holds them and ${DECISION_FILE} holds every
edit it lists, also when an interrupted attempt left both that way and you had nothing to write.
Do NOT modify any repo, stage, or commit.
Return via the schema.`;
return { __proto__: null, REVIEW_SCHEMA, reviewPrompt }; })(), Symbol.toStringTag, { value: 'Module' }));
// ../../shared/bus/attest.mjs
const __dwfb_shared_bus_attest_mjs_076f365c = Object.freeze(Object.defineProperty((() => {
// A write counts only when the agent's return attests it with the literal true, never a truthy value such as 'true' or 1.
const isAttested = (ret, field) => ret?.[field] === true;



;
return { __proto__: null, isAttested }; })(), Symbol.toStringTag, { value: 'Module' }));
const { parseArgs, requireRoot, numWith, refuseRetiredArgs, checkArg, checkTarget, STRING } = __dwfb_shared_args_mjs_1a74f874; const { roleSettingsOf, formatRoles } = __dwfb_shared_role_maps_mjs_7699d660; const { norm, absUnder } = __dwfb_shared_paths_mjs_7178bf99; const { notesArg, makeCallAgent } = __dwfb_shared_exit_survey_mjs_e5242336; const { launchDirOf } = __dwfb_shared_launch_dir_mjs_87bf9240; const { shq } = __dwfb_shared_tool_form_mjs_9a44726a; const { formatReserveStep, formatReplayStep, formatNewLaunchDir, NOTIFICATION_TURN_RULE, refuseRelayedRequest } = __dwfb_shared_launch_text_mjs_08ab0760; const { OPEN_SCHEMA, openPrompt: openPromptOf } = __dwfb_roles_opening_investigator_mjs_0c883f16; const { CHALLENGE_SCHEMA, challengePrompt: challengePromptOf } = __dwfb_roles_challenger_mjs_b44a50af; const { DECIDE_SCHEMA, FLIP_GRADES, decidePrompt: decidePromptOf } = __dwfb_roles_decider_mjs_feb459f4; const { REVIEW_SCHEMA, reviewPrompt: reviewPromptOf } = __dwfb_roles_reviewer_mjs_b0988435; const { formatAddress } = __dwfb_shared_bus_file_transport_mjs_e1d916a9; const { isAttested } = __dwfb_shared_bus_attest_mjs_076f365c;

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
;

// =============================================================================
// Config — everything decision-specific arrives via args so the engine stays general.
// Decide is a CONVERGENCE workflow: it produces a ranked conclusion, not code, so nothing is staged or
// committed. No stage loops back. A decision has no clean convergence point, so maxInvestigators bounds
// the run instead of agreement, and the most agents it starts is known at launch. The main agent authors the
// requirements with the user BEFOREHAND, so the engine spawns no setup agent.
// =============================================================================
// args arrives from the Workflow tool VERBATIM and unvalidated, so each guard names the payload and the fix.
const A = parseArgs(args);
if (!A || !A.runId) {
  throw new Error('args must include at least { runId, root, planPath, launchDir }; got typeof=' + (typeof args));
}
requireRoot(A, '');
checkTarget(A.target);

const RETIRED_ARGS = {
  lenses: 'the investigator chain finds the options, so no lens list is passed',
  checkTool: 'the final reviewer verifies decision.md directly, so no check tool runs',
  selection: 'every run returns a ranked list, and rank 1 is the top answer',
  shortlist: 'the decider ranks every option that passes every must',
  maxRounds: 'no stage loops back, so maxInvestigators bounds the run',
  maxResearchRounds: 'each investigator researches as it goes, so maxInvestigators bounds the research',
  maxResearchers: 'the investigators run one at a time, so maxInvestigators bounds them',
};
refuseRetiredArgs(A, RETIRED_ARGS);

const RUN_ID      = A.runId;
const TARGET      = A.target ?? {};                         // { repo, lang, framework } — OPTIONAL read-only context
const CONTEXT     = checkArg('context', A.context, STRING) ?? '';                       // short extra framing (domain facts the agents won't know)
const TESTBED     = checkArg('testbed', A.testbed, STRING) ?? '';                       // OPTIONAL: how agents may empirically test claims (e.g. a read-only sqlite db + how to query it)
// The upper bound stops a fat-fingered maxInvestigators from spawning agents until something dies.
const num = numWith('It is not coerced — a bound that absorbs garbage produces a zero-round run and reports it as an ordinary result.');
const MAX_INVESTIGATORS = num(A.maxInvestigators, 'maxInvestigators', 1, 4, 10);

// Per-role model tiers + OPTIONAL custom subagent types. Every role reads and judges the rubric, so every role is opus.
const ROLE_KEYS = ['investigate', 'decide', 'review'];
const { M, EF, roleOpts } = roleSettingsOf(A, ROLE_KEYS, { investigate: 'opus', decide: 'opus', review: 'opus' });
const MAX_AGENTS = MAX_INVESTIGATORS + 2;
log(`decide: roles ${formatRoles(ROLE_KEYS, M, EF)}, at most ${MAX_AGENTS} agents (${MAX_INVESTIGATORS} investigator(s), the decider and the reviewer)`);

const ROOT        = norm(A.root);
const abs         = (p) => absUnder(ROOT, p);
const NOTES = notesArg(A.notes);
// Every agent call goes through callAgent, so a notes run reaches each prompt and a run without notes changes none.
const callAgent = makeCallAgent(NOTES);

const REPO        = TARGET.repo ? abs(TARGET.repo) : '';
const STATE_DIR   = abs(A.stateDir ?? `runs/${RUN_ID}`);
// Each launch reruns the chain from the opening investigator and carries no state, so every file it writes lies here.
const LAUNCH_DIR  = launchDirOf(A.launchDir, STATE_DIR);
const INV_DIR     = formatAddress(LAUNCH_DIR, 'investigations');
const invFile     = (k) => formatAddress(INV_DIR, `i${k}.md`);
const SCRIPTS_DIR = formatAddress(LAUNCH_DIR, 'scripts');
const DECISION_FILE = formatAddress(LAUNCH_DIR, 'decision.md');
const REVIEW_FILE = formatAddress(LAUNCH_DIR, 'review.md');

// Requirements: the FIXED rubric of non-negotiable constraints and weighted criteria, read verbatim
// by every agent. It lives in a file (planPath).
if (typeof A.planPath !== 'string' || !A.planPath.trim()) {
  throw new Error('args.planPath is required: pass the ABSOLUTE path to the requirements FILE (the rubric every agent judges against). There is no inline `requirements` arg. A rubric written without plan mode goes to plans/<runId>/ under root first.');
}
const PLAN_PATH   = abs(A.planPath);
const REQ_REF     = `the requirements at ${PLAN_PATH} (read them verbatim: the fixed rubric)`;

// A launch inside a user turn relays that turn's message to every agent (root CLAUDE.md, "Launch from a notification turn").
// A relaunch reserves a new launch folder. A replay keeps its launch's folder, so its pre-launch command reserves none.
const LAUNCH = formatReserveStep(`node <launch.mjs> reserve ${shq(STATE_DIR)}`);
const REPLAY = formatReplayStep(REPO ? `git -C ${shq(REPO)} status --short` : 'node --version');
const NEW_LAUNCH_DIR = formatNewLaunchDir(LAUNCH_DIR);

// =============================================================================
// Shared prompt fragments
// =============================================================================
const CITE = 'Cite each factual claim to its original source: a file:line, a measurement (the exact command and its result), a source URL, or "own judgment" where you have none.';
const HOSTILE_INPUTS = 'a failure, a concurrent edit, a human-set value, state saved before the change (a legacy row, a migration, a value an older version stored), and an edit by another program that no scan has seen yet';
// Simplicity counts the parts left to run, since a rubric that cares about build effort weights it as a criterion.
const SIMPLEST = 'The simplest option has the fewest parts to run and maintain once it is in place (components, steps and rules), and the smaller build breaks a tie that remains.';
// The decider and the reviewer both score options that share a defective contribution, so the rule is stated once.
const CONTRIBUTION_DEFECT = 'A defect in a contribution is a con of every option that carries it and bears on the cells of each. A defect that breaks a non-negotiable in a contribution an option carries rules out the option as stated.';
// The decider and the reviewer apply the same tie rule and flip rule, so each is stated once.
// The weights have no fixed scale, so the margin is a share of their sum. A pairwise margin has no order
// for a chain of near totals (12, 11.4, 10.8 with a margin of 1), so the rule forms groups down one list.
const TIE_RULE = `sort the ranked options by total, best first. The options whose totals lie at most M below
   the highest total, where M is 5% of the sum of every criterion's weight, form a tie group, ranked
   simplest first. ${SIMPLEST} Form each next group the same way from the options left.`;
const FLIP_RULE = `the smallest single change to one cell, one weight, or one option's part count or build
   size that puts rank 2 above rank 1 under the TIE RULE. Grade it ROBUST when that change is larger than
   the uncertainty of the input it moves, FRAGILE when it is not. When rank 1 and rank 2 lie in one tie
   group and are equal in both tie-breakers, the TIE RULE sets no order between them, so grade it FRAGILE
   and name the check that would separate them. When one option ranks alone or no single change puts rank 2
   above rank 1, no swap exists, so say so and grade it ROBUST.`;

const DEFAULT_PATH = `Normal use, an edit by another program or tool, and a failure such as an outage, a timeout or a
locked file are all on the default path. Operator action means only a deliberate configuration change or
command by the user that the requirements neither list as a scenario nor require the decision to provide.
A path they list or require, such as a human commit, a revert or a manual apply path, is on the default
path. A breach reachable only through operator action is a con, never a must failure.`;

const ENV = `THE DECISION + RUBRIC: ${REQ_REF}
${REPO ? `CODEBASE (read-only context — pattern-fit / feasibility only; do NOT modify): ${REPO}  (lang=${TARGET.lang ?? '?'}, framework=${TARGET.framework ?? '?'})\n` : ''}${CONTEXT ? `EXTRA CONTEXT: ${CONTEXT}\n` : ''}${TESTBED ? `TESTBED — ground claims EMPIRICALLY where you can: ${TESTBED}\nPrefer MEASURED evidence over reasoning: run the check and cite the exact command + result in your file,
so a later agent can rerun it. Treat the testbed as READ-ONLY unless it says otherwise. Leave no artifacts in it.
A measured difference smaller than the spread across repeated runs decides nothing: score it own judgment,
low-confidence, and state the spread.\n` : ''}NON-NEGOTIABLES (musts) are pass/fail: an option that fails one is ruled out and never ranked.
Judge each non-negotiable at the depth the requirements state. Where they state none, judge it on the
DEFAULT PATH: the default configuration and the paths the design runs with no operator action.
${DEFAULT_PATH}
WEIGHTED CRITERIA (wants) are scored per option as MET, PARTLY MET or MISSED, each with its cited evidence.
The weighted total counts met as the criterion's full weight, partly met as half its weight and missed as
zero. A want scores met only on a cited source or a measurement, and own judgment scores at most partly met.
Score each weighted criterion on what the option achieves against it, never on its change from the current
state. When not acting is possible, a DO-NOTHING option is scored on the same rubric.
Prefer the SIMPLEST option that meets all requirements. ${SIMPLEST} If a more complex option ranks above it, the
evidence must show why the simpler one is inadequate.
${CITE}
A MEASUREMENT cites its exact command and its result. Save any script it ran under ${SCRIPTS_DIR}/ (create it
if needed) with a file name that no file there holds yet, and never change a script already there, so a later
agent can rerun it and get the result its citer got.
DEFECT RULE: a defect is a concrete failure of an option as stated: the input or path that triggers it, the
step that fails and the wrong result, with its source or a trace through the option's text. Record each
defect you find in an option you read, verify or build on at the moment you find it, where your procedure
says. An investigator also fixes the defect when a fix is within its reach. For an option that is a design
of software or a process, the defect test is each of five hostile inputs: ${HOSTILE_INPUTS}. For an option
that states a rule or a pattern, such as a naming rule, the defect test also applies the rule to each case it
covers today and to one case of each kind it would cover later, and a case the rule names wrongly, twice or
not at all is a defect. A recorded
defect holds until a file fixes it, the file that records it included, so never treat the defective part
as working or build on it.`;

const list = (paths) => paths.map((p) => `  - ${p}`).join('\n');

// =============================================================================
// Role inputs - a role unit reads no name of the entry, so each wrapper builds its role's input record at each call.
// =============================================================================
const openPrompt = () => openPromptOf({
  ENV, REPO, invFile,
});

const challengePrompt = (k) => challengePromptOf({
  ENV, list, invFile,
}, k);

const decidePrompt = (files) => decidePromptOf({
  ENV, REPO, list, CONTRIBUTION_DEFECT, TIE_RULE, FLIP_RULE, DECISION_FILE,
}, files);

const reviewPrompt = (files) => reviewPromptOf({
  ENV, TESTBED, list, CONTRIBUTION_DEFECT, TIE_RULE, FLIP_RULE, DECISION_FILE, REVIEW_FILE, SCRIPTS_DIR,
}, files);

// =============================================================================
// Run state
// =============================================================================
const RESUME = `Replay with the same args and runId, launchDir ${LAUNCH_DIR} included, plus the Workflow tool's resumeFromRunId, so the finished agents return from cache and the dead agent runs again. To replay, ${REPLAY}.`;
const agents = { investigate: 0, decide: 0, review: 0 };   // agents started per phase
const investigationFiles = [];  // every attested investigation file, in chain order
let stop = '';                  // why the chain ended: '' (halted inside it) | dry | cap
let haltKind = '';              // '' (not halted) | 'write-unattested'
let haltReason = '';
let decisionFile = '';          // named only once its writer attested, since an interrupted attempt of this launch can leave a file there
let reviewFile = '';
let ranking = [];
let flip = '';
let userChecks = 0;
let defects = 0;
let edits = 0;
let flags = 0;
const unattested = (who, file) => { haltKind = 'write-unattested'; haltReason = `The ${who} did not confirm writing ${file}.`; log(`  ✋ the ${who} did NOT confirm writing ${file} → halting before any later agent`); };
// The ranking is an index, so an entry with no title cannot be relayed, and an unranked one sorts last.
const rankingOf = (value) => (Array.isArray(value) ? value : [])
  .filter((item) => item !== null && typeof item === 'object' && typeof item.title === 'string' && item.title.trim())
  .sort((a, b) => (Number.isFinite(a.rank) ? a.rank : Infinity) - (Number.isFinite(b.rank) ? b.rank : Infinity));
const countOf = (value) => (Number.isInteger(value) && value > 0 ? value : 0);

run: {
  // ===========================================================================
  // INVESTIGATE: a serial chain, since each agent reads every earlier file.
  // ===========================================================================
  phase('Investigate');
  log(`decide: investigator chain of at most ${MAX_INVESTIGATORS} → ${INV_DIR}`);
  agents.investigate++;
  const opened = await callAgent(openPrompt(), roleOpts('investigate', { schema: OPEN_SCHEMA, phase: 'Investigate', label: 'investigate i1' }));
  if (!opened) throw new Error(`Opening investigator returned nothing (investigate i1: agent skipped or died). ${RESUME}`);
  // A run launched inside a user turn relays that message to every agent, so the first agent stops it before any later one.
  if (opened.relayed_request === true) {
    refuseRelayedRequest('opening investigator', `Relaunch with the same args and runId and ${NEW_LAUNCH_DIR}, ${NOTIFICATION_TURN_RULE}: ${LAUNCH}.`);
  }
  if (!isAttested(opened, 'wrote_file')) { unattested('opening investigator', invFile(1)); break run; }
  investigationFiles.push(invFile(1));
  log(`  ✓ i1 wrote ${invFile(1)}`);

  for (let k = 2; k <= MAX_INVESTIGATORS; k++) {
    agents.investigate++;
    const challenge = await callAgent(challengePrompt(k), roleOpts('investigate', { schema: CHALLENGE_SCHEMA, phase: 'Investigate', label: `investigate i${k}` }));
    if (!challenge) throw new Error(`Challenger returned nothing (investigate i${k}: agent skipped or died). ${RESUME}`);
    if (!isAttested(challenge, 'wrote_file')) { unattested(`challenger i${k}`, invFile(k)); break run; }
    investigationFiles.push(invFile(k));
    if (challenge.contributed === false) {
      stop = 'dry';
      log(`  ✓ i${k} contributed nothing → the chain stops dry after ${k} investigator(s)`);
      break;
    }
    log(`  ✓ i${k} contributed → ${invFile(k)}`);
  }
  if (!stop) {
    stop = 'cap';
    log(`  → the chain stops at the cap: maxInvestigators (${MAX_INVESTIGATORS}) ran`);
  }

  // ===========================================================================
  // DECIDE: one decider ranks every option of every investigation file.
  // ===========================================================================
  phase('Decide');
  agents.decide++;
  const dec = await callAgent(decidePrompt(investigationFiles), roleOpts('decide', { schema: DECIDE_SCHEMA, phase: 'Decide', label: 'decide' }));
  if (!dec) throw new Error(`Decider returned nothing (decide: agent skipped or died). ${RESUME}`);
  if (!isAttested(dec, 'wrote_file')) { unattested('decider', DECISION_FILE); break run; }
  decisionFile = DECISION_FILE;
  ranking = rankingOf(dec.ranking);
  flip = FLIP_GRADES.includes(dec.flip) ? dec.flip : '';
  userChecks = countOf(dec.user_checks);
  log(`  decision ranks ${ranking.length} option(s), rank 1 = "${ranking[0]?.title ?? '?'}" (flip=${flip || '?'}, checks=${userChecks})`);

  // ===========================================================================
  // REVIEW: one final reviewer verifies decision.md and corrects what it can prove.
  // ===========================================================================
  phase('Review');
  agents.review++;
  const rev = await callAgent(reviewPrompt(investigationFiles), roleOpts('review', { schema: REVIEW_SCHEMA, phase: 'Review', label: 'review' }));
  if (!rev) throw new Error(`Reviewer returned nothing (review: agent skipped or died). ${RESUME}`);
  if (!isAttested(rev, 'wrote_file')) { unattested('final reviewer', REVIEW_FILE); break run; }
  reviewFile = REVIEW_FILE;
  defects = countOf(rev.defects);
  edits = countOf(rev.edits);
  flags = countOf(rev.flags);
  const reviewedRanking = rankingOf(rev.ranking);
  // With no edit, decision.md still holds the decider's ranking, so an empty index is a slip and never "no option passes".
  if (!reviewedRanking.length && edits === 0 && ranking.length) {
    log(`  ⚠ the final reviewer returned no ranking and no edit, so the return keeps the decider's ranking, flip grade and check count, which ${DECISION_FILE} still holds`);
  } else {
    ranking = reviewedRanking;
    flip = FLIP_GRADES.includes(rev.flip) ? rev.flip : '';
    userChecks = countOf(rev.user_checks);
  }
  log(`  ✓ the final reviewer showed ${defects} defect(s), made ${edits} edit(s) and raised ${flags} flag(s), rank 1 = "${ranking[0]?.title ?? '?'}" (flip=${flip || '?'}, checks=${userChecks})`);
}

const halted = haltKind !== '';
const HALT_STATUS = {
  'write-unattested': 'BLOCKED (an agent did not confirm writing its file)',
};
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
// Flags take precedence: a flag is a judgment the user settles, an edit one the reviewer already proved.
const status = halted ? HALT_STATUS[haltKind]
  : flags > 0 ? `decided with flags (the final reviewer flags ${plural(flags, 'judgment call')} for the user)`
  : edits > 0 ? `decided with corrections (the final reviewer made ${plural(edits, 'edit')})`
  : 'decided (the final reviewer made no edit and raised no flag)';
log(`decide: ${status}, ${agents.investigate + agents.decide + agents.review} of at most ${MAX_AGENTS} agents started`);

const reviewNote = `the edits under \`## Edits\` and every flag under \`## Flags\` in ${REVIEW_FILE}`;
const flipNote = flip === 'fragile'
  ? `The flip check is graded FRAGILE. Present \`## Flip check\` in ${DECISION_FILE}, since rank 1 turns on the input it names, or the tie rule sets no order between rank 1 and rank 2 and it names the check that would separate them, and let the user settle it. `
  : '';
const checksNote = userChecks
  ? `Present the ${userChecks} check(s) under \`## Checks for the user\` in ${DECISION_FILE}: each names the check to run and what its result would change. `
  : '';
// The reviewer never writes a defect's fix into decision.md, so the fix reaches a build only through the plan file.
const defectsNote = defects
  ? ` Carry each defect under \`## Defects\` in ${REVIEW_FILE}, with its fix when it names one, into the plan file of any pick it names.`
  : '';
// With nothing ranked there is no rank 1 to present or build, so that hand-back names only the ruled-out options.
const decidedStep = ranking.length
  ? `Present the ranking under \`## Ranking\` in ${DECISION_FILE}, with ${reviewNote}. ${flipNote}${checksNote}Rank 1 is the top answer, and the user may combine the entries marked as combinable. When rank 1 is the do-nothing option, the answer is not to act. To build a pick, author it as a plan file, refine it with refine-cycle, then build it with develop-cycle (several picks become several blocks of one plan file).${defectsNote}`
  : `No option passes every non-negotiable: present \`## Ruled out\` in ${DECISION_FILE}, with ${reviewNote}. ${checksNote}Refine the requirements with the user, then relaunch with the same runId and ${NEW_LAUNCH_DIR}. To relaunch, ${LAUNCH}.`;

return {
  runId: RUN_ID,
  status,
  halted,
  haltReason: halted ? haltReason : '',
  chosen: ranking[0]?.title ?? '',
  ranking,
  flip,
  // Every path where a started investigator does not return throws, so the started count is the count that ran.
  investigators: { ran: agents.investigate, stop },
  agents,
  userChecks,
  defects,
  edits,
  flags,
  stateDir: STATE_DIR,
  decisionFile,
  reviewFile,
  investigationFiles,
  failed: [],
  nextStep: halted
    ? `Run halted — ${haltReason} Check that file, then relaunch with the same args and runId, ${NEW_LAUNCH_DIR} and no resumeFromRunId: a resume replays the cached return and halts the same way. The relaunch reruns the chain from the opening investigator in its own launch folder. To relaunch, ${LAUNCH}.`
    : decidedStep,
};
