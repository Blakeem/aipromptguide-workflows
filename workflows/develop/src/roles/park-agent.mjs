// The park agent role: its return schema and its prompt builder, which reads only its input record, its call values and the hand-off unit's exports.
// Its return holds saved, cleared, gates_green, commit_sha and entry_written, for a fix block superseded_entries, and the optional notes. The parked work lives on its branch and in its backlog entry.
import { REPLACE_NOTE_RELAUNCH, WROTE_NOTE } from '../../../shared/bus/file-transport.mjs';
import { SHA_PATTERN, trimmedText } from '../records.mjs';

// Park saves then clears, so every exit leaves a clean tree and the round-1 clean-baseline check holds
// unconditionally, resume included.
// Per mode, because only a fix block's park supersedes the branches its round 1 restored.
export const parkSchema = (mode) => ({
  type: 'object',
  required: ['saved', 'cleared', 'gates_green', 'commit_sha', 'entry_written', ...(mode === 'fix' ? ['superseded_entries'] : [])],
  properties: {
    saved:       { type: 'boolean', description: 'true ONLY if step 1 made the commit, the branch points at it, and its tree differs from its first parent\'s tree. If false over work in the tree, you must NOT have cleared the tree.' },
    cleared:     { type: 'boolean', description: 'true if `git diff` is empty and no untracked file the block created remains after step 2, apart from build output and caches. A tree that held no work returns true.' },
    gates_green: { type: 'boolean', description: 'true if the BUILD gate passes again after clearing (the tree is safe for what comes next)' },
    commit_sha:  { type: 'string', description: 'the full id of the commit step 1 made, as commit-tree printed it, or "" when it made none' },
    entry_written: { type: 'boolean', description: 'true ONLY if step 3 appended the backlog entry and the tool reported success' },
    ...(mode === 'fix' ? {
      superseded_entries: { type: 'array', items: { type: 'string' }, description: 'the id of each entry whose RESTORED branch step 1 deleted, or [] when step 1 made no commit or deleted none' },
    } : {}),
    notes:       { type: 'string' },
  },
});

const namesCommit = (ret) => SHA_PATTERN.test(trimmedText(ret.commit_sha));
export const supersededIds = (value) => (Array.isArray(value) ? value.map(trimmedText).filter(Boolean) : []);
// The rules contradictionIn reads. The commit id is the one proof that the branch holds the work, so each half without the other leaves that unknown.
// Per mode, as parkSchema is: a park deletes a restored branch only after its commit holds that work.
export const parkContradictions = (mode) => [
  { says: 'saved false with a commit id', holds: (ret) => ret.saved !== true && namesCommit(ret) },
  { says: 'saved true with no full commit id', holds: (ret) => ret.saved === true && !namesCommit(ret) },
  ...(mode === 'fix' ? [{ says: 'superseded entries with no commit', holds: (ret) => !namesCommit(ret) && supersededIds(ret.superseded_entries).length > 0 }] : []),
];

// `needsUser` marks a block whose developer escalated a user-only question, whatever halt parked it.
// `fixedIds` are the entries the developer's last report gave FIXED.
export const parkPrompt = ({ PROACTIVE, COMMIT, slug, REPO, STATE_DIR, BACKLOG_DIR, pulledMark, shq, quotedCommands, dismissedFile, amendedFile, pulledFile, parkIndexFile, parkMessageFile, backlogFile, unfinishedBranch, RETIRED_MARK, ENV, GATE_RUN, entryNew, entryFill, DECISION_RULE, pulledLine, BRANCH_ENTRIES, ownContinues, NOTHING_ABSENT, parkReason, parkWhat, parkBuildable, unbuildableWhy, originOf, unreportedPulled }, p, { lastReviewPath, escalated, haltKind, haltText, stopsRun, needsUser, closingRecorded = [], heldHalt = false, fixedIds = [], pulledIds = [], pulledKnown = [], pulledNone = false, absent = NOTHING_ABSENT }) => {
  const branch = unfinishedBranch(p.id);
  const index = parkIndexFile(p.id);
  const message = parkMessageFile(p.id);
  const userOnly = escalated && needsUser;
  // The operator picks a held park's route, so each branch its round 1 restored then stays.
  const unheldFix = p.mode === 'fix' && !heldHalt;
  // Round 1 restored branches only for a block that continues parked work, and the new commit then supersedes them.
  const restoredBranches = unheldFix && ownContinues(p);
  const buildable = parkBuildable(p);
  // The command renders a flag only for a file that may exist, so the rule names only the rendered flags.
  const ledgerFlag = absent.dismissed ? '' : ` --ledger ${shq(dismissedFile(p.id))}`;
  const amendedFlag = absent.amended ? '' : ` --amended ${shq(amendedFile(p.id))}`;
  const fileLines = [
    absent.dismissed ? null : { rule: `--ledger only when ${dismissedFile(p.id)} exists`, reads: 'declined findings' },
    absent.amended ? null : { rule: `--amended only when ${amendedFile(p.id)} exists`, reads: 'plan amendments' },
  ].filter(Boolean);
  const linesRule = fileLines.length
    ? `\n   Pass ${fileLines.map((l) => l.rule).join(', and ')}, so the block built from this entry reads this block's ${fileLines.map((l) => l.reads).join(' and ')}.
   A line that starts with "${RETIRED_MARK('<n>')}", or an amendment whose heading starts with
   "## ${RETIRED_MARK('<n>')}", is retired and no longer in force, and the block built from this entry skips it.
   A file that holds only retired ones still exists, so pass its flag.`
    : '';
  const parkFile = shq(backlogFile(p.id));
  // A FAILED report may keep or revert an entry's restored work, so the working tree, which step 1e reads
  // before step 2 clears it, decides for a branch whose entries are not all FIXED.
  const restored = restoredBranches
    ? `
      This is a fix block, so its round 1 restored the work of each branch that the "- branch:" line of
      ${BRANCH_ENTRIES} names (print its entries with ${quotedCommands(p)}).
      The developer's last report gave FIXED to ${fixedIds.length ? fixedIds.join(', ') : 'no entry'}. A FAILED report may keep or revert an entry's restored work.
      Each distinct such branch other than ${branch} that \`git -C ${REPO} rev-parse --verify --quiet refs/heads/<it>\`
      resolves is RESTORED when its every such entry that names it is on that FIXED list, or when
      \`git -C ${REPO} diff --binary <it>^1 <it> | git -C ${REPO} apply -R --check\` succeeds, since the working tree
      then still holds its work. Add \`-p <its tip>\` after the other parents for each RESTORED branch, so its
      history stays in the new commit's. Every other branch and its entry stay as they are.`
    : '';
  const supersede = restoredBranches
    ? `
      Then delete each RESTORED branch with \`git -C ${REPO} branch -D <it>\`, since the new commit's history
      holds its work, and return superseded_entries = the id of each entry whose branch you deleted.`
    : '';
  return `
You are PARKING the plan block "${p.id}", which ${escalated
    ? `was halted: ${parkReason(haltKind, p.id)}`
    : 'did NOT land within its round budget, since its closing acceptance found a blocking gap'}. SAVE its work as a commit on the
branch ${branch}, then clear it from the tree${stopsRun
    ? `. The run stops after you (${escalated ? 'only the user can unblock it' : 'the blocks after this one depend on it'}), so leave the repo in a
known, buildable state the user can come back to`
    : ` so the REST OF THE RUN can continue: leftover work would fail the next block's blind review, which
scopes on the unstaged diff`}. Then append ONE backlog entry that links the branch.
${ENV}
STAGING CONTRACT:
  • staged index + HEAD  = ACCEPTED blocks (the baseline). Treat as known-good; do NOT touch. No command
    in step 1 writes the repo's own index. Step 2 removes from it only the intent-to-add entries of files
    this block created.
  • unstaged working tree = THIS block's unsuccessful work — the only thing you save and clear.
  • The only commits you make are step 1's, and only ${branch} points at them. ${COMMIT ? 'Only acceptance commits on HEAD\'s branch, and only a block it accepted.' : 'Nothing is EVER committed on HEAD\'s branch.'}

SAVE BEFORE YOU CLEAR. If the tree holds this block's work and step 1 cannot make its commit, STOP: leave
the tree exactly as it is, skip steps 2 and 3, and return saved=false, cleared=false, commit_sha "" and
entry_written=false.${restoredBranches
    ? ' Return superseded_entries=[] whenever step 1 makes no commit.'
    : unheldFix
      ? ' Return superseded_entries=[], since round 1 restored no branch.'
      : p.mode === 'fix'
        ? ' Return superseded_entries=[], since the operator picks this park\'s route once its halt is resolved, so every branch its round 1 restored stays as it is.'
        : ''} A tree that holds no work of this block is not a stop: step 1 says what to do.

PROCEDURE:
1. SAVE. Each command names the repo with \`-C\`, so it runs from any folder.
   a. Create ${STATE_DIR}/scratch/ if needed, then seed a temporary index file with a copy of the repo's index:
        \`cp "$(git -C ${REPO} rev-parse --path-format=absolute --git-path index)" "${index}"\`
      Each command below that sets \`GIT_INDEX_FILE\` reads and writes only that copy. Delete the copy and
      ${message} once step 1 ends, whichever way it ends.
   b. BASE, the new commit's first parent, is a commit of the accepted baseline. ${COMMIT
    ? `It is HEAD: \`git -C ${REPO} rev-parse HEAD\` prints it.`
    : `Run \`GIT_INDEX_FILE="${index}" git -C ${REPO} write-tree\`, which prints the staged index's tree (an
      intent-to-add entry takes no part in it). Then \`git -C ${REPO} commit-tree <that tree> -p HEAD -m "accepted baseline"\`
      prints BASE.`}
   c. Add the block's work to the copy with \`GIT_INDEX_FILE="${index}" git -C ${REPO} add -A\`. Then drop each
      untracked path that is build output or a cache with \`GIT_INDEX_FILE="${index}" git -C ${REPO} rm --cached -r -q -- <path>\`.
      Then \`GIT_INDEX_FILE="${index}" git -C ${REPO} write-tree\` prints WORK: the accepted baseline's tree
      plus this block's unstaged tracked edits and untracked files.
   d. TREE CHECK. When WORK is the tree that \`git -C ${REPO} rev-parse <BASE>^{tree}\` prints, the tree holds
      no work of this block. Make no commit, leave the branch as it is, return saved=false and
      commit_sha "", and continue at step 2.
   e. COMMIT. With the Write tool, write \`unfinished: \` followed by the block's title, which is the JSON string
      ${JSON.stringify(p.title)}, decoded, as the one line of ${message}, with no quotes and no other line.
      ${REPLACE_NOTE_RELAUNCH} When \`git -C ${REPO} rev-parse --verify --quiet refs/heads/${branch}\` prints a commit id, that
      earlier tip is the second parent, so earlier unfinished work stays in the branch's history: run
      \`git -C ${REPO} commit-tree <WORK> -p <BASE> -p <tip> -F ${message}\`. Otherwise run it without
      \`-p <tip>\`.${restored} The command prints NEW, and it runs no commit hook. Then run
      \`git -C ${REPO} update-ref refs/heads/${branch} <NEW>\`.
   f. Confirm \`git -C ${REPO} rev-parse ${branch}^{tree}\` prints WORK and \`git -C ${REPO} rev-parse ${branch}^1\`
      prints BASE. Return saved=true and commit_sha=NEW.${supersede}
2. CLEAR, only when step 1 made a commit. Restore every tracked file this block modified to the accepted
   baseline: \`git -C ${REPO} checkout -- <files>\`. Remove each \`git add -N\` intent-to-add file the block
   CREATED with \`git -C ${REPO} rm -f -q -- <file>\`: that drops the index entry and the file together.
   Deleting the file alone leaves the entry, and \`git diff\` stays non-empty. Delete each other untracked
   file the new commit holds: \`git -C ${REPO} diff --name-only --no-renames --diff-filter=A <BASE> <NEW>\` lists every
   file it adds, and \`git -C ${REPO} status --porcelain\` lists the untracked ones as \`??\`. Always name
   the files: an unpathed \`git reset\`, \`git rm\` or \`git clean\` touches the index, which holds the
   accepted baseline, or files the new commit does not hold. A file is safe to remove because the new
   commit holds it. When step 1 made no commit, clear nothing.
   Either way, confirm \`git -C ${REPO} diff\` is EMPTY and \`git -C ${REPO} status --porcelain\` lists no
   \`??\` file of this block apart from build output and caches, and return cleared=true only then. Then
   run the BUILD gate and record whether it is green. ${GATE_RUN(`park-${slug(p.id)}`)}
3. RECORD. Append ONE entry to ${backlogFile(p.id)} with this command:
     ${entryNew(parkFile, shq(p.id), `--file-ref '<the first path \`git -C ${REPO} diff --name-only ${branch}^1 ${branch}\` prints>' --category unfinished --size <trivial|small|medium|large: the work the gaps below leave> --decision <ACTIONABLE|NEEDS_USER> --branch ${shq(branch)} --origin ${shq(originOf(p))}${ledgerFlag}${amendedFlag}`)}
   Its --decision value follows the decision sentence at the end of this step.
${entryFill(parkFile, {
    title: '"unfinished: <block title>"',
    what: `<${parkWhat(p, { escalated, userOnly, kind: haltKind, haltText, closingRecorded, lastReviewPath })}>`,
    fixText: buildable
      ? 'Close the gaps the **What:** lists on top of the work the branch holds, so each block the "- origin:" line names meets its criteria. Round 1 of the block built from this file restores that work.'
      : `Fix mode cannot build this entry, since ${unbuildableWhy(p)}. Set this entry's "- status:" to stale and set each block the "- origin:" line names back to todo, which rebuilds it under its own gate.`,
  }, '   ')}
   When step 1 made no commit, this park saved no work to restore, so pass no --branch, even
   when ${branch} holds an earlier park's work, pass --file-ref the path ${p.blocks ? p.blocks[0].planPath : p.planPath}, and pass --size
   the size of building each block the "- origin:" line names from the accepted baseline, since no work was saved${buildable
    ? `. Its **Fix:** holds this text instead:
     Build each block the "- origin:" line names on the accepted baseline, closing the gaps the **What:** lists, so it meets its criteria.`
    : '.'}${linesRule}${restoredBranches ? `
   When superseded_entries is not empty, end the **What:** with the line "Supersedes: <those ids>, whose
   branches this entry's branch now holds." Then append to this entry's "- origin:" line, each after ", ",
   every <planPath>#<block id> value that the "- origin:" line of those entries holds and this line does
   not, since this entry now carries the work those blocks were built for. Append to its "- amended:" line
   the same way every path that the "- amended:" line of those entries holds and this line does not,
   writing that line directly under this entry's "- origin:" line when this entry has none, since those blocks' criteria stay judged under their
   amendments. Their "- ledger:" lines carry over through ${dismissedFile(p.id)}, into which round 1 copied each line it kept.` : ''}${PROACTIVE || restoredBranches ? `
   When step 1 made a commit and the pulled list is not empty, end the **What:** with the line
     ${pulledLine('<the pulled list>')}
   The pulled list is ${pulledIds.length ? pulledIds.join(', ') : 'empty'}${restoredBranches ? ', plus each id that the "Pulled:" line of an entry in superseded_entries names, since this entry\'s branch now holds that work too' : ''}${PROACTIVE && !pulledNone ? `, plus each id ${pulledFile(p.id)} lists, when it exists, that ${unreportedPulled(pulledKnown)}
   and whose fix, as its entry in ${BACKLOG_DIR}/<the id without its last "-<n>">.md describes it,
   \`git -C ${REPO} diff ${branch}^1 ${branch}\` holds, since no report of the run names that work` : ''}.` : ''}
   ${userOnly
    ? 'Set "- decision: NEEDS_USER", since this park waits on a question only the user can answer.'
    : !buildable
      ? 'Set "- decision: NEEDS_USER", since no fix block can build this entry.'
      : heldHalt
        ? 'Set "- decision: NEEDS_USER", since the operator picks whether this entry or the block continues its work.'
        : `When step 2 did not return cleared=true, or the build gate was not green after it, set "- decision: NEEDS_USER", since the engine then holds the park and the operator picks whether this entry or the block continues its work. Otherwise read the gaps the **What:** lists as the entry's defect. ${DECISION_RULE}`}
   Write each verbatim copy on lines of its own below the **What:** line, every copied line indented by
   four spaces, so no copied heading, fence or "- <key>:" line ends this entry or starts another when the
   plan file is parsed.
   Then return entry_written=true. ${WROTE_NOTE}${PROACTIVE && !pulledNone ? `
4. RELEASE, whatever steps 1 to 3 did. READ ${pulledFile(p.id)} if it exists. Each line is the id of a
   backlog entry this block's round-1 developer marked with the line "- pulled: ${pulledMark(p.id)}". For each
   id the file lists that ${unreportedPulled(pulledKnown)} and that no "Pulled:" line step 3 wrote
   names, nothing closes that line, so remove it from the entry in
   ${BACKLOG_DIR}/<the id without its last "-<n>">.md and change nothing else in that file, so a later run
   can take the entry again.` : ''}
Do NOT modify any file in the repo outside this block's work.
Return saved + cleared + gates_green + commit_sha + entry_written${p.mode === 'fix' ? ' + superseded_entries' : ''} via the schema.`;
};
