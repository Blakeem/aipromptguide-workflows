// skills/<x>/SKILL.md — the plugin's entry points.
// `claude plugin validate` at the repo root runs MARKETPLACE-mode only (source "./" makes plugin root
// == marketplace root), so broken skill frontmatter passes it green and only fails at load time — with
// every frontmatter field silently dropped. This is the check that holds: YAML here is one flat map of
// double-quoted scalars, asserted as such so an unquoted `: ` inside a description can never recur.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT, section, ok } from './harness.mjs';

const SKILLS_DIR = join(REPO_ROOT, 'skills');
const SKILLS = readdirSync(SKILLS_DIR, { withFileTypes: true })
  .filter((d) => d.isDirectory()).map((d) => d.name).sort();
// The two workflows that build code, which ask every setup answer through the onboarding tool.
const POLICY_SKILLS = ['debug', 'develop'];
// The debug and enhance skills launch audit's two kinds, so both hand over to audit's guide.
const GUIDE_OF = { debug: 'audit', enhance: 'audit' };
const guideOf = (name) => GUIDE_OF[name] ?? name;
// Each guide opens with its `## 0. Checklist`. Audit's guide holds one checklist pair per kind, and develop's
// backlog route through its checklist comes first.
const CHECKLIST_SENTENCE_OF = {
  debug: 'Work the checklist\'s defects lists top to bottom.',
  enhance: 'Work the checklist\'s enhancements lists top to bottom.',
  develop: 'Otherwise, work its `## 0. Checklist` top to bottom.',
};
const checklistSentenceOf = (name) => CHECKLIST_SENTENCE_OF[name] ?? 'Work its `## 0. Checklist` top to bottom.';

section('every workflow ships a skill, and every skill is a known workflow');
ok(SKILLS.join(',') === 'brainstorm,debug,decide,develop,docs,enhance,investigate,refine',
  `skills/ holds exactly the eight skills of the seven workflows — got: ${SKILLS.join(',')}`);

// All eight skills stay model-invocable, so naming a workflow in prose ("use the aipg develop
// workflow on X") is enough — no slash command required. The Workflow tool's opt-in rule is carried
// by each description's "Use only when the user explicitly asks" clause. The build skills used to set
// disable-model-invocation instead, but that flag also hides the skill from the model's context, so
// the model could not even recognize the workflow's name when the operator called it out.

for (const name of SKILLS) {
  section(`skills/${name}/SKILL.md frontmatter is well-formed`);
  const src = readFileSync(join(SKILLS_DIR, name, 'SKILL.md'), 'utf8');
  ok(!src.includes('\r'), 'LF only');
  const m = src.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  ok(m !== null, 'has a frontmatter block');
  if (!m) continue;
  const [, fm, body] = m;
  const fields = {};
  for (const line of fm.split('\n')) {
    // One flat map, every value a double-quoted scalar ending at line end — the shape that cannot
    // mis-parse. An unquoted value with `: ` inside (e.g. "— diverge: one…") loads as EMPTY metadata.
    const kv = line.match(/^([a-z-]+): "([^"]*)"$/);
    ok(kv !== null, `frontmatter line is a double-quoted scalar: ${line}`);
    if (kv) fields[kv[1]] = kv[2];
  }
  ok(!!fields.description, 'description present (the invocation gate)');
  ok(!!fields['argument-hint'], 'argument-hint present');
  ok(!('disable-model-invocation' in fields),
    'skill stays model-invocable (the opt-in gate lives in the description prose)');
  ok(body.includes('${CLAUDE_PLUGIN_ROOT}'), 'body resolves the plugin root');
  ok(body.includes('${CLAUDE_PLUGIN_DATA}'), 'body resolves the data dir (run-state root)');
  ok(body.includes(`/workflows/${guideOf(name)}/CLAUDE.md`), 'body points at this workflow\'s guide');
  ok(!src.includes('—'), 'skill text holds no em dash');
  // The Workflow tool refuses a scriptPath the session cannot already read, and a plugin cannot grant
  // itself its own folder. The onboarding check asks for that access along with the build settings.
  const accessCheck = body.indexOf('node "${CLAUDE_PLUGIN_ROOT}/tools/plugin-access.mjs" check');
  const onboardCheck = body.indexOf('node "${CLAUDE_PLUGIN_ROOT}/tools/onboard.mjs" check --root "${CLAUDE_PLUGIN_DATA}" --repo <target.repo>`');
  const handover = body.indexOf(`Read \`\${CLAUDE_PLUGIN_ROOT}/workflows/${guideOf(name)}/CLAUDE.md\` and follow it exactly`);
  ok(handover >= 0, 'body hands over to this workflow\'s guide');
  const checklistAt = body.indexOf(checklistSentenceOf(name));
  const pathListAt = body.indexOf('Use these paths wherever the guide says');
  ok(handover >= 0 && checklistAt > handover && checklistAt < pathListAt,
    `body sends the operator to the guide's checklist right after the handover: "${checklistSentenceOf(name)}"`);
  if (name === 'develop') {
    // The skill names the backlog route by the phrase the guide's §0 opening gives it, not by step numbers.
    const backlogRoute = 'a session that only works the backlog';
    const flatBody = body.replace(/\s+/g, ' ');
    const backlogAt = flatBody.indexOf(`When the task is to work the project's backlog, work only the steps its \`## 0. Checklist\` names for ${backlogRoute}.`);
    ok(backlogAt > flatBody.indexOf('and follow it exactly') && backlogAt < flatBody.indexOf(checklistSentenceOf(name)),
      'body routes a backlog task through the checklist\'s backlog steps, between the handover and the checklist sentence');
    const guide = readFileSync(join(REPO_ROOT, 'workflows', 'develop', 'CLAUDE.md'), 'utf8').replace(/\s+/g, ' ');
    const checklistOpening = guide.slice(guide.indexOf('## 0. Checklist'), guide.indexOf('### Before'));
    ok(checklistOpening.toLowerCase().includes(`${backlogRoute} runs steps`),
      'the opening of the develop guide\'s checklist names the steps of the backlog route the skill cites');
  }
  if (POLICY_SKILLS.includes(name)) {
    ok(onboardCheck >= 0 && onboardCheck < handover,
      'body runs the onboarding check on the run\'s target.repo before it hands over to the guide');
    ok(accessCheck < 0, 'body runs no separate plugin-access check, since the onboarding check asks for access');
    // The working directory may be a repo other than the one the run works on.
    ok(body.replace(/\s+/g, ' ').includes('When the task does not name that repo, ask the user for it'),
      'body asks the user for a target.repo the task does not name, in place of the working directory\'s repo');
    ok(body.replace(/\s+/g, ' ').includes('ask the questions it prints in one AskUserQuestion call and run the save command it prints'),
      'body asks the printed questions together and saves the answers');
    // A ready line that ends with store=preview sends the session through the store steps before the guide.
    const onboardParagraph = onboardCheck < 0 ? '' : body.slice(onboardCheck, body.indexOf('\n\n', onboardCheck));
    ok(onboardParagraph.includes('store=preview') && onboardParagraph.includes('${CLAUDE_PLUGIN_ROOT}/tools/store-admin.mjs')
      && onboardCheck + onboardParagraph.length < handover,
      'the onboard paragraph names store=preview and the store tool before the handover');
    for (const [label, tool] of [['Onboarding', 'onboard'], ['Store', 'store-admin'], ['Project-settings', 'project-settings'], ['Worktree', 'wt']]) {
      ok(body.includes(`- ${label} tool (operator-side): \`\${CLAUDE_PLUGIN_ROOT}/tools/${tool}.mjs\``),
        `the path list maps the guide's ${tool} tool`);
    }
  } else {
    ok(accessCheck >= 0 && accessCheck < handover,
      'body runs the plugin-access check before it hands over to the guide');
    // The check prints the Read rules and, with the launchers on the path, a command rule per launcher.
    ok(body.replace(/\s+/g, ' ').includes('On `missing`, unless the working directory is `${CLAUDE_PLUGIN_ROOT}` or a folder above it, ask the user once whether to add the printed rules to their user settings.'),
      'body asks the user to add the printed rules, unless the working directory holds the plugin folder');
    ok(body.replace(/\s+/g, ' ').includes('When `plugin-access.mjs` exits 1, show the user its message, which names the cause, and run it again once the cause is fixed.'),
      'body shows the user the message of an exit-1 plugin-access check, an orphaned plugin copy included');
    ok(onboardCheck < 0, 'body runs no onboarding check, since this workflow builds no code');
  }
  ok(/\$ARGUMENTS\s*$/.test(body), 'body ends with $ARGUMENTS');
}
