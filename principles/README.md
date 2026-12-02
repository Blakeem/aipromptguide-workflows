# Workflow Principles

The shared design rules every [AI Prompt Guide workflow](../README.md) is built to, kept in one place
so they stay in sync.

## What's here

- **[`WORKFLOW-PRINCIPLES.md`](WORKFLOW-PRINCIPLES.md)** holds the principles for designing a background
  `Workflow` engine, each with its rule, a Why and a Test.
- **[`ENGINE-CHECKLIST.md`](ENGINE-CHECKLIST.md)** holds the checks for a review of an engine of this repo.

## In brief

The goal of every workflow is the simplest, lowest-friction path to the outcome, with no fluff or extra
agents. The harness only routes control values (paths, round numbers, verdicts) and never re-interprets
content. Agents exchange content through files. A workflow that builds to a spec reviews the work
blind before it reviews it against the spec. Every agent starts cold, and the only files a run writes are
messages, ledgers, user notes and the workflow's own product.
Read [`WORKFLOW-PRINCIPLES.md`](WORKFLOW-PRINCIPLES.md) for the full set.

## Using them

1. Read `WORKFLOW-PRINCIPLES.md` before you build a new workflow.
2. After you build or change a workflow engine, audit it against both files. An audit's defects kind
   takes each file as a lens.

## Built with these

**Build loops** (code, reviewed and staged): [develop-cycle](../workflows/develop/) (feature, section and
fix modes)

**Generative / read-only** (no code, nothing staged or committed):
[audit](../workflows/audit/)'s defects kind (its issue files feed develop's fix mode) ·
[audit](../workflows/audit/)'s enhancements kind · [brainstorm-cycle](../workflows/brainstorm/) ·
[docs-cycle](../workflows/docs/)

**Convergence** (reach a conclusion, nothing staged or committed):
[decide-cycle](../workflows/decide/) · [investigate-cycle](../workflows/investigate/) ·
[refine-cycle](../workflows/refine/) (converges the plan develop builds)

A principle that applies only to a workflow that builds to a spec says so in its own text.
