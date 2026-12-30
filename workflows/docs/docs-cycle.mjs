export const meta = {
  name: 'docs-cycle',
  description: 'Documentation curation, lean/file-bus design: fan out ONE gatherer per source (web / repo / local files) that COPIES the docs the brief needs VERBATIM into a folder — selection and subtraction happen at capture, never paraphrase — a SCRUBBER cleans each WEB source in place (capture junk only: nav fragments, widgets, broken markup; repo and files sources skip it), then a CURATOR reads the whole set, organizes and splits it, deletes what the brief does not need, writes INDEX.md, and checks cross-source consistency + coverage, and finally spot-checks a bounded sample of files against their cited sources; coverage holes and files needing recapture (including a failed spot-check) become id-tagged Coverage-notes entries that drive a bounded gap-fill round, in which ONE gatherer fills every gap and scrubs its own web captures, and each recapture is spot-checked before the file it replaces is deleted. There is NO claim-verifier AGENT: verbatim capture removes the paraphrase gap a verifier would exist to check, and the one sample that tests that promise lives inside the curator. The harness only routes paths + counts; every doc lives in files.',
  whenToUse: 'Provision the local doc set a project needs to build against — an API integration (the official reference), an upgrade (release notes + migration guide + current docs), a complex feature touching several systems. The main agent frames the BRIEF (what the docs are FOR, versions in scope) + the SOURCES with the user, then runs this engine; the deliverable is the folder itself (verbatim docs + INDEX.md) — the ideal input to a plan file that refine-cycle converges and develop-cycle builds. For a synthesized ANSWER to a question use the deep-research skill; to DECIDE among options use decide-cycle.',
  phases: [
    { title: 'Gather', detail: 'Round 1: one gatherer per source (CONCURRENT). Each copies its brief-relevant slice VERBATIM into <outDir>/<source>/ — one file per page/topic, each with a source header (URL or path, version, retrieval date). Subtraction at capture: skip nav, marketing, other versions, features the brief does not touch. Returns thin counts. A gap-fill round: ONE gatherer reads the Coverage-notes entry of every gap in INDEX.md by path, captures each gap into <outDir>/<gap id>/, and scrubs its own web captures under the scrub rules.' },
    { title: 'Scrub', detail: 'Round 1 only: one scrubber per WEB source (pipelined off its gather — no barrier); repo and files sources skip it, their captures usually being markdown already with no HTML chrome. Cleans the source dir IN PLACE: removes capture junk (nav/menu fragments, cookie banners, feedback widgets, broken markup), fixes mangled markdown formatting, changes no words, keeps source headers. Unsure → keep; the curator judges relevance.' },
    { title: 'Curate', detail: 'One curator reads the WHOLE set: organizes + splits at heading boundaries (text moves verbatim), deletes what the brief does not need (outDir is a dedicated, engine-owned folder for THIS doc set — anything it finds there that is neither a source-headed capture for this set (this or an earlier run) nor a curator-written file is left alone and reported), writes INDEX.md (one line per file + Coverage notes holding cross-source inconsistencies and one id-tagged entry per open gap, naming the file, the source and the reason), spot-checks each recapture against its source before deleting the file it replaces, then spot-checks up to fidelitySample files against the source cited in their own header. Gaps it returns as { kind, id } (missing coverage, or a recapture — wrong version, failed spot-check) spawn a bounded gap-fill Gather round (maxRounds).' },
  ],
};
// Built by dynamic-workflow-bundler from src/entry.js. Edit the source, not this file.
// ../../shared/paths.mjs
const __dwfb_shared_paths_mjs_7178bf99 = Object.freeze(Object.defineProperty((() => {
const norm = (p) => String(p).replace(/\\/g, '/').replace(/\/+$/, '');
// The caller normalizes backslashes first.
const isAbsolutePath = (p) => /^([a-zA-Z]:)?\//.test(p);
const absUnder = (root, p) => { const n = norm(p); return (root && !isAbsolutePath(n)) ? `${root}/${n}` : n; };











;





;
return { __proto__: null, absUnder, isAbsolutePath, norm }; })(), Symbol.toStringTag, { value: 'Module' }));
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
// ../../shared/launch-text.mjs
const __dwfb_shared_launch_text_mjs_08ab0760 = Object.freeze(Object.defineProperty((() => {
// A run launched inside a user turn relays that turn's message to every agent (root CLAUDE.md, "Launch from a
// notification turn"), so every engine takes one text of the launch step and of the relay cause.
const LAUNCH_STEP = 'start the pre-launch command with run_in_background, end the turn, and call the Workflow tool in the turn its notification starts';
;
;
;
const RELAY_CAUSE = 'The Workflow runtime does this when the run is launched inside a user turn, and it relays the message to every agent';
const NOTIFICATION_TURN_RULE = 'from a notification turn, as the root CLAUDE.md rule "Launch from a notification turn" says';
// Static lead clause: gen-flows labels the throw node from it, and every caller in an engine shares that one node.
const refuseRelayedRequest = (who, relaunch) => {
  throw new Error(`A user request was relayed into the context of the ${who} ahead of its task. ${RELAY_CAUSE}. ${relaunch}`);
};
return { __proto__: null, LAUNCH_STEP, NOTIFICATION_TURN_RULE, RELAY_CAUSE, refuseRelayedRequest }; })(), Symbol.toStringTag, { value: 'Module' }));
// ../../shared/bus/file-transport.mjs
const __dwfb_shared_bus_file_transport_mjs_e1d916a9 = Object.freeze(Object.defineProperty((() => {
// The hand-off unit of the file bus: where a message sits, and the sentences that tell an agent how to write one.
// Each wording is its own export, since dwfb keeps every key of an object literal an engine imports.
// A function is named `format` plus the noun of the text it gives, and `WithFolder` marks the step that also names the folder to create.
const formatAddress = (base, name) => `${base}/${name}`;



;
;


;
// A launch that writes where an earlier launch wrote meets that launch's files, which the Write tool refuses the same way as the replay's.
const REPLACE_NOTE_RELAUNCH = "The file may hold an earlier launch's text, so Read it first, if it exists, and then replace its entire content.";

;

;
const WROTE_NOTE = 'A write the tool rejected has not written the file, so report a file as written (a wrote flag true, a count of files written, or the path or id of a file returned) only after the tool reported success.';
// Agents that edited files through a Bash command or a script it carried lost backslashes, in single quotes too.
const FILE_WRITE_NOTE = 'Write file content, and any script that edits a file, with the Write or Edit tool, since text sent through a Bash command can lose backslashes and alter backticks.';
const READ_FIRST_NOTE = 'Read a file with the Read tool before your first Edit of it, since the Edit tool refuses a file its agent has not read.';
return { __proto__: null, FILE_WRITE_NOTE, READ_FIRST_NOTE, REPLACE_NOTE_RELAUNCH, WROTE_NOTE, formatAddress }; })(), Symbol.toStringTag, { value: 'Module' }));
// ../../shared/bus/attest.mjs
const __dwfb_shared_bus_attest_mjs_076f365c = Object.freeze(Object.defineProperty((() => {
// A write counts only when the agent's return attests it with the literal true, never a truthy value such as 'true' or 1.
const isAttested = (ret, field) => ret?.[field] === true;

// Each rule is { says, holds }: `holds(ret)` is true when two fields of the return cannot both be true, and `says` names them.
// It only detects, since the reaction differs by role: the caller logs `returned <says>, which contradicts itself` and takes its own failure path.
const contradictionIn = (ret, rules) => rules.find((rule) => rule.holds(ret))?.says ?? '';
return { __proto__: null, contradictionIn, isAttested }; })(), Symbol.toStringTag, { value: 'Module' }));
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
// roles/gatherer.mjs
const __dwfb_roles_gatherer_mjs_cf27b39b = Object.freeze(Object.defineProperty((() => { const { RELAYED_REQUEST } = __dwfb_shared_relay_field_mjs_c4915ae9; const { REPLACE_NOTE_RELAUNCH, WROTE_NOTE, FILE_WRITE_NOTE, READ_FIRST_NOTE } = __dwfb_shared_bus_file_transport_mjs_e1d916a9;
;
;

// The gatherer role: its return schema and its two prompt builders, the round-1 form per source and the gap-fill form, each of which reads only its input record, its call value and the hand-off unit's exports.
// The relay answer, the count of files written, the optional count of skipped pages and the optional gap ids with no entry. The docs themselves are the files.
const GATHER_SCHEMA = {
  type: 'object',
  required: ['files_written', 'relayed_request'],
  properties: {
    relayed_request: RELAYED_REQUEST,
    files_written: { type: 'integer', description: 'doc files you created under the directories you were given' },
    skipped:       { type: 'integer', description: 'pages/sections skipped as irrelevant to the brief (0 if none)' },
    missing_entries: { type: 'array', items: { type: 'string' }, description: 'gap-fill only: the gap ids with no Coverage-notes entry, which you skipped ([] if none)' },
  },
};

const gatherPrompt = ({ ENV, TESTBED_ENV, KIND_GUIDE, OUT_DIR }, src) => `
You are a DOC GATHERER building a local documentation set for a coding LLM. Cover YOUR source
thoroughly; other gatherers cover the others.
${ENV}${TESTBED_ENV}
YOUR SOURCE: ${src.focus}
KIND: ${src.kind} — ${KIND_GUIDE[src.kind] || KIND_GUIDE.web}

PROCEDURE:
1. Find everything in your source the brief needs. Skip at capture: navigation, marketing, other
   versions, features the brief does not touch.
2. Copy what you keep VERBATIM into ${OUT_DIR}/${src.id}/ (create it): one kebab-case .md file per
   page/topic, each with its source header. ${REPLACE_NOTE_RELAUNCH} Replace it only when it
   starts with a source header. Otherwise leave it and write under another name.
   ${WROTE_NOTE} ${FILE_WRITE_NOTE} ${READ_FIRST_NOTE}
Return files_written + skipped via the schema.`;

// One agent fills every gap of a round. Each gap's directive lives in its Coverage-notes entry, read by path.
const gapGatherPrompt = ({ ENV, TESTBED_ENV, KIND_GUIDE, OUT_DIR, INDEX_FILE, SCRUB_RULES }, gaps) => `
You are the GAP-FILL DOC GATHERER for a documentation set built for a coding LLM. The curator found the
gaps below. Fill every one of them.
${ENV}${TESTBED_ENV}
YOUR GAPS: each one is an entry under its id in the Coverage notes of ${INDEX_FILE}. Read each entry
first: it names the file to recapture (or none), the source to capture from and the reason. A gap
whose id has no entry gets no capture: never guess its source, and list its id in missing_entries.
${gaps.map((g) => `  - ${g.gapId} (${g.kind}): write its captures into ${OUT_DIR}/${g.id}/`).join('\n')}
HOW TO CAPTURE, BY KIND:
${[...new Set(gaps.map((g) => g.kind))].map((k) => `  - ${k}: ${KIND_GUIDE[k]}`).join('\n')}

PROCEDURE, for each gap:
1. Capture from the source its entry names what its reason says is missing or wrong. When that source does
   not hold it, capture it from a page of the same doc set that the source links to, and name that page as
   the source in the file's source header. Skip at capture: navigation, marketing, other versions, features
   the brief does not touch.
2. Copy what you keep VERBATIM into that gap's directory (create it): one kebab-case .md file per
   page/topic, each with its source header. ${REPLACE_NOTE_RELAUNCH} Replace it only when it
   starts with a source header. Otherwise leave it and write under another name.
3. SCRUB each web capture in place once it is written, under these rules:
${SCRUB_RULES}
${WROTE_NOTE} ${FILE_WRITE_NOTE} ${READ_FIRST_NOTE}
Return files_written + skipped via the schema, summed over every gap, and missing_entries.`;
return { __proto__: null, GATHER_SCHEMA, gapGatherPrompt, gatherPrompt }; })(), Symbol.toStringTag, { value: 'Module' }));
// roles/scrubber.mjs
const __dwfb_roles_scrubber_mjs_82e0ef4a = Object.freeze(Object.defineProperty((() => { const { FILE_WRITE_NOTE, READ_FIRST_NOTE } = __dwfb_shared_bus_file_transport_mjs_e1d916a9;
// The scrubber role: its return schema and its prompt builder, which reads only its input record, its source and the hand-off unit's exports.
// The count of files cleaned in place.
;

const SCRUB_SCHEMA = {
  type: 'object',
  required: ['files_cleaned'],
  properties: {
    files_cleaned: { type: 'integer', description: 'files you cleaned in place (0 if the dir was already clean)' },
  },
};

const scrubPrompt = ({ OUT_DIR, VERBATIM_RULE, WRITE_BOUNDARY, SCRUB_RULES }, src) => `
You are a DOC SCRUBBER cleaning freshly captured docs for a coding LLM. Edit every .md file in
${OUT_DIR}/${src.id}/ IN PLACE. ${FILE_WRITE_NOTE} ${READ_FIRST_NOTE}
${VERBATIM_RULE}
${WRITE_BOUNDARY}
${SCRUB_RULES}
Return files_cleaned via the schema.`;
return { __proto__: null, SCRUB_SCHEMA, scrubPrompt }; })(), Symbol.toStringTag, { value: 'Module' }));
// roles/curator.mjs
const __dwfb_roles_curator_mjs_8ab24f47 = Object.freeze(Object.defineProperty((() => { const { REPLACE_NOTE_RELAUNCH, WROTE_NOTE, FILE_WRITE_NOTE, READ_FIRST_NOTE } = __dwfb_shared_bus_file_transport_mjs_e1d916a9;
// The curator role: its return schema and its prompt builder, which reads only its input record, its call values, this module's names and the hand-off unit's exports.
// The index attestation, the counts of files, deletions, inconsistencies, fidelity checks and fidelity failures, the foreign content flag with its paths, and the gaps. A gap is a kind and the id of its Coverage-notes entry, which holds its file, source and reason for the gatherer to read.
;

const MAX_GAPS = 6;

const CURATE_SCHEMA = {
  type: 'object',
  required: ['wrote_index', 'files', 'inconsistencies', 'gaps', 'fidelity_checked', 'foreign_content'],
  properties: {
    wrote_index:     { type: 'boolean' },
    files:           { type: 'integer', description: 'doc files in the final set (excluding INDEX.md)' },
    deleted:         { type: 'integer', description: 'files/sections removed as irrelevant or duplicate (0 if none)' },
    inconsistencies: { type: 'integer', description: 'cross-source conflicts recorded in Coverage notes' },
    fidelity_checked:  { type: 'integer', description: 'files you compared against their cited source (0 is valid)' },
    fidelity_failures: { type: 'integer', description: 'of those, how many were not a verbatim copy (0 if none), each also returned as a recapture gap' },
    foreign_content:   { type: 'boolean', description: 'true ONLY if the out dir holds content that is neither a source-headed capture for this doc set (from this run or an earlier run into this out dir) nor a curator-written file such as INDEX.md. You must NOT delete that content' },
    foreign_paths:     { type: 'array', maxItems: 20, items: { type: 'string' }, description: 'paths of that content ([] when foreign_content is false)' },
    gaps: {
      type: 'array',
      maxItems: MAX_GAPS,
      description: 'holes a NEW gather could fix — missing coverage, or a file needing recapture (paraphrased, wrong version); [] when the set covers the brief; judgment calls belong in Coverage notes, not here',
      items: {
        type: 'object',
        required: ['kind', 'id'],
        properties: {
          kind: { type: 'string', enum: ['web', 'repo', 'files'] },
          id:   { type: 'string', description: 'the id of the gap\'s entry in the Coverage notes of the index, which names the file, the source and the reason' },
        },
      },
    },
  },
};

// The rules contradictionIn reads, one list per pair, since the entry reacts to each pair in its own way. The entry passes only the gaps and foreign paths it can use.
// A curator with more failures than MAX_GAPS must leave some out, so a full gap list contradicts nothing.
const CURATE_CONTRADICTIONS = {
  fidelity: [
    { says: 'fidelity_failures above its number of gaps', holds: (ret) => ret.fidelity_failures > ret.gaps.length && ret.gaps.length < MAX_GAPS },
  ],
  foreign: [
    { says: 'foreign_content false with a foreign path', holds: (ret) => ret.foreign_content === false && ret.foreign_paths.length > 0 },
  ],
};

// The Coverage-notes entry a gap travels as. The gap-fill gatherer reads it, and the next curator keeps it.
const gapEntry = (round) => `### [gap-r${round}-<n>] <short title>
- kind: <web | repo | files>
- file: <the captured file to recapture, or none for missing coverage>
- source: <the URL, repo path or local doc to capture from>
- reason: <what the brief needs that no file covers, or why the file fails: wrong version, failed spot-check>`;

const curatePrompt = ({ ENV, TESTBED_ENV, OUT_DIR, INDEX_FILE, FIDELITY_N }, round, newDirs) => `
You are the CURATOR of the documentation set at ${OUT_DIR}. Read every file, then make the folder the
best working set for a coding LLM on this brief.
${ENV}${TESTBED_ENV}
${round > 1 ? `This is curate round ${round}: the gap-fill gatherer added files to the already curated +
indexed set. Re-read the whole set, integrate the new files, and rewrite the index in full. This round's
gap-fill captures were written under: ${newDirs.join(', ')}\n` : ''}
YOUR FOLDER: ${OUT_DIR} is dedicated to THIS doc set. Everything in it is either a source-headed capture
made for this doc set (by this run's gatherers or by an earlier run into this folder), or a file a
curator wrote (${INDEX_FILE}). Inside it you have FULL delete authority: delete freely to serve the brief.
SAFETY CATCH: if you nonetheless find content under ${OUT_DIR} that is clearly NEITHER (no source header
and unrelated to any source, hand-authored notes, an unrelated project's docs), the folder is not
dedicated to this set. Jobs 3 and 5 say how to treat that content.

JOBS (in order):
1. If ${INDEX_FILE} already exists (an earlier round, or an earlier run into this folder, wrote it),
   READ the previous ${INDEX_FILE} before you rewrite it: its Coverage notes hold one id'd entry per gap,
   and an entry whose file line names a file is a recapture (a failed fidelity check or a wrong version).
   Output: its open gap entries, and which of them are recaptures.
2. (when job 1 found a recapture entry with a newer capture on disk) RECAPTURE CHECK: before you delete a
   file that a newer capture recaptures, open the source cited in the NEW capture's own header and compare
   ONE substantive passage (a code block, or a parameter/field table) word for word, and count the check
   in fidelity_checked. A recapture that matches: DELETE the superseded file and drop it from the index.
   A reworded, condensed or reordered recapture fails: count it in fidelity_failures, delete the failed
   recapture, keep the superseded file, and return its gap again. When the source cannot be reached, keep
   both files, leave the check out of the count, and say so in the gap's entry. Output: each check
   counted, and the superseded file or the failed recapture deleted.
3. ORGANIZE: consistent kebab-case names, grouped by topic. SPLIT any file too big for one focused read
   at heading boundaries, carrying the source header into every part. DELETE files and sections the
   brief does not need, and exact duplicates (keep the more authoritative source). Do NOT delete, move,
   split, or rewrite content the SAFETY CATCH names: leave it exactly as it is.
4. CHECK — as you read, record: (a) INCONSISTENCIES between sources — version mismatches, contradicting
   statements — citing both files; when the fix is recapturing a source (e.g. the wrong version was
   pulled), return it as a gap; (b) GAPS — things the brief needs that no file covers.
5. INDEX — write ${INDEX_FILE}. ${REPLACE_NOTE_RELAUNCH} ${WROTE_NOTE} ${FILE_WRITE_NOTE} ${READ_FIRST_NOTE} It holds one line per file (path — what it covers — when to read it), then a
   "Coverage notes" section holding the inconsistencies (with citations) and one entry per open gap, in
   this format (the gap-fill gatherer reads the entry as its directive, so name the source precisely):
${gapEntry(round)}
   Number this round's new gaps in sequence, the first one past the highest <n> any entry of the
   ${INDEX_FILE} on disk when your turn began uses under gap-r${round}- (from 1 when none does).${FIDELITY_N > 0 ? ` A gap the
   FIDELITY SPOT-CHECK adds continues that sequence.` : ''} Keep the id of a gap carried from an earlier round.
   A gap that no newer capture fills stays open: keep its entry under its id and return it again. A gap
   that a newer capture fills is closed: drop its entry from Coverage notes. A recapture whose source the
   RECAPTURE CHECK could not reach is not yet filled: keep its entry under its id with that note, and do
   not return it, since a new gather cannot settle the check. List each path the SAFETY CATCH names under
   Coverage notes, and return foreign_content=true with foreign_paths.
${FIDELITY_N > 0 ? `6. FIDELITY SPOT-CHECK: LAST, after the index is written. Test on a sample that the files are the
   source's OWN WORDS. ${round > 1 ? `This round,
   pick ONLY from the files this round's gap-fill gatherer captured: the files under the directories named
   above when your turn began, wherever ORGANIZE then moved them, apart from a recapture the RECAPTURE
   CHECK already compared. The order below applies inside that
   pool. If the pool is empty, sample nothing and say why in Coverage notes.
   ` : ''}Pick up to ${FIDELITY_N} captured file(s), preferring first any file that reads as
   paraphrase/summary or lacks a source header, then files captured from a repo/local path (an exact,
   nearly free local read), then the largest and least official web files. For each, open the source
   cited in its OWN header and compare ONE substantive passage (a code block, or a parameter/field
   table) word for word.
   A reworded, condensed, or reordered passage is a FAILURE: rewrite ${INDEX_FILE} with a gap entry for
   it added to Coverage notes, naming the file, the source and the failure, and return it as a
   { kind, id } recapture gap.
   If a source cannot be reached (no web access, path gone), do NOT guess and do NOT fail: skip it, leave
   it out of the count, and say so in Coverage notes. fidelity_checked: 0 is a valid, honest answer.
` : `The sample spot-check is disabled for this run, so fidelity_checked counts only RECAPTURE CHECK comparisons.\n`}Return via the schema: wrote_index, files, deleted, inconsistencies, fidelity_checked,
fidelity_failures, foreign_content (+ foreign_paths), and gaps as { kind, id } (ONLY what a fresh gather
could fix, each with its entry in Coverage notes).`;
return { __proto__: null, CURATE_CONTRADICTIONS, CURATE_SCHEMA, curatePrompt }; })(), Symbol.toStringTag, { value: 'Module' }));
const { parseArgs, requireRoot, numWith, checkArg, checkTarget, focusEntryOf, STRING, TEXT, ABSOLUTE_PATH } = __dwfb_shared_args_mjs_1a74f874; const { roleSettingsOf, formatRoles } = __dwfb_shared_role_maps_mjs_7699d660; const { norm, absUnder } = __dwfb_shared_paths_mjs_7178bf99; const { notesArg, makeCallAgent } = __dwfb_shared_exit_survey_mjs_e5242336; const { LAUNCH_STEP, NOTIFICATION_TURN_RULE, refuseRelayedRequest } = __dwfb_shared_launch_text_mjs_08ab0760; const { formatAddress } = __dwfb_shared_bus_file_transport_mjs_e1d916a9; const { isAttested, contradictionIn } = __dwfb_shared_bus_attest_mjs_076f365c; const { cutSlug } = __dwfb_shared_slug_mjs_5d72b87c; const { GATHER_SCHEMA, gatherPrompt: gatherPromptOf, gapGatherPrompt: gapGatherPromptOf } = __dwfb_roles_gatherer_mjs_cf27b39b; const { SCRUB_SCHEMA, scrubPrompt: scrubPromptOf } = __dwfb_roles_scrubber_mjs_82e0ef4a; const { CURATE_SCHEMA, CURATE_CONTRADICTIONS, curatePrompt: curatePromptOf } = __dwfb_roles_curator_mjs_8ab24f47;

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
// Config — everything project-specific arrives via args so the engine stays general.
// Docs is a PROVISION workflow: the deliverable is the folder itself, so content is copied, split, and
// deleted — never rewritten. That also eliminates the claim-verifier by construction: a
// verifier exists to catch the gap between a gatherer's PARAPHRASE and its source, and verbatim capture
// leaves no such gap. What remains checkable — coverage vs. the brief and CROSS-SOURCE consistency —
// needs the whole set at once, so it lives in the curator (no separate checker re-reading the same
// files). A SCRUB pass per round-1 WEB source between gather and curate strips mechanical capture junk
// (haiku); repo and files sources skip it, a gap-fill gatherer scrubs its own captures, and relevance
// deletion stays with the curator. There is NO review
// loop — a provision workflow is happy-path (the user judges); the bounded gap loop is the only
// feedback.
// The one thing verbatim capture ASSERTS and nothing tested is that the files really are the source's
// own words, so the curator ends its turn (after the index is safely written) by comparing a bounded
// sample — fidelitySample, default 3 — against the sources those files cite; a failure re-enters the
// gap loop as a recapture. Sampled evidence, not a new role, and it degrades to 0 checked when a
// source is unreachable rather than failing the run.
// The engine writes ONLY inside outDir (default: run-state) and never touches, stages, or
// commits any repo. outDir is ENGINE-OWNED and must be the absolute path of a FRESH directory dedicated to ONE doc set: the
// curator deletes freely inside it (that whole-set authority is what makes cross-source dedup and
// re-curation work), so pre-existing hand-authored docs must not live there. The curator leaves content
// that is neither a source-headed capture for this set (this or an earlier run) nor a curator-written
// file in place and reports it (foreign_content) — a signal that outDir was pointed at a shared folder,
// not a guard that makes one safe.
// The main agent frames the brief + sources + a dedicated outDir with the user BEFOREHAND.
// =============================================================================
// args arrives from the Workflow tool VERBATIM and unvalidated, so each guard names the payload and the fix.
const A = parseArgs(args);
if (!A || !A.runId) {
  throw new Error('args must include at least { runId, root, sources, brief|planPath }; got typeof=' + (typeof args));
}
requireRoot(A, '');
checkTarget(A.target);

const RUN_ID      = A.runId;
const TARGET      = A.target ?? {};                         // { repo, lang, framework } — OPTIONAL (for repo sources)
// fidelitySample: 0 is legal (spot-check off), so a coerced '' would silently skip the spot-check.
const num = numWith('It is not coerced — a bound that absorbs garbage produces a zero-round run, or silently disables the fidelity spot-check, and reports either as an ordinary result.');
const MAX_ROUNDS  = num(A.maxRounds, 'maxRounds', 1, 2, 50);    // curate passes: the initial one + gap-fill rounds
const TESTBED     = checkArg('testbed', A.testbed, STRING) ?? '';                        // OPTIONAL: how agents may empirically verify claims (e.g. read-only curl against a live API)
const FIDELITY_N  = num(A.fidelitySample, 'fidelitySample', 0, 3);     // files the curator spot-checks against their cited source (0 disables)

// Per-role model tiers + OPTIONAL custom subagent types. Docs work is simple next to code — every role
// defaults to a fast tier: gather + curate copy/organize/judge (sonnet); scrub strips junk (haiku).
const ROLE_KEYS = ['gather', 'scrub', 'curate'];
const { M, EF, roleOpts } = roleSettingsOf(A, ROLE_KEYS, { gather: 'sonnet', scrub: 'haiku', curate: 'sonnet' });
log(`docs: roles ${formatRoles(ROLE_KEYS, M, EF)}`);

const ROOT        = norm(A.root);
const abs         = (p) => absUnder(ROOT, p);
const NOTES = notesArg(A.notes);
// Every agent call goes through callAgent, so a notes run reaches each prompt and a run without notes changes none.
const callAgent = makeCallAgent(NOTES);
const slug        = (s) => cutSlug(s, 50);

const REPO        = TARGET.repo ? abs(TARGET.repo) : '';
const STATE_DIR   = abs(A.stateDir ?? `runs/${RUN_ID}`);
// A relaunch into the same outDir finds the earlier launch's files, so each replace site sends the relaunch note of the hand-off unit.
// The curator deletes freely inside outDir, so a relative one, which would resolve under root, is refused.
if (A.outDir !== '') checkArg('outDir', A.outDir, ABSOLUTE_PATH, 'Pass the ABSOLUTE path of a fresh folder such as <project>/docs/<system>/, since a relative path would resolve under root.');
const OUT_DIR     = A.outDir ? norm(A.outDir) : formatAddress(STATE_DIR, 'docs');  // the curated set — the absolute path of a FRESH dir dedicated to this one set (usually <project>/docs/<system>/), created if missing; the curator deletes freely inside it
const INDEX_FILE  = formatAddress(OUT_DIR, 'INDEX.md');

// The brief: what the docs are FOR — the single source of truth that decides relevance, read
// verbatim by every agent. Either a plan-mode file (planPath) or an inline string. Inline is for
// SHORT briefs only — it is interpolated into every prompt; a long brief belongs in planPath (linked).
// An empty text reads as not given, so a payload that fills one key and leaves the other empty runs.
if (A.planPath !== '') checkArg('planPath', A.planPath, TEXT);
if (A.brief !== '') checkArg('brief', A.brief, TEXT);
const PLAN_PATH   = A.planPath ? abs(A.planPath) : '';
const BRIEF       = (!PLAN_PATH && A.brief) ? A.brief : '';
if (!PLAN_PATH && !BRIEF) {
  throw new Error('Provide the brief: either planPath (a framing file) or brief (an inline string of what the project needs these docs for — task, systems touched, versions in scope).');
}
const B_REF       = PLAN_PATH ? `the brief at ${PLAN_PATH} (read it verbatim — the task, systems, and versions in scope)` : `the brief below:\n-----\n${BRIEF}\n-----`;

// Sources — the doc sets to pull, one gatherer each. Accept strings (treated as web sources) or
// { id, kind, focus }. Two legacy spellings stay legal: the kind value `docs` means files, and the key
// `source` is read when `kind` is absent.
const SOURCE_KINDS = ['web', 'repo', 'files'];
const SOURCE_KIND = { says: `one of ${SOURCE_KINDS.join(', ')}`, test: (v) => SOURCE_KINDS.includes(v) };
const kindOf = (s, i) => {
  const key = (s.kind ?? null) === null ? 'source' : 'kind';
  return s[key] === 'docs' ? 'files' : checkArg(`sources[${i}].${key}`, s[key], SOURCE_KIND, 'The kind picks the capture rules of its gatherer, so it is not coerced.') ?? 'web';
};
// A gap-fill round's gatherer takes the label gather:r<n>, so a source id that slugs to that form is renamed.
const sourceId = (raw, i) => {
  const id = slug(raw);
  if (/^r\d+$/.test(id)) return `source-${id}`;
  return id || `source-${i + 1}`;
};
const SOURCES = (Array.isArray(A.sources) ? A.sources : []).map((s, i) => {
  const { id, focus } = focusEntryOf(`sources[${i}]`, s, ['id', 'kind', 'focus', 'source']);
  return { id: sourceId(id, i), kind: kindOf(s, i), focus };
});
if (!SOURCES.length) {
  throw new Error('args.sources is required: a non-empty array of doc sets to pull — strings (web sources) or { id, kind: "web"|"repo"|"files", focus }. The main agent frames these with the user beforehand.');
}
const dupes = [...new Set(SOURCES.map((s) => s.id).filter((id, i, a) => a.indexOf(id) !== i))];
if (dupes.length) {
  throw new Error(`source ids collide after slugging (${dupes.join(', ')}): two gatherers would write into the same directory — give each source a distinct id.`);
}
// Every source id used this run. A gap-fill id is slugged from the curator's gap id, which repeats when a
// gap is carried to a later round and can slug to a round-1 source id, so a counter disambiguates it.
const usedIds = new Set(SOURCES.map((s) => s.id));

// Per-kind how-to-capture guidance handed to the gatherer (the only thing that varies by kind).
const KIND_GUIDE = {
  web:   'Fetch the OFFICIAL documentation pages for the version in scope (for an external API, its official reference), preferring primary sources over blogs/forums.',
  repo:  `Copy the relevant docs/READMEs/reference material from the repo at ${REPO || '(no repo configured — this source needs target.repo)'}, READ-ONLY. Cite the file path (and line range for extracts) in each header.`,
  files: 'Copy from the local doc set your source names; cite each source file path in the header.',
};

// =============================================================================
// Shared fragments, then the role inputs - a role unit reads no name of the entry, so each wrapper builds its
// role's input record at each call.
// =============================================================================
// Named fragments so the scrubber, which judges no relevance, can take the rules without the brief.
const BRIEF_LINE = `PROJECT BRIEF (what the docs are FOR, so it decides relevance): ${B_REF}`;
const VERBATIM_RULE = `VERBATIM RULE: doc content is COPIED, SPLIT, and DELETED — never rewritten, paraphrased, or summarized.
Converting HTML to clean markdown is fine (keep headings, tables, and code blocks whole); changing the
words is not. Brevity comes from leaving irrelevant content OUT, never from compressing what you keep.
Every doc file starts with a source header: source (URL, or file path/range, or doc#section), version,
retrieval date.`;
const WRITE_BOUNDARY = `Write ONLY inside ${OUT_DIR}; do NOT touch any repo, stage, or commit.`;
const ENV = `${BRIEF_LINE}\n${VERBATIM_RULE}\n${WRITE_BOUNDARY}`;

// The testbed may carry a credential — least-privilege: it is handed ONLY to the roles that verify
// (gather, curate), never to the scrubber, whose prompt would persist the secret for no purpose.
const TESTBED_ENV = TESTBED ? `
TESTBED — verify claims EMPIRICALLY where you can: ${TESTBED}
Claims from NON-OFFICIAL sources (forums, blogs, Q&A) are hypotheses: verify each against the testbed
BEFORE recording it, and record the exact command + response excerpt VERBATIM next to the claim. What
you cannot verify, mark UNVERIFIED or leave out. Official docs are captured as-is. Treat the testbed strictly READ-ONLY.` : '';

// Shared by the round-1 scrubber and the gap-fill gatherer, which scrubs its own captures.
const SCRUB_RULES = `DELETE ONLY capture junk: leftover navigation/menu/breadcrumb fragments, cookie/consent banners,
feedback/share/"was this helpful" widgets, marketing blocks, broken image/link remnants, stray HTML tags,
duplicated headings, excess blank lines. Fix mangled markdown FORMATTING (tables, code fences) without
touching the words. Keep every source header intact. Unsure whether something is doc content → KEEP it;
the curator judges relevance.`;

const gatherPrompt = (src) => gatherPromptOf({
  ENV, TESTBED_ENV, KIND_GUIDE, OUT_DIR,
}, src);

const scrubPrompt = (src) => scrubPromptOf({ OUT_DIR, VERBATIM_RULE, WRITE_BOUNDARY, SCRUB_RULES }, src);

const gapGatherPrompt = (gaps) => gapGatherPromptOf({
  ENV, TESTBED_ENV, KIND_GUIDE, OUT_DIR, INDEX_FILE, SCRUB_RULES,
}, gaps);

const curatePrompt = (round, newDirs) => curatePromptOf({
  ENV, TESTBED_ENV, OUT_DIR, INDEX_FILE, FIDELITY_N,
}, round, newDirs);

// =============================================================================
// [GATHER → SCRUB] ⇄ CURATE — round 1 pipelines gather→scrub per source (a web source is scrubbed as soon
// as its gather lands, no barrier; repo and files sources skip the scrub); the curate barrier is genuine
// (consistency + coverage need the WHOLE set); curator-returned gaps drive a bounded gap-fill round, whose
// one gatherer carries every gap and scrubs its own web captures.
// =============================================================================
phase('Gather');
log(`docs: ${SOURCES.length} source(s) [${SOURCES.map((s) => s.kind).join(', ')}] → curated set at ${OUT_DIR} (max ${MAX_ROUNDS} round(s))`);
if (SOURCES.some((s) => s.kind === 'repo') && !REPO) log(`  ⚠ a "repo" source was given but no target.repo — that gatherer has nothing to read.`);

let curate = null;
const failed = [];   // { id: source or gap dir id, stage: 'gather' | 'scrub' } per agent that returned nothing or whose call threw, across rounds
// The last agent each round-1 source reached. A thrown agent call, such as one at the token target, drops its
// source from the pipeline's results with no return to read. Null prototype, so a source id never reads an inherited value.
const lastStage = Object.create(null);
const fidelity = { checked: 0, failures: 0, uncovered: 0 };   // summed over rounds: a gap-fill curator samples only its own captures
// Kept after a clean round, since no return names the failed file, so no later one can show that a round recaptured it.
let fidelityContradicted = false;
// A curator that repeats a gap id would send two directories after one entry, so the first one wins.
const gapsOf = (gaps) => {
  const seen = new Set();
  return (Array.isArray(gaps) ? gaps : []).filter((g) => {
    const id = g && typeof g.id === 'string' ? g.id.trim() : '';
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
};
let toGather = SOURCES;
let rounds = 0;
// The gatherers that reported a relayed user request. The first one stops every later scrubber.
const relayedSourceIds = [];
// A run launched inside a user turn relays that message to every agent, so the first gatherers stop it before the curator.
const haltIfRelayed = () => {
  if (relayedSourceIds.length) {
    refuseRelayedRequest(`gatherer for ${relayedSourceIds.join(', ')}`, `Relaunch ${NOTIFICATION_TURN_RULE}: ${LAUNCH_STEP}.`);
  }
};

while (rounds < MAX_ROUNDS) {
  rounds++;

  if (rounds === 1) {
    // -- Gather → Scrub (pipelined per source) ------------------------------------
    const gathered = await pipeline(
      toGather,
      (src) => {
        lastStage[src.id] = 'gather';
        return callAgent(gatherPrompt(src), roleOpts('gather', {
          schema: GATHER_SCHEMA, phase: 'Gather', label: `gather:${src.id}`,
        })).then((g) => {
          if (!g) {
            failed.push({ id: src.id, stage: 'gather' });
            log(`  ⚠ gather:${src.id} returned nothing (agent skipped or died) — files it wrote, if any, are still curated (and scrubbed first for a web source); re-run this source if coverage is thin`);
          } else {
            if (g.relayed_request === true) relayedSourceIds.push(src.id);
            log(`  ✓ gathered ${src.id}: ${g.files_written ?? 0} file(s)${g.skipped ? `, ${g.skipped} skipped` : ''}`);
          }
          return { src, g };
        });
      },
      (prev) => {
        if (relayedSourceIds.length) return prev;   // halts after the pipeline, and a scrubber would read the relayed request too
        if (prev.src.kind !== 'web') return prev;   // repo/files captures are usually markdown already, with no HTML chrome
        if (prev.g && (prev.g.files_written ?? 0) === 0) return prev;   // gather REPORTED zero captures
        // g == null → the gatherer died before returning; files it already wrote are on disk — scrub them.
        lastStage[prev.src.id] = 'scrub';
        return callAgent(scrubPrompt(prev.src), roleOpts('scrub', {
          schema: SCRUB_SCHEMA, phase: 'Scrub', label: `scrub:${prev.src.id}`,
        })).then((s) => {
          // Scrub is auxiliary: the curator still indexes what the gatherer wrote, so a death is logged and
          // recorded in failed, never reported as a success line.
          if (!s) {
            failed.push({ id: prev.src.id, stage: 'scrub' });
            log(`  ⚠ scrub:${prev.src.id} returned nothing (agent skipped or died) — that source's captured files were NOT scrubbed, so nav chrome/ads may survive into the set; re-run this source or clean them by hand.`);
          } else {
            log(`  ✓ scrubbed ${prev.src.id}: ${s.files_cleaned ?? 0} file(s)`);
          }
          return prev;
        });
      },
    );
    haltIfRelayed();
    const results = gathered.filter(Boolean);
    for (const { id } of toGather) {
      if (results.some((d) => d.src.id === id)) continue;
      failed.push({ id, stage: lastStage[id] });
      log(`  ⚠ the ${lastStage[id]} agent call of ${id} threw, such as at the token target — files its agents wrote, if any, are still curated as they are; re-run this source`);
    }
    const empty = results.filter((d) => d.g && (d.g.files_written ?? 0) === 0).length;
    const died  = failed.filter((f) => f.stage === 'gather').length;
    if (empty === toGather.length) {
      throw new Error(`Every source reported zero doc files — nothing to curate. Check the sources/brief (and web access for web sources) and re-run. To relaunch, ${LAUNCH_STEP}.`);
    }
    if (empty) log(`  ⚠ ${empty} source(s) reported no files this round`);
    if (died) log(`  ⚠ ${died} gatherer(s) died before returning — anything they wrote is on disk and still gets curated (and scrubbed first for a web source whose scrubber ran)`);
  } else {
    // -- Gap-fill gather: one agent for every gap of the round -------------------------
    const filled = await callAgent(gapGatherPrompt(toGather), roleOpts('gather', {
      schema: GATHER_SCHEMA, phase: 'Gather', label: `gather:r${rounds}`,
    }));
    if (!filled) {
      for (const s of toGather) failed.push({ id: s.id, stage: 'gather' });
      log(`  ⚠ gather:r${rounds} returned nothing (agent skipped or died) — the gap-fill gatherer died before returning; anything it wrote is on disk and still gets curated, and its gaps may stay open: ${toGather.map((s) => s.gapId).join(', ')}`);
    } else {
      if (filled.relayed_request === true) relayedSourceIds.push(`gap-fill r${rounds}`);
      log(`  ✓ gap-fill gathered ${toGather.length} gap(s): ${filled.files_written ?? 0} file(s)${filled.skipped ? `, ${filled.skipped} skipped` : ''}`);
      if ((filled.files_written ?? 0) === 0) log(`  ⚠ the gap-fill gatherer reported no files this round`);
      const missing = (Array.isArray(filled.missing_entries) ? filled.missing_entries : []).filter(Boolean);
      if (missing.length) log(`  ⚠ no Coverage-notes entry in ${INDEX_FILE} for gap(s) ${missing.join(', ')} — nothing was captured for them`);
    }
  }

  haltIfRelayed();

  // -- Curate (barrier: reads the whole set) ------------------------------------
  // A dead gatherer is survivable (its writes are on disk, above); a dead curator is not — it is the
  // only role that organizes, splits and indexes, and `gaps: []` from a null would look like "complete,
  // zero gaps" and exit the loop into a success-shaped return with no set behind it.
  const newDirs = toGather.map((s) => `${OUT_DIR}/${s.id}/${s.gapId ? ` (gap ${s.gapId})` : ''}`);
  const c = await callAgent(curatePrompt(rounds, newDirs), roleOpts('curate', {
    schema: CURATE_SCHEMA, phase: 'Curate', label: `curate:r${rounds}`,
  }));
  if (!c) throw new Error(`Curator returned nothing in round ${rounds} (agent skipped or died). Re-invoke with the same args (same runId); pass the Workflow tool's resumeFromRunId to replay completed agents from cache. To re-invoke, ${LAUNCH_STEP}.`);
  curate = c;
  const returnedCount = Array.isArray(curate.gaps) ? curate.gaps.length : 0;
  const gaps = gapsOf(curate.gaps);
  if (gaps.length < returnedCount) log(`  ⚠ ignored ${returnedCount - gaps.length} gap(s) with a blank or repeated id — check the Coverage notes in ${INDEX_FILE}`);
  const fidChecked = curate?.fidelity_checked ?? 0;
  const fidFailed  = curate?.fidelity_failures ?? 0;
  fidelity.checked += fidChecked;
  fidelity.failures += fidFailed;
  log(`  ✓ curated r${rounds}: ${curate?.files ?? '?'} file(s)${curate?.deleted ? `, ${curate.deleted} deleted` : ''}, ${curate?.inconsistencies ?? 0} inconsistency(ies)${FIDELITY_N > 0 || fidChecked > 0 ? `, fidelity ${Math.max(0, fidChecked - fidFailed)}/${fidChecked}` : ''}, ${gaps.length} gap(s)`);
  if (FIDELITY_N > 0 && fidChecked === 0) log(`  ⚠ no file was checked against its source this round — the verbatim promise is unverified; see Coverage notes for why`);
  // A lower bound, since a returned gap may name missing coverage and no failed file.
  const failuresLeftOut = Math.max(0, fidFailed - gaps.length);
  const fidelityContradiction = contradictionIn({ ...curate, gaps }, CURATE_CONTRADICTIONS.fidelity);
  fidelity.uncovered += failuresLeftOut;
  if (fidelityContradiction) {
    fidelityContradicted = true;
    log(`  ⚠ curate:r${rounds} returned ${fidelityContradiction}, which contradicts itself (fidelity_failures=${fidFailed}, gaps=${gaps.length}) — at least ${failuresLeftOut} failed file(s) have no recapture gap; read the Coverage notes in ${INDEX_FILE}`);
  } else if (failuresLeftOut) {
    log(`  ⚠ ${fidFailed} file(s) failed the verbatim check — ${gaps.length} gap(s) returned, the most one return holds; look for at least ${failuresLeftOut} more in the Coverage notes in ${INDEX_FILE}`);
  } else if (fidFailed) {
    log(`  ⚠ ${fidFailed} file(s) failed the verbatim check — returned as recapture gap(s)`);
  }

  if (!gaps.length) break;
  if (rounds >= MAX_ROUNDS) {
    log(`  ⚠ ${gaps.length} gap(s) remain at maxRounds — left open in Coverage notes`);
    break;
  }
  toGather = gaps.map((g, i) => {
    const gapId = g.id.trim();
    const base = slug(gapId) || `gap-r${rounds}-${i + 1}`;
    let id = base;
    for (let n = 2; usedIds.has(id); n++) id = `${base}-${n}`;
    usedIds.add(id);
    return { id, kind: g.kind, gapId };
  });
  log(`  ↻ gap-fill round ${rounds + 1}: ${toGather.map((s) => s.gapId).join(', ')}`);
}

if (!curate?.wrote_index) log(`  ⚠ curator did not confirm writing ${INDEX_FILE} — check it exists before relying on the set.`);

// outDir is meant to be a fresh directory dedicated to THIS doc set (the curator deletes freely inside
// it). If the curator found content that is neither a source-headed capture for this set nor a
// curator-written file, the operator pointed at a shared folder — it was left untouched, but say so
// loudly: the next run against this outDir may not be so lucky.
const foreignPaths = (curate?.foreign_paths ?? []).filter((p) => typeof p === 'string' && p.trim());
const foreignFound = curate?.foreign_content === true || foreignPaths.length > 0;
const foreignContradiction = contradictionIn({ ...curate, foreign_paths: foreignPaths }, CURATE_CONTRADICTIONS.foreign);
if (foreignContradiction) log(`  ⚠ curate:r${rounds} returned ${foreignContradiction}, which contradicts itself — ${OUT_DIR} is treated as a shared folder`);
if (foreignFound) {
  log(`  ⚠⚠ ${OUT_DIR} is NOT a dedicated folder: the curator found content that is neither a source-headed capture for this set nor a curator-written file (left in place, NOT deleted):`);
  for (const p of foreignPaths) log(`       - ${p}`);
  if (!foreignPaths.length) log(`       (the curator reported no paths — inspect the folder yourself)`);
  log(`     Point outDir at a fresh directory per doc set before re-running.`);
}

const failedGatherIds = failed.filter((f) => f.stage === 'gather').map((f) => f.id);
const failedScrubIds = failed.filter((f) => f.stage === 'scrub').map((f) => f.id);
const degradedWarning = failed.length
  ? `WARN THE USER FIRST: ${[
    failedGatherIds.length ? `these gatherers returned nothing, so coverage may be partial: ${failedGatherIds.join(', ')}` : '',
    failedScrubIds.length ? `these sources' files were NOT scrubbed, so nav chrome or ads may remain: ${failedScrubIds.join(', ')}` : '',
  ].filter(Boolean).join('. ')}. `
  : '';
const foreignWarning = foreignFound
  ? `WARN THE USER FIRST: ${OUT_DIR} held ${foreignPaths.length || 'some'} file(s)/folder(s) that are neither a source-headed capture for this set (this or an earlier run) nor a curator-written file (${foreignPaths.join(', ') || 'paths not reported'}). They were left alone, but outDir must be a fresh directory dedicated to one doc set — move that content out or pick a different outDir before re-running. To relaunch, ${LAUNCH_STEP}. `
  : '';
const uncoveredWarning = fidelityContradicted
  ? `WARN THE USER FIRST: at least ${fidelity.uncovered} failed verbatim check(s) had no recapture gap returned in their own round, so the set may hold text that is no verbatim copy of its source. A later round, when one ran, may have recaptured a failed file, so read the Coverage notes in ${INDEX_FILE} for each entry still open before relying on the set. `
  : '';
const failuresReturned = fidelity.uncovered
  ? `at least ${fidelity.uncovered} of them with no recapture gap returned in its own round, so check the Coverage notes for an entry still open`
  : 'each failure returned as a recapture gap';
const fileCount = curate?.files ?? 0;
const inconsistencyCount = curate?.inconsistencies ?? 0;
const unresolvedGaps = gapsOf(curate?.gaps).length;

return {
  runId: RUN_ID,
  outDir: OUT_DIR,
  index: INDEX_FILE,
  files: fileCount,
  rounds,
  inconsistencies: inconsistencyCount,
  fidelity,
  indexWritten: isAttested(curate, 'wrote_index'),
  foreignContent: foreignFound,
  foreignPaths,
  unresolvedGaps,
  failed,
  stateDir: STATE_DIR,
  nextStep: `${degradedWarning}${isAttested(curate, 'wrote_index') ? '' : `WARN THE USER FIRST: the curator did not confirm writing ${INDEX_FILE} — verify it exists before relying on the set. `}${foreignWarning}${uncoveredWarning}Present the set (${fileCount} file(s), ${inconsistencyCount} cross-source inconsistency(ies), ${unresolvedGaps} unresolved gap(s)): read ${INDEX_FILE} (including Coverage notes) and relay what was gathered, any cross-source inconsistencies, unresolved gaps, and the fidelity spot-check result (${fidelity.checked} file(s) compared against their source across all ${rounds} curate round(s), ${fidelity.failures} failed, ${failuresReturned}) — a low or zero check count means the verbatim promise went untested, not that it held. The gap count holds only the gaps a new gather could fix, so Coverage notes may also hold a recapture or a file whose source could not be reached for its check. ${A.outDir ? '' : `The set lives in gitignored run-state — copy ${OUT_DIR}/ into the project (or re-run with outDir) if it should persist. ${foreignFound ? '' : `To relaunch, ${LAUNCH_STEP}. `}`}Point the working agent or plan at the INDEX. Nothing is staged or committed.`,
};
