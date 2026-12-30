export const meta = {
  name: 'brainstorm-cycle',
  description: 'Divergent creative generation, lean/file-bus design: fan out ONE generator per lens, each producing a COMPLETE, fully-committed variation (design or idea) written to its own folder — NO AI review, the USER judges. Each launch writes every lens folder in its own launch folder, the required launchDir arg that tools/launch.mjs reserves in the stateDir, so no launch replaces a file an earlier launch wrote. The harness only routes paths; agents never see each other. Use it to explore a wide solution space (web/slideshow designs, product ideas, business-plan angles) so the user can pick one or cherry-pick elements across variations.',
  whenToUse: 'Generate several DISTINCT, fully-realized variations of one creative thing so a human can compare and combine them. The main agent settles the brief + the LENSES with the user beforehand (each lens = one variation axis, e.g. "minimalist", "bold/editorial", "efficiency-first", "robustness-first"), optionally authors a shared brief/requirements file in PLAN MODE for a complex problem, then runs this engine. This is intentionally LOOSE: no scoring, no review, no convergence — divergence only. To converge ON a conclusion from options, use decide-cycle; to build a chosen variation, author it as a plan file, refine it with refine-cycle, then build it with develop-cycle.',
  phases: [
    { title: 'Generate', detail: 'One generator per lens (CONCURRENT). Each reads the shared brief (verbatim) + its lens, produces a complete variation fully committed to that lens, and writes it into <launchDir>/variations/<lens>/. Returns only the entry path, a one-line differentiator and whether its context holds a relayed user request. No review, no staging.' },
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
const TEXT_LIST = { says: 'an array of strings, each with text', test: (v) => Array.isArray(v) && v.every(TEXT.test) };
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









;







;
return { __proto__: null, ABSOLUTE_PATH, FOCUS_ENTRY, RECORD, STRING, TEXT, TEXT_LIST, checkArg, checkTarget, focusEntryOf, parseArgs, requireArg, requireRoot }; })(), Symbol.toStringTag, { value: 'Module' }));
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
;
const formatNewLaunchDir = (launchDir) => `a newly reserved launchDir in place of ${launchDir}`;
const RELAY_CAUSE = 'The Workflow runtime does this when the run is launched inside a user turn, and it relays the message to every agent';
const NOTIFICATION_TURN_RULE = 'from a notification turn, as the root CLAUDE.md rule "Launch from a notification turn" says';
// Static lead clause: gen-flows labels the throw node from it, and every caller in an engine shares that one node.
const refuseRelayedRequest = (who, relaunch) => {
  throw new Error(`A user request was relayed into the context of the ${who} ahead of its task. ${RELAY_CAUSE}. ${relaunch}`);
};
return { __proto__: null, LAUNCH_STEP, NOTIFICATION_TURN_RULE, RELAY_CAUSE, formatNewLaunchDir, formatReserveStep, refuseRelayedRequest }; })(), Symbol.toStringTag, { value: 'Module' }));
// ../../shared/bus/file-transport.mjs
const __dwfb_shared_bus_file_transport_mjs_e1d916a9 = Object.freeze(Object.defineProperty((() => {
// The hand-off unit of the file bus: where a message sits, and the sentences that tell an agent how to write one.
// Each wording is its own export, since dwfb keeps every key of an object literal an engine imports.
// A function is named `format` plus the noun of the text it gives, and `WithFolder` marks the step that also names the folder to create.
const formatAddress = (base, name) => `${base}/${name}`;



;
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
;
return { __proto__: null, FILE_WRITE_NOTE, REPLACE_NOTE_REPLAY, WROTE_NOTE, formatAddress }; })(), Symbol.toStringTag, { value: 'Module' }));
// ../../shared/slug.mjs
const __dwfb_shared_slug_mjs_5d72b87c = Object.freeze(Object.defineProperty((() => {

;
const slugBase = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');





;
// A cut slug keeps the folder and file names of saved runs, and leaves the caller to report two ids that share
// the first `max` characters.
const cutSlug = (s, max) => slugBase(s).slice(0, max);
return { __proto__: null, cutSlug }; })(), Symbol.toStringTag, { value: 'Module' }));
// ../../shared/relay-field.mjs
const __dwfb_shared_relay_field_mjs_c4915ae9 = Object.freeze(Object.defineProperty((() => {
// Every engine asks its first agent this question, and relay-guard.test.mjs pins each built script's line to this one.
const RELAYED_REQUEST = { type: 'boolean', description: 'true when your context holds a user request that the Workflow harness relayed ahead of this task, apart from the task text itself. false when it holds only this task. TRUE HALTS the run before any later agent.' };
return { __proto__: null, RELAYED_REQUEST }; })(), Symbol.toStringTag, { value: 'Module' }));
// roles/generator.mjs
const __dwfb_roles_generator_mjs_65b8ce73 = Object.freeze(Object.defineProperty((() => { const { RELAYED_REQUEST } = __dwfb_shared_relay_field_mjs_c4915ae9; const { REPLACE_NOTE_REPLAY, WROTE_NOTE, FILE_WRITE_NOTE } = __dwfb_shared_bus_file_transport_mjs_e1d916a9;
;
;

// The generator role: its return schema and its prompt builder, which reads only its input record, its lens and the hand-off unit's exports.
// The entry path, the one-line summary and the relay answer. The variation itself lives in the file.
const GENERATE_SCHEMA = {
  type: 'object',
  required: ['entry', 'summary', 'relayed_request'],
  properties: {
    entry:   { type: 'string', description: 'path to the MAIN artifact you wrote (the file to open first)' },
    summary: { type: 'string', description: 'ONE line: what makes THIS variation distinct (for the user\'s comparison index, NOT the content)' },
    relayed_request: RELAYED_REQUEST,
  },
};

// Divergent and fully committed: one generator writes one folder and reviews nothing.
const generatePrompt = ({ KIND, BRIEF_REF, REFERENCES, REPO, TARGET, CONSTRAINTS, FORMAT, lensDir }, lens) => `
You are a CREATIVE GENERATOR producing ONE complete ${KIND} through a SINGLE lens. This is DIVERGENT
ideation: commit FULLY to your lens. Do NOT hedge, compare to other approaches, or water it down toward a
safe compromise. Other generators take other lenses in parallel and the user will compare and combine,
so push your lens as far as it sensibly goes. A bold, coherent take is the goal.

YOUR LENS: ${lens.focus}
THE BRIEF: read ${BRIEF_REF}.
${REFERENCES.length ? `REFERENCE MATERIAL (read for grounding, use what is relevant):\n${REFERENCES.map((r) => `  - ${r}`).join('\n')}\n` : ''}${REPO ? `EXISTING CODEBASE (read-only context, e.g. to match an existing style): ${REPO}  (lang=${TARGET.lang ?? '?'}, framework=${TARGET.framework ?? '?'})\n` : ''}${CONSTRAINTS ? `CONSTRAINTS (every variation must respect these): ${CONSTRAINTS}\n` : ''}OUTPUT FORMAT: ${FORMAT}.

PROCEDURE:
1. Produce the COMPLETE ${KIND}, fully realized, not an outline (unless the format IS an outline). Make
   the lens's influence obvious and concrete.
2. WRITE it into ${lensDir(lens.id)}/ (create it): the main artifact at
   ${lensDir(lens.id)}/index.<ext> (the extension the format implies, e.g. .md/.html), any supporting
   files alongside it. For each file: ${REPLACE_NOTE_REPLAY} ${WROTE_NOTE} ${FILE_WRITE_NOTE}
3. LIST every file in ${lensDir(lens.id)}/ in a final "Files in this folder" section of your entry file,
   in that file's own format: one line per file with its path relative to the folder. An interrupted
   attempt of this launch, which a replay meets, may have left files there, so mark each file you did not
   write in this attempt "(interrupted attempt, not part of this variation)". This section is the engine's,
   so no size or line limit of the brief or of the CONSTRAINTS counts it.
4. Do NOT review or critique your work, modify the target repo, stage, or commit. The file(s) in your
   folder are your ONLY output.
Return the entry path + a ONE-LINE differentiator via the schema.`;
return { __proto__: null, GENERATE_SCHEMA, generatePrompt }; })(), Symbol.toStringTag, { value: 'Module' }));
const { parseArgs, requireRoot, checkArg, checkTarget, focusEntryOf, STRING, TEXT, TEXT_LIST } = __dwfb_shared_args_mjs_1a74f874; const { roleSettingsOf, formatRoles } = __dwfb_shared_role_maps_mjs_7699d660; const { norm, absUnder } = __dwfb_shared_paths_mjs_7178bf99; const { notesArg, makeCallAgent } = __dwfb_shared_exit_survey_mjs_e5242336; const { launchDirOf } = __dwfb_shared_launch_dir_mjs_87bf9240; const { shq } = __dwfb_shared_tool_form_mjs_9a44726a; const { formatReserveStep, formatNewLaunchDir, NOTIFICATION_TURN_RULE, refuseRelayedRequest } = __dwfb_shared_launch_text_mjs_08ab0760; const { formatAddress } = __dwfb_shared_bus_file_transport_mjs_e1d916a9; const { cutSlug } = __dwfb_shared_slug_mjs_5d72b87c; const { GENERATE_SCHEMA, generatePrompt: generatePromptOf } = __dwfb_roles_generator_mjs_65b8ce73;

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
// Config — everything problem-specific arrives via args so the engine stays general.
// Brainstorm is DIVERGENT and read-only w.r.t. any target repo: it writes ONLY into its launch folder
// (variations/<lens>/), never the repo, and never stages or commits. There is NO review stage —
// the user is the judge. The main agent picks the lenses + (optional) brief with the user BEFOREHAND —
// the engine spawns no setup/loader/scribe agent.
// =============================================================================
// args arrives from the Workflow tool VERBATIM and unvalidated, so each guard names the payload and the fix.
const A = parseArgs(args);
if (!A || !A.runId) {
  throw new Error('args must include at least { runId, root, launchDir, lenses, brief|planPath }; got typeof=' + (typeof args));
}
requireRoot(A, '');
checkTarget(A.target);

const RUN_ID      = A.runId;
const TARGET      = A.target ?? {};                         // { repo, lang, framework } — OPTIONAL (brainstorm often needs no repo)
const CONSTRAINTS = checkArg('constraints', A.constraints, STRING) ?? '';                   // shared constraints every lens must respect
const FORMAT      = checkArg('outputFormat', A.outputFormat, STRING) ?? 'a single self-contained Markdown document';   // what each variation IS
const KIND        = checkArg('kind', A.kind, STRING) ?? 'variation';                 // noun for the thing being produced (e.g. "web design", "product idea")

// Per-role model tier + OPTIONAL custom subagent type. Default: no agentType (standard subagent).
const ROLE_KEYS = ['generate'];
const { M, EF, roleOpts } = roleSettingsOf(A, ROLE_KEYS, { generate: 'opus' });
log(`brainstorm: roles ${formatRoles(ROLE_KEYS, M, EF)}`);

const ROOT        = norm(A.root);
const abs         = (p) => absUnder(ROOT, p);
const NOTES = notesArg(A.notes);
// Every agent call goes through callAgent, so a notes run reaches each prompt and a run without notes changes none.
const callAgent = makeCallAgent(NOTES);
const slug        = (s) => cutSlug(s, 50);

const REPO        = TARGET.repo ? abs(TARGET.repo) : '';
const STATE_DIR   = abs(A.stateDir ?? `runs/${RUN_ID}`);
// A launch carries no state, so every lens folder it writes lies here, a re-run of failed lenses included.
const LAUNCH_DIR  = launchDirOf(A.launchDir, STATE_DIR);
const VAR_DIR     = formatAddress(LAUNCH_DIR, 'variations');
const lensDir     = (id) => formatAddress(VAR_DIR, id);

// Shared brief: a single source of truth, read VERBATIM by every generator. Either a file
// (richer requirements for a complex problem, authored in plan mode) or a short inline string.
// An empty text reads as not given, so a payload that fills one key and leaves the other empty runs.
if (A.planPath !== '') checkArg('planPath', A.planPath, TEXT);
if (A.brief !== '') checkArg('brief', A.brief, TEXT);
const PLAN_PATH   = A.planPath ? abs(A.planPath) : '';
const BRIEF       = (!PLAN_PATH && A.brief) ? A.brief : '';
if (!PLAN_PATH && !BRIEF) {
  throw new Error('Provide the problem framing: either planPath (a brief/requirements file each generator reads verbatim) or brief (a short inline string).');
}
const BRIEF_REF   = PLAN_PATH ? `the shared brief at ${PLAN_PATH} verbatim (the single source of truth)` : `the brief below:\n-----\n${BRIEF}\n-----`;

// Optional reference docs each generator may draw on (the "brainstorm-refs" mode). Handed as paths
// the agent reads (link, don't paste). Each is genuinely distinct, so multiple links are fine.
const REFERENCES  = (checkArg('references', A.references, TEXT_LIST) ?? []).map(abs);

// Lenses — the variation axes. Each becomes ONE generator → ONE folder. Accept strings or {id, focus}.
const LENSES = (Array.isArray(A.lenses) ? A.lenses : []).map((l, i) => {
  const { id, focus } = focusEntryOf(`lenses[${i}]`, l, ['id', 'focus']);
  return { id: slug(id) || `lens-${i + 1}`, focus };
});
if (!LENSES.length) {
  throw new Error('args.lenses is required: a non-empty array of variation axes (strings, or { id, focus }). The main agent proposes these with the user beforehand.');
}
const dupes = [...new Set(LENSES.map((l) => l.id).filter((id, i, a) => a.indexOf(id) !== i))];
if (dupes.length) {
  throw new Error(`lens ids collide after slugging (${dupes.join(', ')}): two generators would write into the same variation folder — give each lens a distinct id.`);
}

// A launch inside a user turn relays that turn's message to every agent (root CLAUDE.md, "Launch from a notification turn").
// Every relaunch reserves a new launch folder.
const LAUNCH = formatReserveStep(`node <launch.mjs> reserve ${shq(STATE_DIR)}`);
const NEW_LAUNCH_DIR = formatNewLaunchDir(LAUNCH_DIR);

// =============================================================================
// Role input - a role unit reads no name of the entry, so the wrapper builds the generator's input record at each call.
// =============================================================================
const generatePrompt = (lens) => generatePromptOf({
  KIND, BRIEF_REF, REFERENCES, REPO, TARGET, CONSTRAINTS, FORMAT,
  lensDir,
}, lens);

// =============================================================================
// Generate — fan out one generator per lens, concurrently. No review, no staging, no convergence.
// =============================================================================
phase('Generate');
log(`brainstorm: ${LENSES.length} lens(es) → ${VAR_DIR}${REFERENCES.length ? ` [${REFERENCES.length} reference(s)]` : ''}`);

const results = await parallel(LENSES.map((lens) => () =>
  callAgent(generatePrompt(lens), roleOpts('generate', {
    schema: GENERATE_SCHEMA, phase: 'Generate', label: `generate:${lens.id}`,
  })).then((r) => ({ lens: lens.id, focus: lens.focus, dir: lensDir(lens.id), entry: r?.entry || '', summary: r?.summary || '', relayed: r?.relayed_request === true }))
));

// A run launched inside a user turn relays that message to every generator, so no variation is trustworthy.
const relayedLensIds = results.filter((v) => v?.relayed).map((v) => v.lens);
if (relayedLensIds.length) {
  refuseRelayedRequest(`generator for ${relayedLensIds.join(', ')}`, `Relaunch with the same args and runId and ${NEW_LAUNCH_DIR}, ${NOTIFICATION_TURN_RULE}: ${LAUNCH}.`);
}

const variations = results.filter(Boolean).filter((v) => v.entry);
for (const v of variations) log(`  ✓ ${v.lens}: ${v.entry} — ${v.summary}`);
const failedLensIds = LENSES.filter((l) => !variations.some((v) => v.lens === l.id)).map((l) => l.id);
if (failedLensIds.length) log(`  ⚠ no output from: ${failedLensIds.join(', ')}`);

return {
  runId: RUN_ID,
  variationsDir: VAR_DIR,
  count: variations.length,
  variations: variations.map((v) => ({ lens: v.lens, focus: v.focus, entry: v.entry, summary: v.summary })),
  failed: failedLensIds.map((id) => ({ id, stage: 'generate' })),
  nextStep: variations.length
    ? `Present the ${variations.length} of ${LENSES.length} variation(s) that landed under ${VAR_DIR}/: relay each one's entry path with its one-line summary, open the entries as needed, and walk the user through the distinct take of each. This is divergent — there is no winner; the user picks one, asks for a hybrid, or cherry-picks elements. To turn a chosen direction into a built feature, author it as a plan file, refine it with refine-cycle, then build it with develop-cycle; to have the AI conclude among options with a decision matrix, use decide-cycle.${failedLensIds.length ? ` Tell the user these lenses produced NOTHING: ${failedLensIds.join(', ')} — offer to re-run just those with the same runId and ${NEW_LAUNCH_DIR}, so the re-run writes them in its own launch folder while the variations above stay in ${VAR_DIR}/. To relaunch, ${LAUNCH}.` : ''}`
    : `NOTHING was produced: every generator failed or returned no entry (${failedLensIds.join(', ')}). There is nothing to present — do NOT describe variations. Tell the user the batch produced no output, then re-run those lenses with the same runId and ${NEW_LAUNCH_DIR} (check the brief/planPath is readable and each lens focus is sane first). To relaunch, ${LAUNCH}.`,
};
