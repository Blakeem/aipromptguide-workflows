// The hand-off unit of the file bus: where a message sits, and the sentences that tell an agent how to write one.
// Each wording is its own export, since dwfb keeps every key of an object literal an engine imports.
// A function is named `format` plus the noun of the text it gives, and `WithFolder` marks the step that also names the folder to create.
export const formatAddress = (base, name) => `${base}/${name}`;
export const formatWriteStepWithFolder = (file) => {
  const cut = file.lastIndexOf('/');
  return cut < 0 ? `WRITE ${file}.` : `WRITE ${file} (create ${file.slice(0, cut)}/ if needed).`;
};
export const formatWriteStep = (file) => `WRITE ${file}.`;
// A replay meets the files its interrupted attempt left in the launch folder, and the Write tool refuses to
// overwrite a file the agent has not read. An agent that ignores the refusal reports a file it never wrote.
export const REPLACE_NOTE_REPLAY = 'The file exists before you write it only when an interrupted attempt of this launch left it, which a replay meets, so Read it first, if it exists, and then replace its entire content.';
// A launch that writes where an earlier launch wrote meets that launch's files, which the Write tool refuses the same way as the replay's.
export const REPLACE_NOTE_RELAUNCH = "The file may hold an earlier launch's text, so Read it first, if it exists, and then replace its entire content.";
// A launch folder holds no earlier launch's file, so only an interrupted attempt of the same launch leaves one there.
export const REPLACE_NOTE_ATTEMPT = 'The file exists before you write it only when an interrupted attempt of this launch left it, so Read it first, if it exists, and then replace its entire content.';
// A log that is written ahead of the edits it names is the only record of them, so a replay keeps it where it would replace another file.
export const KEEP_NOTE_REPLAY = 'The file exists before you write it only when an interrupted attempt of this launch left it, which a replay meets, so Read it first, if it exists, and never replace it unread, since the edits it logs may already be made.';
export const WROTE_NOTE = 'A write the tool rejected has not written the file, so report a file as written (a wrote flag true, a count of files written, or the path or id of a file returned) only after the tool reported success.';
// Agents that edited files through a Bash command or a script it carried lost backslashes, in single quotes too.
export const FILE_WRITE_NOTE = 'Write file content, and any script that edits a file, with the Write or Edit tool, since text sent through a Bash command can lose backslashes and alter backticks.';
export const READ_FIRST_NOTE = 'Read a file with the Read tool before your first Edit of it, since the Edit tool refuses a file its agent has not read.';
