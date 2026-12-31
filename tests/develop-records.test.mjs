// develop's record keeping under workflows/develop/src/records.mjs reads its parameters alone, so plain Node
// imports it here and calls each function with no engine around it.
import {
  issueSyncStatus, fixTracker, reachedBuild, fileTracker, pulledTracker, judgePlanAcceptance, SHA_PATTERN, trimmedText,
  landingOf, landedRecovery, LANDED_STATUS, entriesLeftNote, landedNote, landingChecks, landingText, statusLines,
} from '../workflows/develop/src/records.mjs';
import { section, ok, eq } from './harness.mjs';

const same = (actual, expected, msg) => eq(JSON.stringify(actual), JSON.stringify(expected), msg);

section('records.mjs: issueSyncStatus');
{
  const rows = [
    ['FIXED', false, true, 'fixed'], ['FIXED', false, false, 'needs-attention'], ['FIXED', true, true, 'fixed'],
    ['STALE', true, true, 'fixed'], ['STALE', true, false, 'needs-attention'], ['STALE', false, true, 'stale'], ['STALE', false, false, 'needs-attention'],
    ['FAILED', false, true, 'needs-attention'], ['FAILED', true, false, 'needs-attention'], ['SKIPPED', false, true, ''], ['SKIPPED', true, false, ''],
  ];
  for (const [status, claimed, landed, value] of rows) eq(issueSyncStatus(status, claimed, landed), value, `${status}, claimedFixed=${claimed}, landed=${landed}`);
}

section('records.mjs: fixTracker');
{
  const fix = fixTracker({ id: 'blk', planPath: 'P.md' }, () => {});
  fix.record({ results: [{ issue_id: 'a-1', status: 'FIXED' }, { issue_id: 'a-2', status: 'STALE' }, { issue_id: 'a-3', status: 'SKIPPED' }] });
  fix.record({ results: [{ issue_id: 'a-1', status: 'STALE' }] });
  same(fix.claimed(), ['a-1'], 'an id once claimed FIXED stays claimed when a later round reports it STALE');
  same(fix.stale(), ['a-2'], 'a STALE report of an id never claimed FIXED is a stale claim');
  const check = (issue_id, actually_fixed) => ({ issue_id, actually_fixed });
  same(fix.judge({ fix_checks: [check('a-1', true)] }), {
    reachable: null, thin: true, open: false, evidence: '1 check(s) for 1 claimed fix(es) and 1 stale claim(s), none for a-2',
    contraDetail: 'unclosed=0', score: '1 fix check(s)', reachNote: '',
  }, 'one check for one claimed fix and one stale claim is thin, and the evidence names the unchecked id');
  const needsAttention = (id) => ({ planPath: 'P.md', id, value: 'needs-attention' });
  same(fix.edits(true), [{ planPath: 'P.md', id: 'a-1', value: 'fixed' }, needsAttention('a-2')], 'a claim with no check never closes its entry, although its block landed');
  same(fix.edits(true, new Set(['a-2'])), [{ planPath: 'P.md', id: 'a-1', value: 'fixed' }, { planPath: 'P.md', id: 'a-2', value: 'stale' }], 'a superseded entry syncs stale with no check');
  for (const [what, checks] of [
    ['a check of a SKIPPED id', [check('a-1', true), check('a-3', true)]],
    ['a second check of one id', [check('a-1', true), check('a-1', true)]],
    ['a check with no boolean', [check('a-1', true), check('a-2', 'true')]],
  ]) {
    const judged = fix.judge({ fix_checks: checks });
    eq(`${judged.thin} ${judged.evidence}`, 'true 2 check(s) for 1 claimed fix(es) and 1 stale claim(s), none for a-2', `${what} never fills the count of an unchecked claim`);
    same(fix.edits(true), [{ planPath: 'P.md', id: 'a-1', value: 'fixed' }, needsAttention('a-2')], `${what} never closes the unchecked claim`);
  }
  for (const pair of [[true, false], [false, true]]) {
    const judged = fix.judge({ fix_checks: [...pair.map((fixed) => check('a-1', fixed)), check('a-2', true)] });
    eq(`${judged.thin} ${judged.open}`, 'false true', `two checks of one id that read ${pair.join(' and ')} leave the verdict open`);
    same(fix.edits(true), [needsAttention('a-1'), { planPath: 'P.md', id: 'a-2', value: 'stale' }], `two checks of one id that read ${pair.join(' and ')} confirm nothing`);
  }
  eq(fix.judge({ fix_checks: 'none' }).evidence, '0 check(s) for 1 claimed fix(es) and 1 stale claim(s), none for a-1, a-2', 'a value that is no list holds no check');
  same(fix.edits(true), [needsAttention('a-1'), needsAttention('a-2')], 'a later verdict with no check withdraws an earlier confirmation');
  same(fix.judge({ fix_checks: [check('a-1', true), check('a-2', true)] }), {
    reachable: null, thin: false, open: false, evidence: '2 check(s) for 1 claimed fix(es) and 1 stale claim(s)',
    contraDetail: 'unclosed=0', score: '2 fix check(s)', reachNote: '',
  }, 'one check for each claim is not thin');
  same(fix.edits(true), [{ planPath: 'P.md', id: 'a-1', value: 'fixed' }, { planPath: 'P.md', id: 'a-2', value: 'stale' }], 'a landed block syncs fixed and stale, and a SKIPPED entry gets no edit');
  fix.judge({ fix_checks: [check('a-1', false), check('a-2', true)] });
  same(fix.edits(true), [{ planPath: 'P.md', id: 'a-1', value: 'needs-attention' }, { planPath: 'P.md', id: 'a-2', value: 'stale' }], 'an entry whose latest fix check is open never syncs fixed');
  fix.record({ results: [{ issue_id: 'a-1', status: 'SKIPPED' }] });
  same(fix.claimed(), [], 'a later SKIPPED report withdraws the fix, as a FAILED one does');
  same(fix.edits(true), [{ planPath: 'P.md', id: 'a-2', value: 'stale' }], 'and leaves the entry open');
  const logged = [];
  const pass = fixTracker({ id: 'pass', blocks: [{ planPath: 'A.md', issues: ['a-1'] }] }, (line) => logged.push(line));
  pass.record({ results: [{ issue_id: 'z-9', status: 'FIXED' }] });
  same(pass.edits(true), [], 'an id no member block lists gets no edit');
  ok(logged.length === 1 && logged[0].includes('issue z-9 was reported FIXED but belongs to no block in this pass'), `and the tracker logs it through the logLine it was given (got ${JSON.stringify(logged)})`);
  // The edits and the log lines of one landed block that reports each id FIXED and confirmed.
  const landedBlock = (issues, ids) => {
    const lines = [];
    const block = fixTracker({ id: 'blk', planPath: 'P.md', ...issues }, (line) => lines.push(line));
    block.record({ results: ids.map((issue_id) => ({ issue_id, status: 'FIXED' })) });
    block.judge({ fix_checks: ids.map((id) => check(id, true)) });
    return { edits: block.edits(true), dropped: block.dropped?.(true) ?? null, lines, unreported: block.unreportedIssues() };
  };
  const stray = landedBlock({ issues: ['a-1', 'a-2'] }, ['a-1', 'blk-a-1', '[a-2]']);
  same(stray.edits, [{ planPath: 'P.md', id: 'a-1', value: 'fixed' }], 'a single block edits only the ids its row lists');
  same(stray.lines, ['blk-a-1', '[a-2]'].map((id) => `  ⚠ blk: issue ${id} was reported FIXED but is no entry of this block — no status edit, so set the "- status:" of the entry it stands for to fixed by hand`), 'and logs each id its row does not list, with the status to set, since a stopped run has no nextStep');
  same(stray.dropped, [{ id: 'blk-a-1', value: 'fixed' }, { id: '[a-2]', value: 'fixed' }], 'and hands back each such id with the status it would have synced');
  const mixed = fixTracker({ id: 'blk', planPath: 'P.md', issues: ['a-1'] }, () => {});
  mixed.record({ results: [{ issue_id: 'x-1', status: 'FIXED' }, { issue_id: 'x-2', status: 'SKIPPED' }, { issue_id: 'x-3', status: 'FAILED' }, { issue_id: 'x-4', status: 'STALE' }] });
  same(mixed.dropped?.(false, new Set(['x-4'])), [{ id: 'x-1', value: 'needs-attention' }, { id: 'x-3', value: 'needs-attention' }, { id: 'x-4', value: 'stale' }],
    'a parked block hands back the park\'s statuses, a superseded id stale, and no id whose status stays as it is');
  eq(stray.unreported, null, 'a single block lists no unreported entry, since its ids include entries that are not ACTIONABLE');
  same(landedBlock({ issues: [] }, ['a-1']).edits, [], 'an empty list holds no id, so it drops each one');
  for (const [what, issues] of [['no issues key', {}], ['issues null, as the engine maps an absent key', { issues: null }]]) {
    const unchecked = landedBlock(issues, ['a-1', 'z-9']);
    same(unchecked.edits.map((e) => e.id), ['a-1', 'z-9'], `a row with ${what} keeps each edit`);
    same(unchecked.dropped, [], `a row with ${what} drops no id`);
    same(unchecked.lines, ['  ⚠ blk: its args row lists no issue ids, so the ids of its 2 issue status edit(s) were not checked against the block'], `a row with ${what} logs that its ids were not checked`);
  }
  same(landedBlock({}, []).lines, [], 'a row with no list and no edit logs nothing');
}

section('records.mjs: reachedBuild and fileTracker');
{
  eq(reachedBuild({}), true, 'an empty return reached its build');
  eq(reachedBuild(null), false, 'a dead return did not');
  eq(reachedBuild({ plan_obtained: false }), false, 'a return that halted on its plan did not');
  eq(reachedBuild({ needs_user: true }), false, 'an escalated return did not');
  const files = fileTracker();
  files.record(1, { earlier_files: false, dismissed_count: 0, plan_amendments: 0 });
  same(files.absent(), { dismissed: true, amended: true }, 'a round 1 that found neither file and wrote none leaves both absent');
  files.record(2, { dismissed_count: 1, plan_amendments: 0 });
  same(files.absent(), { dismissed: false, amended: true }, 'a later append ends the absence of that file alone');
  const dead = fileTracker();
  dead.record(1, null);
  same(dead.absent(), { dismissed: false, amended: false }, 'a dead round 1 leaves both unknown');
}

section('records.mjs: pulledTracker');
{
  const logged = [];
  const config = {
    PLAN_FILES: ['E:/b/own.md'], PULLED_ID: /^[a-z0-9]+(?:-[a-z0-9]+)*-\d+$/, PULLED_STATUSES: ['FIXED', 'STALE', 'FAILED'],
    pulledEntryBlock: (id) => id.replace(/-\d+$/, ''), pulledEntryFile: (id) => `E:/b/${id.replace(/-\d+$/, '')}.md`,
    pulledMark: (blockId) => `run#${blockId}`, logLine: (line) => logged.push(line),
  };
  const pulled = pulledTracker({ id: 'blk' }, config);
  pulled.record({ pulled_results: [{ issue_id: 'other-1', status: 'FIXED' }, { issue_id: 'own-1', status: 'FIXED' }, { issue_id: 'other-2', status: 'SKIPPED' }] });
  same(pulled.ids(), ['other-1'], 'an entry of a file this run builds and a status outside the pulled statuses are ignored');
  same(logged, [
    '  ⚠ blk: pulled result {"issue_id":"own-1","status":"FIXED"} names no backlog entry or status → ignored',
    '  ⚠ blk: pulled result {"issue_id":"other-2","status":"SKIPPED"} names no backlog entry or status → ignored',
  ], 'and each ignored result is logged');
  same(pulled.judge({ pulled_checks: [{ issue_id: 'other-1', actually_fixed: true }] }), [], 'a confirmed claim is not refuted');
  same(pulled.edits(true, false), [
    { planPath: 'E:/b/other.md', id: 'other-1', key: 'status', value: 'fixed', expectPulled: 'run#blk' },
    { planPath: 'E:/b/other.md', id: 'other-1', key: 'pulled', value: null, expectPulled: 'run#blk' },
    { planPath: 'E:/b/other.md', id: 'other', key: 'status', value: 'done', expectNoOpen: true },
  ], 'a confirmed fix of a landed block syncs fixed, removes its pulled line and closes its file once no entry is open');
  same(pulled.edits(true, true), [], 'a park branch that holds the fix keeps the entry as it is');
  same(pulled.judge({ pulled_checks: [{ issue_id: 'other-1', actually_fixed: false }] }), ['other-1'], 'a refuted claim is returned');
  same(pulled.edits(true, false), [
    { planPath: 'E:/b/other.md', id: 'other-1', key: 'status', value: 'needs-attention', expectPulled: 'run#blk' },
    { planPath: 'E:/b/other.md', id: 'other-1', key: 'pulled', value: null, expectPulled: 'run#blk' },
  ], 'and it syncs needs-attention and leaves its file open');
  same(pulled.ledger(), [{ issue_id: 'other-1', status: 'FIXED', confirmed: false }], 'the ledger marks a refuted claim unconfirmed');
  same(pulled.judge({ pulled_checks: [{ issue_id: 'other-1', actually_fixed: false }, { issue_id: 'other-1', actually_fixed: true }] }), ['other-1'], 'two checks of one id that disagree refute its claim');
  const named = pulledTracker({ id: 'blk' }, config);
  named.judge({ pulled_checks: [{ issue_id: 'other-1', actually_fixed: true }] });
  same(named.edits(true, false).map((e) => `${e.id} ${e.key}=${e.value}`), ['other-1 status=needs-attention', 'other-1 pulled=null'], 'an id only a verdict named waits for the user');
  logged.length = 0;
  pulled.judge({ pulled_checks: [] });
  same(logged, ['  ⚠ blk: acceptance returned no pulled_check for other-1 → each stays unconfirmed'], 'a verdict that checks no reported id logs each one');
}

section('records.mjs: judgePlanAcceptance');
{
  same(judgePlanAcceptance({ reachable: true, evidence_recorded: true }), {
    reachable: true, thin: false, open: false, evidence: 'evidence_recorded=true', contraDetail: 'reachable=true', score: '', reachNote: 'reachable=true, ',
  }, 'a reachable verdict with its evidence recorded is neither thin nor open');
  same(judgePlanAcceptance(null), {
    reachable: false, thin: true, open: true, evidence: 'evidence_recorded=undefined', contraDetail: 'reachable=undefined', score: '', reachNote: 'reachable=undefined, ',
  }, 'a dead verdict is thin and open');
}

section('records.mjs: landingOf, the landing notes and landedRecovery');
{
  const sha = 'a'.repeat(40);
  eq(SHA_PATTERN.test(sha), true, 'a commit id may have 40 hex digits');
  eq(SHA_PATTERN.test('b'.repeat(64)), true, 'a commit id may have 64 hex digits');
  eq(SHA_PATTERN.test('a'.repeat(41)), false, 'a commit id never has 41 hex digits');
  eq(SHA_PATTERN.test('A'.repeat(40)), true, 'a commit id may have uppercase hex digits');
  eq(trimmedText('  x '), 'x', 'trimmedText trims a string');
  eq(trimmedText(7), '', 'trimmedText gives the empty text for another value');
  same(landingOf({ committed: true, commit_sha: sha, commit_subject: 't', pass: true }),
    { committed: true, sha, subject: 't', claimed: true, state: 'committed' }, 'committed=true beside a commit id is committed');
  same(landingOf({ committed: false, commit_sha: sha }),
    { committed: false, sha: '', subject: '', claimed: false, state: 'refused' }, 'committed=false is refused, whatever the sha');
  same(landingOf({ committed: true, commit_sha: 'HEAD', commit_subject: 't', pass: true }),
    { committed: true, sha: '', subject: 't', claimed: true, state: 'unverified' }, 'committed=true beside no commit id is unverified');
  same(landingOf({ committed: true, commit_sha: '', commit_subject: '', pass: true, tree_matches: true }),
    { committed: true, sha: '', subject: '', claimed: false, state: 'no-op' }, 'the no-op shape is a no-op');
  same(Object.keys(LANDED_STATUS), ['refused', 'committed', 'unverified', 'no-op'], 'each landing state has a ledger status');
  eq(landedNote(null), 'STAGED', 'stage mode');
  eq(landedNote({ state: 'committed', sha }), `COMMITTED ${sha}`, 'a commit names its sha');
  eq(landedNote({ state: 'refused' }), 'STAGED, its commit NOT made', 'a refused commit');
  eq(landedNote({ state: 'unverified' }), 'COMMIT UNVERIFIED', 'an unverified commit');
  eq(landedNote({ state: 'no-op' }), 'NO-OP, no commit', 'a no-op');
  const closing = (count) => entriesLeftNote('the closing acceptance', count);
  eq(closing(0), 'the closing acceptance left 0 backlog entries', 'no entry');
  eq(closing(1.5), 'the closing acceptance gave no usable count of the backlog entries it left', 'a fraction is no usable count');
  eq(closing(1), 'the closing acceptance left 1 backlog entry', 'one entry');
  eq(closing(2), 'the closing acceptance left 2 backlog entries', 'two entries');
  eq(closing(-1), 'the closing acceptance gave no usable count of the backlog entries it left', 'no usable count');
  same(landedRecovery({ sha }, 'git -C E:/repo', 'VIEW'), { landed: `COMMITTED as ${sha}`, view: `git -C E:/repo show --stat ${sha}`, reject: `revert it with \`git -C E:/repo revert ${sha}\`` }, 'a verified commit is shown and reverted by its sha');
  same(landedRecovery({ claimed: true }, 'git -C E:/repo', 'VIEW'), { landed: 'COMMITTED with no verified sha', view: 'git -C E:/repo log -1 --stat', reject: 'revert each commit it made with `git -C E:/repo revert <sha>`' }, 'a claimed commit with no verified sha is found from HEAD');
  same(landedRecovery(null, 'git -C E:/repo', 'VIEW'), { landed: 'STAGED', view: 'VIEW', reject: 'unstage and set its files aside' }, 'staged work is shown by the view the caller passes');
}

section('records.mjs: landingChecks and landingText');
{
  const sha = 'a'.repeat(40);
  const paths = { GIT: 'git -C E:/repo', acceptanceFile: (id, r) => `ACC-${id}-r${r}`, commitFile: (id) => `COMMIT-${id}` };
  const p = { id: 'blk', title: 'the title' };
  const names = (acc) => landingChecks(p, 2, acc, landingOf(acc), paths).map((c) => c.name);
  same(names({ committed: true, commit_sha: sha, commit_subject: 'the title', pass: true, tree_matches: true, tree_clean: true }), [], 'a commit that landed as asked fails no check');
  same(names({ committed: false }), ['not committed'], 'a refused commit');
  eq(landingChecks(p, 2, { committed: false }, landingOf({ committed: false }), paths)[0].text,
    "committed=false. A commit hook or commit signing may have refused the commit. The block's work is STAGED and not committed, and the hook output is in ACC-blk-r2. To keep the work, fix the cause, then run `git -C E:/repo commit -F COMMIT-blk`, whose one line is the block's title.",
    'a refused commit names its hook output and the command that commits the staged work');
  same(names({ committed: true, commit_sha: 'HEAD', commit_subject: 'the title', pass: true, tree_clean: true }), ['unverified sha'], 'no commit id');
  same(names({ committed: true, commit_sha: sha, commit_subject: 'other', pass: true, tree_matches: false, tree_clean: false }), ['wrong subject', 'tree changed', 'tree dirty'], 'the three checks of a verified commit, in order');
  eq(landingText([]), '', 'no failed check gives no text');
  eq(landingText([{ name: 'a', text: 'A.' }, { name: 'b', text: 'B.' }]), ' Its commit failed 2 landing check(s): (1) a: A. (2) b: B.', 'the failed checks are numbered in order');
}

section('records.mjs: statusLines');
{
  const head = 'status-sync ';
  const edit = { planPath: 'P.md', id: 'a-1', key: 'status', value: 'fixed' };
  const oneLine = `${head}${JSON.stringify([edit])}`;
  const twoLength = `${head}${JSON.stringify([edit, edit])}`.length;
  same(statusLines([], head, 100), [], 'no edit gives no line');
  same(statusLines([edit, edit], head, twoLength), [`${head}${JSON.stringify([edit, edit])}`], 'two edits share one line when the bound is their exact length');
  same(statusLines([edit, edit], head, twoLength - 1), [oneLine, oneLine], 'one character less splits them');
  same(statusLines([edit], head, 1), [oneLine], 'an edit longer than the bound still gets its own line');
}
