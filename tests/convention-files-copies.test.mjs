// audit.mjs and develop-cycle.mjs each hold a copy of conventionFilesOf. refine-cycle.mjs is built from source
// and imports it from workflows/shared/convention-files.mjs, which shared-units.test.mjs covers. A copy that
// drifts would accept or resolve a conventionFiles path that another engine rejects.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT, section, ok } from './harness.mjs';

const REFERENCE = 'workflows/audit/audit.mjs';
const COPIES = ['workflows/refine/refine-cycle.mjs', 'workflows/develop/develop-cycle.mjs'];

/** The conventionFilesOf function of one engine's source, or null when it lacks one. */
const helperOf = (src) => src.match(/^const conventionFilesOf = [\s\S]*?\n\};\n/m)?.[0] ?? null;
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

section('the skip reads an import binding of a built script, and no copy');
{
  ok(importsHelper('const { a } = __dwfb_x; const { norm, conventionFilesOf } = __dwfb_y;'), 'a binding after another on its line is read');
  ok(!importsHelper(sourceOf(REFERENCE)), `${REFERENCE}, which holds a copy, is not skipped`);
}
