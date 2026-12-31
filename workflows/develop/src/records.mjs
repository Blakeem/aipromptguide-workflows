// develop's record keeping: what the engine holds of a block from its agents' returns, and how a block's work landed.
// Each function reads its parameters alone, so a test calls it with no engine around it.
import { pathKey } from '../../shared/paths.mjs';
import { shPath } from '../../shared/tool-form.mjs';

/**
 * One fix entry's synced status, or '' for no edit. An id this run claimed FIXED maps as FIXED even when a
 * later round re-reported it STALE: that STALE is its own unstaged fix, so it closes only if the block lands.
 * A plain STALE closes only in a landed block too: a block that parks or blocks before acceptance never checked it.
 */
export function issueSyncStatus(status, claimedFixed, landed) {
  if (status === 'FIXED' || (status === 'STALE' && claimedFixed)) return landed ? 'fixed' : 'needs-attention';
  if (status === 'STALE') return landed ? 'stale' : 'needs-attention';
  if (status === 'FAILED') return 'needs-attention';
  return '';   // SKIPPED: the entry stays open, and its decision, pulled or parked-with line already says why
}

// `fixed` and `stale` each drop an entry from every later run, so a claim closes only when the last verdict confirmed it.
const confirmedStatus = (mapped, isConfirmed) => ((mapped === 'fixed' || mapped === 'stale') && !isConfirmed ? 'needs-attention' : mapped);

// Two checks of one id that disagree confirm nothing.
const recordCheck = (confirmed, check) => confirmed.set(check.issue_id, check.actually_fixed && confirmed.get(check.issue_id) !== false);

/**
 * A fix block's per-issue record across rounds. The engine never parses a block, so the statuses the
 * developer reports are the only record of which entries were touched.
 */
export function fixTracker(p, logLine) {
  const reported = new Map();     // issue id → the last status reported, across rounds
  // Each entry id's plan file, or null for a row that lists no ids. plan-edit.mjs applies a run's edits all or
  // nothing, so one edit of an id its plan file lacks would block every status of the run.
  const listed = p.blocks ?? (p.issues ? [p] : null);
  const owners = listed && new Map(listed.flatMap((b) => b.issues.map((id) => [id, b.planPath])));
  const ownerOf = (id) => (owners ? owners.get(id) : p.planPath);
  // Ever claimed FIXED, monotonic. A later round that re-reports an id STALE (its own round-1 fix closed
  // it) must not withdraw that fix from verification while its diff still sits unstaged: an empty claim
  // list makes the root-cause re-derivation vacuous and stages unverified code.
  const claimedEver = new Set();
  // Only the latest verdict confirms, since each acceptance prompt asks for one check per live claim.
  const confirmed = new Map();    // issue id → the latest verdict's actually_fixed
  // A STALE report closes its entry once the block lands, so acceptance confirms it too. One still in
  // claimedEver is this block's own fix and is already on the FIXED list.
  const stale = () => [...reported].filter(([id, s]) => s === 'STALE' && !claimedEver.has(id)).map(([id]) => id);
  // A later FAILED or SKIPPED report withdraws the fix, so acceptance must not hold the block open on it.
  const claimed = () => [...claimedEver].filter((id) => !['FAILED', 'SKIPPED'].includes(reported.get(id)));
  const unreported = (ids) => [...ids].filter((id) => !reported.has(id));
  const changes = (landed, superseded = new Set()) => [...reported].map(([id, status]) => {
    const mapped = issueSyncStatus(status, claimedEver.has(id), landed);
    return { id, status, value: superseded.has(id) ? 'stale' : confirmedStatus(mapped, confirmed.get(id) === true) };
  }).filter(({ value }) => value);
  return {
    /** This round's results, recorded before any halt so an escalated block still reaches the ledger. */
    record(dev) {
      for (const r of Array.isArray(dev.results) ? dev.results : []) {
        if (r && typeof r.issue_id === 'string' && typeof r.status === 'string') {
          reported.set(r.issue_id, r.status);
          if (r.status === 'FIXED') claimedEver.add(r.issue_id);
        }
      }
    },
    ledger: () => [...reported].map(([issue_id, status]) => ({ issue_id, status })),
    /** The developer's last report per id, which a later round starts from. */
    reported: () => [...reported],
    claimed,
    stale,
    skipped: () => [...reported].filter(([, s]) => s === 'SKIPPED').map(([id]) => id),
    failed: () => [...reported].filter(([, s]) => s === 'FAILED').map(([id]) => id),
    // A single block's ids include entries that are not ACTIONABLE, so its acceptance finds its unreported entries itself.
    unreportedIssues: () => (p.blocks ? unreported(p.blocks.flatMap((b) => b.issues)) : null),
    lastFixed: () => [...reported].filter(([, s]) => s === 'FIXED').map(([id]) => id),
    unreported,
    /** The verdict's fix checks. Each verdict, not just a pass, replaces the last one's checks, so a claim the latest verdict did not check stays unconfirmed. */
    judge(acc) {
      const checks = Array.isArray(acc?.fix_checks) ? acc.fix_checks : [];
      confirmed.clear();
      for (const c of checks) {
        if (typeof c?.issue_id === 'string' && typeof c?.actually_fixed === 'boolean') recordCheck(confirmed, c);
      }
      const openChecks = checks.filter((c) => c?.actually_fixed === false).length;
      const claimedIds = claimed();
      const staleIds = stale();
      // By id, since a check of an entry with no live claim, or a second check of one id, would fill a count.
      const uncheckedIds = [...claimedIds, ...staleIds].filter((id) => !confirmed.has(id));
      return {
        reachable: null,
        thin: uncheckedIds.length > 0,
        open: openChecks > 0,
        evidence: `${checks.length} check(s) for ${claimedIds.length} claimed fix(es)${staleIds.length ? ` and ${staleIds.length} stale claim(s)` : ''}${uncheckedIds.length ? `, none for ${uncheckedIds.join(', ')}` : ''}`,
        contraDetail: `unclosed=${openChecks}`,
        score: `${checks.length} fix check(s)`,
        reachNote: '',
      };
    },
    /**
     * One `{ planPath, id, value }` per entry whose status changes. A superseded entry syncs `stale` with no
     * check, since a newer park entry's branch holds its work.
     */
    edits(landed, superseded) {
      const out = [];
      for (const { id, status, value } of changes(landed, superseded)) {
        if (ownerOf(id)) out.push({ planPath: ownerOf(id), id, value });
        else logLine(`  ⚠ ${p.id}: issue ${id} was reported ${status} but ${p.blocks ? 'belongs to no block in this pass' : 'is no entry of this block'} — no status edit, so set the "- status:" of the entry it stands for to ${value} by hand`);
      }
      if (!owners && out.length) logLine(`  ⚠ ${p.id}: its args row lists no issue ids, so the ids of its ${out.length} issue status edit(s) were not checked against the block`);
      return out;
    },
    /** One `{ id, value }` per id that `edits` drops, so the run's return can say which status no edit holds. */
    dropped: (landed, superseded) => changes(landed, superseded).filter(({ id }) => !ownerOf(id)).map(({ id, value }) => ({ id, value })),
  };
}

// A round 1 that halted on its plan (plan_obtained=false, the value the engine halts on) or escalated may have stopped before the steps that report
// earlier_files or empty the PULLED file, so its default values prove nothing about either file.
export const reachedBuild = (ret) => ret != null && ret.plan_obtained !== false && ret.needs_user !== true;

/**
 * Which of a block's DISMISSED and AMENDED files the engine knows do not exist. A file is absent only when the
 * round-1 developer of this launch found neither before it wrote and every developer return since reported
 * appending nothing to it. A dead or unusable return, a round 1 that never reached its build (see `reachedBuild`),
 * and any other value leave both unknown.
 */
export function fileTracker() {
  let startedEmpty = false;
  let dismissedWritten = false;
  let amendedWritten = false;
  return {
    /** Records one developer return in order, round 1 first. A null return is a dead developer. */
    record(round, dev) {
      if (round === 1) startedEmpty = reachedBuild(dev) && dev.earlier_files === false;
      if (dev?.dismissed_count !== 0) dismissedWritten = true;
      if (dev?.plan_amendments !== 0) amendedWritten = true;
    },
    absent: () => ({ dismissed: startedEmpty && !dismissedWritten, amended: startedEmpty && !amendedWritten }),
  };
}

/**
 * The backlog entries a proactive round-1 developer took beside its block. The engine never reads the PULLED file,
 * so the developer's reports and the verdicts' checks are its only record of them. An entry syncs as `issueSyncStatus`
 * maps a fix issue, and only when the last verdict confirmed its claim. Every outcome but a park branch that holds or
 * may hold the entry's fix also removes its `- pulled:` line, so a later run can take the entry again.
 */
export function pulledTracker(p, { PLAN_FILES, PULLED_ID, PULLED_STATUSES, pulledEntryFile, pulledEntryBlock, pulledMark, logLine }) {
  const reported = new Map();    // entry id → the developer's last status
  // Ever claimed FIXED: a later STALE of such an id is the block's own fix, as fixTracker's claimedEver records.
  const claimedEver = new Set();
  // Only the latest verdict confirms, since a later round may have changed an entry an earlier verdict checked.
  const confirmed = new Map();   // entry id → the latest verdict's actually_fixed
  const checked = new Set();     // every id any verdict checked, so an entry the developer never reported still syncs
  // An id outside the backlog id shape, or one in a file this run builds as a block, names no entry plan-pull.mjs lists.
  const runFiles = new Set(PLAN_FILES.map(pathKey));
  const usable = (id) => typeof id === 'string' && PULLED_ID.test(id) && !runFiles.has(pathKey(pulledEntryFile(id)));
  const ids = () => [...new Set([...reported.keys(), ...checked])];
  // The first report is round 1's. A round-1 developer that reached its build and listed nothing emptied the PULLED file or never made it.
  let firstListEmpty = null;
  // A park's branch holds an entry's fix only while the developer's last report still claims the block's own change closed it.
  const onBranch = () => ids().filter((id) => claimedEver.has(id) && reported.get(id) !== 'FAILED');
  return {
    /** This round's reports, recorded before any halt so a parked or blocked block still syncs its pulled entries. */
    record(dev) {
      if (firstListEmpty === null) firstListEmpty = reachedBuild(dev) && Array.isArray(dev.pulled_results) && dev.pulled_results.length === 0;
      for (const r of Array.isArray(dev.pulled_results) ? dev.pulled_results : []) {
        if (!usable(r?.issue_id) || !PULLED_STATUSES.includes(r?.status)) {
          logLine(`  ⚠ ${p.id}: pulled result ${String(JSON.stringify(r)).slice(0, 200)} names no backlog entry or status → ignored`);
          continue;
        }
        reported.set(r.issue_id, r.status);
        if (r.status === 'FIXED') claimedEver.add(r.issue_id);
      }
    },
    /**
     * Each verdict replaces the last one's checks, so an id the latest verdict did not check stays unconfirmed.
     * Returns the ids whose FIXED or STALE claim this verdict refuted.
     */
    judge(acc) {
      const checks = Array.isArray(acc?.pulled_checks) ? acc.pulled_checks : [];
      confirmed.clear();
      for (const c of checks) {
        if (!usable(c?.issue_id) || typeof c?.actually_fixed !== 'boolean') continue;
        recordCheck(confirmed, c);
        checked.add(c.issue_id);
      }
      const unchecked = [...reported.keys()].filter((id) => !checks.some((c) => c?.issue_id === id));
      if (unchecked.length) logLine(`  ⚠ ${p.id}: acceptance returned no pulled_check for ${unchecked.join(', ')} → each stays unconfirmed`);
      return [...reported].filter(([id, status]) => status !== 'FAILED' && confirmed.get(id) === false).map(([id]) => id);
    },
    /** The developer's last report per id, for the acceptance prompt. */
    reported: () => [...reported],
    ids,
    /** True once round 1 listed no entry and no later report or verdict names one, so the PULLED file lists none. */
    none: () => firstListEmpty === true && ids().length === 0,
    onBranch,
    ledger: () => ids().map((id) => ({ issue_id: id, status: reported.get(id) ?? 'UNREPORTED', confirmed: confirmed.get(id) === true })),
    /**
     * The status edit and the `- pulled:` removal of each entry, apart from the entries a park's branch holds or may hold.
     * Each expects this block's mark, since a report or a verdict may name an entry this block never marked.
     */
    edits(landed, keptOnBranch) {
      const held = new Set(keptOnBranch ? onBranch() : []);
      const expectPulled = pulledMark(p.id);
      // The backlog file of each entry this block closes, whose block is done once it holds no open entry.
      const closedFiles = new Map();
      const entryEdits = ids().filter((id) => !held.has(id)).flatMap((id) => {
        const mapped = issueSyncStatus(reported.get(id), claimedEver.has(id), landed);
        // An id only a verdict named has no mapped status, and it waits for the user as an unconfirmed claim does.
        const value = confirmedStatus(mapped, confirmed.get(id) === true) || 'needs-attention';
        const planPath = pulledEntryFile(id);
        if (value !== 'needs-attention') closedFiles.set(pulledEntryBlock(id), planPath);
        return [{ planPath, id, key: 'status', value, expectPulled }, { planPath, id, key: 'pulled', value: null, expectPulled }];
      });
      // plan-edit applies it only once every entry of the file is closed, which only the file shows when the run is folded.
      const fileEdits = [...closedFiles].map(([id, planPath]) => ({ planPath, id, key: 'status', value: 'done', expectNoOpen: true }));
      return [...entryEdits, ...fileEdits];
    },
  };
}

/** A feature or section verdict: its reachability, and what makes a pass thin or self-contradicting. */
export function judgePlanAcceptance(acc) {
  return {
    reachable: acc?.reachable === true,
    thin: acc?.evidence_recorded !== true,
    open: acc?.reachable !== true,
    evidence: `evidence_recorded=${acc?.evidence_recorded}`,
    contraDetail: `reachable=${acc?.reachable}`,
    score: '',
    reachNote: `reachable=${acc?.reachable}, `,
  };
}

// A commit id. SHA-1 ids are 40 hex digits and SHA-256 ids are 64.
export const SHA_PATTERN = /^[0-9a-f]{40}([0-9a-f]{24})?$/i;
export const trimmedText = (value) => (typeof value === 'string' ? value.trim() : '');

/**
 * How a commit-mode verdict landed its block. Only committed=true beside a sha of commit-id shape names a
 * commit, since a sha beside committed=false may be HEAD before this block, whose revert would undo accepted
 * work. `claimed` means the verdict reports some commit, verified or not. committed=true is a no-op only in the
 * no-op shape the prompt asks for, since a fail must return committed=false and a no-op has the reviewed tree.
 */
export function landingOf(acc) {
  const committed = acc.committed === true;
  const reportedSha = trimmedText(acc.commit_sha);
  const subject = trimmedText(acc.commit_subject);
  const sha = committed && SHA_PATTERN.test(reportedSha) ? reportedSha : '';
  const noOpShape = acc.pass === true && reportedSha === '' && subject === '' && acc.tree_matches === true;
  const claimed = committed && !noOpShape;
  let state = 'no-op';
  if (!committed) state = 'refused';
  else if (sha) state = 'committed';
  else if (claimed) state = 'unverified';
  return { committed, sha, subject, claimed, state };
}

/**
 * How a halt names a block's landed work and how the operator inspects and rejects it. A claimed commit with
 * no verified sha is found from HEAD, never reverted by a guessed id. `landing` is null in stage mode. `GIT` is the
 * git call with the repo path quoted, which every command here and in landingChecks starts with. `stagedView` is
 * the command that shows the staged work. A caller that holds the index's tree from before this acceptance staged
 * builds it from that tree, so staged work then diffs without the earlier accepted blocks.
 */
export function landedRecovery(landing, GIT, stagedView) {
  if (landing?.sha) {
    return { landed: `COMMITTED as ${landing.sha}`, view: `${GIT} show --stat ${landing.sha}`, reject: `revert it with \`${GIT} revert ${landing.sha}\`` };
  }
  if (landing?.claimed) {
    return { landed: 'COMMITTED with no verified sha', view: `${GIT} log -1 --stat`, reject: `revert each commit it made with \`${GIT} revert <sha>\`` };
  }
  return { landed: 'STAGED', view: stagedView, reject: 'unstage and set its files aside' };
}

// An accepted block's ledger status in commit mode, by its landing state.
export const LANDED_STATUS = {
  refused: 'done (staged, its commit not made)',
  committed: 'done (committed)',
  unverified: 'done (commit unverified)',
  'no-op': 'done (no-op, nothing to commit)',
};

// A block landed by an acceptance that sorts its gaps names in its ledger status the entries it left, which the operator reports.
export const entriesLeftNote = (acceptance, count) => (Number.isInteger(count) && count >= 0
  ? `${acceptance} left ${count} backlog entr${count === 1 ? 'y' : 'ies'}`
  : `${acceptance} gave no usable count of the backlog entries it left`);

/** What an accepted pass did with its work, for its log line. `landing` is null in stage mode. */
export function landedNote(landing) {
  if (!landing) return 'STAGED';
  return {
    refused: 'STAGED, its commit NOT made',
    committed: `COMMITTED ${landing.sha}`,
    unverified: 'COMMIT UNVERIFIED',
    'no-op': 'NO-OP, no commit',
  }[landing.state];
}

/**
 * Every landing check a commit-mode pass fails, in the order its halt reason names them, each quoting the
 * value acceptance reported. The subject and tree checks need a verified sha. The dirty-tree check needs
 * committed=true, a no-op included, since a refused commit leaves its reviewed work staged and so listed.
 * Empty when the commit landed as asked.
 */
export function landingChecks(p, round, acc, landing, { GIT, acceptanceFile, commitFile }) {
  const checks = [];
  if (!landing.committed) {
    checks.push({ name: 'not committed', text: `committed=${JSON.stringify(acc.committed)}. A commit hook or commit signing may have refused the commit. The block's work is STAGED and not committed, and the hook output is in ${acceptanceFile(p.id, round)}. To keep the work, fix the cause, then run \`${GIT} commit -F ${shPath(commitFile(p.id))}\`, whose one line is the block's title.` });
  }
  if (landing.state === 'unverified') {
    checks.push({ name: 'unverified sha', text: `commit_sha=${JSON.stringify(acc.commit_sha)} beside commit_subject=${JSON.stringify(acc.commit_subject)} names no commit id, so the engine cannot tell which commit, if any, holds the work. A no-op reports a blank sha and subject with tree_matches=true, and this verdict reported tree_matches=${JSON.stringify(acc.tree_matches)}. Find the commit, if any, with \`${GIT} log -1 --stat\`.` });
  }
  if (landing.sha && landing.subject !== p.title) {
    checks.push({ name: 'wrong subject', text: `commit_subject=${JSON.stringify(acc.commit_subject)} is not the block's title ${JSON.stringify(p.title)}. A commit-msg hook may have rewritten the message.` });
  }
  if (landing.sha && acc.tree_matches !== true) {
    checks.push({ name: 'tree changed', text: `tree_matches=${JSON.stringify(acc.tree_matches)}. The commit's tree is not the tree acceptance staged and reviewed. A pre-commit hook may have rewritten and re-staged files, so the commit may hold changes no reviewer passed. ${acceptanceFile(p.id, round)} names both tree ids, and \`${GIT} diff <staged tree id> ${landing.sha}\` shows what changed between them.` });
  }
  if (landing.committed && acc.tree_clean !== true) {
    checks.push({ name: 'tree dirty', text: `tree_clean=${JSON.stringify(acc.tree_clean)}. The working tree is not clean after the commit step. A commit hook, the gate run, or a block file acceptance did not stage may have left these changes, and the next block would judge them as its own. \`${GIT} status --porcelain\` lists them. Inspect each change before you commit it or set it aside.` });
  }
  return checks;
}

/** The failed landing checks as halt-reason text, numbered in check order, or '' when none failed. */
export function landingText(checks) {
  if (!checks.length) return '';
  return ` Its commit failed ${checks.length} landing check(s): ${checks.map((c, i) => `(${i + 1}) ${c.name}: ${c.text}`).join(' ')}`;
}

/** One block's status edits as STATUS_LOG lines: whole edits in order, packed greedily up to STATUS_LINE_MAX chars. */
export function statusLines(edits, STATUS_LOG, STATUS_LINE_MAX) {
  const headLength = STATUS_LOG.length + 1;
  const lines = [];
  let batch = [];
  let lineLength = headLength;
  for (const edit of edits) {
    // An array's JSON spends one char per element beyond the element: its ',' or the closing ']'.
    const editLength = JSON.stringify(edit).length + 1;
    if (batch.length && lineLength + editLength > STATUS_LINE_MAX) {
      lines.push(STATUS_LOG + JSON.stringify(batch));
      batch = [];
      lineLength = headLength;
    }
    batch.push(edit);
    lineLength += editLength;
  }
  if (batch.length) lines.push(STATUS_LOG + JSON.stringify(batch));
  return lines;
}
