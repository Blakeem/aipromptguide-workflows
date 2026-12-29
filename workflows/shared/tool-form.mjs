const TOOL_FORMS = ['path', 'command'];
// The launcher of an agent tool in the plugin's bin/ folder, as LAUNCHERS of tools/plugin-access.mjs names it.
const launcherOf = (file) => `aipg-${file.replace(/\.mjs$/, '')}`;
// `argsCommand` names the operator command that prints the arg. Static lead clause: gen-flows labels the throw
// node from it.
export const toolFormOf = (value, argsCommand) => {
  const form = value ?? 'path';
  if (!TOOL_FORMS.includes(form)) {
    throw new Error(`Invalid args.toolForm: it must be one of ${TOOL_FORMS.join(', ')}; got ${JSON.stringify(value)}. Pass the toolForm that ${argsCommand} prints, or omit it for path. It is not coerced, since it decides how every agent calls the plugin's tools.`);
  }
  return form;
};
// A home folder such as C:/Users/O'Brien holds an apostrophe, and a run id is free text, so each needs its apostrophes escaped.
export const shq = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;
// The call of the tool `file` at `toolPath`, before its arguments. A command form call names no folder, so its
// allow rule holds across plugin updates.
export const toolCall = (form, file, toolPath) => (form === 'command' ? launcherOf(file) : `node ${shq(toolPath)}`);
