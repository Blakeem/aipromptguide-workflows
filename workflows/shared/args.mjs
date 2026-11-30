// args arrives from the Workflow tool VERBATIM and unvalidated, so a structural typo in a hand-built
// payload dies here as a bare parse error naming the runtime. Name the payload and the fix instead.
export const parseArgs = (raw) => {
  try {
    return typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch (e) {
    throw new Error('Invalid args JSON (' + e.message + '). The Workflow tool delivers args verbatim and unvalidated, so this is the payload the operator passed - validate the JSON locally (a missing } in a hand-built payload is the common cause) and relaunch.');
  }
};
// `extra` is the sentence an engine adds to the message, or the empty text.
export const requireRoot = (A, extra) => {
  if (!A.root) {
    throw new Error(`args.root is required: pass the ABSOLUTE path the run-state should hang off (normally this workflow tool's own directory).${extra}`);
  }
};
// Static lead clause: gen-flows labels the throw node from it. No coercion: Number('') is a finite 0.
// `consequence` is the sentence that names what a bad bound does in the engine.
export const numWith = (consequence) => (v, name, min, dflt, max = 1_000_000) => {
  if (v === undefined || v === null) return dflt;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
    throw new Error(`Invalid numeric arg: args.${name} must be a number between ${min} and ${max}; got ${JSON.stringify(v)}. ${consequence}`);
  }
  return Math.floor(v);
};
// Retired args throw, never ignored: an old payload would otherwise run a launch its operator never chose.
export const refuseRetiredArgs = (A, retired) => {
  for (const [name, replacement] of Object.entries(retired)) {
    if (A[name] !== undefined) {
      throw new Error(`Retired arg: args.${name} is retired, since ${replacement}. Drop it and relaunch. Got ${name} ${JSON.stringify(A[name])}.`);
    }
  }
};
