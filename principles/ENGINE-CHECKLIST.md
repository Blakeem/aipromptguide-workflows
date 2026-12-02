# Engine checklist

Review an engine of this repo against the **Test** of each principle in
[`WORKFLOW-PRINCIPLES.md`](WORKFLOW-PRINCIPLES.md) first. Then answer the three checks below, which no Test
states. A no is a finding.

- [ ] Does every return carry the shared return fields that `tests/returns.test.mjs` checks, so the
  operator acts on any engine's hand-back from `nextStep` alone?
- [ ] Does a build reach the user's branch only through `tools/wt.mjs close` ("Accepted work stays apart
  from work under review")?
- [ ] Does the backlog entry of a parked block link the branch that holds its saved work ("Lose nothing at
  a handoff")?
