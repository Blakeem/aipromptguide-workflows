const VALID_CHANGE_POLICY = new Set(['focused', 'proactive']);
// `consequence` ends the message with what the policy decides in the calling engine. Static lead clause:
// gen-flows labels the throw node from it.
export const changePolicyOf = (value, consequence) => {
  const CHANGE_POLICY = value ?? 'focused';
  if (!VALID_CHANGE_POLICY.has(CHANGE_POLICY)) {
    const renamed = CHANGE_POLICY === 'strict' ? ' The policy strict is now named focused, so pass "focused" instead.' : '';
    throw new Error(`Invalid args.changePolicy: it must be one of focused, proactive; got ${JSON.stringify(value)}.${renamed} It is not coerced, since ${consequence}`);
  }
  return { CHANGE_POLICY, PROACTIVE: CHANGE_POLICY === 'proactive' };
};
