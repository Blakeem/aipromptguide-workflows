// A run launched inside a user turn relays that turn's message to every agent (root CLAUDE.md, "Launch from a
// notification turn"), so every engine takes one text of the launch step and of the relay cause.
export const LAUNCH_STEP = 'start the pre-launch command with run_in_background, end the turn, and call the Workflow tool in the turn its notification starts';
export const formatReserveStep = (command) => `${LAUNCH_STEP}. That pre-launch command is ${command}, and launchDir is the folder it prints`;
export const formatReplayStep = (command) => `${LAUNCH_STEP}. A replay keeps its launchDir, so that pre-launch command is ${command}, which reserves no launch folder`;
export const formatNewLaunchDir = (launchDir) => `a newly reserved launchDir in place of ${launchDir}`;
export const RELAY_CAUSE = 'The Workflow runtime does this when the run is launched inside a user turn, and it relays the message to every agent';
export const NOTIFICATION_TURN_RULE = 'from a notification turn, as the root CLAUDE.md rule "Launch from a notification turn" says';
// Static lead clause: gen-flows labels the throw node from it, and every caller in an engine shares that one node.
export const refuseRelayedRequest = (who, relaunch) => {
  throw new Error(`A user request was relayed into the context of the ${who} ahead of its task. ${RELAY_CAUSE}. ${relaunch}`);
};
