import { norm, isAbsolutePath } from './paths.mjs';

// args arrives from the Workflow tool VERBATIM and unvalidated, so a structural typo in a hand-built
// payload dies here as a bare parse error naming the runtime. Name the payload and the fix instead.
export const parseArgs = (raw) => {
  try {
    return typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch (e) {
    throw new Error('Invalid args JSON (' + e.message + '). The Workflow tool delivers args verbatim and unvalidated, so this is the payload the operator passed - validate the JSON locally (a missing } in a hand-built payload is the common cause) and relaunch.');
  }
};
// A form is { says, test }: `says` ends the sentence "args.<name> must be ...". A form only one
// engine needs lives in that engine's entry.
export const RECORD = { says: 'an object', test: (v) => v !== null && typeof v === 'object' && !Array.isArray(v) };
// A free-text arg of another type would reach the prompts as [object Object] or a comma-joined list.
export const STRING = { says: 'a string', test: (v) => typeof v === 'string' };
export const TEXT = { says: 'a string with text', test: (v) => typeof v === 'string' && v.trim() !== '' };
export const TEXT_LIST = { says: 'an array of strings, each with text', test: (v) => Array.isArray(v) && v.every(TEXT.test) };
// norm() cuts a bare root such as E:/ to a relative path, so the form refuses one.
export const ABSOLUTE_PATH = { says: 'an absolute path below the file system root', test: (v) => typeof v === 'string' && isAbsolutePath(norm(v)) };
// An id may be a number, such as a position in a list. A number as the focus would give the agent no topic.
export const FOCUS_ENTRY = {
  says: 'a string with text, or an object whose `focus` is a string when set and whose `id` is a string or a number when set, at least one of them a string with text',
  test: (v) => TEXT.test(v) || (RECORD.test(v)
    && ['string', 'undefined'].includes(typeof (v.focus ?? undefined))
    && ['string', 'number', 'undefined'].includes(typeof (v.id ?? undefined))
    && [v.focus, v.id].some(TEXT.test)),
};
// Every engine's value checks share this one throw site, so one scenario per flow spec covers it. Static lead
// clause: gen-flows labels the throw node from it. `consequence` is an optional sentence after the refused value.
export const requireArg = (name, value, form, consequence = '') => {
  if (form.test(value)) return value;
  throw new Error(`Invalid arg: args.${name} must be ${form.says}; got ${JSON.stringify(value)}.${consequence ? ` ${consequence}` : ''}`);
};
export const checkArg = (name, value, form, consequence) => ((value ?? null) === null ? value : requireArg(name, value, form, consequence));
// An optional repo may be absent or empty. An engine that needs one throws its own "required" message first.
// A target that is no object would read as an absent repo, so the run would never name the one it was given.
export const checkTarget = (target) => {
  checkArg('target', target, RECORD, 'Pass { repo, lang, framework }.');
  if (target?.repo !== '') checkArg('target.repo', target?.repo, ABSOLUTE_PATH, 'Pass the absolute path of the repo, since a relative one would resolve under root.');
  for (const key of ['lang', 'framework']) checkArg(`target.${key}`, target?.[key], STRING);
};
export const checkGates = (gates) => {
  checkArg('gates', gates, RECORD, 'Pass { build, test, testSetup }.');
  for (const key of ['build', 'test', 'testSetup']) checkArg(`gates.${key}`, gates?.[key], STRING);
};
export const checkConventions = (value) => checkArg('conventions', value, STRING, 'Pass the rules as one string, or pass the paths of the files that hold them in conventionFiles.');
// A lens or a source is a bare string or { id, focus }, and a missing part falls back to the other. A blank id
// beside a focus stays blank, so the caller's slug falls back to the entry's position. `keys` holds every key the
// caller reads, and another key throws, since an entry with a misspelled `focus` would run on its id alone.
export const focusEntryOf = (name, value, keys) => {
  const unknown = RECORD.test(value) ? Object.keys(value).filter((key) => !keys.includes(key)) : [];
  const knownKeys = { says: `a string, or an object whose keys are all among ${keys.join(', ')}`, test: () => !unknown.length };

  requireArg(name, value, knownKeys, `Unknown key(s): ${unknown.map((key) => JSON.stringify(key)).join(', ')}.`);
  requireArg(name, value, FOCUS_ENTRY);
  if (typeof value === 'string') return { id: value, focus: value };
  const id = typeof value.id === 'number' ? String(value.id) : value.id;
  const focus = TEXT.test(value.focus) ? value.focus : id;
  return { id: (id ?? '') === '' ? focus : id, focus };
};
// norm() cuts a drive root such as E:/ to E:, and every run-state path under that is still absolute. It cuts a
// bare / to the empty text, and every run-state path under that is relative.
const ROOT_FOLDER = { says: 'an absolute path other than a bare /', test: (v) => ABSOLUTE_PATH.test(v) || (typeof v === 'string' && /^[a-zA-Z]:$/.test(norm(v))) };
// `extra` is the sentence an engine adds to the message, or the empty text.
export const requireRoot = (A, extra) => {
  if (!A.root) {
    throw new Error(`args.root is required: pass the ABSOLUTE path the run-state should hang off (the checkout, or the plugin data dir the skill resolved, never the plugin install dir).${extra}`);
  }
  requireArg('root', A.root, ROOT_FOLDER, 'Every run-state path hangs off it, and an agent would resolve a relative one against its own working directory.');
};
// Static lead clause: gen-flows labels the throw node from it. No coercion: Number('') is a finite 0, and a
// fraction floored after its range check could become a 0 that switches a check off.
// `consequence` is the sentence that names what a bad bound does in the engine.
export const numWith = (consequence) => (v, name, min, dflt, max = 1_000_000) => {
  if (v === undefined || v === null) return dflt;
  if (!Number.isInteger(v) || v < min || v > max) {
    throw new Error(`Invalid numeric arg: args.${name} must be an integer between ${min} and ${max}; got ${JSON.stringify(v)}. ${consequence}`);
  }
  return v;
};
// Retired args throw, never ignored: an old payload would otherwise run a launch its operator never chose.
export const refuseRetiredArgs = (A, retired) => {
  for (const [name, replacement] of Object.entries(retired)) {
    if (A[name] !== undefined) {
      throw new Error(`Retired arg: args.${name} is retired, since ${replacement}. Drop it and relaunch. Got ${name} ${JSON.stringify(A[name])}.`);
    }
  }
};
