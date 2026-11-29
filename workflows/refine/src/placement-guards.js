// Placement guard, ported from the build engines (#3). Run-state and the plan file must both live OUTSIDE
// the target repo: develop-cycle's blind quality reviewer runs against that repo's tree later, and either
// one inside it is a route to the spec. WARN rather than throw, matching the build engines' precedent - a
// mid-flight throw strands a run the operator may still want, and the loud line names the correction.
if (insideRepo(STATE_DIR)) {
  log(`⚠ run-state (${STATE_DIR}) is INSIDE the target repo - the critique files quote plan content, and develop-cycle's blind quality reviewer could reach them through the repo tree. Point args.root back at your run-state base - the checkout, or the plugin data dir the skill resolved - never the plugin install dir (see CLAUDE.md).`);
}
if (insideRepo(PLAN_PATH)) {
  log(`⚠ plan file (${PLAN_PATH}) resolves inside the target repo - that puts the SPEC where a blind reviewer can read it straight out of the repo tree, and where the diff/park machinery could sweep it. Move the plan under ${ROOT}/plans/ (any path outside ${REPO}) and pass THAT absolute path.`);
}
if (NOTES && insideRepo(NOTES.dir)) {
  throw new Error(`args.notes.dir is inside the target repo. Every agent appends its survey answers there, so the critic could read those files as part of the repo it checks the plan against, and a later develop run would see them in its unstaged diff. Got ${NOTES.dir}, inside ${REPO}. Pass a folder outside the target repo, such as <root>/runs/<runId>-notes.`);
}
