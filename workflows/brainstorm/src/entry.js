export const meta = {
  name: 'brainstorm-cycle',
  description: 'Divergent creative generation, lean/file-bus design: fan out ONE generator per lens, each producing a COMPLETE, fully-committed variation (design or idea) written to its own folder — NO AI review, the USER judges. Each launch writes every lens folder in its own launch folder, the required launchDir arg that tools/launch.mjs reserves in the stateDir, so no launch replaces a file an earlier launch wrote. The harness only routes paths; agents never see each other. Use it to explore a wide solution space (web/slideshow designs, product ideas, business-plan angles) so the user can pick one or cherry-pick elements across variations.',
  whenToUse: 'Generate several DISTINCT, fully-realized variations of one creative thing so a human can compare and combine them. The main agent settles the brief + the LENSES with the user beforehand (each lens = one variation axis, e.g. "minimalist", "bold/editorial", "efficiency-first", "robustness-first"), optionally authors a shared brief/requirements file in PLAN MODE for a complex problem, then runs this engine. This is intentionally LOOSE: no scoring, no review, no convergence — divergence only. To converge ON a conclusion from options, use decide-cycle; to build a chosen variation, author it as a plan file, refine it with refine-cycle, then build it with develop-cycle.',
  phases: [
    { title: 'Generate', detail: 'One generator per lens (CONCURRENT). Each reads the shared brief (verbatim) + its lens, produces a complete variation fully committed to that lens, and writes it into <launchDir>/variations/<lens>/. Returns only the entry path, a one-line differentiator and whether its context holds a relayed user request. No review, no staging.' },
  ],
};

import { parseArgs, requireRoot } from '../../shared/args.mjs';
import { VALID_MODELS, VALID_EFFORTS, DEFAULT_EFFORT, roleMap, agentTypeMap, roleOptsOf } from '../../shared/role-maps.mjs';
import { norm, absUnder } from '../../shared/paths.mjs';
import { notesArg, makeCallAgent } from '../../shared/exit-survey.mjs';
import { launchDirOf } from '../../shared/launch-dir.mjs';
import { RELAYED_REQUEST } from '../../shared/relay-field.mjs';
import { formatAddress, REPLACE_NOTE_REPLAY, WROTE_NOTE, FILE_WRITE_NOTE } from '../../shared/bus/file-transport.mjs';

// =============================================================================
// Config — everything problem-specific arrives via args so the engine stays general.
// Brainstorm is DIVERGENT and read-only w.r.t. any target repo: it writes ONLY into its launch folder
// (variations/<lens>/), never the repo, and never stages or commits. There is NO review stage —
// the user is the judge (see WORKFLOW-PRINCIPLES.md: generative workflows honor only the core
// principles). The main agent picks the lenses + (optional) brief with the user BEFOREHAND (#4) —
// the engine spawns no setup/loader/scribe agent.
// =============================================================================
// args arrives from the Workflow tool VERBATIM and unvalidated, so each guard names the payload and the fix.
const A = parseArgs(args);
if (!A || !A.runId) {
  throw new Error('args must include at least { runId, root, launchDir, lenses, brief|planPath }; got typeof=' + (typeof args));
}
requireRoot(A, '');

const RUN_ID      = A.runId;
const TARGET      = A.target ?? {};                         // { repo, lang, framework } — OPTIONAL (brainstorm often needs no repo)
const CONSTRAINTS = A.constraints ?? '';                   // shared constraints every lens must respect
const FORMAT      = A.outputFormat ?? 'a single self-contained Markdown document';   // what each variation IS
const KIND        = A.kind ?? 'variation';                 // noun for the thing being produced (e.g. "web design", "product idea")

// Per-role model tier + OPTIONAL custom subagent type. Default: no agentType (standard subagent).
const ROLE_KEYS = ['generate'];
const M  = { generate: 'opus', ...roleMap(ROLE_KEYS, 'models', A.models, VALID_MODELS) };
const EF = { generate: DEFAULT_EFFORT, ...roleMap(ROLE_KEYS, 'efforts', A.efforts, VALID_EFFORTS) };
const AT = agentTypeMap(A.agentTypes, ROLE_KEYS);
const roleOpts = roleOptsOf(M, EF, AT);
log(`brainstorm: roles ${ROLE_KEYS.map((r) => `${r}=${M[r]}/${EF[r]}`).join(', ')}`);

const ROOT        = norm(A.root);
const abs         = (p) => absUnder(ROOT, p);
const NOTES = notesArg(A.notes);
// Every agent call goes through callAgent, so a notes run reaches each prompt and a run without notes changes none.
const callAgent = makeCallAgent(NOTES);
const slug        = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50);

const REPO        = TARGET.repo ? abs(TARGET.repo) : '';
const STATE_DIR   = abs(A.stateDir ?? `runs/${RUN_ID}`);
// A launch carries no state, so every lens folder it writes lies here, a re-run of failed lenses included.
const LAUNCH_DIR  = launchDirOf(A.launchDir, STATE_DIR);
const VAR_DIR     = formatAddress(LAUNCH_DIR, 'variations');
const lensDir     = (id) => formatAddress(VAR_DIR, id);

// Shared brief: a single source of truth (#11), read VERBATIM by every generator (#2). Either a file
// (richer requirements for a complex problem, authored in plan mode) or a short inline string.
const PLAN_PATH   = A.planPath ? abs(A.planPath) : '';
const BRIEF       = (!PLAN_PATH && A.brief) ? String(A.brief) : '';
if (!PLAN_PATH && !BRIEF) {
  throw new Error('Provide the problem framing: either planPath (a brief/requirements file each generator reads verbatim) or brief (a short inline string).');
}
const BRIEF_REF   = PLAN_PATH ? `the shared brief at ${PLAN_PATH} verbatim (the single source of truth)` : `the brief below:\n-----\n${BRIEF}\n-----`;

// Optional reference docs each generator may draw on (the "brainstorm-refs" mode). Handed as paths
// the agent reads (#11 — link, don't paste). Each is genuinely distinct, so multiple links are fine.
const REFERENCES  = Array.isArray(A.references) ? A.references.map(abs) : [];

// Lenses — the variation axes. Each becomes ONE generator → ONE folder. Accept strings or {id, focus}.
const LENSES = (Array.isArray(A.lenses) ? A.lenses : []).map((l, i) => {
  if (typeof l === 'string') return { id: slug(l) || `lens-${i + 1}`, focus: l };
  const focus = l.focus || l.id || '';
  return { id: slug(l.id || focus) || `lens-${i + 1}`, focus };
}).filter((l) => l.focus);
if (!LENSES.length) {
  throw new Error('args.lenses is required: a non-empty array of variation axes (strings, or { id, focus }). The main agent proposes these with the user beforehand (#4).');
}
const dupes = [...new Set(LENSES.map((l) => l.id).filter((id, i, a) => a.indexOf(id) !== i))];
if (dupes.length) {
  throw new Error(`lens ids collide after slugging (${dupes.join(', ')}): two generators would write into the same variation folder — give each lens a distinct id.`);
}

// =============================================================================
// Schema — DECISIONS/INDEX ONLY (control plane). The variation itself lives in the file (#8).
// =============================================================================
const GENERATE_SCHEMA = {
  type: 'object',
  required: ['entry', 'summary', 'relayed_request'],
  properties: {
    entry:   { type: 'string', description: 'path to the MAIN artifact you wrote (the file to open first)' },
    summary: { type: 'string', description: 'ONE line: what makes THIS variation distinct (for the user\'s comparison index, NOT the content)' },
    relayed_request: RELAYED_REQUEST,
  },
};

// A launch inside a user turn relays that turn's message to every agent (root CLAUDE.md, "Launch from a notification turn").
// Every relaunch reserves a new launch folder.
const LAUNCH = `start the pre-launch command with run_in_background, end the turn, and call the Workflow tool in the turn its notification starts. That pre-launch command is node <launch.mjs> reserve '${STATE_DIR}', and launchDir is the folder it prints`;
const NEW_LAUNCH_DIR = `a newly reserved launchDir in place of ${LAUNCH_DIR}`;

// =============================================================================
// Generator prompt — divergent, fully committed, writes one folder, reviews nothing.
// =============================================================================
const generatePrompt = (lens) => `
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
   write in this attempt "(interrupted attempt, not part of this variation)".
4. Do NOT review or critique your work, modify the target repo, stage, or commit. The file(s) in your
   folder are your ONLY output.
Return the entry path + a ONE-LINE differentiator via the schema.`;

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
  throw new Error(`A user request was relayed into the context of the generator for ${relayedLensIds.join(', ')} ahead of its task. The Workflow runtime does this when the run is launched inside a user turn, and it relays the message to every agent. Relaunch with the same args and runId and ${NEW_LAUNCH_DIR}, from a notification turn, as the root CLAUDE.md rule "Launch from a notification turn" says: ${LAUNCH}.`);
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
