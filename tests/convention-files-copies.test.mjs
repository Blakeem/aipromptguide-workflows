// audit.mjs and develop-cycle.mjs each hold a copy of conventionFilesOf. refine-cycle.mjs is built from source
// and imports it from workflows/shared/convention-files.mjs, which shared-units.test.mjs covers. A copy that
// drifts would accept or resolve a conventionFiles path that another engine rejects. The module's function is
// compared with audit's byte for byte. It takes the repo as a `repo` parameter, so that parameter and its
// `${repo}/` read are first renamed to audit's REPO. When audit is converted while develop holds a copy, the
// read of audit's copy fails, so compare develop's copy with the module instead. Delete the module comparison
// when the last hand-written copy is converted.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT, section, ok } from './harness.mjs';

const REFERENCE = 'workflows/audit/audit.mjs';
const COPIES = ['workflows/refine/refine-cycle.mjs', 'workflows/develop/develop-cycle.mjs'];
const MODULE = 'workflows/shared/convention-files.mjs';

/** The conventionFilesOf function of one engine's source, or null when it lacks one. */
const helperOf = (src) => src.match(/^const conventionFilesOf = [\s\S]*?\n\};\n/m)?.[0] ?? null;
/** The module's conventionFilesOf in audit's form: `export ` removed, and its `repo` parameter renamed to REPO. */
const moduleHelperOf = (src) => helperOf(src.replace(/^export /gm, ''))?.replace('(value, repo)', '(value)').replace('${repo}/', '${REPO}/') ?? null;
const sourceOf = (rel) => readFileSync(join(REPO_ROOT, rel), 'utf8');
// dwfb writes every import binding of the entry on one line, so the binding may sit anywhere on it.
const importsHelper = (src) => /\bconst \{[^}]*\bconventionFilesOf\b[^}]*\} = __dwfb_/.test(src);

section('every copy of conventionFilesOf matches audit\'s, byte for byte');
{
  const reference = helperOf(sourceOf(REFERENCE));
  ok(reference !== null, `${REFERENCE} holds conventionFilesOf`);
  for (const rel of COPIES.filter((each) => !importsHelper(sourceOf(each)))) ok(helperOf(sourceOf(rel)) === reference, `${rel} holds ${REFERENCE}'s conventionFilesOf`);
}

section('a copy that differs in one word is caught');
// Proves the comparison above can fail.
{
  const src = sourceOf(REFERENCE);
  const mutated = src.replace('each absolute or relative to target.repo', 'each absolute');
  ok(mutated !== src, 'the mutation changed the source');
  ok(helperOf(mutated) !== helperOf(src), 'a copy with a changed message differs from the reference');
}

section(`${MODULE} holds audit's conventionFilesOf, byte for byte`);
{
  const module = moduleHelperOf(sourceOf(MODULE));
  ok(module !== null && module === helperOf(sourceOf(REFERENCE)), `${MODULE} holds ${REFERENCE}'s conventionFilesOf`);
}

section('a module that differs in one word is caught');
// Proves the module comparison above can fail.
{
  const reference = helperOf(sourceOf(REFERENCE));
  const src = sourceOf(MODULE);
  const mutations = [
    ['message', src.replace('each absolute or relative to target.repo', 'each absolute')],
    ['path rule', src.replace('/^([a-zA-Z]:)?\\//', '/^\\//')],
    ['blank-path check', src.replace(' && p.trim()', '')],
  ];
  for (const [part, mutated] of mutations) {
    ok(mutated !== src, `the module mutation for its ${part} changed the source`);
    ok(moduleHelperOf(mutated) !== reference, `a module with a changed ${part} differs from ${REFERENCE}'s`);
  }
}

section('the skip reads an import binding of a built script, and no copy');
{
  ok(importsHelper('const { a } = __dwfb_x; const { norm, conventionFilesOf } = __dwfb_y;'), 'a binding after another on its line is read');
  ok(!importsHelper(sourceOf(REFERENCE)), `${REFERENCE}, which holds a copy, is not skipped`);
}
