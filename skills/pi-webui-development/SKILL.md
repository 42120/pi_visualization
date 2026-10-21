---
name: pi-webui-development
description: Develop or review the current Pi WebUI npm host, client SDK and browser workbench under packages/. Use for source navigation, native Pi integration, bridge/API changes, UI changes and npm build or package checks. Retained Electron code under electron/ and src/ has separate legacy guides.
---

# Pi WebUI development

Resolve paths from the repository root, whether loaded from `skills/` or
`.agents/skills/`. Start with `AGENTS.md`; use `docs/current-version.md` for the
baseline and `docs/README.md` to find the owning detailed document.

## Find the owning layer

- `packages/sdk/src/protocol.ts` owns wire DTOs; `packages/sdk/src/index.ts` owns
  the public browser/Node client, independent of native Pi and host imports.
- Under `packages/app/src/`, `server/` owns HTTP/WS and devices; `catalog/` owns
  cwd/history/files; `configuration/` owns pre-Agent models/defaults;
  `resources/` owns Skill/instruction discovery, edits and backups.
- `packages/app/src/runtime/manager.ts` isolates root workers;
  `runtime/worker.ts` adapts native sessions, extension events and web dialogs.
- `packages/web/src/App.tsx` orchestrates the workbench. Use neighboring sidebar,
  settings/resource, transcript/branch and state modules for focused UI changes.

## Preserve native contracts

CLI and UI are independent processes sharing native files. Catalog/preview work
does not create an Agent. Existing history restores its cwd. Startup model and
thinking choices are conversation-only unless defaults are explicitly saved.
Preserve JSONL, trust, resource precedence and private UI state. Use native
services instead of duplicating session or authentication persistence.

For a bridge change, trace DTO → client → handler → worker when applicable, then
the UI consumer and affected tests. Keep provider secrets on the host. Reconnect
uses fresh snapshots, without durable replay across host restarts. Custom TUI
presentation needs an explicit web adapter.

## Verify the actual change

The build orders SDK → app → web → asset copying. Build the SDK after exported
DTO changes before checking consumers. Development starts a TypeScript host and
Vite; host/worker changes need a host restart.

Choose `npm run typecheck`, `npm test` and `npm run check:packages` for the affected
boundary. Tests use temporary native directories and an offline provider;
`PI_WEBUI_TEST_EXTENSION_DIR` adds an existing extension suite. Consumer checks
need current build output and run installed app/SDK packages from another cwd.
They do not publish.

For UI edits, verify the relevant desktop/mobile flow, drafts and pending native
interactions. For documentation, check paths, commands and scope. Keep previous
verification evidence distinct from new checks. Material runtime limits are in
`docs/verification.md`.
