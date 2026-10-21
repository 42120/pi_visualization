# Documentation map

Start with [the current version](current-version.md) for architecture, capability
status, persistence ownership, retained files and next product priorities.

| Question | Owning document | Source of truth |
| --- | --- | --- |
| How do I run or install the application? | [Repository README](../README.md) | Root/package manifests and `packages/app/src/cli.ts` |
| Where should development happen? | [Repository guide](../AGENTS.md) | `packages/`, `scripts/`, `tests/` |
| How do host, worker and native SDK fit together? | [Architecture](ui-architecture.md) | `packages/app/src/` |
| What can another WebUI call? | [SDK and bridge contract](sdk-contract.md) | SDK DTOs/client and server routes |
| Which config, Skills and instruction paths apply? | [Native resources](resource-management.md) | Resource/configuration services and native loader |
| What does the browser support? | [Workbench experience](workbench-experience.md) | `packages/web/src/` |
| What goes into each npm package? | [npm design](npm-package-design.md) | Package `files`/`exports`, build and consumer scripts |
| What has actually been checked? | [Verification evidence](verification.md) | Recorded commands, tests and screenshots |
| How do I use the host or client package? | [App README](../packages/app/README.md), [SDK README](../packages/sdk/README.md) | Package entry points |
| What remains from the old version? | [Legacy README](../legacy/README.md) | Retained Electron source and manifests |
| Which project skill applies? | [Skill catalog](../skills/README.md) | Maintained skills and discovery copies |

Manifests own version numbers, SDK DTOs own the wire contract, and the pinned Pi
implementation owns native behavior. Documentation describes those facts. Old
screenshots, sample paths and preview URLs are recorded context, not a promise
that a service is currently running.

The current-version review is a source/documentation review. Historical runtime,
browser, package-install and compatibility evidence stays in `verification.md`;
planned work stays labeled as planned.
