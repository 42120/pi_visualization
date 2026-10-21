# Pi WebUI repository guide

The active application is the independent npm workbench in `packages/`.
Read `docs/current-version.md` for the version baseline and capability limits;
read `docs/README.md` to find the owning design or verification document.

## Product contract

- Pi CLI and WebUI are separate programs sharing native settings, credentials,
  extensions, Skills, instructions and JSONL history.
- The selected host folder determines cwd. Existing history restores its recorded
  cwd before loading project resources.
- History preview, configuration reads and resource management do not initialize
  an Agent. Conversation startup choices do not replace shared defaults;
  explicitly saving defaults does.
- CLI and UI continue one history sequentially. Live CLI attachment and concurrent
  writing are outside the current implementation.
- A browser disconnect leaves host workers running. Host shutdown stops them;
  native history persists, running tools do not.

## Owning source

| Area | Entry points |
| --- | --- |
| npm workspaces and checks | `package.json`, `scripts/build.mjs`, `scripts/dev.mjs`, `scripts/check-packages.mjs` |
| Executable and host options | `packages/app/src/cli.ts` |
| HTTP/WS, scopes, tickets, assets | `packages/app/src/server/index.ts`, `server/auth.ts` |
| Workspaces, history, files | `packages/app/src/catalog/index.ts` |
| Pre-Agent settings and models | `packages/app/src/configuration/index.ts` |
| Skill/instruction inventory and recovery | `packages/app/src/resources/index.ts` |
| Worker isolation and native Pi adapter | `packages/app/src/runtime/manager.ts`, `runtime/worker.ts` |
| Wire DTOs and public client | `packages/sdk/src/protocol.ts`, `packages/sdk/src/index.ts` |
| Browser orchestration | `packages/web/src/App.tsx` |
| Navigation and conversation | `WorkbenchSidebar.tsx`, `WorkspacePages.tsx`, `Transcript.tsx`, `BranchPanel.tsx` in `packages/web/src/` |
| Settings and customization | `SettingsPage.tsx`, `ResourcesManager.tsx`, `ModelPicker.tsx` in `packages/web/src/` |
| Preferences, drafts, appearance | `workbench-state.ts`, `useWorkbenchState.ts`, `styles.css`, `workbench.css` in `packages/web/src/` |

The browser uses `@pi-webui/sdk`, including for local operation. Keep native Pi
imports and provider credentials on the host. A public API change should update
DTOs, handler/worker behavior, client, affected UI, contract docs and relevant
integration coverage together.

Use native Pi services for sessions, resources, models and authentication. The
private WebUI state owns devices, UI preferences and resource backups. Browser
sessionStorage owns draft text; unsent images remain in memory. Preserve these
storage boundaries.

## Development and verification

Use Node.js 22.19+ and npm. Build order is SDK, app, web, then asset copying.
Build the SDK first after exported DTO changes: consumers resolve its compiled
package exports.

```sh
npm ci
npm run dev
npm run build
npm run typecheck
npm test
npm run check:packages
```

Development starts a TypeScript host at `127.0.0.1:4317` and Vite at
`127.0.0.1:5173`. Frontend edits use HMR; restart the host after host/worker edits.
The default command reads native user configuration. For isolated manual checks,
start the host directly with temporary agent/state/cwd paths and a free port;
use a Vite process only when needed.

`npm test` builds and runs offline temporary fixtures. Set
`PI_WEBUI_TEST_EXTENSION_DIR` only to validate an existing extension checkout.
`npm run check:packages` needs current build output and verifies app/SDK tarballs
in a clean consumer. It does not publish or install globally. Choose checks for
the actual change; keep previous evidence separate from a new run.

Native reads can acquire temporary lock files. Automatic tests use disposable
native directories, not real credential/configuration/history writes or paid
prompts. Host/library code returns failures; the CLI owns process exit status.

## Current and retained guidance

`skills/pi-webui-development/` is the current development skill. `skills/` is
maintained source; `.agents/skills/` contains matching discovery copies. Update
both copies of a changed skill. See `skills/README.md`.

`src/`, `electron/`, root `index.html`, root `vite.config.ts`, root
`tsconfig.json` and root `tsconfig.node.json` belong to retained Electron code.
`legacy/` holds its original manifests and documentation. None participates in
the active npm build. The `pi-desktop-*` skills apply only to that implementation;
preserve it unless the task targets it.
