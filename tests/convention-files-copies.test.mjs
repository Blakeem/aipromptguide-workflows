// develop-cycle.mjs, the one hand-written engine, holds a copy of conventionFilesOf. refine-cycle.mjs and
// audit.mjs are built from source and import it from workflows/shared/convention-files.mjs, which
// shared-units.test.mjs covers. A copy that drifts would accept or resolve a conventionFiles path that another
// engine rejects. Develop's copy is compared with the module's function byte for byte. The module takes the
// repo as a `repo` parameter, so that parameter and its `${repo}/` read are first renamed to develop's REPO.
// Delete this file when develop is converted.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';

const MODULE = 'workflows/shared/convention-files.mjs';
const DEVELOP = 'workflows/develop/develop-cycle.mjs';
const AUDIT = 'workflows/audit/audit.mjs';
const ENGINES = ['workflows/refine/refine-cycle.mjs', AUDIT, DEVELOP];

/** The conventionFilesOf function of one engine's source, or null when it lacks one. */
const helperOf = (src) => src.match(/^const conventionFilesOf = [\s\S]*?\n\};\n/m)?.[0] ?? null;
/** The module's conventionFilesOf in develop's form: `export ` removed, and its `repo` parameter renamed to REPO. */
const moduleHelperOf = (src) => helperOf(src.replace(/^export /gm, ''))?.replace('(value, repo)', '(value)').replace('${repo}/', '${REPO}/') ?? null;
const sourceOf = (rel) => readFileSync(join(REPO_ROOT, rel), 'utf8');
// dwfb writes every import binding of the entry on one line, so the binding may sit anywhere on it.
const importsHelper = (src) => /\bconst \{[^}]*\bconventionFilesOf\b[^}]*\} = __dwfb_/.test(src);

section('every copy of conventionFilesOf matches the module\'s, byte for byte');
{
  const reference = moduleHelperOf(sourceOf(MODULE));
  ok(reference !== null, `${MODULE} holds conventionFilesOf`);
  const copies = ENGINES.filter((each) => !importsHelper(sourceOf(each)));
  eq(copies.join(), DEVELOP, 'develop alone holds a copy, and each other engine imports the module');
  for (const rel of copies) ok(helperOf(sourceOf(rel)) === reference, `${rel} holds ${MODULE}'s conventionFilesOf`);
}

section('a copy that differs in one word is caught');
// Proves the comparison above can fail.
{
  const reference = moduleHelperOf(sourceOf(MODULE));
  const src = sourceOf(DEVELOP);
  const mutated = src.replace('each absolute or relative to target.repo', 'each absolute');
  ok(mutated !== src, 'the mutation changed the source');
  ok(helperOf(mutated) !== null && helperOf(mutated) !== reference, 'a copy with a changed message differs from the module');
}

section('a module that differs in one word is caught');
// Proves the comparison above can fail from the module's side.
{
  const copy = helperOf(sourceOf(DEVELOP));
  const src = sourceOf(MODULE);
  const mutations = [
    ['message', src.replace('each absolute or relative to target.repo', 'each absolute')],
    ['path rule', src.replace('/^([a-zA-Z]:)?\\//', '/^\\//')],
    ['blank-path check', src.replace(' && p.trim()', '')],
  ];
  for (const [part, mutated] of mutations) {
    ok(mutated !== src, `the module mutation for its ${part} changed the source`);
    ok(moduleHelperOf(mutated) !== copy, `a module with a changed ${part} differs from ${DEVELOP}'s copy`);
  }
}

section('the skip reads an import binding of a built script, and no copy');
{
  ok(importsHelper('const { a } = __dwfb_x; const { norm, conventionFilesOf } = __dwfb_y;'), 'a binding after another on its line is read');
  ok(importsHelper(sourceOf(AUDIT)), `${AUDIT}, a built script that imports the module, is skipped`);
  ok(!importsHelper(sourceOf(DEVELOP)), `${DEVELOP}, which holds a copy, is not skipped`);
}
