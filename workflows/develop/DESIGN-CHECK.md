# Design check

Check the design of one plan block before any code is written. Your task names the plan file, the block's
id, the repo and the output file. Read the block, then read the code it touches and the code around it.
Search the repo for every part that uses what the block changes. Change nothing but the output file.

Fill two tables and one list of notes, with every thing and every event you looked at. The plan's author
copies the rows that matter into the block, and the full tables stay beside the plan, so a review that
finds a fault later can trace it to a cell.

## Who touches what

One row per thing the block adds or changes: a stored value, a mode, a file, a list, a resource or an
output that a user sees. One column per part that touches one of these things, in the new code or in the
existing code, by its name in the code. A cell holds `W` (sets, saves or clears it), `R` (reads, shows or
reports it) or `-` (you checked, and it does not touch it). The last column, Wins, names the one part whose
value holds when two writers disagree. "Last writer" is no answer, since then nobody owns the thing.

## What can go wrong

One row per event that the block handles or causes: a user action, a start, a load, a save, a call, an
answer or a tick. Five columns:

- **Missing:** it never comes, is empty or is refused.
- **Twice:** it repeats, or a second one comes before the first ended.
- **Out of order:** it comes early or late, or the thing changed meanwhile.
- **Odd value:** the value is at the end of a range, comes from an older version or only looks equal to
  another. An input from a network, an authentication path or a shared resource has a sender the block does
  not name, or no limit.
- **Halfway:** it stops between two steps.

A cell holds `ok` when the block or the existing code already handles the case, or when it cannot happen.

## Notes

No cell of either table stays empty. Put a note number in each cell where the block does not say what must
happen and a wrong guess would change what a user sees, lose data or break another part. In the first table
the number goes in the Wins cell or beside a letter, as in `W (1)`, and no number replaces a letter. How the
code is built is the developer's choice and takes no note.

Write one numbered line per note, one short sentence each: the case, an arrow, the outcome the plan should
state, and its source. The source is `(repo: <place>)` when the code settles the outcome and
`(source: <doc>)` when a document does. Write `(ASK)` when only the owner can choose, after the outcome you
recommend.

## Output

Write the two tables and the notes, and nothing else, to the output file your task names. Return that
file's path.
