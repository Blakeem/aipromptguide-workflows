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

import { parseArgs, requireRoot, numWith, checkArg, checkTarget, focusEntryOf, STRING, TEXT, ABSOLUTE_PATH } from '../../shared/args.mjs';
import { roleSettingsOf, formatRoles } from '../../shared/role-maps.mjs';
import { norm, absUnder } from '../../shared/paths.mjs';
import { notesArg, makeCallAgent } from '../../shared/exit-survey.mjs';
import { LAUNCH_STEP, NOTIFICATION_TURN_RULE, refuseRelayedRequest } from '../../shared/launch-text.mjs';
import { formatAddress } from '../../shared/bus/file-transport.mjs';
import { isAttested, contradictionIn } from '../../shared/bus/attest.mjs';
import { cutSlug } from '../../shared/slug.mjs';
import { GATHER_SCHEMA, gatherPrompt as gatherPromptOf, gapGatherPrompt as gapGatherPromptOf } from './roles/gatherer.mjs';
import { SCRUB_SCHEMA, scrubPrompt as scrubPromptOf } from './roles/scrubber.mjs';
import { CURATE_SCHEMA, CURATE_CONTRADICTIONS, curatePrompt as curatePromptOf } from './roles/curator.mjs';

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
