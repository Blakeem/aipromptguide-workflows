// The hand-off unit under workflows/shared/bus/ takes every engine value as a parameter, so plain Node imports
// it here and runs each export with no engine around it.
import { formatAddress, formatWriteStepWithFolder, formatWriteStep, REPLACE_NOTE_REPLAY, REPLACE_NOTE_RELAUNCH, REPLACE_NOTE_ATTEMPT, KEEP_NOTE_REPLAY, WROTE_NOTE, FILE_WRITE_NOTE, READ_FIRST_NOTE } from '../workflows/shared/bus/file-transport.mjs';
import { isAttested, contradictionIn } from '../workflows/shared/bus/attest.mjs';
import { section, ok, eq } from './harness.mjs';

section('file-transport.mjs: formatAddress');
{
  eq(formatAddress('E:/state/launch-1', 'plan-critique-2.md'), 'E:/state/launch-1/plan-critique-2.md', 'a file name joins its base with one slash');
}

section('file-transport.mjs: formatWriteStepWithFolder');
{
  eq(formatWriteStepWithFolder('E:/state/launch-1/plan-critique-2.md'), 'WRITE E:/state/launch-1/plan-critique-2.md (create E:/state/launch-1/ if needed).',
    'a file in a folder names that folder to create');
  eq(formatWriteStepWithFolder('notes.md'), 'WRITE notes.md.', 'a file with no folder names no folder to create');
}

section('file-transport.mjs: formatWriteStep');
{
  eq(formatWriteStep('E:/state/launch-1/decision.md'), 'WRITE E:/state/launch-1/decision.md.',
    'a file whose folder exists names no folder to create');
}

section('file-transport.mjs: notes');
{
  eq(REPLACE_NOTE_REPLAY, 'The file exists before you write it only when an interrupted attempt of this launch left it, which a replay meets, so Read it first, if it exists, and then replace its entire content.',
    'the replay replace note holds its text');
  eq(REPLACE_NOTE_RELAUNCH, "The file may hold an earlier launch's text, so Read it first, if it exists, and then replace its entire content.",
    'the relaunch replace note holds its text');
  eq(REPLACE_NOTE_ATTEMPT, 'The file exists before you write it only when an interrupted attempt of this launch left it, so Read it first, if it exists, and then replace its entire content.',
    'the attempt replace note holds its text');
  eq(REPLACE_NOTE_REPLAY, REPLACE_NOTE_ATTEMPT.replace('left it,', 'left it, which a replay meets,'),
    'the replay replace note is the attempt replace note with the replay clause after "left it"');
  eq(KEEP_NOTE_REPLAY, 'The file exists before you write it only when an interrupted attempt of this launch left it, which a replay meets, so Read it first, if it exists, and never replace it unread, since the edits it logs may already be made.',
    'the keep note holds its text');
  eq(WROTE_NOTE, 'A write the tool rejected has not written the file, so report a file as written (a wrote flag true, a count of files written, or the path or id of a file returned) only after the tool reported success.',
    'the rejected-write note holds its text');
  eq(FILE_WRITE_NOTE, 'Write file content, and any script that edits a file, with the Write or Edit tool, since text sent through a Bash command can lose backslashes and alter backticks.',
    'the write-tool note holds its text');
  eq(READ_FIRST_NOTE, 'Read a file with the Read tool before your first Edit of it, since the Edit tool refuses a file its agent has not read.',
    'the read-first note holds its text');
}

section('attest.mjs: isAttested');
{
  ok(isAttested({ wrote_file: true }, 'wrote_file') === true, 'the literal true attests');
  ok(isAttested({ wrote_file: 'true' }, 'wrote_file') === false, "the text 'true' does not attest");
  ok(isAttested({ wrote_file: 1 }, 'wrote_file') === false, 'the number 1 does not attest');
  ok(isAttested({}, 'wrote_file') === false, 'a missing field does not attest');
  ok(isAttested(null, 'wrote_file') === false, 'a null return does not attest');
}

section('attest.mjs: contradictionIn');
{
  const RULES = [
    { says: 'a true with b true', holds: (ret) => ret.a === true && ret.b === true },
    { says: 'a true with no c', holds: (ret) => ret.a === true && !ret.c },
  ];
  eq(contradictionIn({ a: true, b: false, c: 1 }, RULES), '', 'a return no rule matches gives an empty text');
  eq(contradictionIn({ a: true, b: false }, RULES), 'a true with no c', 'a rule that holds gives its says');
  eq(contradictionIn({ a: true, b: true }, RULES), 'a true with b true', 'the first rule that holds wins');
  eq(contradictionIn({ a: true }, []), '', 'no rule gives an empty text');
}
