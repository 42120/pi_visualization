# Pi WebUI 0.1.0 verification

Recorded on 2026-10-20. Scope: the independent npm host, browser client SDK,
responsive WebUI, shared native configuration/history, and authenticated bridge.
State: **verified for this development baseline**, with the limits listed below.

## Delivered structure

- `@pi-webui/app@0.1.0`: `pi-webui` CLI, Node host, session catalog, worker runtime,
  and compiled browser assets. Official Pi SDK pinned to 1.3.0.
- `@pi-webui/sdk@0.1.0`: dependency-free browser/Node ESM client and protocol types.
- `@pi-webui/web`: private React/Vite workspace, built into the application package.
- Native configuration/history remain separate from UI-only device/preferences
  state. The independent CLI executable and extension source were not upgraded.
- Visual direction follows the user's DSH / ChatGPT / Codex preference: neutral
  white/gray, compact sidebar, centered empty-state composer, and plain controls.

## Automated checks

The following commands completed successfully:

```sh
npm run typecheck
PI_WEBUI_TEST_EXTENSION_DIR=/mnt/data/demo/pi-agent-extensions npm test
npm run check:packages
npm audit --cache /tmp/pi-webui-npm-cache
```

The overall test builds all three workspaces and runs **5 integration tests**:
5 passed, 0 failed, 0 skipped. They cover:

1. Source TypeScript host/worker execution with a selected cwd outside the checkout.
2. Official SessionManager history creation, non-mutating preview, continuation
   of the same session, native streaming, duplicate-request protection, native
   tool confirmation, select/input/editor interaction, custom extension messages,
   reconnect with partial output, abort, release, and native history continuation.
   Input placeholder and editor prefill remain separate. Unsubscribing does not
   report a connection failure.
3. Authentication, denied origins, allowed workspace roots, private state/config
   paths, symlink escape rejection, native project trust policies, scoped device
   pairing, pairing-code reuse rejection, revocation, WebSocket closure, private
   file permissions, and served UI content policy.
4. Native session fork, independent root workers, additional history discovery,
   historical cwd selection, and extension-visible process cwd.
5. The existing PiAgent extension suite loads under the new host, registers its
   command/capability gateway, and executes `/work` with a native UI status update.

Tests use temporary agent/config/workspace directories and a deterministic
in-process provider. No paid provider request or real user credential was used.
The existing extension source and its unrelated worktree changes were preserved.

The npm consumer check packs both packages, validates required assets/worker and
excluded source directories, installs both tarballs in a clean temporary prefix,
starts the installed CLI from a separate cwd, serves the compiled WebUI, and opens
a native SDK worker. It does not install globally or publish.

The dependency audit reported **0 vulnerabilities** after scoped dependency updates.

## Existing CLI history compatibility

The installed CLI's SDK version was 1.2.0. Its SessionManager successfully opened
a disposable copy of history written by the UI's 1.3.0 SDK and appended a message;
the 1.3.0 SessionManager then read that continuation. Both used native JSONL
version 3. This checks the shared persistence path, not every 1.2/1.3 provider or
extension API combination. The real CLI configuration/history was not changed.

## Browser checks

The actual compiled application was checked in the in-app browser at desktop
1365×900 and mobile 390×844. Checks included login, native history preview,
send-and-resume, tool confirmation and completion, mobile navigation, host folder
selection, and returning to the empty workbench without a false disconnect banner.

At 390px, document width was 390px; the send control stayed inside the composer
while execution/queue controls were visible. Temporary viewport overrides were
reset after verification.

Screenshots are from an isolated workspace using the offline verification provider:

- [Desktop](screenshots/workbench-desktop.jpg)
- [Mobile](screenshots/workbench-mobile.jpg)
- [Native approval on mobile](screenshots/native-approval-mobile.jpg)

## Material limits

- CLI and UI are independent. Live linkage is outside scope. Concurrent writes to
  the same history are unsupported; change detection is best effort.
- Native tools, commands, lifecycle, text widgets and standard dialogs have web
  adapters. Arbitrary TUI components, keyboard hooks and TUI editor/footer/header
  implementations require a presentation adapter and currently emit diagnostics.
- Loading the PiAgent suite is not exhaustive validation of its child-agent,
  provider, browser, or external MCP operations under Pi 1.3.
- API-key persistence was tested through the native SDK using a dummy key.
  Real provider OAuth flows and externally configured MCP services were not
  exercised end to end.
- Responsive browser behavior and bridge permissions were checked. No physical
  phone, external network deployment, production TLS certificate, Windows, or
  macOS host was used for validation.
- Host restart preserves native history, not a running tool process or durable
  event journal. Keep the foreground host alive for live tasks.
- Package names are local development names. Namespace ownership, release
  metadata/licensing, and npm publication remain separate release decisions.

## Local activity record

Phase/authority: WORK / GUARDED throughout. This is a consolidated record of the
local work, recorded on the date above; individual command times are retained in
the chat's tool results.

| Tool/activity | Effect | Outcome |
| --- | --- | --- |
| `apply_patch`, scoped file edits | Added npm workspaces, native adapter, protocol/client, WebUI, scripts, tests and docs | Integrated locally |
| `npm install/update --ignore-scripts` | Updated workspace lockfile and local dependencies | Completed; audit clear |
| `npm run build/typecheck/test` | Produced replaceable build artifacts and exercised isolated fixtures | Passed after interface/integration repairs |
| `npm run check:packages` | Created local tarballs and disposable consumer installation | Passed; temporary consumers removed |
| Native SDK compatibility check | Read/appended a temporary copy of UI history using installed CLI SDK | Passed; copy removed |
| Browser automation | Operated isolated loopback preview and saved screenshots | Completed; preview retained for review |

Repairs found during verification included native 1.3 API changes, delayed native
history append detection, child-process entry flags/cwd/TypeScript loader handling,
mobile execution-control overflow, native input placeholder semantics, and the
false disconnect status caused by an intentional subscription teardown. No
commit, push, publication, global installation, or remote exposure was performed.
