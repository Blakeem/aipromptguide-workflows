// Flow-map scenarios for audit's defects kind, the READ-ONLY FAN-OUT shape (finder → CONDITIONAL verifier).
// Contract + every derivation rule: the header of ../gen-flows.mjs. Regenerate with
// `node tools/gen-flows.mjs audit-defects`; `--check` fails the gate while FLOW-defects.md is stale.
//
// The defects kind's fix loop is develop's fix mode, drawn in workflows/develop/FLOW.md, so this map covers
// the review pass alone. The enhancements kind has its own map, FLOW-enhancements.md, from
// audit-enhancements.flow.mjs. Role and throw coverage of audit.mjs is the union of both specs.
//
// The shape this table exists to draw: a CLEAN unit NEVER reaches the verifier — its reviewer writes the
// marker itself and stage 1 returns without spawning anything. So "clean unit" and "unit with findings"
// are ONE scenario; that pairing is what puts both the review → terminal edge and the
// review → verify → terminal chain in the same graph. The engine returns no `status`, so every
// non-throwing scenario declares its `terminal` (gen-flows' TERMINAL IDENTITY rule 2).

const base = {
  runId: 'flow',
  root: 'E:/flow',
  launchDir: 'E:/flow/runs/flow/launch-1',
  target: { repo: 'E:/repo', lang: 'JavaScript', framework: 'none' },
  conventions: 'zero dependencies; LF only',
  conventionFiles: ['CLAUDE.md'],
};

const unit = (id, extra = {}) => ({ id, hash: `hash-${id}`, files: [{ path: `src/${id}.js`, loc: 120 }], ...extra });
// Two lenses over the SAME files — the array form, one reviewer per lens behind ONE verifier.
const LENSES = [
  { id: 'destructive', mandate: 'auditing DESTRUCTIVE behavior' },
  { id: 'data-loss', mandate: 'auditing DATA LOSS' },
];

// A reviewer returns counts only: its findings travel to the verifier in its review file.
const FOUND = { finding_count: 1, wrote_file: true, wrote_clean_marker: false, relayed_request: false };
const CLEAN = { finding_count: 0, wrote_file: false, wrote_clean_marker: true, relayed_request: false };

// Verdicts are keyed back to the ids the ENGINE minted (`<unitSlug(unit)>-<suffix>`), derived from the label
// rather than hard-coded: an unknown id is dropped by the engine's own guard, so hard-coding one would
// quietly stop exercising the return-building code the trace runs through. A multi-lens unit's suffixes
// carry each lens's letter tag.
const verifier = (suffixes) => (label) => ({
  wrote_file: true,
  verdicts: suffixes.map((suffix) => ({
    finding_id: `${label.replace(/^verify:/, '')}-${suffix}`,
    file: 'src/u1.js',
    is_real: true,
    severity: 'high',
    decision: 'ACTIONABLE',
    matrix: { clarity: 'clear', size: 'small', blast_radius: 'local', scope: 'in-scope', architectural: false },
  })),
});

export default {
  engine: 'workflows/audit/audit.mjs',
  out: 'workflows/audit/FLOW-defects.md',
  title: 'audit (kind defects)',
  coverageNote: 'audit.mjs also runs the enhancements kind, drawn in FLOW-enhancements.md, so the roles and throw sites only that kind reaches are listed uncovered here. The suite checks coverage over both maps.',
  scenarios: [
    {
      // THE conditional-second-stage proof, and why both units live in one scenario: u1 is clean (its
      // reviewer writes the marker when `cleanEligible` holds, and stage 2 skips the verifier), u2 has a
      // finding and reaches the verifier. Two paths out of one `review` node.
      name: 'a clean unit beside one with findings',
      when: 'one unit is clean, the other has findings',
      args: { ...base, units: [unit('u1'), unit('u2')] },
      respond: { 'review:u1': CLEAN, review: FOUND, verify: verifier(['1']) },
      terminal: 'inventory written (the clean unit never reached verify)',
    },
    {
      // A dead reviewer pushes `{ id: <unit id>, stage: 'review', lens }` to `failed` (the `failed.push` in the
      // `!rev` branch), its unit gets no marker (`lensDied` skips the `marker: false` push) and is excluded
      // from `unitsReviewed`. No extra agent spawns, so this declared terminal is the only place the map
      // can separate it from a clean unit.
      name: 'a dead reviewer beside a clean one',
      when: 'a reviewer dies (its unit is reported in failed, unmarked)',
      args: { ...base, units: [unit('u1'), unit('u2')] },
      respond: { 'review:u1': null, review: CLEAN },
      terminal: 'no inventory (a reviewer died: unit reported in failed, re-review it)',
    },
    {
      // Findings the reviewer did not confirm on file count like a dead lens: `failed` names the lens with the
      // count and attestation it returned, and no verifier is handed a path that may hold nothing or the text an interrupted attempt of this launch left.
      name: 'a reviewer whose findings are on no confirmed file',
      when: 'a reviewer reports findings but did not confirm writing its review file',
      args: { ...base, units: [unit('u1')] },
      respond: { review: { finding_count: 1, wrote_file: false, wrote_clean_marker: false, relayed_request: false } },
      terminal: 'no inventory (the findings are on no confirmed file: unit reported in failed, re-review it)',
    },
    {
      // 2 units x 2 lenses = 4 calls in ONE pipeline stage (the defects kind runs the lens loop INSIDE the
      // per-unit stage): two CONCURRENT lanes, each running its lenses SEQUENTIALLY. Expected rendering is one
      // `review` node annotated concurrent, plus a SELF-LOOP for the next lens — and no review → review
      // edge attributable to the differing unit id, which `group.item` is what rules out.
      name: 'two lenses per unit',
      when: 'each unit is swept once per lens',
      args: { ...base, units: [unit('u1', { lens: LENSES }), unit('u2', { lens: LENSES })] },
      respond: { review: FOUND, verify: verifier(['a1', 'b1']) },
      terminal: 'inventory written (both lenses merged behind one verifier)',
    },

    // ---- the defects kind's throw sites and the kind guard, in the order the engine checks them ------
    // The guard on the parse itself. `args` reaches an engine verbatim from the Workflow tool, so a
    // hand-built payload with a missing `}` arrives as an unparseable STRING rather than an object.
    { name: 'malformed args JSON', when: 'args is a string that is not valid JSON', args: '{broken' },
    { name: 'unknown kind', when: 'args.kind is outside defects | enhancements', args: { ...base, kind: 'other', units: [unit('u1')] } },
    // A kind-less payload runs the defects kind, so an arg only the enhancements kind reads names a payload built for it.
    { name: 'an enhancements arg with no kind', when: 'a payload with no kind holds an arg only the enhancements kind reads', args: { ...base, scope: ['src/'], units: [unit('u1')] } },
    { name: 'no runId', when: 'args carry no runId', args: {} },
    { name: 'no root', when: 'args.root is missing', args: { runId: 'flow' } },
    { name: 'no target repo', when: 'args.target.repo is missing', args: { runId: 'flow', root: 'E:/flow' } },
    { name: 'unknown severity floor', when: 'args.reviewSeverity is not a known severity', args: { ...base, reviewSeverity: 'Medium', units: [unit('u1')] } },
    // A coerced policy would silently widen or narrow the scope of every Fix line.
    { name: 'unknown change policy', when: 'args.changePolicy is outside focused | proactive', args: { ...base, changePolicy: 'lenient', units: [unit('u1')] } },
    // A role map that coerced would send an agent to an unintended model or effort without a word in any log line.
    { name: 'models is not an object', when: 'models is an array in place of an object', args: { ...base, models: ['opus'] } },
    { name: 'models names an unknown role', when: 'models carries a key outside review | verify', args: { ...base, models: { planner: 'opus' } } },
    { name: 'models names an unknown model', when: 'models maps a role to a model outside opus | sonnet | haiku | fable', args: { ...base, models: { review: 'gpt' } } },
    { name: 'efforts names an unknown level', when: 'efforts maps a role to a level outside low | medium | high | xhigh | max', args: { ...base, efforts: { review: 'ultra' } } },
    { name: 'agentTypes names an unknown role', when: 'agentTypes is not an object, carries a key outside review | verify, or maps one to a blank name', args: { ...base, agentTypes: { planner: 'my-planner' } } },
    { name: 'notes missing a path', when: 'notes lacks dir or survey, or names a relative path', args: { ...base, notes: { dir: 'E:/flow/notes' } } },
    // Each launch writes its review files in its own launch folder, so a launch without one, or with a folder
    // outside the stateDir, would write where another launch did.
    { name: 'no launch folder', when: 'args.launchDir is missing or blank', args: { ...base, launchDir: undefined, units: [unit('u1')] } },
    { name: 'launch folder outside the stateDir', when: 'args.launchDir is not a launch-<n> folder directly inside the stateDir', args: { ...base, launchDir: 'E:/flow/runs/other/launch-1', units: [unit('u1')] } },
    // A coerced path list would hand every agent a file that is not there, or none of the project's rules.
    { name: 'conventionFiles is not a path list', when: 'args.conventionFiles is not an array of non-empty paths', args: { ...base, conventionFiles: 'CLAUDE.md', units: [unit('u1')] } },
    { name: 'notes folder inside the repo', when: 'notes.dir lies inside target.repo', args: { ...base, notes: { dir: 'E:/repo/notes', survey: 'E:/aipg/tools/EXIT-SURVEY.md' } } },
    { name: 'no units', when: 'args.units is empty', args: { ...base, units: [] } },
    // Every arg value check shares one throw site, so one scenario covers it. A value the engine dropped or resolved elsewhere in its place would end in an ordinary result.
    { name: 'a unit with no readable file list', when: 'args.root, target, gates, conventions, a unit or a lens is not of the form the engine reads, such as a relative repo, a unit whose files are path strings or a lens passed as a string', args: { ...base, units: [unit('u1', { files: ['src/u1.js'] })] } },
    { name: 'issue-file collision', when: 'two unit ids map to one issue file', args: { ...base, units: [unit('src/foo-bar'), unit('src/foo_bar')] } },
    { name: 'plan-id collision', when: 'two unit ids map to one plan id', args: { ...base, units: [unit('src/a'), unit('src/a/')] } },
    // A run launched inside a user turn relays that message to every agent, and the first agent says so.
    { name: 'a user request is relayed', when: 'a reviewer reports a user request relayed into its context, so no verifier runs', args: { ...base, units: [unit('u1'), unit('u2')] }, respond: { review: { ...FOUND, relayed_request: true }, verify: verifier(['1']) } },
  ],
};
