# A successful local journey retained its Docker proxy and image tag

## Observation and evidence

The first verified cold and warm run exited zero with a cleanup warning. Docker still listed a running proxy carrying that invocation’s unique namespace and its tagged fixture image.

## Impact

The proxy kept a published port open after the journey finished. The tagged image also remained. Reclaimable storage was not measured.

## Context

- Date: 2026-12-02
- Scope: Nemlig local Wrangler journey
- Task: [#396](https://github.com/mortenbroesby/everyday-assistants/issues/396)
- Revision: 0780dc2
- Path: apps/nemlig-assistant/scripts/journey-local.mjs
- Category: environment
- Severity: medium

## Hypothesis

The runner attempted to remove its image tag while Wrangler's Docker resources were still shutting down. The surviving proxy was observed directly. The precise timing of the failed image removal is unknown.

## Improvement and validation

The cleanup test reproduces the missing container removal and includes lookalike names from the same and a different invocation. The runner now removes matching container IDs before its tagged image and exits with an error if Docker reports cleanup failure.

## Resolution

On `2e1378f` a fresh namespace completed the [full shopping journey](../../openspec/changes/add-local-shopping-journey/tasks.md#macoscolima-acceptance) and exited zero. Docker listed zero matching containers and zero matching tags afterward. The same cleanup removed the resources retained by the first invocation.
