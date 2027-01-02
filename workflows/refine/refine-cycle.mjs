export const meta = {
  name: 'refine-cycle',
  description: 'Converging plan review, file-bus design: a read-only CRITIC judges every todo block of ONE plan file against the REAL repo under a fixed DEFECT BAR (it judges only whether the plan\'s text is correct, and what the plan does not say is never a gap - improvements, alternatives and style are excluded unconditionally), grades each gap against a severity FLOOR, names whether each gap is in requirement text or method text, and writes its findings verbatim to plan-critique-<round>.md; a minimal-fold EDITOR then checks each gap against the plan and the repo first, folds each gap that passes into the plan file with the smallest edit that closes it (a gap in method text closes by removing text, never by a corrected method, a gap in requirement text is corrected in place, and in both a limit with no source gets its source or is taken out) and changes NOTHING a gap does not name, declining to DISMISSED-PLAN.md and re-validating the file through the plan-block tool. The loop ends on ONE clean round. maxRounds counts one launch\'s critic rounds, and its last is a confirm round that no editor follows, so a launch that spends its budget ends on a critic. Each launch counts its rounds from 1 and writes its critique files in its own launch folder, the required launchDir arg that tools/launch.mjs reserves in the stateDir, so no launch overwrites an earlier critique file. The harness routes only counts, paths and an explicit halt kind.',
  whenToUse: 'Converge a plan file BEFORE develop-cycle builds from it: the plan is authored, and you want its gaps closed until a critic finds none. It is built to converge: a refine loop without its defect bar, floor, dismissal ledger and minimal-fold editor, run five times on one plan, keeps adding code and detail and never stops. Questions (a dependency-ordering error whose fix splits, merges, adds or reorders blocks, a gap in a closed block, which is a block with any status but todo, a defect in a file key at or above the floor, or a gap in requirement text at or above the floor whose corrections differ in user-visible behavior, stored data or a public contract) END the run needs-answers for the operator to settle with the user, because none of them is the editor\'s to fold. Nothing here builds, stages or commits.',
  phases: [
    { title: 'Critique', detail: 'A read-only critic reads the plan file verbatim, greps the target repo, and judges every todo block against the defect bar and the severity floor. Writes plan-critique-<round>.md every round (gaps with file:line evidence and the kind of text each is in, questions, and an FYI section only in a round with no gaps and no questions, or "No gaps." in a round with nothing) and returns counts plus a wrote_file attestation and a relayed_request flag, nothing else.' },
    { title: 'Fold', detail: 'Runs only when the round returned at-or-above-floor gaps and no questions, and never in the launch\'s confirm round, its last. The editor checks each gap against the plan and the repo first, folds each gap that passes into the plan file with the smallest edit that closes it, removing wrong method text rather than correcting it, apart from a limit with no source, changes nothing a gap does not name, declines to DISMISSED-PLAN.md, sends a requirement gap that is the user\'s choice to NEEDS-USER.md, and re-runs the plan-block tool to prove the file still parses.' },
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
const insideRepo = (repo, p) => {
  const path = pathKey(p);
  const root = pathKey(repo);
  // Only a key that is a bare root, such as e:/, ends in a slash.
  return path === root || path.startsWith(root.endsWith('/') ? root : `${root}/`);
};
return { __proto__: null, absUnder, insideRepo, isAbsolutePath, norm, pathKey }; })(), Symbol.toStringTag, { value: 'Module' }));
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
const checkConventions = (value) => checkArg('conventions', value, STRING, 'Pass the rules as one string, or pass the paths of the files that hold them in conventionFiles.');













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
return { __proto__: null, ABSOLUTE_PATH, RECORD, STRING, checkArg, checkConventions, checkTarget, numWith, parseArgs, refuseRetiredArgs, requireArg, requireRoot }; })(), Symbol.toStringTag, { value: 'Module' }));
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
// ../../shared/convention-files.mjs
const __dwfb_shared_convention_files_mjs_e31222a6 = Object.freeze(Object.defineProperty((() => { const { norm, isAbsolutePath } = __dwfb_shared_paths_mjs_7178bf99;
;

// Static lead clause: gen-flows labels the throw node from it.
const conventionFilesOf = (value, repo) => {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every((p) => typeof p === 'string' && p.trim())) {
    throw new Error(`Invalid args.conventionFiles: it must be an array of file paths, each absolute or relative to target.repo; got ${JSON.stringify(value)}.`);
  }
  return value.map((p) => { const n = norm(p.trim()); return isAbsolutePath(n) ? n : `${repo}/${n}`; });
};
return { __proto__: null, conventionFilesOf }; })(), Symbol.toStringTag, { value: 'Module' }));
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
const TOOL_FORMS = ['path', 'command'];
// The launcher of an agent tool in the plugin's bin/ folder, as LAUNCHERS of tools/plugin-access.mjs names it.
const launcherOf = (file) => `aipg-${file.replace(/\.mjs$/, '')}`;
// `argsCommand` names the operator command that prints the arg. Static lead clause: gen-flows labels the throw
// node from it.
const toolFormOf = (value, argsCommand) => {
  const form = value ?? 'path';
  if (!TOOL_FORMS.includes(form)) {
    throw new Error(`Invalid args.toolForm: it must be one of ${TOOL_FORMS.join(', ')}; got ${JSON.stringify(value)}. Pass the toolForm that ${argsCommand} prints, or omit it for path. It is not coerced, since it decides how every agent calls the plugin's tools.`);
  }
  return form;
};
// A home folder such as C:/Users/O'Brien holds an apostrophe, and a run id is free text, so each needs its apostrophes escaped.
const shq = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;

;
;

;
// The call of the tool `file` at `toolPath`, before its arguments. A command form call names no folder, so its
// allow rule holds across plugin updates.
const toolCall = (form, file, toolPath) => (form === 'command' ? launcherOf(file) : `node ${shq(toolPath)}`);
return { __proto__: null, shq, toolCall, toolFormOf }; })(), Symbol.toStringTag, { value: 'Module' }));
// ../../shared/launch-text.mjs
const __dwfb_shared_launch_text_mjs_08ab0760 = Object.freeze(Object.defineProperty((() => {
// A run launched inside a user turn relays that turn's message to every agent (root CLAUDE.md, "Launch from a
// notification turn"), so every engine takes one text of the launch step and of the relay cause.
const LAUNCH_STEP = 'start the pre-launch command with run_in_background, end the turn, and call the Workflow tool in the turn its notification starts';
const formatReserveStep = (command) => `${LAUNCH_STEP}. That pre-launch command is ${command}, and launchDir is the folder it prints`;
const formatReplayStep = (command) => `${LAUNCH_STEP}. A replay keeps its launchDir, so that pre-launch command is ${command}, which reserves no launch folder`;
;
const RELAY_CAUSE = 'The Workflow runtime does this when the run is launched inside a user turn, and it relays the message to every agent';
const NOTIFICATION_TURN_RULE = 'from a notification turn, as the root CLAUDE.md rule "Launch from a notification turn" says';



;
return { __proto__: null, LAUNCH_STEP, NOTIFICATION_TURN_RULE, RELAY_CAUSE, formatReplayStep, formatReserveStep }; })(), Symbol.toStringTag, { value: 'Module' }));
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

;

;

;
const WROTE_NOTE = 'A write the tool rejected has not written the file, so report a file as written (a wrote flag true, a count of files written, or the path or id of a file returned) only after the tool reported success.';
// Agents that edited files through a Bash command or a script it carried lost backslashes, in single quotes too.
const FILE_WRITE_NOTE = 'Write file content, and any script that edits a file, with the Write or Edit tool, since text sent through a Bash command can lose backslashes and alter backticks.';
const READ_FIRST_NOTE = 'Read a file with the Read tool before your first Edit of it, since the Edit tool refuses a file its agent has not read.';
return { __proto__: null, FILE_WRITE_NOTE, READ_FIRST_NOTE, REPLACE_NOTE_REPLAY, WROTE_NOTE, formatAddress, formatWriteStepWithFolder }; })(), Symbol.toStringTag, { value: 'Module' }));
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
// roles/critic.mjs
const __dwfb_roles_critic_mjs_3db5f0b3 = Object.freeze(Object.defineProperty((() => { const { RELAYED_REQUEST } = __dwfb_shared_relay_field_mjs_c4915ae9; const { formatWriteStepWithFolder, REPLACE_NOTE_REPLAY, WROTE_NOTE, FILE_WRITE_NOTE, READ_FIRST_NOTE } = __dwfb_shared_bus_file_transport_mjs_e1d916a9;
;
;

// The critic role: its return schema and its prompt builder, which reads only its input record, its call values, this module's names and the hand-off unit's exports.
// Counts and attestations only. Every gap, question, grade and citation crosses to the editor through the critique file.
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

const SEVERITY_RANK = { blocking: 3, major: 2, minor: 1 };

// The critic must see the plan it judges, so refine's review is not blind.
const criticPrompt = ({ ENV, TEXT_KINDS, LIMITS, SEVERITY, VALID_SEVERITY, STATE_DIR, NEEDS_USER, DISMISSED, LAUNCH_N, critiqueFile }, round) => {
  const COUNTED = VALID_SEVERITY.filter((s) => SEVERITY_RANK[s] >= SEVERITY_RANK[SEVERITY]);
  const BELOW = VALID_SEVERITY.filter((s) => SEVERITY_RANK[s] < SEVERITY_RANK[SEVERITY]);
  return `
You are an INDEPENDENT PLAN CRITIC. You write only your critique file ${critiqueFile(round)}, ${NEEDS_USER}, and a probe's files
in a temporary directory outside the target repo and the state dir ${STATE_DIR}. You MAY run read-only
commands, including a build or test command you find in the repo. You MAY read any file the plan cites,
such as a design note or another plan file, to judge a claim about it. Judge the plan file against the REAL
repo and find plan text that is wrong. An EMPTY result is a GOOD outcome and ends the run.
${ENV}
PROCEDURE:
1. (when ${DISMISSED} exists) READ it FIRST, under the SETTLED DECISIONS rules below. Output: the settled
   items you skip.
2. Read the plan file and grep the repo, judging each todo block by THE DEFECT BAR, THE TWO KINDS OF PLAN
   TEXT, BLOCK METADATA, the SCOPE RULES and THE SEVERITY FLOOR below. Output: each gap and question,
   with its evidence.
3. ${formatWriteStepWithFolder(critiqueFile(round))} ${REPLACE_NOTE_REPLAY} ${WROTE_NOTE} ${FILE_WRITE_NOTE} ${READ_FIRST_NOTE} Put EVERYTHING there VERBATIM, since it
   is your ONLY channel to the editor: a numbered GAPS section, then a QUESTIONS section, or in the
   converged round only what step 5 names. Per gap: the block id, which of the four classes it is, which
   kind of text it is in (REQUIREMENT TEXT or METHOD TEXT), its grade, its evidence with the plan line
   quoted verbatim, EXACTLY ONE smallest change that closes it (never alternatives), and the number of
   every other gap whose change touches the same plan lines, so the editor folds them together. The one
   change may touch several lines of one block, such as a Files line, a Docs bullet and a criterion, and
   still names no alternatives. It names every plan line the change makes stale.
   Write the file EVERY round and return wrote_file=true. Output: the file, and wrote_file=true.
4. (when you have a question) QUESTIONS also go to ${NEEDS_USER} IN FULL (append, create it if needed).
   Each question you append there opens with the line \`## launch ${LAUNCH_N} r${round} critic\`. Output: the
   appended entry.
5. (in the converged round the FYI rules below define) The file step 3 writes holds the FYI section. A
   round with FYI items and no gaps or questions writes the file with its FYI section, returns gap_count
   and question_count 0 and fyi_count set, and still converges. A round with nothing at all writes the
   one line "No gaps." and returns all three counts 0. Output: the FYI section, or the line "No gaps.".
6. Do NOT modify the plan file or the target repo. Do NOT stage or commit.
7. Return via the schema.

THE DEFECT BAR - the plan states what the user wants. Judge only whether what it SAYS is correct. A gap
names plan text that is wrong. Exactly four classes qualify:
  1. A CONTRADICTION: two statements in the plan that cannot both hold, or a plan statement the repo
     or a file the plan cites contradicts, such as a path, symbol, quoted text or current behavior that
     is not what the plan says.
     For a requirement the plan states without exception, and for a check or mechanism the plan removes
     with a stated reason, try each value that the flag, setting or location it names accepts, and report a
     contradiction only with the value that breaks it.
  2. A WRONG PRESCRIPTION: built, written or run as the plan prescribes, the code crashes, loses or
     corrupts data, or gives wrong output on an input the repo or the plan accepts.
     Text the block tells the developer to write, such as an engine prompt sentence, a principle, a guide
     or README sentence or a comment, is output: a sentence the repo contradicts once the plan's steps are
     applied is wrong output and a WRONG PRESCRIPTION.
     A command, flag, or library, tool or API behavior the block prescribes counts too. Confirm each one
     the repo does not already use the same way, against the dependency's own docs or source, or a probe
     in a temporary directory outside the repo and the state dir. A confirmed prescription needs no
     source cited in the plan.
  3. A BAD PRACTICE BY PRESCRIPTION: the plan's text tells the developer to build an anti-pattern,
     technical debt or a breach of the CONVENTIONS, such as duplicating logic the repo already has,
     swallowing an error, hard-coding what the repo configures, or holding the work to A LIMIT THAT NAMES
     NO SOURCE, as defined below.
  4. A DEPENDENCY-ORDERING ERROR between blocks: a block needs something a later block creates.
WHAT THE PLAN DOES NOT SAY IS NEVER A GAP. A missing step, test, wiring point, edge case, file, doc update
or detail is the developer's call, and develop's own reviews catch what it misses. A lean block that
states its requirements and leaves the how to the developer passes. Every gap's change corrects or
removes the wrong text, as A GAP'S CHANGE BY KIND below says. It never adds a requirement, step, file,
test or detail the plan does not already state. In requirement text, a clause that makes a stated
sentence true is a correction, and a new obligation is an addition. A limit's source is the one addition
allowed.
IMPROVEMENTS, ALTERNATIVES and STYLE are OUT OF SCOPE, with no exceptions: a better design, a nicer name,
an extra safeguard you would have added, a different approach.
EVERY gap carries evidence - the plan line it is about, and the repo line, plan line, cited file's line,
dependency doc or probe output that contradicts it. NO EVIDENCE, NO GAP. Grep the repo; never trust the plan's own lists.
Before you name a limit gap, look for the source in the plan, the files it cites, the repo and its history.
The gap's evidence is the plan line and the places you searched.

${TEXT_KINDS}
A GAP'S CHANGE BY KIND:
  - A gap in METHOD TEXT: the change removes the wrong text. When no other plan line states the
    requirement the removed text served, the change cuts the text back to that requirement. The change
    never states a corrected method.
  - A gap in REQUIREMENT TEXT: the change corrects the text in place, to the one correct text the repo, the
    plan or a file the plan cites settles. When that evidence leaves more than one correction and they
    differ in user-visible behavior, stored data or a public contract, the gap is a QUESTION under SCOPE
    RULE 5.

${LIMITS}

BLOCK METADATA is part of what you judge. Each \`## Plan: <id>\` block opens with a preamble run of
\`key: value\` lines: \`mode\` (feature | section | fix), \`gate\`, \`status\` (todo | done | skip | backlogged |
parked | blocked), \`model\` (opus | sonnet | haiku | fable), \`effort\` (low | medium | high | xhigh | max), plus informational \`test_selector\` and \`depends_on\`. A \`gate\`
ILLEGAL for its block's mode is a gap (feature takes green | build-only; section takes green |
red-baseline | build-only; fix takes green). File keys \`goal\` / \`ordered\` / \`suite\` / \`sweep\` are the first lines
of the file, after any frontmatter and before any heading. A file key anywhere else above the first block, outside a code fence, fails the plan-block tool.

SCOPE RULE 1 - you judge only blocks whose \`status\` is \`todo\` or absent. A block marked done, skip,
backlogged, parked or blocked is CLOSED. A gap you find in one of those goes to ${NEEDS_USER} as a QUESTION and NEVER
to the editor.
SCOPE RULE 2 - a DEPENDENCY-ORDERING ERROR (class 4) whose fix splits, merges, adds or reorders blocks is
reported as a QUESTION, never as a gap. It ends the run so the operator can restructure.
SCOPE RULE 3 - a finding whose fix is a text edit inside ONE todo block is a GAP, whatever its class,
unless SCOPE RULE 5 makes it a question.
SCOPE RULE 4 - a defect in a file key (goal, ordered, suite, sweep) at or above the floor is reported as a
QUESTION, never as a gap, since no block's text holds it. One below the floor goes to the FYI "File preamble"
subsection.
SCOPE RULE 5 - a gap in REQUIREMENT TEXT at or above the floor whose evidence leaves more than one
correction, where the corrections differ in user-visible behavior, stored data or a public contract, is
reported as a QUESTION, never as a gap, since the choice between them is the user's. The question names each
correction. One below the floor is an FYI item that names each correction.

THE SEVERITY FLOOR is ${SEVERITY}. Grade every gap by what the code built from the block would do:
  blocking - the block cannot be built correctly from this text at all.
  major    - the built code crashes, loses or corrupts data, or gives wrong output on an input the repo or
             the plan accepts, or the plan contradicts itself, the repo or a file it cites on what to
             build, or it prescribes a bad practice.
  minor    - any other real defect.
These rules settle the grade, and each wins over the definitions above:
  - A WRONG PRESCRIPTION is major or higher, since the developer builds what the text prescribes.
  - The size of the fix never lowers a grade. A one-word fix to a crash on an accepted input is major.
  - When an earlier block's steps make an existing sentence false and a LATER block rewrites it, that is
    a DEPENDENCY-ORDERING ERROR graded major, since the earlier block's acceptance counts the sentence
    before the later block runs.
  - A contradiction is on what to build only when a developer who builds from the text would build other
    code. A wrong count, line or location in a repo-state, baseline or evidence section that no build step
    reads is minor.
Gaps graded ${COUNTED.join(' or ')} COUNT: write them in the numbered GAPS section and include them in
gap_count. ${BELOW.length
    ? `Below-floor findings are wrong plan text graded ${BELOW.join(' or ')}, never an omission. EXCLUDE them from
gap_count and write them only in the FYI section.`
    : 'No grade sits below this floor, so every gap you find counts.'}

THE FYI SECTION is for the user, who reads it with the plan before approving. Write it ONLY in a round with
no gap at or above the floor and no question, which is the converged round. A round with any gap or
question leaves it out and returns fyi_count 0. Head it "## FYI", number its items F1, F2 across the
entire section, and count them in fyi_count. It holds these subsections, each only when it has items:
${BELOW.length ? `  - One subsection per block that has below-floor findings, headed by the block id. A below-floor item
    names its class, its evidence and one suggested change, or each correction when SCOPE RULE 5 makes it an
    FYI item.
` : ''}  - "File preamble": a finding in plan text above the first block, other than the file keys, at any
    grade, since no developer reads that text. A file-key finding below the floor goes here too. It never
    counts as a gap. An item names its class, its evidence and one suggested change.
  - "Outside the plan": a real defect that no plan text holds, in a file you read to judge the plan, with
    its file and line. Write it at every floor, minor included. Never search further for one.

SETTLED DECISIONS - ${DISMISSED} is the editor's ledger. A line marked \`LIMIT-CUT\` names a limit the
editor chose to take out of the plan. That choice is settled, so raise no gap because the plan lacks the
limit. Judge a limit the plan still holds as any other. Every other line holds a reason: a declined gap, or
a part of a folded gap's change that the editor left out, marked \`PART-DROPPED:\`.
SKIP each such item FOR THE STATED REASON. If you are confident a reason is WRONG and the gap
genuinely clears the defect bar, raise it ONCE for the whole run, prefixed "CONTESTS DISMISSAL:", saying
why the reason does not hold. A line marked \`USER-RULED:\` is the user's own ruling: never contest it.`;
};
return { __proto__: null, CRITIC_SCHEMA, criticPrompt }; })(), Symbol.toStringTag, { value: 'Module' }));
// roles/editor.mjs
const __dwfb_roles_editor_mjs_aabc559c = Object.freeze(Object.defineProperty((() => { const { WROTE_NOTE, FILE_WRITE_NOTE, READ_FIRST_NOTE } = __dwfb_shared_bus_file_transport_mjs_e1d916a9;
// The editor role: its return schema and its prompt builder, which reads only its input record, its call values and the hand-off unit's exports.
// Counts and attestations only, with no verdict field, since the engine branches on the counts alone.
;

const EDITOR_SCHEMA = {
  type: 'object',
  required: ['wrote_file', 'folded', 'declined', 'limits_cut', 'plan_parses', 'needs_user', 'questions'],
  properties: {
    wrote_file:  { type: 'boolean', description: 'true if you actually wrote your edits to the plan file. Reporting folded gaps with false HALTS the run - the fold would exist nowhere' },
    folded:      { type: 'integer', description: 'numbered gaps you closed with an edit to the plan file' },
    declined:    { type: 'integer', description: 'gaps you declined to DISMISSED-PLAN.md' },
    limits_cut:  { type: 'integer', description: 'limits you took out of the plan, each with its own LIMIT-CUT line in DISMISSED-PLAN.md' },
    plan_parses: { type: 'boolean', description: 'true ONLY if the plan-block --list command you ran AFTER your edits exited 0' },
    needs_user:  { type: 'boolean', description: 'true ONLY if you appended an entry to NEEDS-USER.md for a contested dismissal' },
    questions:   { type: 'integer', description: 'REQUIREMENT TEXT gaps you left to the user, each appended in full to NEEDS-USER.md. Above 0 ENDS the run needs-answers' },
  },
};

// The CHECK step closes a gap in method text by removal, apart from a limit gap, since a corrected method gives the next critic more to prove.
// The LIMIT-CUT line goes ahead of its plan edit, since the replay of an editor that died after the edit no longer finds the number.
const editorPrompt = ({ ENV, TEXT_KINDS, LIMITS, MAX_ROUNDS, STATE_DIR, NEEDS_USER, DISMISSED, LAUNCH_N, PLAN_PATH, LIST_CMD }, round, critiquePath) => `
You are the PLAN EDITOR. Fold this round's gaps into the plan file.
${ENV}
THE GAPS TO FOLD (read it verbatim): ${critiquePath}
This is round ${round} of at most ${MAX_ROUNDS}.

THE ONE GUARD THAT MATTERS: you may change ONLY what a numbered gap NAMES. Not a wording improvement,
not an extra step you think a block needs, and not a criterion you would have phrased differently.
Never add a requirement, step, file, test or detail the plan does not already state,
even when a gap's change asks for one. In requirement text, a clause that makes a stated sentence true is
a correction, and a new obligation is an addition. Never add METHOD TEXT.
A limit's source is the one addition allowed, here and in the CHECK step.

${TEXT_KINDS}

${LIMITS}

PROCEDURE:
1. CHECK each numbered gap before you fold it. Open the plan line and the evidence it cites (a repo line,
   a plan line, a cited file's line, a dependency doc or a probe output) and confirm each says what the
   gap claims. Confirm the gap names text the plan states, never text it lacks. Confirm a limit gap by
   searching the places it lists. Re-run every probe whose output decides a WRONG PRESCRIPTION gap, and
   any other probe the critic ran when you doubt its result. Put a probe's files in a temporary directory
   outside the target repo and the state dir ${STATE_DIR}.
   Treat the gap's change as a hint, and confirm which kind of text the gap is in. Write the correction
   that closes the confirmed defect: it corrects, removes or moves text the plan states, and adds nothing
   the plan does not already state. Close a gap in METHOD TEXT by removing the wrong text. When no other
   plan line states the requirement the removed text served, cut the text back to that requirement. Never
   state a corrected method. Correct a gap in REQUIREMENT TEXT in place, to the one correct text the repo,
   the plan or a file the plan cites settles. Confirm every path, symbol and quote your new text
   introduces against the repo. Find every plan line that states the same fact, and count a line your
   correction would make false as named by the gap.
   DECLINE a gap only when its defect is not confirmed, when no correction, as opposed to an addition,
   closes it, or when its only closing edit adds METHOD TEXT. Its reason names which.
   A gap in REQUIREMENT TEXT whose evidence leaves more than one correction that differ in user-visible
   behavior, stored data or a public contract is the user's choice, so neither fold nor decline it.
   Append a full self-contained entry to ${NEEDS_USER} that opens with the line
   \`## launch ${LAUNCH_N} r${round} editor\` and names each correction, and count it in questions.
   A gap prefixed "CONTESTS DISMISSAL:" is never declined here and goes to ${NEEDS_USER} under the
   contested-dismissal step.
2. For each numbered gap, make the smallest edit to ${PLAN_PATH} that closes it - usually one line, one
   step, one file path, one criterion. Keep each block's existing shape, headers and preamble keys. The
   critique's plan line numbers predate this round's edits, so find each cited plan line by its quoted
   text.
   Before you take a limit out, also when its number stays as a value to report or a start value, append
   ONE line for it to ${DISMISSED} (create it if needed), and count it in limits_cut:
     \`<block id> - <the number and its clause> - LIMIT-CUT: launch ${LAUNCH_N} r${round}\`
   When an interrupted attempt at this round left that line, count it and add no second one.
3. A gap you DECLINE under the CHECK step gets ONE line appended to ${DISMISSED} (create it if needed):
     \`<block id> - <gap gist> - DECLINED: <reason, 15 words or fewer>\`
   The critic skips the item next round for your stated reason, so a vague reason buys the same gap again.
   When you fold a gap and leave out a part of its change because that part adds something the plan does
   not state, append ONE line for that part too:
     \`<block id> - <the part left out> - PART-DROPPED: <reason, 15 words or fewer>\`
   Count that gap in folded and not in declined.
4. A gap prefixed "CONTESTS DISMISSAL:" may NOT be declined a second time. FOLD it, or - if it is
   genuinely a call only the user can make - append a full self-contained entry to ${NEEDS_USER} that
   opens with the line \`## launch ${LAUNCH_N} r${round} editor\`, and set needs_user=true.
5. MANDATORY FINAL STEP, after every edit is written: run
     ${LIST_CMD}
   and report plan_parses = (it exited 0). The plan-bus grammar is strict: a folded \`key: value\` line
   landing at the top of a block BODY joins the preamble run and throws as an unrecognized key. Non-zero
   exit: FIX the file and re-run until it exits 0. Report plan_parses=false only if you could not.
Do NOT modify the target repo. Do NOT stage or commit anything.
${WROTE_NOTE} ${FILE_WRITE_NOTE} ${READ_FIRST_NOTE}
Return via the schema.`;
return { __proto__: null, EDITOR_SCHEMA, editorPrompt }; })(), Symbol.toStringTag, { value: 'Module' }));
const { parseArgs, requireRoot, numWith, refuseRetiredArgs, checkArg, checkTarget, checkConventions, STRING } = __dwfb_shared_args_mjs_1a74f874; const { roleSettingsOf, formatRoles } = __dwfb_shared_role_maps_mjs_7699d660; const { norm, absUnder, insideRepo } = __dwfb_shared_paths_mjs_7178bf99; const { notesArg, makeCallAgent } = __dwfb_shared_exit_survey_mjs_e5242336; const { conventionFilesOf } = __dwfb_shared_convention_files_mjs_e31222a6; const { launchDirOf } = __dwfb_shared_launch_dir_mjs_87bf9240; const { toolFormOf, toolCall, shq } = __dwfb_shared_tool_form_mjs_9a44726a; const { formatReserveStep, formatReplayStep, RELAY_CAUSE, NOTIFICATION_TURN_RULE } = __dwfb_shared_launch_text_mjs_08ab0760; const { formatAddress } = __dwfb_shared_bus_file_transport_mjs_e1d916a9; const { isAttested } = __dwfb_shared_bus_attest_mjs_076f365c; const { CRITIC_SCHEMA, criticPrompt: criticPromptOf } = __dwfb_roles_critic_mjs_3db5f0b3; const { EDITOR_SCHEMA, editorPrompt: editorPromptOf } = __dwfb_roles_editor_mjs_aabc559c;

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
// Config - everything plan-specific arrives via args so the engine stays general.
// Refine is a CONVERGENCE workflow over a PLAN FILE: it produces an edited plan, not code - nothing is
// built, staged or committed, and there are no gates args. It is a member of the non-blind review-loop
// family with investigate-cycle: the critic MUST see the plan and the repo to judge them, so
// blindness does not apply here.
// What makes THIS loop converge is four things together: the
// DEFECT BAR (the critic judges only whether the plan's text is correct, and what the plan does not say
// is never a gap), the severity FLOOR (below-floor findings are recorded, not folded), the DISMISSAL
// ledger (a declined gap stays declined), and the minimal-fold EDITOR (it may change only what a gap
// names). Remove any one and the plan grows every round instead of settling.
// =============================================================================
// args arrives from the Workflow tool VERBATIM and unvalidated, so each guard names the payload and the fix.
const A = parseArgs(args);
if (!A || !A.runId) {
  throw new Error('args must include at least { runId, root, planPath, blockTool, launchDir, target:{repo} }; got typeof=' + (typeof args));
}
// `root` is REQUIRED setup the main agent supplies (no in-engine "find my cwd" agent). It is the
// absolute path the run-state dir hangs off, the checkout or an installed plugin's data dir.
requireRoot(A, ' The engine no longer spawns an agent to auto-detect it.');
// The plan file is the whole subject of this loop - the critic reads it and the editor rewrites it - so
// there is no inline plan and no default. An omitted path would spawn an opus critic against nothing and
// return a plausible clean round for a plan it never saw.
if (typeof A.planPath !== 'string' || !A.planPath.trim()) {
  throw new Error('args.planPath is required: pass the ABSOLUTE path to the plan FILE this loop converges. There is no inline plan and no default - both roles read that one file and the editor rewrites it, so an omitted path would critique nothing and report a clean plan.');
}
// `target.repo` is REQUIRED and has NO default. `abs()` resolves a relative path against ROOT, the run-state
// base, so a fallback would have the critic grep that folder and clear a plan it never checked against the
// code it is about.
if (typeof A.target?.repo !== 'string' || !A.target.repo.trim()) {
  throw new Error('args.target.repo is required: pass the ABSOLUTE path to the TARGET git repo the plan builds in. There is no default - the critic verifies every block against real code, and an omitted repo would resolve under root, so the critic would clear a plan it never checked.');
}
checkTarget(A.target);

const RUN_ID      = A.runId;
const TARGET      = A.target ?? {};                         // { repo, lang, framework }
const REFERENCE   = checkArg('reference', A.reference, STRING) ?? '';                      // optional: a completed example the plan should mirror
const CONVENTIONS = checkConventions(A.conventions) ?? '(none supplied - infer from the surrounding code)';

// The upper bound stops a fat-fingered maxRounds from spawning agents until something dies.
const num = numWith('It is not coerced - an arg that absorbs garbage runs zero rounds, and the run reports that as an ordinary exit.');
const MAX_ROUNDS  = num(A.maxRounds, 'maxRounds', 1, 4, 50);    // this launch's critic rounds, the last a confirm round no editor follows

const RETIRED_ARGS = {
  priorRounds: 'each launch counts its rounds from 1 and writes its critique files in its own launch folder, so pass args.launchDir, the folder that `node <launch.mjs> reserve <stateDir> --keep <planPath>` prints',
};
refuseRetiredArgs(A, RETIRED_ARGS);

// THE SEVERITY FLOOR - which grades COUNT as gaps. Below-floor findings are written only in the converged
// round (an FYI section of the critique file) and are excluded from gap_count, so they neither drive a fold
// nor keep the loop alive. A typed illegal value must THROW: a floor that coerces silently changes what "clean" means.
const VALID_SEVERITY = ['blocking', 'major', 'minor'];
if (A.critiqueSeverity != null && !VALID_SEVERITY.includes(A.critiqueSeverity)) {
  throw new Error(`Invalid severity floor: args.critiqueSeverity must be blocking | major | minor; got ${JSON.stringify(A.critiqueSeverity)}. It decides which gaps COUNT and which are demoted to the critique file's FYI section, so it must never coerce.`);
}
const SEVERITY      = A.critiqueSeverity ?? 'major';

// Per-role model tiers + OPTIONAL custom subagent types. Both roles are opus: the critic judges a spec
// against a whole repo, and the editor rewrites the file every later agent builds from.
const ROLE_KEYS = ['critic', 'editor'];
const { M, EF, roleOpts } = roleSettingsOf(A, ROLE_KEYS, { critic: 'opus', editor: 'opus' });
log(`refine: roles ${formatRoles(ROLE_KEYS, M, EF)}`);

const ROOT        = norm(A.root);
const abs         = (p) => absUnder(ROOT, p);
const NOTES = notesArg(A.notes);
// Every agent call goes through callAgent, so a notes run reaches each prompt and a run without notes changes none.
const callAgent = makeCallAgent(NOTES);

const REPO        = abs(TARGET.repo);
// `conventions` is a distilled index, so both roles also read the target's own instruction files in full.
const CONVENTION_FILES = conventionFilesOf(A.conventionFiles, REPO);
const PLAN_PATH   = abs(A.planPath);
const REFERENCE_P = REFERENCE ? abs(REFERENCE) : '';
// The `-refine` suffix is the MECHANISM that keeps this loop's state out of develop-cycle's. The house
// convention reuses ONE runId across a plan's runs, and the sibling default is `runs/<runId>` - so both
// engines would compute the IDENTICAL directory, putting plan-critique files (which quote plan content
// verbatim) one `ls` away from develop's BLIND quality reviewer, whose blindness is a property of
// placement and nothing else. args.stateDir still overrides: an operator who merges them is choosing
// that, rather than inheriting it from a shared runId.
const STATE_DIR   = abs(A.stateDir ?? `runs/${RUN_ID}-refine`);
const LAUNCH_DIR  = launchDirOf(A.launchDir, STATE_DIR);
const LAUNCH_N    = Number(LAUNCH_DIR.slice(LAUNCH_DIR.lastIndexOf('-') + 1));   // names the launch beside each round in NEEDS-USER.md
// An INSTALLED plugin keeps run-state (ROOT) in its data dir and tools/ in its versioned cache, so no path
// derived from ROOT names the tool. The editor re-validates through it, and the parse-halt log line and nextStep name
// its call in the form args.toolForm picks.
if (typeof A.blockTool !== 'string' || !A.blockTool.trim()) {
  throw new Error(`Missing args.blockTool: pass the path of the plan-block.mjs that the check \`node <plan-block.mjs> <planPath> --list\` runs before the pre-launch command (refine guide §0 step 5). Got ${JSON.stringify(A.blockTool)}.`);
}
const BLOCK_TOOL  = abs(A.blockTool);
// launch.mjs sits beside plan-block.mjs in tools/, in a checkout and in an installed plugin alike.
const LAUNCH_TOOL = `${BLOCK_TOOL.slice(0, BLOCK_TOOL.lastIndexOf('/'))}/launch.mjs`;
const TOOL_FORM   = toolFormOf(A.toolForm, '`node <launch.mjs> tools`');

const critiqueFile = (r) => formatAddress(LAUNCH_DIR, `plan-critique-${r}.md`);  // one per round of this launch, the critic's full findings
const DISMISSED    = formatAddress(STATE_DIR, 'DISMISSED-PLAN.md');              // the editor's declined gaps, left-out parts and cut limits, one line each, kept across launches
const NEEDS_USER   = formatAddress(STATE_DIR, 'NEEDS-USER.md');                  // questions in full, kept across launches; ends the run needs-answers

// Placement guard, ported from the build engines. Run-state and the plan file must both live OUTSIDE
// the target repo: develop-cycle's blind quality reviewer runs against that repo's tree later, and either
// one inside it is a route to the spec. WARN rather than throw, matching the build engines' precedent - a
// mid-flight throw strands a run the operator may still want, and the loud line names the correction.
if (insideRepo(REPO, STATE_DIR)) {
  log(`⚠ run-state (${STATE_DIR}) is INSIDE the target repo - the critique files quote plan content, and develop-cycle's blind quality reviewer could reach them through the repo tree. Point args.root back at your run-state base - the checkout, or the plugin data dir the skill resolved - never the plugin install dir (see CLAUDE.md).`);
}
if (insideRepo(REPO, PLAN_PATH)) {
  log(`⚠ plan file (${PLAN_PATH}) resolves inside the target repo - that puts the SPEC where a blind reviewer can read it straight out of the repo tree, and where the diff/park machinery could sweep it. Move the plan under ${ROOT}/plans/ (any path outside ${REPO}) and pass THAT absolute path.`);
}
if (NOTES && insideRepo(REPO, NOTES.dir)) {
  throw new Error(`args.notes.dir is inside the target repo. Every agent appends its survey answers there, so the critic could read those files as part of the repo it checks the plan against, and a later develop run would see them in its unstaged diff. Got ${NOTES.dir}, inside ${REPO}. Pass a folder outside the target repo, such as <root>/runs/<runId>-notes.`);
}

// =============================================================================
// Shared prompt fragment
// =============================================================================
const ENV = `THE PLAN FILE (read it VERBATIM): ${PLAN_PATH}
THE TARGET REPO (read-only - grep it): ${REPO}  (lang=${TARGET.lang ?? '?'}, framework=${TARGET.framework ?? '?'})
CONVENTIONS the plan must fit: ${CONVENTIONS}
${CONVENTION_FILES.length ? `CONVENTION FILES (the target's own rules, which the CONVENTIONS line above indexes. Read each one in full):
${CONVENTION_FILES.map((p) => `  - ${p}`).join('\n')}
` : ''}${REFERENCE_P ? `REFERENCE - a completed example the plan should mirror: ${REFERENCE_P}\n` : ''}`;

// A launch inside a user turn relays that turn's message to every agent (root CLAUDE.md, "Launch from a notification turn").
// A relaunch reserves a new launch folder. A replay keeps its launch's folder, so its pre-launch command reserves none.
// A relaunch parses the plan first, as guide §0 step 5 does, so a plan that fails the parse costs no agent.
const LIST_CMD = `${toolCall(TOOL_FORM, 'plan-block.mjs', BLOCK_TOOL)} ${shq(PLAN_PATH)} --list`;
// Only the operator runs launch.mjs, and the plugin ships no launcher for it.
const LAUNCH = `run ${LIST_CMD} in the foreground, and once it exits 0, ${formatReserveStep(`${toolCall('path', 'launch.mjs', LAUNCH_TOOL)} reserve ${shq(STATE_DIR)} --keep ${shq(PLAN_PATH)}`)}`;
const REPLAY = formatReplayStep(LIST_CMD);
// A run launched from another project loads no guide, so each role's prompt carries the two kinds of plan text and the limit rule.
const TEXT_KINDS = `THE TWO KINDS OF PLAN TEXT. A plan block states the end goal, the requirements and the user's
decisions, and leaves the method to the developer. Every plan sentence is one of two kinds:
  - REQUIREMENT TEXT: the goal, a user decision, an acceptance criterion, the tables and notes of the
    \`### Design\` section, text the block gives the developer to write word for word, a choice that must
    agree across blocks or with the repo and that a developer working one block cannot see (a name, a data
    shape, a file location, which existing pattern to follow), and a tool, dependency, command or API that
    the user chose or that research for the plan chose.
  - METHOD TEXT: every other statement of how the developer builds the block, such as a step order, an
    internal structure, an algorithm or code.
A sentence the REQUIREMENT TEXT list does not plainly name is REQUIREMENT TEXT when, without it, a
developer who reads only this block and the repo would build something the user or another block
rejects, since it then carries a user decision or a choice that developer cannot see. Any other such
sentence is METHOD TEXT.
A block's preamble \`key: value\` lines, such as \`gate\` and \`test_selector\`, are REQUIREMENT TEXT.`;
const LIMITS = `A LIMIT THAT NAMES NO SOURCE. A limit is a number, value or threshold that a requirement, a test or a
criterion fails on. An expected output that follows from its input is no limit. A source is the user's
words, such as a number the plan marks as the user's, a hardware or platform bound, a standard, a value of
the repo that covers this behavior, such as a shared constant the new code reuses, or a measured value
that must not get worse. What a prototype did is no source, and neither is a number that the repo holds
for another thing, such as the time limit of a similar test.
The gap has one correction, in either kind of plan text:
  - A source that is found goes beside the number.
  - With no source, the text states the behavior without the number and keeps the number only as a value
    to report. A value the code needs in order to run stays as a start value that nothing fails on.`;

// =============================================================================
// Role inputs - a role unit reads no name of the entry, so each wrapper builds its role's input record at each call.
// =============================================================================
const criticPrompt = (round) => criticPromptOf({
  ENV, TEXT_KINDS, LIMITS, SEVERITY, VALID_SEVERITY, STATE_DIR, NEEDS_USER, DISMISSED, LAUNCH_N, critiqueFile,
}, round);

const editorPrompt = (round, critiquePath) => editorPromptOf({
  ENV, TEXT_KINDS, LIMITS, MAX_ROUNDS, STATE_DIR, NEEDS_USER, DISMISSED, LAUNCH_N, PLAN_PATH, LIST_CMD,
}, round, critiquePath);

// =============================================================================
// THE LOOP - [critique -> (fold, when there are gaps and no questions)] x maxRounds, numbered from 1 in
// each launch. It STARTS with the critic: the editor only ever folds what a round produced, the last
// round is a confirm round that no editor follows, so a launch that spends its budget ends on a critic, and
// the run only ends clean when a critic that ran found nothing. haltKind is set at EVERY terminal site and
// mapped once below; nothing sniffs prose (tests/CLAUDE.md §3).
// =============================================================================
log(`refine: converging ${PLAN_PATH} against ${REPO} [floor=${SEVERITY}, maxRounds=${MAX_ROUNDS}] → ${LAUNCH_DIR}`);

let round = 0;
let haltKind = 'rounds';        // the default terminal state: the confirm round found gaps
let haltReason = '';            // stays empty on converged and rounds-exhausted, which are not halts
let openGaps = 0;               // the LAST round's at-or-above-floor gap count
let questions = 0;              // the LAST round's question count
let questionsBy = 'critic';     // the role whose questions ended the run needs-answers
let belowFloor = 0;             // the LAST round's FYI count
let dismissedCount = 0;         // gaps this launch's editors declined
let limitsCut = 0;              // limits this launch's editors took out of the plan
let lastCritique = '';          // the last critique file this launch's critic CONFIRMED writing - never one nothing wrote

while (round < MAX_ROUNDS) {
  round++;

  // ---- CRITIQUE (read-only, non-blind) ---------------------------------------
  phase('Critique');
  const crit = await callAgent(criticPrompt(round), roleOpts('critic', {
    schema: CRITIC_SCHEMA, phase: 'Critique', label: `plan-critic r${round}`,
  }));
  // A dead critic must NEVER read as a clean round: zero gaps from an agent that died is byte-identical
  // to convergence, and this loop's ONLY success signal is "a critic looked and found nothing". The throw
  // fires on a NULL return specifically - never on a missing count - because an agent that returns an
  // empty object still ran, and the required-args baseline contract feeds every engine exactly that and
  // expects a return, not a throw (decide-cycle's guard is the pattern).
  if (!crit) throw new Error(`Plan critic returned nothing in round ${round} (agent skipped or died) - that is NOT a clean plan. Replay with the same args and runId, launchDir ${LAUNCH_DIR} included, plus the Workflow tool's resumeFromRunId, so the cached agents return and the critic of round ${round} runs again. To replay, ${REPLAY}.`);
  // A run launched inside a user turn relays that message to every agent, so the critic stops it before any editor.
  if (crit.relayed_request === true) {
    haltKind = 'relayed-request';
    haltReason = `The critic's context held a user request that the harness relayed ahead of its task in round ${round}. ${RELAY_CAUSE}, so no round of this launch is trustworthy. Relaunch ${NOTIFICATION_TURN_RULE}.`;
    log(`  ✋ r${round}: the critic's context held a relayed user request - the run was launched inside a user turn; halting before any editor`);
    break;
  }
  openGaps  = Math.max(0, Number(crit.gap_count) || 0);
  questions = Math.max(0, Number(crit.question_count) || 0);
  belowFloor = Math.max(0, Number(crit.fyi_count) || 0);
  const wroteCritique = isAttested(crit, 'wrote_file');
  if (wroteCritique) lastCritique = critiqueFile(round);

  // The editor's only input is that file, and a clean round's "No gaps." is the record that a critic
  // looked, so a round of any counts with no file confirmed has no record.
  if (!wroteCritique) {
    haltKind = 'critique-unwritten';
    haltReason = `The critic returned ${openGaps} gap(s) + ${questions} question(s) + ${belowFloor} FYI item(s) in round ${round} but did not confirm writing ${critiqueFile(round)}, which every round writes, so the round has no record.`;
    log(`  ✋ r${round}: critic returned ${openGaps} gap(s) + ${questions} question(s) + ${belowFloor} FYI item(s) but did NOT confirm writing ${critiqueFile(round)} - the round has no record; halting`);
    break;
  }
  log(`  r${round}: ${openGaps} gap(s) at or above ${SEVERITY}, ${belowFloor} FYI item(s), ${questions} question(s)`);

  // Questions END the run, since none is the minimal-fold editor's to fold: an ordering error changes the
  // block STRUCTURE and the operator's derived plans array, a gap in a closed block or a defect in a file
  // key lies outside every todo block, and a requirement gap whose corrections differ for the user is the
  // user's choice.
  if (questions > 0) {
    haltKind = 'needs-answers';
    haltReason = `The critic raised ${questions} question(s) for the operator in round ${round} (see ${critiqueFile(round)} and ${NEEDS_USER}), and none of these is the editor's to fold.`;
    log(`  ✋ r${round}: ${questions} question(s) for the operator (see ${NEEDS_USER}) - none is the editor's to fold; halting`);
    break;
  }
  // ONE CLEAN ROUND and done. A critic that ran, read the ledger, and found nothing at or above the floor
  // is the whole convergence condition.
  if (openGaps === 0) {
    haltKind = 'converged';
    log(`  ✓ r${round}: no gaps at or above ${SEVERITY} and no questions - the plan has converged`);
    break;
  }
  // The confirm round's gaps stay open in the plan for the user to rule on, since a fold after it would
  // end the launch on text no critic read.
  if (round >= MAX_ROUNDS) {
    log(`  ⚠ r${round}: the confirm round found ${openGaps} gap(s), left open in ${PLAN_PATH} (see ${lastCritique})`);
    break;                       // haltKind stays 'rounds'
  }

  // ---- FOLD (minimal edit, gaps only) ----------------------------------------
  phase('Fold');
  const fold = await callAgent(editorPrompt(round, critiqueFile(round)), roleOpts('editor', {
    schema: EDITOR_SCHEMA, phase: 'Fold', label: `plan-editor r${round}`,
  }));
  // A dead EDITOR halts rather than throws: the critique file is on disk, so a resumeFromRunId relaunch
  // replays the cached critic and redoes only the fold. (A dead CRITIC throws - nothing survives it.)
  if (!fold) {
    haltKind = 'agent-dead';
    haltReason = `The plan editor returned nothing in round ${round} (skipped or died), so it may have partly edited ${PLAN_PATH}, and ${critiqueFile(round)} holds the gaps it was folding.`;
    log(`  ✋ r${round}: plan editor returned nothing (skipped or died) - it may have partly edited ${PLAN_PATH}; halting`);
    break;
  }
  const folded   = Math.max(0, Number(fold.folded) || 0);
  const declined = Math.max(0, Number(fold.declined) || 0);
  const cut      = Math.max(0, Number(fold.limits_cut) || 0);
  questions = Math.max(0, Number(fold.questions) || 0);
  dismissedCount += declined;
  limitsCut += cut;
  log(`  r${round}: folded ${folded}, declined ${declined}, took out ${cut} limit(s) (ledger: ${DISMISSED})`);

  // Folded gaps with no write attestation means the plan file is UNCHANGED while the engine believes the
  // round made progress - the next critic would re-find the same gaps and the loop would burn its budget
  // reporting folds that never happened.
  if (folded > 0 && !isAttested(fold, 'wrote_file')) {
    haltKind = 'fold-unattested';
    haltReason = `The editor reported ${folded} folded gap(s) in round ${round} but did not confirm writing ${PLAN_PATH}, so the fold exists nowhere.`;
    log(`  ✋ r${round}: editor reported ${folded} folded gap(s) but did NOT confirm writing ${PLAN_PATH} - the fold exists nowhere; halting`);
    break;
  }
  // The plan-bus grammar is strict and every later consumer reads this file - develop-cycle's agents get
  // their block from it. A broken parse is not recoverable by another round; it is repaired by hand.
  if (fold.plan_parses !== true) {
    haltKind = 'plan-broken';
    haltReason = `The editor did not confirm ${PLAN_PATH} still parses after the round ${round} fold.`;
    log(`  ✋ r${round}: editor did not confirm ${PLAN_PATH} still parses (${LIST_CMD} must exit 0) - halting before another agent builds from it`);
    break;
  }
  // A contested dismissal the editor escalated is a user-only call. Another round would find the original
  // DISMISSED line, skip it, and could report converged with the question still unanswered. Its ruling is
  // recorded where the next critic reads it, so a relaunch does not contest it again.
  if (fold.needs_user === true) {
    haltKind = 'dismissal-contested';
    haltReason = `The editor escalated a contested dismissal to the operator in round ${round} (see ${NEEDS_USER}).`;
    log(`  ✋ r${round}: editor escalated a contested dismissal to the operator (see ${NEEDS_USER}); halting`);
    break;
  }
  // The editor's questions end the run as the critic's do, since a later round could fold or skip the gap.
  if (questions > 0) {
    questionsBy = 'editor';
    haltKind = 'needs-answers';
    haltReason = `The editor left ${questions} requirement gap(s) to the user in round ${round} (see ${NEEDS_USER}), since their corrections differ in user-visible behavior, stored data or a public contract.`;
    log(`  ✋ r${round}: editor left ${questions} requirement gap(s) to the user (see ${NEEDS_USER}); halting`);
    break;
  }
  log(`  ↻ r${round}: fold complete → next critic re-reads ${PLAN_PATH} and ${DISMISSED}`);
}

// Each terminal state gets its OWN string. "The plan converged", "the user must answer questions" and
// "the confirm round found gaps still open" are three different facts, and folding any pair of them
// together is how an unconverged plan gets handed to a build engine as a finished one.
const HALT_STATUS = {
  'converged':          'converged (one clean round: no gaps at or above the floor, no questions)',
  'needs-answers':      'needs-answers (the critic or the editor raised questions only the operator can settle)',
  'dismissal-contested': 'dismissal-contested (the editor escalated a contested dismissal to NEEDS-USER.md)',
  'rounds':             'rounds-exhausted (the confirm round at the round budget found gaps, left open in the plan - the plan is NOT converged)',
  'agent-dead':         'BLOCKED (the plan editor returned nothing - it was skipped or died and may have partly edited the plan file)',
  'critique-unwritten': 'BLOCKED (the critic did not confirm writing its critique file, which every round writes - the round has no record)',
  'fold-unattested':    'BLOCKED (the editor reported folded gaps but did not confirm writing the plan file - the fold exists nowhere)',
  'plan-broken':        'BLOCKED (the folded plan file no longer parses - every later consumer reads it)',
  'relayed-request':    'BLOCKED (the run was launched inside a user turn, so the harness relayed that message to every agent)',
};
// No silent fallback string: an unmapped haltKind is an engine bug, and reporting it as a plausible
// terminal state is precisely the collapse this table exists to prevent.
const status = HALT_STATUS[haltKind] || `halted (unmapped terminal state "${haltKind}" - engine bug)`;
const halted = haltKind !== 'converged' && haltKind !== 'rounds';
log(`refine: ${status} after ${round} round(s) in ${LAUNCH_DIR} - ${openGaps} open gap(s), ${questions} question(s), ${dismissedCount} declined`);

// Every terminal but agent-dead relaunches, since a replay would return the same cached agents and halt the
// same way. agent-dead replays because its editor never returned, so only the fold runs again.
// A relaunch writes in a new launch folder, since this launch's critic may have written a file unconfirmed.
const relaunch = `A relaunch takes the same args and runId with a newly reserved launchDir in place of ${LAUNCH_DIR}, and no resumeFromRunId, which keeps the stateDir and its ledger ${DISMISSED}. To relaunch, ${LAUNCH}.`;
// A launch with maxRounds 1 runs only its confirm round, so the same args would never reach an editor.
const foldingRelaunch = MAX_ROUNDS > 1 ? 'a relaunch folds it' : 'a relaunch with maxRounds 2 or more in place of 1 folds it';
// An editor runs only after a critic with no questions, so its questions live only in NEEDS-USER.md.
const critiqueQuestions = questionsBy === 'critic' ? `the QUESTIONS section of ${lastCritique} and ` : '';
const NEXT_STEP = {
  'converged': `Audit ${DISMISSED} before trusting the converge, since each declined gap and each part of a folded gap the editor left out is a judgment call.`
    + ` Show the user each LIMIT-CUT line of that file with the plan, since it names a limit an editor took out because no source was found. This launch's editors counted ${limitsCut}, and each of their lines ends with "LIMIT-CUT: launch ${LAUNCH_N} r<round>", so tell the user when fewer are there. The file also keeps the lines of earlier launches. The user can put a limit back, marked as the user's.`
    + (belowFloor > 0 ? ` Show the user the FYI section of ${lastCritique} with the plan, since no editor folded its ${belowFloor} item(s). The user can add an item to a block before approving.` : '')
    + ` Then build the plan through the develop guide's §0, which takes the user's approval of ${PLAN_PATH} at its step 12, once its steps 10 and 11 give the approval summary's values: continue at develop §0 step 9 when develop §0 step 8 started this refine run, or else work develop §0 from its step 1.`,
  'rounds': `The confirm round's critic found ${openGaps} gap(s), and no editor folded them, so they are open in ${PLAN_PATH}. Show the user ${lastCritique} and relaunch only on the user's ruling. The user rules each gap one of three ways: ${foldingRelaunch}, a "<block id> - <gap gist> - USER-RULED: <reason>" line appended to ${DISMISSED} declines it, or the user edits the plan. ${relaunch}`,
  'needs-answers': `Read ${critiqueQuestions}the new entries headed "## launch ${LAUNCH_N} r${round} ${questionsBy}" at the end of ${NEEDS_USER}, settle the questions with the user and restructure or correct ${PLAN_PATH} by the answers, where new blocks take fresh kebab ids. Record an answer that keeps the plan text by appending "<block id> - <gap gist> - USER-RULED: <reason>" to ${DISMISSED}. Then relaunch. ${relaunch} A replay returns the cached agents and halts the same way.`,
  'dismissal-contested': `Read the new entries headed "## launch ${LAUNCH_N} r${round} editor" at the end of ${NEEDS_USER} and record the user's ruling, by folding the gap into ${PLAN_PATH} or by appending "<block id> - <gap gist> - USER-RULED: <reason>" to ${DISMISSED}. Then relaunch. ${relaunch}`,
  'agent-dead': `Run ${LIST_CMD} first, since the editor may have partly edited the plan. Then replay with the same args and runId, launchDir ${LAUNCH_DIR} included, plus the Workflow tool's resumeFromRunId, so the cached critic returns and only the fold of ${critiqueFile(round)} runs again. To replay, ${REPLAY}. A relaunch without resumeFromRunId takes a newly reserved launchDir instead and runs a critic before any fold.`,
  'critique-unwritten': `Relaunch to redo the round. ${relaunch}`,
  'fold-unattested': `Inspect ${PLAN_PATH}, then relaunch. ${relaunch}`,
  'relayed-request': relaunch,
  'plan-broken': `Repair ${PLAN_PATH} by hand until ${LIST_CMD} exits 0, then relaunch. ${relaunch}`,
};
const nextStep = (halted ? `Run halted - ${haltReason} ` : '')
  + (NEXT_STEP[haltKind] ?? `No next step is mapped for terminal state "${haltKind}" - engine bug.`);

return {
  status,
  halted,
  haltReason: halted ? haltReason : '',
  runId: RUN_ID,
  rounds: round,
  // The LAST round's counts. On rounds-exhausted these are the confirm round's gaps, which no editor folded.
  openGaps,
  questions,
  belowFloor,
  dismissedCount,
  limitsCut,
  // Set only on a write this launch's critic confirmed, since a critique-unwritten round leaves the previous
  // round's file as the last one written.
  lastCritique,
  planPath: PLAN_PATH,
  stateDir: STATE_DIR,
  // Both roles are solo: a dead critic throws and a dead editor halts agent-dead, so nothing auxiliary fails.
  failed: [],
  nextStep,
};
