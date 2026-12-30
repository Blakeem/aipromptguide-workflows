// A write counts only when the agent's return attests it with the literal true, never a truthy value such as 'true' or 1.
export const isAttested = (ret, field) => ret?.[field] === true;

// Each rule is { says, holds }: `holds(ret)` is true when two fields of the return cannot both be true, and `says` names them.
// It only detects, since the reaction differs by role: the caller logs `returned <says>, which contradicts itself` and takes its own failure path.
export const contradictionIn = (ret, rules) => rules.find((rule) => rule.holds(ret))?.says ?? '';
