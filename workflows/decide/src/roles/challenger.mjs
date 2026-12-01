// The challenger role: its return schema and its prompt builder, which reads only its input record, its call value, this module's names and the hand-off unit's exports.
// An attestation and one flag. The contributions cross to the chain through the investigation file (#8).
import { formatWriteStep, REPLACE_NOTE_REPLAY, WROTE_NOTE, FILE_WRITE_NOTE, READ_FIRST_NOTE } from '../../../shared/bus/file-transport.mjs';

// A challenger's contributions are what the next agent must beat, so the rule is stated where it is applied.
const contributionRule = (latest) => `CONTRIBUTION: one of five kinds:
- a NEW OPTION, which includes a COMBINATION of options that genuinely compose (no Frankenstein), naming
  each part by its option id
- a FEATURE ADDED to an option
- a FEATURE REMOVED from an option for a stated reason (it is overkill, or it serves an edge case too
  unlikely to justify its cost)
- a CORRECTION of an error in an earlier file
- a DEFECT in an option under the DEFECT RULE, with its fix when you have one
A NEW OPTION, FEATURE ADDED or FEATURE REMOVED is a change, inside the scope the rubric decides, to what
would be built or done. It must make the option better on at least one weighted criterion or on a plain
measure the rubric does not name, such as simpler, more efficient, faster, or more robust where robustness
is needed, and it cites its evidence. A CORRECTION fixes a false statement of an earlier file, a score
included, and names that statement and its evidence. A DEFECT counts with or without a fix, since it records a
failure that no later agent may build on. No size threshold applies, since several small contributions can
lift an option over another. A FEATURE ADDED, FEATURE REMOVED or CORRECTION contribution targets one of the
three leading options (every option when fewer stand) under \`## Standing\` in ${latest}, unless it names the shortcoming that holds a lower option down and gives evidence that the
contribution resolves it. A contribution that other options can carry unchanged names each of them under
\`also fits\`, by option id, and counts in each option it names. A DEFECT targets the option it is found in,
at any standing. A DEFECT in a contribution names that contribution's id and holds against every option
that carries it.`;

export const CHALLENGE_SCHEMA = {
  type: 'object',
  required: ['wrote_file', 'contributed'],
  properties: {
    wrote_file:  { type: 'boolean', description: 'true if you wrote your investigation file' },
    contributed: { type: 'boolean', description: 'false only when your `## Contributions` section reads "None." and your `## Searched` section holds the attempts and the defect checks the prompt names. A DEFECT contribution with no fix is a contribution. false ends the chain.' },
  },
};

export const challengePrompt = ({ ENV, list, invFile }, k) => `
You are CHALLENGER ${k} of an investigator chain on a decision. Each investigator reads every earlier
file of the chain and must beat or improve what it holds.
${ENV}
EARLIER INVESTIGATION FILES (read each VERBATIM, in this order):
${list(Array.from({ length: k - 1 }, (_, i) => invFile(i + 1)))}
${contributionRule(invFile(k - 1))}

PROCEDURE:
1. REPLACE THE LEADER: reject one assumption under \`## Leader assumptions\` in ${invFile(k - 1)} and
   search for an option that does better without it. Think past the framing the earlier files share.
2. IMPROVE: try to improve any option under the contribution rule above.
3. Contribute one or more things whenever you can. Record each defect you come across while you replace,
   improve or verify as a DEFECT contribution. Never build a contribution on a part a recorded defect
   names unless that contribution fixes it. Never repeat a contribution an earlier file holds, and never
   edit an earlier file.
${formatWriteStep(invFile(k))} ${REPLACE_NOTE_REPLAY} ${WROTE_NOTE} ${FILE_WRITE_NOTE} ${READ_FIRST_NOTE}
It holds these sections, in this order:
- \`## Contributions\`: each under an id C${k}.1, C${k}.2 and so on, with its kind, the option id it targets
  or, for a new option, the next free option id, the option ids under \`also fits\`, if any, what changes
  in what would be built or done, its pros and its cons (each naming the non-negotiable or criterion it
  bears on and its source), and the earlier statement it corrects, if any. With no contribution the
  section reads \`None.\`
- \`## Leader assumptions\`: the assumptions the leading option now rests on.
- \`## Standing\`: every option of the run in order after your contributions, with each recorded defect no
  file fixes yet weighed against its option, best first, one line each saying which criteria place it
  there.
- \`## Searched\`: each replacement attempt, improvement attempt and defect check that added nothing, with
  why.
Set contributed=false only when \`## Contributions\` reads \`None.\` and \`## Searched\` holds at least one
replacement attempt against the leader's assumptions, and an improvement attempt and a defect check for
each of the three leading options (every option when fewer stand) under \`## Standing\` in ${invFile(k - 1)}. A defect check on a design of software or a process names each of the five hostile inputs with its
result. A defect check on an option that states a rule or a pattern also names each case the rule covers
today and one case of each kind it would cover later, with its result. A defect check on the do-nothing option names no hostile inputs, and reports each defect in
today's design that you come across as a DEFECT contribution. Each attempt and check gives the reason it adds nothing under the
contribution rule.
contributed=false ends the chain, and the decider runs next.
Do NOT modify any repo, stage, or commit.
Return via the schema.`;
