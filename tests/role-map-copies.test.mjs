// Each hand-written engine, audit and develop, holds its own copy of develop's roleMap and agentTypeMap
// functions and its two value sets. refine-cycle.mjs, decide-cycle.mjs, investigate-cycle.mjs,
// brainstorm-cycle.mjs and docs-cycle.mjs are built from source and import them from
// workflows/shared/role-maps.mjs, which shared-units.test.mjs covers. A copy that drifts would accept a
// model, effort or agent type key that develop rejects, or the reverse. The module's four parts, with the
// `export ` prefix removed, are compared with develop's byte for byte. Its roleMap takes the role keys as a
// `keys` parameter, so that parameter and each `keys.` read are first renamed to develop's ROLE_KEYS. When
// develop is converted while another engine holds a copy, the read of develop's parts fails, so compare each
// remaining copy with the module instead. Delete the module comparison when the last hand-written copy is
// converted.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ENGINES, REPO_ROOT, section, ok } from './harness.mjs';

const DEVELOP = ENGINES[0];
const MODULE = 'workflows/shared/role-maps.mjs';

/** The roleMap and agentTypeMap functions and the two value-set lines of one engine's source, or null for a part it lacks. */
function rolePartsOf(src) {
  const fn = src.match(/^const roleMap = [\s\S]*?\n\};\n/m);
  const types = src.match(/^const agentTypeMap = [\s\S]*?\n\};\n/m);
  const models = src.match(/^const VALID_MODELS = .*$/m);
  const efforts = src.match(/^const VALID_EFFORTS = .*$/m);
  return { roleMap: fn?.[0] ?? null, agentTypeMap: types?.[0] ?? null, VALID_MODELS: models?.[0] ?? null, VALID_EFFORTS: efforts?.[0] ?? null };
}
const sourceOf = (rel) => readFileSync(join(REPO_ROOT, rel), 'utf8');
/** The module's parts in develop's form: `export ` removed, and roleMap's `keys` parameter renamed to ROLE_KEYS. */
function modulePartsOf(src) {
  const parts = rolePartsOf(src.replace(/^export /gm, ''));
  const roleMap = parts.roleMap?.replace('(keys, name, value, legal)', '(name, value, legal)').replaceAll('keys.', 'ROLE_KEYS.') ?? null;
  return { ...parts, roleMap };
}
// dwfb writes every import binding of the entry on one line, so the binding may sit anywhere on it.
const importsRoleMap = (src) => /\bconst \{[^}]*\broleMap\b[^}]*\} = __dwfb_/.test(src);

section('every engine holds develop\'s roleMap and agentTypeMap functions and value sets, byte for byte');
{
  const reference = rolePartsOf(sourceOf(DEVELOP));
  for (const [part, text] of Object.entries(reference)) ok(text !== null, `develop holds ${part}`);
  for (const rel of ENGINES.slice(1)) {
    if (importsRoleMap(sourceOf(rel))) continue;
    const copy = rolePartsOf(sourceOf(rel));
    for (const part of Object.keys(reference)) ok(copy[part] === reference[part], `${rel} holds develop's ${part}`);
  }
}

section('the skip reads an import binding of a built script, and no copy');
{
  ok(importsRoleMap('const { a } = __dwfb_x; const { VALID_MODELS, roleMap, agentTypeMap } = __dwfb_y;'), 'a binding after another on its line is read');
  ok(!importsRoleMap(sourceOf(DEVELOP)), 'develop, which holds a copy, is not skipped');
}

section('a copy that differs from develop in one word is caught');
// Proves the comparison above can fail: each mutated copy of develop's source must differ from develop's parts.
{
  const reference = rolePartsOf(sourceOf(DEVELOP));
  const src = sourceOf(DEVELOP);
  const mutations = [
    ['roleMap', src.replace('Unknown role key in a role map', 'Unknown role key')],
    ['roleMap', src.replace('ROLE_KEYS.includes(role)', 'role in M')],
    ['agentTypeMap', src.replace('!keys.includes(role) || ', '')],
    ['VALID_MODELS', src.replace("'fable'", "'gpt'")],
    ['VALID_EFFORTS', src.replace("'xhigh', ", '')],
  ];
  for (const [part, mutated] of mutations) {
    ok(mutated !== src, `the mutation for ${part} changed the source`);
    ok(rolePartsOf(mutated)[part] !== reference[part], `a copy with a changed ${part} differs from develop's`);
  }
}

section(`${MODULE} holds develop's roleMap and agentTypeMap functions and value sets, byte for byte`);
{
  const reference = rolePartsOf(sourceOf(DEVELOP));
  const module = modulePartsOf(sourceOf(MODULE));
  for (const part of Object.keys(reference)) ok(module[part] !== null && module[part] === reference[part], `${MODULE} holds develop's ${part}`);
}

section('a module that differs from develop in one word is caught');
// Proves the module comparison above can fail.
{
  const reference = rolePartsOf(sourceOf(DEVELOP));
  const src = sourceOf(MODULE);
  const mutations = [
    ['roleMap', src.replace('Unknown role key in a role map', 'Unknown role key')],
    // agentTypeMap holds this line too, and replace changes roleMap's, which comes first in the module.
    ['roleMap', src.replace('return Object.fromEntries(entries);', 'return value;')],
    ['agentTypeMap', src.replace('!keys.includes(role) || ', '')],
    ['VALID_MODELS', src.replace("'fable'", "'gpt'")],
    ['VALID_EFFORTS', src.replace("'xhigh', ", '')],
  ];
  for (const [part, mutated] of mutations) {
    ok(mutated !== src, `the module mutation for ${part} changed the source`);
    ok(modulePartsOf(mutated)[part] !== reference[part], `a module with a changed ${part} differs from develop's`);
  }
}
