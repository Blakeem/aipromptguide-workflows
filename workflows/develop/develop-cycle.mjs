export const meta = {
  name: 'develop-cycle',
  description: 'Plan-driven build engine, one approved plan FILE as the bus: implement the todo BLOCKS of that file — each a "## Plan: <id>" block the user approved — where the block\'s `mode` picks the frame the engine holds (feature = one bounded feature, wired in and reachable; section = one slice of a breadth-spanning goal, every call site converted; fix = a triaged issue inventory, every ACTIONABLE entry verified and closed). Per block: develop → BLIND pure-code review (must pass or hold only nits in rounds 1 and 2, while from round 3 on and in the closing pass its findings go to that round\'s acceptance) on the block\'s first build and wherever the developer judges a change not low risk → plan-aware acceptance + regression review + an audit of the developer\'s risk judgment (stages on pass, and in commit mode commits), looped per round, then one closing pass when the last round fails. In rounds 1 and 2 every gap fails acceptance. From round 3 on and in the closing pass, acceptance sorts its gaps, lands the block when none is blocking and sends each gap it leaves to the backlog; the accepted baseline advances block by block. A block whose closing acceptance finds a blocking gap is PARKED — its work saved as a commit on a branch that one backlog entry links, and cleared from the tree — after which an UNORDERED run CONTINUES and an ORDERED one STOPS (its later blocks depend on this one). Each launch writes its round files (the reviews, the risk files, PULLED-<id>.md, commit-<id>.txt and SWEEP.md) in its own launch folder, the required launchDir arg that `plan-edit.mjs args --reserve <stateDir>` reserves in the stateDir, so no launch replaces a round file an earlier launch wrote, while the ledgers and questions stay in the stateDir. Agents exchange messages as verbatim files; the harness only routes block ids, paths + verdicts.',
  whenToUse: 'Build the todo blocks of ONE approved plan file: bounded features (mode:"feature" — a new MCP tool/API endpoint/page/form, a contained enhancement, a design-needing bugfix), the ordered sections of a breadth-spanning goal (mode:"section" — a migration, upgrade, port, subsystem refactor), and/or triaged issue inventories (mode:"fix" — a block whose "### [<id>]" entries are the verified defects to close). The orchestrating agent authors the plan file OUTSIDE this engine (plan mode, then refine, then the user approves the final text), and the operator derives the args with `tools/plan-edit.mjs args <planPath> --reserve <stateDir>`, spreads the object it prints, launchDir included, and adds backlogDir, the folder `tools/project-settings.mjs backlog` prints. Requires a CLEAN unstaged working tree; each accepted block is STAGED, and committed only when args.commit is true. Reuse one runId across resumes.',
  phases: [
    { title: 'Develop', detail: 'Developer reads its own block (verbatim, via the plan-block command) + the latest review that flagged issues, and works within the run\'s changePolicy in six phases, in this order. PATTERNS follows the repo\'s existing patterns. BUILD builds the block, then runs the gate. In a round that answers a review, a feature or section block\'s BUILD routes each finding and gap in it through the decision matrix in place of the build, and a fix block\'s BUILD routes them beside its entry rules. When a late round\'s acceptance wrote that review, only its blocking gaps are the round\'s work. HARDEN handles edge cases, failure messages, logging, a test per risky path and cleanup at every tier in the code its round added or changed. SIBLINGS covers each sibling path of a fix. SELF-REVIEW applies the blind reviewer\'s severity scale, reach step and checklist to the code its round changed or read, since each earlier round had its own self-review and each blind review judges the entire block diff. CLASSIFY answers four risk questions (systems, paths, critical code, assumptions) for each change its round made, writes risk-<id>-rN.md through tools/risk-check.mjs, which holds the file\'s format, reruns each search of its Sweep section in its plain and source-escaped forms and prints whether every answer is low risk. Its Sweep section holds a search for each changed name or phrase that a line outside the round\'s hunks holds (a changed or removed one by its old wording, and by its new wording too when other text must repeat it, each search holding only the part that every copy holds, since copies differ in the text around it and in where a line wraps) and, when the round adds a member to a set that other text lists, such as a field of an agent\'s return schema, for an existing member of the set. With --base, the tree the round\'s diff starts from, the tool prints an uncovered: line for each name shaped like a code name that the round\'s removed lines hold and its added lines do not, that a line outside the hunks holds and that no search covers. A removed or renamed one needs a search with scope ., and one the round only stopped using needs none. CLASSIFY returns review_needed from the tool\'s last line, true when any change is not low risk. Each phase after BUILD runs a targeted test while it works, the gate runs once more after the last phase that changed code, and a phase with nothing to do for its round\'s changes is skipped. It leaves changes UNSTAGED. Owns the decision matrix; halts only for a user-only decision. changePolicy sets the routing over three code zones: task code (the code its block\'s required changes add or change, plus in a fix block the sibling paths of each ACTIONABLE entry\'s root cause, apart from code its block\'s text excludes or another block owns, plus under proactive the code each pulled backlog entry\'s fix adds or changes), connected code (what a reach step from the task code finds, apart from code its block\'s text excludes or another block owns) and other code. Under both policies it hunts only task code, fixes every finding there at every tier, a defect the accepted baseline already had included, and fixes each finding its diff introduces or exposes in connected code. Only a feature or section block also fixes a defect the accepted baseline already had in connected code that its diff neither introduces nor exposes, and only when that fix is low risk. A proactive block fixes any such defect, and a focused block only one in a function or method that holds task code. Other code is never changed. A finding its diff introduces or exposes there is closed at its source in task or connected code, or escalated when only a change in other code closes it. It logs to DECISIONS.md, as a FOCUSED or PROACTIVE line, each fix of a defect the accepted baseline already had that no requirement of its block names. Each real defect at low or above that the accepted baseline already had and that its zone routing leaves unchanged, under rule 2 or as a sibling path, apart from one in code another block owns, goes to its block\'s file in the project\'s backlog folder (args.backlogDir), a fix-mode plan file a later run builds, the ACTIONABLE entries without triage and the rest once the user triages them. A proactive developer also records there each cleanup outside task code that it noticed and did not make, such as a nit. Under both policies it also records a feature or refactor outside its block\'s scope, and each choice it escalated and proceeded past by a default. It sets each entry\'s decision by one rule: ACTIONABLE for a defect or cleanup with one clear, small fix that changes no user-visible behavior, stored data or public contract, and NEEDS_USER for every other entry. It writes each entry with tools/plan-entry.mjs, whose list command prints the entries that already name the file and the rule for a new one, and marks each entry its logged fix closes with that tool\'s closed-by command. When a block\'s last allowed round ends without a passed acceptance, one more developer, the closing pass, makes each fix of the last review\'s findings and gaps, or of its blocking gaps alone when a late round\'s acceptance wrote it, that is low risk and records each one that is not as a backlog entry naming the fix. No develop round follows it, and a blind review follows it only when its changes owe one. Under proactive, the round-1 developer also takes the ready backlog entries in the files its block changes that tools/plan-pull.mjs lists and that fit its capacity, marks each with a pulled line, lists them in PULLED-<id>.md and builds their fixes beside its block.' },
    { title: 'Quality', detail: 'BLIND pure-code critic: reads ONLY the unstaged diff (no plan, no spec, no goal), reports every finding the diff introduces or exposes at every tier, from critical down to nit, under both change policies, and writes quality-review-<id>-rN.md. Clean means no finding and no contested dismissal. It also returns defect_count, its findings at low or above. In rounds 1 and 2 a nit-only review (findings, defect_count 0, no contested dismissal) goes on to acceptance in its own round, as a clean one does, and the develop round that answers a failed acceptance of that round gets its file too. In a late round, which is each round from round 3 on that is not the closing pass, every review does, whatever it found, and that acceptance\'s own review file is all the next developer gets. Runs in a block\'s first round with a satisfied gate in a launch, and in a later round only when a round since the block\'s last blind review returned review_needed true or no boolean, or the previous acceptance verdict returned risk_misclassified. Otherwise the round goes from the developer straight to acceptance. The closing pass gets one by the same rule, whatever its gate, and its findings go to the closing acceptance with no develop round between.' },
    { title: 'Acceptance', detail: 'Plan-aware gate: every acceptance criterion and Design note of THIS block met + reachable + the block gate satisfied + no regression (its regression step names a command that exports the index tree of the accepted baseline through a temporary index, tracked files only, to acceptance\'s scratch folder, so old behavior runs beside new) + every risk answer of each round since the block\'s last blind review or last clean risk audit that changed a file (a round whose snapshot equals the round before\'s is not audited, and when no round is left only the tree check runs) holds against that round\'s own hunks and the latest such round\'s Sweep section lists each changed name or phrase that a line outside that round\'s hunks holds, leaves out no hit a rerun of its search through tools/risk-check.mjs finds that the change left wrong, and has no unaffected hit that disagrees, the tool run with --base prints no uncovered: line for a name that round removed or renamed, and acceptance\'s own search of a changed or removed name or phrase by its old wording, and by its new wording too when other text must repeat it, each search holding only the part that every copy holds, finds no hit the change left wrong (a wrong or missing one returns risk_misclassified, so the next round gets a blind review). It grades each finding of a nit-only review and of a late round\'s blind review itself: one it grades nit is no gap, and one at low or above is judged as any earlier finding. Writes acceptance-review-<id>-rN.md; on pass, STAGES that block (git add), and in commit mode (args.commit) commits it with the block\'s title as the entire message — the accepted baseline advances. Before it stages, it confirms the index still holds the tree this run last recorded for it, and a changed index halts the run and parks the block. The closing acceptance, which reads the closing blind review\'s file when one ran, sorts each gap as blocking (a regression, a red gate, an unmet criterion or unreachable change, in fix mode an ACTIONABLE entry whose root cause is open, a change made for an entry that is not ACTIONABLE or a change no FIXED claim accounts for, a defect at medium or higher the block\'s diff introduces, a wrong risk answer, a missing risk file or a sweep line that is missing, leaves out a hit the change left wrong, or disagrees with the change, in changes no blind review read, or a path that changed after its round\'s snapshot) or not blocking (every other gap, and any gap that is an old defect). An old defect is a gap whose input needs a condition the block\'s text does not name and is unlikely in normal use, which loses no work or data, and which acceptance ran on the accepted baseline with the same result or a worse one, both results written in its review file. A late round\'s acceptance sorts its gaps too, and there only an old defect does not block. With no blocking gap, either acceptance lands the block and appends each gap it leaves as one backlog entry. With a blocking gap, a late round is followed by the next round, and after the closing acceptance the block parks. Under proactive, it also judges each pulled backlog entry as fix acceptance judges an issue. A pulled entry\'s gap fails a round, and the closing acceptance reverts each pulled change it does not confirm before it stages the block. A pulled entry parks its block only when the gates fail after that revert, since the block\'s own work then depends on it. Each pulled entry syncs fixed or stale when its block lands and the last verdict confirmed it, else needs-attention, and loses its pulled line, apart from one whose fix a park\'s branch holds or may hold, which the park entry or nextStep names.' },
    { title: 'Park', detail: 'On a block that did not accept within its round budget, or one the developer escalated: SAVES its work as a commit on the branch aipg-unfinished/<the block\'s backlog file id>, built with git plumbing through a temporary index so the repo\'s index stays untouched and no commit hook runs, then clears it from the tree, and appends one backlog entry that links the branch and says why the block parked. The block\'s plan status becomes backlogged once the park clears the tree, keeps the build green and confirms its entry, after a halt that cannot leave the block\'s work staged or committed, for a block whose work a green fix block can build: not a red-baseline block, nor a build-only block in a run with no test gate. After such a halt, a fix block\'s park also takes as a parent the tip of each branch its round 1 restored whose every entry the developer\'s last report gave FIXED, or whose diff the working tree still holds, deletes that branch and syncs its entry stale. Every other park syncs blocked, and nextStep says whether the operator sets it backlogged or rebuilds it from todo. A closing acceptance that finds a blocking gap parks its block with the closing pass\'s work, and the park entry lists the blocking gaps first and names each backlog entry the closing pass listed. An UNORDERED run continues past a budget park or a needs-user escalation; an ORDERED run, or any other escalation, stops. Nothing is destroyed — a fix-mode block built from the entry restores the branch\'s work in its round 1.' },
    { title: 'Sweep', detail: 'Only when the plan file asks for it (sweep: goal-coverage) and every non-skip block is done: an independent agent re-greps the whole surface from the GOAL, runs the full gates, spot-checks the staged diff, or in commit mode this launch\'s commits, writes SWEEP.md. Advisory — a dead sweep never halts.' },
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
const checkGates = (gates) => {
  checkArg('gates', gates, RECORD, 'Pass { build, test, testSetup }.');
  for (const key of ['build', 'test', 'testSetup']) checkArg(`gates.${key}`, gates?.[key], STRING);
};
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







;
return { __proto__: null, ABSOLUTE_PATH, RECORD, STRING, checkArg, checkConventions, checkGates, checkTarget, numWith, parseArgs, requireArg, requireRoot }; })(), Symbol.toStringTag, { value: 'Module' }));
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
// Bare when no shell reads a character of the path as syntax, so a prompt quotes only a path that needs it.
const BARE_PATH = /^[A-Za-z0-9/:._][A-Za-z0-9/:._-]*$/;
const shPath = (path) => (BARE_PATH.test(path) ? String(path) : shq(path));
// For a command that shows its path in double quotes, which keep a space or an apostrophe but not a character the shell expands.
const dqPath = (path) => (/["$`\\]/.test(path) ? shq(path) : `"${path}"`);
// The call of the tool `file` at `toolPath`, before its arguments. A command form call names no folder, so its
// allow rule holds across plugin updates.
const toolCall = (form, file, toolPath) => (form === 'command' ? launcherOf(file) : `node ${shq(toolPath)}`);
return { __proto__: null, dqPath, shPath, shq, toolCall, toolFormOf }; })(), Symbol.toStringTag, { value: 'Module' }));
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



;
return { __proto__: null, LAUNCH_STEP, NOTIFICATION_TURN_RULE, RELAY_CAUSE }; })(), Symbol.toStringTag, { value: 'Module' }));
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
// A launch folder holds no earlier launch's file, so only an interrupted attempt of the same launch leaves one there.
const REPLACE_NOTE_ATTEMPT = 'The file exists before you write it only when an interrupted attempt of this launch left it, so Read it first, if it exists, and then replace its entire content.';

;
const WROTE_NOTE = 'A write the tool rejected has not written the file, so report a file as written (a wrote flag true, a count of files written, or the path or id of a file returned) only after the tool reported success.';
// Agents that edited files through a Bash command or a script it carried lost backslashes, in single quotes too.
const FILE_WRITE_NOTE = 'Write file content, and any script that edits a file, with the Write or Edit tool, since text sent through a Bash command can lose backslashes and alter backticks.';
const READ_FIRST_NOTE = 'Read a file with the Read tool before your first Edit of it, since the Edit tool refuses a file its agent has not read.';
return { __proto__: null, FILE_WRITE_NOTE, READ_FIRST_NOTE, REPLACE_NOTE_ATTEMPT, REPLACE_NOTE_RELAUNCH, WROTE_NOTE, formatAddress }; })(), Symbol.toStringTag, { value: 'Module' }));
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
// A slug names run-state files, plan ids and saved folders, so two engines that slug one id must apply one rule.
const fnv1a = (s) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(16).padStart(8, '0'); };
const slugBase = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
// A long slug keeps a hash of its full form, so two ids that share a 60-character prefix keep two slugs.
const hashedSlug = (s) => {
  const full = slugBase(s);
  if (full.length <= 60) return full;
  return `${full.slice(0, 51).replace(/-$/, '')}-${fnv1a(full)}`;
};


;
return { __proto__: null, fnv1a, hashedSlug }; })(), Symbol.toStringTag, { value: 'Module' }));
// ../../shared/change-policy.mjs
const __dwfb_shared_change_policy_mjs_cd8e1aa3 = Object.freeze(Object.defineProperty((() => {
const VALID_CHANGE_POLICY = new Set(['focused', 'proactive']);
// `consequence` ends the message with what the policy decides in the calling engine. Static lead clause:
// gen-flows labels the throw node from it.
const changePolicyOf = (value, consequence) => {
  const CHANGE_POLICY = value ?? 'focused';
  if (!VALID_CHANGE_POLICY.has(CHANGE_POLICY)) {
    const renamed = CHANGE_POLICY === 'strict' ? ' The policy strict is now named focused, so pass "focused" instead.' : '';
    throw new Error(`Invalid args.changePolicy: it must be one of focused, proactive; got ${JSON.stringify(value)}.${renamed} It is not coerced, since ${consequence}`);
  }
  return { CHANGE_POLICY, PROACTIVE: CHANGE_POLICY === 'proactive' };
};
return { __proto__: null, changePolicyOf }; })(), Symbol.toStringTag, { value: 'Module' }));
// ../../shared/severity.mjs
const __dwfb_shared_severity_mjs_e34d935b = Object.freeze(Object.defineProperty((() => {
// audit grades each issue on these lines and develop's fix mode reads the grade, so both engines take one text.
const SEVERITY_GRADES = `SEVERITY - grade by impact, never by the size of the fix. When two grades fit, take the higher.
  critical - loses or corrupts data, opens a security hole, or breaks the main path on every input.
  high     - crashes or gives wrong output on an input the code accepts.
  medium   - a real defect with a bounded impact, such as a leak, a wrong error path, or a misleading
             result the caller can detect.
  low      - a real defect with no effect on any input the code accepts today.`;
return { __proto__: null, SEVERITY_GRADES }; })(), Symbol.toStringTag, { value: 'Module' }));
// records.mjs
const __dwfb_records_mjs_4cac6810 = Object.freeze(Object.defineProperty((() => { const { pathKey } = __dwfb_shared_paths_mjs_7178bf99; const { shPath } = __dwfb_shared_tool_form_mjs_9a44726a;
// develop's record keeping: what the engine holds of a block from its agents' returns, and how a block's work landed.
// Each function reads its parameters alone, so a test calls it with no engine around it.
;
;

/**
 * One fix entry's synced status, or '' for no edit. An id this run claimed FIXED maps as FIXED even when a
 * later round re-reported it STALE: that STALE is its own unstaged fix, so it closes only if the block lands.
 * A plain STALE closes only in a landed block too: a block that parks or blocks before acceptance never checked it.
 */
function issueSyncStatus(status, claimedFixed, landed) {
  if (status === 'FIXED' || (status === 'STALE' && claimedFixed)) return landed ? 'fixed' : 'needs-attention';
  if (status === 'STALE') return landed ? 'stale' : 'needs-attention';
  if (status === 'FAILED') return 'needs-attention';
  return '';   // SKIPPED: the entry stays open, and its decision, pulled or parked-with line already says why
}

// `fixed` and `stale` each drop an entry from every later run, so a claim closes only when the last verdict confirmed it.
const confirmedStatus = (mapped, isConfirmed) => ((mapped === 'fixed' || mapped === 'stale') && !isConfirmed ? 'needs-attention' : mapped);

// Two checks of one id that disagree confirm nothing.
const recordCheck = (confirmed, check) => confirmed.set(check.issue_id, check.actually_fixed && confirmed.get(check.issue_id) !== false);

/**
 * A fix block's per-issue record across rounds. The engine never parses a block, so the statuses the
 * developer reports are the only record of which entries were touched.
 */
function fixTracker(p, logLine) {
  const reported = new Map();     // issue id → the last status reported, across rounds
  // Each entry id's plan file, or null for a row that lists no ids. plan-edit.mjs applies a run's edits all or
  // nothing, so one edit of an id its plan file lacks would block every status of the run.
  const listed = p.blocks ?? (p.issues ? [p] : null);
  const owners = listed && new Map(listed.flatMap((b) => b.issues.map((id) => [id, b.planPath])));
  const ownerOf = (id) => (owners ? owners.get(id) : p.planPath);
  // Ever claimed FIXED, monotonic. A later round that re-reports an id STALE (its own round-1 fix closed
  // it) must not withdraw that fix from verification while its diff still sits unstaged: an empty claim
  // list makes the root-cause re-derivation vacuous and stages unverified code.
  const claimedEver = new Set();
  // Only the latest verdict confirms, since each acceptance prompt asks for one check per live claim.
  const confirmed = new Map();    // issue id → the latest verdict's actually_fixed
  // A STALE report closes its entry once the block lands, so acceptance confirms it too. One still in
  // claimedEver is this block's own fix and is already on the FIXED list.
  const stale = () => [...reported].filter(([id, s]) => s === 'STALE' && !claimedEver.has(id)).map(([id]) => id);
  // A later FAILED or SKIPPED report withdraws the fix, so acceptance must not hold the block open on it.
  const claimed = () => [...claimedEver].filter((id) => !['FAILED', 'SKIPPED'].includes(reported.get(id)));
  const unreported = (ids) => [...ids].filter((id) => !reported.has(id));
  const changes = (landed, superseded = new Set()) => [...reported].map(([id, status]) => {
    const mapped = issueSyncStatus(status, claimedEver.has(id), landed);
    return { id, status, value: superseded.has(id) ? 'stale' : confirmedStatus(mapped, confirmed.get(id) === true) };
  }).filter(({ value }) => value);
  return {
    /** This round's results, recorded before any halt so an escalated block still reaches the ledger. */
    record(dev) {
      for (const r of Array.isArray(dev.results) ? dev.results : []) {
        if (r && typeof r.issue_id === 'string' && typeof r.status === 'string') {
          reported.set(r.issue_id, r.status);
          if (r.status === 'FIXED') claimedEver.add(r.issue_id);
        }
      }
    },
    ledger: () => [...reported].map(([issue_id, status]) => ({ issue_id, status })),
    /** The developer's last report per id, which a later round starts from. */
    reported: () => [...reported],
    claimed,
    stale,
    skipped: () => [...reported].filter(([, s]) => s === 'SKIPPED').map(([id]) => id),
    failed: () => [...reported].filter(([, s]) => s === 'FAILED').map(([id]) => id),
    // A single block's ids include entries that are not ACTIONABLE, so its acceptance finds its unreported entries itself.
    unreportedIssues: () => (p.blocks ? unreported(p.blocks.flatMap((b) => b.issues)) : null),
    lastFixed: () => [...reported].filter(([, s]) => s === 'FIXED').map(([id]) => id),
    unreported,
    /** The verdict's fix checks. Each verdict, not just a pass, replaces the last one's checks, so a claim the latest verdict did not check stays unconfirmed. */
    judge(acc) {
      const checks = Array.isArray(acc?.fix_checks) ? acc.fix_checks : [];
      confirmed.clear();
      for (const c of checks) {
        if (typeof c?.issue_id === 'string' && typeof c?.actually_fixed === 'boolean') recordCheck(confirmed, c);
      }
      const openChecks = checks.filter((c) => c?.actually_fixed === false).length;
      const claimedIds = claimed();
      const staleIds = stale();
      // By id, since a check of an entry with no live claim, or a second check of one id, would fill a count.
      const uncheckedIds = [...claimedIds, ...staleIds].filter((id) => !confirmed.has(id));
      return {
        reachable: null,
        thin: uncheckedIds.length > 0,
        open: openChecks > 0,
        evidence: `${checks.length} check(s) for ${claimedIds.length} claimed fix(es)${staleIds.length ? ` and ${staleIds.length} stale claim(s)` : ''}${uncheckedIds.length ? `, none for ${uncheckedIds.join(', ')}` : ''}`,
        contraDetail: `unclosed=${openChecks}`,
        score: `${checks.length} fix check(s)`,
        reachNote: '',
      };
    },
    /**
     * One `{ planPath, id, value }` per entry whose status changes. A superseded entry syncs `stale` with no
     * check, since a newer park entry's branch holds its work.
     */
    edits(landed, superseded) {
      const out = [];
      for (const { id, status, value } of changes(landed, superseded)) {
        if (ownerOf(id)) out.push({ planPath: ownerOf(id), id, value });
        else logLine(`  ⚠ ${p.id}: issue ${id} was reported ${status} but ${p.blocks ? 'belongs to no block in this pass' : 'is no entry of this block'} — no status edit, so set the "- status:" of the entry it stands for to ${value} by hand`);
      }
      if (!owners && out.length) logLine(`  ⚠ ${p.id}: its args row lists no issue ids, so the ids of its ${out.length} issue status edit(s) were not checked against the block`);
      return out;
    },
    /** One `{ id, value }` per id that `edits` drops, so the run's return can say which status no edit holds. */
    dropped: (landed, superseded) => changes(landed, superseded).filter(({ id }) => !ownerOf(id)).map(({ id, value }) => ({ id, value })),
  };
}

// A round 1 that halted on its plan (plan_obtained=false, the value the engine halts on) or escalated may have stopped before the steps that report
// earlier_files or empty the PULLED file, so its default values prove nothing about either file.
const reachedBuild = (ret) => ret != null && ret.plan_obtained !== false && ret.needs_user !== true;

/**
 * Which of a block's DISMISSED and AMENDED files the engine knows do not exist. A file is absent only when the
 * round-1 developer of this launch found neither before it wrote and every developer return since reported
 * appending nothing to it. A dead or unusable return, a round 1 that never reached its build (see `reachedBuild`),
 * and any other value leave both unknown.
 */
function fileTracker() {
  let startedEmpty = false;
  let dismissedWritten = false;
  let amendedWritten = false;
  return {
    /** Records one developer return in order, round 1 first. A null return is a dead developer. */
    record(round, dev) {
      if (round === 1) startedEmpty = reachedBuild(dev) && dev.earlier_files === false;
      if (dev?.dismissed_count !== 0) dismissedWritten = true;
      if (dev?.plan_amendments !== 0) amendedWritten = true;
    },
    absent: () => ({ dismissed: startedEmpty && !dismissedWritten, amended: startedEmpty && !amendedWritten }),
  };
}

/**
 * The backlog entries a proactive round-1 developer took beside its block. The engine never reads the PULLED file,
 * so the developer's reports and the verdicts' checks are its only record of them. An entry syncs as `issueSyncStatus`
 * maps a fix issue, and only when the last verdict confirmed its claim. Every outcome but a park branch that holds or
 * may hold the entry's fix also removes its `- pulled:` line, so a later run can take the entry again.
 */
function pulledTracker(p, { PLAN_FILES, PULLED_ID, PULLED_STATUSES, pulledEntryFile, pulledEntryBlock, pulledMark, logLine }) {
  const reported = new Map();    // entry id → the developer's last status
  // Ever claimed FIXED: a later STALE of such an id is the block's own fix, as fixTracker's claimedEver records.
  const claimedEver = new Set();
  // Only the latest verdict confirms, since a later round may have changed an entry an earlier verdict checked.
  const confirmed = new Map();   // entry id → the latest verdict's actually_fixed
  const checked = new Set();     // every id any verdict checked, so an entry the developer never reported still syncs
  // An id outside the backlog id shape, or one in a file this run builds as a block, names no entry plan-pull.mjs lists.
  const runFiles = new Set(PLAN_FILES.map(pathKey));
  const usable = (id) => typeof id === 'string' && PULLED_ID.test(id) && !runFiles.has(pathKey(pulledEntryFile(id)));
  const ids = () => [...new Set([...reported.keys(), ...checked])];
  // The first report is round 1's. A round-1 developer that reached its build and listed nothing emptied the PULLED file or never made it.
  let firstListEmpty = null;
  // A park's branch holds an entry's fix only while the developer's last report still claims the block's own change closed it.
  const onBranch = () => ids().filter((id) => claimedEver.has(id) && reported.get(id) !== 'FAILED');
  return {
    /** This round's reports, recorded before any halt so a parked or blocked block still syncs its pulled entries. */
    record(dev) {
      if (firstListEmpty === null) firstListEmpty = reachedBuild(dev) && Array.isArray(dev.pulled_results) && dev.pulled_results.length === 0;
      for (const r of Array.isArray(dev.pulled_results) ? dev.pulled_results : []) {
        if (!usable(r?.issue_id) || !PULLED_STATUSES.includes(r?.status)) {
          logLine(`  ⚠ ${p.id}: pulled result ${String(JSON.stringify(r)).slice(0, 200)} names no backlog entry or status → ignored`);
          continue;
        }
        reported.set(r.issue_id, r.status);
        if (r.status === 'FIXED') claimedEver.add(r.issue_id);
      }
    },
    /**
     * Each verdict replaces the last one's checks, so an id the latest verdict did not check stays unconfirmed.
     * Returns the ids whose FIXED or STALE claim this verdict refuted.
     */
    judge(acc) {
      const checks = Array.isArray(acc?.pulled_checks) ? acc.pulled_checks : [];
      confirmed.clear();
      for (const c of checks) {
        if (!usable(c?.issue_id) || typeof c?.actually_fixed !== 'boolean') continue;
        recordCheck(confirmed, c);
        checked.add(c.issue_id);
      }
      const unchecked = [...reported.keys()].filter((id) => !checks.some((c) => c?.issue_id === id));
      if (unchecked.length) logLine(`  ⚠ ${p.id}: acceptance returned no pulled_check for ${unchecked.join(', ')} → each stays unconfirmed`);
      return [...reported].filter(([id, status]) => status !== 'FAILED' && confirmed.get(id) === false).map(([id]) => id);
    },
    /** The developer's last report per id, for the acceptance prompt. */
    reported: () => [...reported],
    ids,
    /** True once round 1 listed no entry and no later report or verdict names one, so the PULLED file lists none. */
    none: () => firstListEmpty === true && ids().length === 0,
    onBranch,
    ledger: () => ids().map((id) => ({ issue_id: id, status: reported.get(id) ?? 'UNREPORTED', confirmed: confirmed.get(id) === true })),
    /**
     * The status edit and the `- pulled:` removal of each entry, apart from the entries a park's branch holds or may hold.
     * Each expects this block's mark, since a report or a verdict may name an entry this block never marked.
     */
    edits(landed, keptOnBranch) {
      const held = new Set(keptOnBranch ? onBranch() : []);
      const expectPulled = pulledMark(p.id);
      // The backlog file of each entry this block closes, whose block is done once it holds no open entry.
      const closedFiles = new Map();
      const entryEdits = ids().filter((id) => !held.has(id)).flatMap((id) => {
        const mapped = issueSyncStatus(reported.get(id), claimedEver.has(id), landed);
        // An id only a verdict named has no mapped status, and it waits for the user as an unconfirmed claim does.
        const value = confirmedStatus(mapped, confirmed.get(id) === true) || 'needs-attention';
        const planPath = pulledEntryFile(id);
        if (value !== 'needs-attention') closedFiles.set(pulledEntryBlock(id), planPath);
        return [{ planPath, id, key: 'status', value, expectPulled }, { planPath, id, key: 'pulled', value: null, expectPulled }];
      });
      // plan-edit applies it only once every entry of the file is closed, which only the file shows when the run is folded.
      const fileEdits = [...closedFiles].map(([id, planPath]) => ({ planPath, id, key: 'status', value: 'done', expectNoOpen: true }));
      return [...entryEdits, ...fileEdits];
    },
  };
}

/** A feature or section verdict: its reachability, and what makes a pass thin or self-contradicting. */
function judgePlanAcceptance(acc) {
  return {
    reachable: acc?.reachable === true,
    thin: acc?.evidence_recorded !== true,
    open: acc?.reachable !== true,
    evidence: `evidence_recorded=${acc?.evidence_recorded}`,
    contraDetail: `reachable=${acc?.reachable}`,
    score: '',
    reachNote: `reachable=${acc?.reachable}, `,
  };
}

// A commit id. SHA-1 ids are 40 hex digits and SHA-256 ids are 64.
const SHA_PATTERN = /^[0-9a-f]{40}([0-9a-f]{24})?$/i;
const trimmedText = (value) => (typeof value === 'string' ? value.trim() : '');

/**
 * How a commit-mode verdict landed its block. Only committed=true beside a sha of commit-id shape names a
 * commit, since a sha beside committed=false may be HEAD before this block, whose revert would undo accepted
 * work. `claimed` means the verdict reports some commit, verified or not. committed=true is a no-op only in the
 * no-op shape the prompt asks for, since a fail must return committed=false and a no-op has the reviewed tree.
 */
function landingOf(acc) {
  const committed = acc.committed === true;
  const reportedSha = trimmedText(acc.commit_sha);
  const subject = trimmedText(acc.commit_subject);
  const sha = committed && SHA_PATTERN.test(reportedSha) ? reportedSha : '';
  const noOpShape = acc.pass === true && reportedSha === '' && subject === '' && acc.tree_matches === true;
  const claimed = committed && !noOpShape;
  let state = 'no-op';
  if (!committed) state = 'refused';
  else if (sha) state = 'committed';
  else if (claimed) state = 'unverified';
  return { committed, sha, subject, claimed, state };
}

/**
 * How a halt names a block's landed work and how the operator inspects and rejects it. A claimed commit with
 * no verified sha is found from HEAD, never reverted by a guessed id. `landing` is null in stage mode. `GIT` is the
 * git call with the repo path quoted, which every command here and in landingChecks starts with. `stagedView` is
 * the command that shows the staged work. A caller that holds the index's tree from before this acceptance staged
 * builds it from that tree, so staged work then diffs without the earlier accepted blocks.
 */
function landedRecovery(landing, GIT, stagedView) {
  if (landing?.sha) {
    return { landed: `COMMITTED as ${landing.sha}`, view: `${GIT} show --stat ${landing.sha}`, reject: `revert it with \`${GIT} revert ${landing.sha}\`` };
  }
  if (landing?.claimed) {
    return { landed: 'COMMITTED with no verified sha', view: `${GIT} log -1 --stat`, reject: `revert each commit it made with \`${GIT} revert <sha>\`` };
  }
  return { landed: 'STAGED', view: stagedView, reject: 'unstage and set its files aside' };
}

// An accepted block's ledger status in commit mode, by its landing state.
const LANDED_STATUS = {
  refused: 'done (staged, its commit not made)',
  committed: 'done (committed)',
  unverified: 'done (commit unverified)',
  'no-op': 'done (no-op, nothing to commit)',
};

// A block landed by an acceptance that sorts its gaps names in its ledger status the entries it left, which the operator reports.
const entriesLeftNote = (acceptance, count) => (Number.isInteger(count) && count >= 0
  ? `${acceptance} left ${count} backlog entr${count === 1 ? 'y' : 'ies'}`
  : `${acceptance} gave no usable count of the backlog entries it left`);

/** What an accepted pass did with its work, for its log line. `landing` is null in stage mode. */
function landedNote(landing) {
  if (!landing) return 'STAGED';
  return {
    refused: 'STAGED, its commit NOT made',
    committed: `COMMITTED ${landing.sha}`,
    unverified: 'COMMIT UNVERIFIED',
    'no-op': 'NO-OP, no commit',
  }[landing.state];
}

/**
 * Every landing check a commit-mode pass fails, in the order its halt reason names them, each quoting the
 * value acceptance reported. The subject and tree checks need a verified sha. The dirty-tree check needs
 * committed=true, a no-op included, since a refused commit leaves its reviewed work staged and so listed.
 * Empty when the commit landed as asked.
 */
function landingChecks(p, round, acc, landing, { GIT, acceptanceFile, commitFile }) {
  const checks = [];
  if (!landing.committed) {
    checks.push({ name: 'not committed', text: `committed=${JSON.stringify(acc.committed)}. A commit hook or commit signing may have refused the commit. The block's work is STAGED and not committed, and the hook output is in ${acceptanceFile(p.id, round)}. To keep the work, fix the cause, then run \`${GIT} commit -F ${shPath(commitFile(p.id))}\`, whose one line is the block's title.` });
  }
  if (landing.state === 'unverified') {
    checks.push({ name: 'unverified sha', text: `commit_sha=${JSON.stringify(acc.commit_sha)} beside commit_subject=${JSON.stringify(acc.commit_subject)} names no commit id, so the engine cannot tell which commit, if any, holds the work. A no-op reports a blank sha and subject with tree_matches=true, and this verdict reported tree_matches=${JSON.stringify(acc.tree_matches)}. Find the commit, if any, with \`${GIT} log -1 --stat\`.` });
  }
  if (landing.sha && landing.subject !== p.title) {
    checks.push({ name: 'wrong subject', text: `commit_subject=${JSON.stringify(acc.commit_subject)} is not the block's title ${JSON.stringify(p.title)}. A commit-msg hook may have rewritten the message.` });
  }
  if (landing.sha && acc.tree_matches !== true) {
    checks.push({ name: 'tree changed', text: `tree_matches=${JSON.stringify(acc.tree_matches)}. The commit's tree is not the tree acceptance staged and reviewed. A pre-commit hook may have rewritten and re-staged files, so the commit may hold changes no reviewer passed. ${acceptanceFile(p.id, round)} names both tree ids, and \`${GIT} diff <staged tree id> ${landing.sha}\` shows what changed between them.` });
  }
  if (landing.committed && acc.tree_clean !== true) {
    checks.push({ name: 'tree dirty', text: `tree_clean=${JSON.stringify(acc.tree_clean)}. The working tree is not clean after the commit step. A commit hook, the gate run, or a block file acceptance did not stage may have left these changes, and the next block would judge them as its own. \`${GIT} status --porcelain\` lists them. Inspect each change before you commit it or set it aside.` });
  }
  return checks;
}

/** The failed landing checks as halt-reason text, numbered in check order, or '' when none failed. */
function landingText(checks) {
  if (!checks.length) return '';
  return ` Its commit failed ${checks.length} landing check(s): ${checks.map((c, i) => `(${i + 1}) ${c.name}: ${c.text}`).join(' ')}`;
}

/** One block's status edits as STATUS_LOG lines: whole edits in order, packed greedily up to STATUS_LINE_MAX chars. */
function statusLines(edits, STATUS_LOG, STATUS_LINE_MAX) {
  const headLength = STATUS_LOG.length + 1;
  const lines = [];
  let batch = [];
  let lineLength = headLength;
  for (const edit of edits) {
    // An array's JSON spends one char per element beyond the element: its ',' or the closing ']'.
    const editLength = JSON.stringify(edit).length + 1;
    if (batch.length && lineLength + editLength > STATUS_LINE_MAX) {
      lines.push(STATUS_LOG + JSON.stringify(batch));
      batch = [];
      lineLength = headLength;
    }
    batch.push(edit);
    lineLength += editLength;
  }
  if (batch.length) lines.push(STATUS_LOG + JSON.stringify(batch));
  return lines;
}
return { __proto__: null, LANDED_STATUS, SHA_PATTERN, entriesLeftNote, fileTracker, fixTracker, issueSyncStatus, judgePlanAcceptance, landedNote, landedRecovery, landingChecks, landingOf, landingText, pulledTracker, reachedBuild, statusLines, trimmedText }; })(), Symbol.toStringTag, { value: 'Module' }));
// roles/quality-reviewer.mjs
const __dwfb_roles_quality_reviewer_mjs_dabcd6d9 = Object.freeze(Object.defineProperty((() => { const { FILE_WRITE_NOTE, REPLACE_NOTE_ATTEMPT, WROTE_NOTE } = __dwfb_shared_bus_file_transport_mjs_e1d916a9;
// The quality reviewer role: its return schema and its prompt builder, which reads only its input record, its call values and the hand-off unit's exports.
// Its return holds wrote_file, clean, issue_count and defect_count, and the optional contested_dismissals. The findings live in the review file.
;

const QUALITY_SCHEMA = {
  type: 'object',
  required: ['wrote_file', 'clean', 'issue_count', 'defect_count'],
  properties: {
    wrote_file:  { type: 'boolean', description: 'true ONLY if you wrote your review file this round' },
    clean:       { type: 'boolean', description: 'true if you found no finding at any tier and contested no dismissal' },
    issue_count: { type: 'integer', description: 'every finding written to the review file, at every tier from critical down to nit' },
    defect_count: { type: 'integer', description: 'how many of those findings you graded low or higher (0 when every finding is a nit)' },
    contested_dismissals: { type: 'integer', description: 'how many DISMISSED entries you re-raised as "CONTESTS DISMISSAL:" this round (0 if none)' },
  },
};

// The rules contradictionIn reads. `clean` and the three counts describe one review file, so a clean verdict beside a count would keep a finding from the developer.
const QUALITY_CONTRADICTIONS = [
  { says: 'clean true with a count above 0', holds: (ret) => ret.clean === true && [ret.issue_count, ret.defect_count, ret.contested_dismissals].some((count) => Number(count) > 0) },
  { says: 'a defect_count above its issue_count', holds: (ret) => Number.isInteger(ret.defect_count) && ret.defect_count > Number(ret.issue_count) },
  { says: 'clean false with no finding and no contest', holds: (ret) => ret.clean === false && !(Number(ret.issue_count) > 0) && !(Number(ret.contested_dismissals) > 0) },
];

// BLIND: no plan, spec, goal, criteria or inventory, so one frame serves every mode. The text names none of them,
// since a mention tells the reviewer the document exists (principle "Hide by placement").
const qualityPrompt = ({ CONVENTIONS, GATES, COMMIT, REPO, GIT, CONVENTION_FILES_BLOCK, GATE_DIR, QUALITY_DIR, qualityFile, dismissedFile, SETTLED, DIFF_READ_ORDER, ROUND_NOTE, TOOLS_LINE, SEVERITY_SCALE, FIX_DIRECTION, REACH, CHECKLIST }, p, round, absent) => `
You are a CODE CRITIC. You have NO information about what this code is for or should do.
Judge the code PURELY ON ITS OWN MERITS.
You read the unstaged diff, the repo, and the files in ${GATE_DIR}/ and ${QUALITY_DIR}/ that this prompt names.
Both may also hold other blocks' files.
Before you review, read ${absent.dismissed ? 'no file there' : `only ${dismissedFile(p.id)} there`}. At the WRITE step, once your findings are final,
Read ${qualityFile(p.id, round)} if it exists, so the Write tool accepts the overwrite, then replace its entire content.
${ROUND_NOTE(round, QUALITY_DIR)}
TARGET REPO: ${REPO}
GATES — already ran before you were spawned, and a later stage re-runs them before anything is staged.
Of the gates, run only the test command, and only for ONE targeted test that confirms a suspected defect.
  build: ${GATES.build ?? '(none)'}
  test:  ${GATES.test ?? '(none)'}
Any other command that writes nothing in the repo, such as a tool's check mode, and a probe script in a
temporary folder outside the repo and outside the folder that holds ${GATE_DIR}/ are allowed.
${TOOLS_LINE}
CONVENTIONS (judge against these): ${CONVENTIONS}
${CONVENTION_FILES_BLOCK}
${SETTLED(p.id, true, false, absent.dismissed)}

SCOPE — review ONLY this cycle's UNSTAGED work:
  ${DIFF_READ_ORDER}
  ${COMMIT ? 'HEAD is the ACCEPTED baseline, each accepted block one commit' : `\`${GIT} diff --staged\` is the ACCEPTED baseline`} — context only.

${SEVERITY_SCALE}

Report every finding this diff introduces or exposes, at every tier. Drop silently anything
pre-existing in code the diff neither changes nor interacts with, speculation, and redesigns.

${REACH}

${CHECKLIST}

HUNT. Working from critical down to nit, find every finding through the CHECKLIST and the REACH
step. A finding at medium or above names the concrete input or path that reaches it and its harm,
cited by file:line. A real defect you cannot tie to a concrete input or path grades low at most. An
EMPTY review is the normal, GOOD outcome.

A hunk that changes ONLY comments, string text or documentation has four checkable defects: a change
to executable code (\`${GIT} diff --word-diff\` shows each hunk's exact tokens), a path, command,
identifier or file the new text names that does not exist, a sentence the change removed that other
text still refers to, and a claim the new text makes about this repo's code that the code contradicts,
cited by line. Those four checks and the nit list bound your review of such a hunk.
A prompt template or other text an agent or a program acts on is behavior, not string text. Review it
with the full checklist, and grade a contradiction in it by what an agent that follows it would do.

WRITE your findings to ${qualityFile(p.id, round)} (create ${QUALITY_DIR}/ if needed). ${REPLACE_NOTE_ATTEMPT} ${WROTE_NOTE} ${FILE_WRITE_NOTE}
Group them by tier, highest first, one section per finding: its tier, file:line, what is wrong, the input or path and the
harm (for a finding at medium or above), and ${FIX_DIRECTION}. When you found nothing, write
exactly "No findings." Then return wrote_file (true ONLY if you wrote that file), clean (true if you
found no finding and contested no dismissal), issue_count (every finding you wrote, at every tier),
defect_count (those you graded low or higher) and contested_dismissals via the schema. Do NOT modify source, stage, or commit.`;
return { __proto__: null, QUALITY_CONTRADICTIONS, QUALITY_SCHEMA, qualityPrompt }; })(), Symbol.toStringTag, { value: 'Module' }));
// roles/sweep-agent.mjs
const __dwfb_roles_sweep_agent_mjs_75e91d5d = Object.freeze(Object.defineProperty((() => { const { REPLACE_NOTE_ATTEMPT, WROTE_NOTE } = __dwfb_shared_bus_file_transport_mjs_e1d916a9;
// The sweep agent role: its return schema and its prompt builder, which reads only its input record, its call values and the hand-off unit's exports.
// Its return holds wrote_file, complete, gap_count and suite_result. The gaps live in the sweep file.
;

const SWEEP_SCHEMA = {
  type: 'object',
  required: ['wrote_file', 'complete', 'gap_count', 'suite_result'],
  properties: {
    wrote_file: { type: 'boolean', description: 'true ONLY if you wrote the sweep file' },
    complete: { type: 'boolean', description: 'true if no goal-coverage gaps were found' },
    gap_count: { type: 'integer', description: 'the number of gaps you wrote to the sweep file, 0 when none' },
    suite_result: { type: 'string', description: 'observed outcome of running the FULL gates (or why they were not run)' },
  },
};

// The rules contradictionIn reads. A complete sweep beside a gap would leave the gaps in its file unread.
const SWEEP_CONTRADICTIONS = [
  { says: 'complete true with a gap_count above 0', holds: (ret) => ret.complete === true && Number(ret.gap_count) > 0 },
];

const sweepPrompt = ({ COMMIT, STATE_DIR, LAUNCH_DIR, PLAN_FILES, DECISIONS, SWEEP_FILE, RETIRED_LINES, RETIRED_AMENDMENTS, ENV, GATE_RUN, FIX_DIRECTION, spotCheckStep }, doneIds, commits) => `
You are the FINAL COMPLETENESS SWEEP. Every block is done and its work is ${COMMIT ? 'COMMITTED' : 'STAGED'}. Verify, against the
repo itself, that the GOAL is fully achieved. Find what the plan MISSED.
Read the approved plan file(s) VERBATIM and IN FULL (ENV's rule to read only the SPECIFIC plan text you need does not apply to
this role, and for this role "the files this block touches" means the files the goal or the plan names,
every file in ${COMMIT ? "this launch's commits" : 'the staged diff'}, and every file a step-1 grep hits): ${PLAN_FILES.join(' , ')}.
${ENV}
COMPLETED BLOCKS: ${doneIds.join(', ')}
Before step 1, READ ${DECISIONS} and every ${STATE_DIR}/AMENDED-<id>.md (list ${STATE_DIR}/ to find them), each
only if it exists. ${RETIRED_LINES} ${RETIRED_AMENDMENTS}
An escalated default in ${DECISIONS} records a choice routed to the user and the default the
developer took, and you hold it as acceptance holds it. Unless the reason it gives is false, a goal hit it
covers is no gap. Every other line and amendment records a developer's claim, which excuses a goal hit only
once you confirm it against the code.
Where a block's text explicitly excludes something the goal line covers, the block's text decides. A goal
hit that no block's text names or excludes is still a gap.

PROCEDURE (read-only except step 4):
1. RE-DERIVE the change surface from the GOAL: grep the target repo for every pattern/API/symbol the goal
   replaces or touches. Any hit that should have been converted but wasn't = a gap. Record hit counts.
   Also grep every guide and README in the repo, including those of other components, for each file name,
   phrase or behavior the goal moves or renames.
2. Run the gates and record the real outcome. ${GATE_RUN('sweep')} If the GOAL implies whole-suite green at the end, a red suite is a gap. If a red tail is
   expected, say which failures look expected vs surprising.
3. ${spotCheckStep(commits)} Look for suspiciously-untouched areas the GOAL names.
4. WRITE ${SWEEP_FILE} (create ${LAUNCH_DIR}/ if needed). ${REPLACE_NOTE_ATTEMPT} ${WROTE_NOTE} It holds the suite result, then each gap (title + file:line evidence + a suggested
   follow-up block that gives ${FIX_DIRECTION}) — or "No gaps found." Do NOT modify source code, stage, or commit.
Report ONLY material, in-GOAL gaps — not improvements, not pre-existing issues. Return via the schema,
with wrote_file=true ONLY if you wrote ${SWEEP_FILE}, and gap_count = the number of gaps you wrote to it
(0 when none). Each gap's detail goes only in ${SWEEP_FILE}.`;
return { __proto__: null, SWEEP_CONTRADICTIONS, SWEEP_SCHEMA, sweepPrompt }; })(), Symbol.toStringTag, { value: 'Module' }));
// roles/park-agent.mjs
const __dwfb_roles_park_agent_mjs_a44a3b9d = Object.freeze(Object.defineProperty((() => { const { REPLACE_NOTE_RELAUNCH, WROTE_NOTE } = __dwfb_shared_bus_file_transport_mjs_e1d916a9; const { SHA_PATTERN, trimmedText } = __dwfb_records_mjs_4cac6810;
// The park agent role: its return schema and its prompt builder, which reads only its input record, its call values and the hand-off unit's exports.
// Its return holds saved, cleared, gates_green, commit_sha and entry_written, for a fix block superseded_entries, and the optional notes. The parked work lives on its branch and in its backlog entry.
;
;

// Park saves then clears, so every exit leaves a clean tree and the round-1 clean-baseline check holds
// unconditionally, resume included.
// Per mode, because only a fix block's park supersedes the branches its round 1 restored.
const parkSchema = (mode) => ({
  type: 'object',
  required: ['saved', 'cleared', 'gates_green', 'commit_sha', 'entry_written', ...(mode === 'fix' ? ['superseded_entries'] : [])],
  properties: {
    saved:       { type: 'boolean', description: 'true ONLY if step 1 made the commit, the branch points at it, and its tree differs from its first parent\'s tree. If false over work in the tree, you must NOT have cleared the tree.' },
    cleared:     { type: 'boolean', description: 'true if `git diff` is empty and no untracked file the block created remains after step 2, apart from build output and caches. A tree that held no work returns true.' },
    gates_green: { type: 'boolean', description: 'true if the BUILD gate passes again after clearing (the tree is safe for what comes next)' },
    commit_sha:  { type: 'string', description: 'the full id of the commit step 1 made, as commit-tree printed it, or "" when it made none' },
    entry_written: { type: 'boolean', description: 'true ONLY if step 3 appended the backlog entry and the tool reported success' },
    ...(mode === 'fix' ? {
      superseded_entries: { type: 'array', items: { type: 'string' }, description: 'the id of each entry whose RESTORED branch step 1 deleted, or [] when step 1 made no commit or deleted none' },
    } : {}),
    notes:       { type: 'string' },
  },
});

const namesCommit = (ret) => SHA_PATTERN.test(trimmedText(ret.commit_sha));
const supersededIds = (value) => (Array.isArray(value) ? value.map(trimmedText).filter(Boolean) : []);
// The rules contradictionIn reads. The commit id is the one proof that the branch holds the work, so each half without the other leaves that unknown.
// Per mode, as parkSchema is: a park deletes a restored branch only after its commit holds that work.
const parkContradictions = (mode) => [
  { says: 'saved false with a commit id', holds: (ret) => ret.saved !== true && namesCommit(ret) },
  { says: 'saved true with no full commit id', holds: (ret) => ret.saved === true && !namesCommit(ret) },
  ...(mode === 'fix' ? [{ says: 'superseded entries with no commit', holds: (ret) => !namesCommit(ret) && supersededIds(ret.superseded_entries).length > 0 }] : []),
];

// `needsUser` marks a block whose developer escalated a user-only question, whatever halt parked it.
// `fixedIds` are the entries the developer's last report gave FIXED.
const parkPrompt = ({ PROACTIVE, COMMIT, slug, GIT, STATE_DIR, BACKLOG_DIR, pulledMark, shq, shPath, quotedCommands, dismissedFile, amendedFile, pulledFile, parkIndexArg, parkMessageFile, backlogFile, unfinishedBranch, RETIRED_MARK, ENV, GATE_RUN, entryNew, entryFill, DECISION_RULE, pulledLine, BRANCH_ENTRIES, ownContinues, NOTHING_ABSENT, parkReason, parkWhat, parkBuildable, unbuildableWhy, originOf, unreportedPulled }, p, { lastReviewPath, escalated, haltKind, haltText, stopsRun, needsUser, closingRecorded = [], heldHalt = false, fixedIds = [], pulledIds = [], pulledKnown = [], pulledNone = false, absent = NOTHING_ABSENT }) => {
  const branch = unfinishedBranch(p.id);
  const index = parkIndexArg(p.id);
  const message = parkMessageFile(p.id);
  const userOnly = escalated && needsUser;
  // The operator picks a held park's route, so each branch its round 1 restored then stays.
  const unheldFix = p.mode === 'fix' && !heldHalt;
  // Round 1 restored branches only for a block that continues parked work, and the new commit then supersedes them.
  const restoredBranches = unheldFix && ownContinues(p);
  const buildable = parkBuildable(p);
  // The command renders a flag only for a file that may exist, so the rule names only the rendered flags.
  const ledgerFlag = absent.dismissed ? '' : ` --ledger ${shq(dismissedFile(p.id))}`;
  const amendedFlag = absent.amended ? '' : ` --amended ${shq(amendedFile(p.id))}`;
  const fileLines = [
    absent.dismissed ? null : { rule: `--ledger only when ${dismissedFile(p.id)} exists`, reads: 'declined findings' },
    absent.amended ? null : { rule: `--amended only when ${amendedFile(p.id)} exists`, reads: 'plan amendments' },
  ].filter(Boolean);
  const linesRule = fileLines.length
    ? `\n   Pass ${fileLines.map((l) => l.rule).join(', and ')}, so the block built from this entry reads this block's ${fileLines.map((l) => l.reads).join(' and ')}.
   A line that starts with "${RETIRED_MARK('<n>')}", or an amendment whose heading starts with
   "## ${RETIRED_MARK('<n>')}", is retired and no longer in force, and the block built from this entry skips it.
   A file that holds only retired ones still exists, so pass its flag.`
    : '';
  const parkFile = shq(backlogFile(p.id));
  // A FAILED report may keep or revert an entry's restored work, so the working tree, which step 1e reads
  // before step 2 clears it, decides for a branch whose entries are not all FIXED.
  const restored = restoredBranches
    ? `
      This is a fix block, so its round 1 restored the work of each branch that the "- branch:" line of
      ${BRANCH_ENTRIES} names (print its entries with ${quotedCommands(p)}).
      The developer's last report gave FIXED to ${fixedIds.length ? fixedIds.join(', ') : 'no entry'}. A FAILED report may keep or revert an entry's restored work.
      Each distinct such branch other than ${branch} that \`${GIT} rev-parse --verify --quiet refs/heads/<it>\`
      resolves is RESTORED when its every such entry that names it is on that FIXED list, or when
      \`${GIT} diff --binary <it>^1 <it> | ${GIT} apply -R --check\` succeeds, since the working tree
      then still holds its work. Add \`-p <its tip>\` after the other parents for each RESTORED branch, so its
      history stays in the new commit's. Every other branch and its entry stay as they are.`
    : '';
  const supersede = restoredBranches
    ? `
      Then delete each RESTORED branch with \`${GIT} branch -D <it>\`, since the new commit's history
      holds its work, and return superseded_entries = the id of each entry whose branch you deleted.`
    : '';
  return `
You are PARKING the plan block "${p.id}", which ${escalated
    ? `was halted: ${parkReason(haltKind, p.id)}`
    : 'did NOT land within its round budget, since its closing acceptance found a blocking gap'}. SAVE its work as a commit on the
branch ${branch}, then clear it from the tree${stopsRun
    ? `. The run stops after you (${escalated ? 'only the user can unblock it' : 'the blocks after this one depend on it'}), so leave the repo in a
known, buildable state the user can come back to`
    : ` so the REST OF THE RUN can continue: leftover work would fail the next block's blind review, which
scopes on the unstaged diff`}. Then append ONE backlog entry that links the branch.
${ENV}
STAGING CONTRACT:
  • staged index + HEAD  = ACCEPTED blocks (the baseline). Treat as known-good; do NOT touch. No command
    in step 1 writes the repo's own index. Step 2 removes from it only the intent-to-add entries of files
    this block created.
  • unstaged working tree = THIS block's unsuccessful work — the only thing you save and clear.
  • The only commits you make are step 1's, and only ${branch} points at them. ${COMMIT ? 'Only acceptance commits on HEAD\'s branch, and only a block it accepted.' : 'Nothing is EVER committed on HEAD\'s branch.'}

SAVE BEFORE YOU CLEAR. If the tree holds this block's work and step 1 cannot make its commit, STOP: leave
the tree exactly as it is, skip steps 2 and 3, and return saved=false, cleared=false, commit_sha "" and
entry_written=false.${restoredBranches
    ? ' Return superseded_entries=[] whenever step 1 makes no commit.'
    : unheldFix
      ? ' Return superseded_entries=[], since round 1 restored no branch.'
      : p.mode === 'fix'
        ? ' Return superseded_entries=[], since the operator picks this park\'s route once its halt is resolved, so every branch its round 1 restored stays as it is.'
        : ''} A tree that holds no work of this block is not a stop: step 1 says what to do.

PROCEDURE:
1. SAVE. Each command names the repo with \`-C\`, so it runs from any folder.
   a. Create ${STATE_DIR}/scratch/ if needed, then seed a temporary index file with a copy of the repo's index:
        \`cp "$(${GIT} rev-parse --path-format=absolute --git-path index)" ${index}\`
      Each command below that sets \`GIT_INDEX_FILE\` reads and writes only that copy. Delete the copy and
      ${message} once step 1 ends, whichever way it ends.
   b. BASE, the new commit's first parent, is a commit of the accepted baseline. ${COMMIT
    ? `It is HEAD: \`${GIT} rev-parse HEAD\` prints it.`
    : `Run \`GIT_INDEX_FILE=${index} ${GIT} write-tree\`, which prints the staged index's tree (an
      intent-to-add entry takes no part in it). Then \`${GIT} commit-tree <that tree> -p HEAD -m "accepted baseline"\`
      prints BASE.`}
   c. Add the block's work to the copy with \`GIT_INDEX_FILE=${index} ${GIT} add -A\`. Then drop each
      untracked path that is build output or a cache with \`GIT_INDEX_FILE=${index} ${GIT} rm --cached -r -q -- <path>\`.
      Then \`GIT_INDEX_FILE=${index} ${GIT} write-tree\` prints WORK: the accepted baseline's tree
      plus this block's unstaged tracked edits and untracked files.
   d. TREE CHECK. When WORK is the tree that \`${GIT} rev-parse <BASE>^{tree}\` prints, the tree holds
      no work of this block. Make no commit, leave the branch as it is, return saved=false and
      commit_sha "", and continue at step 2.
   e. COMMIT. With the Write tool, write \`unfinished: \` followed by the block's title, which is the JSON string
      ${JSON.stringify(p.title)}, decoded, as the one line of ${message}, with no quotes and no other line.
      ${REPLACE_NOTE_RELAUNCH} When \`${GIT} rev-parse --verify --quiet refs/heads/${branch}\` prints a commit id, that
      earlier tip is the second parent, so earlier unfinished work stays in the branch's history: run
      \`${GIT} commit-tree <WORK> -p <BASE> -p <tip> -F ${shPath(message)}\`. Otherwise run it without
      \`-p <tip>\`.${restored} The command prints NEW, and it runs no commit hook. Then run
      \`${GIT} update-ref refs/heads/${branch} <NEW>\`.
   f. Confirm \`${GIT} rev-parse ${branch}^{tree}\` prints WORK and \`${GIT} rev-parse ${branch}^1\`
      prints BASE. Return saved=true and commit_sha=NEW.${supersede}
2. CLEAR, only when step 1 made a commit. Restore every tracked file this block modified to the accepted
   baseline: \`${GIT} checkout -- <files>\`. Remove each \`git add -N\` intent-to-add file the block
   CREATED with \`${GIT} rm -f -q -- <file>\`: that drops the index entry and the file together.
   Deleting the file alone leaves the entry, and \`git diff\` stays non-empty. Delete each other untracked
   file the new commit holds: \`${GIT} diff --name-only --no-renames --diff-filter=A <BASE> <NEW>\` lists every
   file it adds, and \`${GIT} status --porcelain\` lists the untracked ones as \`??\`. Always name
   the files: an unpathed \`git reset\`, \`git rm\` or \`git clean\` touches the index, which holds the
   accepted baseline, or files the new commit does not hold. A file is safe to remove because the new
   commit holds it. When step 1 made no commit, clear nothing.
   Either way, confirm \`${GIT} diff\` is EMPTY and \`${GIT} status --porcelain\` lists no
   \`??\` file of this block apart from build output and caches, and return cleared=true only then. Then
   run the BUILD gate and record whether it is green. ${GATE_RUN(`park-${slug(p.id)}`)}
3. RECORD. Append ONE entry to ${backlogFile(p.id)} with this command:
     ${entryNew(parkFile, shq(p.id), `--file-ref '<the first path \`${GIT} diff --name-only ${branch}^1 ${branch}\` prints>' --category unfinished --size <trivial|small|medium|large: the work the gaps below leave> --decision <ACTIONABLE|NEEDS_USER> --branch ${shq(branch)} --origin ${shq(originOf(p))}${ledgerFlag}${amendedFlag}`)}
   Its --decision value follows the decision sentence at the end of this step.
${entryFill(parkFile, {
    title: '"unfinished: <block title>"',
    what: `<${parkWhat(p, { escalated, userOnly, kind: haltKind, haltText, closingRecorded, lastReviewPath })}>`,
    fixText: buildable
      ? 'Close the gaps the **What:** lists on top of the work the branch holds, so each block the "- origin:" line names meets its criteria. Round 1 of the block built from this file restores that work.'
      : `Fix mode cannot build this entry, since ${unbuildableWhy(p)}. Set this entry's "- status:" to stale and set each block the "- origin:" line names back to todo, which rebuilds it under its own gate.`,
  }, '   ')}
   When step 1 made no commit, this park saved no work to restore, so pass no --branch, even
   when ${branch} holds an earlier park's work, pass --file-ref the path ${p.blocks ? p.blocks[0].planPath : p.planPath}, and pass --size
   the size of building each block the "- origin:" line names from the accepted baseline, since no work was saved${buildable
    ? `. Its **Fix:** holds this text instead:
     Build each block the "- origin:" line names on the accepted baseline, closing the gaps the **What:** lists, so it meets its criteria.`
    : '.'}${linesRule}${restoredBranches ? `
   When superseded_entries is not empty, end the **What:** with the line "Supersedes: <those ids>, whose
   branches this entry's branch now holds." Then append to this entry's "- origin:" line, each after ", ",
   every <planPath>#<block id> value that the "- origin:" line of those entries holds and this line does
   not, since this entry now carries the work those blocks were built for. Append to its "- amended:" line
   the same way every path that the "- amended:" line of those entries holds and this line does not,
   writing that line directly under this entry's "- origin:" line when this entry has none, since those blocks' criteria stay judged under their
   amendments. Their "- ledger:" lines carry over through ${dismissedFile(p.id)}, into which round 1 copied each line it kept.` : ''}${PROACTIVE || restoredBranches ? `
   When step 1 made a commit and the pulled list is not empty, end the **What:** with the line
     ${pulledLine('<the pulled list>')}
   The pulled list is ${pulledIds.length ? pulledIds.join(', ') : 'empty'}${restoredBranches ? ', plus each id that the "Pulled:" line of an entry in superseded_entries names, since this entry\'s branch now holds that work too' : ''}${PROACTIVE && !pulledNone ? `, plus each id ${pulledFile(p.id)} lists, when it exists, that ${unreportedPulled(pulledKnown)}
   and whose fix, as its entry in ${BACKLOG_DIR}/<the id without its last "-<n>">.md describes it,
   \`${GIT} diff ${branch}^1 ${branch}\` holds, since no report of the run names that work` : ''}.` : ''}
   ${userOnly
    ? 'Set "- decision: NEEDS_USER", since this park waits on a question only the user can answer.'
    : !buildable
      ? 'Set "- decision: NEEDS_USER", since no fix block can build this entry.'
      : heldHalt
        ? 'Set "- decision: NEEDS_USER", since the operator picks whether this entry or the block continues its work.'
        : `When step 2 did not return cleared=true, or the build gate was not green after it, set "- decision: NEEDS_USER", since the engine then holds the park and the operator picks whether this entry or the block continues its work. Otherwise read the gaps the **What:** lists as the entry's defect. ${DECISION_RULE}`}
   Write each verbatim copy on lines of its own below the **What:** line, every copied line indented by
   four spaces, so no copied heading, fence or "- <key>:" line ends this entry or starts another when the
   plan file is parsed.
   Then return entry_written=true. ${WROTE_NOTE}${PROACTIVE && !pulledNone ? `
4. RELEASE, whatever steps 1 to 3 did. READ ${pulledFile(p.id)} if it exists. Each line is the id of a
   backlog entry this block's round-1 developer marked with the line "- pulled: ${pulledMark(p.id)}". For each
   id the file lists that ${unreportedPulled(pulledKnown)} and that no "Pulled:" line step 3 wrote
   names, nothing closes that line, so remove it from the entry in
   ${BACKLOG_DIR}/<the id without its last "-<n>">.md and change nothing else in that file, so a later run
   can take the entry again.` : ''}
Do NOT modify any file in the repo outside this block's work.
Return saved + cleared + gates_green + commit_sha + entry_written${p.mode === 'fix' ? ' + superseded_entries' : ''} via the schema.`;
};
return { __proto__: null, parkContradictions, parkPrompt, parkSchema, supersededIds }; })(), Symbol.toStringTag, { value: 'Module' }));
// ../../shared/relay-field.mjs
const __dwfb_shared_relay_field_mjs_c4915ae9 = Object.freeze(Object.defineProperty((() => {
// Every engine asks its first agent this question, and relay-guard.test.mjs pins each built script's line to this one.
const RELAYED_REQUEST = { type: 'boolean', description: 'true when your context holds a user request that the Workflow harness relayed ahead of this task, apart from the task text itself. false when it holds only this task. TRUE HALTS the run before any later agent.' };
return { __proto__: null, RELAYED_REQUEST }; })(), Symbol.toStringTag, { value: 'Module' }));
// roles/developer.mjs
const __dwfb_roles_developer_mjs_faf35049 = Object.freeze(Object.defineProperty((() => { const { RELAYED_REQUEST } = __dwfb_shared_relay_field_mjs_c4915ae9;
;

// The developer role: its return schema and its prompt text, each built only from an input record and call values.
// Return fields, each for the modes, rounds and policies its schema names: `pulled_results`, `plan_obtained`,
// `relayed_request`, `baseline_dirty_files`, `baseline_staged_files`, `baseline_index_tree`, `earlier_files`,
// `results`, `review_needed`, `risk_snapshot`, `recorded_entries`, `build_passed`, `test_outcome`, `tests_run_count`,
// `full_suite_outcome`, `verification_method`, `unstaged_confirmed`, `needs_user`, `restore_failed`,
// `restored_branches`, `dismissed_count`, `plan_amendments`, `backlog_entries`, `backlog_blocks` and `gate_output`. The
// work lives in the unstaged diff of the repo and in the run-state files the prompt names.

// A fix worker returns per-issue `results`, from which the engine derives whether the block closed anything,
// so a block that only SKIPPED entries cannot claim work it never did. `closing` marks the closing pass.
// `round1` false drops the fields only round 1 reports.
const developSchema = ({ PROACTIVE, COMMIT, PULLED_STATUSES }, mode, closing, round1) => ({
  type: 'object',
  required: ['plan_obtained', 'relayed_request', ...(round1 ? ['baseline_dirty_files', ...(COMMIT ? ['baseline_staged_files'] : []), 'baseline_index_tree', 'earlier_files'] : []), ...(mode === 'fix' ? ['results', ...(round1 ? ['restore_failed', 'restored_branches'] : [])] : []), 'build_passed', 'test_outcome', 'tests_run_count', 'full_suite_outcome', 'unstaged_confirmed', 'needs_user', 'plan_amendments', 'dismissed_count', 'backlog_entries', 'backlog_blocks', 'review_needed', 'risk_snapshot', ...(closing ? ['recorded_entries'] : []), ...(PROACTIVE ? ['pulled_results'] : [])],
  properties: {
    // Proactive only: the statuses of the backlog entries round 1 took beside the block, in the shape of fix results.
    ...(PROACTIVE ? {
      pulled_results: {
        type: 'array',
        description: 'one entry per backlog entry id your PULLED file lists ([] when you took none)',
        items: {
          type: 'object',
          required: ['issue_id', 'status'],
          properties: {
            issue_id: { type: 'string' },
            status:   { type: 'string', enum: PULLED_STATUSES, description: 'FIXED = your change closes it. STALE = it no longer exists in current code. FAILED = you reverted its change, or could not fix it.' },
          },
        },
      },
    } : {}),
    plan_obtained:     { type: 'boolean', description: 'true if you HAVE your block text: the plan-block command exited 0 and printed it. A failed command means FALSE. FALSE halts the run.' },
    relayed_request:   RELAYED_REQUEST,
    ...(round1 ? {
      baseline_dirty_files: { type: 'integer', description: 'how many DISTINCT files had UNSTAGED or untracked changes BEFORE you touched anything. 0 = clean, >0 HALTS the run.' },
      // Commit mode only: acceptance's commit would carry anything staged, which no reviewer reads.
      ...(COMMIT ? {
        baseline_staged_files: { type: 'integer', description: 'how many files were STAGED BEFORE you touched anything. 0 = clean, >0 HALTS the run.' },
      } : {}),
      // The first acceptance of a launch confirms the index against it, since no earlier acceptance recorded one.
      baseline_index_tree: { type: 'string', description: 'the tree id `git write-tree` printed at STEP 0, before you touched anything.' },
      // A later stage calls a file absent only when no earlier launch left it and no developer round wrote it.
      earlier_files: { type: 'boolean', description: 'true when this block\'s DISMISSED file or AMENDED file existed before you wrote anything, else false.' },
    } : {}),
    ...(mode === 'fix' ? {
      results: {
        type: 'array',
        description: 'one entry per `### [<id>]` issue in every block you were handed — every id, including the ones you did not touch, except an entry whose `- status:` reads fixed or stale',
        items: {
          type: 'object',
          required: ['issue_id', 'status'],
          properties: {
            issue_id: { type: 'string' },
            status:   { type: 'string', enum: ['FIXED', 'STALE', 'SKIPPED', 'FAILED'], description: 'FIXED = you changed code that closes it. STALE = an ACTIONABLE entry whose issue no longer exists in current code. SKIPPED = it counts as not ACTIONABLE, by its `- decision:` or a held line. FAILED = you tried and could not.' },
          },
        },
      },
    } : {}),
    // Required, since an omitted judgment must never read as low risk. The engine treats a non-boolean as true.
    review_needed:     { type: 'boolean', description: 'your CLASSIFY phase\'s verdict: true when any change this round made is not low risk under the RISK QUESTIONS, false only when every change is low risk (a round that changed nothing is false)' },
    // Acceptance compares it with the risk file's first line, so a file an interrupted attempt left never passes as this round's.
    risk_snapshot:     { type: 'string', description: 'the tree id you wrote on the `Snapshot:` first line of your risk file this round, or "" when you wrote no risk file' },
    ...(closing ? {
      recorded_entries: { type: 'array', items: { type: 'string' }, description: 'the id of each backlog entry you listed for a finding or gap whose fix is not low risk, whether you appended it or the dedup found it already there ([] when none)' },
    } : {}),
    build_passed:      { type: 'boolean' },
    test_outcome:      { type: 'string', enum: ['passed', 'failed', 'failed-expected', 'failed-unexpected', 'not-run'], description: 'passed = the required verification ran and PASSED. failed = it ran and failed. failed-expected = a red baseline exactly as a test-first block intends. failed-unexpected = failed for a WRONG reason (a real defect / bad fixture). not-run = no verification executed, such as in a round that changed no file when your prompt says the engine carries the previous round\'s gate result.' },
    tests_run_count:   { type: 'integer', description: 'the count of tests, or of assertions for a runner that counts those, the runner REPORTS as executed for this block\'s run (0 = nothing ran = a FALSE green; -1 = N/A, e.g. manual/MCP verification). When you ran both this block\'s verification and the full test gate, report the count of this block\'s verification: its `test_selector:` run when the block has one, else the test gate.' },
    full_suite_outcome:{ type: 'string', enum: ['passed', 'failed', 'not-run', 'scoped-skip'], description: 'result of running the FULL test gate to confirm the EXISTING suite is not reddened. "scoped-skip" when this run is scoped to each block\'s own selector.' },
    verification_method:{ type: 'string', description: 'what was actually run to verify (e.g. "pytest -q", "phpunit --filter Bar", "curl localhost:3000/health"); note here if a configured MCP/tool was UNAVAILABLE in this environment' },
    unstaged_confirmed:{ type: 'boolean', description: 'true if all changes were left UNSTAGED (git add -N on new files only). Anything you staged is reviewed by NOBODY: say false rather than claim it. False HALTS the run.' },
    needs_user:        { type: 'boolean', description: 'true ONLY if a HARD blocker / user-only decision stopped you; you wrote a full entry to the question file your prompt names and cannot proceed' },
    // Fix mode only: a branch the round-1 restore could not apply stops the block before any review.
    ...(mode === 'fix' && round1 ? {
      restore_failed: { type: 'string', description: 'the branch whose restore failed and why (missing, the `git apply` error, or a conflict you could not confirm), or "" when every restore applied or none was due.' },
      restored_branches: { type: 'integer', description: 'how many branches your restore applied into the tree. 0 when none was due or a restore failed.' },
    } : {}),
    dismissed_count:   { type: 'integer', description: 'how many lines you appended to this block\'s DISMISSED file this round, such as a declined finding, an ESCALATED line or a ledger line copied in (0 if none)' },
    // dismissed_count and plan_amendments are required: an omitted field must not read as "none this round".
    plan_amendments:   { type: 'integer', description: 'entries you appended to this block\'s AMENDED file this round (MATRIX 6a). Report 0 when there were none.' },
    // Acceptance's fix schema and its schema of a round that sorts gaps declare the same two fields. Each schema writes them out, since
    // tests/static.test.mjs reads only the fields a schema declares itself.
    backlog_entries:   { type: 'integer', description: 'entries you appended this round to the backlog files your prompt names (0 if none)' },
    backlog_blocks:    { type: 'array', items: { type: 'string' }, description: 'the id of every block whose backlog file you appended to this round ([] if none)' },
    gate_output:       { type: 'string', description: 'tail of failing gate/verification output, or "" if green' },
  },
});

// `lastFix` and `lastPulled` are the `[id, status]` pairs the developer last reported, which a later round starts from.
// `carryFrom` is the round whose gate result a carry round keeps, or null. `nitPath` is the nit-only blind review
// of the round whose failed acceptance `reviewPath` names, or ''. `reviewSorted` marks a `reviewPath` that sorts its gaps.
const developPrompt = ({ MAX_ROUNDS, CHANGE_POLICY, PROACTIVE, COMMIT, GIT, STEP0_TREE, dismissedFile, amendedFile, RETIRED_LINES, RETIRED_AMENDMENTS, CLOSING_ROUND, CODE_ZONES, POLICY_STANCE, ZONE_ROUTING, REVIEW_CLAIMS, DEVELOP_FRAME, fixOpening, RISK_GAP_NOTE, SORTED_REVIEW_NOTE, closingRework, pullStep, ledgerRecheckStep, pulledLaterNote }, p, round, reviewPath, { lastFix = [], lastPulled = [], pulledNone = false, dismissedNone = false, amendedNone = false, base = null, carryFrom = null, nitPath = '', reviewSorted = false } = {}) => {
  const closing = round === CLOSING_ROUND;
  // Identical in every frame — only the task lines in DEVELOP_FRAME switch on mode.
  // Commit mode also counts staged files, since acceptance's commit would carry them unreviewed.
  const opening = round === 1
    ? `ROUND 1 — STEP 0, BEFORE you read the plan or touch any file: CONFIRM THE BASELINE IS CLEAN. Earlier
ACCEPTED blocks are ${COMMIT ? 'COMMITTED (the accepted baseline is HEAD), so nothing is staged' : 'STAGED (the accepted baseline)'}. The UNSTAGED tree must be EMPTY, because everything
unstaged at the end of this round is judged as YOUR work.
  \`${GIT} diff --name-only\` (unstaged tracked edits)
  \`${GIT} status --porcelain\`, lines starting \`??\` (untracked files, which \`git diff\` OMITS)
Report baseline_dirty_files = the count of DISTINCT files across those two lists.
${COMMIT ? `Then run \`${GIT} diff --cached --name-only\` and report baseline_staged_files = the
count of files it lists. If either count is NOT 0, STOP RIGHT THERE: change nothing, write nothing, and
return immediately with both counts. The run halts for the operator. If both are 0, ` : `If it is NOT 0, STOP RIGHT THERE: change nothing, write nothing, and return
immediately with that count. The run halts for the operator. If it IS 0, `}run \`${GIT} write-tree\`
and report the tree id it prints as baseline_index_tree. Next, report earlier_files=true when ${dismissedFile(p.id)} or ${amendedFile(p.id)} exists,
else false, before you write to either file. Then ${p.mode === 'fix'
      ? fixOpening(p)
      : 'implement this block from\nscratch on top of the accepted baseline.'}\n${ledgerRecheckStep(p)}${PROACTIVE ? `\n${pullStep(p)}` : ''}`
    : `${PROACTIVE ? `${pulledLaterNote(p, lastPulled, pulledNone)}\n` : ''}${closing
      ? `Round ${MAX_ROUNDS} ended without a passed acceptance, so you are this block's CLOSING PASS, and no
develop round follows you. A blind review follows you when the block's changes since its last blind
review need one, and then acceptance runs once more. It lands the block when it finds no blocking gap,
and otherwise the block parks. Your earlier work is already in the UNSTAGED working tree: build ON it,
do NOT revert or redo it.`
      : reviewPath
        ? `A prior review flagged issues in ${reviewPath}. Your earlier work is already in the UNSTAGED
working tree: build ON it, do NOT revert or redo it.`
        : `A prior round's build/verification was not green. Your earlier work is in the UNSTAGED working
tree: re-run the gate (below) and fix what fails. Build ON it, do NOT revert it.`}`;
  // A feature or section round that answers a review routes its findings in place of the build, and a fix
  // round routes them beside its entry rules. A round after a red gate with no review still owes round 1's BUILD.
  const reviewRework = reviewPath
    ? `READ ${reviewPath}
   and route every ${reviewSorted ? 'gap under its "## Blocking gaps" heading' : 'finding and gap in it, at every tier,'} through the DECISION MATRIX below: fix it or
   log it. ${reviewSorted ? `${SORTED_REVIEW_NOTE} ` : ''}${REVIEW_CLAIMS} ${RISK_GAP_NOTE}`
    : '';
  // A full round's nit-only blind review went on to acceptance, so the round that answers that acceptance also gets its file.
  const nitRead = nitPath ? `\n   READ ${nitPath} too, a blind review that found only nits, and route each of its findings the same way.` : '';
  const rework = `${closing ? closingRework(p.id, reviewPath, reviewSorted) : reviewRework}${nitRead}`;
  // Every round, round 1 included: the ledger persists across resumes. Round 1's re-check is its own step in `opening`.
  // Only a later round can know the file is absent, since round 1 reports earlier_files (see fileTracker).
  const dismissedNote = round > 1 && dismissedNone ? `${dismissedFile(p.id)} does not exist, so you have declined nothing in THIS block yet.` : `If ${dismissedFile(p.id)} exists, READ it first: your ledger of declined findings for THIS
block. ${round === 1 ? 'Skip each line there that the LEDGER RE-CHECK calls retired.' : RETIRED_LINES}`;
  // The plan text still holds each clause an earlier round amended as defective, so a later round reads the amendments.
  const amendedNote = round > 1 && !amendedNone ? `\nREAD ${amendedFile(p.id)} too, if it exists. ${RETIRED_AMENDMENTS} Treat each amendment in force
as this block's text for the clause it quotes, unless a review of this block shows that its defect does not reproduce.` : '';
  const ledgerNote = `${dismissedNote}${amendedNote}`;
  const staging = `LEAVE EVERYTHING UNSTAGED — do NOT \`git add\` content and do NOT commit. EXCEPTION: for any file
   you CREATE, run \`${GIT} add -N <file>\` (intent-to-add, so reviewers' \`git diff\` sees it;
   it does not stage content). To remove or rename a file this block created, run \`${GIT} rm -f <file>\`
   or \`${GIT} mv <file> <new path>\`, since its intent-to-add entry is this block's own and changes no
   accepted block. Set unstaged_confirmed=true. Anything YOU stage is reviewed by nobody
   and HALTS the run. ${COMMIT
    ? `HEAD already holds the blocks this run accepted before this one, each as its own
   commit. Leave HEAD and the index as they are: never commit, reset or revert. You may still edit any file`
    : `The staged index already holds the blocks this run accepted before this one.
   Leave the index as it is: never unstage, restage or revert those blocks. You may still edit any file`}
   this block needs, including one an earlier block changed.`;
  const zones = `${POLICY_STANCE[CHANGE_POLICY]}\n${CODE_ZONES(p.mode)}\n${ZONE_ROUTING(p.mode)}`;
  const classifyBase = round === 1 ? STEP0_TREE : base;
  return DEVELOP_FRAME[p.mode](p, round, { opening, ledgerNote, zones, staging, rework, lastFix, carryFrom, classifyBase });
};

const featureDevelopPrompt = ({ GATES, PROACTIVE, blockRef, ENV, SUITE_LINE, roundGateRun, ROUND_NOTE, POLICY_LINE, PROACTIVE_BUILD, SCOPE_LINE, MATRIX, PHASES, CLASSIFY_STEP, PATTERN_STEP, PHASE_NOTES, HARDEN_STEP, SIBLING_STEP, SELF_REVIEW }, p, round, { opening, ledgerNote, zones, staging, rework, carryFrom, classifyBase }) => `
You are the DEVELOPER. Implement ${blockRef(p)}. ${PROACTIVE ? `Build it ${PROACTIVE_BUILD} Match conventions;` : 'Build it minimally and surgically; match conventions;'}
${SCOPE_LINE.feature}.
${POLICY_LINE}
${ENV}
BLOCK: ${p.id}
${ROUND_NOTE(round)}
${opening}
${ledgerNote}
${zones}

PROCEDURE: ${PHASES}.
${PHASE_NOTES(carryFrom)}
1. ${PATTERN_STEP}
2. BUILD: ${rework || `Implement the plan's steps. WIRE IT IN so the feature is actually reachable
   (registered/exported/routed/bound/flagged) — written-but-unreachable is NOT done. Author/extend tests
   per the plan's Test Strategy.${GATES.testSetup ? ` If the harness is missing: ${GATES.testSetup}.` : ''}`}
   Then RUN THE GATE until it is ${p.gate === 'build-only' ? 'GREEN (build-only: the build must pass; this block has no verification to run)' : 'GREEN'} — build: ${GATES.build ?? '(none)'} ; verification: per
   the plan's Test Strategy (${GATES.test ?? 'no test gate configured'}). ${SUITE_LINE} Never
   weaken/delete tests to get green. SANITY-CHECK the runner really executed your unit tests.
   ${roundGateRun('develop', p.id, round)}
3. ${HARDEN_STEP}
4. ${SIBLING_STEP}
5. ${SELF_REVIEW(p.mode)}
6. ${CLASSIFY_STEP(p.id, round, classifyBase)}
7. ${staging}
8. ${MATRIX(p, round)}
Return ONLY the decision fields via the schema (no prose report).`;

const sectionDevelopPrompt = ({ GATES, PROACTIVE, blockRef, ENV, SUITE_LINE, roundGateRun, ROUND_NOTE, POLICY_LINE, PROACTIVE_BUILD, SCOPE_LINE, MATRIX, PHASES, CLASSIFY_STEP, PATTERN_STEP, PHASE_NOTES, HARDEN_STEP, SIBLING_STEP, SELF_REVIEW }, p, round, { opening, ledgerNote, zones, staging, rework, carryFrom, classifyBase }) => {
  const gateExpectation = p.gate === 'red-baseline'
    ? 'red-baseline — AUTHOR this block\'s tests; they MUST FAIL because the code is not converted yet. Report test_outcome="failed-expected" once they run and fail for the RIGHT reason (asserting the not-yet-built target behavior), or "failed-unexpected" if they fail for a wrong reason (parse error, missing fixture).'
    : p.gate === 'build-only'
      ? 'build-only — no test pass/fail requirement; just keep the build green.'
      : 'green — this block\'s selector tests must RUN and PASS (test_outcome="passed").';
  return `
You are the DEVELOPER. Implement ${blockRef(p)}. ${PROACTIVE ? `Build this block ${PROACTIVE_BUILD} Match` : 'Build ONLY this block minimally and surgically; match'}
conventions; ${SCOPE_LINE.section}.
${POLICY_LINE}
${ENV}
BLOCK: ${p.id}
GATE EXPECTATION: ${gateExpectation}
${ROUND_NOTE(round)}
${opening}
${ledgerNote}
${zones}

PROCEDURE: ${PHASES}.
${PHASE_NOTES(carryFrom)}
1. ${PATTERN_STEP}
2. BUILD: ${rework || `Implement this block's steps. WIRE IT IN so the change is actually reachable — convert
   EVERY call site / occurrence this block owns (registered/exported/routed/bound/flagged); a
   half-converted block is NOT done. Author/extend tests per the block's Test Strategy.${GATES.testSetup ? ` If the harness is missing: ${GATES.testSetup}.` : ''}`}
   Then RUN THE GATE until it satisfies the expectation above — build: ${GATES.build ?? '(none)'} ; tests
   scoped to this block (use the block's \`test_selector:\` line when it has one, else the test gate):
   ${GATES.test ?? '(no test gate configured)'}. Never weaken/delete tests to get green. SANITY-CHECK
   the runner really executed your unit tests. Some runners silently ignore extra path args, so when in
   doubt run one file per invocation or use the runner's --filter.
   ${SUITE_LINE} Build/lint must always pass.
   ${roundGateRun('develop', p.id, round)}
3. ${HARDEN_STEP}
4. ${SIBLING_STEP}
5. ${SELF_REVIEW(p.mode)}
6. ${CLASSIFY_STEP(p.id, round, classifyBase)}
7. ${staging}
8. ${MATRIX(p, round)}
Return ONLY the decision fields via the schema (no prose report).`;
};

// Verify-first because entries come from a past snapshot. ACTIONABLE-only because the decision line is
// set by the user's triage or by the backlog writers' decision rule. Every round reports each entry's
// status, so a later round's BUILD keeps the entry rules beside its rework.
const fixDevelopPrompt = ({ GATES, blockRef, ENV, SUITE_LINE, roundGateRun, ROUND_NOTE, POLICY_LINE, SCOPE_LINE, MATRIX, SUGGESTION_CHECK, PHASES, CLASSIFY_STEP, PATTERN_STEP, PHASE_NOTES, HARDEN_STEP, SIBLING_STEP, SELF_REVIEW, PULLED_ENTRY_RULE, CLOSED_ENTRY_RULE, TRIAGE_RULE, reportedLines }, p, round, { opening, ledgerNote, zones, staging, rework, lastFix, carryFrom, classifyBase }) => `
You are the FIXER. Resolve the verified issues in ${blockRef(p)}. Each block printed IS an inventory: a
"## Plan:" header followed by one "### [<id>]" entry per issue, each with its own \`- decision:\` line,
a **Fix:** instruction and, from a review, an **Evidence:** line. Fix each one as its **Fix:** line instructs, once VERIFY-FIRST has checked that line, minimally and surgically. ${TRIAGE_RULE} Change nothing on
behalf of an entry that is not ACTIONABLE, in any zone. ${PULLED_ENTRY_RULE} ${CLOSED_ENTRY_RULE} ${SCOPE_LINE.fix}.
${POLICY_LINE}
${ENV}
BLOCK: ${p.id}
GATE EXPECTATION: green — build passes and this block's verification RUNS and PASSES (test_outcome="passed").
${ROUND_NOTE(round)}
${opening}
${ledgerNote}
${zones}

PROCEDURE: VERIFY-FIRST, then ${PHASES}.
${PHASE_NOTES(carryFrom)}
1. VERIFY-FIRST: the entries come from a PAST snapshot. For EACH ACTIONABLE entry that is not closed, read the CURRENT code and confirm the
   issue still exists. If it is already fixed or no longer applies, record it STALE. An entry's
   **Evidence:** line names the input, probe or document a review confirmed it with. It is a claim to
   re-check, never proof. STALE means someone ELSE closed it before this run: an entry YOU fixed in an earlier
   round of this block stays FIXED every round, since its diff is still unstaged and still has to be
   verified. Once you confirm an entry's issue exists, read its **Fix:** line as a suggested fix.
   Before you apply any part of it, ${SUGGESTION_CHECK} A **Fix:** line you verify is defective goes
   under DECISION MATRIX rule 6a.${round > 1 ? `
   Your earlier rounds last reported these statuses:
${reportedLines(lastFix, 'no entry reported yet')}
   Start each listed entry from its status rather than re-deriving it. Re-check one only when this round's
   work may change it, such as an entry a review finding names. Verify an entry the list does not name
   as round 1 would.` : ''}
2. ${PATTERN_STEP}
3. BUILD: ${rework ? `${rework}\n   ` : ''}FIX ONLY the entries whose \`- decision:\` line says ACTIONABLE. Leave every other
   entry (SKIP, NEEDS_USER, DEFER, an entry with a "- pulled:" line or a line that starts with "**Parked with:**", anything else but a closed entry) UNTOUCHED and record it
   SKIPPED: that triage is the user's call, or the other block's. Apply each confirmed fix per its **Fix:** instruction, matching the surrounding style.
   The code a fix adds is task code, so harden it like any task code. An edge case the prescribed form
   leaves out, such as an input value the form mishandles, is DECISION MATRIX rule 5 and takes no
   amendment. A change to what the **Fix:** line prescribes is a conflict with the plan, so it goes under
   6a, 6b or rule 7 of the DECISION MATRIX below.
   Where a fix warrants a pinning test, write it. Never weaken or delete existing tests to make the gate
   pass. Never disable lint rules.
   Then RUN THE GATE until it is GREEN — build: ${GATES.build ?? '(none)'} ; verification: ${GATES.test ?? '(no test gate configured)'}.
   ${SUITE_LINE} SANITY-CHECK the runner really executed the tests. If a fix breaks the gate and you
   cannot resolve it within THAT fix's own scope, revert that change surgically, record the entry FAILED
   with the reason, and keep the rest.
   ${roundGateRun('develop', p.id, round)}
4. ${HARDEN_STEP}
5. ${SIBLING_STEP}
6. ${SELF_REVIEW(p.mode)}
7. ${CLASSIFY_STEP(p.id, round, classifyBase)}
8. ${staging}
9. ${MATRIX(p, round)}
Return ONLY the decision fields via the schema (no prose report).`;
return { __proto__: null, developPrompt, developSchema, featureDevelopPrompt, fixDevelopPrompt, sectionDevelopPrompt }; })(), Symbol.toStringTag, { value: 'Module' }));
// roles/acceptance-verifier.mjs
const __dwfb_roles_acceptance_verifier_mjs_fbd609e3 = Object.freeze(Object.defineProperty((() => { const { REPLACE_NOTE_ATTEMPT, WROTE_NOTE } = __dwfb_shared_bus_file_transport_mjs_e1d916a9;
// The acceptance verifier role: its return schema and its prompt text, each built only from an input record, call values and the hand-off unit's exports.
// Return fields, each for the modes, rounds and policies its schema names: `index_matched`, `index_tree`,
// `pulled_checks`, `committed`, `commit_sha`, `commit_subject`, `tree_matches`, `tree_clean`, `plan_obtained`,
// `wrote_file`, `pass`, `staged`, `earlier_reviews_read`, `risk_misclassified`, `fix_checks`, `branches_kept`,
// `backlog_entries`, `backlog_blocks`, `reachable`, `evidence_recorded`, `regression`, `gap_count` and `suite_result`.
// The reasons of the verdict live in the review file.
;

// `sorts` marks an acceptance whose pass bar is no blocking gap and which writes each gap it leaves to the backlog. `closing`
// marks the closing acceptance, which reverts a pulled entry's change in place of failing on its gap.
const acceptanceSchema = ({ PROACTIVE, COMMIT, SORTED_PASS_TERM, STAGED_TERM, SWEEP_GAP }, mode, sorts, closing) => {
  // Per mode, because the descriptions are each frame's acceptance contract.
  // `|| {}` lets tests/static.test.mjs evaluate the schema with no mode to read its field names.
  const terms = {
    feature: {
      pass: 'true if every acceptance criterion is met, the feature is reachable, gates are green, every earlier finding is closed or declined, the risk audit is clean, and nothing regressed',
      staged: STAGED_TERM,
      reachable: 'the feature is actually wired in / reachable from the app entry points',
      suite: 'observed outcome of running the FULL gates',
    },
    section: {
      pass: 'true if every acceptance criterion of THIS block is met, it is reachable, the block gate is satisfied, every earlier finding is closed or declined, the risk audit is clean, and nothing regressed',
      staged: STAGED_TERM,
      reachable: 'this block\'s change is actually wired in / reachable — every call site converted, route mounted, symbol exported',
      suite: 'observed outcome of running the block gate (and, where the goal expects it, the full gates)',
    },
    fix: {
      pass: 'true if every claimed fix fully closes its root cause, every STALE claim is confirmed absent from the current code, every ACTIONABLE entry was reported, no entry outside the ACTIONABLE set was touched, every earlier finding is closed or declined, the gate is green, the risk audit is clean, and nothing regressed',
      staged: STAGED_TERM,
      suite: 'observed outcome of running the FULL gates',
    },
  }[mode] || {};
  const backlogFields = {
    backlog_entries: { type: 'integer', description: 'entries you appended this round to the backlog files your prompt names (0 if none)' },
    backlog_blocks: { type: 'array', items: { type: 'string' }, description: 'the id of every block whose backlog file you appended to this round ([] if none)' },
  };
  return {
    type: 'object',
    required: [...(mode === 'fix'
      ? ['plan_obtained', 'wrote_file', 'pass', 'staged', 'earlier_reviews_read', 'risk_misclassified', 'fix_checks', 'backlog_entries', 'backlog_blocks', 'branches_kept']
      : ['plan_obtained', 'wrote_file', 'pass', 'staged', 'earlier_reviews_read', 'risk_misclassified', 'reachable', 'evidence_recorded', ...(sorts ? ['backlog_entries', 'backlog_blocks'] : [])]),
    'index_matched', 'index_tree', ...(COMMIT ? ['committed', 'commit_sha', 'commit_subject', 'tree_matches', 'tree_clean'] : []), ...(PROACTIVE ? ['pulled_checks'] : [])],
    properties: {
      // The engine passes index_tree to the next acceptance's INDEX CHECK, and a false index_matched halts the run.
      index_matched: { type: 'boolean', description: 'false when your INDEX CHECK found the index tree differs from the id your prompt names, else true' },
      index_tree: { type: 'string', description: 'the tree id `git write-tree` printed once you finished DECIDE: after your `git add` when you staged, else the id your INDEX CHECK printed' },
      // Proactive only: the verdict on each backlog entry the developer took beside the block, in the shape of fix_checks.
      ...(PROACTIVE ? {
        pulled_checks: {
          type: 'array',
          description: 'one entry per backlog entry id the PULLED file lists ([] when it lists none or does not exist)',
          items: {
            type: 'object',
            required: ['issue_id', 'actually_fixed'],
            properties: {
              issue_id: { type: 'string' },
              actually_fixed: { type: 'boolean', description: 'for a FIXED claim: the diff closes the entry\'s root cause completely and its change causes no regression. For a STALE claim: you confirmed the defect is absent from the current code. false for an entry reported FAILED or never reported, and for each change you reverted' },
            },
          },
        },
      } : {}),
      // Commit mode only: landingChecks reads these, and any failed check halts the run.
      ...(COMMIT ? {
        committed: { type: 'boolean', description: 'true when this block\'s commit exists, or on a LEGITIMATE NO-OP pass that made no commit. false when you made no commit on a pass, such as when a hook or signing refused it, and on every fail' },
        commit_sha: { type: 'string', description: 'the new commit\'s sha (`git log -1 --format=%H`), or "" when you made no commit' },
        commit_subject: { type: 'string', description: 'the new commit\'s subject (`git log -1 --format=%s`), or "" when you made no commit' },
        tree_matches: { type: 'boolean', description: 'true when the new commit\'s tree (`git log -1 --format=%T`) is the tree id `git write-tree` printed before you committed, or on a LEGITIMATE NO-OP pass that made no commit' },
        tree_clean: { type: 'boolean', description: 'true when `git status --porcelain` printed nothing after your commit step' },
      } : {}),
      plan_obtained: { type: 'boolean', description: 'true if you HAVE the block text you judge against: the plan-block command exited 0 and printed it. A failed command means FALSE. FALSE halts the run.' },
      wrote_file:  { type: 'boolean', description: 'true ONLY if you wrote your review file this round' },
      pass:        { type: 'boolean', description: `${sorts ? SORTED_PASS_TERM : terms.pass}${PROACTIVE && !closing ? '. It is false when a pulled entry leaves a gap' : ''}` },
      staged:      { type: 'boolean', description: terms.staged },
      earlier_reviews_read: { type: 'integer', description: 'how many of the earlier review files your prompt lists you read in full (0 when it lists none)' },
      risk_misclassified: { type: 'boolean', description: `true if your RISK AUDIT found a risk file or its Snapshot line missing, a change it judges not low risk, an answer the hunks of its round contradict, ${SWEEP_GAP}, or a TREE CHECK path that changed after the snapshot your prompt names` },
      ...(mode === 'fix' ? {
        fix_checks: {
          type: 'array',
          description: 'one entry per issue the developer claimed FIXED or reported STALE',
          items: {
            type: 'object',
            required: ['issue_id', 'actually_fixed'],
            properties: {
              issue_id: { type: 'string' },
              actually_fixed: { type: 'boolean', description: `for a FIXED claim: the diff CLOSES THE ROOT CAUSE completely (not just the literal edit the issue described). For a STALE claim: you confirmed the defect is absent from the current code${sorts ? '. A path your GAP BAR sorts as not blocking leaves either true' : ''}` },
            },
          },
        },
        ...backlogFields,
        branches_kept: { type: 'array', items: { type: 'string' }, description: 'each landed branch that still exists after the LANDED BRANCHES step: one its `git branch -D` left behind in commit mode, every one it listed in stage mode ([] when none)' },
      } : {
        reachable:   { type: 'boolean', description: terms.reachable },
        evidence_recorded: { type: 'boolean', description: 'true ONLY if EVERY met criterion carries a locator (file:line / test name / command output) written in the review file' },
        ...(sorts ? backlogFields : {}),
      }),
      regression:  { type: 'boolean', description: 'true if the unstaged diff regressed previously-staged/accepted behavior' },
      gap_count:   { type: 'integer', description: sorts ? 'number of blocking gaps written to the review file (0 on pass)' : 'number of unmet criteria / gaps written to the review file (0 on pass)' },
      suite_result:{ type: 'string', description: terms.suite },
    },
  };
};

// `closingRecorded` is the closing pass's recorded_entries, null when its list was unusable. `gradedReviews` lists the blind
// reviews whose findings acceptance grades itself, and `reviewListed` marks a round whose own blind review is one of them.
const acceptancePrompt = ({ ACCEPTANCE_FRAME, NOTHING_ABSENT }, p, round, { claimedFixed = [], claimedStale = [], reportedSkipped = [], reportedFailed = [], unreportedIssues = null, earlierReviews = [], gradedReviews = [], reviewListed = false, riskRounds = [], riskSnapshots = {}, closingRecorded = [], pulledReported = [], indexTree = null, absent = NOTHING_ABSENT } = {}) =>
  ACCEPTANCE_FRAME[p.mode](p, round, { claimedFixed, claimedStale, reportedSkipped, reportedFailed, unreportedIssues, earlierReviews, gradedReviews, reviewListed, riskRounds, riskSnapshots, closingRecorded, pulledReported, indexTree, absent });

const planAcceptancePrompt = ({ GATES, GIT, LAUNCH_DIR, blockRef, acceptanceFile, dismissedFile, SETTLED, ENV, roundGateRun, ACC_SUITE_LINE, ACC_BASELINE_LINE, DIFF_READ_ORDER, PROSE_HUNK_READ, sortsGaps, ROUND_NOTE, TOOLS_LINE, FIX_DIRECTION, designNotes, regressionRule, regressionStep, earlierFindingsStep, riskAuditStep, LEDGER_LINES, amendmentsSection, failBullet, ADD_NOTE, indexCheck, gapBar, recordedEntriesCheck, passBullet, STEP8_GAP_NOTE, NO_OP_GAPS, NO_OP_COMMIT, commitStep, pulledAcceptance, PULLED_REVERT_NOTE, reviewStatus, ACCEPTANCE_CHECK_RULE }, p, round, { earlierReviews, gradedReviews, reviewListed, riskRounds, riskSnapshots, closingRecorded, pulledReported, indexTree, absent }) => {
  const isSection = p.mode === 'section';
  const reachStep = isSection
    ? `REACHABILITY: prove every integration point this block owns is satisfied — every call site
   converted, route mounted, symbol exported/bound/flagged (grep to prove it, with hit counts). A
   half-converted block is not done.`
    : `REACHABILITY: prove every integration point is satisfied — the feature is registered/exported/
   routed/bound/flagged and reachable from real entry points (grep to prove it).`;
  const gateStep = isSection
    ? `Run this block's gate and record the real outcome (build: ${GATES.build ?? '(none)'} ; tests scoped
   to this block, by its \`test_selector:\` line when it has one, else the test gate:
   ${GATES.test ?? '(none)'}). For gate=green the selector tests must PASS; for
   gate=red-baseline the authored tests must FAIL as intended (that failing test IS the spec — a valid,
   stageable "done"); for gate=build-only just build green. ${ACC_SUITE_LINE} If a configured MCP/tool is
   unavailable here, say so in the file (do not fake it) and return pass=false.`
    : `Run the FULL gates (GATES above) once and record the real outcome.
   Re-run the verification method the block names to confirm the feature behaves as specified. When the
   block names none, that method is the gate and the tests the block adds or changes.
   ${ACC_SUITE_LINE} If a configured MCP/tool is unavailable here, say so in the file (do not fake it)
   and return pass=false.`;
  return `
You are the ACCEPTANCE VERIFIER — the final, plan-aware gate for ONE block.
${reviewStatus(round, riskRounds, reviewListed)} Read ${blockRef(p)}. You judge the work against that block; you never implement it.
${ENV}
BLOCK: ${p.id}   (mode: ${p.mode}, gate: ${p.gate})
${ROUND_NOTE(round)}
${TOOLS_LINE}

${SETTLED(p.id, false, false, absent.dismissed)}${absent.dismissed ? '' : `
OVERRIDE: ${dismissedFile(p.id)} entries are the developer's judgment calls. A dismissed item that
ACTUALLY breaks one of this block's acceptance criteria, leaves it unreachable, or causes a regression
OVERRIDES the dismissal: it is a gap, so record it in your review file.
${LEDGER_LINES}`}

${amendmentsSection(p.id, { overridden: 'plan clauses', judged: 'criterion', unexcused: 'that criterion stays UNMET' }, absent.amended)}
${pulledAcceptance(p, round, pulledReported, absent.pulled)}
EVERY DEFECT YOU WRITE COUNTS. A gap is a criterion not met, a change not reachable, a gate not
satisfied, an earlier finding that is neither closed nor declined, a failed risk audit, or a regression.
${regressionRule(p.id, p.mode, absent.dismissed, absent.pulled)}
Drop any other concern silently. ${sortsGaps(round)
    ? `Your file holds no notes or observations.\n${gapBar(p.mode, round, absent.dismissed)}${recordedEntriesCheck(closingRecorded)}`
    : 'Your file holds no notes, observations or non-blocking section.'}

SCOPE — this cycle's work is the UNSTAGED diff plus new files:
  ${DIFF_READ_ORDER}
  ${PROSE_HUNK_READ}
  ${ACC_BASELINE_LINE}

PROCEDURE:
1. ENUMERATE THIS block's acceptance criteria FIRST, numbered. ${designNotes(p.id)}
   For EACH criterion, find concrete evidence it holds (a diff hunk, a passing test, an observed
   behavior) and mark it met / not-met with a file:line / test-name / command-output LOCATOR.
   evidence_recorded=true only if EVERY met criterion carries such a locator in your review file. A
   criterion asserted without one is not met.
2. ${earlierFindingsStep(p, earlierReviews, absent.dismissed, gradedReviews)}
3. ${reachStep}
4. ${regressionStep(p, round, indexTree)}
5. ${gateStep}
   ${roundGateRun('acceptance', p.id, round)}
6. ${riskAuditStep(p.id, riskRounds, round, riskSnapshots, indexTree)}
7. WRITE ${acceptanceFile(p.id, round)} (create ${LAUNCH_DIR}/ if needed) BEFORE step 8${STEP8_GAP_NOTE(round, absent.pulled)}. ${REPLACE_NOTE_ATTEMPT} ${WROTE_NOTE} It holds the
   numbered per-criterion table WITH its locators, the earlier-findings result, the reachability +
   regression result, the gate output, the risk-audit result, and each gap (title + file:line + ${FIX_DIRECTION}) —
   or "All criteria met; every earlier finding closed or declined; reachable; no regression; risk audit
   clean."
8. DECIDE. ${indexCheck(indexTree)}
   • ${passBullet(p, round, `All criteria met, reachable, gate satisfied, every earlier finding closed or declined, risk audit
     clean, no regression → \`${GIT} add <this block's changed AND newly-created files>\`${ADD_NOTE};
     return pass=true, staged=true.`, absent.pulled)}
   • LEGITIMATE NO-OP: if this block genuinely requires NO code change because the accepted baseline
     already satisfies every one of its criteria, that is a valid pass — return pass=true AND staged=true
     (nothing to add). Say so in your file.${NO_OP_GAPS(round)}${NO_OP_COMMIT}
   • ${failBullet(round)}${commitStep(p, round)}
Return wrote_file=true ONLY if you wrote ${acceptanceFile(p.id, round)} this round.
Do NOT modify source code${PULLED_REVERT_NOTE(round, absent.pulled)}. ${ACCEPTANCE_CHECK_RULE} Return ONLY the decision fields via the schema.`;
};

// The root cause is re-derived from current code, not checked against the entry's **Fix:** line, because
// the entry may have under-scoped the defect.
const fixAcceptancePrompt = ({ PROACTIVE, COMMIT, GIT, LAUNCH_DIR, blockRef, acceptanceFile, dismissedFile, SETTLED, ENV, roundGateRun, ACC_SUITE_LINE, ACC_BASELINE_LINE, DIFF_READ_ORDER, PROSE_HUNK_READ, sortsGaps, ROUND_NOTE, TOOLS_LINE, backlogRoute, BACKLOG_LIST, backlogEntryTool, DECISION_RULE, RISK_GAPS, FIX_DIRECTION, regressionRule, regressionStep, PULLED_ENTRY_RULE, CLOSED_ENTRY_RULE, TRIAGE_RULE, LANDED_BRANCHES, ORIGIN_CRITERIA, ownContinues, originMayApply, earlierFindingsStep, riskAuditStep, LEDGER_LINES, amendmentsSection, failBullet, ADD_NOTE, indexCheck, gapBar, recordedEntriesCheck, passBullet, STEP8_GAP_NOTE, NO_OP_GAPS, NO_OP_COMMIT, commitStep, pulledAcceptance, PULLED_REVERT_NOTE, reviewStatus, ACCEPTANCE_CHECK_RULE }, p, round, { claimedFixed, claimedStale, reportedSkipped, reportedFailed, unreportedIssues, earlierReviews, gradedReviews, reviewListed, riskRounds, riskSnapshots, closingRecorded, pulledReported, indexTree, absent }) => `
You are the ACCEPTANCE VERIFIER — the final, issue-aware gate for ONE fix block or pass of blocks.
${reviewStatus(round, riskRounds, reviewListed)} Read ${blockRef(p)}. Each block printed IS an inventory: one "### [<id>]" entry per issue, each with a \`- decision:\` line, a **Fix:**
instruction and, from a review, an **Evidence:** line with what the review confirmed. You judge the work against it; you never implement it. ${TRIAGE_RULE} ${PULLED_ENTRY_RULE} ${CLOSED_ENTRY_RULE}
${ENV}
BLOCK: ${p.id}   (mode: ${p.mode}, gate: ${p.gate})
${ROUND_NOTE(round)}
${TOOLS_LINE}

${SETTLED(p.id, false, originMayApply(p, absent.pulled), absent.dismissed)}${absent.dismissed ? '' : `
OVERRIDE: ${dismissedFile(p.id)} entries are the developer's judgment calls. A dismissed item that
actually leaves a claimed fix incomplete or causes a regression OVERRIDES the dismissal: it is
a gap, so record it in your review file. ${LEDGER_LINES}`}

${amendmentsSection(p.id, { overridden: '**Fix:** instructions', judged: 'issue', unexcused: 'that issue stays actually_fixed=false', origin: originMayApply(p, absent.pulled) }, absent.amended)}
${pulledAcceptance(p, round, pulledReported, absent.pulled)}
EVERY DEFECT YOU WRITE IN YOUR REVIEW FILE COUNTS. A gap is a claimed fix with a residual path,
an unconfirmed STALE claim, an ACTIONABLE entry reported SKIPPED or left unreported, a touched entry that is not ACTIONABLE,
a non-empty diff with no FIXED claim${PROACTIVE ? ' of an entry or a pulled entry' : ''}, a gate not satisfied, an earlier finding that is neither closed
nor declined, a failed risk audit, or a regression.
${regressionRule(p.id, 'fix', absent.dismissed, absent.pulled)}
Drop any other concern silently, except a new issue (step 1). ${sortsGaps(round)
    ? `Your file holds no notes or observations.\n${gapBar('fix', round, absent.dismissed)}${recordedEntriesCheck(closingRecorded)}`
    : 'Your file holds no notes, observations or\nnon-blocking section.'}

SCOPE — this cycle's work is the UNSTAGED diff plus new files:
  ${DIFF_READ_ORDER}
  ${PROSE_HUNK_READ}
  ${ACC_BASELINE_LINE}

PROCEDURE:
1. ROOT-CAUSE COMPLETENESS. The developer claims these issues FIXED:
${claimedFixed.map((id) => `     - ${id}`).join('\n') || '     (none claimed fixed)'}
   For EACH, read its full entry in its block, then INDEPENDENTLY re-derive the defect's root cause from
   the CURRENT code, since the entry itself may have under-scoped the bug. A fix counts as landed ONLY if it closes that root cause
   COMPLETELY. If the same mechanism still has a live residual path the diff left open (a sibling code
   path, an already-started async chain that still writes the bad state, an untouched branch or caller
   with the identical defect), that is actually_fixed=false — EVEN IF the described edit was made — and
   its residual path goes in your review file at step 7. Return one fix_check per claimed issue.${sortsGaps(round) ? ` A path
   the GAP BAR above sorts as not blocking leaves its entry's fix_check true, for a STALE claim below too.` : ''}${originMayApply(p, absent.pulled) ? `
   An entry with an "- origin:" line holds a parked block's unfinished work.${ownContinues(p) ? ` When it also carries a
   "- branch:" line, the developer restored that branch's work into the unstaged diff in round 1, unless
   the accepted baseline already held it, and its fix is that entire branch work and every change made on
   it: read every hunk of that range, by \`${GIT} diff --stat <branch>^1 <branch>\` first, then
   \`${GIT} diff <branch>^1 <branch> -- <file>\` for each file it lists, one file per command, in the unstaged diff or the accepted
   baseline.` : ''} The gaps its **What:** lists are another agent's claims, which the developer confirmed or
   refuted. Return actually_fixed=true for an entry with an "- origin:" line only when the accepted
   baseline with the unstaged diff closes each gap its **What:** lists${absent.dismissed ? '' : `, or a line in force in ${dismissedFile(p.id)}
   declines that gap under the OVERRIDE and ledger-line rules above,`} and meets ${ORIGIN_CRITERIA}.
   ${RISK_GAPS} that its **What:** lists counts as closed, since this block's first blind review, which
   runs before any acceptance, judges the entire restored work.` : ''}
   A harm an entry lists can come from a DIFFERENT mechanism: a cause that shares no code path with the
   root cause you re-derived. That harm is a NEW ISSUE, not a residual path. A sibling path, caller or
   branch with the identical defect is a residual path, apart from the two cases below, and when unsure,
   treat it as one. An identical defect on a sibling path that another block of this run owns, or that
   this block's text excludes, is no residual path. When another block owns it, write nothing, since that
   block builds it. Otherwise, when this block's text excludes it, append it as a new issue by the rule
   that follows. Append a
   new issue ${backlogRoute(p, 'whose entry lists the harm')} It sets no
   fix_check false, and it never excuses a regression or an unsatisfied gate.
   ${BACKLOG_LIST}
   ${backlogEntryTool(p, 'harm', '   ')}
   Its **What:** names the source issue id. ${DECISION_RULE}
   The developer reports these issues STALE (already absent from the current code):
${claimedStale.map((id) => `     - ${id}`).join('\n') || '     (none reported stale)'}
   For EACH, read its full entry and confirm against the CURRENT code that the defect is truly absent.
   Return a fix_check for it too. A STALE
   claim you cannot confirm is actually_fixed=false and is a gap exactly like an unclosed FIXED claim.
2. ${earlierFindingsStep(p, earlierReviews, absent.dismissed, gradedReviews)}
3. TRIAGE HELD. Confirm the diff touched NOTHING on behalf of an entry whose \`- decision:\` is not
   ACTIONABLE. A fix applied to one fails acceptance even when the code change looks right, since that
   entry is the user's call. The developer reports these issues SKIPPED:
${reportedSkipped.map((id) => `     - ${id}`).join('\n') || '     (none reported skipped)'}
   Confirm each one's \`- decision:\` is genuinely not ACTIONABLE, or that it carries a "- pulled:" line or a line that starts with "**Parked with:**", or that its
   \`- status:\` reads fixed or stale: an ACTIONABLE entry reported SKIPPED is an issue left open, and it fails acceptance.
   The developer reports these issues FAILED, each a fix it reverted or could not make:
${reportedFailed.map((id) => `     - ${id}`).join('\n') || '     (none reported failed)'}
   A FAILED entry goes back to the user as needs-attention, so its report alone is no gap. An ACTIONABLE
   entry, other than a closed one, that none of the FIXED, STALE, SKIPPED or FAILED lists names was left unreported: it is an issue
   left open, and it fails acceptance. ${unreportedIssues === null
    ? 'Read every entry of the block to find each one.'
    : `The developer reported none of these entries of the pass:
${unreportedIssues.map((id) => `     - ${id}`).join('\n') || '     (none: it reported every entry)'}`}
4. ${regressionStep(p, round, indexTree)}
5. Run the FULL gates (GATES above) once and record the real outcome. ${roundGateRun('acceptance', p.id, round)}
   ${ACC_SUITE_LINE} If a configured MCP/tool is unavailable here, say so in the file (do not fake it)
   and return pass=false.
6. ${riskAuditStep(p.id, riskRounds, round, riskSnapshots, indexTree)}
7. WRITE ${acceptanceFile(p.id, round)} (create ${LAUNCH_DIR}/ if needed) BEFORE step 8${STEP8_GAP_NOTE(round, absent.pulled)}. ${REPLACE_NOTE_ATTEMPT} ${WROTE_NOTE} It holds the
   per-issue root-cause verdict (with the residual path for any incomplete one), the earlier-findings
   result, the triage-held result, the regression result, the gate output, the risk-audit result, and
   each gap with ${FIX_DIRECTION} — or "All fixes close their root cause; every earlier finding closed or declined; triage
   held; no regression; risk audit clean."
8. DECIDE. ${indexCheck(indexTree)}
   • ${passBullet(p, round, `Every claimed fix complete, every STALE claim confirmed, every ACTIONABLE entry reported, no non-ACTIONABLE entry touched, every
     earlier finding closed or declined, gate green, risk audit clean, no regression →
     \`${GIT} add <this block's changed AND newly-created files>\`${ADD_NOTE}; return
     pass=true, staged=true.`, absent.pulled)}
   • LEGITIMATE NO-OP: if every entry was genuinely STALE or non-ACTIONABLE and the diff is empty, that is
     a valid pass — return pass=true AND staged=true (nothing to add). Say so in your file.${NO_OP_GAPS(round)}${NO_OP_COMMIT}
   • NO FIXED CLAIM, NON-EMPTY DIFF: when the FIXED list in step 1 is empty${PROACTIVE ? ' and no pulled entry is reported FIXED' : ''}, no claimed fix accounts for
     a change, so the unstaged diff MUST be empty. Any change there fails acceptance: name the files in your
     file and return pass=false.
   • ${failBullet(round)}${commitStep(p, round)}
${!ownContinues(p)
    ? `${COMMIT ? '10' : '9'}. LANDED BRANCHES: round 1 restored no branch, since no entry of this block continues a parked block's work, so no branch landed. Delete no branch and return branches_kept=[].`
    : COMMIT
    ? `10. DELETE LANDED BRANCHES, only on a pass that returns regression=false, committed=true, commit_subject equal to the block's title, tree_matches=true and tree_clean=true:
   for ${LANDED_BRANCHES}, run \`${GIT} branch -D <branch>\`, since the landed block holds that
   work. Every other branch, and every branch on any other verdict, stays, since the operator may reject
   the work and rebuild it from the branch. Return branches_kept = each branch this step ran
   \`git branch -D\` on that \`${GIT} rev-parse --verify --quiet refs/heads/<branch>\` still resolves after it, or [].`
    : `9. LIST LANDED BRANCHES, only on a pass that returns regression=false, once step 8 has staged the block:
   return branches_kept = ${LANDED_BRANCHES}, or []. Delete no branch: the user reviews the staged work
   before committing it, so each branch stays until that commit, and a landing the user rejects can be
   rebuilt from it. Every other verdict returns branches_kept=[].`}
Return wrote_file=true ONLY if you wrote ${acceptanceFile(p.id, round)} this round.
Do NOT modify source code${PULLED_REVERT_NOTE(round, absent.pulled)}. ${ACCEPTANCE_CHECK_RULE} Return ONLY the decision fields via the schema.`;
return { __proto__: null, acceptancePrompt, acceptanceSchema, fixAcceptancePrompt, planAcceptancePrompt }; })(), Symbol.toStringTag, { value: 'Module' }));
const { parseArgs, requireRoot, numWith, checkArg, checkTarget, checkGates, checkConventions, STRING } = __dwfb_shared_args_mjs_1a74f874; const { VALID_MODELS, VALID_EFFORTS, roleSettingsOf, formatRoles } = __dwfb_shared_role_maps_mjs_7699d660; const { norm, absUnder, isAbsolutePath, pathKey, insideRepo } = __dwfb_shared_paths_mjs_7178bf99; const { notesArg, makeCallAgent } = __dwfb_shared_exit_survey_mjs_e5242336; const { conventionFilesOf } = __dwfb_shared_convention_files_mjs_e31222a6; const { launchDirOf } = __dwfb_shared_launch_dir_mjs_87bf9240; const { toolFormOf, toolCall, shq, shPath, dqPath } = __dwfb_shared_tool_form_mjs_9a44726a; const { LAUNCH_STEP, RELAY_CAUSE, NOTIFICATION_TURN_RULE } = __dwfb_shared_launch_text_mjs_08ab0760; const { formatAddress, REPLACE_NOTE_ATTEMPT, FILE_WRITE_NOTE, READ_FIRST_NOTE } = __dwfb_shared_bus_file_transport_mjs_e1d916a9; const { isAttested, contradictionIn } = __dwfb_shared_bus_attest_mjs_076f365c; const { fnv1a, hashedSlug } = __dwfb_shared_slug_mjs_5d72b87c; const { changePolicyOf } = __dwfb_shared_change_policy_mjs_cd8e1aa3; const { SEVERITY_GRADES } = __dwfb_shared_severity_mjs_e34d935b; const { fixTracker, fileTracker, pulledTracker, judgePlanAcceptance, SHA_PATTERN, trimmedText, landingOf, landedRecovery, LANDED_STATUS, entriesLeftNote, landedNote, landingChecks, landingText, statusLines } = __dwfb_records_mjs_4cac6810; const { QUALITY_SCHEMA, QUALITY_CONTRADICTIONS, qualityPrompt: qualityPromptOf } = __dwfb_roles_quality_reviewer_mjs_dabcd6d9; const { SWEEP_SCHEMA, SWEEP_CONTRADICTIONS, sweepPrompt: sweepPromptOf } = __dwfb_roles_sweep_agent_mjs_75e91d5d; const { parkSchema, supersededIds, parkContradictions, parkPrompt: parkPromptOf } = __dwfb_roles_park_agent_mjs_a44a3b9d; const { developSchema: developSchemaOf, developPrompt: developPromptOf, featureDevelopPrompt, sectionDevelopPrompt, fixDevelopPrompt } = __dwfb_roles_developer_mjs_faf35049; const { acceptanceSchema: acceptanceSchemaOf, acceptancePrompt: acceptancePromptOf, planAcceptancePrompt, fixAcceptancePrompt } = __dwfb_roles_acceptance_verifier_mjs_fbd609e3;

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



;
;
;
;
;
;

// =============================================================================
// Config. Developer and acceptance read each block verbatim from its plan file. Only the thin
// `plans` routing knobs, printed by `plan-edit.mjs args`, and the round number travel as control.
// =============================================================================
// args arrives from the Workflow tool VERBATIM and unvalidated, so each guard names the payload and the fix.
const A = parseArgs(args);
// Name the shape received: nesting the object `plan-edit.mjs args` prints under plans is the likely mistake.
if (!A || !Array.isArray(A.plans) || !A.plans.length) {
  const shape = !A ? 'no args at all' : A.plans === undefined ? 'nothing' : Array.isArray(A.plans) ? 'an empty array' : A.plans === null ? 'null' : `a ${typeof A.plans}`;
  throw new Error(`args.plans must be a NON-EMPTY array of { id, planPath, mode, gate, status } entries; got ${shape}. "plan-edit.mjs args <planPath>" prints an object: spread it into the args, so its "plans" array becomes args.plans. Never nest that object under "plans". There is no single-plan or inline-plan fallback.`);
}
if (!A.runId) {
  throw new Error('args must include at least { runId, root, target, gates, backlogDir, blockTool, launchDir, plans:[{id, planPath, mode, gate, status}] }; got typeof=' + (typeof args));
}
// The main agent supplies root. No in-engine agent detects it.
requireRoot(A, ' The engine no longer spawns an agent to auto-detect it.');
// No default: '.' would aim every git -C, park and gate command at ROOT.
if (typeof A.target?.repo !== 'string' || !A.target.repo.trim()) {
  throw new Error('args.target.repo is required: pass the ABSOLUTE path to the TARGET git repo. There is no default — an omitted repo would resolve under root, so every git command (including park\'s checkout/delete) would silently run there.');
}
checkTarget(A.target);
checkGates(A.gates);

const RUN_ID      = A.runId;
const TARGET      = A.target ?? {};                         // { repo, lang, framework }
const REFERENCE   = checkArg('reference', A.reference, STRING) ?? '';                      // optional: a completed example to mirror
const CONVENTIONS = checkConventions(A.conventions) ?? '(none supplied — infer from the surrounding code)';
const GATES       = A.gates ?? {};                          // { build, test, testSetup }
// The upper bound stops a fat-fingered maxRounds from spawning agents until something dies.
const num = numWith('It is not coerced — a bound that absorbs garbage parks every block without ever spawning a developer, or never stops at the token floor.');
const MAX_ROUNDS  = num(A.maxRounds, 'maxRounds', 1, 5, 50);    // develop rounds per block, before the closing pass
// Token floor to start another block or the sweep. At least 1, since agent() throws on a spent budget and loses the run's return.
const MIN_PLAN_BUDGET = Math.max(1, num(A.minPlanBudget, 'minPlanBudget', 0, 150_000));
const underBudgetFloor = () => Boolean(budget.total) && budget.remaining() < MIN_PLAN_BUDGET;
// A typo that coerced would silently widen or narrow every developer's diff.
const { CHANGE_POLICY, PROACTIVE } = changePolicyOf(A.changePolicy, "it sets the developer's build aim and whether it fixes a pre-existing defect it notices in connected code.");
// The string "false" is truthy, so a coerced value could commit every accepted block the operator meant to stage.
if (A.commit !== undefined && typeof A.commit !== 'boolean') {
  throw new Error(`Invalid commit arg: args.commit must be true or false; got ${JSON.stringify(A.commit)}. It decides whether acceptance commits each accepted block, so it is not coerced. Omit it, or pass false, to stage each accepted block.`);
}
const COMMIT = A.commit === true;
// Ignored, it would leave the operator believing a bar the run never used.
if (A.reviewSeverity !== undefined) {
  throw new Error(`args.reviewSeverity is retired: the developer's risk judgment decides when a blind review runs, and every blind review reports findings at every tier, so drop this key. Got reviewSeverity ${JSON.stringify(A.reviewSeverity)}.`);
}

// Retired args throw, never ignored: each served only a hand-built payload, which skips the status fold
// `plan-edit.mjs args` applies. Below num(): the cross-engine bound sweep passes refine's top-level planPath.
if (A.startAt !== undefined) {
  throw new Error(`args.startAt is retired: relaunch with fresh "plan-edit.mjs args <planPath> --reserve <stateDir>", which applies the finished runs' statuses so the run builds only the blocks still todo, or name the blocks to build in args.runOnly. Got startAt ${JSON.stringify(A.startAt)}.`);
}
if (A.planPath !== undefined) {
  throw new Error(`The top-level args.planPath is retired: every "plans" row that "plan-edit.mjs args <planPath>" prints carries its own planPath, so spread the object it prints and drop this key. Got planPath ${JSON.stringify(A.planPath)}.`);
}
if (A.continueParked !== undefined) {
  throw new Error(`args.continueParked is retired: a park saves its block's work on a branch and appends one entry that links it to the block's file in the backlog folder. Continue that work through the backlog entry: once its "- decision:" is ACTIONABLE, build its file as a fix-mode block, and that block's round-1 developer restores the branch's work (develop guide, "Working the backlog"). Drop this key. Got continueParked ${JSON.stringify(A.continueParked)}.`);
}
const CONTEXT_ROWS = A.plans.map((p, i) => [p, i])
  .filter(([p]) => p?.planContext !== undefined)
  .map(([p, i]) => (typeof p.id === 'string' ? p.id : `index ${i}`));
if (CONTEXT_ROWS.length) {
  throw new Error(`args.plans[].planContext is retired: plans [${CONTEXT_ROWS.join(', ')}] carry it. Every agent gets its block through the plan-block command, which already names the whole plan file for neighbour context, so drop the key.`);
}

const ROLE_KEYS = ['develop', 'park', 'quality', 'acceptance', 'sweep'];
// park has no default: it follows its block's developer.
// The blind critic is opus because the fast tier surfaced one deep defect per round on large diffs. Sweep is
// opus too: the runtime relays the launching user message to every agent, and a sonnet agent may follow it over its task.
// The park agent takes agentTypes.develop, so a park key would be dropped.
const { M, EF, roleOpts } = roleSettingsOf(A, ROLE_KEYS, { develop: 'opus', quality: 'opus', acceptance: 'opus', sweep: 'opus' }, ROLE_KEYS.filter((role) => role !== 'park'));

// Every engine line goes through logLine: a bare log() escapes the budget and can push status lines past the cap.
const STATUS_LOG = 'status-sync ';
// Claude Code cuts a log line over 11,024 chars to its head and tail (measured in 2.1.287 to 2.1.289),
// so a status line stays within the 10,000 chars the runtime always keeps.
const STATUS_LINE_MAX = 10_000;
// Claude Code keeps only a run's first 1,000 log lines (measured in 2.1.287 to 2.1.289), and a failed or
// stopped run folds its statuses from those lines alone.
const LOG_CAP = 1_000;
// Progress lines stop here, so the lines left up to LOG_CAP go to status lines.
const LOG_BUDGET = 900;
let logCount = 0;
let logBudgetNoticed = false;
let statusPastCap = false;
function logLine(line) {
  if (line.startsWith(STATUS_LOG) || logCount < LOG_BUDGET) {
    if (logCount >= LOG_CAP) statusPastCap = true;
    logCount += 1;
    log(line);
    return;
  }
  if (logBudgetNoticed) return;
  logBudgetNoticed = true;
  logCount += 1;
  log(`develop: log budget of ${LOG_BUDGET} lines reached, progress lines suppressed, status lines continue`);
}
// Progress lines can still fill up to LOG_BUDGET before the next status line, and an unlogged notice takes one more.
const statusRoom = () => LOG_CAP - Math.max(logCount, LOG_BUDGET) - (logBudgetNoticed ? 0 : 1);

// Absolute, so every agent and git -C call is cwd-independent.
const ROOT        = norm(A.root);
const abs         = (p) => absUnder(ROOT, p);
// A long slug keeps a hash of its full form: two block ids sharing a 60-char prefix would otherwise share
// every run-state file, the DISMISSED ledger, the backlog file and the unfinished branch included.
const slug        = hashedSlug;
const REFERENCE_P = REFERENCE ? abs(REFERENCE) : '';
const REPO        = abs(TARGET.repo);                      // absolute path to the target git repo (required)
// Every rendered git command starts here, so none names the repo path unquoted.
const GIT         = `git -C ${shPath(REPO)}`;
// `conventions` is a distilled index, so each agent also reads the project's own instruction files in full.
const CONVENTION_FILES = conventionFilesOf(A.conventionFiles, REPO);
// ENV carries it to every agent but the blind reviewer, whose prompt renders it itself.
const CONVENTION_FILES_BLOCK = CONVENTION_FILES.length ? `CONVENTION FILES (the project's own rules, which the CONVENTIONS text above indexes. Read each one in full, whatever any rule below limits your reads to):
${CONVENTION_FILES.map((p) => `  - ${p}`).join('\n')}
` : '';
const STATE_DIR   = abs(A.stateDir ?? `runs/${RUN_ID}`);   // <root>/runs/<runId> unless overridden
// Run-state inside the target repo puts the review and ledger files in the blind reviewer's reach.
if (insideRepo(REPO, STATE_DIR)) {
  logLine(`⚠ run-state (${STATE_DIR}) is INSIDE the target repo — the blind quality reviewer could see the review/ledger files. Point args.root back at your run-state base — the checkout, or the plugin data dir the skill resolved — never the plugin install dir (see CLAUDE.md).`);
}
// An installed plugin keeps tools/ in its cache and ROOT in its data dir, so no path derived from ROOT
// names the tool. A wrong path makes every block command exit non-zero and halts the run on plan_obtained=false.
if (typeof A.blockTool !== 'string' || !A.blockTool.trim()) {
  throw new Error(`Missing args.blockTool: pass the blockTool path that \`node <plan-edit.mjs> args\` prints, the plan-block.mjs every agent reads its block through. Got ${JSON.stringify(A.blockTool)}.`);
}
const BLOCK_TOOL  = abs(A.blockTool);
const toolPath    = (name) => BLOCK_TOOL.replace(/[^/]*$/, name);
const TOOL_FORM   = toolFormOf(A.toolForm, '`node <plan-edit.mjs> args`');
const agentCall   = (name) => toolCall(TOOL_FORM, name, toolPath(name));
const BLOCK_CALL  = toolCall(TOOL_FORM, 'plan-block.mjs', BLOCK_TOOL);
// Only the operator runs these tools, and the plugin ships no launcher for them.
const operatorCall = (name) => toolCall('path', name, toolPath(name));
// The project's one backlog folder, shared by every run on the repo, so the operator passes the folder the
// project-settings tool names rather than one this engine derives.
const backlogCommand = (root) => `${operatorCall('project-settings.mjs')} backlog --root ${shq(root)} --repo ${shq(REPO)}`;
const BACKLOG_DIR = typeof A.backlogDir === 'string' ? norm(A.backlogDir) : '';
if (!isAbsolutePath(BACKLOG_DIR)) {
  throw new Error(`Missing or relative args.backlogDir: pass the ABSOLUTE folder that \`${backlogCommand(ROOT)}\` prints. The developer and acceptance append there what a block leaves for later. Got ${JSON.stringify(A.backlogDir)}.`);
}
if (insideRepo(REPO, BACKLOG_DIR)) {
  throw new Error(`args.backlogDir is inside the target repo. The developer's writes there would join the unstaged diff that the blind reviewer judges, acceptance stages and park clears. Got ${BACKLOG_DIR}, inside ${REPO}. Pass the folder that \`${backlogCommand('<dir>')}\` prints for a <dir> outside the target repo.`);
}
// develop reserves its launch folder through its args command, so a missing folder names that command's flag.
if (typeof A.launchDir !== 'string' || !A.launchDir.trim()) {
  throw new Error(`Missing args.launchDir: run \`${operatorCall('plan-edit.mjs')} args <planPath> --reserve ${shq(STATE_DIR)}\`, with the other flags the develop guide's pre-launch step names, and spread the object it prints, whose launchDir is a newly reserved launch folder. Every launch reserves its own. Got ${JSON.stringify(A.launchDir)}.`);
}
// Each launch writes its round files in its own folder, so a relaunch never replaces a review, a risk file or a
// sweep report that an earlier launch wrote. The ledgers and questions stay in the stateDir across launches.
const LAUNCH_DIR  = launchDirOf(A.launchDir, STATE_DIR);
const LAUNCH_N    = Number(LAUNCH_DIR.slice(LAUNCH_DIR.lastIndexOf('-') + 1));   // names the launch in each amendment and question heading
const NOTES = notesArg(A.notes);
// Every agent call goes through callAgent, so a notes run reaches each prompt and a run without notes changes none.
const callAgent = makeCallAgent(NOTES);
if (NOTES && insideRepo(REPO, NOTES.dir)) {
  throw new Error(`args.notes.dir is inside the target repo. Every agent appends its survey answers there, and those files would join the unstaged diff that the blind reviewer judges, acceptance stages and park clears. Got ${NOTES.dir}, inside ${REPO}. Pass a folder outside the target repo, such as <root>/runs/<runId>-notes.`);
}
const insideState = (p) => insideRepo(STATE_DIR, p);
if (NOTES && insideState(NOTES.dir)) {
  throw new Error(`args.notes.dir is inside the run-state folder. The blind reviewer's prompt names the notes folder, and no run-state path outside ${STATE_DIR}/gate and ${LAUNCH_DIR}/gate may enter it. Got ${NOTES.dir}, inside ${STATE_DIR}. Pass a folder outside it, such as <root>/runs/<runId>-notes.`);
}
// The read-only backlog query a proactive round-1 developer runs. It holds no write verb, so its allowlist rule grants none.
const PULL_CALL = agentCall('plan-pull.mjs');
// plan-pull.mjs lists only an entry whose id is its file's id and "-<n>", so a pulled entry's id names the file its edits go to.
const PULLED_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*-\d+$/;
const pulledEntryBlock = (id) => id.replace(/-\d+$/, '');
const pulledEntryFile = (id) => formatAddress(BACKLOG_DIR, `${pulledEntryBlock(id)}.md`);
// The value of the "- pulled:" line a block's round-1 developer writes, which the block's status edits expect.
const pulledMark = (blockId) => `${RUN_ID}#${blockId}`;
const PULLED_STATUSES = ['FIXED', 'STALE', 'FAILED'];
// The backlog entry writer every backlog writer runs. It holds the entry shape and the id rule, so no prompt does.
const ENTRY_CALL = agentCall('plan-entry.mjs');
// The risk file checker the developer's CLASSIFY phase and acceptance's sweep check run. It holds the risk file
// format and reruns each sweep search, so no prompt restates the format and no agent reruns a listed search by hand.
const RISK_CALL = agentCall('risk-check.mjs');
// `base` is the tree the round's diff starts from, or null when the engine holds none, which runs the tool without it.
const riskCheckCommand = (file, snapshot, base) => `${RISK_CALL} ${shq(file)} --repo ${shq(REPO)} --snapshot ${snapshot}${base ? ` --base ${base}` : ''}`;
// The round before's snapshot, else the accepted baseline's tree, since the diff from that baseline holds every hunk of the round.
const roundBase = (round, riskSnapshots, indexTree) => (round > 1 && riskSnapshots[round - 1]) || indexTree || null;
// The round-1 developer reports this tree as baseline_index_tree, and the engine learns it only after the round.
const STEP0_TREE = '<the tree id STEP 0 printed>';

// =============================================================================
// File-level keys, spread from what `plan-edit.mjs args` prints. A typed value outside the set throws: the
// string "false" is truthy.
// =============================================================================
if (A.ordered != null && typeof A.ordered !== 'boolean') {
  throw new Error(`Invalid ordered key: args.ordered must be a boolean; got ${JSON.stringify(A.ordered)}. It decides whether a PARKED block stops the run, and the string "false" is truthy — spread what "plan-edit.mjs args <planPath>" prints.`);
}
const ORDERED = A.ordered === true;
const VALID_SUITE = new Set(['green', 'scoped']);
if (A.suite != null && !VALID_SUITE.has(A.suite)) {
  throw new Error(`Invalid suite key: args.suite must be green | scoped; got ${JSON.stringify(A.suite)}. It decides whether a reddened EXISTING suite fails a green gate, so it must never coerce — spread what "plan-edit.mjs args <planPath>" prints.`);
}
const SUITE = A.suite ?? 'green';
const VALID_SWEEP = new Set(['goal-coverage', 'none']);
if (A.sweep != null && !VALID_SWEEP.has(A.sweep)) {
  throw new Error(`Invalid sweep key: args.sweep must be goal-coverage | none; got ${JSON.stringify(A.sweep)}. It decides whether the run ends with a whole-goal coverage check — spread what "plan-edit.mjs args <planPath>" prints.`);
}
const SWEEP_MODE = A.sweep ?? 'none';
if (A.goal != null && typeof A.goal !== 'string') {
  throw new Error(`Invalid goal key: args.goal must be a string; got ${JSON.stringify(A.goal)}. It is the goal line every agent is framed with and the sweep's re-grep seed — spread what "plan-edit.mjs args <planPath>" prints.`);
}
const GOAL = A.goal ?? '';
// The sweep re-derives its surface from the goal, so a goalless sweep would run with nothing to cover.
if (SWEEP_MODE === 'goal-coverage' && !GOAL.trim()) {
  throw new Error('Missing goal key: args.sweep is goal-coverage but args.goal is empty, so the sweep would re-derive its surface from nothing. Add a "goal:" file key to the plan file (or "sweep: none"), then spread what "plan-edit.mjs args <planPath>" prints.');
}

// =============================================================================
// Plans: thin routing entries in build order. The block body lives in its plan file.
// =============================================================================
const RAW = A.plans;
const VALID_MODES  = new Set(['feature', 'section', 'fix']);
// A fix block's gate is green ONLY: its entries are defects in working code, so a build-only or
// red-baseline fix would stage a "closed" issue nothing ever ran.
const MODE_GATES   = { feature: new Set(['green', 'build-only']), section: new Set(['green', 'red-baseline', 'build-only']), fix: new Set(['green']) };
// `parked` is what an older engine wrote for a park, so a plan file that still holds it stays valid.
const VALID_STATUS = new Set(['todo', 'done', 'skip', 'backlogged', 'parked', 'blocked']);

// Throw, not filter: dropping an entry with no id builds a shorter roadmap and reports success.
const NO_ID = RAW.map((p, i) => [p, i])
  .filter(([p]) => !p || typeof p !== 'object' || typeof p.id !== 'string' || !p.id.trim())
  .map(([, i]) => i);
if (NO_ID.length) {
  throw new Error(`plans entries at index [${NO_ID.join(', ')}] are not objects carrying a string id. Every entry is a "plans" row that "plan-edit.mjs args <planPath>" prints — { id, planPath, mode, gate, status } — or a pass that "plan-edit.mjs args --pack" prints.`);
}

// An id names run-state files and enters the block command, so a non-slug is a slug() file collision or a
// shell metacharacter. plan-block.mjs holds the file's headers to the same rule.
const KEBAB_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const BAD_IDS = RAW.filter((p) => !KEBAB_ID.test(p.id)).map((p) => p.id);
if (BAD_IDS.length) {
  throw new Error(`plan id(s) [${BAD_IDS.join(', ')}] are not kebab slugs (a-z, 0-9, single hyphens). An id names this block's review + ledger files and is passed to the plan-block command, so it must carry no spaces, punctuation or shell characters.`);
}

// Never defaulted: an omitted mode would judge a migration section by the feature frame's reachability.
const BAD_MODES = RAW.filter((p) => !VALID_MODES.has(p.mode))
  .map((p) => `${p.id}: ${p.mode === undefined ? '(omitted)' : JSON.stringify(p.mode)}`);
if (BAD_MODES.length) {
  throw new Error(`plan mode(s) [${BAD_MODES.join(', ')}] are not one of feature | section | fix. A mode picks the developer and acceptance frames, so it is required and never coerces.`);
}

const isIssueList = (value) => Array.isArray(value) && value.every((i) => typeof i === 'string');

// A pass is several fix blocks built in one develop cycle (`plan-edit.mjs args --pack`). A member
// without an id, a plan file or its issue ids would be edited nowhere.
const BAD_PASSES = RAW.filter((p) => p.blocks !== undefined && !(
  p.mode === 'fix' && Array.isArray(p.blocks) && p.blocks.length > 1
  && p.blocks.every((b) => b && KEBAB_ID.test(b.id) && typeof b.planPath === 'string' && b.planPath.trim()
    && isIssueList(b.issues))
)).map((p) => p.id);
if (BAD_PASSES.length) {
  throw new Error(`pass entries [${BAD_PASSES.join(', ')}] are malformed: a pass is mode fix with a "blocks" array of two or more { id, planPath, issues: [ids] }. Take them from "plan-edit.mjs args --pack" rather than writing them by hand.`);
}

// `continues: false` drops a block's park-continuation text, so only a boolean may do that. Absent, as on
// an older or hand-built row, it counts as true.
const BAD_CONTINUES = RAW.flatMap((p) => [p, ...(p.blocks ?? []).map((b) => ({ ...b, id: `${p.id} member ${b.id}` }))])
  .filter((r) => r.continues !== undefined && typeof r.continues !== 'boolean')
  .map((r) => `${r.id}: ${JSON.stringify(r.continues)}`);
if (BAD_CONTINUES.length) {
  throw new Error(`plan continues value(s) [${BAD_CONTINUES.join(', ')}] are not a boolean. It says whether a block's prompts carry the park-continuation text (round 1's restore, acceptance's park-entry checks and branch landing, and the park's branch supersede), so it never coerces. Spread what "plan-edit.mjs args" prints.`);
}

// A fix row's `issues` decides which returned ids get a status edit. Absent, as on an older or hand-built row,
// no id is checked.
const BAD_ISSUES = RAW.filter((p) => p.issues !== undefined && !isIssueList(p.issues))
  .map((p) => `${p.id}: ${JSON.stringify(p.issues)}`);
if (BAD_ISSUES.length) {
  throw new Error(`plan issues value(s) [${BAD_ISSUES.join(', ')}] are not an array of entry ids. It lists every entry of a fix block, so the engine drops a returned id that the block does not hold, and it never coerces. Spread what "plan-edit.mjs args" prints.`);
}

// Only a typed illegal value throws. Coercing `red_baseline` to 'green' would demand passing tests from a
// red step and park it after the full round budget.
const BAD_GATES = RAW.filter((p) => p.gate != null && !MODE_GATES[p.mode].has(p.gate))
  .map((p) => `${p.id}: ${JSON.stringify(p.gate)} (mode ${p.mode} takes ${[...MODE_GATES[p.mode]].join(' | ')})`);
if (BAD_GATES.length) {
  throw new Error(`plan gate(s) [${BAD_GATES.join(', ')}] are not legal for their block's mode. A gate decides what "done" MEANS for its block, so an unrecognized value must never coerce. Omit the field entirely to take the green default.`);
}

// A typed model or effort the runtime may not know would fail the developer call mid-run, after earlier blocks were accepted.
const BAD_MODELS = RAW.filter((p) => p.model != null && !VALID_MODELS.has(p.model))
  .map((p) => `${p.id}: ${JSON.stringify(p.model)}`);
if (BAD_MODELS.length) {
  throw new Error(`plan model(s) [${BAD_MODELS.join(', ')}] are not one of opus | sonnet | haiku | fable. A model picks its block's developer, so an unrecognized value must never coerce. Omit the field entirely to take the run's models.develop.`);
}

const BAD_EFFORTS = RAW.filter((p) => p.effort != null && !VALID_EFFORTS.has(p.effort))
  .map((p) => `${p.id}: ${JSON.stringify(p.effort)}`);
if (BAD_EFFORTS.length) {
  throw new Error(`plan effort(s) [${BAD_EFFORTS.join(', ')}] are not one of low | medium | high | xhigh | max. An effort sets its block's developer reasoning level, so an unrecognized value must never coerce. Omit the field entirely to take the run's efforts.develop.`);
}

// `status` is what the todo filter selects on, so a typo is a block silently skipped (or, worse, a
// finished one rebuilt over its own accepted baseline). Omitted keeps the 'todo' default.
const BAD_STATUS = RAW.filter((p) => p.status != null && !VALID_STATUS.has(p.status))
  .map((p) => `${p.id}: ${JSON.stringify(p.status)}`);
if (BAD_STATUS.length) {
  throw new Error(`plan status(es) [${BAD_STATUS.join(', ')}] are not one of todo | done | skip | backlogged | parked | blocked. Status drives which blocks this run builds, so an unrecognized value must never coerce. Omit the field entirely to take the todo default.`);
}

// A commit's entire message is its block's title, and git joins a multi-line subject into one line.
const BAD_TITLES = COMMIT
  ? RAW.filter((p) => p.title !== undefined && (typeof p.title !== 'string' || !p.title.trim() || /[\r\n]/.test(p.title)))
    .map((p) => `${p.id}: ${JSON.stringify(p.title)}`)
  : [];
if (BAD_TITLES.length) {
  throw new Error(`plan title(s) [${BAD_TITLES.join(', ')}] are not one line of text. In commit mode a block's title is its commit's entire message, so it never coerces. Spread what "plan-edit.mjs args <planPath>" prints: each row carries its block's header title.`);
}

const ALL_PLANS = RAW.map((p) => ({
  id: String(p.id),
  // plan-block.mjs falls back to the id for a header with no title.
  title: (typeof p.title === 'string' && p.title.trim()) || String(p.id),
  planPath: p.planPath ? abs(p.planPath) : '',
  mode: p.mode,
  gate: p.gate ?? 'green',
  status: p.status ?? 'todo',
  model: p.model ?? null,
  effort: p.effort ?? null,
  issues: p.issues ?? null,
  continues: p.continues !== false,
  blocks: p.blocks ? p.blocks.map((b) => ({ id: b.id, title: typeof b.title === 'string' ? b.title.trim() : '', planPath: abs(b.planPath), issues: b.issues, continues: b.continues !== false })) : null,
}));

// An empty plan path would have the developer build against nothing and report success.
const NO_PATH = ALL_PLANS.filter((p) => !p.planPath && !p.blocks).map((p) => p.id);
if (NO_PATH.length) {
  throw new Error(`plans [${NO_PATH.join(', ')}] carry no planPath — the developer would be handed an empty plan reference. Derive the args with "plan-edit.mjs args <planPath>" and spread the object it prints: every row it prints carries its own planPath.`);
}

// Pass members count too: every run-state file is keyed by the bare id.
const SEEN_IDS = new Set();
const DUPE_IDS = new Set();
for (const id of ALL_PLANS.flatMap((p) => [p.id, ...(p.blocks ?? []).map((b) => b.id)])) {
  if (SEEN_IDS.has(id)) DUPE_IDS.add(id);
  SEEN_IDS.add(id);
}
if (DUPE_IDS.size) {
  throw new Error(`duplicate plan id(s) [${[...DUPE_IDS].join(', ')}] in args.plans. Every per-block run-state file (reviews, DISMISSED, AMENDED, backlog file, unfinished branch) is keyed by the bare id, so duplicates would overwrite each other.`);
}

// The sweep, the pull rule, the pulled tracker and blockRef read these. A plan file in the target repo has
// run-state's exposure. Warn, not throw: a throw strands a run the operator may still want.
const PLAN_FILES = [...new Set(ALL_PLANS.flatMap((p) => (p.blocks ? p.blocks.map((b) => b.planPath) : [p.planPath])))];
for (const path of PLAN_FILES.filter((planFile) => insideRepo(REPO, planFile))) {
  logLine(`⚠ plan file (${path}) resolves inside the target repo — the blind quality reviewer could read the spec straight out of the repo tree, and the diff/park machinery could sweep it. Move the plan under ${ROOT}/plans/ (any path outside ${REPO}) and pass THAT absolute path — never one inside the target repo.`);
}

// A parser decides where the block ends: plan bodies use `##` headers, so an agent reading the file by eye
// can stop at the first `## Feature` and build a truncated spec.
const blockCommand = (b) => `${BLOCK_CALL} ${shq(b.planPath)} ${shq(b.id)}`;
// The bare command(s) a halt reason names, since the operator runs them, never the agent's instruction text.
const blockCommands = (p) => (p.blocks ?? [p]).map(blockCommand);
const quotedCommands = (p) => blockCommands(p).map((c) => `\`${c}\``).join(', ');
const planCommandsLine = (p) => (p.blocks
  ? `Its plan commands were ${quotedCommands(p)}. Run each yourself`
  : `Its plan command was ${quotedCommands(p)}. Run it yourself`);
// The owner rule covers every block of the run's plan files. Rows may spell one plan file in two letter cases,
// which PLAN_FILES keeps apart and pathKey folds.
const RUN_PLAN_FILES = PLAN_FILES.filter((f, i) => PLAN_FILES.findIndex((g) => pathKey(g) === pathKey(f)) === i);
const MANY_PLAN_FILES = RUN_PLAN_FILES.length > 1;
const OWN_PLAN_FILE = MANY_PLAN_FILES ? "This block's plan file" : "This run's plan file";
const listedPlanFiles = (files) => `${files.map(shq).join(', ')}, whose blocks \`${BLOCK_CALL} '<plan file>' --list\` lists`;
const otherPlanFiles = (p) => (MANY_PLAN_FILES ? `, and this run's other plan files are ${listedPlanFiles(RUN_PLAN_FILES.filter((f) => pathKey(f) !== pathKey(p.planPath)))}` : '');
const PASS_PLAN_FILES = MANY_PLAN_FILES ? `This run's plan files are ${listedPlanFiles(RUN_PLAN_FILES)}.\n` : `This run's plan file is ${shq(RUN_PLAN_FILES[0])}.\n`;
const blockRef = (p) => (p.blocks ? passRef(p) : `the output of:  ${blockCommand(p)}
Run it. Redirect its output to a file under ${STATE_DIR}/scratch/ (create it if needed), never inside the
target repo or under ${GATE_DIRS}, and read that file, since the Bash display cuts long output. That output is
the block, verbatim. If it exits non-zero, report plan_obtained=false and STOP. ${OWN_PLAN_FILE} is at
${p.planPath} if you need its other blocks for context${otherPlanFiles(p)}; your block is ONLY "${p.id}"`);
const passRef = (p) => `the output of each command below, one block per command:
${blockCommands(p).map((c) => `  ${c}`).join('\n')}
Run every one, each redirected to its own file under ${STATE_DIR}/scratch/ (create it if needed), never
inside the target repo or under ${GATE_DIRS}, and read those files, since the Bash display cuts long output.
Each output is one block, verbatim. If any exits non-zero, report plan_obtained=false and STOP.
${PASS_PLAN_FILES}Your blocks are ONLY ${p.blocks.map((b) => `"${b.id}"`).join(', ')}`;

// Blindness is placement, not instruction. LAUNCH_DIR holds acceptance reviews and STATE_DIR the AMENDED
// files, NEEDS-USER and DECISIONS, all routes to plan text. No run-state path outside GATE_DIR and QUALITY_DIR ever
// enters the blind reviewer's prompt.
const GATE_DIR       = formatAddress(STATE_DIR, 'gate');        // the DISMISSED ledgers the BLIND quality reviewer reads
const QUALITY_DIR    = formatAddress(LAUNCH_DIR, 'gate');       // the review files the BLIND quality reviewer writes
const GATE_DIRS      = `${GATE_DIR}/ or ${QUALITY_DIR}/`;
const qualityFile    = (id, r) => formatAddress(QUALITY_DIR, `quality-review-${slug(id)}-r${r}.md`);
const acceptanceFile = (id, r) => formatAddress(LAUNCH_DIR, `acceptance-review-${slug(id)}-r${r}.md`);
// A halt points the operator at the acceptance file only when acceptance confirmed writing it.
const acceptanceCite = (verdictReturn, id, r) => (isAttested(verdictReturn, 'wrote_file')
  ? `see ${acceptanceFile(id, r)}`
  : `it did not confirm writing ${acceptanceFile(id, r)}, so that file may not exist`);
// The developer's own judgment of its round, outside both gate folders, where it would anchor the blind reviewer.
const riskFile       = (id, r) => formatAddress(LAUNCH_DIR, `risk-${slug(id)}-r${r}.md`);
const NEEDS_USER     = formatAddress(STATE_DIR, 'NEEDS-USER.md');  // full detail; for the user (may halt the run) — GLOBAL/cumulative
// Only an ordered run halts on a developer's question. An unordered run carries on past it, so the question
// goes to a file of its block's own, which park copies into the block's backlog entry.
const questionFile   = (id) => (ORDERED ? NEEDS_USER : formatAddress(STATE_DIR, `question-${slug(id)}.md`));
// Defaults the developer took, plan amendment pointers, the DEPARTED_TAG and LOGGED_FIX_TAG lines, for the user to read,
// never a question.
const DECISIONS_NAME = 'DECISIONS.md';
const DECISIONS      = formatAddress(STATE_DIR, DECISIONS_NAME);
const dismissedName  = (id) => `DISMISSED-${slug(id)}.md`;
const dismissedFile  = (id) => formatAddress(GATE_DIR, dismissedName(id));  // terse ledger; developer → reviewers (anti-spin) — PER BLOCK
// MATRIX 6a overrides, read by acceptance and the sweep. It quotes plan text, so it stays outside GATE_DIR.
const amendedFile    = (id) => formatAddress(STATE_DIR, `AMENDED-${slug(id)}.md`);
const commitFile     = (id) => formatAddress(LAUNCH_DIR, `commit-${slug(id)}.txt`);  // commit mode: the block's title, the commit's message
// The ids of the backlog entries a proactive round-1 developer took beside its block, which acceptance judges.
const pulledFile     = (id) => formatAddress(LAUNCH_DIR, `PULLED-${slug(id)}.md`);
// Park's copy of the repo's index, so building the branch's commit never writes the index that holds the accepted baseline.
const parkIndexArg   = (id) => dqPath(`${STATE_DIR}/scratch/park-${slug(id)}.index`);
// A relaunch with the same runId finds the earlier launch's files in the stateDir, so the park's replace site sends the relaunch note of the hand-off unit.
const parkMessageFile = (id) => `${STATE_DIR}/scratch/park-${slug(id)}.msg`;  // the branch commit's message, so no shell quoting touches the title
const SWEEP_FILE     = formatAddress(LAUNCH_DIR, 'SWEEP.md');   // final whole-goal completeness sweep
// A closed inventory is what lets a fix loop converge, so an entry found mid-run goes to the backlog and never joins the running inventory.
// One fixed file per source block, so its triage never waits on another block's relaunch. Every run on the
// project shares the folder, and two (runId, block id) pairs can slug and join alike, such as run "a" with
// block "b-c" and run "a-b" with block "c", so the name ends in a hash of the raw pair.
const runSlugOf      = (runId) => slug(runId) || `run-${fnv1a(String(runId))}`;
const RUN_SLUG       = runSlugOf(RUN_ID);
// A block built from its own backlog file takes that file's id as its id, and its header title names the
// writer block and run.
const BACKLOG_BUILT_TITLES = new Map(ALL_PLANS.flatMap((p) => p.blocks ?? [p])
  .filter((b) => pathKey(b.planPath) === pathKey(`${BACKLOG_DIR}/${b.id}.md`)).map((b) => [b.id, b.title]));
// Copy of plan-edit.mjs's WRITER_TITLE, since an engine cannot import a tool: a test pins the copies equal.
const WRITER_TITLE   = /^backlog from block ([a-z0-9]+(?:-[a-z0-9]+)*) of run (.+)$/;
// The middle of a file id that its header's writer run and block rebuild exactly, else null, so an edited
// title strips nothing. The title parser rewrites a spaced dash other than " - " and trailing whitespace in a
// runId, so such a writer run verifies none.
const writerBase     = (raw, title) => {
  const [, writerBlock, writerRun] = WRITER_TITLE.exec(title ?? '') ?? [];
  if (writerRun === undefined) return null;
  const prefix = `${runSlugOf(writerRun)}-`;
  const suffix = `-${fnv1a(JSON.stringify([writerRun, writerBlock]))}`;
  const fits = raw.length > prefix.length + suffix.length && raw.startsWith(prefix) && raw.endsWith(suffix);
  return fits ? raw.slice(prefix.length, -suffix.length) : null;
};
// Stripping each layer of a run slug and a hash that a park added keeps the block's own name in the slug, which
// slug() would otherwise cut away. Most rebuilds run under a new runId, so the header's writer run and block
// verify the outer layer. When they verify none, the outer layer strips this run's slug on its shape, as does a
// file of a run whose slug extends this run's slug. A park before this rule wrapped the raw id, so an inner
// layer is this run's park only when its hash is the pair hash of the part it wraps. A tail such as
// "-20261107" stays.
const baseBlockId    = (id) => {
  const runPrefix = `${RUN_SLUG}-`;
  const raw = String(id);
  let base = raw;
  let parked = null;
  if (!BACKLOG_BUILT_TITLES.has(raw)) return raw;
  base = writerBase(raw, BACKLOG_BUILT_TITLES.get(raw)) ?? raw;
  while (base.startsWith(runPrefix) && (parked = /^(.+)-([0-9a-f]{8})$/.exec(base.slice(runPrefix.length)))
    && (base === raw || fnv1a(JSON.stringify([String(RUN_ID), parked[1]])) === parked[2])) base = parked[1];
  return base;
};
// The file's block id, and its entries' id prefix. The pair hash takes the raw id, so each park gets its own file.
const backlogId      = (id) => `${RUN_SLUG}-${slug(baseBlockId(id))}-${fnv1a(JSON.stringify([String(RUN_ID), String(id)]))}`;
const backlogFile    = (id) => formatAddress(BACKLOG_DIR, `${backlogId(id)}.md`);
// A parked block's work, one commit per park, kept in the repo so it outlives the run worktree. A backlog id
// is a kebab slug, so the name is a valid ref name.
const unfinishedBranch = (id) => `aipg-unfinished/${backlogId(id)}`;

// The one ledger reason that rests on the plan, which the blind reviewer cannot read, so it skips the line and
// acceptance checks it. The marker names no plan, since the blind reviewer reads it.
const LATER_REASON = 'SKIPPED: LATER:';
// An earlier launch's ledger may still hold a line under the old marker, so the round-1 re-check rewrites it.
const OLD_LATER_REASON = 'SKIPPED: SPEC:';
// The cases a LATER line may rest on. The developer's LOGGING rule and acceptance's LEDGER_LINES both render it.
const LATER_CASES = "the plan prescribes the code, this block's text excludes it, or another block of this run owns it";
// The round-1 re-check marks a ledger line or an amendment that no longer applies and removes none, since the user
// audits every launch's decisions. Every reader of the three files renders the rule that skips a marked one.
const RETIRED_MARK = (n) => `RETIRED launch ${n}: `;
const RETIRED_WHY  = "Launch <n>'s re-check found that it no longer applies, so it is no longer in force";
const RETIRED_LINES = `A line that starts with "${RETIRED_MARK('<n>')}" is retired. ${RETIRED_WHY} and settles nothing.`;
const RETIRED_AMENDMENTS = `An amendment whose heading starts with "## ${RETIRED_MARK('<n>')}" is retired. ${RETIRED_WHY} and excuses nothing.`;

// The blind variant (canContest=true) reads DISMISSED alone (see GATE_DIR) and may contest it. qualityPrompt's
// GATE_DIR read rule keeps prior reviews from anchoring it. Acceptance overrides instead. A fix acceptance also reads the
// ledgers its park entries name. The blind reviewer reads only this block's ledger, so it sees only the lines copied in.
// `dismissedAbsent` is true only when the engine knows the file does not exist (see fileTracker).
const SETTLED = (id, canContest, originLedgers = false, dismissedAbsent = false) => (dismissedAbsent && canContest ? `Settled decisions: ${dismissedFile(id)} does not exist, so nothing is settled yet. Do not search for it elsewhere.
Review the CURRENT diff FRESH, catching new or nearby issues.` : `Before reviewing, READ ${canContest ? 'this if it exists. It holds' : 'these if they exist. They hold'} the settled decisions:
  • ${dismissedAbsent ? `${dismissedFile(id)} does not exist, so no finding of this block is declined.` : `${dismissedFile(id)} — findings the developer declined for THIS block, each with a one-line reason.
    It exists only once the developer has declined something, so a missing file or folder means nothing
    is settled yet. Do not search for it elsewhere.`}${originLedgers ? `
  • each file that the "- ledger:" line of an ACTIONABLE entry of this block names — the findings that the
    developers of the parked block whose work that entry continues declined. The round-1 developer
    re-checked each of its lines against the code and copied each one it kept into ${dismissedFile(id)},
    so a line that only such a file holds settles nothing.` : ''}${canContest ? '' : `
  • ${questionFile(id)} — items already escalated to the user.
  • ${DECISIONS} — defaults the developer took, each \`(default)\` outcome of the plan it replaced, plan amendment pointers, and one line per ${BASELINE_FIX} that
    this run's ${CHANGE_POLICY} change policy let the developer make, a record. A
    ${LOGGED_FIX_TAG} line is never skipped for its stated reason, since the regression rule below judges each one.`}
${RETIRED_LINES}
Skip anything listed there FOR THE STATED REASON.${dismissedAbsent ? '' : ' A DISMISSED line covers exactly what it names: one place, or every place in the class it names.'} Review the CURRENT
diff FRESH, catching new or nearby issues.${canContest ? `
Before you skip a listed finding, check its stated reason against the code it cites. When the code
contradicts a reason, at any tier, raise the finding ONCE, prefixed "CONTESTS DISMISSAL:", citing the
file:line that contradicts it. A later stage checks each line whose reason starts \`${LATER_REASON}\`,
so skip its finding without that check.` : ` Read prior review files at your
EARLIER FINDINGS step below. At the WRITE step, Read the file it names if it exists, so the Write tool
accepts the overwrite, then replace its entire content.`}`);

function gateOk(gate, dev) {
  if (!dev) return false;
  if (GATES.build && dev.build_passed !== true) return false;   // build/lint must always pass
  if (gate === 'build-only') return true;
  // A mistyped selector runs nothing and fails, which a red step reports as failed-expected with count 0.
  // `!== 0`, not `> 0`: -1 is the schema's N/A.
  if (gate === 'red-baseline') return dev.test_outcome === 'failed-expected' && dev.tests_run_count !== 0;
  // green:
  if (SUITE === 'green' && dev.full_suite_outcome === 'failed') return false;   // reddening the suite is a regression
  if (dev.test_outcome === 'not-run') return false;             // green requires verification to have run
  if (dev.tests_run_count === 0) return false;                  // selector matched nothing = FALSE green
  return dev.test_outcome === 'passed';
}

// =============================================================================
// Structured-output schemas — DECISIONS ONLY (control plane). All prose/content lives in files.
// =============================================================================
const developSchema = (mode, closing, round1) => developSchemaOf({
  PROACTIVE, COMMIT, PULLED_STATUSES,
}, mode, closing, round1);

const SORTED_PASS_TERM = 'true if your review file holds no blocking gap under the GAP BAR your prompt states, nothing regressed, and you appended each not blocking gap to the backlog as step 8 of your prompt says';
const STAGED_TERM = `true if you ran \`git add\` on this block's files, or on a LEGITIMATE NO-OP pass whose diff is empty (only on pass; ${COMMIT ? 'then commit as your prompt says' : 'NEVER commit'})`;
const acceptanceSchema = (mode, sorts, closing) => acceptanceSchemaOf({
  PROACTIVE, COMMIT, SORTED_PASS_TERM, STAGED_TERM, SWEEP_GAP,
}, mode, sorts, closing);

// =============================================================================
// Shared prompt fragments + decision matrix (developer-owned)
// =============================================================================
// A launch inside a user turn relays that turn's message to every agent (root CLAUDE.md, "Launch from a notification turn").
// Each launch passes the launch folder its args command reserves.
const LAUNCH = `${LAUNCH_STEP}. That pre-launch command is ${operatorCall('plan-edit.mjs')} args with --reserve ${shq(STATE_DIR)} beside its other flags, and the launchDir it prints reaches the args with the rest of its object`;
const FRESH_ARGS = `fresh \`plan-edit.mjs args\` with \`--reserve ${shq(STATE_DIR)}\``;
// Each role's wrapper passes its own scratch prefix, so two roles of one round never name a file alike.
const env = (scratchPrefix) => `${GOAL ? `GOAL (this run's ONE goal, split into the plan file's blocks): ${GOAL}\n` : ''}TARGET REPO: ${REPO}  (lang=${TARGET.lang ?? '?'}, framework=${TARGET.framework ?? '?'})
${REFERENCE_P ? `REFERENCE (a COMPLETED example to mirror for the canonical pattern): ${REFERENCE_P}\n` : ''}CONVENTIONS (match these): ${CONVENTIONS}
${CONVENTION_FILES_BLOCK}GATES (the commands that define "it works"):
  build: ${GATES.build ?? '(none)'}
  test:  ${GATES.test ?? '(none)'}${GATES.testSetup ? `\n  test setup: ${GATES.testSetup}` : ''}
BE TOKEN-ECONOMICAL: read ONLY the files this block touches plus the SPECIFIC reference/plan text you
need. Prefer targeted grep over broad reads. Do not restate large files back.
Write every scratch file, such as a plan block or a test log, under ${STATE_DIR}/scratch/, never under ${GATE_DIRS}. Every block of the run writes into that folder, so start the name of each scratch file you name yourself with \`${scratchPrefix}\`.
${FILE_WRITE_NOTE} ${READ_FIRST_NOTE}`;
const roundScratch = (p, round, role) => `${slug(p.id)}-r${round}-${role}-`;

// A file key, not a mode: suite:scoped allows the mid-run red a test-first migration expects.
const SUITE_LINE = SUITE === 'green'
  ? 'Also run the FULL suite to confirm you did not redden it (report full_suite_outcome). When the verification command is already the full suite, its one run counts for both, and full_suite_outcome reports that run.'
  : 'Judge only THIS block\'s scoped tests, since the rest of the suite may be intentionally red mid-run. Report full_suite_outcome="scoped-skip".';
// The display cuts long output and a slow suite outlasts the default timeout, so a gate run logs to a file. A background
// run may not wake a subagent, so the agent polls for an exit-code file, in 30 checks since one can outlast 10 seconds.
const GATE_RUN = (name) => {
  const log = `${STATE_DIR}/scratch/gate-${name}-<build or test>`;
  return `Run each gate command this step names with the shell tool's timeout set to its maximum (600000 ms), and write its entire output to ${log}.log, replacing that log's earlier content. When two gate commands this step names are the same command, run it once, and that run and its build log serve both. Then read the end of that log and the command's exit code. A gate that may outlast that timeout runs through the shell tool's own background option, never with a shell \`&\`, since a job started with \`&\` may stop when its tool call returns. It writes the same log, and once the command exits, its exit code to ${log}.exit, which you delete before you start it. Wait for it with one bounded loop in the foreground, at that same maximum timeout, that checks every 10 seconds whether that exit-code file exists and stops when it does or after 30 checks. Run that loop again until the file exists, then read the exit code and the end of the log once.`;
};
const roundGateRun = (role, id, round) => GATE_RUN(`${role}-${slug(id)}-r${round}`);
const ACC_SUITE_LINE = SUITE === 'green'
  ? 'The EXISTING suite must still be green — reddening it is a regression, not an accepted block.'
  : 'Judge THIS block on its own selector, since the rest of the suite may be intentionally red mid-run.';

// Where each mode keeps the accepted baseline. Commit mode commits each accepted block, so nothing stays staged.
const BASELINE_DEF = COMMIT ? 'HEAD, which holds each accepted block as its own commit' : 'the staged index, or HEAD when nothing is staged';
// No reviewer reads the index, so staged work escapes review in both modes. Only what then carries it differs.
const STAGED_HARM = COMMIT ? 'where no reviewer reads it and the next commit carries it' : 'into the accepted baseline';
// Acceptance compares the unstaged diff against this for regressions.
const ACC_BASELINE_LINE = COMMIT
  ? 'HEAD = accepted baseline, each accepted block one commit (compare against it for regressions).'
  : `\`${GIT} diff --staged\` = accepted baseline (compare against it for regressions).`;
// A full `git diff` of a large diff overflows the tool output, so every reviewer reads the diff in this order.
const DIFF_READ_ORDER = `Read the diff in this order, and never run the entire \`git diff\` at once:
  1. \`${GIT} diff --stat\`.
  2. \`${GIT} diff -- <file>\` for each file it lists, one file per command.
  3. \`${GIT} ls-files --others --exclude-standard\`, then READ each file it lists, since \`git diff\`
     OMITS untracked files. A new file the diff --stat lists is an intent-to-add file, which its per-file
     diff shows in full, so read it there once.`;
// A rewrapped guide shows every line as changed, and the word diff shows it holds no changed word. The blind
// reviewer carries its own word-diff sentence.
const PROSE_HUNK_READ = `Check a hunk that changes only prose, such as comments, string text or documentation, for changed words with \`${GIT} diff --word-diff=porcelain\` and the arguments of the \`git diff\` command that showed it. A rewrap with no changed word needs no further read.`;

// The closing pass takes the number after the last round, so its files sort after every round's.
const CLOSING_ROUND = MAX_ROUNDS + 1;
// The rounds in which every gap fails acceptance. A block that still has gaps after them often loops on rare
// defects the accepted baseline already has, so each later round sorts its gaps as the closing pass does.
const FULL_ROUNDS = 2;
const isLateRound = (round) => round > FULL_ROUNDS && round !== CLOSING_ROUND;
const sortsGaps = (round) => isLateRound(round) || round === CLOSING_ROUND;
// A halt reason names the closing pass, since its file-name number exceeds the round budget the operator set.
const roundName = (round) => (round === CLOSING_ROUND ? `the closing pass (round ${round} in its file names)` : `round ${round}`);
// Names the round so an agent that finds no file for a round does not take the gap for an error. The blind
// reviewer's prompt passes QUALITY_DIR, since no run-state path outside its two gate folders may enter it.
const ROUND_NOTE = (round, dir = LAUNCH_DIR) => `${round === CLOSING_ROUND
  ? `This is the closing pass, numbered round ${round} in its file names, after round ${MAX_ROUNDS} of at most ${MAX_ROUNDS}.`
  : `This is round ${round} of at most ${MAX_ROUNDS}.`} Round numbers count develop rounds, so a later stage has no file for a round that an earlier stage sent back. A round with no blind review has no blind review file. Ignore a round file of this block that this prompt does not name, whichever round or launch wrote it. This launch writes its round files in ${dir}/, where a file exists before its writer runs only when an interrupted attempt of this launch left it.`;

// Every agent also loads the user's CLAUDE.md and auto memory, either of which may set scope another way.
// The prompt's own scope rules, 6a's PRECEDENCE included, carry the policy out, so they are not "other".
const POLICY_LINE = `CHANGE POLICY: ${CHANGE_POLICY}. This policy and the scope rules in this prompt that carry it out settle scope for this run and override any other instruction about scope, including a memory line or a CLAUDE.md.`;
const OWNED_CODE = 'in code no other block of this run owns';
const UNCLAIMED_CODE = `in code this block's text does not exclude and ${OWNED_CODE}`;
// The CODE ZONES bound every change, so this line names the build's aim and the other-block rule.
const PROACTIVE_BUILD = `with the change that has the best long-term result: correct, simple, maintainable and consistent
with the repo. Leave a change that another block of this run owns to that block.`;

// One map of the code for the developer's routing and acceptance's regression items, so they cannot drift.
// Connected code is keyed on the task code, never on the developer's own fixes, so a fix cannot widen it.
// A fix block's task code holds each root cause's sibling paths this block may change, since fix acceptance
// requires them closed. A pulled entry's fix is the block's work too, since its acceptance judges that fix.
const PULLED_TASK_CODE = PROACTIVE ? ", and the code each pulled backlog entry's fix adds or changes" : '';
const taskCode = (mode) => (mode === 'fix'
  ? `the code each ACTIONABLE entry's fix adds or changes, and the sibling paths of each ACTIONABLE entry's root cause that lie ${UNCLAIMED_CODE}${PULLED_TASK_CODE}.
    Every line an ACTIONABLE entry's fix adds or changes is task code in full, so a pre-existing finding on such a line is a task code finding`
  : `the code this block's required changes add or change${PULLED_TASK_CODE}.
    Every line a required change adds or changes is task code in full, so a pre-existing finding on such a line is a task code finding`);
const CODE_ZONES = (mode) => `CODE ZONES - every piece of code lies in one of three zones:
  - Task code: ${taskCode(mode)}.
  - Connected code: the code a reach step from the task code finds, which is its callers and consumers,
    its sibling paths with the same mechanism, duplicates of the same logic, and the comments and docs
    that describe it, apart from code this block's text excludes or another block of this run owns.
  - Other code: everything else.`;
// A fix block's entries are its only scope, so under both policies it leaves to the backlog a defect in
// connected code that its diff neither introduces nor exposes. A focused feature or section block fixes one
// only inside a function or method that holds task code, so its edits stay near what the task already changes.
const connectedFix = (mode) => (mode === 'fix' ? 'none' : PROACTIVE ? 'any' : 'changedFunction');
const CHANGED_FUNCTION = 'a function or method that holds task code';
// Where acceptance excuses a fix of a defect, in the words both its items and the developer's SELF-REVIEW use.
const CHANGE_ZONES = {
  any: 'in task code or in connected code',
  changedFunction: `in task code, in connected code where the change closes a defect the diff introduces or exposes, or in connected code that lies in ${CHANGED_FUNCTION}`,
  none: 'in task code, or in connected code where the change closes a defect the diff introduces or exposes',
};
const changeZones = (mode) => CHANGE_ZONES[connectedFix(mode)];
const CONNECTED_FIX = {
  any: `Fix a pre-existing defect there when its fix is low risk under the RISK QUESTIONS below,
    which you answer for that fix before you write any code for it, and leave every other pre-existing finding there unchanged.`,
  changedFunction: `Fix a pre-existing defect there that lies in ${CHANGED_FUNCTION}, when its fix is low risk
    under the RISK QUESTIONS below, which you answer for that fix before you write any code for it, and leave every
    other pre-existing finding there unchanged.`,
  none: 'Leave every pre-existing finding there unchanged.',
};
const POLICY_STANCE = {
  proactive: `You own the work you touch. Fix each defect in it and in the code around it as far as the ZONE ROUTING below
allows.`,
  focused: 'Make the smallest change that does the task, as a contractor in code that others depend on.',
};
const TOOLS_LINE = 'Use the tools you have, such as web search or a browser, to check how something behaves, and run the project to see a change working when the project says how to run it and the run writes nothing in the repo.';
const ZONE_ROUTING = (mode) => `ZONE ROUTING - what you fix in each zone under this run's ${CHANGE_POLICY} change policy. A pre-existing
  finding is one the accepted baseline already had that the diff neither introduces nor exposes.
  - Task code: hunt it, and fix every finding in it at every tier, a defect the accepted baseline already
    had included.
  - Connected code: fix a finding the diff introduces or exposes there.
    ${CONNECTED_FIX[connectedFix(mode)]}
  - Other code: leave it unchanged. Close a finding the diff introduces or exposes there, such as a build
    break or a regression, at its source in task or connected code. When only a change in other code
    closes it, ESCALATE it (7).
  Hunt only in task code. Read connected code to check your change's effects, and route what you
  notice there by these rules. A fix still follows the DECISION MATRIX's rules for a plan conflict
  (6a, 6b) and a user-only choice (7). Rule 2 of the DECISION MATRIX drops each pre-existing finding
  these rules do not fix, and RECORD below says which of them get a backlog entry.`;
// A fix of a baseline defect that no requirement names changes a baseline behavior, so acceptance needs the
// developer's DECISIONS line to tell it from a regression.
const LOGGED_FIX_TAG = PROACTIVE ? 'PROACTIVE' : 'FOCUSED';
const BASELINE_FIX = 'fix of a defect already in the accepted baseline';
// The user saw each `(default)` note at the approval as a recommendation, so the developer may leave it without the
// proof 6a asks for, and acceptance needs this line to tell a choice from a missed note.
const DEPARTED_TAG = 'DEPARTED';
const departedLine = (id) => `${DEPARTED_TAG} ${id}:`;
// What makes a behavior change part of the block's work, in acceptance's regression rule and the logged-fix line.
const requiredBy = (mode) => (mode === 'fix' ? 'an ACTIONABLE entry' : 'a criterion of this block');
// The source of a construction the developer must follow, in the DECISION MATRIX's regression bullet.
const prescribingText = (mode) => (mode === 'fix' ? "an entry's **Fix:** line" : "the block's text");

// PRECEDENCE must quote the frame's own scope line, or 6a outranks nothing.
const SCOPE_LINE = {
  feature: 'NO scope creep beyond the plan and the fixes the ZONE ROUTING below allows',
  section: 'NO scope creep beyond this block and the fixes the ZONE ROUTING below allows',
  fix: 'NO scope creep beyond what each fix requires and the fixes the ZONE ROUTING below allows',
};

// The developer, fix acceptance and an acceptance that sorts its gaps each append to the project's backlog. A pass
// member's file holds only what its own entries led to, so each block's file is triaged on its own.
// `indent` is the caller's continuation indent, so the lines sit inside the caller's step or bullet.
const backlogRoute = (p, owner, { indent = '   ' } = {}) => p.blocks
  ? `only to the file of the block ${owner}:
${p.blocks.map((b) => `${indent}  - ${b.issues.join(', ')} → ${backlogFile(b.id)} (block "${b.id}")`).join('\n')}
${indent}Count it in backlog_entries and name that block in backlog_blocks.`
  : `to ${backlogFile(p.id)} only.
${indent}Count it in backlog_entries and name "${p.id}" in backlog_blocks.`;
// The list output holds the dedup rule, so no prompt keeps a copy of it.
const BACKLOG_LIST = `Before you append, run \`${ENTRY_CALL} list --dir ${shq(BACKLOG_DIR)} --path '<the path the new entry names>'\` and do what it prints.`;
// `file` and `blockId` arrive shell-quoted, or as a quoted placeholder for a pass member.
const entryCheck = (file) => `${ENTRY_CALL} check ${file}`;
const entryNew = (file, blockId, flags) => `${ENTRY_CALL} new --file ${file} --block ${blockId} --run ${shq(RUN_ID)} ${flags}`;
const entryClosedBy = (entry, id, round) => `${ENTRY_CALL} closed-by --dir ${shq(BACKLOG_DIR)} --entry ${entry} --block ${shq(id)} --round ${round} --run ${shq(RUN_ID)}`;
// `fixText` is a fixed **Fix:** text the engine gives, rendered on its own line.
const entryFill = (file, { title, what, fix, fixText = '' }, indent) => `${indent}Do what it prints. The entry's title holds ${title},
${indent}its **What:** holds ${what} and its **Fix:** holds ${fixText ? `this text:
${indent}  ${fixText}` : `${fix}.`}
${indent}Then run \`${entryCheck(file)}\` and fix each problem it prints.`;
// `indent` is the caller's continuation indent, as in backlogRoute.
const backlogEntryTool = (p, item, indent) => {
  const file = p.blocks ? `'<that file>'` : shq(backlogFile(p.id));
  const blockId = p.blocks ? `'<that block id>'` : shq(p.id);
  return `Write each entry with this command:
${indent}  ${entryNew(file, blockId, "--file-ref '<path>:<line>' --severity <low|medium|high|critical> --category <category> --size <trivial|small|medium|large> --decision <ACTIONABLE|NEEDS_USER>")}
${entryFill(file, { title: '<title>', what: `<the ${item}, the input or path that reaches it, and its harm>`, fix: '<the change that closes it>' }, indent)}`;
};

// The one rule every backlog writer applies to an entry's decision, so a later run builds a clear small fix
// without triage and the user sees only the entries that hold a choice.
const DECISION_RULE = `Set the entry's "- decision:" line by one rule. ACTIONABLE when the entry is a defect or a cleanup with one clear fix, its size is trivial or small, and the fix changes no user-visible behavior, stored data or public contract. NEEDS_USER otherwise, such as a feature, a refactor, a choice between fixes, or a fix that changes user-visible behavior. A later run builds an ACTIONABLE entry without triage, and a NEEDS_USER entry waits for the user.`;

// Case 7's proceeding branch also writes DISMISSED: the blind reviewer never sees DECISIONS (see
// GATE_DIR), so it would flag the escalated default every round until the block parks.
const MATRIX = (p, round) => {
  const { id, mode } = p;
  return `DECISION MATRIX — for each ambiguity or finding, route it yourself IN ORDER (first match wins):
  1. Not a real problem / false positive → DROP + LOG.
  2. A pre-existing finding, at any tier, that the ZONE ROUTING above does not fix → DROP + LOG.
  3. Stops the build/tests/verification → FIX it where the ZONE ROUTING above places the fix, or
      ESCALATE it (7) where that routing says to.
  4. A finding the ZONE ROUTING above fixes, at any tier, that does not conflict with the plan → FIX.
      A conflict with the plan still goes to 6a or 6b.
  5. Needed to satisfy the spec / wire this block in → FIX (an unreachable or incomplete block is not done).
      A piece the plan's prescribed text leaves out is this case, not a conflict, so it takes no amendment.
      An exception to a rule the plan states is a conflict (6a or 6b), never a left-out piece.
  6a. Conflicts with the plan AND you VERIFIED that what the plan PRESCRIBES is itself defective (you
      reproduced it, or demonstrated the failure path, to the same evidence bar as any FIX)
      → FIX it: the verified defect outranks the prescription. LOG an amendment.
      PRECEDENCE — that verified defect also outranks the "${SCOPE_LINE[mode]}"
      instruction above and the CONVENTIONS rubric. Everywhere else the plan and the conventions
      still bind.
  6b. Conflicts with the plan, and you did not verify that the plan's prescription is defective
      → DROP + LOG, in the LATER reason form below, once a read or probe showed the prescription works
      as written. A conflict that no read or probe settles goes to 7.
  7. A choice that changes user-visible behavior, stored data or a public contract, and that the plan,
      the code, the CONVENTIONS and a quick check cannot settle, OR a blocker you cannot resolve in scope
      → ESCALATE + LOG.
  8. Any other open choice: weigh its benefit (what it improves, and how likely an input reaches it)
      against its cost (diff size, regression risk, scope). Benefit clearly ahead → FIX. Benefit not
      clearly ahead, or a different block's work → DROP + LOG.
  • Every finding and gap BUILD hands you ends FIXED, LOGGED to the DISMISSED file, AMENDED (6a) or ESCALATED (7)${round === CLOSING_ROUND ? `,
    or, in this closing pass, RECORDED as BUILD says` : ''}. None is dropped silently.
  • A finding a reviewer RE-RAISED as "CONTESTS DISMISSAL": do NOT re-drop it — FIX it, or if it is
    truly a user-only call, ESCALATE it. A contested pre-existing finding that the ZONE ROUTING above
    does not fix goes to 7, with the default of leaving it unchanged, since that routing bounds every
    change you make.
  • A REGRESSION that a review of this block names, a blind review included, or that the acceptance review
    counted, and that you confirm against the code, or one your SELF-REVIEW found, is a bug, so never DROP
    it under 1, 2, 6b or 8. FIX it at any tier (6a when the fix conflicts with the plan), or ESCALATE it (7)
    with the default you took when only a change in other code closes it. When the regression is
    ${DOC_REGRESSION}, in code this block's text excludes, ESCALATE it (7), with its backlog entry when it
    lies ${OWNED_CODE}, and its ESCALATED line stands beside any earlier SKIPPED line for the same place.
    A regression that a construction ${prescribingText(mode)} prescribes causes is fixed under 6a, with an
    amendment that cites the regression as its defect evidence. When that fix would change a choice that
    ${prescribingText(mode)} says the user made, it goes to rule 7's branch that cannot proceed, so the
    block parks with the user's question in ${questionFile(id)}.${mode === 'fix' ? '' : `
  • A note of the block's \`### Design\` section marked \`(default)\` is a recommendation. When another outcome
    is better, build that one, with no proof of a defect and no amendment, and log it under DEPART below. This
    bullet wins over 6a, 6b and 7 for such a note.`}

LOGGING is your ONLY output besides code. Keep it minimal and unambiguous:
  • DROP (1, 2, 6b or 8): append ONE terse line to ${dismissedFile(id)} (create ${GATE_DIR}/ if it does not exist) when no line there that is in force covers the finding yet. A retired line covers nothing, so decline again with a new line:
      \`<file:line, or the class of places it covers> — <finding gist> — SKIPPED: <reason, ≤15 words>\`
    Name one place by its file:line, or the class of places the line covers, such as every caller of a
    function. The reason must hold for every place the line names.
    The blind reviewer cannot read the plan, so the reason must be decidable from the code alone: never
    cite a plan id, block id, issue id or plan clause. One reason form is the exception, for a decline
    whose reason is that ${LATER_CASES}. Its entire line is:
      \`<file:line> — <finding gist> — ${LATER_REASON} <file:line of that code>\`
    The blind reviewer skips such a line, and acceptance checks it against the plan.
    A false-positive reason cites the file:line that refutes the finding.
    Every SKIPPED reason states a fact you checked this round: the file and line you read, or the command you
    ran and its output. Settle a finding you can neither confirm nor refute with a read or a probe, fix
    it, or escalate it (7).
  • RECORD (2 or SIBLINGS): when you DROP + LOG a real pre-existing defect at low or above
    ${OWNED_CODE}, under rule 2 or as a sibling path the SIBLINGS phase leaves unchanged, also
    append ONE entry for it
    ${backlogRoute(p, "whose entry's fix led you to the defect", { indent: '    ' })}
    ${PROACTIVE ? 'A false positive gets no entry, and a nit dropped under rule 2 or SIBLINGS goes under CLEANUP below.' : 'A false positive and a nit dropped under rule 2 or SIBLINGS get no entry.'}
    ${BACKLOG_LIST}
    ${backlogEntryTool(p, 'defect', '    ')}
    A DISMISSED line that covers a class of places gets one entry. Its "- file:" line names the first
    place, and its **What:** names the class.
    ${DECISION_RULE}
    When you append a ${LOGGED_FIX_TAG} line below, list the entries of the file the fix changes with the
    list command above, and for each listed entry whose status is open or needs-attention and whose
    defect that line's fix closes, run:
      ${entryClosedBy("'<entry id>'", id, round)}
  • RETIRED (a backlog entry the block retires): when the block's text names a backlog entry as retired or superseded,
    run this, with the block's change as the fix:
      ${entryClosedBy("'<that entry id>'", id, round)}
${PROACTIVE ? `  • CLEANUP (this run's change policy): append ONE entry for each cleanup outside task code,
    ${OWNED_CODE}, that you noticed and did not make, such as a nit. Route, count,
    dedup and number it as a RECORD entry. It takes RECORD's shape with "- category: cleanup" and no
    "- severity:" line. Its **What:** names the cleanup, the code it touches and what it improves.
` : ''}  • FEATURE (both change policies): append ONE entry for each feature or refactor you noticed that lies outside
    this block's scope, ${OWNED_CODE}, instead of building it. Route, count, dedup and number it as a RECORD entry. It
    takes RECORD's shape with "- category: feature", "- decision: NEEDS_USER" and no "- severity:" line.
    Its **What:** names the feature or refactor, the code it touches and what it adds or improves.
  • AMEND (6a): append ONE entry to ${amendedFile(id)}:
      \`## Plan amendment: ${id} r${round}, launch ${LAUNCH_N}\`
      then the plan clause you overrode (QUOTED verbatim), the defect (file:line + one line on why it is
      real), and what you built instead.
    Then append ONE POINTER line to ${DECISIONS}: the block id, the round, the launch, the defect's
    file:line, and the path ${amendedFile(id)}, with NO plan text. Count every entry you wrote in plan_amendments.
${mode === 'fix' ? '' : `  • DEPART: append ONE line to ${DECISIONS} for each \`(default)\` note you departed from, unless a line
    there already names the outcome you built and the reason you give:
      \`${departedLine(id)} note <n> — <the outcome you built> — <why it is better>\`
`}  • ESCALATE (7), in one of two branches:
    - You CANNOT proceed without the answer: append a FULL, self-contained entry to ${questionFile(id)} (all
      the detail the user needs to decide) under the heading \`## Question: ${id} r${round}, launch ${LAUNCH_N}\`, and set
      needs_user=true (this block stops and is parked, and the park copies the entry into its backlog entry).
    - You can proceed with a defensible default: append an entry to ${DECISIONS} (the choice, the
      options, the default you took and why), leave needs_user=false, AND append ONE terse line to
      ${dismissedFile(id)} (create ${GATE_DIR}/ if it does not exist) in the DROP line format above, even when a SKIPPED line already covers the finding, its reason
      \`ESCALATED: <the default you took, ≤15 words>\`, because the blind reviewer is NOT shown ${DECISIONS}
      and would re-raise your default every round until this block parks.
      Also append ONE backlog entry for it when the choice lies ${OWNED_CODE}, routed, counted, deduped and
      numbered as a RECORD entry. It takes RECORD's shape with "- category: decision", "- decision: NEEDS_USER"
      and no "- severity:" line. Its **What:** states the question and the default you took, and its **Fix:**
      states the other option. When the default lies in code this block's diff adds or changes, pass
      --parked-with ${shq(id)} to RECORD's new command, since a park removes that code from the tree.
    Write to ${questionFile(id)} only a question the user must answer before a block can finish. Never write an
    informational note, a test observation, a chore or a default you took to it.
  • ${LOGGED_FIX_TAG} (this run's change policy): append ONE line to ${DECISIONS} for each ${BASELINE_FIX}
    that you made, in any zone, without ${requiredBy(mode)} requiring it, and that no earlier round
    logged, naming its file:line, what changed and why:
      \`${LOGGED_FIX_TAG} ${id}: <file:line> — <what changed> — <why>\`
Make THIS block correct, testable and production-safe, make the
fixes the ZONE ROUTING allows, and touch nothing else.`;
};

// Acceptance grades blind reviews on this text too, so it and the blind reviewer draw one line.
const NIT_GRADE = `  nit      - not wrong and no effect on behavior, but it hurts clarity or maintainability.
A comment, docstring, string or doc that is wrong, or that misleads a reader, is a defect graded low or
higher by what the misled reader would do. It is never a nit.
Duplicated logic whose copies already disagree is a defect graded by the harm of the disagreement. It is
never a nit.
A risky path the diff adds with no test, such as an error path, a branch on outside input or a write to
stored state, is a defect graded low or higher. It is never a nit.`;
// audit grades each issue on the same SEVERITY_GRADES text, so a grade means the same in both engines.
const SEVERITY_SCALE = `${SEVERITY_GRADES}
${NIT_GRADE}
NITS include: an overlong comment, or one that restates the code; a comment that breaks the
CONVENTIONS' comment rules; an unclear name, or one inconsistent with its neighbours; dead code the
diff adds (an unused import, variable, parameter, function or branch); a magic number or string with
no named constant; small duplication inside the diff whose copies agree; a redundant line or
condition; control flow nested deeper than its logic needs; a function that mixes I/O with processing
against the CONVENTIONS.`;

// The gap kinds of acceptance's risk audit each return risk_misclassified, and the blind review that verdict triggers
// reads the entire block diff. RISK_GAPS (the developer's rule for a listed gap), gapBar and, for
// SWEEP_GAP, the risk_misclassified schema description render them. riskAuditStep and sweepCheck state them in their own words.
const WRONG_RISK_ANSWER = 'a wrong risk answer';
const SWEEP_HEADING = '## Sweep';
const SWEEP_GAP = 'a sweep line that is missing, leaves out a hit the change left wrong, or disagrees with the change';
// A copy that still holds a changed rule's old wording matches no search of the new wording, so the sweep searches the old one.
// A search that keeps neighbouring text, or a phrase that wraps, misses each copy whose surroundings or line breaks differ.
const SWEEP_SEARCH = 'by its old wording, and by its new wording too when other text must repeat it, each search holding only the part that every copy holds, since copies differ in the text around it and in where a line wraps';
// Acceptance reads every hit inside the round's own hunks, so only a hit outside them needs a sweep line.
const SWEEP_NEED = "when a line outside the round's hunks holds it, so a name the round only adds needs none";
// A generated file repeats each hit of its source, so a search may leave it out once a check proves the two agree.
const GENERATED_EXCLUDE = 'an exclude pathspec, such as `. :!<path>`, that leaves out a generated file a command the gates or the conventions name proves matches its source';
const CHANGED_PATH = "a path that changed after its round's snapshot";
const RISK_GAPS = `A gap for ${WRONG_RISK_ANSWER}, for ${SWEEP_GAP}, or for ${CHANGED_PATH},`;
// A reviewer's finding, its suggested fix and a fix entry's **Fix:** line can each be wrong, so the developer
// confirms each before it acts.
const SUGGESTION_CHECK = "check it against the text it changes, the block's text and every sibling text that must agree with it, such as other call sites, the same string or rule elsewhere, and the docs that describe the behavior. Confirm any command, flag or behavior it relies on that the repo does not already use the same way.";
const REVIEW_CLAIMS = `A review is another agent's claim. For each finding and gap, confirm it yourself against the current code, by reading the place it cites and following the input or path it names, or by running the check it names. A finding you refute is dropped under the DECISION MATRIX's false-positive rule (1), with the file:line that refutes it. Its suggested fix is a hint, never an instruction. Before you apply any part of it, ${SUGGESTION_CHECK} Build the fix that closes the confirmed cause, which may differ from the suggestion. A suggested fix that changes what the block's text states, or adds an exception to it, is applied only under the DECISION MATRIX's rule 6a, since a blind reviewer never reads the plan. A finding raised as "CONTESTS DISMISSAL" follows the DECISION MATRIX's rule for a contested dismissal, never rule 1.`;
// What every reviewer gives in place of a fix to apply, since the developer confirms it under REVIEW_CLAIMS.
const FIX_DIRECTION = 'a fix direction you checked against the code it would change';

// Shared by the blind reviewer and the developer's SELF-REVIEW, so both read a diff with one reach step and one checklist.
const REACH = `REACH: for every function, constant, field, string or rule the diff changes, and every file or folder
name, or path, that the changed code writes, renames or moves, whose readers find it by that name, grep its callers
and consumers, its sibling paths with the same mechanism, duplicates of the same logic, and every
comment or doc that describes the old behavior. A defect there that the diff introduces or exposes
counts as introduced by this diff. When a fact must be stated in more than one place, keep it in as few
places as possible, at most one copy for users and one for agents, and update every copy in the same change.
A tool's own usage text, header comment and messages, and the text that documents that tool, count toward
neither limit. A review reports a copy beyond those, a copy the diff leaves out of date, or two copies of
one fact that disagree, as a finding.`;
const CHECKLIST = `CHECKLIST:
  - build and tests: anything that breaks the build or tests;
  - correctness and edge cases: empty, missing, blank, multi-valued, unicode, case-folded, huge and
    numeric inputs, platform path forms, and a value computed right but reported wrong;
  - crash-safety and resume: a crash between a state change and its record, a resume that repeats or
    skips a step, a partial write, a leaked temp file or handle, two processes on shared state;
  - error contract: an expected failure that escapes the project's error path, a failure returned in
    a success shape, a message that hides the cause or the way to recover;
  - consistency: the same concept shaped differently from its established counterpart in the repo
    (cite the counterpart's file:line), a problem the repo already solves re-solved another way;
  - completeness: behavior the diff gives some inputs or sibling paths and skips for others, such as
    a container, an enum value, a domain or a cleanup step;
  - tests the diff adds or changes: a test that still passes with the code under test broken, test data in
    which a wrong result equals the right one, a stub that replaces the behavior under test, a risky path
    the diff adds with no test;
  - prose accuracy: a comment, docstring, string or doc the diff adds or leaves that the code
    contradicts or that now misleads;
  - security, where the diff touches a trust boundary: untrusted input reaching a path, command,
    query or page, a secret reaching a log, result or error;
  - maintainability: the nit list in the scale above.`;

// The developer's SELF-REVIEW and acceptance's regression rule share this wording, so they cannot drift.
const DOC_REGRESSION = "a comment or doc sentence that was true in the accepted baseline and that this cycle's diff made false";
// One rule for both acceptance frames, so they cannot drift. Its removed-defect item repeats the zones the
// developer's rules let it change, which nothing else checks.
const regressionRule = (id, mode, dismissedAbsent, pulledNone) => {
  const prescriber = mode === 'fix' ? "an entry's **Fix:**" : "this block's own text";
  return `${CODE_ZONES(mode)}
A regression is any behavior the accepted baseline (${BASELINE_DEF}) gave a caller or
input, a third-party one included, that this cycle's work breaks or changes without
${requiredBy(mode)} requiring it. A change counts as required only when ${requiredBy(mode)} names that change.
A break that a prescribed construction causes, which ${requiredBy(mode)} does not name, is not required,
so it is a regression. Not a regression:
  - a test the gate step's suite rule allows to be red.
  - a line number that another file cites, since every edit moves lines.
  - a removed defect: a change that closes a finding an earlier review of this block named, the same
    defect on a sibling path of a change ${requiredBy(mode)} requires or of such a finding, or a defect
    that a "${LOGGED_FIX_TAG} ${id}:" line in ${DECISIONS} names. It is not a regression only when you
    confirm from the code that the baseline behavior it removes was itself that defect, that the change
    alters no other behavior, that it lies ${UNCLAIMED_CODE}, and that it lies ${changeZones(mode)}.${PROACTIVE && !pulledNone ? `
  - a behavior change that closes the defect of a backlog entry ${pulledFile(id)} lists. It is not a
    regression only when you confirm from the code that the baseline behavior it removes was that
    entry's defect and that the change alters no other behavior.` : ''}
Every other such break or change is a regression. So is ${DOC_REGRESSION}. Count each one, even when
${prescriber} prescribes the construction that causes it, and even when you judge the path
rare, inherent, or unreached by any current caller. Those calls are the developer's, never yours. The
developer fixes it, with an amendment when ${prescriber} prescribes it, or escalates it
when only a change in other code closes it.${dismissedAbsent ? '' : ` Once the developer's ledger holds one, the
OVERRIDE rule above governs it.`}`;
};
// A temporary index exports the tree, since `git archive` drops each export-ignore path. `mkdir` refuses a leftover
// export, and `--reset`, unlike `-m`, still writes every file over the stale index an interrupted export leaves.
const baselineExport = (p, round, indexTree) => {
  const folder = `${STATE_DIR}/scratch/${roundScratch(p, round, 'acc')}baseline`;
  return ` \`(b=${dqPath(folder)}; mkdir "$b" && GIT_INDEX_FILE="$b.i" ${GIT} --work-tree="$b" read-tree --reset -u ${indexTree} && rm "$b.i")\` exports it, tracked files only, no installed dependencies or build output. Delete the export ${sortsGaps(round) ? 'once every gap is sorted' : 'after this step'}.`;
};
const regressionStep = (p, round, indexTree) => `REGRESSION: compare the unstaged diff against the accepted baseline.${indexTree ? baselineExport(p, round, indexTree) : ''} Confirm that no
   previously-accepted behavior was changed or broken, apart from a change that meets an item of the
   "Not a regression" list above.`;
// Mirrors what each ACCEPTANCE_FRAME prompt checks. A change to one needs the same change to the other.
const regressionExcuses = (mode) => `Acceptance does not count as regressed a removed defect (a real defect that an earlier review finding or a ${LOGGED_FIX_TAG} line in DECISIONS.md names, or the same defect on a sibling path of such a finding or of a fix this block requires) that lies ${UNCLAIMED_CODE}, and ${changeZones(mode)}.${PROACTIVE ? ' Nor does it count a change that closes the defect of a pulled backlog entry and alters no other behavior.' : ''}`;
// The tree-check exemption, rendered by the developer's RISK_CHECK and by acceptance's treeCheck.
const TREE_EXEMPT = 'untracked build output or a cache that a gate or test run regenerates';
const RISK_CHECK = `that each risk answer of a round no blind review judged holds against that round's own hunks, that the sweep of the latest such round lists each changed name or phrase of that round's hunks that a line outside them holds, leaves no \`uncovered:\` line of the risk tool for a name that round removed or renamed, and each hit it marks unaffected still agrees with the change and a rerun of each line's search finds no hit the line leaves out that the change left wrong, that a search of each changed or removed rule phrase, message or name ${SWEEP_SEARCH} finds no hit the sweep leaves out that the change left wrong, and that the tree it stages differs from the snapshot your CLASSIFY phase returns only in ${TREE_EXEMPT}`;
const ACCEPTANCE_CHECKS = {
  feature: `After the blind review, when one runs, acceptance checks that every acceptance criterion and \`### Design\` note of this block holds with a file:line, test or command-output locator, that the feature is reachable from real entry points, that every earlier review finding is closed or declined, that no behavior of the accepted baseline regressed, ${RISK_CHECK}, and that the gate is satisfied. ${regressionExcuses('feature')}`,
  section: `After the blind review, when one runs, acceptance checks that every acceptance criterion and \`### Design\` note of this block holds with a file:line, test or command-output locator, that every call site this block owns is converted, that every earlier review finding is closed or declined, that no behavior of the accepted baseline regressed, ${RISK_CHECK}, and that this block's gate meets its expectation. ${regressionExcuses('section')}`,
  fix: `After the blind review, when one runs, acceptance checks that each FIXED entry closes its root cause on every sibling path, that each STALE entry is absent from the current code, that the diff touched no entry that is not ACTIONABLE and skipped or left unreported none that is, that every earlier review finding is closed or declined, that no behavior of the accepted baseline regressed, ${RISK_CHECK}, and that the gate is satisfied. ${regressionExcuses('fix')}`,
};
const PHASES = 'the six phases PATTERNS, BUILD, HARDEN, SIBLINGS, SELF-REVIEW and CLASSIFY, in this order';
// The developer's CLASSIFY phase, the closing pass and acceptance's risk audit all render these, so a
// judgment and its audit read the same questions.
const RISK_QUESTIONS = `RISK QUESTIONS - answer each one for a change:
  - Systems: does the change need edits in more than one system to stay consistent?
  - Paths: does it add or change many branches, loops, error paths or state transitions?
  - Critical code: does it touch data writes, deletion, security, concurrency, a public contract, or code
    whose behavior is hard to follow?
  - Assumptions: does it rest on a judgment call or an assumption that an input, a platform or a caller
    could falsify?
Each answer cites its evidence, such as a file:line or a count of the branches or systems the change adds
or touches, or is "no". A doubtful answer counts as yes. A change is low risk when every answer is no.`;
// A temporary index holds the snapshot, since the real index holds the accepted baseline and `git add -A` on it
// would stage this block's work. `--git-path index` finds a linked worktree's own index.
const SNAPSHOT_LINE = 'Snapshot:';
// `role` keeps acceptance's own snapshot apart from the developer's file of the same round.
const snapshotIndexArg = (id, round, role = '') => dqPath(`${STATE_DIR}/scratch/snapshot-${slug(id)}-r${round}${role ? `-${role}` : ''}.index`);
const snapshotCommands = (index) => `     cp "$(${GIT} rev-parse --path-format=absolute --git-path index)" ${index}
     GIT_INDEX_FILE=${index} ${GIT} add -A
     GIT_INDEX_FILE=${index} ${GIT} write-tree`;
// Only the printed tree id is used later, so the index copy is scratch once the commands end.
const SNAPSHOT_DELETE = 'Delete the temporary index file once the last command has printed the tree id.';
// Last, so the judgment covers every change the earlier phases made. The snapshot is the first line of the
// risk file, so acceptance can show this round's own hunks, since git holds one cumulative unstaged diff.
const CLASSIFY_STEP = (id, round, base) => `CLASSIFY: judge the risk of each change this round made, in any phase, under the RISK
   QUESTIONS below, and record each judgment in ${riskFile(id, round)}. First take a snapshot of the working
   tree after your last change, with these commands, which write a temporary index file (create ${STATE_DIR}/scratch/ if
   needed) and never the real index. The last command prints the tree id, which you also return as risk_snapshot:
${snapshotCommands(snapshotIndexArg(id, round))}
   ${SNAPSHOT_DELETE} Then run \`${riskCheckCommand(riskFile(id, round), '<that tree id>', base)}\`. This risk tool
   holds the file's format. When the file is missing, it prints the format and a skeleton and writes no file,
   so write the file from that skeleton. Otherwise it
   names each problem in the file, such as a format error, a ${SNAPSHOT_LINE} line an interrupted attempt of this launch left, or a hit
   a search finds that the file leaves out. The command leaves an existing file in place, so Read it, then replace its entire content. Then run the command
   again until it prints ok. The sweep's goal is that no line outside this round's hunks, in code, a test, a doc, a
   comment or a prompt, still says something the round made false. Add a sweep search for each name, value, message,
   rule phrase or field this round changed, ${SWEEP_NEED}. The tool's
   \`uncovered:\` lines name only some of them. A changed field, return value, file format or output that other
   code or prompts read needs a search that finds those readers. Search a changed or removed rule phrase,
   message or name ${SWEEP_SEARCH}. When the round adds a member to a set that other text lists, such as a field of an
   agent's return schema, an enum value or a rule, also search for an existing member of the set, which
   finds each text that lists it. The format the tool prints holds the forms that keep a sweep short: a
   \`word:\` search, a count line for a file, an exclude for a generated file and a heading with no search.
   Return review_needed=false only when the command's last line reads \`low risk: yes\`, and true otherwise.
${RISK_QUESTIONS}`;
const PATTERN_STEP = `PATTERNS: before you write code, find how the repo already does the same kind of thing, such
   as its names, data shapes and error path, and follow it where the block does not prescribe otherwise.`;
// PHASE_NOTES renders it, since BUILD, HARDEN and a later phase's fix each add tests. An edit restores a break because
// the block's work is unstaged, so a git restore of the file would drop it.
const TEST_RULES = `TESTS: each test you add, in any phase, fails when the behavior it covers is wrong.
  - Data: pick input that makes a wrong result differ from the right one, such as unsorted values, a different
    value in each row, more items than a limit, and settings that differ from their defaults.
  - All items: behavior that holds for every item of a kind gets one test over all of them, taken from the
    code's own list, so a new item is covered without a new test.
  - Real code: a stand-in replaces only what a test cannot run, such as a network, a clock or a window. When a
    reply was saved from an outside service, such as in a file the block names, copy it into the repo's test
    data with each secret and each piece of personal data replaced, and the service's stand-in gives back that
    reply. A case that needs other values changes a copy of that reply and keeps its field names and types,
    unless it tests an error reply or a malformed one.
  - Order: a stored value that more than one part writes gets one test, in place of tests of single orders. It
    runs the value's events in random orders from a fixed seed on the real code, and checks after each event
    the rules that must hold. Use the property testing library the repo has, and add no dependency.
  - Seen to fail: break the behavior the test covers, run that test alone, see it fail, and restore the code
    with an edit, never with git, before the next break. One break per behavior is enough. When the test
    still passes, improve it, or DROP + LOG why the break changes no behavior. A test you saw fail before its
    code was built or fixed needs no break.`;
// A phase after BUILD changes code after BUILD's gate run, so the reported outcome must come from a later run.
// One run after the last such phase, since a re-run in each phase repeats a slow suite.
// A carry round (`carryFrom` set) starts on a tree whose gate the round before already satisfied.
const PHASE_NOTES = (carryFrom) => `Each phase after BUILD, while it works, runs only a targeted test of the code it changes, such as one
test file, when the repo has one, and never the gate. A phase with nothing to do for this round's changes is
skipped, such as HARDEN after a change to comments alone, or SIBLINGS when the round made no fix.
When any phase after BUILD changed code, run the gate once more under BUILD's rules after the last such
phase and before CLASSIFY. That run's outcome is the one you report. When no phase after BUILD changed
code, BUILD's run is the one you report.${carryFrom === null ? '' : `
A round that changes no file of the TARGET REPO runs no gate and reports test_outcome "not-run". The engine
then carries round ${carryFrom}'s gate result when your CLASSIFY snapshot shows the tree unchanged.`}
${TOOLS_LINE}
${TEST_RULES}`;
const HARDEN_STEP = `HARDEN: in the code this round added or changed, handle edge cases, handle each expected failure
   with a message that names its cause, log where the repo logs, add a test for each risky path, and
   clean up the code you wrote, at every tier of the SEVERITY scale below.`;
// "In any phase" covers a SELF-REVIEW fix, which comes after this phase.
const SIBLING_STEP = `SIBLINGS: when you FIX a finding in any phase or make a fix this block requires, grep for
   every sibling path with the same mechanism, and fix each one the ZONE ROUTING above fixes.
   DROP + LOG every other sibling by its file:line, or log the class it belongs to. A sibling in code
   this block's text excludes, or that another block of this run owns, is DROP + LOG wherever it lies,
   in the LATER reason form below, apart from a regression, which the REGRESSION bullet of the DECISION
   MATRIX routes.`;
// The developer applies the blind reviewer's scale, reach step and checklist first, so a finding it routes costs
// no review round. Its scope stops at its own round's code, since each earlier round had its own self-review.
const SELF_REVIEW = (mode) => `SELF-REVIEW: before you return, apply the SEVERITY scale, the REACH step and the CHECKLIST
   below to the code this round changed or read: the part of your unstaged diff, new files included, that
   this round changed, and the code you read in this round, such as the callers and consumers the REACH
   step names. Code that earlier rounds changed and that this round neither changed nor read is out of
   this phase's scope, since each earlier round's self-review judged that round's code, and each blind
   review judges the entire block diff.
   Hunt the task code in that scope for every finding at every tier. In the connected code in that
   scope, check your change's effects. Route each finding through the ZONE ROUTING above and the
   DECISION MATRIX below.
   In the REACH step, skip a sibling grep that the SIBLINGS phase already ran on the same code in this round.
   A regression here is a behavior of the accepted baseline that the acceptance check below counts as
   regressed, or ${DOC_REGRESSION}.
   ${ACCEPTANCE_CHECKS[mode]}
${SEVERITY_SCALE}

${REACH}

${CHECKLIST}`;

// =============================================================================
// Role prompts. DEVELOP_FRAME and ACCEPTANCE_FRAME switch on mode. The blind critic sees no plan.
// A role unit reads no name of the entry, so each wrapper builds its role's input record at each call.
// =============================================================================
const featureDevelop = (p, round, site) => featureDevelopPrompt({
  GATES, PROACTIVE, blockRef, ENV: env(roundScratch(p, round, 'dev')), SUITE_LINE, roundGateRun, ROUND_NOTE,
  POLICY_LINE, PROACTIVE_BUILD, SCOPE_LINE, MATRIX, PHASES, CLASSIFY_STEP, PATTERN_STEP, PHASE_NOTES, HARDEN_STEP,
  SIBLING_STEP, SELF_REVIEW,
}, p, round, site);

const sectionDevelop = (p, round, site) => sectionDevelopPrompt({
  GATES, PROACTIVE, blockRef, ENV: env(roundScratch(p, round, 'dev')), SUITE_LINE, roundGateRun, ROUND_NOTE,
  POLICY_LINE, PROACTIVE_BUILD, SCOPE_LINE, MATRIX, PHASES, CLASSIFY_STEP, PATTERN_STEP, PHASE_NOTES, HARDEN_STEP,
  SIBLING_STEP, SELF_REVIEW,
}, p, round, site);

// A pulled entry's own run syncs it, or its park entry carries its work, so the block built from its file never builds it.
// args --backlog cuts a released parked-with entry's line, so a line that stands marks a held entry.
const PULLED_ENTRY_RULE = 'An entry of this block that carries a "- pulled:" line counts as not ACTIONABLE, since another block\'s developer took it. An entry of this block that carries a line that starts with "**Parked with:**" counts as not ACTIONABLE too, since the code it names sits on that block\'s branch or is not built yet.';
// A lone fix block's file and its row's `issues` list every entry, closed ones included. Only a pass member's `issues`
// leaves the closed ones out, and a closed entry reported STALE would sync over its `fixed` status.
const CLOSED_ENTRY_RULE = 'An entry of this block whose "- status:" reads fixed or stale was closed by an earlier run. In every step below the developer works no such entry and returns no result for it, and acceptance does not count one as left unreported. A SKIPPED result for such an entry is no gap.';
// The backlog triage records the user's decision as a line after the entry's **Fix:** line (guide §10 step 3).
const TRIAGE_RULE = 'An entry\'s **Triage:** line, when it has one, holds the user\'s decision on that entry. It settles each choice the entry\'s **Fix:** line leaves open, and it wins where the two differ.';
// A fix frame states the rule for every entry, so a pulled-entry text in a fix prompt leaves it out.
const pulledTriage = (p) => (p.mode === 'fix' ? '' : ` ${TRIAGE_RULE}`);
// The last line of a park entry whose branch holds pulled fixes. Only whoever closes that entry can close them.
const pulledLine = (ids) => `Pulled: ${ids}, whose work this entry's branch holds. Once this entry is fixed and landed, set each of them fixed and remove its "- pulled:" line. Once this entry is skipped, or set stale while its block is rebuilt from todo, remove only that line.`;
// The statuses a developer last reported, as `[id, status]` pairs, one indented line each.
const reportedLines = (pairs, none) => pairs.map(([id, status]) => `     - ${id}: ${status}`).join('\n') || `     (${none})`;
const fixDevelop = (p, round, site) => fixDevelopPrompt({
  GATES, blockRef, ENV: env(roundScratch(p, round, 'dev')), SUITE_LINE, roundGateRun, ROUND_NOTE, POLICY_LINE,
  SCOPE_LINE, MATRIX, SUGGESTION_CHECK, PHASES, CLASSIFY_STEP, PATTERN_STEP, PHASE_NOTES, HARDEN_STEP, SIBLING_STEP,
  SELF_REVIEW, PULLED_ENTRY_RULE, CLOSED_ENTRY_RULE, TRIAGE_RULE, reportedLines,
}, p, round, site);

const DEVELOP_FRAME = { feature: featureDevelop, section: sectionDevelop, fix: fixDevelop };

// The entries whose branches round 1 restores. One wording keeps the restore and the landing on the same set.
const BRANCH_ENTRIES = 'each ACTIONABLE entry whose "- status:" is absent, open or needs-attention and that carries a "- branch:" line';
// A FAILED entry's restored work may be reverted, so only a verified fix proves the landed block holds that
// branch's work.
const LANDED_BRANCHES = `each distinct branch that the "- branch:" line of ${BRANCH_ENTRIES} names, when this verdict
   returned a fix_check with actually_fixed=true for every such entry that names it`;
// An origin block's own criteria, which a park entry's **What:** may not list, since it copies only why the block parked.
// A `(default)` note is left out, since the DECISIONS file that logs a departure from it stays with the run that parked the block.
const ORIGIN_CRITERIA = `every acceptance criterion and every \`### Design\` outcome not marked \`(default)\` of each block its "- origin:" line names (\`${blockCommand({ planPath: '<plan file>', id: '<block id>' })}\`
prints a block), and, for a feature or section block, the reachability of its work from real entry points`;
// A park entry links a branch that holds a parked block's work. The restore follows the clean-baseline
// check, so the restored diff is the only unstaged work, and both reviewers read it as this block's.
// A 3-way apply implies --index, so every apply runs on a copy of the index and the real index never changes.
// Every apply runs before any intent-to-add, so undoing a failed restore leaves the index untouched.
const restoreIndexArg = (id) => dqPath(`${STATE_DIR}/scratch/restore-${slug(id)}.index`);
// A landed block may hold a FAILED entry's restored work while its branch stays, so step b skips that branch.
const restoreSteps = (p) => `First RESTORE unfinished work, once you have read your block and before VERIFY-FIRST.
The branch of ${BRANCH_ENTRIES} holds a parked block's work.
  a. Run \`${GIT} diff --cached --stat\` and keep its output. Then run
     \`cp "$(${GIT} rev-parse --path-format=absolute --git-path index)" ${restoreIndexArg(p.id)}\`.
     Every apply below, and the \`git add\` of a file you resolved, sets GIT_INDEX_FILE to that copy, so the real index never changes.
  b. For each distinct branch those lines name, in turn: when
     \`${GIT} rev-parse --verify --quiet refs/heads/<branch>\` prints nothing, the branch is missing,
     so the restore FAILS for it (below). When \`${GIT} diff --stat <branch>^1 <branch>\` prints
     nothing, the branch holds no work, so skip it. When
     \`${GIT} diff --binary <branch>^1 <branch> | ${GIT} apply -R --check\` succeeds, the
     accepted baseline already holds the branch's work, so skip it. Otherwise restore it with
     \`${GIT} diff --binary <branch>^1 <branch> | GIT_INDEX_FILE=${restoreIndexArg(p.id)} ${GIT} apply -3\`,
     a 3-way apply onto the accepted baseline, since a block that landed after the branch was cut may
     have changed a file the branch touches. Never run it without that GIT_INDEX_FILE, and never with
     \`--index\` or \`--cached\`: each of those stages the restored work ${STAGED_HARM}. A clean apply leaves no conflict to
     resolve. An apply that exits non-zero leaves conflict markers in each file it reports "with
     conflicts". Resolve each such file only when you confirm the resolution against the accepted
     baseline and the work the branch holds, then run
     \`GIT_INDEX_FILE=${restoreIndexArg(p.id)} ${GIT} add -- <file>\`, so the next apply sees the
     resolution. A conflict you cannot confirm FAILS the restore for the branch (below).
  c. Once every branch has applied and no conflict marker is left, delete that index copy. A file the
     project generates from the restored files may still be stale, so regenerate it now, before the gate run.
     Then run \`${GIT} add -N -- <file>\` on each new file the restores or that regeneration created
     (\`${GIT} status --porcelain\` lists it as \`??\`).
  d. Confirm \`${GIT} diff --cached --stat\` is the same as the output step a kept.
The restored diff is THIS block's own unstaged work, and it is the work of the entry whose branch it is.`;
// `restored` is false when round 1 restores no branch, so the paragraph names no restore step.
const originParagraph = (restored) => `An ACTIONABLE entry with an "- origin:" line holds a parked block's unfinished work. On top of its
branch's work, ${restored ? 'which step b restored or the accepted baseline already holds, ' : ''}or on the accepted baseline
when it carries no "- branch:" line, close the gaps its **What:** lists and meet ${ORIGIN_CRITERIA}.
Those gaps are copied from a review. ${REVIEW_CLAIMS} A gap you refute gets its DISMISSED line under
rule 1. ${RISK_GAPS} takes no fix and no log, since this block's first blind review judges the entire
restored work. Report the entry FIXED once every other listed gap is closed or declined by a DISMISSED line
and the origin criteria hold, never STALE.`;
const RESTORE_FAILS = `If the restore FAILS for a branch, because it is missing, its \`git apply -3\` fails with an error other
than a conflict, or a conflict stays that you cannot confirm, undo every restore. The unstaged tree was
empty when you started, so run \`${GIT} checkout -- <file>\` for each file
\`${GIT} diff --name-only\` lists, and \`${GIT} clean -f -- <file>\` for each \`??\` file
\`${GIT} status --porcelain\` lists, then delete the index copy. Then confirm
\`${GIT} diff\` is empty and that \`${GIT} status --porcelain\` lists no file. Change nothing
else, set restore_failed to the branch that failed and why (missing, the \`git apply\` error, or the
conflict you could not confirm), set restored_branches to 0, and STOP.
Every branch stays as it was. Otherwise set restore_failed to "" and restored_branches to the count of
branches step b applied.`;
// The blind reviewer reads only this block's ledger, so round 1 copies the origin ledger's kept lines into it.
const ledgerParagraph = (p) => `An ACTIONABLE entry's "- ledger:" line names the DISMISSED ledger of the parked block whose work it
continues. Before you build, READ each file it names, re-check each line there in force as the ledger rule below re-checks an earlier
launch's line, and append each line you keep, in the form that rule gives it, to ${dismissedFile(p.id)} unless that file already holds it in force,
since that is the one ledger the blind reviewer reads. Copy no retired line, and change nothing in the file it names. Its "- amended:" line names the plan
amendments of the blocks its "- origin:" line names, each another agent's claim. READ each file it names
and reproduce the defect of each amendment there in force against the file:line it cites. Meet an origin criterion under an
amendment whose defect you reproduce, and as its block's text states it otherwise.`;
const restoreOpening = (p) => `fix this block's entries on top of the accepted
baseline. ${restoreSteps(p)}
${originParagraph(true)}
${RESTORE_FAILS}
${ledgerParagraph(p)}`;

// Whether a fix block's own entries continue a parked block's work. `plan-pull.mjs pullable` never lists an entry
// with a "- branch:" line, so this alone gates the branch text.
const ownContinues = (p) => (p.blocks ? p.blocks.some((b) => b.continues) : p.continues);
// A pulled entry may carry an "- origin:" line, so under proactive the origin text stays until round 1 reports
// `pulled_results: []`, which `pulledNone` (the engine's `pulled.none()`) records.
const originMayApply = (p, pulledNone) => ownContinues(p) || (PROACTIVE && !pulledNone);
const NO_RESTORE = `fix this block's entries on top of the accepted
baseline. No entry of this block continues a parked block's work, so report restore_failed "" and
restored_branches 0, and go on to VERIFY-FIRST.`;
const PULLED_ORIGIN = 'An entry you pull below may still carry an "- origin:" line, so the next two paragraphs apply to it.';
// Round 1 pulls its entries, so its developer cannot yet know whether one carries an "- origin:" line.
const fixOpening = (p) => (ownContinues(p) ? restoreOpening(p)
  : PROACTIVE ? `${NO_RESTORE}\n${PULLED_ORIGIN}\n${originParagraph(false)}\n${ledgerParagraph(p)}`
  : NO_RESTORE);

// The misclassified verdict itself sends the next round to a blind review, so the gap holds no work.
const RISK_GAP_NOTE = `${RISK_GAPS} takes no fix and no log, since the blind review its verdict triggers judges the entire block diff.`;
// Only a late round's acceptance hands a developer a sorted review, so each of its other gaps is an old defect.
const SORTED_REVIEW_NOTE = `Change nothing for its other gaps, in this phase or a later one, since the
   accepted baseline has each of those defects too, and acceptance records them in the backlog when the block lands.`;
// A recorded item keeps no DISMISSED line, since the closing acceptance must sort it as an open gap. Its entry
// names the park, since a park moves the code it describes to the branch.
const closingRework = (id, reviewPath, reviewSorted) => `CLOSING PASS. ${reviewPath ? `READ ${reviewPath}. ${reviewSorted ? 'Each gap under its "## Blocking gaps" heading' : 'Every finding and gap in it'}, and each failure
   the gate run below shows, is` : 'Each failure the gate run below shows is'} your work list.${reviewSorted ? ` ${SORTED_REVIEW_NOTE}` : ''} Route each item through the DECISION
   MATRIX below.${reviewPath ? ` ${REVIEW_CLAIMS}` : ''} Where the matrix says FIX, answer the RISK QUESTIONS in CLASSIFY below
   for that fix before you write any code for it. When the fix is not low risk, change no code for it. Append one entry for it instead, in RECORD's shape below,
   routed, deduped and numbered as a RECORD entry, with a **Fix:** line naming the fix you would make.
   Pass --parked-with ${shq(id)} to RECORD's new command, since the engine parks the block with the code the entry names when its closing
   acceptance finds a blocking gap.
   Set its "- decision:" line by RECORD's decision rule, from the entry's own kind, size and effect.
   Count each such entry in backlog_entries, list its id in recorded_entries, and write no DISMISSED
   line for it. An entry for a nit takes "- category: cleanup" and no "- severity:" line. When the dedup
   forbids the append, list the id of the entry that holds the item in recorded_entries instead. Make
   every other fix, and make no change that is not one of these fixes. Every later phase works only
   on them.
   ${RISK_GAPS} takes no fix and no log, since a blind review of this block's changes follows you.`;

// Every round reports the pulled entries, so acceptance and the status sync read each one's latest state.
const PULLED_REPORT = `Report each entry the PULLED file lists in pulled_results: FIXED when your change closes it, STALE
when its defect no longer exists, FAILED when you reverted its change or could not fix it.`;
// Round 1 reads the block's files once, so a proactive developer fixes the ready entries in them beside its block. The
// tool decides which entries are eligible, by the rules `plan-edit.mjs args --backlog` builds by, and --exclude keeps
// out the files this run builds as blocks of their own.
const pullStep = (p) => `PULL READY BACKLOG ENTRIES, in round 1 only. Once you have read your block${p.mode === 'fix' ? ' and restored any unfinished branch' : ''}, and before
you build, list the files your block will change as repo paths relative to ${REPO}, with forward
slashes, and run:
  ${PULL_CALL} pullable --backlog ${shq(BACKLOG_DIR)} --files '<path>,<path>,...' --exclude ${shq(PLAN_FILES.join(','))}
It writes nothing. It prints, as JSON, each ready backlog entry whose "- file:" line names one of those
files, with the planPath of the file that holds it. When it exits non-zero or prints [], take no entry.
For each entry it prints, read the entry in its planPath and check it against the CURRENT code as a fix
block's VERIFY-FIRST does: confirm its defect still exists, or that it no longer applies, then read its
**Fix:** line as a suggested fix and ${SUGGESTION_CHECK}${pulledTriage(p)}
TAKE an entry only when its fix sits in the files your block changes and fits your capacity: aim for a
round-1 context of about 200k to 350k tokens, your block's own work included, and take none when your
block alone fills that. For each entry you take:
  a. Append the line "- pulled: ${pulledMark(p.id)}" to the entry's "- <key>:" lines in its planPath,
     directly under the last of them. An entry that already carries a "- pulled:" line was taken by
     another developer after the tool ran, so skip that entry. When the entry carries a line
     that starts with "**Parked with:**", delete that line, since the tool lists such an entry only once
     the block that line names is done or skip.
  b. List its id, one id per line, in ${pulledFile(p.id)} (create ${LAUNCH_DIR}/ if needed), which holds
     the ids of every entry you take. ${REPLACE_NOTE_ATTEMPT} When you take none, create no file.
  c. Build its fix as a fix block builds an ACTIONABLE entry: as its checked **Fix:** line instructs,
     with a pinning test where the fix warrants one. A **Fix:** line you verify
     is defective goes under DECISION MATRIX rule 6a.
     When its fix breaks the gate and you cannot resolve it within that fix's own scope, revert that
     change surgically and report the entry FAILED.
${PULLED_REPORT}`;
// In round 1 both files can hold only an earlier launch's text, written against code this launch rebuilds. The
// re-check follows a fix block's restore, since an earlier launch's lines may cite the restored code.
const ledgerRecheckStep = (p) => `ROUND 1 — LEDGER RE-CHECK, after STEP 0${p.mode === 'fix' ? ' and any restore of an unfinished branch' : ''}, and before you build.
In round 1, ${dismissedFile(p.id)} and ${amendedFile(p.id)} can hold only an earlier launch's text.
${RETIRED_LINES} ${RETIRED_AMENDMENTS} These files and ${DECISIONS} keep every launch's record for the
user, so retire a line or an amendment with this launch's mark "${RETIRED_MARK(LAUNCH_N)}" and remove none.
Take these actions in order:
  1. When ${dismissedFile(p.id)} exists, re-check each line in force against the current code, and retire each
     line whose finding no longer applies or whose reason the code no longer supports, by putting the mark
     at its start, so no earlier launch's dismissal hides a finding in rebuilt code. A line in force whose
     reason starts \`${OLD_LATER_REASON}\` and that you keep takes the LATER reason form of LOGGING below, so
     append it in that form and retire the old line. Output: ${dismissedFile(p.id)} with each such line marked
     and each line in that form appended.
  2. When ${amendedFile(p.id)} exists, re-check each amendment in force, each another agent's claim, as action 1
     re-checks a DISMISSED line. Reproduce its defect against the file:line it cites and the clause it
     quotes. Retire each amendment whose quoted clause your block's text no longer holds or whose defect the
     current code does not reproduce, by putting the mark directly after the "## " of its heading. Retire
     its pointer line in ${DECISIONS}, the line that names its block id, round, launch and defect file:line,
     by putting the mark at its start. An amendment whose header names no launch has a pointer that names
     none, so match that pointer by its block id, round and defect file:line alone.
     Output: ${amendedFile(p.id)} and ${DECISIONS} with each such amendment and pointer line marked.`;
const pulledLaterNote = (p, lastPulled, none) => (none ? `PULLED ENTRIES. Round 1 took no backlog entry beside this block, so ${pulledFile(p.id)} lists none. Take no new entry, and report an empty pulled_results.` : `PULLED ENTRIES. ${pulledFile(p.id)}, when it exists, lists the backlog entries round 1 took beside
this block. Take no new entry. Close a review gap on a pulled entry like any other gap, or revert that
entry's change surgically and report it FAILED.${pulledTriage(p)} ${PULLED_REPORT} Your earlier rounds last reported:
${reportedLines(lastPulled, 'no pulled entry')}
Report each listed status again unless this round's work changes it.`);

const developPrompt = (p, round, reviewPath, site) => developPromptOf({
  MAX_ROUNDS, CHANGE_POLICY, PROACTIVE, COMMIT, GIT, STEP0_TREE, dismissedFile, amendedFile, RETIRED_LINES,
  RETIRED_AMENDMENTS, CLOSING_ROUND, CODE_ZONES, POLICY_STANCE, ZONE_ROUTING, REVIEW_CLAIMS, DEVELOP_FRAME,
  fixOpening, RISK_GAP_NOTE, SORTED_REVIEW_NOTE, closingRework, pullStep, ledgerRecheckStep, pulledLaterNote,
}, p, round, reviewPath, site);

const qualityPrompt = (p, round, absent) => qualityPromptOf({
  CONVENTIONS, GATES, COMMIT, REPO, GIT, CONVENTION_FILES_BLOCK, GATE_DIR, QUALITY_DIR, qualityFile, dismissedFile, SETTLED,
  DIFF_READ_ORDER, ROUND_NOTE, TOOLS_LINE, SEVERITY_SCALE, FIX_DIRECTION, REACH, CHECKLIST,
}, p, round, absent);

// Read after step 1, so the verifier's own first judgment stays unanchored. `gradedReviews` lists the blind
// reviews that went to acceptance with no develop round between, which are a nit-only one and each one of a late round.
const earlierFindingsStep = (p, earlierReviews, dismissedAbsent, gradedReviews) => {
  const closed = `the current code closes it, the edit that closes it breaks nothing under the
   REGRESSION step below, and a grep finds no
   sibling path that carries the same mechanism`;
  const gradeNote = gradedReviews.length ? `
   Grade each finding in these blind reviews yourself, whatever grade it carries:
${gradedReviews.map((path) => `     ${path}`).join('\n')}
   Grade on the lines below. A finding you grade nit counts as
   declined, so it is no gap, and one you grade low or higher is judged as a finding of any other file above.
   Name each finding you grade nit in the earlier-findings result of your review file, also when that file
   holds no gap, since the user reads the open nits there. A nit an earlier acceptance review names there
   is no finding of its own, since you grade it from its blind review.
${NIT_GRADE.replace(/^/gm, '   ')}` : '';
  return `EARLIER FINDINGS. Read each file below in full, after step 1, so your own step-1 judgment stays
   fresh:
${earlierReviews.map((path) => `     ${path}`).join('\n') || '     (none: no review in this run has flagged this block)'}
   For each finding or gap in them, confirm ${dismissedAbsent ? `that ${closed}.` : `one of: (a) ${closed} and that no line in force in ${dismissedFile(p.id)} covers, or (b)
   ${dismissedFile(p.id)} holds a line in force for it, with the OVERRIDE rule and its ledger-line rules above deciding whether that declined
   item is still a gap.`} Every other finding or gap counts as a gap. ${RISK_GAPS} is closed, since the engine runs a blind review
   after the verdict that names it and before any later acceptance. A blind review that came back clean,
   this round's included, is never on this list, since it found nothing.${gradeNote}`;
};

// A round's base is the round before it. Round 1 is never audited, since the block's first blind review
// covers it before any acceptance runs.
const roundHunksCommand = (id, round) => `round ${round}, base in ${riskFile(id, round - 1)}, snapshot in ${riskFile(id, round)}:
       ${GIT} diff --stat <base> <snapshot>, then ${GIT} diff <base> <snapshot> -- <file> for each file it lists, one file per command`;
// A file an interrupted attempt of this launch left, or one its round never rewrote, carries another tree id than the one the
// round's developer returned, so the returned id ties each file to its round. `riskSnapshots` maps a round to
// that id, or to null when the developer returned no tree id.
const snapshotRounds = (auditedRounds) => [...new Set(auditedRounds.flatMap((r) => [r - 1, r]))].sort((a, b) => a - b);
// The tree acceptance stages must be the one the round's developer handed on. It runs before step 8, whose closing
// reverts of pulled entries change the tree on purpose. A gate or test run since the snapshot regenerates build output.
const treeCheck = (id, round, riskSnapshots) => (riskSnapshots[round]
  ? `TREE CHECK. Before any change step 8 makes, run these commands, which write a temporary index file
   (create ${STATE_DIR}/scratch/ if needed) and never the real index:
${snapshotCommands(snapshotIndexArg(id, round, 'acceptance'))}
   ${SNAPSHOT_DELETE} Then run \`${GIT} diff --name-only ${riskSnapshots[round]} <the tree id the last command printed>\`. It
   lists each path that differs from ${riskSnapshots[round]}, the snapshot round ${round}'s developer took after its
   last change. A listed path that is ${TREE_EXEMPT}
   is no gap. Any other listed path changed after that snapshot, so the tree you would stage is not the tree
   that developer handed on, which is a gap.`
  : `TREE CHECK. Round ${round}'s developer returned no snapshot, so this check has nothing to compare.`);
// Only the latest audited round is checked, since an earlier round's sweep was read when that round was the latest.
// A missing file is a gap of its own, and the risk tool answers one with a skeleton to write, so it runs only on a file that exists.
const sweepCheck = (id, auditedRounds, riskSnapshots, indexTree) => {
  const latest = Math.max(...auditedRounds);
  const file = riskFile(id, latest);
  if (!riskSnapshots[latest]) return `SWEEP CHECK. Round ${latest}'s developer returned no snapshot, so ${file} counts as missing and holds no sweep to check.`;
  return `SWEEP CHECK. When ${file}, the file of the latest round named above, exists, run
   \`${riskCheckCommand(file, riskSnapshots[latest], roundBase(latest, riskSnapshots, indexTree))}\`. This risk tool checks the file's
   format and its ${SNAPSHOT_LINE} line, and reruns each search of its \`${SWEEP_HEADING}\` section in the working tree, in
   its plain and source-escaped forms. Each line it prints that starts \`error:\` is a gap. The sweep's goal is that no line outside that round's hunks still says something the round made false. Each name,
   value, message, rule phrase or field that round's hunks change needs a line there ${SWEEP_NEED}. An \`uncovered:\` line for a name that round removed or renamed is a gap, and one for a name it only stopped using is no gap. A scope may hold ${GENERATED_EXCLUDE}. Such an exclusion is no gap once the risk file names that command and the command passes when you run it, and an exclusion of any other file is a gap. Also search each changed or removed rule phrase, message or name ${SWEEP_SEARCH}, whatever its line names. Read against the change each hit marked \`unaffected\`, each hit the
   tool prints as \`left out:\` and each hit that search finds that the line leaves out. A changed name or phrase with no line, and a hit marked \`unaffected\` that disagrees with the change, are each a gap. A hit the line leaves out is a gap only when it needs a change the diff did not make or disagrees with the change. Name each left-out hit you judge unaffected, with its reason, in the risk-audit result of your review file, and count it as no gap. A round whose hunks add a member to a set that other text lists, such as a field of an agent's return schema, needs a search for an existing member of the set, and a text a rerun of that search finds and the line leaves out is judged as any left-out hit is. A round whose file reads "No changes." has no section and no gap here. A \`${SWEEP_HEADING}\` heading with no search under it is no gap only when the tool prints no \`error:\` line for it and no name or phrase the round's hunks change has a line outside them that holds it.`;
};
const misclassifiedEffect = (round) => (round === CLOSING_ROUND
  ? 'makes it a blocking gap, since no round follows to send to a blind review'
  : 'sends the next round to a blind review');
// A round whose snapshot equals the tree the round before handed on changed no file, so it holds no change to
// audit. The index tree is no stand-in, since a round before that returned no snapshot may have changed files.
const changedRounds = (unreviewedRounds, riskSnapshots) => unreviewedRounds.filter((r) => {
  const before = riskSnapshots[r - 1];
  return !before || riskSnapshots[r] !== before;
});
const riskAuditClose = (round) => `Write each gap in your review file and return risk_misclassified=true, which ${misclassifiedEffect(round)}.
   Otherwise return risk_misclassified=false.`;
// Rendered on every verdict, so a round with no blind review is never judged without its risk audit.
const riskAuditStep = (id, unreviewedRounds, round, riskSnapshots, indexTree) => {
  const auditedRounds = changedRounds(unreviewedRounds, riskSnapshots);
  if (!unreviewedRounds.length) {
    return `RISK AUDIT. This round's blind review judged the entire block diff, so no risk file needs an audit.
   ${treeCheck(id, round, riskSnapshots)}
   ${riskAuditClose(round)}`;
  }
  if (!auditedRounds.length) {
    return `RISK AUDIT. Each round since the block's last blind review or last clean risk audit returned a
   snapshot equal to its base, so those rounds changed no file and no risk file needs an audit.
   ${treeCheck(id, round, riskSnapshots)}
   ${riskAuditClose(round)}`;
  }
  return `RISK AUDIT. No blind review judged the changes of the rounds these risk files cover, since their
   developer judged each change low risk:
${auditedRounds.map((r) => `     ${riskFile(id, r)}`).join('\n')}
   The first line of each risk file is \`${SNAPSHOT_LINE} <tree id>\`, a snapshot of the working tree after
   that round. Git holds one cumulative unstaged diff, so a round's own hunks are the diff between its
   snapshot and its base, which these commands show. <snapshot> and <base> are the tree ids on the
   first lines of the files named beside each command:
${auditedRounds.map((r) => `     ${roundHunksCommand(id, r)}`).join('\n')}
   Each round's developer returned the tree id it wrote on its risk file's first line:
${snapshotRounds(auditedRounds).map((r) => `     round ${r}: ${riskSnapshots[r] ?? 'none returned'}`).join('\n')}
   Before you use a file named above, confirm its \`${SNAPSHOT_LINE}\` line equals the tree id its round
   returned. A file whose line differs, or whose round returned none, counts as a missing file.
   ${sweepCheck(id, auditedRounds, riskSnapshots, indexTree)}
   Read each risk file, and check each answer it gives against the hunks of its own round under the RISK
   QUESTIONS below. A missing file, a missing \`${SNAPSHOT_LINE}\` first line in an audited round's file or in
   the base file named beside its command, a change it does not judge low risk, and an answer the hunks
   contradict are each a gap.
   ${treeCheck(id, round, riskSnapshots)}
   ${riskAuditClose(round)}
${RISK_QUESTIONS}`;
};

// The developer writes both kinds of reason (the DROP shape and ESCALATE's proceeding branch), so acceptance names both.
const LEDGER_LINES = `A line whose reason starts \`SKIPPED:\` declines a finding, and the OVERRIDE applies to it.
Check each such reason against the code it cites. A reason the code contradicts, or one that states no
checked fact (a file and line read, or a command run and its output), declines nothing, so its finding
counts as a gap.
A line whose reason starts \`${LATER_REASON}\` names a file:line of code and declines a finding because
${LATER_CASES}.
Check it against this block's text and this run's other blocks. When none of the three holds, the line
declines nothing, so its finding counts as a gap. When one holds, name that case in your file beside the line.
A line whose reason starts \`ESCALATED:\` records a default routed to the user, and the hold applies to it:
hold it unless its stated reason is false. The hold wins over this OVERRIDE, so a held escalation never
fails acceptance. Name it in your file as held.`;
// An amendment is the developer's claim that the plan prescribes a defect, so acceptance reproduces that defect
// before the amendment excuses anything. A fix block also judges its origin blocks' criteria under their amendments.
const amendmentsSection = (id, { overridden, judged, article = /^[aeiou]/.test(judged) ? 'an' : 'a', unexcused, origin = false }, amendedAbsent = false) => `AMENDMENTS: ${amendedAbsent ? `${amendedFile(id)} does not exist, so no amendment excuses ${article} ${judged}.` : `READ ${amendedFile(id)} if it exists. It records ${overridden} the developer OVERRODE, each
with the defect it claims the overridden text prescribes. ${RETIRED_AMENDMENTS} Each amendment is the developer's claim. Before it
excuses ${article} ${judged}, reproduce its defect yourself against the file:line it cites and the text it quotes, by
reading that code and following the failure path it names, or by running the probe it names. Judge ${article} ${judged}
under an amendment you confirmed against the AMENDED behavior, not the superseded text, and NAME every ${judged}
you judged under an amendment in your review file. An amendment whose defect you cannot confirm, or that
states NO defect evidence, excuses NOTHING: ${unexcused}.`}${origin ? `
Also READ each file that the "- amended:" line of an ACTIONABLE entry of this block names. It records the plan clauses
that the developers of the parked block whose work that entry continues OVERRODE.${amendedAbsent ? ` ${RETIRED_AMENDMENTS} Each amendment is the developer's claim.
Reproduce its defect yourself against the file:line it cites and the text it quotes before it excuses` : ` Judge each of those
amendments the same way before it excuses`} a criterion of a block that entry's "- origin:" line names. A
criterion that no amendment you confirmed excuses must hold as its block's text states it.` : ''}`;
// A closing pass has no later round, so a blocking gap in the closing acceptance parks the block.
const failEffect = (round) => {
  if (round === CLOSING_ROUND) return 'append no gap to the backlog, since the block parks and its backlog entry copies your blocking gaps first, then every other gap.';
  if (isLateRound(round)) return 'append no gap to the backlog, since your blocking gaps drive the next develop round and the acceptance after it sorts every open gap again.';
  return 'the gaps you wrote drive the next develop round.';
};
const failBullet = (round) => `${sortsGaps(round) ? 'Any blocking gap' : 'Otherwise'} → return pass=false (do NOT stage${COMMIT ? ' or commit, and return committed=false and commit_sha ""' : ''}); ${failEffect(round)}`;
// Follows each pass bullet's `git add`: stage mode never commits, and commit mode commits by step 9.
const ADD_NOTE = COMMIT ? ', then COMMIT as step 9 says' : ' (NEVER commit)';
// The developer's unstaged_confirmed is its own claim, so acceptance confirms the index itself before it adds to it.
// `indexTree` is the tree id the engine last recorded for the index, or null when it holds none.
const indexCheck = (indexTree) => `INDEX CHECK, before any \`git add\`: run \`${GIT} write-tree\`. ${indexTree
  ? `It must print ${indexTree}, the tree id this run last recorded for the index. When it
   prints another id, the index holds work no acceptance staged, which no reviewer read: stage nothing${COMMIT ? ', commit nothing' : ''},
   write both ids in your file, and return index_matched=false and pass=false. Otherwise return index_matched=true.`
  : `This run recorded no tree id for the index, so this check has nothing to compare: say so in your file and
   return index_matched=true.`} Return index_tree as the tree id \`${GIT} write-tree\` prints once you
   finish step 8: run it again after your \`git add\` when you stage, and otherwise return the id this check printed.`;

// A baseline result is the one proof that the block did not cause the defect, so a gap without one blocks.
// A defect that is likely or loses work is worth another round, so its age alone never excuses it.
const OLD_DEFECT_RULE = `OLD DEFECT. The block must do its own job and make nothing worse, and a rare, harmless old defect it only
came across waits in the backlog. A gap counts as an old defect only when all of these hold:
  • Its input needs a condition this block's text does not name, such as a setting, a state or a file name.
  • That input is unlikely in normal use, and the defect loses no work or data.
  • You ran that input on the accepted baseline, found the same defect there with the same result or a worse
    one, and wrote both results with the gap in your review file. When an earlier review file of this block
    holds both results and the code the gap names is unchanged since, copy them in place of a new run.
A gap with no baseline result in your review file is no old defect. Neither is a regression, a gate not
satisfied, or a requirement of this block not met on an input its text names.`;
const SORT_GAPS = `Sort each gap into one of two kinds, and list
each under the heading "## Blocking gaps" or, after it, "## Not blocking gaps" in your review file:`;
// The next develop round fixes what blocks here, so only an old defect does not.
const lateBar = (dismissedAbsent) => `GAP BAR. ${SORT_GAPS}
  • Not blocking: an old defect, by the rule below${PROACTIVE ? ", unless it is a pulled entry's gap" : ''}.
  • Blocking: every other gap, at any tier.
${OLD_DEFECT_RULE}${dismissedAbsent ? '' : `
A gap for a finding that a blind review raised as "CONTESTS DISMISSAL" keeps that prefix in your review file,
since the next developer's rule for a contested dismissal matches on it.`}`;
// No develop round follows the closing acceptance, so it lands a block whose open gaps are not blocking. A
// wrong risk answer is blocking only when no blind review read its changes, since the review is what the answer gated.
// A tree-check gap blocks whether or not a blind review ran, since the tree it finds is not the one the round handed on.
const closingBar = (mode, dismissedAbsent) => `GAP BAR. No develop round follows this verdict. ${SORT_GAPS}
  • Blocking, unless it is an old defect by the rule below: a regression, a gate not satisfied, ${mode === 'fix'
    ? `an ACTIONABLE entry whose root cause is not closed (an incomplete claimed fix, an unconfirmed STALE claim or an ACTIONABLE entry reported SKIPPED or left unreported), a change made for an entry that is not ACTIONABLE or a change that no FIXED claim${PROACTIVE ? ' of an entry or a pulled entry' : ''} accounts for`
    : 'a criterion of this block not met, such as a change that is not reachable'}, a defect at
    medium severity or higher that this block's diff introduces, ${WRONG_RISK_ANSWER} or ${SWEEP_GAP}, in
    changes no blind review has read, which is every gap your RISK AUDIT finds outside its TREE CHECK, a missing risk file included, or ${CHANGED_PATH},
    which is every gap your TREE CHECK finds.
  • Not blocking: every other gap, such as an old defect, a low or nit finding or a cleanup.
${OLD_DEFECT_RULE}${dismissedAbsent ? '' : `
A finding this pass's blind review raised as "CONTESTS DISMISSAL" is neither closed nor declined, so it is a
gap, sorted by the kinds above, unless the line it contests is a held escalation.`}`;
const gapBar = (mode, round, dismissedAbsent) => (round === CLOSING_ROUND ? closingBar(mode, dismissedAbsent) : lateBar(dismissedAbsent));

// The park entry names each id the closing pass listed, so an id that names no entry would point the user nowhere.
// `recorded` is null when the closing pass gave no usable list.
const recordedEntriesCheck = (recorded) => {
  if (recorded === null) return '\nRECORDED ENTRIES. The closing pass returned no usable list of the backlog entries it listed, so no listed entry can be confirmed. Write that as a gap.';
  if (!recorded.length) return '';
  return `\nRECORDED ENTRIES. The closing pass listed these backlog entries, each holding a fix it did not make:
${recorded.map((id) => `     ${id}`).join('\n')}
Before you rely on one, confirm that ${BACKLOG_DIR}/<the id without its last "-<n>">.md holds a "### [<the id>]" entry. Each
id with no such entry is a gap.`;
};

// A park entry copies every gap of a parked block, and a later acceptance sorts a gap again, so only a landing
// writes its gaps as entries of their own. A fix block's own entry reads open until the run ends.
const landWithGaps = (p) => `APPEND each not blocking gap as ONE backlog entry ${backlogRoute(p, 'whose entry the gap concerns (the first block below when it concerns no single entry)', { indent: '     ' })}
     ${BACKLOG_LIST}${p.mode === 'fix' ? `
     An entry whose fix_check is true never holds the gap, since it closes when the block lands.` : ''}
     ${backlogEntryTool(p, 'gap', '     ')}
     A nit or a cleanup takes "- category: cleanup" and no "- severity:" line. ${DECISION_RULE}
     Then \`${GIT} add <this block's changed AND newly-created files>\`${ADD_NOTE}; return pass=true,
     staged=true, gap_count=0.`;
// No developer follows the closing acceptance, so it reverts each unconfirmed pulled change itself. The revert
// runs before any gap is appended, since a revert the gates need turns the pass into a park.
const closingReverts = (round, pulledNone) => PROACTIVE && !pulledNone && round === CLOSING_ROUND;
const landingBullet = (p, round, pulledNone) => (closingReverts(round, pulledNone)
  ? `No blocking gap → take these steps in order:
     (a) Revert, surgically, the change of each pulled entry whose pulled_check has actually_fixed=false,
     keeping every other change. When no pulled_check has actually_fixed=false, go to (d).
     (b) Run the full gates once more.
     (c) When they fail, the block's own work depends on a reverted change: put that change back, add a
     blocking gap for it under "## Blocking gaps" in your review file, and take the last bullet.
     (d) Otherwise ${landWithGaps(p)}
     Return regression=true only for a regression that remains after the reverts of (a).`
  : `No blocking gap → ${landWithGaps(p)}`);
// The bar of an acceptance that sorts its gaps is no blocking gap, so its pass bullet replaces each frame's own.
const passBullet = (p, round, own, pulledNone) => (sortsGaps(round) ? landingBullet(p, round, pulledNone) : own);
const STEP8_GAP_NOTE = (round, pulledNone) => (closingReverts(round, pulledNone) ? ', which may add a blocking gap to it once' : '');
const NO_OP_GAPS = (round) => (sortsGaps(round) ? ' Append each not blocking gap to the backlog as the first bullet says.' : '');
const NO_OP_COMMIT = COMMIT ? ' Make no commit, and return committed=true, commit_sha "", commit_subject "", tree_matches=true and tree_clean as step 9 says.' : '';
// The title goes through a file, so no shell quoting touches it. A hook or signing that refuses the commit halts
// the run, so the step never skips one. The tree id kept before the commit catches a hook that rewrites and
// re-stages files, which leaves the tree clean.
const commitStep = (p, round) => (COMMIT ? `
9. COMMIT, on a pass whose diff is not empty: with the Write tool, write the block's title, which is the JSON string
   ${JSON.stringify(p.title)}, decoded, as the one line of ${commitFile(p.id)} (create ${LAUNCH_DIR}/
   if needed), with no quotes, no other line and no trailer. ${REPLACE_NOTE_ATTEMPT} Run \`${GIT} write-tree\` and keep the
   tree id it prints. Run \`${GIT} commit -F ${shPath(commitFile(p.id))}\`.
   Never pass \`--no-verify\`, \`--no-gpg-sign\` or \`--amend\`. When the commit fails, such as when a hook or
   signing refuses it, append its full output to ${acceptanceFile(p.id, round)}, leave the work staged, and
   return committed=false, commit_sha "", commit_subject "" and tree_matches=false. When it succeeds,
   return committed=true, commit_sha from \`${GIT} log -1 --format=%H\`, commit_subject from
   \`${GIT} log -1 --format=%s\`, and tree_matches=true only when
   \`${GIT} log -1 --format=%T\` prints the tree id you kept. When it prints another, append both
   tree ids to ${acceptanceFile(p.id, round)}, the kept one first. On every pass, return tree_clean=true
   only when \`${GIT} status --porcelain\` then prints nothing.` : '');

// A pulled entry rides beside its block, so its gap fails a round and parks the block only when the block's own
// work depends on it.
const pulledAcceptance = (p, round, reported, none = false) => (PROACTIVE && none ? `
PULLED ENTRIES. ${pulledFile(p.id)} lists no entry, since the block's developer took none. Return an empty pulled_checks.
` : PROACTIVE ? `
PULLED ENTRIES. READ ${pulledFile(p.id)} if it exists. Each line is the id of a ready backlog entry this
block's round-1 developer took beside its block and built in the same unstaged diff. The developer last
reported:
${reportedLines(reported, 'no pulled entry')}
Before you write your review file, judge each id the file lists as a fix block's acceptance judges an
issue. Read its entry in ${BACKLOG_DIR}/<the id without its last "-<n>">.md.${pulledTriage(p)} A FIXED claim holds only when
the diff closes the entry's root cause completely, on every sibling path, and its change causes no
regression. A STALE claim holds only when you confirm the defect is absent from the current code. Return
one pulled_check per listed id, with actually_fixed=true only when its claim holds. An entry reported
FAILED, or listed and never reported, gets actually_fixed=false. Write each verdict in your review file.
A pulled entry whose claim fails, or whose FAILED change the diff still holds, is a gap. A FAILED entry
whose change the diff no longer holds is no gap, since its entry goes back to the backlog.${round === CLOSING_ROUND ? `
A pulled entry's gap, a regression its change causes included, is never blocking, and it takes no backlog
entry of its own, since the pulled entry is already a backlog entry. Step 8 reverts the change of each
listed entry whose pulled_check has actually_fixed=false before it stages.` : ''}
` : '');

const PULLED_REVERT_NOTE = (round, none) => (closingReverts(round, none) ? ", apart from step 8's pulled-entry reverts" : '');

const NO_REVIEW_NOTE = `since the developer judged each change since the block's last blind review or last clean risk audit
low risk. Your RISK AUDIT names each risk file to read.`;
// riskRounds is empty exactly when this round's blind review ran, since a review empties the unreviewed rounds.
// `reviewListed` marks a round whose blind review held findings, so step 2 lists its file.
const reviewStatus = (round, riskRounds, reviewListed) => {
  const reviewed = riskRounds.length === 0;
  if (round === CLOSING_ROUND) {
    return reviewed
      ? `This closing pass's blind code review ran, and it judged the entire block diff, so no risk file needs
your read. Step 2 lists its file when it found issues.`
      : `This closing pass had no blind code review, ${NO_REVIEW_NOTE}`;
  }
  if (!reviewed) return `This round had no blind code review, ${NO_REVIEW_NOTE}`;
  return `This round's blind code review ran and found ${reviewListed ? 'issues, whose file step 2 lists' : 'nothing'}, and it judged the entire block diff, so no risk
file needs your read.`;
};
const ACCEPTANCE_CHECK_RULE = `Any command that writes nothing in the repo, such as a tool's check mode, is allowed.`;

const designNotes = (id) => `Each note of its
   \`### Design\` section is a criterion too, met when the change gives the outcome after the note's arrow. A note marked \`(default)\` is also met when
   a "${departedLine(id)}" line in ${DECISIONS} names the outcome the change gives instead and you judge that
   its reason holds. Judge that line, and never skip it as a settled decision. A departure you accept is a
   change this block requires. A departure with no such line, or whose reason fails, leaves its note unmet.`;

const fixAcceptance = (p, round, site) => fixAcceptancePrompt({
  PROACTIVE, COMMIT, GIT, LAUNCH_DIR, blockRef, acceptanceFile, dismissedFile, SETTLED,
  ENV: env(roundScratch(p, round, 'acc')), roundGateRun, ACC_SUITE_LINE, ACC_BASELINE_LINE, DIFF_READ_ORDER,
  PROSE_HUNK_READ, sortsGaps, ROUND_NOTE, TOOLS_LINE, backlogRoute, BACKLOG_LIST, backlogEntryTool, DECISION_RULE,
  RISK_GAPS, FIX_DIRECTION, regressionRule, regressionStep, PULLED_ENTRY_RULE, CLOSED_ENTRY_RULE, TRIAGE_RULE,
  LANDED_BRANCHES, ORIGIN_CRITERIA, ownContinues, originMayApply, earlierFindingsStep, riskAuditStep, LEDGER_LINES,
  amendmentsSection, failBullet, ADD_NOTE, indexCheck, gapBar, recordedEntriesCheck, passBullet, STEP8_GAP_NOTE,
  NO_OP_GAPS, NO_OP_COMMIT, commitStep, pulledAcceptance, PULLED_REVERT_NOTE, reviewStatus, ACCEPTANCE_CHECK_RULE,
}, p, round, site);

const planAcceptance = (p, round, site) => planAcceptancePrompt({
  GATES, GIT, LAUNCH_DIR, blockRef, acceptanceFile, dismissedFile, SETTLED, ENV: env(roundScratch(p, round, 'acc')),
  roundGateRun, ACC_SUITE_LINE, ACC_BASELINE_LINE, DIFF_READ_ORDER, PROSE_HUNK_READ, sortsGaps, ROUND_NOTE,
  TOOLS_LINE, FIX_DIRECTION, designNotes, regressionRule, regressionStep, earlierFindingsStep, riskAuditStep,
  LEDGER_LINES, amendmentsSection, failBullet, ADD_NOTE, indexCheck, gapBar, recordedEntriesCheck, passBullet, STEP8_GAP_NOTE,
  NO_OP_GAPS, NO_OP_COMMIT, commitStep, pulledAcceptance, PULLED_REVERT_NOTE, reviewStatus, ACCEPTANCE_CHECK_RULE,
}, p, round, site);

const ACCEPTANCE_FRAME = { feature: planAcceptance, section: planAcceptance, fix: fixAcceptance };

// No file is known to be absent, so every read step stays.
const NOTHING_ABSENT = { dismissed: false, amended: false, pulled: false };

const acceptancePrompt = (p, round, site) => acceptancePromptOf({
  ACCEPTANCE_FRAME, NOTHING_ABSENT,
}, p, round, site);

// Only needs-user writes a question entry, so every other halt names its own cause for park to cite.
const parkReason = (haltKind, id) => ({
  'needs-user': `the developer escalated a user-only decision (see ${questionFile(id)})`,
  'agent-dead': 'an agent returned nothing (skipped or died)',
  'plan-unreadable': 'an agent could not obtain its plan',
  'staging-unconfirmed': `the staged index may hold work no reviewer read, since the developer did not confirm its work stayed unstaged or acceptance found the index changed outside acceptance; inspect \`${stagedSinceView()}\` for self-staged work${COMMIT ? `, and \`${GIT} log --oneline\` for a commit after ${priorHeadText()}, which no acceptance landed` : ''}`,
  'rejected-staged': COMMIT
    ? `acceptance rejected the block but staged or committed it anyway; inspect \`${GIT} diff --cached\` and \`${GIT} log -1\`, then unstage this block's files or revert its commit with \`${GIT} revert <sha>\``
    : `acceptance rejected the block but staged it anyway; inspect \`${stagedSinceView()}\` and unstage this block's files`,
  'review-unwritten': 'a reviewer reported a failing verdict but did not confirm writing its review file',
  'passed-regression': 'acceptance passed the block but flagged a regression and staged nothing, so its work must never be staged as it is',
  'passed-unclaimed': 'acceptance passed a block that closed no issue, but its tree may hold work no entry claims',
}[haltKind] || `the run halted (${haltKind || 'unknown halt'})`);

// The park entry names the entries a closing pass listed, so its reader sees each fix that still needs a blind review.
// `recorded` is null when the pass gave no usable list, which may hide such an entry.
const closingRecordNote = (p, recorded) => {
  if (recorded === null) {
    return `, then the line "The closing pass returned no usable list of the backlog entries it listed, so check ${(p.blocks ?? [p]).map((b) => backlogFile(b.id)).join(', ')} for an entry whose fix needs a blind review."`;
  }
  if (!recorded.length) return '';
  return `, then the line "The closing pass listed these backlog entries, each with a **Fix:** line that names a fix that needs a blind review: ${recorded.join(', ')}."`;
};

/**
 * What the park entry's **What:** copies, by the cause of the park. A budget park always follows a closing
 * acceptance that found a blocking gap and wrote its review file, so the blocking gaps lead.
 */
function parkWhat(p, { escalated, userOnly, kind, haltText, closingRecorded, lastReviewPath }) {
  const question = `the latest \`## Question: ${p.id} r<n>, launch ${LAUNCH_N}\` entry in ${questionFile(p.id)}, copied verbatim`;
  if (userOnly && kind === 'needs-user') return question;
  if (escalated) return `the line "Halted: ${parkReason(kind, p.id)}.", ${kind === 'plan-unreadable' ? `then the cause: run ${quotedCommands(p)} yourself, and for each command write the line "Cause: <the command> exited <its exit code>: <the first line of its error output>", or "Cause: <the command> exited 0, so it reads the plan now" when it exits 0, ` : ''}then this halt reason, copied verbatim: ${haltText}${lastReviewPath ? `, then every finding and gap in ${lastReviewPath}, copied verbatim` : ''}${userOnly ? `, then ${question}` : ''}`;
  return `the line "Parked: the closing acceptance found a blocking gap.", then each gap under the "## Blocking gaps" heading of ${lastReviewPath}, then each gap under its "## Not blocking gaps" heading, each copied verbatim${closingRecordNote(p, closingRecorded)}`;
}

// A park entry is built in fix mode, whose one gate is green (MODE_GATES.fix). A red-baseline block's tests
// fail by design, and a build-only block's work meets green only through a test gate, so neither may continue there.
const HAS_TEST_GATE = typeof GATES.test === 'string' && GATES.test.trim() !== '';
const parkBuildable = (p) => p.gate !== 'red-baseline' && HAS_TEST_GATE;
const unbuildableWhy = (p) => `the fix mode that builds a backlog entry takes only gate green, ${p.gate === 'red-baseline'
  ? 'and the parked block\'s red-baseline tests fail by design'
  : 'which needs a test gate, and the run that parked the block has none'}`;

// Each member of a pass names its own plan block, since the parked work spans them all.
const originOf = (p) => (p.blocks ? p.blocks.map((b) => `${b.planPath}#${b.id}`).join(', ') : `${p.planPath}#${p.id}`);

// The run's status edits close each id a report or a verdict names, so only the park closes the others.
const unreportedPulled = (known) => (known.length ? `is not one of ${known.join(', ')}` : 'no report or verdict of the run names');
const parkPrompt = (p, site) => parkPromptOf({
  PROACTIVE, COMMIT, slug, GIT, STATE_DIR, BACKLOG_DIR, pulledMark, shq, shPath, quotedCommands, dismissedFile, amendedFile,
  pulledFile, parkIndexArg, parkMessageFile, backlogFile, unfinishedBranch, RETIRED_MARK,
  ENV: env(`park-${slug(p.id)}-`), GATE_RUN, entryNew, entryFill, DECISION_RULE, pulledLine,
  BRANCH_ENTRIES, ownContinues, NOTHING_ABSENT, parkReason, parkWhat, parkBuildable, unbuildableWhy, originOf,
  unreportedPulled,
}, p, site);

// Commit mode stages nothing, so the spot check reads each commit this launch made, which only the engine can list.
const spotCheckStep = (commits) => (COMMIT
  ? `Spot-check this launch's commits, each with the command beside its block:
${commits.map((c) => `     ${c.id}: \`${GIT} show --stat ${c.sha}\``).join('\n') || '     (none: every block this launch accepted was a no-op that made no commit)'}
   A block an earlier launch accepted has its commit before these, in \`${GIT} log --stat\`. Do these
   commits and the earlier ones plausibly cover every block's acceptance?`
  : `Spot-check the staged diff (\`${GIT} diff --staged --stat\`): does it plausibly cover every
   block's acceptance?`);

const sweepPrompt = (doneIds, commits) => sweepPromptOf({
  COMMIT, STATE_DIR, LAUNCH_DIR, PLAN_FILES, DECISIONS, SWEEP_FILE, RETIRED_LINES, RETIRED_AMENDMENTS,
  ENV: env('sweep-'), GATE_RUN, FIX_DIRECTION, spotCheckStep,
}, doneIds, commits);

// =============================================================================
// Launch guards — the gate commands are what "it works" MEANS here.
// =============================================================================
// gateOk() skips the build check without GATES.build, so omitting it passes blocks nothing compiled.
if (typeof A.gates?.build !== 'string' || !A.gates.build.trim()) {
  throw new Error('args.gates.build is required: the shell command that defines a GREEN build (non-zero exit = fail). Without it the build gate silently no-ops and a block can pass with nothing compiled.');
}

// =============================================================================
//   status:'todo'   — the only status this engine builds. done/skip/backlogged/parked/blocked are never selected.
//   runOnly: [ids]  — build exactly these blocks (in array order).
// =============================================================================
const TODO = ALL_PLANS.filter((p) => p.status === 'todo');
// Shape before ids. An empty list is a slice that selected no block, never a request for every todo block.
if (A.runOnly !== undefined && A.runOnly !== null
    && (!Array.isArray(A.runOnly) || !A.runOnly.length || A.runOnly.some((id) => typeof id !== 'string' || !id.trim()))) {
  throw new Error(`Invalid slice arg: args.runOnly must be an ARRAY that names at least one block id string. Got ${JSON.stringify(A.runOnly)}. It is not coerced, since a dropped scope silently builds every todo block in the roadmap. To build every todo block, leave the arg out.`);
}
const runOnly = A.runOnly ?? null;
let pending = TODO;
if (runOnly) {
  // A dropped id, unknown or not todo, builds fewer blocks than asked and reports the slice complete.
  const unknown = runOnly.filter((id) => !ALL_PLANS.some((p) => p.id === id));
  if (unknown.length) throw new Error(`args.runOnly ${unknown.map((id) => `"${id}"`).join(', ')} matches no plan id. Valid ids: ${ALL_PLANS.map((p) => p.id).join(', ')}`);
  pending = TODO.filter((p) => runOnly.includes(p.id));
  const notTodo = ALL_PLANS.filter((p) => p.status !== 'todo' && runOnly.includes(p.id));
  // A slice with no todo block at all reaches the nothing-to-run terminal below.
  if (pending.length && notTodo.length) throw new Error(`args.runOnly names a block that is not todo beside one that is: ${notTodo.map((p) => `"${p.id}" (status ${p.status})`).join(', ')}. Leave its id out of args.runOnly. To build a blocked block, resolve its halt and set its \`status:\` back to \`todo\` as the develop guide §2 step 5 says. A backlogged block's work continues from its backlog entry.`);
}
const isFullRun = !runOnly;

// Scoped to pending, so an all-done relaunch reaches the nothing-to-run terminal instead of throwing over
// a test command it will never run.
if (pending.some((p) => p.gate === 'green') && (typeof A.gates?.test !== 'string' || !A.gates.test.trim())) {
  throw new Error('args.gates.test is required when any block being built has gate:"green": the shell command that runs the verification (non-zero exit = fail). A block that legitimately has none takes gate:"build-only" instead.');
}

const reviewTrail = `Numbered review files show every iteration of this launch: quality-review-<id>-rN.md in ${QUALITY_DIR}/ — the blind reviewer's whole world beside the ledgers in ${GATE_DIR}/, which is why nothing carrying the plan lives in either — and acceptance-review-<id>-rN.md and risk-<id>-rN.md in ${LAUNCH_DIR}/. Each earlier launch's round files stay in its own launch-<n> folder of ${STATE_DIR}/; ${COMMIT ? 'a git commit' : 'git staging'} marks each accepted block.`;

// A terminal, not a throw: an all-done relaunch is legitimate, and the caller must tell it from bad args.
if (!pending.length) {
  logLine(`develop: no todo blocks selected out of ${ALL_PLANS.length} — nothing to run`);
  // A halt resolved to done by hand (an INSPECT_LANDING keep, passed-unstaged, log-cap, budget) leaves no later
  // run that sweeps, so an all-done relaunch is the last place to say the sweep may never have run.
  // A backlogged block's work lands through its park entry's own fix block, so no run of this plan sweeps it.
  const nonSkipPlans = ALL_PLANS.filter((p) => p.status !== 'skip');
  const backloggedIds = ALL_PLANS.filter((p) => p.status === 'backlogged' && (isFullRun || runOnly.includes(p.id))).map((p) => p.id);
  const sweepNeverRan = SWEEP_MODE === 'goal-coverage' && isFullRun
    && nonSkipPlans.every((p) => p.status === 'done' || p.status === 'backlogged');
  const backloggedNote = backloggedIds.length
    ? ` The backlogged blocks ${backloggedIds.join(', ')} are not done: set each done once its park entry is fixed and close has landed that entry's fix block on the user's branch and that work is committed there, as the develop guide's "Working the backlog" step 5 says, or to skip or todo once the user skips that entry, as its step 3 says.`
    : '';
  const sweepNote = sweepNeverRan
    ? ` args.sweep is goal-coverage, but the sweep runs only at the end of a run that builds a block, so it did not run here. If the last run that built blocks halted before its sweep, or a block was backlogged, verify coverage against the goal yourself.`
    : '';
  return {
    runId: RUN_ID,
    status: 'nothing to run (no todo blocks)',
    halted: false,
    haltReason: '',
    regression: false,
    contestedDismissals: 0,
    stateDir: STATE_DIR,
    plansDone: [],
    plansTotal: ALL_PLANS.length,
    sweep: null,
    failed: [],
    parked: [],
    ledger: [],
    statusSync: [],
    backlogEntries: 0,
    backlogFiles: [],
    reviewTrail,
    nextStep: `No block in args.plans has status:"todo"${runOnly ? ` within runOnly [${runOnly.join(', ')}]` : ''}. Nothing was built and nothing was changed. To build a blocked block, resolve its halt and set its \`status:\` back to \`todo\` as the develop guide §2 step 5 says. An older engine's parked block continues as the develop guide §7 says. Once every block is done or skip, this roadmap is finished. To relaunch, ${LAUNCH}. When a run worktree still holds work, land it with \`wt.mjs close\` once the develop guide says the run lands, and report to the user.${sweepNote}${backloggedNote}`,
  };
}

logLine(`develop: ${pending.length}/${ALL_PLANS.length} block(s) to build${runOnly ? ` (runOnly: ${runOnly.join(', ')})` : ''}, round files in ${LAUNCH_DIR} [maxRounds=${MAX_ROUNDS}, ordered=${ORDERED}, suite=${SUITE}, changePolicy=${CHANGE_POLICY}, commit=${COMMIT}]`);
logLine(`develop: roles ${formatRoles(ROLE_KEYS, M, EF, '(developer)')}`);

const ledger = [];               // in-memory, returned to the orchestrator (NOT a written file)
// Also logged per block as one or more STATUS_LOG lines: run logs survive a failed or stopped run, and
// `plan-edit.mjs args` folds them into the plan file.
const statusSync = [];
let backlogEntries = 0;
let backlogUnknown = false;          // a writer's report was unusable, so a file it never named may hold entries
const backlogFiles = new Set();        // the files developers and acceptances named in backlog_blocks
const startedBacklogFiles = new Set(); // every started block's file: what to check when a report is unknown
const keptBranches = [];               // { id, branch } a landed fix block holds the work of and that still exists
// The index's tree id after the last acceptance, or the round-1 developer's report before any acceptance. Each
// acceptance confirms the index still holds it before it stages, so work staged by any other agent halts the run.
let indexTree = null;
let halted = false;
let haltReason = '';
// A value, so the status line never parses haltReason prose. Every halt site sets it.
let haltKind = '';
const doneIds = [];
// Fix blocks that ended on the no-changes terminal. A value, so the result never parses a status.
const noChangeIds = [];
// The fix blocks whose failed restore came beside a restored_branches above 0, whose tree no text may call clean.
const uncleanRestoreIds = [];
// Each commit-mode pass's landing state by block id. A value, so the result never parses a status.
const landingStates = new Map();
// Every agent-dead halt parks first, so a cached replay would return rounds whose work is no longer in the
// tree. The work continues from the park's backlog entry, which links the branch that holds it.
// An ordered run's later blocks depend on the parked one, so its entry is built before they are.
// An agent-dead park is held, so the held-park rule picks between that entry and the block first. A park no
// fix block can build is rebuilt from todo instead, which the halt reason's resume hint says (parkBuildable).
const deadAgentRecovery = (p) => (parkBuildable(p)
  ? `Its work, if any, is parked on a branch that the park's backlog entry links, and the block stays blocked until nextStep's rule for a held park picks that entry or the block. When it picks the entry, ${ORDERED
    ? `work that entry first, as the develop guide's "Working the backlog" says, then relaunch with ${FRESH_ARGS} to build the blocks still todo, since they depend on this block.`
    : `work that entry as the develop guide's "Working the backlog" says, and relaunch with ${FRESH_ARGS} to build the blocks still todo, in either order.`}`
  : 'Its work, if any, is parked on a branch that the park\'s backlog entry links, and the block stays blocked.');
// A hand flip of a plan-file status made before this fold is overwritten by the run's own status edit (develop guide §2 step 5).
const RUN_FOLDED = "`plan-edit.mjs args` has applied this run's statuses";
// The clear destroys the dirt, so it waits for a confirmed non-empty patch. The steps before the clear name
// their output, so a skipped one shows before the clear.
const SET_ASIDE_STEPS = `SET IT ASIDE without touching ${COMMIT ? 'HEAD, which holds every accepted block as a commit' : 'the staged index, which holds every accepted block'}, in these steps. (1) Note what \`${GIT} diff --cached --stat\` prints, then remove the untracked build output and caches, since they regenerate. When \`${GIT} status --porcelain\` then lists no \`??\` file and \`${GIT} diff\` is empty, the tree is settled and no later step applies. Output: the noted \`--stat\` text. (2) Mark each remaining \`??\` untracked file with \`${GIT} add -N -- <file>\`, so the patch carries the new files too. Output: \`${GIT} status --porcelain\` lists no \`??\` line. (3) Create the state dir if needed (\`mkdir -p ${shPath(STATE_DIR)}\`) and save \`${GIT} diff --binary > ${shPath(STATE_DIR)}/set-aside-<n>.patch\` with an n no file there uses. SAVE BEFORE YOU CLEAR: when that patch does not exist or is empty, stop and clear nothing. Output: the patch path, holding a non-empty patch. (4) Restore the modified tracked files with \`${GIT} checkout -- <files>\`, and drop each intent-to-add file with \`${GIT} rm -f -q -- <file>\`. (5) Confirm \`${GIT} status --porcelain\` lists no \`??\` file, \`${GIT} diff\` is empty and \`${GIT} diff --cached --stat\` prints what step 1 noted. Output: those three results. (6) When the dirt was a tracked file the provision command rewrote, such as a lockfile, also fix the command and save it again with \`project-settings.mjs set --provision\`. (7) When the dirt was an earlier interrupted develop run's unfinished block, finish the develop guide's section 7 "Run killed mid-block" steps before you relaunch. Restore the patch later with a plain \`${GIT} apply <patch>\`, never \`--3way\`, which stages what it restores. An unpathed \`git reset\`, \`git rm\` or \`git stash\` touches the index, which holds the accepted baseline.`;
// These halts record their block blocked, and a status flip made by hand before the first fold is overwritten.
const RELAUNCH_STEPS = (settled) => `This run recorded the block as \`blocked\`, so once ${settled} is settled, relaunch in these steps. (1) Run \`plan-edit.mjs args\`, which applies that status. (2) Set this block's \`status:\` back to \`todo\`. (3) Run \`plan-edit.mjs args\` again with \`--reserve ${shq(STATE_DIR)}\`, which also reserves the relaunch's launch folder. Output: the launch args. (4) Relaunch with those args.`;
// A branch that no longer applies holds work only the user can rebuild on the new baseline or drop. The work
// stays on the branch, since putting it in the baseline would skip both reviews. A skipped entry's origin
// blocks stay backlogged until their status is set by hand, since that entry never syncs fixed.
const RESTORE_RECOVERY = 'The user decides how that work continues. Either rebuild the branch on the accepted baseline, by rebasing or re-committing it so that `git diff <branch>^1 <branch>` applies there, keeping the work on the branch and never in the tree, the index or the baseline. Or set the entry\'s `- decision:` to SKIP, delete the branch to drop it, and set each block its `- origin:` line names to `skip`, or to `todo` to rebuild it. Then, once ' + RUN_FOLDED + ', set the block\'s `status:` back to `todo` to build what is left.';

// Commit mode's HEAD before the current block, so a recovery can tell an unlanded commit from a landed one.
function priorHeadText() {
  const priorSha = ledger.filter((r) => r.commit).pop()?.commit;
  return priorSha ? `${priorSha}, the last commit of this launch` : 'the HEAD this launch started from';
}

// An agent's own commit sits on HEAD, which `git diff --cached` does not show, so a commit-mode recovery names it.
function unlandedCommitsNote() {
  if (!COMMIT) return '';
  return ` HEAD before this block was ${priorHeadText()}, so a newer commit holds work no acceptance landed: list each with \`${GIT} log --oneline\` and revert it with \`${GIT} revert <sha>\`.`;
}

// The staged index also holds every block this launch accepted, so a diff against the recorded tree lists
// only what changed after it.
function stagedSinceView(tree = indexTree) {
  return tree ? `${GIT} diff --cached ${tree}` : `${GIT} diff --cached`;
}

/**
 * What a verdict that halts before its landing is read still reported as landed, or '' when it reported neither a
 * commit nor staged=true. A commit sits on HEAD, which `git diff --cached` does not show, so it is named first.
 * `carried` is what such a commit may carry, and `stagedNote` ends the sentence on staged work.
 */
function reportedLandingNote(acc, landing, carried, stagedNote) {
  if (landing?.claimed) {
    const { view, reject } = landedRecovery(landing, GIT, stagedSinceView(null));
    return `It still reported commit ${landing.sha || JSON.stringify(acc.commit_sha)}, which may carry ${carried}: inspect \`${view}\` and ${reject}.`;
  }
  return acc.staged === true ? `It still reported staged=true, ${stagedNote}` : '';
}

const reportsStatus = (ret, status) => Array.isArray(ret.results) && ret.results.some((r) => r?.status === status);
const holdsOtherTree = (ret) => indexTree !== null && SHA_PATTERN.test(trimmedText(ret.risk_snapshot)) && trimmedText(ret.risk_snapshot) !== indexTree;
/**
 * The rules contradictionIn reads for a round-1 return that reports a failed restore. They sit here and not beside
 * the developer schema, since two of them read run values. A failed restore stops its developer before VERIFY-FIRST
 * with every restore undone, so a sign of later work shows a text such as "none". A FAILED result alone is no sign,
 * since it is the one status that fits an ACTIONABLE entry whose branch did not apply. A restored_branches above 0
 * alone is none either, since a developer may count a branch it applied and then undid.
 */
const restoreContradictions = (p) => [
  { says: 'a restore_failed text for a block that continues no parked work', holds: () => !ownContinues(p) },
  { says: 'a restore_failed text with an entry reported FIXED or STALE', holds: (ret) => reportsStatus(ret, 'FIXED') || reportsStatus(ret, 'STALE') },
  { says: 'a restore_failed text with a pulled entry reported', holds: (ret) => Array.isArray(ret.pulled_results) && ret.pulled_results.length > 0 },
  { says: 'a restore_failed text with a risk_snapshot that differs from the index tree', holds: holdsOtherTree },
];

// A failed restore returns restored_branches 0, so a count above 0 leaves it open whether that developer undid every restore.
const uncleanRestoreNote = (ids) => `The developer of ${ids.join(', ')} also returned restored_branches above 0, so the tree may still hold restored work: inspect \`${GIT} status --porcelain\` before you relaunch, since the relaunch halts on a dirty baseline.`;

/**
 * What a dead acceptance verifier may have left past park's reach, which saves only unstaged work. It runs
 * `git add`, and in commit mode the commit and its hooks, before it returns, so it can die after either.
 */
function deadAcceptanceCheck(p) {
  const beforeRoute = parkBuildable(p) ? 'before you pick the route the held-park rule gives this block' : 'before you set this block back to todo';
  // The branch's first parent is the staged index in stage mode and HEAD in commit mode (park step 1b).
  if (!COMMIT) return `It may have staged the block's files before it died: check \`${stagedSinceView()} --stat\` for them ${beforeRoute}. Any such work is in the branch's first parent, the staged index, so it is outside the park's branch diff, and that branch then does not hold all of the block's work.`;
  return `It may have staged or committed the block before it died. Run \`${GIT} log -1 --stat\` ${beforeRoute}. HEAD before this block was ${priorHeadText()}, so a newer commit is this block's, and no landing check ran on it: revert it with \`${GIT} revert <sha>\`. Work that commit holds is in the branch's first parent, HEAD, so it is outside the park's branch diff, and that branch then does not hold all of the block's work. Then \`${GIT} diff --cached --stat\` lists any files it staged: unstage them with \`${GIT} restore --staged -- <files>\` and set them aside. Work it only staged is inside the branch's diff.`;
}

/**
 * Folds one writer's backlog report into the run's count. A report it cannot use makes the count
 * unknown, since a file the writer never named may hold its entries.
 */
function recordBacklog(p, round, writer, count, namedBlocks) {
  // A pass's own id names no file, since each entry belongs to the member whose entry led to it.
  const issueBlocks = p.blocks ? p.blocks.map((b) => b.id) : [p.id];
  const countKnown = Number.isInteger(count) && count >= 0;
  const blocksKnown = Array.isArray(namedBlocks) && namedBlocks.every((id) => issueBlocks.includes(id))
    && !(count > 0 && namedBlocks.length === 0);
  if (!countKnown || !blocksKnown) {
    backlogUnknown = true;
    return;
  }
  const writtenFiles = [...new Set(namedBlocks)].map(backlogFile);
  backlogEntries += count;
  for (const file of writtenFiles) backlogFiles.add(file);
  if (count > 0) logLine(`  ⓘ ${p.id} r${round}: ${writer} added ${count} backlog entr${count === 1 ? 'y' : 'ies'} to ${writtenFiles.join(', ')}`);
}

// The halts that leave an accepted block's work in the baseline or the index for the operator to inspect.
const INSPECT_LANDING = new Set(['acceptance-regression', 'commit-unverified']);
// The halts whose cause the operator resolves before the work continues: an unsafe tree, work that may sit in a commit
// or in stage mode the index, where the branch's diff omits it, or a plan block no agent could read, which the entry's fix block also reads.
const HELD_PARK_HALTS = new Set(['park-unsafe', 'staging-unconfirmed', 'rejected-staged', 'agent-dead', 'plan-unreadable']);
/** The recovery a commit-mode pass halt names. Its fix issues and pulled entries synced needs-attention, so a kept block closes them by hand. */
function inspectStatus(p, round, landing) {
  const issueNote = p.mode === 'fix'
    ? ` When you set it \`done\`, also set each fix issue that ${acceptanceFile(p.id, round)} confirmed closed to \`fixed\` or \`stale\`.`
    : '';
  // Only an `args --backlog` call folds a run's statuses into backlog files, and a later fold would overwrite a hand edit made before it.
  // `--fold-only` writes that fold with no launch args and no done file set to todo.
  const pulledNote = PROACTIVE
    ? ` When you set it \`done\`, also run \`plan-edit.mjs args --backlog ${shPath(BACKLOG_DIR)} --fold-only\`, which writes this run's statuses into the backlog files and prints nothing, and only then set each pulled entry ${pulledFile(p.id)} lists that ${acceptanceFile(p.id, round)} confirmed closed to \`fixed\` or \`stale\`.`
    : '';
  return `This run recorded the block as \`blocked\`. Once ${RUN_FOLDED}, set its \`status:\` to \`done\` when the accepted baseline holds its reviewed work as you want it, or, once you ${landedRecovery(landing, GIT, stagedSinceView(null)).reject}, to \`todo\` to rebuild it.${issueNote}${pulledNote} Then relaunch with ${FRESH_ARGS}.`;
}

/**
 * Records a finished block or pass: its ledger row, each member block's status, each changed fix entry's, and each
 * pulled entry's. `keptOnBranch` is true when the park's branch holds the block's work or may hold it. Each pulled entry
 * that work fixes then stays as it is.
 */
function finishBlock(p, rec, blockStatus, fix, pulled, superseded, keptOnBranch = false) {
  const members = p.blocks ?? [{ id: p.id, planPath: p.planPath }];
  const landed = blockStatus === 'done';
  const issueEdits = fix ? fix.edits(landed, superseded) : [];
  const statusEdits = [...members, ...issueEdits].map((e) => ({ planPath: e.planPath, id: e.id, key: 'status', value: e.value ?? blockStatus }));
  const edits = [...statusEdits, ...pulled.edits(landed, keptOnBranch)];
  rec.droppedIssues = fix ? fix.dropped(landed, superseded) : [];
  rec.pulled = pulled.ledger();
  rec.pulledOnBranch = keptOnBranch ? pulled.onBranch() : [];
  ledger.push(rec);
  statusSync.push(...edits);
  for (const line of statusLines(edits, STATUS_LOG, STATUS_LINE_MAX)) logLine(line);
}

for (const p of pending) {
  if (halted) break;
  // Budget guard: when the user set a token target (e.g. "+500k"), stop CLEANLY between blocks rather
  // than letting an agent() call throw mid-block. Accepted blocks stay staged, or committed in commit mode; resume continues.
  if (underBudgetFloor()) {
    halted = true;   // so the reason + resume instruction surface in the return value
    haltKind = 'budget';
    haltReason = `Stopped before block ${p.id}: ~${Math.round(budget.remaining() / 1000)}k tokens remain (< minPlanBudget). Relaunch with ${FRESH_ARGS}: it applies this run's statuses, so the relaunch builds only the blocks still todo.`;
    logLine(`⏸ ${haltReason}`);
    break;
  }
  // A block starts only while its status line fits inside LOG_CAP, and one that overran it halts the next.
  // Progress lines have stopped by then, so the halt reason travels in the return value alone.
  if (statusRoom() < 1) {
    halted = true;
    haltKind = 'log-cap';
    haltReason = `Stopped before block ${p.id}: Claude Code keeps only a run's first ${LOG_CAP} log lines, and this block's status line could fall past them. Relaunch with ${FRESH_ARGS}: it applies this run's statuses, so the relaunch builds only the blocks still todo.`;
    break;
  }

  // A block's model and effort pick its developer, and its park agent when models.park or efforts.park is unset. Reviews stay on the run's models and efforts.
  const devModel = p.model ?? M.develop;
  const devEffort = p.effort ?? EF.develop;
  logLine(`▶ block ${p.id} [mode=${p.mode}, gate=${p.gate}${p.model ? `, model=${p.model}` : ''}${p.effort ? `, effort=${p.effort}` : ''}]${p.blocks ? ` packing ${p.blocks.map((b) => b.id).join(', ')}` : ''}`);
  const rec = { id: p.id, mode: p.mode, gate: p.gate, model: devModel, effort: devEffort, status: 'pending', rounds: 0, closingPass: false, qualityRounds: 0, contested: 0, planAmendments: 0, staged: false, reachable: false, regression: false, results: null, thinEvidence: false, contradicted: false, parked: false, parkReturned: false, parkCleared: false, saveUnclear: false, branch: null, entryWritten: false, superseded: [], unreportedSuperseded: [], unappliedSuperseded: [], heldPark: false, backlogged: false, commit: null, droppedIssues: [], pulled: [], pulledOnBranch: [], landingReviews: [] };
  const fix = p.mode === 'fix' ? fixTracker(p, logLine) : null;
  const pulled = pulledTracker(p, { PLAN_FILES, PULLED_ID, PULLED_STATUSES, pulledEntryFile, pulledEntryBlock, pulledMark, logLine });
  const files = fileTracker();
  const absentFiles = () => ({ ...files.absent(), pulled: pulled.none() });
  const lastReports = (round, carryFrom) => ({ lastFix: fix ? fix.reported() : [], lastPulled: pulled.reported(), pulledNone: pulled.none(), dismissedNone: files.absent().dismissed, amendedNone: files.absent().amended, base: roundBase(round, riskSnapshots, indexTree), carryFrom, nitPath: reviewNitPath, reviewSorted: sortedReviews.has(reviewPath) });
  for (const b of p.blocks ?? [p]) startedBacklogFiles.add(backlogFile(b.id));
  // The fix terminal this block ended on: 'no-changes' or 'restore-failed' ('' = none). Neither
  // parks: the tree is clean, so park would have nothing to save.
  let fixTerminal = '';
  // The terminal parks nothing, so each caller passes the proof that the tree holds no work of the block.
  const endNoChanges = (round, treeProof) => {
    fixTerminal = 'no-changes';
    noChangeIds.push(p.id);
    rec.status = 'no-changes (the fix block closed no issue: every entry was skipped or none was reported)';
    if (ORDERED) {
      halted = true;
      haltKind = 'no-changes';
      haltReason = `Fix block ${p.id} produced no changes in ${roundName(round)}: every entry it reported was SKIPPED (or it reported none), so nothing was fixed and nothing was staged. This is an ORDERED run, so the blocks after it were not attempted. Read the block itself — an entry only gets fixed while its \`- decision:\` line says ACTIONABLE, its \`- status:\` is not fixed or stale and it carries no \`- pulled:\` line and no line that starts with \`**Parked with:**\` — then flip it back to todo once ${RUN_FOLDED}, and relaunch. ${treeProof}`;
    }
  };
  // The latest review file the next stage must read. Empty until a reviewer writes one, and never replaced
  // by a path nobody wrote. Only an escalated park can see it empty, and its entry then names no review file.
  let reviewPath = '';
  // The nit-only blind review of the full round whose failed acceptance reviewPath names, handed to the next developer beside it, or ''.
  let reviewNitPath = '';
  // The acceptance reviews that sort their gaps, whose blocking gaps alone are the next developer's work.
  const sortedReviews = new Set();
  // Every review of this block that holds findings or gaps, in round order, for acceptance to re-check.
  const earlierReviews = new Set();
  // The blind reviews outside the closing pass that went to acceptance with findings, which it names apart and grades itself.
  const gradedReviews = new Set();
  // The rounds since the block's last blind review or last clean acceptance audit. Acceptance audits the risk
  // file of each one that changed a file. The tree is CUMULATIVE, so a skipped review leaves each of them
  // unjudged until one of those runs.
  const unreviewedRounds = [];
  // Per round, the tree id its developer returned as risk_snapshot, or null, which acceptance reads as no risk file.
  const riskSnapshots = {};
  // The unfinished branches round 1 restored into the tree. Only round 1 returns the count, and a later round still needs it.
  let restoredBranches = 0;
  // The latest round whose gate the engine counted as satisfied, by a run or by a carry, or null.
  let satisfiedRound = null;
  // A round since the last blind review judged a change not low risk or returned no boolean judgment.
  let riskDue = false;
  // An acceptance verdict since the last blind review found a risk judgment wrong.
  let misclassified = false;
  // Why a blind review is owed before acceptance, or '' when the developer's risk judgment lets the round
  // go straight there. The block's first round with a satisfied gate never rests on that judgment.
  const reviewDueReason = () => {
    if (rec.qualityRounds === 0) return 'the block has had no blind review in this launch';
    if (riskDue) return 'a round since its last blind review judged a change not low risk or gave no judgment';
    if (misclassified) return 'an acceptance verdict found a risk judgment wrong';
    return '';
  };
  // Set when round MAX_ROUNDS ends without a passed acceptance, which earns the block its closing pass.
  let closingDue = false;
  // The backlog entries the closing pass listed (null when its list was unusable), for the park record.
  let closingRecorded = [];
  let accepted = false;
  // `escalated` marks the halts that park their work. A halt that sets none skips the park: a round-1 baseline
  // halt (dirty-baseline, staged-baseline) changed nothing, and relayed-request may leave developer changes.
  let escalated = false;
  // An agent-dead halt's text on where its parked work continues, apart from haltReason, since an unsafe park makes it false.
  let deadRecovery = '';
  // The escalation's kind when it parks without halting the run (needs-user in an unordered run).
  let parkKind = '';
  let round = 0;

  while (round < MAX_ROUNDS || closingDue) {
    round++;
    const closing = round === CLOSING_ROUND;
    const late = isLateRound(round);
    // This round's blind review when acceptance grades its findings, or ''. The closing acceptance sorts its own review's nits instead.
    let roundReviewPath = '';
    closingDue = false;
    if (closing) rec.closingPass = true;
    else rec.rounds = round;
    // A carry round starts on the tree its previous round handed on with a satisfied gate. This one value tells
    // the developer it may skip the gate and lets the engine carry that result, so the two never disagree.
    const carryFrom = !closing && satisfiedRound === round - 1 && riskSnapshots[satisfiedRound] ? satisfiedRound : null;

    // ---- DEVELOP -----------------------------------------------------------
    phase('Develop');
    // Two call sites, so the flow map draws the closing pass as a node of its own.
    let dev;
    if (!closing) {
      dev = await callAgent(developPrompt(p, round, reviewPath, lastReports(round, carryFrom)), roleOpts('develop', {
        model: devModel, effort: devEffort, schema: developSchema(p.mode, false, round === 1), phase: 'Develop', label: `develop ${p.id} r${round}`,
      }));
    } else {
      logLine(`  ↻ ${p.id}: round ${MAX_ROUNDS} ended without a passed acceptance → closing pass (r${round}), with no develop round after it`);
      dev = await callAgent(developPrompt(p, round, reviewPath, lastReports(round, carryFrom)), roleOpts('develop', {
        model: devModel, effort: devEffort, schema: developSchema(p.mode, true, false), phase: 'Develop', label: `develop-closing ${p.id}`,
      }));
    }

    files.record(round, dev);

    // ---- PRECONDITION: the developer AGENT itself came back -----------------------------------------
    // A dead developer is agent-dead, not a gate miss that burns the round budget. Halt, not throw, so
    // park still runs.
    if (!dev) {
      halted = true;
      escalated = true;   // it may have touched the tree before dying → park rather than abandon
      haltKind = 'agent-dead';
      haltReason = `Developer for block ${p.id} returned nothing in ${roundName(round)} (agent skipped or died) — no work can be assumed either way.`;
      deadRecovery = ` ${deadAgentRecovery(p)}`;
      rec.status = 'BLOCKED (agent died)';
      // It may have appended a backlog entry before it died.
      backlogUnknown = true;
      logLine(`  ✋ ${p.id} r${round}: developer returned nothing (agent skipped or died) → halting before any review agent`);
      break;
    }
    // All three are recorded before every halt below, since a developer that halts may already have appended a
    // backlog entry, marked its pulled entries or amended the plan.
    recordBacklog(p, round, 'developer', dev.backlog_entries, dev.backlog_blocks);
    pulled.record(dev);
    // MATRIX 6a: only the count travels. Coerced so garbage cannot poison the ledger total.
    const amendments = Number(dev.plan_amendments) || 0;
    if (amendments > 0) {
      rec.planAmendments += amendments;
      logLine(`  ⚠ ${p.id} r${round}: ${amendments} plan amendment(s) recorded — see ${amendedFile(p.id)}`);
    }

    // ---- PRECONDITION: no user request was relayed into the developer's context ----------------------
    // A run launched inside a user turn relays that message to every agent, the blind reviewer included. It
    // halts without a park, since the park agent would read the same message. The developer may have
    // changed the tree, and this run never reviewed that work.
    if (dev.relayed_request === true) {
      halted = true;
      rec.status = 'BLOCKED (relayed request)';
      haltKind = 'relayed-request';
      haltReason = `Developer for block ${p.id} held a user request that the harness relayed ahead of its task (${roundName(round)}). ${RELAY_CAUSE}, so no agent of this launch can be trusted. Relaunch ${NOTIFICATION_TURN_RULE}: ${LAUNCH}. The developer may have changed ${REPO} before it returned, and this run did not review or park that work. Inspect \`${GIT} status --porcelain\`, since the relaunch halts on a dirty baseline otherwise. When it lists any change, ${SET_ASIDE_STEPS} ${RELAUNCH_STEPS('the tree')}`;
      logLine(`  ✋ ${p.id} r${round}: the developer's context held a relayed user request, so the run was launched inside a user turn → halting before any review agent (relaunch from a notification turn)`);
      break;
    }

    // ---- PRECONDITION (round 1 of every block): the unstaged tree must have been CLEAN --------------
    // Reviewers scope on the unstaged diff, so pre-existing work would be judged as this block's. Checked
    // before plan_obtained, whose halt parks: a developer that stops here never ran its block command.
    if (round === 1) {
      // Guard the value, never its coercion: Number(null), Number(false) and Number('') are a finite 0,
      // which reads as clean.
      const dirty = dev?.baseline_dirty_files;
      if (typeof dirty !== 'number' || !Number.isFinite(dirty)) {
        logLine(`  ⚠ ${p.id} r1: developer did not report baseline_dirty_files — the clean-baseline precondition was NOT verified`);
      } else if (dirty > 0) {
        halted = true;
        rec.status = 'BLOCKED (dirty baseline)';
        haltKind = 'dirty-baseline';
        haltReason = `Block ${p.id} was not started: ${dirty} file(s) in ${REPO} already held UNSTAGED or untracked work. The unstaged tree IS the reviewers' scope, so this run would review and judge that work as its own. Inspect it (${GIT} status --porcelain). ${REPO} is the run worktree, and the user's own edits stay in the user's checkout, so this dirt is never the user's work. Never \`git add -A\` it or commit it, since wt close would land it on the user's branch with no reviewer having read it. ${SET_ASIDE_STEPS} Nothing was built. ${RELAUNCH_STEPS('the tree')}`;
        logLine(`  ✋ ${p.id}: ${dirty} pre-existing unstaged/untracked file(s) in ${REPO} → halting before any review agent (run-worktree dirt is never the user's work, so never ${COMMIT ? 'commit' : 'git add -A'} it; set it aside as a git diff --binary patch, never git stash, which takes the index too — steps in the halt reason)`);
        break;
      }
      // Commit mode only: acceptance's commit would carry staged work that no reviewer passed. Guarded like
      // the dirty count, since a missing value must never read as an empty index.
      if (COMMIT) {
        const stagedCount = dev.baseline_staged_files;
        if (typeof stagedCount !== 'number' || !Number.isFinite(stagedCount)) {
          logLine(`  ⚠ ${p.id} r1: developer did not report baseline_staged_files — the empty-index precondition was NOT verified`);
        } else if (stagedCount > 0) {
          halted = true;
          rec.status = 'BLOCKED (staged baseline)';
          haltKind = 'staged-baseline';
          haltReason = `Block ${p.id} was not started: ${stagedCount} file(s) in ${REPO} were already STAGED. This run commits each accepted block, so the next commit would carry staged work that no reviewer passed. Inspect them (\`${GIT} diff --cached --stat\`), then commit them when they are your own reviewed work, or unstage them with \`${GIT} restore --staged -- <files>\`. Nothing was built. ${RELAUNCH_STEPS('the index')}`;
          logLine(`  ✋ ${p.id}: ${stagedCount} file(s) already staged in ${REPO} → halting before any review agent (commit or unstage them — ${GIT} diff --cached --stat)`);
          break;
        }
      }
      // Only an index no acceptance of this launch has recorded falls back to the developer's report.
      if (indexTree === null) {
        const baselineTree = trimmedText(dev.baseline_index_tree);
        indexTree = SHA_PATTERN.test(baselineTree) ? baselineTree : null;
        if (indexTree === null) {
          logLine(`  ⚠ ${p.id} r1: developer reported no tree id as baseline_index_tree (${String(JSON.stringify(dev.baseline_index_tree)).slice(0, 100)}) → acceptance has no index to confirm before it stages`);
        }
      }
    }

    // ---- PRECONDITION: the developer actually HAS its block -----------------------------------------
    // The block command runs in the agent's shell, so this attestation is the only proof the block
    // arrived. `=== false` leaves a null return to the agent-dead halt above.
    if (dev?.plan_obtained === false) {
      halted = true;
      escalated = true;   // it may have touched the tree before giving up → park rather than abandon
      haltKind = 'plan-unreadable';
      // This halt runs before the UNSTAGED check below, so it names a missing attestation itself.
      const stagingNote = dev.unstaged_confirmed === true ? ''
        : ` It also did not confirm that its work stayed UNSTAGED (unstaged_confirmed=${JSON.stringify(dev.unstaged_confirmed)}), so inspect \`${stagedSinceView()}\` before resuming.${unlandedCommitsNote()}`;
      haltReason = `Developer for block ${p.id} could not obtain its plan (${roundName(round)}). ${planCommandsLine(p)}. A non-zero exit names the cause (an id matching no "## Plan:" block, a pruned or mistyped plan file, or the command not permitted in this environment). Nothing was built from a guess.${stagingNote}`;
      rec.status = 'BLOCKED (plan unreadable)';
      logLine(`  ✋ ${p.id} r${round}: developer never got its plan → halting before any review agent`);
      break;
    }

    // ---- FIX MODE: the per-issue results ARE the round's record ------------------------------------
    // Recorded before the halts below so an escalated block still reaches the ledger.
    if (fix) {
      fix.record(dev);
      rec.results = fix.ledger();
    }
    // ---- PRECONDITION: the work is still UNSTAGED ---------------------------------------------------
    // Self-staged work would skip both reviewers and be inherited as the accepted baseline. It follows the
    // dead-agent, dirty-baseline and plan_obtained guards, since a null return also fails `!== true`, and
    // precedes needs_user, since a staged index must halt even an unordered run.
    if (dev.unstaged_confirmed !== true) {
      halted = true;
      escalated = true;   // real work is probably in the tree → park it rather than abandon it
      haltKind = 'staging-unconfirmed';
      haltReason = `Developer for block ${p.id} did not confirm its work stayed UNSTAGED in ${roundName(round)} (unstaged_confirmed=${JSON.stringify(dev.unstaged_confirmed)}). Neither reviewer reads what the staged index holds — the blind critic reads \`git diff\`, ${COMMIT
        ? "and acceptance's commit takes whatever is staged — so anything staged here would be reviewed by nobody and then committed as known-good"
        : 'acceptance treats `git diff --staged` as the accepted baseline — so anything staged here would be reviewed by nobody and then inherited as known-good'}. Inspect \`${stagedSinceView()}\` before resuming.${unlandedCommitsNote()}`;
      if (dev.needs_user === true) {
        rec.needsUser = true;
        haltReason += ` The developer also escalated a user-only decision (see ${questionFile(p.id)}).`;
      }
      rec.status = 'BLOCKED (staging unconfirmed)';
      logLine(`  ✋ ${p.id} r${round}: developer did not confirm its work stayed UNSTAGED → halting before any review agent (inspect ${stagedSinceView()})`);
      break;
    }
    if (dev?.needs_user === true) {
      escalated = true;   // real work may be in the tree → park it below rather than abandoning it there
      rec.status = 'BLOCKED (needs user)';
      rec.needsUser = true;
      // No later block depends on this one in an unordered run, so only an ordered run stops.
      if (ORDERED) {
        halted = true;
        haltKind = 'needs-user';
        haltReason = `Developer halted for a user-only decision in block ${p.id}, ${roundName(round)} (see ${questionFile(p.id)}).`;
      } else {
        parkKind = 'needs-user';
      }
      logLine(`  ✋ ${p.id} r${round}: developer escalated a user-only decision → ${ORDERED ? 'halting' : 'parking it, the unordered run continues'} (see ${questionFile(p.id)})`);
      break;
    }
    // ---- FIX MODE, ROUND 1: a branch whose work no longer applies --------------------------------------
    // The developer reversed every restore and changed nothing, so the block ends without a park, which
    // would commit an empty tree, and the branch keeps the work for the user.
    // The field is free text, and that end leaves built work in the tree with no saved copy, so a text the rest of
    // the return contradicts takes the gate and the reviews, which judge the tree as it is.
    const restoreError = fix && round === 1 ? trimmedText(dev.restore_failed) : '';
    const restoreContradiction = restoreError ? contradictionIn(dev, restoreContradictions(p)) : '';
    if (restoreContradiction) {
      logLine(`  ⚠ ${p.id} r${round}: developer returned ${restoreContradiction}, which contradicts itself (restore_failed=${JSON.stringify(restoreError.slice(0, 300))}) → treated as no failed restore, so its gate and reviews judge the tree`);
    } else if (restoreError) {
      fixTerminal = 'restore-failed';
      rec.restoreError = restoreError;
      const uncleanRestore = Number.isInteger(dev.restored_branches) && dev.restored_branches > 0;
      if (uncleanRestore) uncleanRestoreIds.push(p.id);
      rec.status = 'blocked (an unfinished branch did not apply)';
      logLine(`  ✋ ${p.id}: an unfinished branch did not apply onto the accepted baseline (${restoreError.slice(0, 300)}) → the block is blocked and every branch stays as it was`);
      if (ORDERED) {
        halted = true;
        haltKind = 'restore-failed';
        haltReason = `Fix block ${p.id} could not restore an unfinished branch in round 1: ${restoreError}. ${uncleanRestore ? `${uncleanRestoreNote([p.id])} The branch still holds the work.` : 'Its developer reversed every restore, so the tree is clean, and the branch still holds the work.'} This is an ORDERED run, so the blocks after it were not attempted. ${RESTORE_RECOVERY}`;
      }
      break;
    }
    if (dev?.dismissed_count) {
      logLine(`  ${p.id} r${round}: developer wrote ${dev.dismissed_count} DISMISSED line(s) → ${dismissedFile(p.id)} (acceptance judges them)`);
    }
    // ---- RISK: the developer's judgment of this round's changes -------------------------------------
    unreviewedRounds.push(round);
    const snapshot = trimmedText(dev.risk_snapshot);
    riskSnapshots[round] = SHA_PATTERN.test(snapshot) ? snapshot : null;
    if (riskSnapshots[round] === null) {
      logLine(`  ⚠ ${p.id} r${round}: developer returned no tree id as risk_snapshot (${String(JSON.stringify(dev.risk_snapshot)).slice(0, 100)}) → acceptance counts its risk file as missing`);
    }
    if (typeof dev.review_needed !== 'boolean') {
      logLine(`  ⚠ ${p.id} r${round}: developer returned no risk judgment (review_needed=${JSON.stringify(dev.review_needed)}) → counted as needing a blind review`);
    }
    if (dev.review_needed !== false) riskDue = true;
    if (round === 1 && Number.isInteger(dev.restored_branches)) restoredBranches = dev.restored_branches;

    // ---- CLOSING PASS: its listed entries park nothing, since the closing acceptance sorts each gap ----
    if (closing) {
      const listed = dev.recorded_entries;
      closingRecorded = Array.isArray(listed) && listed.every((id) => typeof id === 'string') ? listed : null;
      if (closingRecorded === null) logLine(`  ⚠ ${p.id}: the closing pass returned no usable list of the backlog entries it listed (recorded_entries=${JSON.stringify(listed)})`);
      else if (closingRecorded.length) logLine(`  ⓘ ${p.id}: the closing pass listed ${closingRecorded.join(', ')}, each a fix that needs a blind review`);
    }

    // A tree that matches the snapshot the satisfied round handed on is the tree that gate already proved.
    const carried = carryFrom !== null && dev.test_outcome === 'not-run' && riskSnapshots[round] === riskSnapshots[carryFrom];
    if (carried) logLine(`  ⓘ ${p.id} r${round}: the developer ran no gate on the tree round ${carryFrom} handed on → round ${carryFrom}'s gate result carries`);
    const gateSatisfied = carried || gateOk(p.gate, dev);
    if (gateSatisfied) satisfiedRound = round;
    // The closing pass has no round left to re-run a red gate, so acceptance judges it as a gap.
    if (!closing && !gateSatisfied) {
      // Retain reviewPath: a still-open review, such as a quality CONTEST, must keep being addressed. At
      // the budget the engine holds the only copy of why the gate was red, so log it.
      if (round >= MAX_ROUNDS) {
        logLine(`  ⚠ ${p.id} r${round}: gate(${p.gate}) not satisfied at round budget (via=${dev?.verification_method || 'n/a'})${dev?.gate_output ? ` — last gate output: ${String(dev.gate_output).slice(-500)}` : ''}`);
        closingDue = true;
        continue;
      }
      logLine(`  ↻ ${p.id} r${round}: gate(${p.gate}) not satisfied (build=${dev?.build_passed}, test=${dev?.test_outcome}, count=${dev?.tests_run_count}, suite=${dev?.full_suite_outcome}, via=${dev?.verification_method || 'n/a'}) → another develop round`);
      continue;
    }

    // ---- FIX MODE, A ROUND WITH A SATISFIED GATE: the block closed nothing --------------------------
    // Derived from the block's record over all rounds, since an earlier round may hold the real report, and
    // from this round's raw results, since an id reported twice keeps only its last status in the record.
    // A STALE claim, alone or beside SKIPPED entries, is one acceptance must confirm, so it falls through. All
    // SKIPPED or no report closed nothing.
    // A restored branch is unstaged work no result reflects, so it falls through to the reviews, and a park saves it.
    // A pulled entry's change is unstaged work too, so a block that built one falls through to the reviews.
    const statuses = fix ? fix.reported().map(([, status]) => status) : [];
    const isWork = (status) => status === 'FIXED' || status === 'FAILED';
    const reportedWork = Array.isArray(dev.results) && dev.results.some((r) => isWork(r?.status));
    // The record closed nothing, so a pass of the block closed nothing either.
    const closedNothing = fix !== null && !statuses.some((status) => isWork(status) || status === 'STALE') && pulled.reported().length === 0;
    const produced = statuses.some(isWork) || reportedWork || pulled.reported().length > 0;
    // A snapshot equal to the accepted index proves that the tree holds no edit, so it outweighs every sign below.
    const treeProven = riskSnapshots[round] !== null && riskSnapshots[round] === indexTree;
    // Halt-reason text for each held value that says the tree may hold work although the record closed nothing.
    const workSigns = treeProven ? [] : [
      riskSnapshots[round] !== null && indexTree !== null ? `the developer's snapshot of that round is tree ${riskSnapshots[round]}, while the index held tree ${indexTree}` : '',
      restoredBranches > 0 ? `round 1 restored ${restoredBranches} unfinished branch(es) into the tree` : '',
      reportedWork ? 'the developer also reported an entry FIXED or FAILED in that round' : '',
    ].filter(Boolean);
    if (fix && !produced && gateSatisfied) {
      const staleCount = statuses.filter((status) => status === 'STALE').length;
      if (round === 1 && restoredBranches > 0) {
        logLine(`  ⚠ ${p.id}: closed no issue, but its round 1 restored ${restoredBranches} unfinished branch(es) into the tree → the reviews judge that work`);
      } else if (staleCount > 0) {
        const claim = staleCount === statuses.length
          ? `every issue reported already resolved (all ${staleCount} STALE)`
          : `${staleCount} issue(s) reported already resolved (STALE), the rest SKIPPED`;
        logLine(`  ${p.id}: ${claim} — acceptance confirms each claim`);
      } else if (round === 1 ? workSigns.length > 0 : !treeProven) {
        // The terminal parks nothing. Round 1 started on a clean tree, so there a missing snapshot is no sign of work.
        logLine(`  ⚠ ${p.id} r${round}: closed no issue, but its snapshot does not prove that the tree holds no work → the reviews judge the tree`);
      } else {
        logLine(`  ⚠ ${p.id}: no changes produced — ${statuses.length ? 'every entry was skipped' : 'the developer reported no entries at all'}; the block is NOT done and its issues stay open`);
        endNoChanges(round, 'The tree is clean.');
        break;
      }
    }

    // ---- QUALITY REVIEW (blind, must be clean or nit-only before acceptance in a full round) ----------------
    // The closing pass reaches it whatever its gate, since no later round could review its changes before they land.
    // Its findings and a late round's go to the same round's acceptance, which sorts what blocks.
    const reviewOwed = reviewDueReason() !== '';
    if (reviewOwed) {
      phase('Quality');
      rec.qualityRounds++;
      const quality = await callAgent(qualityPrompt(p, round, absentFiles()), roleOpts('quality', {
        schema: QUALITY_SCHEMA, phase: 'Quality', label: `quality ${p.id} r${round}`,
      }));
      // A dead reviewer is not a clean review, and the next round would read a review file nobody wrote.
      if (!quality) {
        halted = true;
        escalated = true;
        haltKind = 'agent-dead';
        haltReason = `Quality reviewer for block ${p.id} returned nothing in ${roundName(round)} (agent skipped or died) — that is NOT a clean review.`;
        deadRecovery = ` ${deadAgentRecovery(p)}`;
        rec.status = 'BLOCKED (agent died)';
        logLine(`  ✋ ${p.id} r${round}: quality reviewer returned nothing (agent skipped or died) → halting`);
        break;
      }
      // It judged the entire block diff, so every earlier round's changes now have a blind review.
      unreviewedRounds.length = 0;
      riskDue = false;
      misclassified = false;
      if (quality?.contested_dismissals) {
        const contestRoute = closing ? 'the closing acceptance sorts each contest'
          : late ? 'acceptance judges each contest this round' : 'developer must fix or escalate, not re-dismiss';
        rec.contested += quality.contested_dismissals;
        logLine(`  ⚠ ${p.id} r${round}: quality CONTESTED ${quality.contested_dismissals} dismissal(s) — ${contestRoute} (${dismissedFile(p.id)})`);
      }
      // clean means no finding and no contest, so a clean:true beside any of the three counts is not clean.
      const qualityContradiction = contradictionIn(quality, QUALITY_CONTRADICTIONS);
      const qualityClean = quality.clean === true && !qualityContradiction;
      if (qualityContradiction) {
        logLine(`  ⚠ ${p.id} r${round}: quality returned ${qualityContradiction}, which contradicts itself (clean=${quality.clean}, issue_count=${quality.issue_count}, defect_count=${quality.defect_count}, contested_dismissals=${quality.contested_dismissals}) → treated as NOT clean`);
      }
      // A nit-only review needs the integer 0, so in a full round a missing or garbled defect_count routes its findings to the developer.
      const nitOnly = Number(quality.issue_count) > 0 && quality.defect_count === 0 && !(Number(quality.contested_dismissals) > 0);
      if (!qualityClean) {
        // An unwritten review file would send the next developer, and park, to a path nobody wrote.
        if (!isAttested(quality, 'wrote_file')) {
          halted = true;
          escalated = true;
          haltKind = 'review-unwritten';
          haltReason = `Quality reviewer for block ${p.id} reported findings in ${roundName(round)} but did not confirm writing ${qualityFile(p.id, round)}, so there is no review file for the next stage to read. Check whether that file exists before resuming.`;
          rec.status = 'BLOCKED (review file not written)';
          logLine(`  ✋ ${p.id} r${round}: quality reviewer did not confirm writing ${qualityFile(p.id, round)} → halting`);
          break;
        }
        const reviewFile = qualityFile(p.id, round);
        earlierReviews.add(reviewFile);
        if (closing || !nitOnly) {
          reviewPath = reviewFile;
          reviewNitPath = '';
        }
        if (late || (nitOnly && !closing)) {
          roundReviewPath = reviewFile;
          gradedReviews.add(reviewFile);
        }
        const found = `${quality.issue_count ?? '?'} issue(s)`;
        if (closing) {
          logLine(`  ⚠ ${p.id}: the closing blind review found ${found} → the closing acceptance sorts them (see ${reviewFile})`);
        } else if (nitOnly) {
          logLine(`  ⓘ ${p.id} r${round}: quality review found only ${quality.issue_count} nit(s) → acceptance runs this round and grades them (see ${reviewFile})`);
        } else if (late) {
          logLine(`  ⚠ ${p.id} r${round}: quality review found ${found} → acceptance runs this round and judges them (see ${reviewFile})`);
        } else if (round >= MAX_ROUNDS) {
          logLine(`  ⚠ ${p.id} r${round}: quality review left ${found} open at round budget (see ${reviewFile})`);
          closingDue = true;
          continue;
        } else {
          logLine(`  ↻ ${p.id} r${round}: quality review found ${found} → develop addresses ${reviewFile}`);
          continue;
        }
      } else {
        if (!isAttested(quality, 'wrote_file')) logLine(`  ⚠ ${p.id} r${round}: quality reviewer did not confirm writing ${qualityFile(p.id, round)}`);
        logLine(`  ✓ ${p.id} r${round}: quality review clean`);
      }
    } else if (closing) {
      logLine(`  ${p.id}: the closing pass owes no blind review → the closing acceptance audits its risk judgment`);
    } else {
      logLine(`  ${p.id} r${round}: the developer judged every change since the block's last blind review or last clean risk audit low risk → no blind review; acceptance audits the judgment`);
    }

    // ---- ACCEPTANCE REVIEW (plan-aware; stages on pass; baseline advances) ---
    phase('Acceptance');
    const acc = await callAgent(acceptancePrompt(p, round, {
      claimedFixed: fix?.claimed(), claimedStale: fix?.stale(), reportedSkipped: fix?.skipped(), reportedFailed: fix?.failed(), unreportedIssues: fix?.unreportedIssues(), earlierReviews: [...earlierReviews], gradedReviews: [...gradedReviews], reviewListed: roundReviewPath !== '', pulledReported: pulled.reported(),
      riskRounds: [...unreviewedRounds], riskSnapshots, closingRecorded, indexTree, absent: absentFiles(),
    }), roleOpts('acceptance', {
      schema: acceptanceSchema(p.mode, sortsGaps(round), closing), phase: 'Acceptance', label: `acceptance ${p.id} r${round}`,
    }));
    // A dead verifier is not a gap verdict, and the next round would read a review file nobody wrote.
    if (!acc) {
      halted = true;
      escalated = true;
      haltKind = 'agent-dead';
      haltReason = `Acceptance verifier for block ${p.id} returned nothing in ${roundName(round)} (agent skipped or died) — that is NOT a gap verdict. ${deadAcceptanceCheck(p)}`;
      deadRecovery = ` ${deadAgentRecovery(p)}`;
      rec.status = 'BLOCKED (agent died)';
      // A fix verifier or an acceptance that sorts its gaps may have appended a backlog entry before it died.
      if (fix || sortsGaps(round)) backlogUnknown = true;
      logLine(`  ✋ ${p.id} r${round}: acceptance verifier returned nothing (agent skipped or died) → halting`);
      break;
    }
    const landing = COMMIT ? landingOf(acc) : null;
    const landedSha = landing?.sha ?? '';
    // Without the block, the verifier's pass:false would park the block as a routine gap.
    if (acc?.plan_obtained === false) {
      // It judged nothing, so work it still landed is unjudged, and the park, which saves only unstaged work, finds an empty tree.
      const unjudgedNote = reportedLandingNote(acc, landing, "this block's unjudged work",
        `so this block's unjudged work may sit in the index: inspect \`${stagedSinceView()}\` and unstage what no acceptance judged.`);
      halted = true;
      escalated = true;
      haltKind = 'plan-unreadable';
      haltReason = `Acceptance verifier for block ${p.id} could not obtain its plan (${roundName(round)}), so it had no criteria to judge. ${planCommandsLine(p)}. A non-zero exit names the cause.${unjudgedNote ? ` ${unjudgedNote}` : ''}`;
      rec.status = 'BLOCKED (plan unreadable)';
      logLine(`  ✋ ${p.id} r${round}: acceptance never got its plan → halting`);
      break;
    }
    // Set before every halt below, so a park copies this verdict's gaps and not those of a review the developer
    // already answered. An unconfirmed file keeps the earlier path.
    if (isAttested(acc, 'wrote_file')) {
      reviewPath = acceptanceFile(p.id, round);
      if (sortsGaps(round)) sortedReviews.add(reviewPath);
    }
    // Only a fix verifier and an acceptance that sorts its gaps append to the backlog. Counted before the index halt below.
    if (fix || sortsGaps(round)) recordBacklog(p, round, 'acceptance', acc.backlog_entries, acc.backlog_blocks);
    // ---- PRECONDITION: the index holds only what earlier acceptances staged ------------------------------
    // Self-staged work skips both reviewers, so a changed index halts before any pass handling can land it.
    const reportedTree = trimmedText(acc.index_tree);
    // A failing verdict that landed nothing returns the id its index check printed, so another id says the index changed.
    const landedNothing = acc.pass !== true && acc.staged !== true && landing?.claimed !== true;
    const indexDiffers = landedNothing && indexTree !== null && SHA_PATTERN.test(reportedTree) && reportedTree !== indexTree;
    if (acc.index_matched === false || indexDiffers) {
      const changed = indexTree
        ? `no longer holds tree ${indexTree}, the tree id this run last recorded for the index`
        : 'changed, although this run recorded no tree id for the index, so that check had nothing to compare';
      const found = acc.index_matched === false
        ? `found in ${roundName(round)}`
        : `returned index_matched=${JSON.stringify(acc.index_matched)} beside index_tree=${reportedTree} in ${roundName(round)}, which shows`;
      const landedNote = reportedLandingNote(acc, landing, 'that work', 'so its own staging may sit there too.')
        || `It staged nothing${COMMIT ? ' and committed nothing' : ''}.`;
      halted = true;
      escalated = true;   // park saves the unstaged work and leaves the index alone
      haltKind = 'staging-unconfirmed';
      haltReason = `Acceptance for block ${p.id} ${found} that the staged index ${changed}, so work that no reviewer read may sit in the accepted baseline (${acceptanceCite(acc, p.id, round)}). ${landedNote} Inspect \`${stagedSinceView()}\` and unstage what no acceptance staged before resuming.${unlandedCommitsNote()}`;
      rec.status = 'BLOCKED (the index changed outside acceptance)';
      logLine(`  ✋ ${p.id} r${round}: acceptance ${found} that the staged index changed outside acceptance → halting (inspect ${stagedSinceView()})`);
      break;
    }
    if (acc.index_matched !== true) {
      logLine(`  ⚠ ${p.id} r${round}: acceptance did not report its index check (index_matched=${JSON.stringify(acc.index_matched)}) — the index was NOT confirmed before staging`);
    }
    const acceptedTree = indexTree;
    indexTree = SHA_PATTERN.test(reportedTree) ? reportedTree : null;
    if (indexTree === null) {
      logLine(`  ⚠ ${p.id} r${round}: acceptance returned no tree id as index_tree (${String(JSON.stringify(acc.index_tree)).slice(0, 100)}) → the next acceptance has no index to confirm unless a round-1 developer reports one first, and the tree id that acceptance returns restores the check`);
    }
    // Flagged for audit, never halted, like a thin pass. A missing count flags too, or it would read as
    // a full read.
    if (earlierReviews.size > 0 && !(Number(acc.earlier_reviews_read) >= earlierReviews.size)) {
      logLine(`  ⚠ ${p.id} r${round}: acceptance read ${acc.earlier_reviews_read} of ${earlierReviews.size} earlier review file(s) — audit ${acceptanceFile(p.id, round)}`);
    }
    // The last verdict stands, since a later round may fix an earlier regression. Only a pass certifies
    // none when the field is omitted.
    if (typeof acc.regression === 'boolean') rec.regression = acc.regression;
    else if (acc.pass === true) rec.regression = false;
    const refutedClaims = pulled.judge(acc);
    // The closing acceptance reverts each pulled change it refutes, so only an earlier pass contradicts itself on one.
    const refutedPulled = closing ? [] : refutedClaims;
    // Per mode: a fix schema has no evidence_recorded or reachable, which would flag every fix pass as thin.
    const verdict = fix ? fix.judge(acc) : judgePlanAcceptance(acc);
    if (acc?.pass === true) {
      // Only the landing round's blind review had no develop round after it, so its nits stay open. Acceptance's own
      // file says which findings it graded nit.
      const landingReviews = roundReviewPath ? [roundReviewPath, ...(isAttested(acc, 'wrote_file') ? [acceptanceFile(p.id, round)] : [])] : [];
      rec.reachable = verdict.reachable;
      // A thin pass is flagged for audit, not failed: acceptance already staged.
      rec.thinEvidence = verdict.thin;
      // Flag every contradiction. Halt only on the regression: staged work becomes every later baseline.
      // A reported commit holds the block's work whatever staged reports, so it lands below as a staged pass.
      const committedUnstaged = landing?.claimed === true && acc.staged !== true;
      const indexMoved = acceptedTree !== null && indexTree !== null && indexTree !== acceptedTree;
      const reportsLanding = acc.staged === true || committedUnstaged;
      const signs = landing && acc.tree_clean !== true ? [...workSigns, `acceptance reported tree_clean=${JSON.stringify(acc.tree_clean)}`] : workSigns;
      // With an index id missing on either side, a staged=true beside a sign of work is the only word on the index.
      const stagedUnread = acc.staged === true && (acceptedTree === null || indexTree === null) && signs.length > 0;
      // The acceptance prompt has a commit-mode no-op return staged=true, so that value proves no landing there.
      const landsWork = reportsLanding && landing?.state !== 'no-op';
      const unclaimedWork = closedNothing && landsWork && (indexMoved || stagedUnread || landing?.claimed === true);
      // Acceptance fails any change that no claim accounts for, so its pass of a block that closed nothing stands for an
      // empty diff only while no value the engine holds says otherwise.
      const treeHoldsNothing = !unclaimedWork && !indexMoved && signs.length === 0;
      const unlandedWork = closedNothing && !unclaimedWork && !treeHoldsNothing;
      rec.contradicted = acc?.regression === true || verdict.open || Number(acc?.gap_count) > 0 || acc?.risk_misclassified === true || committedUnstaged || unclaimedWork || unlandedWork || refutedPulled.length > 0;
      const scoreNote = verdict.score ? ` — ${verdict.score}` : '';
      const thinNote = rec.thinEvidence ? ` ⚠ THIN EVIDENCE (${verdict.evidence}) — audit ${acceptanceFile(p.id, round)}` : '';
      const contraNote = rec.contradicted ? ` ⚠ CONTRADICTS ITS OWN PASS (regression=${acc?.regression}, ${verdict.contraDetail}, risk_misclassified=${acc?.risk_misclassified}, gap_count=${acc?.gap_count}${committedUnstaged ? `, staged=${acc.staged} beside commit ${landedSha || JSON.stringify(acc.commit_sha)}` : ''}${unclaimedWork ? ', landed work that no entry claims' : ''}${unlandedWork ? ', left work that no entry may claim' : ''}${refutedPulled.length ? `, refuted pulled claims=${refutedPulled.join(',')}` : ''}) — audit ${acceptanceFile(p.id, round)}` : '';
      if (!isAttested(acc, 'wrote_file')) logLine(`  ⚠ ${p.id} r${round}: acceptance verifier did not confirm writing ${acceptanceFile(p.id, round)}`);
      if (closedNothing && treeHoldsNothing && acc.regression !== true) {
        logLine(`  ⚠ ${p.id} r${round}: acceptance passed a block that closed no issue → the block is NOT done and its issues stay open${contraNote}`);
        endNoChanges(round, `Acceptance passed the block, which it does only on an empty diff (${acceptanceCite(acc, p.id, round)}).`);
        break;
      }
      // The passed-unstaged halt below would sync the block done and have the operator stage work no entry claims.
      if (unlandedWork && acc.regression !== true) {
        halted = true;
        escalated = true;   // park saves the unstaged work and clears the tree
        const passed = `Acceptance PASSED block ${p.id} in ${roundName(round)}, which closed no issue`;
        if (indexMoved) {
          haltKind = 'staging-unconfirmed';
          haltReason = `${passed}, and reported staged=${JSON.stringify(acc.staged)} beside an index that holds tree ${indexTree} and no longer tree ${acceptedTree}, the tree id this run last recorded for it (${acceptanceCite(acc, p.id, round)}). So work that no entry claims may sit in the accepted baseline. Inspect \`${stagedSinceView(acceptedTree)}\` and unstage what no acceptance staged before resuming.${unlandedCommitsNote()}`;
          rec.status = 'BLOCKED (the index changed outside acceptance)';
          // The moved tree is no accepted block's, so the park and its entry diff against the tree from before it.
          indexTree = acceptedTree;
        } else {
          haltKind = 'passed-unclaimed';
          haltReason = `${passed} (${acceptanceCite(acc, p.id, round)}). It passes such a block only on an empty diff, but the working tree may hold work that no entry claims, since ${signs.join(', and ')}. Never stage that work as it is.`;
          rec.status = 'BLOCKED (acceptance passed a block that closed no issue, whose tree may hold work no entry claims)';
        }
        logLine(`  ✋ ${p.id} r${round}: acceptance passed a block that closed no issue and may have left work behind → parking it, halting${contraNote}`);
        break;
      }
      // nextStep has the operator delete each listed branch, so the two exits above list none, and neither does the
      // passed-regression halt below, which parks its work.
      if (fix && (reportsLanding || acc.regression !== true) && Array.isArray(acc.branches_kept)) {
        for (const kept of acc.branches_kept.map(trimmedText).filter(Boolean)) keptBranches.push({ id: p.id, branch: kept });
      }
      if (reportsLanding) {
        accepted = true;
        rec.staged = true;
        rec.landingReviews = landingReviews;
        // One function names every failed check, so the regression and commit-unverified reasons cannot drift.
        const failedChecks = landing ? landingChecks(p, round, acc, landing, { GIT, acceptanceFile, commitFile }) : [];
        rec.commit = landedSha || null;
        if (landing) landingStates.set(p.id, landing.state);
        const landedStatus = landing ? LANDED_STATUS[landing.state] : 'done (staged)';
        rec.status = sortsGaps(round)
          ? landedStatus.replace(/\)$/, `, and ${entriesLeftNote(closing ? 'the closing acceptance' : `the round ${round} acceptance`, acc.backlog_entries)})`)
          : landedStatus;
        logLine(`  ✓ ${p.id}: acceptance PASSED${scoreNote} — ${landedNote(landing)} (${verdict.reachNote}gate=${acc?.suite_result || 'n/a'})${thinNote}${contraNote}`);
        // Halt, not re-round (the next blind diff cannot see accepted work) and not park (park never
        // touches the baseline). The block stays "done".
        if (acc?.regression === true) {
          const { landed, view, reject } = landedRecovery(landing, GIT, stagedSinceView(acceptedTree));
          halted = true;
          haltKind = 'acceptance-regression';
          haltReason = `Block ${p.id} was ${landed} by acceptance while the SAME verdict reported regression=true — a self-contradictory return (${acceptanceCite(acc, p.id, round)}). Its work is now the baseline every later block would be judged against, so the run stops here. Inspect \`${view}\`, then keep or reject the work as workflows/develop/CLAUDE.md §6 describes for acceptance-regression. Edit the block's plan-file status only after ${RUN_FOLDED} (keep → done, reject → ${reject}, then todo), and relaunch with ${FRESH_ARGS}: the plan file selects the todo blocks.${landingText(failedChecks)}`;
          logLine(`  ✋ ${p.id}: ${landing?.claimed ? 'committed' : 'staged'} while self-reporting a REGRESSION → halting the run (inspect ${view})`);
        } else if (failedChecks.length) {
          halted = true;
          haltKind = 'commit-unverified';
          haltReason = `Block ${p.id} passed acceptance in ${roundName(round)}.${landingText(failedChecks)}${landedSha ? ` Inspect the commit with \`${GIT} show --stat ${landedSha}\`.` : ''} ${inspectStatus(p, round, landing)}`;
          logLine(`  ✋ ${p.id}: its commit failed ${failedChecks.map((c) => c.name).join(', ')} → halting the run`);
        }
        break;
      }
      // Both halts below stop a pass that landed nothing, so an index that moved beside it holds work no acceptance judged.
      const movedNote = indexMoved
        ? ` It also returned index tree ${indexTree}, while this run last recorded tree ${acceptedTree} for the index, so work that no reviewer read may sit there: inspect \`${stagedSinceView(acceptedTree)}\` and unstage what no acceptance judged before you stage or resume anything.${unlandedCommitsNote()}`
        : '';
      // The passed-unstaged remedy below stages the work, which would put a flagged regression into the baseline.
      if (acc?.regression === true) {
        halted = true;
        escalated = true;   // park saves the unstaged work and clears the tree
        haltKind = 'passed-regression';
        rec.status = 'BLOCKED (acceptance passed a flagged regression and staged nothing)';
        haltReason = `Acceptance PASSED block ${p.id} in ${roundName(round)} but flagged a regression and staged nothing (${acceptanceCite(acc, p.id, round)}). Its work was left UNSTAGED and is flagged as a regression, so never stage it as it is.${movedNote}`;
        if (indexMoved) {
          // The branch's diff omits what the index holds, so this halt holds the park, which diffs against the tree from before the move.
          haltKind = 'staging-unconfirmed';
          rec.status = 'BLOCKED (the index changed outside acceptance)';
          indexTree = acceptedTree;
        }
        logLine(`  ✋ ${p.id} r${round}: acceptance passed but flagged a REGRESSION and staged nothing${indexMoved ? `, beside a changed index (inspect ${stagedSinceView(acceptedTree)})` : ''} → parking its work, halting${contraNote}`);
        break;
      }
      // Passed but NOT staged: the staging boundary is broken — the next block's blind diff would include
      // this block's unstaged work. Do NOT advance; halt for manual staging, then relaunch.
      halted = true;
      rec.status = 'done-unstaged (verifier passed but did NOT stage)';
      // The operator stages this pass by hand, so its blind review's nits stay as open as a staged pass's.
      rec.landingReviews = landingReviews;
      haltKind = 'passed-unstaged';
      haltReason = `Block ${p.id} passed acceptance but its work was left UNSTAGED.${movedNote} Stage its files (${GIT} add <files>)${COMMIT ? ` and commit them with the block's title as the entire message (${GIT} commit -F <a file holding that title>)` : ''} so the baseline advances, then relaunch with ${FRESH_ARGS}, which marks the block done.`;
      logLine(`  ✋ ${p.id}: acceptance passed but NOT staged → halting (staging boundary)`);
      break;
    }
    // Rejected work in the index or in a commit skips every later review and becomes the baseline they judge against.
    const committedRejected = landing?.claimed === true;
    if (acc.staged === true || committedRejected) {
      const accCite = acceptanceCite(acc, p.id, round);
      const { view: commitView, reject: commitRevert } = landedRecovery(landing, GIT, stagedSinceView(null));
      halted = true;
      escalated = true;   // park saves any unstaged remainder and leaves the index alone
      haltKind = 'rejected-staged';
      // The rejected work is no accepted block's, so the recovery diffs against the tree from before it.
      indexTree = acceptedTree;
      haltReason = committedRejected
        ? `Acceptance REJECTED block ${p.id} in ${roundName(round)} but reported commit ${landedSha || JSON.stringify(acc.commit_sha)} (${accCite}), so work it failed may now sit in the accepted baseline. Inspect \`${commitView}\` and ${commitRevert} before resuming.`
        : `Acceptance REJECTED block ${p.id} in ${roundName(round)} but reported staged=true (${accCite}), so work it failed may now sit in the accepted baseline. Inspect \`${stagedSinceView()}\` and unstage this block's files before resuming.`;
      rec.status = committedRejected ? 'BLOCKED (acceptance committed a rejected block)' : 'BLOCKED (acceptance staged a rejected block)';
      if (!isAttested(acc, 'wrote_file')) logLine(`  ⚠ ${p.id} r${round}: acceptance verifier did not confirm writing ${acceptanceFile(p.id, round)}`);
      logLine(`  ✋ ${p.id} r${round}: acceptance failed the block but ${committedRejected ? `committed it → halting (inspect ${commitView})` : `staged it → halting (inspect ${stagedSinceView()})`}`);
      break;
    }
    if (!isAttested(acc, 'wrote_file')) {
      halted = true;
      escalated = true;
      haltKind = 'review-unwritten';
      haltReason = `Acceptance verifier for block ${p.id} failed the block in ${roundName(round)} but did not confirm writing ${acceptanceFile(p.id, round)}, so there is no review file for the next stage to read. Check whether that file exists before resuming.`;
      rec.status = 'BLOCKED (review file not written)';
      logLine(`  ✋ ${p.id} r${round}: acceptance verifier did not confirm writing ${acceptanceFile(p.id, round)} → halting`);
      break;
    }
    // A true verdict is cleared only by the next blind review, which it forces. A false one means the audit
    // found every listed round clean, so the next acceptance audits only the rounds after it.
    if (acc.risk_misclassified === true) misclassified = true;
    else if (acc.risk_misclassified === false) unreviewedRounds.length = 0;
    // A late acceptance writes every finding that blocks in its own review, so the next developer reads that file alone.
    reviewNitPath = late ? '' : roundReviewPath;
    earlierReviews.add(reviewPath);
    const gaps = `${acc?.gap_count ?? '?'} gap(s)${acc?.regression ? ' [REGRESSION]' : ''}${acc.risk_misclassified === true ? ' [RISK MISCLASSIFIED]' : ''}`;
    if (closing) {
      logLine(`  ⚠ ${p.id}: the closing acceptance found ${gaps} that block its landing (see ${reviewPath})`);
      break;
    }
    if (round >= MAX_ROUNDS) {
      logLine(`  ⚠ ${p.id} r${round}: acceptance found ${gaps} at round budget (see ${reviewPath})`);
      closingDue = true;
      continue;
    }
    logLine(`  ↻ ${p.id} r${round}: acceptance found ${gaps} → develop addresses ${reviewPath}`);
  }

  if (accepted) {
    // Only the staged branch above sets accepted, and it set rec.status. A pass left unstaged halts instead.
    doneIds.push(p.id);
    // Accepted while self-reporting a regression, or with a commit that did not land as asked: the work IS in
    // the baseline or the index, but the operator must inspect it before anything builds on it, so the plan
    // file says blocked, never done.
    finishBlock(p, rec, INSPECT_LANDING.has(haltKind) ? 'blocked' : 'done', fix, pulled);
    continue;
  }

  // Neither fix-mode terminal (no-changes, restore-failed) parks: the tree holds no work of the block, so
  // there is nothing to save or clear. It never counts done, and in an ORDERED run it has already halted.
  if (fixTerminal) {
    finishBlock(p, rec, 'blocked', fix, pulled);
    if (halted) break;
    continue;
  }

  // ---- PARK: save this block's work, then clear the tree ------------------------------------------
  // Clearing gives the next block's blind reviewer a diff of its own. Skipped on a halt that sets no
  // `escalated`, such as a round-1 baseline halt (dirty-baseline, staged-baseline), whose tree is the operator's.
  let superseded = new Set();
  let branchMayHoldWork = false;
  if (!(halted && !escalated)) {
    // Ordered blocks depend on their predecessors landing.
    if (ORDERED && !halted) {
      halted = true;
      haltKind = 'parked';
      haltReason = `Block ${p.id} did not land within ${MAX_ROUNDS} rounds and its closing pass, since its closing acceptance found a blocking gap (see ${reviewPath}).`;
      logLine(`  ✋ ${p.id}: not accepted within ${MAX_ROUNDS} rounds and its closing pass → parking its work, then halting (ordered run)`);
    }
    phase('Park');
    // A needs-user parkKind can hide the halt kind that holds the park, so the held test reads haltKind.
    const heldHalt = HELD_PARK_HALTS.has(haltKind);
    // reviewPath may be empty on an escalated park: see its declaration.
    const pk = await callAgent(parkPrompt(p, {
      lastReviewPath: reviewPath, escalated, haltKind: parkKind || haltKind, haltText: `${haltReason}${deadRecovery}`, stopsRun: halted,
      needsUser: rec.needsUser === true, closingRecorded, heldHalt, fixedIds: fix ? fix.lastFixed() : [], pulledIds: pulled.onBranch(), pulledKnown: pulled.ids(), pulledNone: pulled.none(), absent: files.absent(),
    }), roleOpts('develop', {
      // park reads agentTypes.develop: the engine looks up no agentTypes.park key.
      model: M.park ?? devModel, effort: EF.park ?? devEffort, schema: parkSchema(p.mode), phase: 'Park', label: `park:${p.id}`,
    }));
    const branch = unfinishedBranch(p.id);
    const parkFile = backlogFile(p.id);
    const reportedSha = trimmedText(pk?.commit_sha);
    const commitReported = SHA_PATTERN.test(reportedSha);
    const reportedSuperseded = fix ? supersededIds(pk?.superseded_entries) : [];
    // The tree may already be cleared, so each contradiction halts below.
    const parkContradiction = pk ? contradictionIn(pk, parkContradictions(p.mode)) : '';
    if (parkContradiction) logLine(`  ⚠ ${p.id}: park returned ${parkContradiction}, which contradicts itself (saved=${pk.saved}, commit_sha=${JSON.stringify(pk.commit_sha)}${reportedSuperseded.length ? `, superseded_entries=${reportedSuperseded.join(', ')}` : ''}) → the tree is unsafe for whatever runs next`);
    // A dead park, or one whose report contradicts itself, leaves it open whether its branch holds the work.
    rec.saveUnclear = !pk || parkContradiction !== '';
    // Null when park reported no full commit id. No text calls the work on it saved while saveUnclear is true.
    rec.branch = commitReported ? branch : null;
    // A pulled entry whose fix may sit on the branch keeps its mark, or a later run could build it a second time.
    branchMayHoldWork = commitReported || rec.saveUnclear;
    // A value, so parked[] never parses status prose.
    rec.parked = true;
    // Only a park agent that returned ran its RELEASE step, so a dead park leaves its pulled marks for nextStep.
    rec.parkReturned = pk != null;
    // Only a confirmed clear proves a commitless park had nothing to save, and a report that contradicts itself confirms none.
    rec.parkCleared = pk?.cleared === true && !rec.saveUnclear;
    rec.entryWritten = isAttested(pk, 'entry_written');
    // Only a saved commit holds the restored work, so a park with no commit supersedes no entry.
    if (pk?.saved === true && !parkContradiction && !heldHalt && ownContinues(p)) superseded = new Set(reportedSuperseded);
    // The report may be the only record that those branches are gone, so nextStep names them.
    rec.unappliedSuperseded = superseded.size ? [] : [...new Set(reportedSuperseded)];
    if (rec.unappliedSuperseded.length) logLine(`  ⚠ ${p.id}: park reported that it deleted the branch of ${rec.unappliedSuperseded.join(', ')}, but this park supersedes no entry → none of them syncs stale`);
    rec.superseded = [...superseded];
    if (superseded.size) logLine(`  ${p.id}: park superseded ${[...superseded].join(', ')}, whose branches ${branch} now holds`);
    // An id the developer never reported may not be in the block, and plan-edit rejects an unknown id, so nextStep names it.
    rec.unreportedSuperseded = fix ? fix.unreported(superseded) : [];
    if (rec.unreportedSuperseded.length) logLine(`  ⚠ ${p.id}: park superseded ${rec.unreportedSuperseded.join(', ')}, which the developer never reported — no status edit, so nextStep says to set each stale`);
    if (rec.entryWritten) {
      backlogEntries += 1;
      backlogFiles.add(parkFile);
    } else if (!pk) {
      // A dead park may have appended its entry before it died.
      backlogUnknown = true;
      startedBacklogFiles.add(parkFile);
    }
    let parkSavedTo = 'nowhere: park confirmed no save or clear';
    if (!pk) parkSavedTo = 'unknown: the park agent returned nothing';
    else if (parkContradiction) parkSavedTo = 'unknown: park\'s report of its save contradicts itself';
    else if (rec.branch) parkSavedTo = `${rec.branch} at ${reportedSha}`;
    else if (rec.parkCleared) parkSavedTo = 'nothing to save';
    // Park's notes are the only place an empty park explains itself. Logged, not returned.
    logLine(`  ⚠ ${p.id}: ${escalated ? 'escalated to the user' : `not accepted within ${MAX_ROUNDS} rounds and its closing pass`} — PARKED (work saved to ${parkSavedTo}, tree ${pk?.cleared === true ? 'cleared' : 'NOT CLEARED'}, build ${pk?.gates_green ? 'green' : 'RED'}, backlog entry ${rec.entryWritten ? 'written' : 'NOT CONFIRMED'}) — see ${parkFile}${pk?.notes ? ` — park note: ${String(pk.notes).slice(0, 300)}` : ''}`);
    const inspectBranch = `\`${GIT} log -1 --stat ${branch}\``;
    // A tree we could not clear (or a broken build) is unsafe for whatever comes next, so those DO halt
    // even in an unordered run, where a plain park does not.
    const treeState = `the tree was ${pk?.cleared === true ? 'already cleared' : 'left as-is'}`;
    let parkFailure = '';
    if (parkContradiction && commitReported) {
      parkFailure = `Park reported saved=false for block ${p.id} but reported commit ${reportedSha} on the branch ${branch} — the report contradicts itself. The commit may be real; inspect ${inspectBranch} before continuing (${treeState}).`;
    } else if (parkContradiction && pk.saved === true) {
      parkFailure = `Park reported saved=true for block ${p.id} beside commit_sha=${JSON.stringify(pk.commit_sha)}, which is not the full commit id a save returns, so nothing confirms that the branch ${branch} holds the work. Inspect ${inspectBranch} before continuing (${treeState}).`;
    } else if (parkContradiction) {
      parkFailure = `Park reported for block ${p.id} that it deleted the branch of ${reportedSuperseded.join(', ')}, beside saved=${pk.saved} and commit_sha=${JSON.stringify(pk.commit_sha)}. It deletes such a branch only once its own commit holds that work, so nothing confirms where the work is. Inspect ${inspectBranch} before continuing (${treeState}).`;
    } else if (!pk) {
      parkFailure = `The park agent for block ${p.id} returned nothing (skipped or died), so whether its work is on the branch ${branch} or still in the working tree is unknown: inspect both with ${inspectBranch} and \`${GIT} status --porcelain\`. The tree is unsafe for whatever runs next until you do.`;
    } else if (pk.cleared !== true) {
      parkFailure = `Block ${p.id} could not be cleared from the working tree${pk.saved === true ? ` (its work IS saved on the branch ${branch})` : ' and its work was NOT saved — the tree still holds it'}; the tree is unsafe for whatever runs next. Inspect the tree before resuming.`;
    } else if (pk?.gates_green === false) {
      // A cleared tree with a red build is not safe to resume into.
      parkFailure = `The build gate is not green after parking block ${p.id}; the tree is unsafe for whatever runs next. Inspect the tree before resuming.`;
    } else if (halted) {
      // The run is stopping, so say where the work went (see rec.branch). An escalated block's nextStep line
      // carries its own research-first instruction, so the suffix stops at the tree state.
      const savedTo = rec.branch ? ` Its work is SAVED on the branch ${rec.branch}` : ' It had NOTHING to save (its working tree held no work)';
      const entryNote = rec.entryWritten
        ? `. The park appended one entry to ${parkFile} that says why the block parked${rec.branch ? ' and links that branch' : ''}`
        : `. The park did not confirm writing its entry in ${parkFile}`;
      // The held and buildable tests that set blockStatus below pick the route, so this text and nextStep agree.
      let resumeHint = '; work that entry with the user as the develop guide\'s "Working the backlog" says.';
      if (!rec.entryWritten) resumeHint = '; nextStep says how to add that entry first.';
      else if (!parkBuildable(p)) resumeHint = `; fix mode cannot build that entry, since ${unbuildableWhy(p)}, so nextStep says how to rebuild the block from todo${heldHalt ? ' once its halt is resolved' : ''}.`;
      else if (heldHalt) resumeHint = '; its halt holds the park, so nextStep\'s rule for a held park picks whether that entry or the block continues its work.';
      else if (rec.needsUser) resumeHint = '.';
      haltReason += `${deadRecovery}${savedTo}${entryNote}, and the tree is CLEAN${resumeHint}`;
    }
    if (parkFailure) {
      // The earlier reason may be the only text that says where unreviewed work sits, such as a commit of a dead acceptance.
      const priorReason = halted ? ` Before the park, the run had already halted. That reason follows, and what it says of a branch holds only once you confirm that branch: ${haltReason}` : '';
      halted = true;
      haltKind = 'park-unsafe';
      haltReason = `${parkFailure}${priorReason}`;
    }
  }
  // A safe park whose entry is confirmed and buildable is `backlogged`, since that entry is where its work
  // continues. A held park, a park with no confirmed entry, a park no fix block can build and every halt that
  // never parked need the operator before the block may run again. A passed-but-unstaged block is `done`:
  // acceptance passed, and if the operator never stages it the next launch's clean-tree check halts on it. An
  // escalated block keeps its halt's status text, but a backlogged one swaps BLOCKED for backlogged so the ledger
  // row agrees with the plan status.
  rec.heldPark = rec.parked && HELD_PARK_HALTS.has(haltKind);
  const backlogged = rec.parked && rec.entryWritten && !rec.heldPark && parkBuildable(p);
  rec.backlogged = backlogged;
  if (rec.parked && !escalated) {
    rec.status = backlogged ? 'backlogged (not accepted within round budget)' : 'blocked (not accepted within round budget, and its park needs the operator)';
  } else if (backlogged) {
    rec.status = rec.status.replace(/^BLOCKED/, 'backlogged');
  }
  // Guards a future exit that sets no status: a leaked 'pending' reads as "still working".
  if (rec.status === 'pending') rec.status = 'BLOCKED (engine bug: block finished with no status set)';
  let blockStatus = backlogged ? 'backlogged' : 'blocked';
  if (haltKind === 'passed-unstaged') blockStatus = 'done';
  finishBlock(p, rec, blockStatus, fix, pulled, superseded, branchMayHoldWork);
  if (halted) break;      // escalation / ordered park / unsafe tree stops the run; an unordered park carries on
}

// =============================================================================
// Final completeness sweep. Gated on every non-skip block being done, not on a full run: a relaunch
// derives pending from the todo blocks, so a full-run test would read false on every relaunch.
// =============================================================================
let sweep = null;
let sweepDied = false;     // the sweep RAN and DIED, which the return's `failed` entry reports
let sweepFileNote = '';
let sweepGapCount = null;  // null when the sweep returned no valid count: unknown, never zero
let sweepComplete = false; // true only for a complete=true that no gap count contradicts
// Commit mode: each commit this launch made, in block order, for the sweep's spot check and nextStep.
const launchCommits = ledger.filter((r) => r.commit).map((r) => ({ id: r.id, sha: r.commit }));
const goalCovered = !halted && ALL_PLANS
  .filter((p) => p.status !== 'skip')
  .every((p) => p.status === 'done' || doneIds.includes(p.id));
// A status line past LOG_CAP survives only in result.statusSync, so the run returns before awaiting the
// sweep: a stop during the sweep would lose that line.
if (SWEEP_MODE === 'goal-coverage' && goalCovered && statusPastCap) {
  halted = true;
  haltKind = 'log-cap';
  haltReason = `Stopped before the goal-coverage sweep: Claude Code keeps only a run's first ${LOG_CAP} log lines, and the last block's status lines fell past them. Every block is done, but the sweep did not run: verify coverage against the goal yourself.`;
} else if (SWEEP_MODE === 'goal-coverage' && goalCovered && underBudgetFloor()) {
  halted = true;
  haltKind = 'budget';
  haltReason = `Stopped before the goal-coverage sweep: ~${Math.round(budget.remaining() / 1000)}k tokens remain (< minPlanBudget). Every block is done, but the sweep did not run: verify coverage against the goal yourself.`;
  logLine(`⏸ ${haltReason}`);
} else if (SWEEP_MODE === 'goal-coverage' && goalCovered) {
  phase('Sweep');
  sweep = await callAgent(sweepPrompt(doneIds, launchCommits), roleOpts('sweep', {
    schema: SWEEP_SCHEMA, phase: 'Sweep', label: 'final-sweep',
  }));
  // A dead sweep is not a clean sweep. It does not halt: every block is accepted, and the sweep is advisory.
  sweepDied = !sweep;
  // The sweep file is cited only when the sweep attested writing it.
  sweepFileNote = isAttested(sweep, 'wrote_file')
    ? `read ${SWEEP_FILE}`
    : `${SWEEP_FILE} was not written, so the gap count comes from the sweep's return alone`;
  sweepGapCount = Number.isInteger(sweep?.gap_count) && sweep.gap_count >= 0 ? sweep.gap_count : null;
  const sweepContradiction = sweep ? contradictionIn(sweep, SWEEP_CONTRADICTIONS) : '';
  sweepComplete = sweep?.complete === true && !sweepContradiction;
  if (sweepContradiction) logLine(`  ⚠ sweep: returned ${sweepContradiction}, which contradicts itself (complete=${sweep.complete}, gap_count=${sweep.gap_count}) → treated as NOT complete`);
  logLine(sweepDied
    ? `  ⚠ sweep: the final completeness check DIED — it did not run, and ${SWEEP_FILE} was not written. Every block is ${COMMIT ? 'committed' : 'staged'}, but NOTHING verified the goal was fully covered: check coverage against the goal yourself.`
    : sweepComplete
      ? `sweep: no goal-coverage gaps found (suite: ${sweep.suite_result || 'n/a'})`
      : sweepGapCount === null
        ? `  ⚠ sweep: returned no gap count, so the number of gaps is unknown — ${sweepFileNote}`
        : `sweep: ${sweepGapCount} potential gap(s) — ${sweepFileNote}`);
}

// =============================================================================
// Result (control plane → the orchestrating agent; durable progress lives in git + the review-file trail)
// =============================================================================
// Every block this run SELECTED is accepted (staged, or committed in commit mode). Scoped to `pending` (the todo slice), not to the whole array:
// entries already `done` in the plan file are the accepted baseline, not work this run owed.
const allDone = isFullRun && !halted && pending.length > 0 && doneIds.length === pending.length;
const contestedTotal = ledger.reduce((s, r) => s + (r.contested || 0), 0);
// Blocks whose developer overrode a plan clause under MATRIX 6a. Named here because AMENDED-<id>.md is
// reachable by acceptance and the sweep alone — without this the user would have to already know the file exists.
const amendedIds = ledger.filter((r) => r.planAmendments > 0).map((r) => r.id);
// The reviews of a passed block's last round are the one record of the nits it leaves open, since no backlog entry holds them.
const landingReviewPlans = ledger.filter((r) => r.landingReviews.length > 0);
const landingReviewNote = ({ id, landingReviews: [blindReview, acceptanceReview] }) =>
  `${id} (${blindReview}, ${acceptanceReview ? `graded in ${acceptanceReview}` : 'and acceptance did not confirm writing its grades'})`;
// Each block's declined findings, the user's audit of every judgment call. The engine cannot see which files exist.
const dismissedLine = ledger.length
  ? ` Name to the user each of these ledgers that exists, each holding the findings a block's developer declined with a reason, so the user can audit every judgment call: ${ledger.map((r) => dismissedFile(r.id)).join(', ')}.`
  : '';
// Keyed on the branch and rec.parked, never the status string.
const parkedPlans = ledger.filter((r) => r.branch || r.parked === true);
// Split on rec.branch and rec.saveUnclear. An empty park is still a block not done.
const savedPlans = parkedPlans.filter((r) => r.branch && !r.saveUnclear);
const savedClearedPlans = savedPlans.filter((r) => r.parkCleared === true);
const savedUnclearedPlans = savedPlans.filter((r) => r.parkCleared !== true);
const emptyParkPlans = parkedPlans.filter((r) => !r.branch && r.parkCleared === true);
// The work of a commitless park that never confirmed a clear, or of a park whose save is unclear, may be in the tree or on its branch.
const unclearedParkPlans = parkedPlans.filter((r) => r.saveUnclear || (!r.branch && r.parkCleared !== true));
// A park with no confirmed entry leaves its work on a branch that nothing in the backlog links.
const unlinkedParkPlans = parkedPlans.filter((r) => r.entryWritten !== true);
// The branch may hold an earlier park's work, so an entry added by hand links it only for this park's commit.
const handBranchLine = (r) => {
  if (r.branch && !r.saveUnclear) return `"- branch: ${r.branch}"`;
  if (r.parkCleared === true) return 'no "- branch:" line, since this park made no commit';
  return `"- branch: ${unfinishedBranch(r.id)}" only when \`${GIT} log -1 ${unfinishedBranch(r.id)}\` shows a commit this park made`;
};
// A superseded entry the developer never reported got no status edit, while the park deleted its branch.
const unreportedSupersededPlans = parkedPlans.filter((r) => r.unreportedSuperseded?.length);
// An entry this run did not set stale still links a branch that its park says it deleted.
const unappliedSupersededPlans = parkedPlans.filter((r) => r.unappliedSuperseded.length);
// A block may land done with its entry still open when its developer misspelled the entry's id.
const droppedIssuePlans = ledger.filter((r) => r.droppedIssues.length);
// Selected blocks that ended neither done nor parked: a fix block that closed no issue (no-changes) or whose
// unfinished branch did not apply, or a block stopped by a halt that never parks (dirty-baseline,
// staged-baseline, passed-unstaged, relayed-request).
const blockedPlans = ledger.filter((r) => !doneIds.includes(r.id) && !parkedPlans.includes(r));
// Only a park agent that returned releases the pulled line of an entry a PULLED file lists that no report or verdict
// names, so every other finished block, a dead park included, leaves such a line for the operator.
const unparkedPullPlans = PROACTIVE ? ledger.filter((r) => r.parkReturned !== true) : [];
const noChangePlans = blockedPlans.filter((r) => noChangeIds.includes(r.id));
const restoreFailedPlans = blockedPlans.filter((r) => r.restoreError);
const haltedPlans = blockedPlans.filter((r) => !noChangeIds.includes(r.id) && !r.restoreError);
// An ordered needs-user halt already says this in its halt text.
const needsUserParks = haltKind === 'needs-user' ? [] : ledger.filter((r) => r.needsUser);
// A park no fix block can build is rebuilt from todo, so its answers belong in the block, not its staled entry.
const buildableQuestions = needsUserParks.filter((r) => parkBuildable(r));
const unbuildableQuestions = needsUserParks.filter((r) => !parkBuildable(r));
// A park that never confirmed its entry may have written no copy of the question.
const linkedQuestions = needsUserParks.filter((r) => r.entryWritten === true);
const unlinkedQuestions = needsUserParks.filter((r) => r.entryWritten !== true);
// An ordered needs-user halt parks one block, whose question reaches its entry only when the park confirms it.
const haltQuestionLinked = ledger.some((r) => r.needsUser && r.entryWritten === true);
// A needs-user halt is never held, so only the block's gate decides whether a fix block can build its entry.
const haltParkBuildable = ledger.some((r) => r.needsUser && parkBuildable(r));
// A held park synced blocked, so its halt is resolved before HELD_PARK_RULE picks the entry or the block (HELD_PARK_HALTS).
// A park no fix block can build is rebuilt from todo whatever its halt, so the held-park rule skips it.
const heldParkPlans = parkedPlans.filter((r) => r.heldPark === true && parkBuildable(r));
const unbuildableParkPlans = parkedPlans.filter((r) => !parkBuildable(r));
// A park that superseded entries deleted their branches, so an entry written by hand carries their origins.
const unlinkedSupersedingPlans = unlinkedParkPlans.filter((r) => r.superseded?.length);
// A branch that holds or may hold pulled fixes, its own or a superseded entry's, needs an entry naming them, or their pulled lines never close.
const unlinkedPullingPlans = unlinkedParkPlans.filter((r) => r.pulledOnBranch.length || r.superseded.length);
// A park writes the "Pulled:" line only beside a commit, so the entry of a park whose save is unclear may lack it.
const unclearPullingPlans = parkedPlans.filter((r) => r.saveUnclear && r.entryWritten === true && r.pulledOnBranch.length);
const unlinkedBuildablePlans = unlinkedParkPlans.filter((r) => r.heldPark !== true && parkBuildable(r));
const backloggedPlans = parkedPlans.filter((r) => r.backlogged === true);
// One rule for the two routes a held park leaves, so its entry and its block never both continue the same work.
const HELD_PARK_RULE = `Once a block's halt is resolved and ${RUN_FOLDED}, set its status to backlogged when its branch holds all of its work and its backlog file holds an entry that links that branch, so that entry is the one place its work continues from, and never set it back to todo${ORDERED ? '. In this ordered run, work that entry before you relaunch the blocks after it, since they depend on it' : ''}. For a fix block, that route also sets to stale each entry whose branch its round 1 restored and whose work the new branch's tree holds, deletes that branch with \`${GIT} branch -D <branch>\`, and adds that entry's "- origin:" and "- amended:" values to the new entry's line of the same key, writing an "- amended:" line when it has none. Otherwise set that entry's "- status:" to stale, remove the "- pulled:" line of each entry its "Pulled:" line names, delete the branch with \`${GIT} branch -D <branch>\` when it exists, and, once ${RUN_FOLDED}, set the block back to todo.`;
const RESEARCH_FIRST = 'research each question in it first (develop guide §6), then put the rest to the user with a recommendation each';
const HALT_STATUS = {
  'needs-user':      'BLOCKED (needs user input)',
  'dirty-baseline':  'BLOCKED (working tree was not clean — nothing was built)',
  'staged-baseline': 'BLOCKED (the index held staged work - nothing was built)',
  'plan-unreadable': 'BLOCKED (an agent could not obtain its plan — nothing was built from a guess)',
  'relayed-request': 'BLOCKED (a user request was relayed into the developer, so the run was launched inside a user turn — nothing was reviewed)',
  'no-changes':      'halted (a fix block closed no issue - every entry was skipped, and the ordered run stopped there)',
  'restore-failed':  'halted (a fix block could not restore an unfinished branch, and the ordered run stopped there)',
  'agent-dead':      'BLOCKED (an agent returned nothing - it was skipped or died; its work is parked)',
  'staging-unconfirmed': 'BLOCKED (the staged index may hold work no reviewer read: the developer did not confirm its work stayed unstaged, or acceptance found the index changed outside acceptance)',
  'passed-unstaged': 'BLOCKED (a block passed but was not staged)',
  'passed-regression': 'BLOCKED (a block passed but flagged a regression and was not staged - its work is parked)',
  'passed-unclaimed': 'BLOCKED (a block that closed no issue passed while its tree may hold work no entry claims - that work is parked)',
  'acceptance-regression': 'BLOCKED (a block staged while self-reporting a regression)',
  'rejected-staged': 'BLOCKED (acceptance failed a block but staged it)',
  'commit-unverified': 'BLOCKED (a block passed but its commit did not land as asked)',
  'review-unwritten': 'BLOCKED (a reviewer failed a block without confirming its review file)',
  'parked':          'halted (a block was parked — its work is saved on a branch that a backlog entry links; the blocks after it were not attempted)',
  'park-unsafe':     'BLOCKED (a parked block left the tree unsafe)',
  'budget':          'stopped on token budget (fewer tokens remain than minPlanBudget)',
  'log-cap':         'stopped on the runtime log line cap (no room is left for a status line inside the log lines Claude Code keeps)',
};
// Commit mode's wording for the halts whose work may sit in a commit. It stays apart from HALT_STATUS, which
// gen-flows reads as a literal with no engine scope.
const COMMIT_HALT_STATUS = {
  'agent-dead': 'BLOCKED (an agent returned nothing - it was skipped or died; its unstaged work is parked, and a dead acceptance may have staged or committed)',
  'acceptance-regression': 'BLOCKED (a block staged or committed while self-reporting a regression)',
  'rejected-staged': 'BLOCKED (acceptance failed a block but staged or committed it)',
};
const status = halted
  ? ((COMMIT && COMMIT_HALT_STATUS[haltKind]) || HALT_STATUS[haltKind] || 'halted (a block needs attention)')
  : allDone
    ? `done (all blocks ${COMMIT ? 'committed' : 'staged'})`
    : parkedPlans.length || blockedPlans.length
      ? `run complete (${[
        parkedPlans.length ? `${parkedPlans.length} block(s) parked` : '',
        blockedPlans.length ? `${blockedPlans.length} block(s) blocked` : '',
      ].filter(Boolean).join(' and ')})`
      : `partial slice complete (every selected block ${COMMIT ? 'committed' : 'staged'})`;

// Commit mode names each accepted block's commit for the run's report, and stages nothing.
const landedIds = (state) => doneIds.filter((id) => landingStates.get(id) === state);
const noCommitIds = landedIds('no-op');
const refusedIds = landedIds('refused');
const unverifiedIds = landedIds('unverified');
const acceptedLine = COMMIT
  ? `${launchCommits.length ? `Committed: ${launchCommits.map((c) => `${c.id} (${c.sha})`).join(', ')}. ` : ''}${noCommitIds.length ? `Accepted with no commit of their own: ${noCommitIds.join(', ')}. ` : ''}${refusedIds.length ? `Accepted but its commit not made, its work staged: ${refusedIds.join(', ')}. ` : ''}${unverifiedIds.length ? `Accepted with a commit the engine could not verify: ${unverifiedIds.join(', ')}. ` : ''}`
  : `${doneIds.length ? `Staged/accepted: ${doneIds.join(', ')}. ` : ''}`;
let closingLine = 'Nothing is committed — you commit.';
// Several halts leave work in the index, such as a refused commit or files staged before round 1.
if (COMMIT) closingLine = halted ? `The run halted, so the index may hold work: check \`${GIT} diff --cached --stat\` against the halt reason above.` : 'Nothing is staged.';

logLine(`develop: ${status} — ${doneIds.length}/${pending.length} block(s) done [${ledger.reduce((s, r) => s + r.qualityRounds, 0)} quality pass(es)]`);

return {
  runId: RUN_ID,
  status,
  halted,
  haltReason: halted ? haltReason : '',
  regression: ledger.some((r) => r.regression),
  contestedDismissals: contestedTotal,
  stateDir: STATE_DIR,
  plansDone: doneIds,
  plansTotal: ALL_PLANS.length,
  sweep: sweep ? { complete: sweepComplete, gaps: sweepGapCount, suite: sweep.suite_result || '' } : null,
  // The sweep is develop's one auxiliary agent: its entry means it died, and `sweep: null` with no entry
  // means it did not run (sweep:none, an incomplete goal, or a halt).
  failed: sweepDied ? [{ id: 'sweep', stage: 'sweep' }] : [],
  // Parked blocks: NOT done. branch follows rec.branch, and backlogFile names the file that holds the park entry.
  parked: parkedPlans.map((r) => ({ id: r.id, mode: r.mode, branch: r.branch ?? null, backlogFile: backlogFile(r.id), entryWritten: r.entryWritten === true, status: r.status })),
  ledger,
  // One { planPath, id, key, value } edit per block this run finished and per fix entry whose status
  // changes, and a status edit and a pulled-line removal per pulled entry, each with an `expectPulled` the
  // entry's "- pulled:" value must equal for it to apply, then a `done` edit with `expectNoOpen` per backlog file
  // whose pulled entry it closed. A block the run never reached has none.
  statusSync,
  // null when a developer's or an acceptance's report was unusable: a file may then hold entries the total would hide.
  backlogEntries: backlogUnknown ? null : backlogEntries,
  backlogFiles: backlogUnknown ? null : [...backlogFiles].sort(),
  reviewTrail,
  nextStep: `${halted ? `Run halted — ${haltReason}${haltKind === 'needs-user' ? ` Read ${NEEDS_USER} and the block's latest review file, ${RESEARCH_FIRST}. ${haltQuestionLinked
    ? 'The block\'s backlog entry holds the same question: record the answers in that entry\'s triage'
    : `The park did not confirm the block's backlog entry, so the question is only in ${NEEDS_USER}: once that entry exists, record the answers in its triage`}, as the develop guide's "Working the backlog" says, and ${haltParkBuildable ? 'build it' : 'rebuild the block from todo with those answers, as the line below that names it says,'} before you relaunch the blocks after it. The tree is clean; whether that block's work is on a branch is stated below.` : ' '}` : ''}${sweepDied
    ? `WARN THE USER FIRST: the final completeness sweep DIED, so nothing checked the goal was fully covered — verify coverage against the goal yourself before trusting this as finished. `
    : ''}${needsUserParks.length
    ? `${needsUserParks.length} block(s) escalated a user-only decision: ${needsUserParks.map((r) => r.id).join(', ')}. ${linkedQuestions.length
      ? `These questions are in their block's backlog entry, whose decision is NEEDS_USER: ${linkedQuestions.map((r) => `${r.id} in ${backlogFile(r.id)}`).join(', ')}. `
      : ''}${unlinkedQuestions.length
      ? `The park did not confirm the backlog entry of ${unlinkedQuestions.map((r) => r.id).join(', ')}, so each question is only in ${[...new Set(unlinkedQuestions.map((r) => questionFile(r.id)))].join(', ')}. `
      : ''}Read each question and the block's latest review file, ${RESEARCH_FIRST}. ${buildableQuestions.length
      ? `For ${buildableQuestions.map((r) => r.id).join(', ')}, record the answers in that block's backlog entry's triage, as the develop guide's "Working the backlog" says. `
      : ''}${unbuildableQuestions.length
      ? `For ${unbuildableQuestions.map((r) => r.id).join(', ')}, write the answers into the block's own text in its plan file, since fix mode cannot build its entry and the block is rebuilt from todo, as the line below that names it says. `
      : ''}`
    : ''}${parkedPlans.length
    ? `${parkedPlans.length} block(s) were PARKED: ${parkedPlans.map((r) => r.id).join(', ')}. ${savedClearedPlans.length
      ? `Work SAVED and cleared from the tree — nothing discarded — for: ${savedClearedPlans.map((r) => `${r.id} (on the branch ${r.branch})`).join(', ')}. `
      : ''}${savedUnclearedPlans.length
      ? `Work SAVED but NOT cleared from the tree for: ${savedUnclearedPlans.map((r) => `${r.id} (on the branch ${r.branch}, and the working tree still holds it)`).join(', ')}. Clear the tree before resuming. `
      : ''}${emptyParkPlans.length
      ? `NO work was saved for: ${emptyParkPlans.map((r) => r.id).join(', ')} — those blocks had nothing to save (their working tree held no work), so their entries link no new commit. `
      : ''}${unclearedParkPlans.length
      ? `Park did NOT confirm a save or a clear for: ${unclearedParkPlans.map((r) => `${r.id} (${unfinishedBranch(r.id)})`).join(', ')}. Their work may still be in the working tree or on that branch: inspect both before discarding anything. `
      : ''}${unlinkedParkPlans.length
      ? `Park did NOT confirm writing its backlog entry for: ${unlinkedParkPlans.map((r) => `${r.id} (${backlogFile(r.id)}, ${handBranchLine(r)})`).join(', ')}, so each stays blocked. When that file holds no "- category: unfinished" entry for this park, add one in the shape the develop guide's "Working the backlog" gives, with the "- branch:" line its block's note in this list gives. ${unlinkedSupersedingPlans.map((r) => `The park of ${r.id} superseded ${r.superseded.join(', ')} and deleted their branches, so end its entry's **What:** with the line "Supersedes: ${r.superseded.join(', ')}, whose branches this entry's branch now holds." and append each "- origin:" value of those entries to its "- origin:" line, and each "- amended:" value to its "- amended:" line, writing that line when it has none. `).join('')}${unlinkedPullingPlans.map((r) => `When the pulled list of ${r.id} is not empty, end its entry's **What:** with the line \`${pulledLine('<the pulled list>')}\` Its pulled list is ${r.pulledOnBranch.length ? r.pulledOnBranch.join(', ') : 'empty'}${r.superseded?.length ? `, plus each id that the "Pulled:" line of ${r.superseded.join(', ')} names, since its branch now holds that work too` : ''}. `).join('')}${unlinkedBuildablePlans.length
        ? `Once that entry exists and ${RUN_FOLDED}, set ${unlinkedBuildablePlans.map((r) => r.id).join(', ')} backlogged, so the entry is the one place its work continues from. `
        : ''}`
      : ''}${unclearPullingPlans.map((r) => `The pulled entries ${r.pulledOnBranch.join(', ')} keep their "- pulled:" lines, since the branch of ${r.id} may hold their fixes. When \`${GIT} log -1 ${unfinishedBranch(r.id)}\` shows a commit this park made and the **What:** of its entry in ${backlogFile(r.id)} has no "Pulled:" line, end that **What:** with the line \`${pulledLine(r.pulledOnBranch.join(', '))}\` When it shows none, remove the "- pulled:" line of each. `).join('')}${heldParkPlans.length
      ? `These parked blocks stay blocked until you resolve their halt: ${heldParkPlans.map((r) => r.id).join(', ')}. ${HELD_PARK_RULE} `
      : ''}${unbuildableParkPlans.length
      ? `These parked blocks stay blocked, since the fix mode that builds a backlog entry takes only gate green: ${unbuildableParkPlans.map((r) => `${r.id} (${r.gate === 'red-baseline' ? 'its red-baseline tests fail by design' : 'gate build-only, and this run has no test gate'}${r.heldPark === true ? ', and its halt holds the park, so resolve that halt first' : ''})`).join(', ')}. For each, set its park entry's "- status:" to stale and, once ${RUN_FOLDED}, set the block back to todo, which rebuilds it under its own gate. Its branch keeps the earlier work until you delete it with \`${GIT} branch -D <branch>\`. `
      : ''}${unreportedSupersededPlans.map((r) => `The park of ${r.id} deleted the branches of ${r.unreportedSuperseded.join(', ')}, entries its developer never reported, so no status edit reached them: set each one's "- status:" to stale, since ${r.branch} holds their work. `).join('')}${unappliedSupersededPlans.map((r) => `The park of ${r.id} reported that it deleted the branch of ${r.unappliedSuperseded.join(', ')}, and this run set none of them stale. Before you build one, check that the branch its "- branch:" line names exists. When it is gone, its last commit is a parent of ${unfinishedBranch(r.id)}'s tip or a dangling commit that \`${GIT} fsck --no-reflogs\` lists: recreate the branch with \`${GIT} branch <branch> <that commit>\`. `).join('')}${backloggedPlans.length
      ? `Each backlogged block's entry in its backlog file says why it parked and links its branch when it has one: triage and build it like any other entry, as the develop guide's "Working the backlog" says${ORDERED ? ', before you relaunch the blocks after it, since they depend on it' : ''}. Once that entry is fixed and close has landed its fix block on the user's branch and that work is committed there, set the backlogged block done, as that section's step 5 says. `
      : ''}`
    : ''}${keptBranches.length
    ? (COMMIT
      ? `Acceptance landed these blocks but could not delete the unfinished branch whose work they now hold: ${keptBranches.map((k) => `${k.branch} (${k.id})`).join(', ')}. Delete each with \`${GIT} branch -D <branch>\`. `
      : `These staged blocks hold the work of unfinished branches that stay until the user commits that work, so a landing the user rejects can be rebuilt from them: ${keptBranches.map((k) => `${k.branch} (${k.id})`).join(', ')}. Once the user commits the staged work, delete each with \`git branch -D <branch>\` in any checkout of the repo. `)
    : ''}${noChangePlans.length
    ? `${noChangePlans.length} block(s) closed NO issue and are NOT done: ${noChangePlans.map((r) => r.id).join(', ')}. statusSync marks each blocked: read its entries' \`- decision:\`, \`- pulled:\` and \`**Parked with:**\` lines (only an ACTIONABLE entry with neither of the last two gets fixed), then flip it back to todo once ${RUN_FOLDED}. `
    : ''}${restoreFailedPlans.length
    ? `${restoreFailedPlans.length} fix block(s) could not restore an unfinished branch and are NOT done: ${restoreFailedPlans.map((r) => `${r.id} (${r.restoreError})`).join('; ')}. ${uncleanRestoreIds.length ? `${uncleanRestoreNote(uncleanRestoreIds)} Each branch still holds its work.` : 'Each developer reversed every restore, so the tree is clean, and each branch still holds its work.'} ${RESTORE_RECOVERY} `
    : ''}${haltedPlans.length
    ? `${haltedPlans.length} block(s) halted and are NOT done: ${haltedPlans.map((r) => r.id).join(', ')} - the halt reason above says what each needs. `
    : ''}${droppedIssuePlans.length
    ? `The developer reported these ids, which the block's args row does not list, so no status edit holds their status: ${droppedIssuePlans.map((r) => `${r.droppedIssues.map((d) => `${JSON.stringify(d.id)} (status ${d.value})`).join(', ')} in ${r.id}`).join('; ')}. For each, find the entry the id stands for in the plan file of its block and set its "- status:" to that status before you derive the next launch's args, since a later build otherwise takes the entry again. Leave an entry as it is when it already reads fixed or stale, or when \`statusSync\` or a line above sets its status. `
    : ''}${amendedIds.length
    ? `PLAN AMENDED for: ${amendedIds.join(', ')}. The developer overrode a plan clause it verified prescribes a real defect — read ${STATE_DIR}/AMENDED-<id>.md (and the pointer lines in ${DECISIONS})${COMMIT ? '' : ' before you commit'}, and fold anything you agree with back into the plan file. Skip each amendment whose heading starts with "## ${RETIRED_MARK('<n>')}" and each pointer line that starts with "${RETIRED_MARK('<n>')}", since a relaunch's re-check retired it. `
    : ''}${landingReviewPlans.length
    ? `These blocks passed acceptance in a round whose blind review held findings, so each finding there that acceptance graded nit is still open: ${landingReviewPlans.map(landingReviewNote).join(', ')}. Read each file and report the nits left open to the user. `
    : ''}${sweep && !sweepComplete
    ? `The sweep reported goal-coverage gaps — ${sweepFileNote}. `
    : ''}${backlogFiles.size || backlogUnknown
    ? `${backlogUnknown
      ? `A developer or an acceptance verifier returned no usable backlog report, so check these files in the project's backlog folder ${BACKLOG_DIR}/ for entries this run added: ${[...startedBacklogFiles].sort().join(', ')}.`
      : `This run added ${backlogEntries} entr${backlogEntries === 1 ? 'y' : 'ies'} to the project's backlog folder ${BACKLOG_DIR}/, in: ${[...backlogFiles].sort().join(', ')}.`} Report each added entry's severity, or its category for an entry with no severity line, its title and its decision to the user. Work the backlog as the develop guide's "Working the backlog" says once each file's block is done, skip or backlogged, since a relaunch of a blocked block may still append to its file. `
    : ''}${unparkedPullPlans.length
    ? `These blocks ended without a park that returned, so no status edit closes the "- pulled:" line of an entry that a block's round-1 developer marked and that no report or verdict of this run names. ${unparkedPullPlans.map((r) => `For ${r.id}, grep ${shPath(`${BACKLOG_DIR}/`)} for the line "- pulled: ${pulledMark(r.id)}" and remove each one ${r.pulled.length ? `on an entry that is not one of ${r.pulled.map((e) => e.issue_id).join(', ')}, the ids its ledger row's \`pulled\` names` : 'you find, since its ledger row\'s `pulled` names no entry'}. `).join('')}`
    : ''}${acceptedLine}Check that \`${GIT} diff\` is empty and \`${GIT} status --porcelain\` lists no \`??\` file. Land the run with \`wt.mjs close\` once the develop guide says the run lands, and report the run's summary to the user: each landed block, each backlog entry named above, and each entry in ${DECISIONS} if it exists, since each is a default the developer took, a \`(default)\` outcome of the plan it replaced, a plan amendment, or a ${BASELINE_FIX} that the ${CHANGE_POLICY} change policy allowed. Show a ${DEPARTED_TAG} or ${LOGGED_FIX_TAG} line only after you confirm the landed code still holds its change, since a later round or a park can undo it. Leave out each line that starts with "${RETIRED_MARK('<n>')}", since a relaunch's re-check retired it.${dismissedLine} Then derive the next launch's args with \`${operatorCall('plan-edit.mjs')} args <planPath>\`, which first folds this run's statuses into the plan file.${haltKind === 'relayed-request' ? '' : ` To relaunch, ${LAUNCH}.`} ${closingLine}`,
};
