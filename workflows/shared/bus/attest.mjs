// A write counts only when the agent's return attests it with the literal true, never a truthy value such as 'true' or 1.
export const isAttested = (ret, field) => ret?.[field] === true;
