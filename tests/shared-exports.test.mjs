// dwfb keeps a module's export when its evaluation may have an effect, and keeps every name an import binds,
// so a built engine can carry shared code that nothing runs. Each finding below names such text, or a scope
// the check cannot read.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ENGINES, REPO_ROOT, maskNonCode, section, ok } from './harness.mjs';

const SCOPE_HEAD = /^const (__dwfb_\w+) = Object\.freeze\(Object\.defineProperty\(\(\(\) => \{.*$/gm;
const SCOPE_RETURN = /^return \{ __proto__: null(?:, (.*?))? \}; \}\)\(\), Symbol\.toStringTag, \{ value: 'Module' \}\)\);$/gm;
const NAMED_BINDING = /const \{ ([^}]*) \} = (__dwfb_\w+);/g;
const NAMESPACE_BINDING = /const ([\w$]+) = (__dwfb_\w+);/g;

/** A key of a returned object or a binding: `a`, `a: b`, `"a-b": b` or `["__proto__"]: b`, as [key, local]. */
function propertyOf(text) {
  const [key, local] = text.trim().split(/\s*:\s*/);
  return [key.replace(/^\[?"|"\]?$/g, ''), local ?? key];
}

/** The count of reads of a name in masked code, leaving out a property read after one dot and its declaration. */
function readsOf(code, name) {
  const word = name.replace(/\$/g, '\\$');
  const uses = code.match(new RegExp(`(?<![\\w$])(?<![^.]\\.)${word}(?![\\w$])`, 'g'))?.length ?? 0;
  const declarations = code.match(new RegExp(`(?:\\b(?:const|let|var|class)\\s+|\\bfunction\\s*\\*?\\s*)${word}(?![\\w$])`, 'g'))?.length ?? 0;
  return uses - declarations;
}

/** Each finding of one built script's text, as a line that names the scope or binding. */
function findingsOf(text) {
  const masked = maskNonCode(text);
  const heads = [...text.matchAll(SCOPE_HEAD)].map((m) => ({ id: m[1], start: m.index, bodyStart: m.index + m[0].length }));
  const returns = [...text.matchAll(SCOPE_RETURN)].map((m) => ({ keys: m[1] ? m[1].split(', ').map(propertyOf) : [], start: m.index, end: m.index + m[0].length }));
  const findings = [];
  if (text.includes('__dwfb_') && heads.length === 0) return ['finding 1: the script holds __dwfb_ text and no module scope'];

  const scopes = [];
  for (const [i, head] of heads.entries()) {
    const nextStart = heads[i + 1]?.start ?? text.length;
    const ret = returns.find((r) => r.start > head.start && r.start < nextStart);
    if (!ret) findings.push(`finding 2: ${head.id} has no object that its scope returns`);
    else scopes.push({ id: head.id, start: head.start, bodyStart: head.bodyStart, bodyEnd: ret.start, end: ret.end, keys: ret.keys });
  }
  for (const ret of returns) {
    if (!scopes.some((s) => s.bodyEnd === ret.start)) findings.push('finding 1: a scope return object belongs to no module scope head');
  }

  const scopeAt = (at) => scopes.find((s) => s.start <= at && at < s.end) ?? null;
  const bindings = [];
  for (const m of text.matchAll(NAMED_BINDING)) {
    for (const [imported, local] of m[1].split(',').map(propertyOf)) bindings.push({ module: m[2], imported, local, at: m.index, length: m[0].length });
  }
  for (const m of text.matchAll(NAMESPACE_BINDING)) bindings.push({ module: m[2], imported: null, local: m[1], at: m.index, length: m[0].length });

  for (const scope of scopes) {
    const body = masked.slice(scope.bodyStart, scope.bodyEnd);
    for (const [key, local] of scope.keys) {
      const named = bindings.some((b) => b.module === scope.id && (b.imported === null || b.imported === key));
      if (!named && readsOf(body, local) <= 0) findings.push(`finding 3: ${scope.id} returns ${key}, which no import binding names and no statement of its scope reads`);
    }
  }

  // The entry's code is the text outside every scope, with its binding statements blanked.
  const entryChars = masked.split('');
  for (const s of scopes) for (let k = s.start; k < s.end; k++) if (entryChars[k] !== '\n') entryChars[k] = ' ';
  for (const b of bindings) for (let k = b.at; k < b.at + b.length; k++) entryChars[k] = ' ';
  const entryCode = entryChars.join('');
  for (const b of bindings) {
    const home = scopeAt(b.at);
    const readers = home ? masked.slice(home.bodyStart, home.bodyEnd) : entryCode;
    if (readsOf(readers, b.local) <= 0) findings.push(`finding 4: the binding ${b.local} of ${b.module} is read by no statement`);
  }
  return findings;
}

const sourceOf = (rel) => readFileSync(join(REPO_ROOT, rel), 'utf8');
const BUILT = 'workflows/refine/refine-cycle.mjs';
// The script dwfb 0.0.11 builds from an entry that imports absUnder of a module that also exports norm, VALID, LIST and unusedCheck.
const PARTLY_IMPORTED = [
  "export const meta = { name: 'p1', description: 'A cluster file whose importer uses part of it' };",
  '// paths.mjs',
  'const __dwfb_paths_mjs_3b3d50d6 = Object.freeze(Object.defineProperty((() => {',
  'const norm = (p) => String(p);',
  'const absUnder = (root, p) => `${root}/${norm(p)}`;',
  "const VALID = new Set(['a', 'b']);",
  ';',
  ';',
  "return { __proto__: null, VALID, absUnder, norm }; })(), Symbol.toStringTag, { value: 'Module' }));",
  'const { absUnder } = __dwfb_paths_mjs_3b3d50d6;',
  ';',
  "log(absUnder('E:/root', 'a'));",
  'return 1;',
  '',
].join('\n');

section('no built engine holds an unread export or binding');
for (const rel of ENGINES) {
  const findings = findingsOf(sourceOf(rel));
  ok(findings.length === 0, `${rel} has no finding${findings.length ? `: ${findings.join('; ')}` : ''}`);
}
ok(findingsOf(sourceOf(BUILT)).length === 0 && /^const __dwfb_\w+ = Object\.freeze/m.test(sourceOf(BUILT)), `${BUILT} holds module scopes, and the check reads them`);

section('each finding is caught on a changed text');
{
  const partly = findingsOf(PARTLY_IMPORTED);
  ok(partly.some((f) => f.includes(' returns VALID,')), 'an export that nothing imports or reads is finding 3');
  ok(!partly.some((f) => f.includes(' returns norm,')), 'an export that a kept function of its scope reads is no finding');
  ok(partly.length === 1, `the partly imported module has one finding (got ${JSON.stringify(partly)})`);

  const built = sourceOf(BUILT);
  const headless = built.replaceAll('= Object.freeze(Object.defineProperty((() => {', '= /* drifted head */ Object.freeze(Object.defineProperty((function () {');
  ok(headless !== built, 'the head change changed the built text');
  ok(findingsOf(headless).some((f) => f.startsWith('finding 1:')), 'a built text whose scope heads changed is finding 1');

  const returnless = built.replace("return { __proto__: null, ", "return { proto: null, ");
  ok(returnless !== built, 'the return change changed the built text');
  ok(findingsOf(returnless).some((f) => f.startsWith('finding 2:')), 'a scope whose return object changed is finding 2');

  const unbound = built.replace(/ const \{ launchDirOf \} = __dwfb_\w+;/, '');
  ok(unbound !== built, 'the binding removal changed the built text');
  ok(findingsOf(unbound).some((f) => f.startsWith('finding 3:') && f.includes(' returns launchDirOf,')), 'an export whose only binding is gone is finding 3');

  const unread = PARTLY_IMPORTED.replace('const { absUnder } =', 'const { absUnder, VALID } =');
  ok(unread !== PARTLY_IMPORTED, 'the binding addition changed the text');
  const unreadFindings = findingsOf(unread);
  ok(unreadFindings.some((f) => f === 'finding 4: the binding VALID of __dwfb_paths_mjs_3b3d50d6 is read by no statement'), 'a binding that no statement reads is finding 4');
  ok(!unreadFindings.some((f) => f.includes('binding absUnder')), 'a binding the entry reads is no finding');
  ok(findingsOf(`${PARTLY_IMPORTED}// absUnder VALID\nconst s = 'VALID';\n`.replace('const { absUnder } =', 'const { absUnder, VALID } =')).some((f) => f.includes('binding VALID')),
    'a name in a comment or a string is no read');
}
