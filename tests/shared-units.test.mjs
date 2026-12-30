// The shared modules under workflows/shared/ take every engine value as a parameter, so plain Node imports
// them here and runs each export with no engine around it.
import {
  parseArgs, requireRoot, numWith, refuseRetiredArgs, requireArg, checkArg, focusEntryOf, RECORD, TEXT, TEXT_LIST, ABSOLUTE_PATH, FOCUS_ENTRY,
} from '../workflows/shared/args.mjs';
import * as argsUnit from '../workflows/shared/args.mjs';
import * as toolForm from '../workflows/shared/tool-form.mjs';
import { VALID_MODELS, VALID_EFFORTS, DEFAULT_EFFORT, roleMap, agentTypeMap, roleOptsOf, roleSettingsOf, formatRoles } from '../workflows/shared/role-maps.mjs';
import { norm, absUnder, isAbsolutePath, pathKey, insideRepo } from '../workflows/shared/paths.mjs';
import { notesArg, makeCallAgent } from '../workflows/shared/exit-survey.mjs';
import { launchDirOf } from '../workflows/shared/launch-dir.mjs';
import { conventionFilesOf } from '../workflows/shared/convention-files.mjs';
import { fnv1a, hashedSlug, cutSlug } from '../workflows/shared/slug.mjs';
import { changePolicyOf } from '../workflows/shared/change-policy.mjs';
import { SEVERITY_GRADES } from '../workflows/shared/severity.mjs';
import { LAUNCH_STEP, formatReserveStep, formatReplayStep, formatNewLaunchDir, RELAY_CAUSE, NOTIFICATION_TURN_RULE, refuseRelayedRequest } from '../workflows/shared/launch-text.mjs';
import { section, ok, eq } from './harness.mjs';

/** The message a call throws, or null when it returns. */
const messageOf = (call) => {
  try {
    call();
    return null;
  } catch (e) {
    return e.message;
  }
};
const same = (actual, expected, msg) => eq(JSON.stringify(actual), JSON.stringify(expected), msg);

section('args.mjs: parseArgs');
{
  same(parseArgs('{"runId":"r"}'), { runId: 'r' }, 'a JSON string parses');
  const payload = { runId: 'r' };
  ok(parseArgs(payload) === payload, 'an object passes through as the same object');
  eq(parseArgs(undefined), undefined, 'undefined passes through, so the runId guard reports it');
  const message = messageOf(() => parseArgs('{"runId":'));
  ok(message?.startsWith('Invalid args JSON ('), `invalid JSON throws the payload message (got ${JSON.stringify(message)})`);
  ok(message?.endsWith('). The Workflow tool delivers args verbatim and unvalidated, so this is the payload the operator passed - validate the JSON locally (a missing } in a hand-built payload is the common cause) and relaunch.'), '...naming the fix');
}

section('args.mjs: requireRoot');
{
  eq(messageOf(() => requireRoot({ root: 'E:/state' }, ' Extra.')), null, 'a root passes');
  eq(messageOf(() => requireRoot({ root: 'E:/' }, '')), null, 'a drive root passes, since the run-state paths under it are absolute');
  ok(messageOf(() => requireRoot({ root: '/' }, ''))?.startsWith('Invalid arg: args.root must be an absolute path other than a bare /; got "/".'), 'a bare / throws, since norm() cuts it to an empty root');
  eq(messageOf(() => requireRoot({}, ' The engine no longer spawns an agent to auto-detect it.')),
    'args.root is required: pass the ABSOLUTE path the run-state should hang off (the checkout, or the plugin data dir the skill resolved, never the plugin install dir). The engine no longer spawns an agent to auto-detect it.',
    'a missing root throws with the engine sentence appended');
  eq(messageOf(() => requireRoot({ root: '' }, '')),
    'args.root is required: pass the ABSOLUTE path the run-state should hang off (the checkout, or the plugin data dir the skill resolved, never the plugin install dir).',
    'an empty root throws, and an empty extra adds nothing');
  eq(messageOf(() => requireRoot({ root: 'aipg' }, ' Extra.')),
    'Invalid arg: args.root must be an absolute path other than a bare /; got "aipg". Every run-state path hangs off it, and an agent would resolve a relative one against its own working directory.',
    'a relative root throws');
}

section('args.mjs: numWith');
{
  const num = numWith('Bad bounds run nothing.');
  eq(num(undefined, 'maxRounds', 1, 4, 50), 4, 'undefined takes the default');
  eq(num(null, 'maxRounds', 1, 4, 50), 4, 'null takes the default');
  eq(num(1, 'maxRounds', 1, 4, 50), 1, 'the lower bound is legal');
  eq(num(50, 'maxRounds', 1, 4, 50), 50, 'the upper bound is legal');
  eq(num(999_999, 'n', 0, 1), 999_999, 'the default upper bound is 1,000,000');
  // Floored, a sample size of 0.5 became the 0 that switches the check off.
  eq(messageOf(() => num(7.9, 'maxRounds', 1, 4, 50)),
    'Invalid numeric arg: args.maxRounds must be an integer between 1 and 50; got 7.9. Bad bounds run nothing.', 'a fraction in bounds throws');
  eq(messageOf(() => num(0, 'maxRounds', 1, 4, 50)),
    'Invalid numeric arg: args.maxRounds must be an integer between 1 and 50; got 0. Bad bounds run nothing.', 'below the lower bound throws');
  eq(messageOf(() => num(51, 'maxRounds', 1, 4, 50)),
    'Invalid numeric arg: args.maxRounds must be an integer between 1 and 50; got 51. Bad bounds run nothing.', 'above the upper bound throws');
  eq(messageOf(() => num('3', 'maxRounds', 1, 4, 50)),
    'Invalid numeric arg: args.maxRounds must be an integer between 1 and 50; got "3". Bad bounds run nothing.', 'a numeric string is not coerced');
  eq(messageOf(() => num(Number.NaN, 'n', 0, 1)),
    'Invalid numeric arg: args.n must be an integer between 0 and 1000000; got null. Bad bounds run nothing.', 'NaN throws');
}

section('args.mjs: requireArg, checkArg and the shared forms');
{
  eq(requireArg('brief', 'text', TEXT), 'text', 'a value the form accepts is returned');
  eq(messageOf(() => requireArg('units[2].id', '', TEXT)), 'Invalid arg: args.units[2].id must be a string with text; got "".', 'a refused value throws naming its place, the form and the value');
  eq(messageOf(() => requireArg('brief', undefined, TEXT, 'Pass a brief.')), 'Invalid arg: args.brief must be a string with text; got undefined. Pass a brief.', 'a missing value throws, and the consequence ends the message');
  eq(checkArg('brief', undefined, TEXT), undefined, 'checkArg lets undefined through');
  eq(checkArg('brief', null, TEXT), null, '...and null');
  eq(messageOf(() => checkArg('brief', 3, TEXT, 'Tail.')), 'Invalid arg: args.brief must be a string with text; got 3. Tail.', '...and refuses any other value the form refuses');
  const forms = [
    ['STRING', argsUnit.STRING ?? { test: () => null }, ['', ' ', 'a'], [3, false, null, undefined, ['a'], {}]],
    ['TEXT', TEXT, ['a', ' a '], ['', ' ', 3, null, ['a'], {}]],
    ['TEXT_LIST', TEXT_LIST, [[], ['a', 'b']], ['a', null, [''], ['a', 3], [['a']], {}]],
    ['RECORD', RECORD, [{}, { a: 1 }], [null, undefined, [], 'a', 3]],
    ['ABSOLUTE_PATH', ABSOLUTE_PATH, ['E:/a', 'e:\\a\\', '/a', '\\\\host\\share'], ['', '.', 'a/b', 'E:a', 'E:/', '/', ' /a', 3, null, ['/a']]],
    ['FOCUS_ENTRY', FOCUS_ENTRY, ['a', { id: 'a' }, { focus: 'a' }, { id: 'a', focus: '' }, { id: null, focus: 'a' }, { id: 1, focus: 'a' }], ['', 3, null, {}, [], { id: ' ' }, { id: 1 }, { id: 1, focus: ' ' }, { id: 'a', focus: 3 }, { id: {}, focus: 'a' }, { id: ['b'], focus: 'a' }, { name: 'a' }]],
  ];
  for (const [name, form, legal, illegal] of forms) {
    for (const v of legal) ok(form.test(v), `${name} accepts ${JSON.stringify(v)}`);
    for (const v of illegal) ok(!form.test(v), `${name} refuses ${JSON.stringify(v)}`);
  }
}

section('args.mjs: focusEntryOf, checkTarget, checkGates and checkConventions');
{
  const { checkTarget = () => {}, checkGates = () => {}, checkConventions = () => {} } = argsUnit;
  const KEYS = ['id', 'focus'];
  same(focusEntryOf('lenses[0]', 'cost', KEYS), { id: 'cost', focus: 'cost' }, 'a string is both parts');
  same(focusEntryOf('lenses[0]', { id: 'a', focus: 'b' }, KEYS), { id: 'a', focus: 'b' }, 'an object keeps its parts');
  same(focusEntryOf('lenses[0]', { id: 'a', focus: ' ' }, KEYS), { id: 'a', focus: 'a' }, 'a blank focus falls back to the id');
  for (const id of [undefined, null, '']) same(focusEntryOf('lenses[0]', { id, focus: 'b' }, KEYS), { id: 'b', focus: 'b' }, `the id ${JSON.stringify(id)} falls back to the focus`);
  same(focusEntryOf('lenses[0]', { id: ' ', focus: 'b' }, KEYS), { id: ' ', focus: 'b' }, 'a blank id beside a focus stays blank');
  for (const id of [1, 0]) same(focusEntryOf('lenses[0]', { id, focus: 'b' }, KEYS), { id: String(id), focus: 'b' }, `the numeric id ${id} is kept as text`);
  ok(messageOf(() => focusEntryOf('lenses[1]', {}, KEYS))?.startsWith('Invalid arg: args.lenses[1] must be a string with text, or an object whose'), 'an entry with neither part throws naming its place');
  for (const value of [null, 3, ['a'], '']) {
    ok(messageOf(() => focusEntryOf('lenses[1]', value, KEYS))?.startsWith('Invalid arg: args.lenses[1] must be a string with text, or an object whose'), `the entry ${JSON.stringify(value)}, which has no keys to check, throws for its form`);
  }
  eq(messageOf(() => focusEntryOf('lenses[1]', { id: 'a', foucs: 'b', note: null }, KEYS)),
    'Invalid arg: args.lenses[1] must be a string, or an object whose keys are all among id, focus; got {"id":"a","foucs":"b","note":null}. Unknown key(s): "foucs", "note".',
    'a key outside the list throws, naming each unknown key and the legal ones');
  same(focusEntryOf('sources[0]', { id: 'a', kind: 'web' }, [...KEYS, 'kind']), { id: 'a', focus: 'a' }, 'a key the caller lists passes');
  for (const target of [undefined, null, {}, { repo: null }, { repo: '' }, { repo: 'E:/app' }, { repo: '\\srv\\app' }, { lang: '', framework: null }, { repo: '', lang: 'js', framework: 'none' }]) {
    eq(messageOf(() => checkTarget(target)), null, `target ${JSON.stringify(target)} passes`);
  }
  for (const target of ['E:/app', ['E:/app'], 3]) {
    eq(messageOf(() => checkTarget(target)), `Invalid arg: args.target must be an object; got ${JSON.stringify(target)}. Pass { repo, lang, framework }.`, `target ${JSON.stringify(target)} throws`);
  }
  for (const repo of ['.', 'my-app', ' ', 3, false]) {
    eq(messageOf(() => checkTarget({ repo })),
      `Invalid arg: args.target.repo must be an absolute path below the file system root; got ${JSON.stringify(repo)}. Pass the absolute path of the repo, since a relative one would resolve under root.`,
      `target.repo ${JSON.stringify(repo)} throws`);
  }
  for (const key of ['lang', 'framework']) {
    for (const value of [{ a: 1 }, ['js', 'ts'], 3, false]) {
      eq(messageOf(() => checkTarget({ repo: '', [key]: value })), `Invalid arg: args.target.${key} must be a string; got ${JSON.stringify(value)}.`, `target.${key} ${JSON.stringify(value)} throws beside an empty repo`);
    }
  }
  for (const gates of [undefined, null, {}, { build: '', test: null }, { build: 'b', test: 't', testSetup: 's' }]) eq(messageOf(() => checkGates(gates)), null, `gates ${JSON.stringify(gates)} passes`);
  for (const gates of ['npm test', ['npm test'], 3]) {
    eq(messageOf(() => checkGates(gates)), `Invalid arg: args.gates must be an object; got ${JSON.stringify(gates)}. Pass { build, test, testSetup }.`, `gates ${JSON.stringify(gates)} throws`);
  }
  for (const key of ['build', 'test', 'testSetup']) eq(messageOf(() => checkGates({ [key]: ['a', 'b'] })), `Invalid arg: args.gates.${key} must be a string; got ["a","b"].`, `a list as gates.${key} throws`);
  eq(checkConventions('rules'), 'rules', 'a conventions string is returned');
  eq(messageOf(() => checkConventions(['a', 'b'])),
    'Invalid arg: args.conventions must be a string; got ["a","b"]. Pass the rules as one string, or pass the paths of the files that hold them in conventionFiles.',
    'an array of rules throws, saying how to pass them');
}

section('tool-form.mjs: shq, shPath, dqPath and toolCall');
{
  const { shq, toolCall } = toolForm;
  const shPath = toolForm.shPath ?? (() => '');
  const dqPath = toolForm.dqPath ?? (() => '');
  for (const plain of ['E:/repo', '/srv/a.b_c-d', '//srv/share', 'runs/t']) eq(shPath(plain), plain, `the plain path ${plain} stays bare`);
  for (const [path, quoted] of [['E:/my repo', "'E:/my repo'"], ["E:/o'b", "'E:/o'\\''b'"], ['E:/a$b', "'E:/a$b'"], ['E:/a(b)', "'E:/a(b)'"], ['E:/é', "'E:/é'"], ['E:/a\nb', "'E:/a\nb'"], ['-n/a', "'-n/a'"], ['', "''"]]) {
    eq(shPath(path), quoted, `the path ${JSON.stringify(path)} is quoted`);
  }
  for (const kept of ['E:/repo', 'E:/my repo', "E:/o'b"]) eq(dqPath(kept), `"${kept}"`, `${kept} keeps its double quotes`);
  for (const path of ['E:/a$b', 'E:/a`b', '/a"b', '/a\\b']) eq(dqPath(path), `'${path}'`, `${path} holds a character a shell reads in double quotes, so it takes single quotes`);
  eq(shq('E:/a b/p.md'), "'E:/a b/p.md'", 'a path is quoted');
  eq(shq("C:/Users/O'Brien/p.md"), "'C:/Users/O'\\''Brien/p.md'", 'an apostrophe closes the quote, is escaped and opens it again');
  eq(toolCall('path', 'plan-block.mjs', 'E:/tools/plan-block.mjs'), "node 'E:/tools/plan-block.mjs'", 'the path form runs the tool by path');
  eq(toolCall('path', 'plan-block.mjs', "C:/Users/O'Brien/plan-block.mjs"), "node 'C:/Users/O'\\''Brien/plan-block.mjs'", '...with an apostrophe escaped');
  eq(toolCall('command', 'plan-block.mjs', "C:/Users/O'Brien/plan-block.mjs"), 'aipg-plan-block', 'the command form names no path');
}

section('args.mjs: refuseRetiredArgs');
{
  const retired = { priorRounds: 'each launch counts its rounds from 1' };
  eq(messageOf(() => refuseRetiredArgs({ runId: 'r' }, retired)), null, 'a payload with no retired arg passes');
  eq(messageOf(() => refuseRetiredArgs({ priorRounds: 2 }, retired)),
    'Retired arg: args.priorRounds is retired, since each launch counts its rounds from 1. Drop it and relaunch. Got priorRounds 2.',
    'a retired arg throws with its replacement');
  eq(messageOf(() => refuseRetiredArgs({ priorRounds: null }, retired)),
    'Retired arg: args.priorRounds is retired, since each launch counts its rounds from 1. Drop it and relaunch. Got priorRounds null.',
    'a retired arg set to null still throws');
}

section('role-maps.mjs: value sets');
{
  same([...VALID_MODELS], ['opus', 'sonnet', 'haiku', 'fable'], 'VALID_MODELS');
  same([...VALID_EFFORTS], ['low', 'medium', 'high', 'xhigh', 'max'], 'VALID_EFFORTS');
  eq(DEFAULT_EFFORT, 'high', 'DEFAULT_EFFORT');
}

section('role-maps.mjs: roleMap');
{
  const keys = ['critic', 'editor'];
  same(roleMap(keys, 'models', undefined, VALID_MODELS), {}, 'undefined maps nothing');
  same(roleMap(keys, 'models', { critic: 'sonnet' }, VALID_MODELS), { critic: 'sonnet' }, 'a legal map passes');
  for (const value of [null, [], 'opus']) {
    eq(messageOf(() => roleMap(keys, 'models', value, VALID_MODELS)),
      `Invalid role map: args.models must be an object that maps a role key to a value; got ${JSON.stringify(value)}.`,
      `${JSON.stringify(value)} is not a role map`);
  }
  eq(messageOf(() => roleMap(keys, 'models', { judge: 'opus' }, VALID_MODELS)),
    'Unknown role key in a role map: args.models names "judge", and the role keys are critic | editor.', 'an unknown key throws with the keys passed');
  eq(messageOf(() => roleMap(keys, 'efforts', { editor: 'huge' }, VALID_EFFORTS)),
    'Illegal role value in a role map: args.efforts.editor is "huge", and it must be one of low | medium | high | xhigh | max.', 'an illegal value throws');
}

section('role-maps.mjs: agentTypeMap');
{
  const keys = ['critic', 'editor'];
  same(agentTypeMap(undefined, keys), {}, 'undefined maps nothing');
  same(agentTypeMap({ editor: 'my-editor' }, keys), { editor: 'my-editor' }, 'a named subagent type passes');
  for (const value of [null, ['critic'], { judge: 'x' }, { critic: ' ' }, { critic: 3 }]) {
    eq(messageOf(() => agentTypeMap(value, keys)),
      `Invalid agentTypes arg: args.agentTypes must map a role key (critic | editor) to a subagent type name; got ${JSON.stringify(value)}.`,
      `${JSON.stringify(value)} throws`);
  }
}

section('role-maps.mjs: roleOptsOf');
{
  const roleOpts = roleOptsOf({ critic: 'opus' }, { critic: 'high' }, { critic: 'my-critic' });
  same(roleOpts('critic', { label: 'c' }), { model: 'opus', effort: 'high', agentType: 'my-critic', label: 'c' }, 'a role with an agent type');
  same(roleOptsOf({ editor: 'sonnet' }, { editor: 'low' }, {})('editor'), { model: 'sonnet', effort: 'low' }, 'a role with no agent type and no extra');
}

section('role-maps.mjs: roleSettingsOf and formatRoles');
{
  const keys = ['develop', 'park', 'quality'];
  const defaults = { develop: 'opus', quality: 'sonnet' };
  const typed = ['develop', 'quality'];
  const plain = roleSettingsOf({}, keys, defaults);
  same(plain.M, { develop: 'opus', quality: 'sonnet' }, 'empty args keep the default models');
  same(plain.EF, { develop: DEFAULT_EFFORT, quality: DEFAULT_EFFORT }, 'only a role with a default model gets the default effort');
  same(plain.AT, {}, 'empty args map no agent type');
  same(plain.roleOpts('quality', { label: 'q' }), { model: 'sonnet', effort: DEFAULT_EFFORT, label: 'q' }, 'roleOpts reads the default maps');
  const set = roleSettingsOf({ models: { park: 'haiku', develop: 'sonnet' }, efforts: { park: 'low', quality: 'max' }, agentTypes: { develop: 'builder' } }, keys, defaults, typed);
  same(set.M, { develop: 'sonnet', quality: 'sonnet', park: 'haiku' }, 'args.models overrides a default and adds a role');
  same(set.EF, { develop: DEFAULT_EFFORT, quality: 'max', park: 'low' }, 'args.efforts overrides a default and adds a role');
  same(set.AT, { develop: 'builder' }, 'args.agentTypes maps a typed role');
  same(set.roleOpts('develop'), { model: 'sonnet', effort: DEFAULT_EFFORT, agentType: 'builder' }, 'roleOpts reads the three maps');
  eq(messageOf(() => roleSettingsOf({ agentTypes: { park: 'x' } }, keys, defaults, typed)),
    'Invalid agentTypes arg: args.agentTypes must map a role key (develop | quality) to a subagent type name; got {"park":"x"}.',
    'an agent type for a role outside the typed keys throws with the typed keys');
  eq(messageOf(() => roleSettingsOf({ agentTypes: { park: 'x' } }, keys, defaults)), null, 'with no typed keys, every role key may name an agent type');
  eq(messageOf(() => roleSettingsOf({ models: { other: 'opus' } }, keys, defaults)),
    'Unknown role key in a role map: args.models names "other", and the role keys are develop | park | quality.', 'a model for an unknown role throws');
  const reads = [];
  const recorder = Object.defineProperties({}, Object.fromEntries(['agentTypes', 'efforts', 'models']
    .map((name) => [name, { get: () => { reads.push(name); return undefined; } }])));
  roleSettingsOf(recorder, keys, defaults);
  same(reads, ['models', 'efforts', 'agentTypes'], 'the args are read in the order models, efforts, agentTypes');
  eq(formatRoles(['critic', 'editor'], { critic: 'opus', editor: 'sonnet' }, { critic: 'high', editor: 'low' }, '(developer)'),
    'critic=opus/high, editor=sonnet/low', 'every role has a value');
  eq(formatRoles(keys, plain.M, plain.EF, '(developer)'), `develop=opus/${DEFAULT_EFFORT}, park=(developer)/(developer), quality=sonnet/${DEFAULT_EFFORT}`,
    'a role with no value renders missing');
  eq(formatRoles(keys, plain.M, plain.EF), `develop=opus/${DEFAULT_EFFORT}, park=undefined/undefined, quality=sonnet/${DEFAULT_EFFORT}`,
    'a role with no value and no missing renders undefined');
}

section('paths.mjs');
{
  eq(norm('E:\\state\\runs\\'), 'E:/state/runs', 'norm turns backslashes to slashes and drops a trailing slash');
  eq(norm('/a//'), '/a', 'norm drops every trailing slash');
  eq(absUnder('E:/root', 'runs/x'), 'E:/root/runs/x', 'a relative path resolves under root');
  eq(absUnder('E:/root', 'D:\\plan.md'), 'D:/plan.md', 'a drive path stays');
  eq(absUnder('E:/root', '/srv/plan.md'), '/srv/plan.md', 'a POSIX absolute path stays');
  eq(absUnder('', 'runs/x'), 'runs/x', 'an empty root leaves a relative path relative');
  eq(pathKey('E:/Repo/X'), 'e:/repo/x', 'pathKey folds a drive path to lower case');
  eq(pathKey('//HOST/Share/X'), '//host/share/x', 'pathKey folds a UNC path to lower case');
  eq(pathKey('/Home/Repo'), '/Home/Repo', 'pathKey keeps the case of a POSIX path');
  eq(pathKey('Runs/X'), 'Runs/X', 'pathKey keeps the case of a relative path');
  eq(pathKey('E:/work/../App/.//x/'), 'e:/app/x', 'pathKey drops `.`, `..`, a repeated slash and a trailing one');
  eq(pathKey('/srv/a/../B//x'), '/srv/B/x', 'and does so in a POSIX path, whose case it keeps');
  ok(insideRepo('E:/repo', 'E:/repo'), 'the repo itself is inside');
  ok(insideRepo('E:/repo', 'e:/Repo/x'), 'a drive path in another case is inside');
  ok(!insideRepo('E:/repo', 'E:/repo-state/x'), 'a sibling that shares the prefix is outside');
  ok(insideRepo('E:/work/../app', 'E:/app/notes'), 'a repo spelled with a `..` segment still holds its folder');
  ok(insideRepo('E:/app/.', 'E:/app/notes'), 'and so does one spelled with a `.` segment');
  ok(insideRepo('E:/app', 'E://app//notes'), 'and a folder spelled with repeated slashes lies inside');
  ok(!insideRepo('E:/app', 'E:/app/../app-notes'), 'a sibling folder spelled through the repo is outside');
  ok(insideRepo('E:/x/..', 'E:/app') && insideRepo('/x/..', '/app'), 'a repo spelled as its bare root holds every folder of it');
  ok(!insideRepo('/home/repo', '/home/Repo/x'), 'a POSIX path in another case is outside');
  ok(insideRepo('//host/share/repo', '//HOST/share/repo/x'), 'a UNC path in another case is inside');
}

section('paths.mjs: isAbsolutePath');
{
  for (const p of ['/a', 'E:/a', 'e:/']) ok(isAbsolutePath(p), `${p} is absolute`);
  for (const p of ['a/b', './a', 'E:a', 'E:\\a', '']) ok(!isAbsolutePath(p), `${JSON.stringify(p)} is not absolute`);
}

section('exit-survey.mjs: notesArg');
{
  eq(notesArg(undefined), null, 'undefined means no survey');
  same(notesArg({ dir: ' E:\\notes\\ ', survey: '/tools/EXIT-SURVEY.md' }), { dir: 'E:/notes', survey: '/tools/EXIT-SURVEY.md' }, 'absolute paths pass, trimmed and normalized');
  for (const value of [null, [], { dir: 'notes', survey: '/s.md' }, { dir: '/n' }]) {
    eq(messageOf(() => notesArg(value)),
      `Invalid notes arg: args.notes must be { dir, survey }, the absolute paths of the answers folder and of the EXIT-SURVEY.md file; got ${JSON.stringify(value)}. Omit it to run with no survey.`,
      `${JSON.stringify(value)} throws`);
  }
}

section('exit-survey.mjs: makeCallAgent');
{
  const calls = [];
  globalThis.agent = (prompt, opts) => { calls.push({ prompt, opts }); return 'returned'; };
  try {
    const opts = { label: 'Plan Critic r1' };
    eq(makeCallAgent(null)('Do the task.', opts), 'returned', 'the call returns what agent returns');
    eq(calls[0].prompt, 'Do the task.', 'with no notes the prompt is unchanged');
    ok(calls[0].opts === opts, '...and the options pass through');
    makeCallAgent({ dir: 'E:/notes', survey: 'E:/tools/EXIT-SURVEY.md' })('Do the task.', opts);
    ok(calls[1].prompt.startsWith('Do the task.\n\nEXIT SURVEY: before your final return, read E:/tools/EXIT-SURVEY.md and append your answers to E:/notes/plan-critic-r1.md in the format it names,'),
      'with notes the survey names the answers file of the label');
    makeCallAgent({ dir: 'E:/notes', survey: 'E:/s.md' })('Do the task.');
    ok(calls[2].prompt.includes('append your answers to E:/notes/agent.md in'), 'a call with no label answers in agent.md');
  } finally {
    delete globalThis.agent;
  }
}

section('launch-dir.mjs: launchDirOf');
{
  eq(launchDirOf('E:/state/launch-3', 'E:/state'), 'E:/state/launch-3', 'a launch folder of the stateDir passes');
  eq(launchDirOf(' e:\\State\\launch-1\\ ', 'E:/state'), 'e:/State/launch-1', 'another spelling and case of a drive path passes, normalized');
  eq(launchDirOf('E:/a/../state/./launch-2', 'E:/state'), 'E:/a/../state/./launch-2', 'dot segments resolve before the comparison');
  for (const value of [undefined, '', '  ', 3]) {
    eq(messageOf(() => launchDirOf(value, 'E:/state')),
      `Missing args.launchDir: pass the launchDir that the reserve command of the workflow guide's pre-launch step prints, a newly reserved one for every launch but a replay, which passes the replayed launch's own with resumeFromRunId. Got ${JSON.stringify(value)}.`,
      `${JSON.stringify(value)} is missing`);
  }
  for (const value of ['launch-1', 'E:/other/launch-1', 'E:/state/launch-0', 'E:/state/run-1', '/state/launch-1']) {
    eq(messageOf(() => launchDirOf(value, 'E:/state')),
      `Invalid args.launchDir: it must be a folder named launch-<n> directly inside the stateDir E:/state, as \`node <launch.mjs> reserve <stateDir>\` prints it. Got ${JSON.stringify(value)}.`,
      `${JSON.stringify(value)} is invalid`);
  }
  ok(messageOf(() => launchDirOf('/State/launch-1', '/state'))?.startsWith('Invalid args.launchDir:'), 'a POSIX path in another case is invalid');
}

section('convention-files.mjs: conventionFilesOf');
{
  same(conventionFilesOf(undefined, 'E:/repo'), [], 'undefined names no file');
  same(conventionFilesOf(['CLAUDE.md', ' docs\\STYLE.md ', 'D:/x/AGENTS.md', '/etc/rules.md'], 'E:/repo'),
    ['E:/repo/CLAUDE.md', 'E:/repo/docs/STYLE.md', 'D:/x/AGENTS.md', '/etc/rules.md'], 'a relative path resolves under the repo and an absolute one stays');
  for (const value of ['CLAUDE.md', [''], ['a', 2], null]) {
    eq(messageOf(() => conventionFilesOf(value, 'E:/repo')),
      `Invalid args.conventionFiles: it must be an array of file paths, each absolute or relative to target.repo; got ${JSON.stringify(value)}.`,
      `${JSON.stringify(value)} throws`);
  }
}

section('slug.mjs');
{
  eq(fnv1a('abc'), '1a47e90b', 'fnv1a gives the 32-bit FNV-1a hash as eight hex digits');
  eq(fnv1a('t'), 'f10c3da3', 'fnv1a reads a hash with the sign bit set as unsigned');
  eq(fnv1a('k120'), '0493fd3b', 'fnv1a keeps the leading zero of a short hash');
  eq(hashedSlug('Block A / part 2'), 'block-a-part-2', 'hashedSlug lowers the case and turns each run of other characters into one dash');
  const sixty = 'a'.repeat(60);
  eq(hashedSlug(sixty), sixty, 'a slug of 60 characters stays as it is');
  const long = `${'a'.repeat(50)}-${'b'.repeat(10)}`;
  eq(hashedSlug(long), `${'a'.repeat(50)}-${fnv1a(long)}`, 'a slug of 61 characters keeps its first 51 without the closing dash, then the hash of its full form');
  ok(hashedSlug(`${sixty}x`) !== hashedSlug(`${sixty}y`), 'two ids that share a 60-character prefix keep two slugs');
  eq(cutSlug('Speed & Size!', 50), 'speed-size', 'cutSlug applies the same base rule');
  eq(cutSlug('a'.repeat(70), 50).length, 50, 'cutSlug cuts at 50');
  eq(cutSlug('a'.repeat(70), 60).length, 60, 'cutSlug cuts at 60');
  eq(cutSlug(`${sixty}x`, 60), cutSlug(`${sixty}y`, 60), 'two ids that share the first 60 characters give one slug at 60');
}

section('change-policy.mjs: changePolicyOf');
{
  same(changePolicyOf(undefined, 'x.'), { CHANGE_POLICY: 'focused', PROACTIVE: false }, 'an absent policy is focused');
  same(changePolicyOf('focused', 'x.'), { CHANGE_POLICY: 'focused', PROACTIVE: false }, 'focused');
  same(changePolicyOf('proactive', 'x.'), { CHANGE_POLICY: 'proactive', PROACTIVE: true }, 'proactive');
  eq(messageOf(() => changePolicyOf('wide', 'it decides something.')),
    'Invalid args.changePolicy: it must be one of focused, proactive; got "wide". It is not coerced, since it decides something.',
    'another value throws, and the message ends with the caller\'s consequence');
  eq(messageOf(() => changePolicyOf('strict', 'it decides something.')),
    'Invalid args.changePolicy: it must be one of focused, proactive; got "strict". The policy strict is now named focused, so pass "focused" instead. It is not coerced, since it decides something.',
    'the retired name strict throws and names its successor');
}

section('severity.mjs: SEVERITY_GRADES');
{
  const lines = SEVERITY_GRADES.split('\n');
  eq(lines.length, 6, 'the grades are six lines');
  eq(lines[0], 'SEVERITY - grade by impact, never by the size of the fix. When two grades fit, take the higher.', 'the first line states the rule');
  eq(lines.slice(1).map((l) => l.trim().split(' ')[0]).join(','), 'critical,high,medium,result,low', 'then critical, high, medium over two lines, and low');
  ok(!SEVERITY_GRADES.includes('nit'), 'the grades hold no nit line, which develop\'s own scale adds');
}

// Each expected text is a literal, so a change of the module's text fails here.
section('launch-text.mjs');
{
  eq(LAUNCH_STEP, 'start the pre-launch command with run_in_background, end the turn, and call the Workflow tool in the turn its notification starts', 'the launch step');
  eq(formatReserveStep('CMD'), 'start the pre-launch command with run_in_background, end the turn, and call the Workflow tool in the turn its notification starts. That pre-launch command is CMD, and launchDir is the folder it prints', 'the reserve step names its command');
  eq(formatReplayStep('CMD'), 'start the pre-launch command with run_in_background, end the turn, and call the Workflow tool in the turn its notification starts. A replay keeps its launchDir, so that pre-launch command is CMD, which reserves no launch folder', 'the replay step names its command');
  eq(formatNewLaunchDir('E:/s/launch-2'), 'a newly reserved launchDir in place of E:/s/launch-2', 'the new launch folder phrase');
  eq(RELAY_CAUSE, 'The Workflow runtime does this when the run is launched inside a user turn, and it relays the message to every agent', 'the relay cause');
  eq(NOTIFICATION_TURN_RULE, 'from a notification turn, as the root CLAUDE.md rule "Launch from a notification turn" says', 'the notification turn rule');
  eq(messageOf(() => refuseRelayedRequest('critic for u1', 'Relaunch.')),
    'A user request was relayed into the context of the critic for u1 ahead of its task. The Workflow runtime does this when the run is launched inside a user turn, and it relays the message to every agent. Relaunch.',
    'the refusal names who held the request, the cause and the caller\'s relaunch sentence');
}
