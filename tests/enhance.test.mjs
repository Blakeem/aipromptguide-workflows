// audit/audit.mjs's enhancements kind — the read-only lensed fan-out.
// Focus: the dead-agent paths. Both roles run inside a fan-out, so a dead one resolves to null rather
// than throwing, and the only thing standing between that and a lens reported as cleanly audited is an
// explicit guard per stage (tests/CLAUDE.md §3). `failed` is the operator's one signal that a lens
// produced nothing because nobody looked — assert it for BOTH stages, or the guards drift apart.
import { runEngine, runTrace, throwsWith, section, ok, eq } from './harness.mjs';
import { pinRoleMaps, pinWriteNotes, pinFileWriteNote } from './role-map-pin.mjs';

const ENGINE = 'workflows/audit/audit.mjs';
const ENHANCE_GUIDE_POINTER = '\nworkflows/audit/CLAUDE.md §0 "After an enhancements run" holds each of these steps with its output, and the steps after the triage.';
const LAUNCH = "start the pre-launch command with run_in_background, end the turn, and call the Workflow tool in the turn its notification starts. That pre-launch command is node <launch.mjs> reserve 'E:/r/runs/t' --keep proposals, and launchDir is the folder it prints";
const baseArgs = {
  kind: 'enhancements', runId: 't', root: 'E:/r', launchDir: 'E:/r/runs/t/launch-1', target: { repo: 'E:/repo' },
  scope: ['workflows/'], lenses: ['efficiency', 'simplification'],
};
// The engine's verify-unit cap: a lens holding this many candidates gets a verifier of its own.
const UNIT_CAP = 12;
const lensOfFind = (label) => label.replace(/^find:/, '');
// A finder that wrote `n` candidates under its own lens's ids.
const foundN = (n) => (label) => ({
  candidate_ids: Array.from({ length: n }, (_, i) => `${lensOfFind(label)}-${i + 1}`),
  wrote_candidates: true, wrote_clean_marker: false,
});
const FOUND = foundN(1);
// A verifier that attests every lens its label names.
const unitLenses = (label) => label.replace(/^verify:/, '').split('+');
const verifiedWith = (verdicts) => (label) => ({ wrote_lenses: unitLenses(label), verdicts: verdicts(label) });
const VERIFIED = verifiedWith(() => []);
const verdict = (id, extra) => ({ candidate_id: id, is_real: true, impact: 'high', size: 'small', decision: 'ADOPT', ...extra });

section('a dead verifier lands its lens in failed, never in the audited count');
// The bug this pins: the stage returned its result object anyway, so `live` kept the lens, `failed` stayed
// empty, and `lenses[]` reported a proposals/<lens>.md path the dead verifier never wrote — a lens the
// operator would read as clean. Only the ⚠ in the log said otherwise. A full lens gets a verifier of its
// own, so one verifier can die while the other lens's survives.
{
  const { out, logs } = await runEngine(ENGINE, {
    args: baseArgs,
    respond: {
      'find:efficiency': foundN(UNIT_CAP),
      find: FOUND,
      'verify:efficiency': null,          // longest matching prefix wins over 'verify'
      verify: VERIFIED,
    },
  });
  eq(JSON.stringify(out.failed), JSON.stringify([{ id: 'efficiency', stage: 'verify' }]), 'the dead verifier\'s lens is reported failed at the verify stage');
  ok(!out.lenses.some((l) => l.lens === 'efficiency'), 'and no proposal-file path is reported for it');
  eq(out.summary.lenses, 1, 'only the verified lens counts as audited');
  ok(out.lenses.some((l) => l.lens === 'simplification' && /simplification\.md$/.test(l.file)),
    'the live lens is unaffected');
  ok(logs.some((l) => /efficiency: the verifier DIED/.test(l)), 'the log names the lens that must be re-run');
  ok(/TELL THE USER these lenses were NOT audited and produced no verified proposal file: efficiency \(verify\) /.test(out.nextStep), 'and nextStep names it with its stage');
  ok(logs.some((l) => /no verified proposal file from: efficiency \(verify\) /.test(l)), 'and so does the log line after the fan-out');
  ok(!('phase' in out), 'the return has no phase key');
  ok(/not presented until the lens is re-run/.test(out.nextStep), 'and says a file on disk for it is not presented');
  // A re-run with the same runId leaves a failed lens's earlier file on disk, so "present the directory" would present it.
  ok(/PRESENT them to the user: E:\/r\/runs\/t\/proposals\/simplification\.md\./.test(out.nextStep), 'nextStep names the live lens\'s file');
  ok(/Present only the listed files/.test(out.nextStep), 'and says to present only the listed files');
  const lines = out.nextStep.split('\n');
  const order = ['Read these proposal files', 'Call out any change TWO OR MORE lenses', 'TELL THE USER these lenses were NOT audited',
    'Triage with the user.', 'Route the triaged items:'];
  const where = order.map((s) => lines.findIndex((l, n) => l.startsWith(`${n + 1}. ${s}`)));
  ok(where.every((n, i) => n >= 0 && (i === 0 || where[i - 1] < n)),
    `nextStep numbers present, convergence, failed lenses, triage and routing in that order: ${JSON.stringify(lines.map((l) => l.slice(0, 40)))}`);
  ok(out.nextStep.endsWith(ENHANCE_GUIDE_POINTER), 'and ends on the guide checklist by its heading');
}

section('a dead verifier of a packed unit fails every lens it carried');
{
  const { out, logs, labels } = await runEngine(ENGINE, {
    args: baseArgs,
    respond: { find: FOUND, verify: null },
  });
  ok(labels.includes('verify:efficiency+simplification'), 'the two one-candidate lenses share one verifier');
  eq(JSON.stringify(out.failed), JSON.stringify([{ id: 'efficiency', stage: 'verify' }, { id: 'simplification', stage: 'verify' }]),
    'both lenses are reported failed at the verify stage');
  ok(['efficiency', 'simplification'].every((id) => logs.some((l) => l.includes(`${id}: the verifier DIED`))), 'and the log names each one');
}

section('a dead finder does the same — the two guards stay symmetric');
{
  const { out } = await runEngine(ENGINE, {
    args: baseArgs,
    respond: { 'find:efficiency': null, find: FOUND, verify: VERIFIED },
  });
  eq(JSON.stringify(out.failed), JSON.stringify([{ id: 'efficiency', stage: 'find' }]), 'the dead finder\'s lens is reported failed at the find stage');
  eq(out.summary.lenses, 1, 'and is not counted as audited');
}

section('a lens named like an Object member is reported failed at its own stage');
// A lens id is slugged, so `__proto__` becomes `proto` and `constructor` is the one id that names an Object member.
// The stage record is read back for every failed lens, so each id has to resolve to the stage written for it.
{
  const { out } = await runEngine(ENGINE, {
    args: { ...baseArgs, lenses: ['__proto__', 'constructor', 'efficiency'] },
    respond: { 'find:proto': null, 'find:constructor': foundN(UNIT_CAP), 'verify:constructor': null, find: FOUND, verify: VERIFIED },
  });
  eq(JSON.stringify(out.failed), JSON.stringify([{ id: 'proto', stage: 'find' }, { id: 'constructor', stage: 'verify' }]),
    'each lens is reported failed at the stage it died in');
}

section('a candidate the verifier judges too risky is rejected, counted, and kept out of the proposals');
// The operator's one filter for "this would regress something the workflow needs" is this count and the
// rejection line in the lens file. A too_risky verdict routed anywhere but REJECT would reach triage.
{
  const { out } = await runEngine(ENGINE, {
    args: { ...baseArgs, lenses: ['efficiency'] },
    respond: {
      find: foundN(2),
      verify: verifiedWith(() => [
        verdict('efficiency-1', { decision: 'REJECT', too_risky: true }),
        verdict('efficiency-2'),
      ]),
    },
  });
  eq(out.summary.tooRisky, 1, 'the summary counts it');
  eq(out.lenses[0]?.kept.length, 1, 'and only the safe candidate is kept');
  ok(!out.lenses[0]?.kept.some((k) => k.id.endsWith('-1')), 'the risky one is not among them');
  ok(out.nextStep.includes('ROADMAP items a section-mode block when they span many call sites'), 'nextStep routes ROADMAP to a section-mode block only across many call sites');
  ok(!out.nextStep.includes('returned no usable verdict'), 'and holds no unjudged line when every candidate has a verdict');
}

section('a kept candidate whose defect half was split off counts as a defect');
// The proposal file holds that half under `## Defects to route`, so a count of is_defect verdicts alone reads 0.
{
  const { out, logs, prompt } = await runEngine(ENGINE, {
    args: { ...baseArgs, lenses: ['efficiency'] },
    respond: {
      find: foundN(2),
      verify: verifiedWith(() => [
        verdict('efficiency-1', { is_defect: false, defect_split: true }),
        verdict('efficiency-2'),
      ]),
    },
  });
  eq(out.summary.defects, 1, 'the summary counts the split defect');
  eq(out.lenses[0]?.counts.defects, 1, 'and so does the lens');
  eq(out.lenses[0]?.kept.length, 2, 'and the candidate stays kept');
  ok(logs.some((l) => /1 candidate\(s\) held defects \(the defects kind, \/aipg:debug\)/.test(l)), 'the run log names the defect');
  ok(out.nextStep.includes('`## Defects to route` goes to the defects kind (`/aipg:debug`)'), 'the next step routes the defect to the defects kind');
  ok(prompt('verify').includes('put the defect half under `## Defects to route` and set defect_split=true.'), 'the verifier is told to set defect_split');
}

section('conventionFiles reach the finder and the verifier, and a bad or unresolvable value throws');
// The distilled conventions text is an index, so both roles read the project's own instruction files in full.
{
  const HEAD = "CONVENTION FILES (the project's own rules, which the CONVENTIONS text above indexes. Read each one in full):";
  const respond = { find: FOUND, verify: VERIFIED };
  const none = await runEngine(ENGINE, { args: { ...baseArgs, lenses: ['efficiency'] }, respond });
  ok(!none.prompt('find').includes('CONVENTION FILES') && !none.prompt('verify').includes('CONVENTION FILES'), 'without the arg, no prompt carries the section');
  const set = await runEngine(ENGINE, { args: { ...baseArgs, lenses: ['efficiency'], conventionFiles: [' CLAUDE.md', ' E:/home/.claude/CLAUDE.md '] }, respond });
  for (const role of ['find', 'verify']) {
    ok(set.prompt(role).includes(`${HEAD}\n  - E:/repo/CLAUDE.md\n  - E:/home/.claude/CLAUDE.md\n`), `the ${role} prompt lists each file trimmed, a relative one resolved against target.repo`);
  }
  for (const bad of ['CLAUDE.md', [' '], [null]]) {
    const msg = await throwsWith(ENGINE, { args: { ...baseArgs, conventionFiles: bad } });
    ok(msg.startsWith('Invalid args.conventionFiles: it must be an array of file paths') && msg.includes(JSON.stringify(bad)),
      `conventionFiles ${JSON.stringify(bad)} throws naming the value: ${msg.slice(0, 120)}`);
  }
  const noRepo = { kind: 'enhancements', runId: 't', root: 'E:/r', launchDir: 'E:/r/runs/t/launch-1', scope: ['E:/repo/workflows/'], lenses: ['efficiency'] };
  const msg = await throwsWith(ENGINE, { args: { ...noRepo, conventionFiles: ['E:/repo/CLAUDE.md', 'docs/RULES.md'] } });
  ok(msg.startsWith('args.target.repo is required when any args.conventionFiles entry is relative (docs/RULES.md)'), `a relative entry with no target.repo throws naming it: ${msg.slice(0, 120)}`);
  const absOnly = await runEngine(ENGINE, { args: { ...noRepo, conventionFiles: ['E:/repo/CLAUDE.md'] }, respond });
  ok(absOnly.prompt('find').includes(`${HEAD}\n  - E:/repo/CLAUDE.md\n`), 'an absolute entry needs no target.repo');
}

section('a relative scope path with no target.repo throws, saying the repo would resolve under root');
{
  const msg = await throwsWith(ENGINE, { args: { ...baseArgs, target: {}, scope: ['E:/repo/a/', 'src/'] } });
  ok(msg.startsWith('args.target.repo is required when any args.scope path is relative (src/)')
    && msg.includes('There is no default: an omitted repo would resolve under root, so the run would audit the wrong folder.'), msg);
}

section('a lens, category list or scope the engine cannot read throws before any agent, and is never dropped');
// A dropped entry left no trace: the lens was in no count, no log line and no failed entry.
{
  const ENTRY = 'must be a string with text, or an object whose `focus` is a string when set and whose `id` is a string or a number when set, at least one of them a string with text';
  const cases = [
    ['a lens with neither focus nor id beside a good one', { lenses: ['cost', { criteria: 'fewer steps' }] }, `args.lenses[1] ${ENTRY}; got {"criteria":"fewer steps"}.`],
    ['a lens with a key no lens reads', { lenses: ['cost', { id: 'effort', name: 'operator-effort', criteria: 'fewer steps' }] }, 'args.lenses[1] must be a string, or an object whose keys are all among id, focus, criteria; got {"id":"effort","name":"operator-effort","criteria":"fewer steps"}. Unknown key(s): "name".'],
    ['a null lens', { lenses: ['cost', null] }, `args.lenses[1] ${ENTRY}; got null.`],
    ['a blank lens', { lenses: [' '] }, `args.lenses[0] ${ENTRY}; got " ".`],
    ['a lens whose focus is an object', { lenses: [{ id: 'cost', focus: { text: 'x' } }] }, `args.lenses[0] ${ENTRY}; got {"id":"cost","focus":{"text":"x"}}.`],
    ['a list as a lens\'s criteria', { lenses: [{ id: 'cost', criteria: ['x'] }] }, 'args.lenses[0].criteria must be a string; got ["x"].'],
    ['categories as a string', { categories: 'cost' }, 'args.categories must be an array of strings, each with text; got "cost".'],
    ['a blank category', { categories: ['cost', ''] }, 'args.categories must be an array of strings, each with text; got ["cost",""].'],
    ['a non-string category', { categories: [3] }, 'args.categories must be an array of strings, each with text; got [3].'],
    ['a blank scope path beside a good one', { scope: ['src/', ''] }, 'args.scope must be an array of strings, each with text; got ["src/",""].'],
    ['a scope object', { scope: { path: 'src/' } }, 'args.scope must be an array of strings, each with text; got [{"path":"src/"}].'],
  ];
  for (const [what, extra, text] of cases) {
    const args = { ...baseArgs, ...extra };
    eq(await throwsWith(ENGINE, { args, respond: { find: FOUND, verify: VERIFIED } }), `Invalid arg: ${text}`, `${what} throws`);
    eq((await runTrace(ENGINE, { args, respond: { find: FOUND, verify: VERIFIED } })).calls.length, 0, `${what}: no agent runs`);
  }
}
{
  const { out, prompt } = await runEngine(ENGINE, {
    args: { ...baseArgs, categories: [], scope: 'src/', lenses: ['efficiency', { id: 'cost', focus: ' ' }, { id: '', focus: 'Fewer steps' }, { id: 1, focus: 'Less waiting' }, { id: ' ', focus: 'Lower cost' }] },
    respond: { find: FOUND, verify: VERIFIED },
  });
  eq(out.lenses.map((l) => `${l.lens}=${l.focus}`).join(), 'efficiency=efficiency,cost=cost,fewer-steps=Fewer steps,1=Less waiting,lens-5=Lower cost', 'a blank focus falls back to the id, an empty id to the focus, a numeric id beside a focus is kept, and a blank one takes the position');
  ok(prompt('find:cost').includes('operator-effort'), 'an empty category list keeps the default list');
  ok(prompt('find:cost').includes('\n  - src/\n'), 'and a bare scope string is one path');
}

section('a verifier that does not attest a lens\'s proposal file lands that lens in failed');
// The path it would have reported names a file nobody attested writing.
{
  const { out, logs } = await runEngine(ENGINE, {
    args: baseArgs,
    respond: { find: FOUND, verify: { wrote_lenses: ['simplification'], verdicts: [] } },
  });
  eq(JSON.stringify(out.failed), JSON.stringify([{ id: 'efficiency', stage: 'verify' }]), 'the unattested lens is reported failed at the verify stage');
  ok(!out.lenses.some((l) => l.lens === 'efficiency'), 'and no proposal-file path is reported for it');
  eq(out.summary.lenses, 1, 'only the attested lens of the unit counts as audited');
  ok(logs.some((l) => /efficiency: the verifier did NOT confirm writing .*efficiency\.md — this lens was NOT verified\. Re-run it\./.test(l)),
    'the log says why and what to do');
}

section('a candidate the finder scored below the floor still reaches the verifier');
// A pre-cut on the finder's unverified score kept sub-floor candidates out of every proposal file. The
// verifier's routing line rejects them by name in `## Rejected` instead, so no floor count is returned.
// The harness never sees the score now: every id the finder returns is routed.
{
  const { out, labels, prompt } = await runEngine(ENGINE, {
    args: { ...baseArgs, lenses: ['efficiency'] },
    respond: { find: FOUND, verify: VERIFIED },
  });
  ok(labels.includes('verify:efficiency'), 'the verifier is spawned for the candidate');
  ok(/candidate ids:\s+efficiency-1\n/.test(prompt('verify')), 'and its prompt lists its id');
  eq(Object.keys(out.summary).join(), 'lenses,adopt,roadmap,needsUser,rejected,defects,tooRisky,unjudged', 'the summary carries no belowFloor count');
}

section('a finder with no candidate and no attested marker lands its lens in failed');
// Without the marker no file is vouched for, so a path or a clean lens in the return would be unbacked.
{
  const { out, logs } = await runEngine(ENGINE, {
    args: baseArgs,
    respond: { 'find:efficiency': { candidate_ids: [], wrote_candidates: false, wrote_clean_marker: false }, find: FOUND, verify: VERIFIED },
  });
  eq(JSON.stringify(out.failed), JSON.stringify([{ id: 'efficiency', stage: 'find' }]), 'the unattested lens is reported failed at the find stage');
  ok(!out.lenses.some((l) => l.lens === 'efficiency'), 'and out.lenses has no entry for it');
  ok(logs.some((l) => /efficiency: the finder did NOT confirm writing its marker — this lens was NOT audited \(no candidates, and any .*efficiency\.md on disk is unverified\)\. Re-run it\./.test(l)),
    'the log says why and what to do');
}

section('a finder whose every candidate id is unroutable lands its lens in failed, never clean');
// A contradictory return (ids plus a marker) would otherwise drop the candidates and report a clean lens.
{
  const { out, logs, labels } = await runEngine(ENGINE, {
    args: { ...baseArgs, lenses: ['efficiency'] },
    respond: { find: { candidate_ids: ['eff-1', 'efficiency-x'], wrote_candidates: true, wrote_clean_marker: true } },
  });
  eq(JSON.stringify(out.failed), JSON.stringify([{ id: 'efficiency', stage: 'find' }]), 'the lens is reported failed at the find stage');
  ok(!labels.some((l) => l.startsWith('verify')), 'and no verifier is spawned');
  ok(logs.some((l) => /efficiency: no candidate id the finder returned reads efficiency-<n> — this lens was NOT audited/.test(l)), 'the log says why');
}

section('a finder that returns ids without attesting its candidates file lands its lens in failed');
// The file on disk may be missing or one an interrupted attempt of the launch left, so a verifier would judge candidates this finder never wrote.
{
  const { out, logs, labels } = await runEngine(ENGINE, {
    args: baseArgs,
    respond: { 'find:efficiency': { candidate_ids: ['efficiency-1'], wrote_candidates: false, wrote_clean_marker: false }, find: FOUND, verify: VERIFIED },
  });
  eq(JSON.stringify(out.failed), JSON.stringify([{ id: 'efficiency', stage: 'find' }]), 'the lens is reported failed at the find stage');
  ok(labels.includes('verify:simplification'), 'and no verifier carries it');
  ok(logs.some((l) => /efficiency: the finder did NOT confirm writing E:\/r\/runs\/t\/launch-1\/candidates\/efficiency\.md — this lens was NOT audited\. Re-run it\./.test(l)),
    'the log names the candidates file');
}

section('a finder that attests its candidates file with no candidate id lands its lens in failed, never clean');
// The return says both that it wrote candidates and that the lens is clean, and no verifier would read that file.
{
  const { out, logs, labels } = await runEngine(ENGINE, {
    args: { ...baseArgs, lenses: ['efficiency'] },
    respond: { find: { candidate_ids: [], wrote_candidates: true, wrote_clean_marker: true } },
  });
  eq(JSON.stringify(out.failed), JSON.stringify([{ id: 'efficiency', stage: 'find' }]), 'the lens is reported failed at the find stage');
  eq(out.summary.lenses, 0, 'and is not counted as audited');
  ok(!labels.some((l) => l.startsWith('verify')), 'and no verifier is spawned');
  ok(logs.some((l) => /⚠ efficiency: the finder returned wrote_candidates true with no candidate id, which contradicts itself — this lens was NOT audited \(any candidates in E:\/r\/runs\/t\/launch-1\/candidates\/efficiency\.md reach no verifier\)\. Re-run it\./.test(l)),
    'the log names the contradiction, the candidates file and what to do');
}

section('a candidate id that repeats or lacks the lens prefix is ignored and logged');
// The prefix ties a verdict back to its lens inside a packed unit, so lens `efficiency`'s id must never read as lens `efficiency-2`'s.
{
  const { prompt, logs, out } = await runEngine(ENGINE, {
    args: { ...baseArgs, lenses: ['efficiency', 'efficiency-2'] },
    respond: {
      'find:efficiency-2': { candidate_ids: ['efficiency-2-1'], wrote_candidates: true, wrote_clean_marker: false },
      find: { candidate_ids: ['efficiency-1', 'efficiency-1', 'efficiency-2-1', 'other-1'], wrote_candidates: true, wrote_clean_marker: false },
      verify: verifiedWith(() => [verdict('efficiency-1'), verdict('efficiency-2-1', { decision: 'ROADMAP' })]),
    },
  });
  ok(logs.some((l) => /efficiency: ignored 3 candidate id\(s\) that repeat or do not read efficiency-<n>/.test(l)), 'the stray ids are counted in the log');
  ok(/LENS efficiency: efficiency\n.*\n\s+candidate ids:\s+efficiency-1\n/.test(prompt('verify')), 'the verifier gets only the lens\'s own id');
  const rows = Object.fromEntries(out.lenses.map((l) => [l.lens, l.counts]));
  eq(`${rows.efficiency?.adopt}/${rows.efficiency?.roadmap}`, '1/0', 'the efficiency verdict counts under efficiency');
  eq(`${rows['efficiency-2']?.adopt}/${rows['efficiency-2']?.roadmap}`, '0/1', 'and the efficiency-2 verdict under efficiency-2');
}

section('the finder writes each candidate with its evidence to a file and returns only ids');
// Candidate prose re-encoded through the schema into the verifier prompt lost the finder's evidence and
// put content on the control plane.
{
  const { calls, prompt } = await runEngine(ENGINE, {
    args: { ...baseArgs, lenses: ['efficiency'] },
    respond: { find: FOUND, verify: VERIFIED },
  });
  const findSchema = calls.find((c) => c.label.startsWith('find')).opts.schema;
  eq(Object.keys(findSchema.properties).sort().join(), 'candidate_ids,relayed_request,wrote_candidates,wrote_clean_marker', 'the find schema carries ids and flags only');
  const f = prompt('find');
  ok(f.includes('WRITE the file E:/r/runs/t/launch-1/candidates/efficiency.md'), 'the find prompt names the candidates file');
  ok(f.includes('Number the candidates efficiency-1, efficiency-2 and so on, in file order.'), 'and the id scheme');
  ok(/\n\*\*Evidence:\*\* <what grounds Today and Removes: each file:line you read, and each command you ran with its output>\n/.test(f), 'and an Evidence line per candidate');
  ok(f.includes('- category: <one of efficiency | simplification | removal'), 'and lists the categories');
  const v = prompt('verify');
  ok(v.includes('candidates file: E:/r/runs/t/launch-1/candidates/efficiency.md   (read it in full'), 'the verifier reads the candidates file by path');
  ok(v.includes('proposal file:   E:/r/runs/t/proposals/efficiency.md'), 'and is told its proposal file');
  ok(v.includes('are the finder\'s claims, not facts. Confirm each one against the source it cites'), 'and confirms the finder\'s claims against their sources');
  ok(v.replace(/\s+/g, ' ').includes('Judge only the candidate ids listed above. A block of a candidates file whose id is not listed for its lens gets no verdict and stays out of every proposal file'),
    'and judges only the listed ids, so a block whose id the run dropped reaches no proposal file');
  const order = (text, heads) => heads.every((h, i) => text.indexOf(h) >= 0 && (i === 0 || text.indexOf(heads[i - 1]) < text.indexOf(h)));
  ok(order(f, ['\nPROCEDURE:\n1. Read the WHOLE scope through YOUR LENS', '\n2. Ground each candidate in the code as it is, by the RULES below',
    '\n3. WRITE the CANDIDATES FILE below when you keep a candidate, or the CLEAN-LENS MARKER below when you keep none. Output: the file.',
    '\n4. Return via the schema. Output: candidate_ids, wrote_candidates, wrote_clean_marker and relayed_request.', '\nRULES:', '\nCANDIDATES FILE:', '\nCLEAN-LENS MARKER:']),
  'the find prompt opens with a numbered PROCEDURE in run order, and the blocks its steps cite follow it');
  ok(!f.includes('Return the ids and the two flags'), 'and the prose return line its last step replaces is gone');
  ok(order(v, ['\nPROCEDURE:\n1. Read each candidates file under YOUR LENSES in full', '\n2. Apply the REJECT rules below to each candidate, in their order.',
    '\n3. Score each survivor by SCORING below, route every candidate by ROUTING below, and set a short `theme` keyword per verdict.',
    '\n4. WRITE each lens\'s PROPOSAL FILE below. Output: each file.',
    '\n5. Return via the schema. Output: verdicts, and wrote_lenses with the id of each lens whose proposal file you wrote.',
    '\nREADING RULE:', '\nREJECT RUTHLESSLY', '\nSCORING (each survivor):', '\nROUTING (apply in order','\nPROPOSAL FILE: WRITE each lens\'s proposal file']),
  'the verify prompt opens with a numbered PROCEDURE in run order, and the blocks its steps cite follow it');
  ok(!v.includes('List in wrote_lenses') && !v.includes('For each SURVIVOR') && !v.includes('WORTH THE USER\'S ATTENTION'),
    'and the prose sentences its steps replace are gone');
}

section('verifiers are bin-packed across lenses up to the candidate cap, and a lens never splits');
{
  const { labels, out, prompt } = await runEngine(ENGINE, {
    args: { ...baseArgs, lenses: ['a', 'b', 'c', 'd', 'e'] },
    respond: {
      'find:a': foundN(5), 'find:b': foundN(7), 'find:c': foundN(1), 'find:d': foundN(UNIT_CAP + 3), 'find:e': foundN(2),
      verify: verifiedWith((label) => unitLenses(label).map((id) => verdict(`${id}-1`))),
    },
  });
  const verifyLabels = labels.filter((l) => l.startsWith('verify:'));
  eq(verifyLabels.join(), 'verify:a+b,verify:c,verify:d,verify:e', 'next-fit in lens order: a+b fill the cap, c starts a unit d overflows, d alone, e after it');
  ok(/LENS a: a\n[\s\S]*LENS b: b\n/.test(prompt('verify:a+b')), 'the packed verifier lists both lenses');
  eq(out.lenses.map((l) => `${l.lens}:${l.counts.found}/${l.counts.adopt}`).join(), 'a:5/1,b:7/1,c:1/1,d:15/1,e:2/1', 'each lens keeps its own counts');
  eq(out.lenses.find((l) => l.lens === 'd')?.counts.unjudged, UNIT_CAP + 2, 'and its own unjudged count');
}

section('a clean finder that attests its marker reports its proposal file');
{
  const { out, labels } = await runEngine(ENGINE, {
    args: { ...baseArgs, lenses: ['efficiency'] },
    respond: { find: { candidate_ids: [], wrote_candidates: false, wrote_clean_marker: true } },
  });
  ok(/proposals\/efficiency\.md$/.test(out.lenses[0]?.file), 'the marker path is reported');
  eq(JSON.stringify(out.failed), '[]', 'and the lens is not a failure');
  ok(!labels.some((l) => l.startsWith('verify')), 'and no verifier is spawned');
}

section('a finder write attestation counts only as the literal true, never as the text true or yes');
// The schema types each wrote flag as a boolean, so a flag returned as text vouches for no file.
{
  const args = { ...baseArgs, lenses: ['efficiency'] };
  const FAILED_AT_FIND = JSON.stringify([{ id: 'efficiency', stage: 'find' }]);
  const textCandidates = await runEngine(ENGINE, { args, respond: { find: { candidate_ids: ['efficiency-1'], wrote_candidates: 'true', wrote_clean_marker: false } } });
  eq(JSON.stringify(textCandidates.out.failed), FAILED_AT_FIND, 'candidate ids with a candidates flag as the text true land the lens in failed at the find stage');
  ok(!textCandidates.labels.some((l) => l.startsWith('verify')), 'and no verifier runs');

  const textMarker = await runEngine(ENGINE, { args, respond: { find: { candidate_ids: [], wrote_candidates: false, wrote_clean_marker: 'yes' } } });
  eq(JSON.stringify(textMarker.out.failed), FAILED_AT_FIND, 'a clean lens whose marker flag is the text yes lands in failed at the find stage');
  const trueMarker = await runEngine(ENGINE, { args, respond: { find: { candidate_ids: [], wrote_candidates: false, wrote_clean_marker: true } } });
  eq(JSON.stringify(trueMarker.out.failed), '[]', 'a clean lens whose marker flag is true is not a failure');
}

section('ENV lets both roles cite out-of-scope evidence, and the verifier states its own reading rule');
// "read and judge only the scope" stopped a verifier from finding the existing mechanism a candidate
// duplicates when that mechanism lived outside the scope or used other words.
{
  const { prompt } = await runEngine(ENGINE, {
    args: { ...baseArgs, lenses: ['efficiency'] },
    respond: { find: FOUND, verify: VERIFIED },
  });
  const findText = prompt('find');
  const verifyText = prompt('verify');
  ok(verifyText.includes('READING RULE: read the code each candidate cites, plus what you need to apply the REJECT rules. For\nrule 1, search the scope for an existing mechanism that does what the candidate proposes, by what the\nmechanism does and not only by the candidate\'s words.'),
    'the verify prompt states its reading rule with the rule-1 search guard');
  ok(!/judge only these/.test(verifyText) && !/read the scope properly/.test(verifyText), 'and drops the scope-only reading rule');
  ok(/Files outside the scope may be read and cited as evidence\./.test(findText), 'the find prompt allows out-of-scope evidence');
  ok(/Files outside the scope may be read and cited as evidence\./.test(verifyText), 'and so does the verify prompt');
}

section('a non-default impact floor reaches the finder through ENV');
{
  const { prompt } = await runEngine(ENGINE, {
    args: { ...baseArgs, lenses: ['efficiency'], minImpact: 'high' },
    respond: { find: FOUND, verify: VERIFIED },
  });
  ok(prompt('find').includes('Report ONLY high+ impact'), 'the find prompt names the floor the args set');
}

section('a defect has its own channel: a DEFECT: candidate and a Defects to route block');
{
  const { prompt } = await runEngine(ENGINE, {
    args: { ...baseArgs, lenses: ['efficiency'] },
    respond: { find: FOUND, verify: VERIFIED },
  });
  const verifyText = prompt('verify');
  ok(/reports it as its own candidate whose title starts `DEFECT:`, with its Today line naming\n\s+what is broken/.test(prompt('find')), 'the finder reports a defect as a DEFECT: candidate');
  ok(verifyText.includes('\n## Defects to route\n(one block per defect,'), 'the template holds the Defects to route section');
  ok(verifyText.includes('### [<candidate_id>] <what is broken, as a short title>\n- file: <file>:<line>\n\n**What:** <what is broken and its harm>\n**Evidence:** <the trigger and what you confirmed: the triggering input, the probe command and its output, or the cited document>\n'),
    'each defect is a block with debug\'s file and What lines, and an Evidence line');
  ok(!verifyText.includes('one line per defect'), 'and the one-line shape is gone');
  ok(/A candidate that mixes a defect with a separable enhancement keeps its enhancement\n\s+half/.test(verifyText), 'and rule 4 keeps the enhancement half of a mixed candidate');
}

section('the work-size field is named size in the verdict schema, the prompts and the kept rows, and effort is gone');
{
  const { calls, out, prompt } = await runEngine(ENGINE, {
    args: { ...baseArgs, lenses: ['efficiency'] },
    respond: { find: FOUND, verify: verifiedWith(() => [verdict('efficiency-1')]) },
  });
  const item = calls.find((c) => c.label.startsWith('verify')).opts.schema.properties.verdicts.items;
  ok(item.required.includes('size') && 'size' in item.properties, 'the verdict schema requires size');
  ok(!item.required.includes('effort') && !('effort' in item.properties), 'and holds no effort field');
  ok(prompt('find').includes('- size: <trivial | small | medium | large>'), 'the candidates template holds a size line');
  const v = prompt('verify');
  ok(v.includes('- size: <your confirmed size>'), 'the proposal template holds a size line');
  ok(!/\beffort\b/i.test(v), 'and the verify prompt names no effort');
  eq(out.lenses[0].kept[0]?.size, 'small', 'the kept row carries the verdict size');
}

section('the ROADMAP trigger is a contract change across files, not a file count');
{
  const { prompt } = await runEngine(ENGINE, {
    args: { ...baseArgs, lenses: ['efficiency'] },
    respond: { find: FOUND, verify: VERIFIED },
  });
  const verifyText = prompt('verify');
  ok(/size == large OR the change alters a contract across files/.test(verifyText), 'the ROADMAP line names a contract change');
  ok(/A doc-only edit across many files is not a contract change and\n\s+does not trigger ROADMAP\./.test(verifyText), 'and excludes a doc-only edit');
  ok(!/touches many files\/contracts at once/.test(verifyText), 'the file-count trigger is gone');
}

section('the triage doc template holds no em dash in its Rejected format or its note line');
{
  const { prompt } = await runEngine(ENGINE, {
    args: { ...baseArgs, lenses: ['efficiency'] },
    respond: { find: FOUND, verify: VERIFIED },
  });
  const verifyText = prompt('verify');
  const noteLine = verifyText.split('\n').find((l) => l.startsWith('note: ')) || '';
  ok(/\(one line each: `<title>: <why, with the file:line it rests on>`\. Write this section only when it has a line\.\)/.test(verifyText), 'the Rejected format reads <title>: <why, with the file:line it rests on>');
  ok(verifyText.replace(/\s+/g, ' ').includes('then the Rejected section when it has a line.'),
    'an empty Rejected section is left out, in the nothing-survived case too');
  ok(noteLine.length > 0 && !/[—;]/.test(noteLine), `the note line holds no em dash and no semicolon (got "${noteLine}")`);
}

section('the verifier records a cost it cannot substantiate as UNPROVEN, apart from a refuted one');
{
  const { prompt } = await runEngine(ENGINE, {
    args: { ...baseArgs, lenses: ['efficiency'] },
    respond: { find: FOUND, verify: VERIFIED },
  });
  const flatVerify = prompt('verify').replace(/\s+/g, ' ');
  ok(flatVerify.includes('A cost the code refutes is NOT REAL: cite the code that refutes it.'), 'rule 2 cites the code that refutes a cost');
  ok(flatVerify.includes('A cost you cannot substantiate is UNPROVEN: its Rejected line starts `UNPROVEN:` and names the evidence that would substantiate it.'),
    'rule 2 records an unsubstantiated cost as UNPROVEN with the evidence that would substantiate it');
}

section('a submitted candidate with no verdict is counted and named, never silently dropped');
{
  const { out, logs } = await runEngine(ENGINE, {
    args: { ...baseArgs, lenses: ['efficiency'] },
    respond: { find: foundN(2), verify: verifiedWith(() => [verdict('efficiency-1')]) },
  });
  eq(out.lenses[0].counts.unjudged, 1, 'the lens counts the unjudged candidate');
  eq(out.summary.unjudged, 1, 'and so does the summary');
  ok(logs.some((l) => /efficiency: the verifier returned no usable verdict for efficiency-2 — they are in no count/.test(l)), 'the log names it');
  ok(out.nextStep.includes('They hold 1 ADOPT, 0 ROADMAP and 0 NEEDS_USER item(s) across 1 lens(es).'), 'nextStep states the counts');
  ok(out.nextStep.includes('The verifier returned no usable verdict for 1 candidate(s) (summary.unjudged), so they are in no count: check them in E:/r/runs/t/proposals/efficiency.md before triage.'),
    'and names the unjudged count and the lens file that holds it');
  ok(out.nextStep.includes('\n3. The verifier returned no usable verdict for 1 candidate(s)') && out.nextStep.includes('\n4. Triage with the user.'),
    'the unjudged check is the step before triage');
}

section('a verdict whose flags and decision contradict each other is in no count, and its candidate is unjudged');
// The proposal file may hold either half, so counting it as kept or as rejected may both be wrong.
{
  const verdictRun = (extra) => runEngine(ENGINE, {
    args: { ...baseArgs, lenses: ['efficiency'] },
    respond: { find: foundN(2), verify: verifiedWith(() => [verdict('efficiency-1'), verdict('efficiency-2', extra)]) },
  });
  const ROWS = [
    ['is_real false', { is_real: false }],
    ['is_defect true', { is_defect: true }],
    ['too_risky true', { too_risky: true }],
    ['an impact below the moderate floor', { impact: 'marginal' }],
    ['is_real false', { is_real: false, decision: 'ROADMAP' }],
    ['is_real false', { is_real: false, decision: 'NEEDS_USER' }],
  ];
  for (const [says, extra] of ROWS) {
    const name = JSON.stringify(extra);
    const { out, logs } = await verdictRun(extra);
    const { summary } = out;
    eq([summary.adopt, summary.roadmap, summary.needsUser, summary.rejected, summary.defects, summary.tooRisky, summary.unjudged].join(), '1,0,0,0,0,0,1', `${name}: only the sound verdict is counted, and the other is unjudged`);
    eq(out.lenses[0].kept.map((k) => k.id).join(), 'efficiency-1', `${name}: and it is not kept`);
    ok(logs.some((l) => l.includes(`⚠ efficiency: the verifier's verdict for efficiency-2 returned ${says} with a decision other than REJECT, which contradicts itself`) && l.includes('proposals/efficiency.md')),
      `${name}: the log names the candidate, the contradiction and the file`);
    ok(!logs.some((l) => l.includes('unknown or duplicate candidate_id')), `${name}: and does not call it a stray id`);
    ok(out.nextStep.includes('The verifier returned no usable verdict for 1 candidate(s) (summary.unjudged)'), `${name}: nextStep sends the operator to the file`);
  }

  for (const [name, extra, counts] of [
    ['a rejected defect', { is_defect: true, decision: 'REJECT' }, '1,1,1,0'],
    ['a rejected below-floor candidate', { impact: 'marginal', decision: 'REJECT' }, '1,1,0,0'],
    ['a kept candidate with a split defect half', { is_defect: false, defect_split: true }, '2,0,1,0'],
    ['a kept candidate at the floor', { impact: 'moderate' }, '2,0,0,0'],
  ]) {
    const { out: { summary }, logs } = await verdictRun(extra);
    eq([summary.adopt, summary.rejected, summary.defects, summary.unjudged].join(), counts, `${name} is counted`);
    ok(!logs.some((l) => l.includes('contradicts itself')), `${name} draws no warning`);
  }

  // A second verdict on the same candidate cannot settle which half the proposal file holds.
  const { out: again } = await runEngine(ENGINE, {
    args: { ...baseArgs, lenses: ['efficiency'] },
    respond: { find: FOUND, verify: verifiedWith(() => [verdict('efficiency-1', { is_real: false }), verdict('efficiency-1')]) },
  });
  eq([again.summary.adopt, again.summary.unjudged].join(), '0,1', 'a repeated verdict after a contradicted one leaves the candidate unjudged');

  // The floor is a run value, so the rule follows minImpact.
  const { out: lowFloor } = await runEngine(ENGINE, {
    args: { ...baseArgs, lenses: ['efficiency'], minImpact: 'marginal' },
    respond: { find: FOUND, verify: verifiedWith(() => [verdict('efficiency-1', { impact: 'marginal' })]) },
  });
  eq(lowFloor.summary.adopt, 1, 'a marginal ADOPT is sound when the floor is marginal');
}

section('a real candidate below the impact floor keeps is_real=true, and its impact score rejects it');
// is_real=false is reserved for an unreal candidate. Telling the verifier to set it for a real but marginal
// one gave the same candidate two contradictory values.
{
  const { prompt, calls } = await runEngine(ENGINE, {
    args: { ...baseArgs, lenses: ['efficiency'] },
    respond: { find: FOUND, verify: VERIFIED },
  });
  const verifyPrompt = prompt('verify');
  const isRealDesc = calls.find((c) => c.label.startsWith('verify')).opts.schema.properties.verdicts.items.properties.is_real.description;
  ok(!/impact floor once YOU have scored it honestly/.test(verifyPrompt), 'the taste rule no longer sweeps in below-floor candidates');
  ok(/below the moderate floor keeps is_real=true/.test(verifyPrompt), 'the prompt says a below-floor survivor keeps is_real=true');
  ok(/below the impact floor stays true/.test(isRealDesc), 'the is_real schema description names the floor case');
}

section('the verdict schema holds decisions only, and the prompt points every note at the file');
// The verifier writes its rejection notes, options and recommendation into the proposal file first, so a schema copy is read by nothing.
{
  const { calls, prompt } = await runEngine(ENGINE, {
    args: { ...baseArgs, lenses: ['efficiency'] },
    respond: { find: FOUND, verify: VERIFIED },
  });
  const verdictProps = calls.find((c) => c.label.startsWith('verify')).opts.schema.properties.verdicts.items.properties;
  const v = prompt('verify');
  for (const field of ['rationale', 'options', 'recommendation']) ok(!(field in verdictProps), `the verdict items have no ${field}`);
  ok(!v.includes('options + recommendation'), 'the verify prompt names no options + recommendation pair');
  ok(/-> REJECT \(one line under `## Rejected`,\s+or one block under `## Defects to route` for an is_defect candidate\)/.test(v),
    'the REJECT routing line names the section its entry goes under');
}

section('a run where every lens failed says NOTHING was audited, never presents proposals');
{
  const { out } = await runEngine(ENGINE, { args: baseArgs, respond: { find: null } });
  eq(JSON.stringify(out.failed), JSON.stringify([{ id: 'efficiency', stage: 'find' }, { id: 'simplification', stage: 'find' }]),
    'every lens failed at the find stage');
  ok(/^1\. NOTHING was audited: every lens failed: efficiency \(find\), simplification \(find\)\./.test(out.nextStep),
    'nextStep says nothing was audited and names each lens with its stage');
  ok(out.nextStep.endsWith(`\n2. Re-run those lenses with the same runId and a newly reserved launchDir in place of E:/r/runs/t/launch-1. To relaunch, ${LAUNCH}.${ENHANCE_GUIDE_POINTER}`),
    'and numbers the re-run as its second step with the notification-turn launch path, then ends on the guide checklist by its heading');
  ok(!/PRESENT them/.test(out.nextStep), 'and never says to present proposals');
}

await pinRoleMaps({
  engine: ENGINE, name: 'enhance', defaults: { find: 'opus', verify: 'opus' },
  runs: [{ args: baseArgs, respond: { find: FOUND, verify: VERIFIED }, labels: { find: 'find', verify: 'verify' } }],
});

// A relaunch with the same runId finds the earlier launch's proposal files, and the Write tool refuses to overwrite one the
// agent has not read. A launch folder holds a candidates file only from an interrupted attempt of the same launch.
section("every prompt that writes a file says when the file may already exist and to Read it first, and a rejected write is not a write");
{
  const found = await runEngine(ENGINE, { args: { ...baseArgs, lenses: ['efficiency'] }, respond: { find: { candidate_ids: [], wrote_candidates: false, wrote_clean_marker: true } } });
  const verified = await runEngine(ENGINE, { args: baseArgs, respond: { find: FOUND, verify: VERIFIED } });
  const LAUNCH_NOTE = 'The file exists before you write it only when an interrupted attempt of this launch left it, so Read it first, if it exists, and then replace its entire content.';
  // [the stateDir note's count, the launch folder note's count] in each prompt
  const sites = (finder, verifier) => [
    ["the finder's candidates file and clean-lens marker", found.prompt('find'), finder, 1],
    ["the verifier's proposal files", verified.prompt('verify'), verifier, 1],
  ];
  pinWriteNotes(sites(1, 1));
  pinWriteNotes(sites(1, 0), LAUNCH_NOTE);
  pinFileWriteNote(sites(1, 1), false);
}
