// THE SEVERITY FLOOR - which grades COUNT as gaps. Below-floor findings are written only in the converged
// round (an FYI section of the critique file) and are excluded from gap_count, so they neither drive a fold
// nor keep the loop alive. A typed illegal value must THROW: a floor that coerces silently changes what "clean" means.
const VALID_SEVERITY = ['blocking', 'major', 'minor'];
if (A.critiqueSeverity != null && !VALID_SEVERITY.includes(A.critiqueSeverity)) {
  throw new Error(`Invalid severity floor: args.critiqueSeverity must be blocking | major | minor; got ${JSON.stringify(A.critiqueSeverity)}. It decides which gaps COUNT and which are demoted to the critique file's FYI section, so it must never coerce.`);
}
const SEVERITY      = A.critiqueSeverity ?? 'major';
const SEVERITY_RANK = { blocking: 3, major: 2, minor: 1 };
const COUNTED       = VALID_SEVERITY.filter((s) => SEVERITY_RANK[s] >= SEVERITY_RANK[SEVERITY]);
const BELOW         = VALID_SEVERITY.filter((s) => SEVERITY_RANK[s] < SEVERITY_RANK[SEVERITY]);
