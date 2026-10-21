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

The overall test builds all three workspaces and runs **12 tests**:
12 passed, 0 failed, 0 skipped. They cover:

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
6. Regenerate/edit operations preserve recoverable native branches, and native
   tree navigation returns the user's message for composer restoration.
7. Resource management without Agent startup: native Skill parsing, creation,
   content revisions, external edit conflicts, private backups, version restore,
   user/compatibility registration switches, native reload, and trusted/untrusted
   SYSTEM precedence with actually loaded resource metadata.
8. Admin-only resource reads/writes, declared Markdown identifiers, cross-workspace
   IDs, regular/dangling symlink escapes, multiple configured Markdown Skills in
   one folder, oversized documents, and native configuration preservation.
9. Native configuration/model reads and shared-default/API-key persistence before
   Agent startup, conversation-only startup selections, no secret metadata in
   responses, admin scope, and rejection without partial configuration writes.
10. Native live/inactive history rename, saved model restoration, stale-rename
    conflicts, and UI pin/archive preferences without JSONL modification.
11. Date/pin/archive grouping and host/workspace/session draft isolation; serialized
    draft recovery excludes image bytes and tolerates malformed stored text.
12. Distinct browser cookie names for independent host instances on one domain,
    legacy-cookie compatibility, and logout/revocation isolation between hosts.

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

The resource manager was also checked against the actual local
`~/.pi/agent`, `~/.agents` and `/mnt/data/demo/pi-agent-extensions`. The real
`~/.agent` directory was absent and was displayed as an optional missing source.
The catalog discovered 10 Skills and the project's existing CLI history before
any Agent started. Browser checks read native Skill/SYSTEM contents and exercised
source filters, source/Markdown preview, draft retention/discard, and responsive
list/detail navigation. Browser-only draft checks did not save real user files.

- [Native resource editor](screenshots/resources-desktop.jpg)
- [Native SYSTEM preview](screenshots/instructions-desktop.jpg)
- [Mobile resource manager](screenshots/resources-mobile.jpg)
- [Mobile resource editor](screenshots/resources-mobile-editor.jpg)

The resource preview runs at `http://127.0.0.1:4317` with the real native agent
directory and a separate private temporary UI state directory. The history files
used by the earlier 4318 temporary preview were retained in their original directory.
The active preview is now the native-config host on 4317. Pi's native read stores need
temporary lock files; the actual-config preview required normal host filesystem
access outside the sandbox's read-only home view. No actual user instruction,
Skill, settings, or history content was changed by these read-only checks.

## Workbench flow iteration

The second product pass replaces modal-centered navigation with stable
conversation/project/customization/running/settings destinations and a collapsible
sidebar. See [experience and gap review](workbench-experience.md).

The compiled workbench was exercised using the offline provider at 1365×900 and
390×844. Browser checks covered native history rename, pin and archive/restore,
per-project and per-session draft retention, tab reload, global search with
keyboard selection, unsaved resource navigation protection, Skill insertion,
conversation-only thinking selection before first send, native response,
running-session navigation, file-path references, theme switching, and the
searchable default-model picker. Shared-default saving used only a disposable
agent directory. OAuth-only provider metadata correctly showed its native login
entry without an API-key form. Real OAuth authorization was not performed.

At 390px, both conversation and settings document widths remained 390px. The
send control stayed inside the viewport. The existing native configuration and
10-Skill inventory were also opened in the redesigned workbench without starting
a real Agent or saving real user content.

Browser verification found and repaired a same-domain/multiple-port cookie
collision. New cookies include the persistent host identity, so distinct hosts
keep independent browser sessions. Legacy cookies remain readable for migration;
new successful sign-in uses the scoped name. Sign-in also clears the submitted
connection key from form state after success.

Additional screenshots for this iteration:

- [Redesigned native workbench](screenshots/workbench-v2-desktop.jpg)
- [Redesigned mobile workbench](screenshots/workbench-v2-mobile.jpg)
- [Customization workspace](screenshots/customize-workspace.jpg)
- [Neutral dark settings](screenshots/settings-dark.jpg)
- [Mobile settings](screenshots/settings-mobile.jpg)
- [Mobile searchable model picker](screenshots/model-picker-mobile.jpg)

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
- Integrated Git diff/apply/worktree workflows, extension/connector marketplaces,
  scheduling/cloud handoff, and arbitrary TUI conversion remain product gaps;
  the workbench does not claim full parity with DSH, Codex, or Claude Desktop.
- Draft text survives a tab reload in that tab's sessionStorage. Unsent images
  remain in memory and are lost on reload; drafts are not synced between devices.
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
| Resource manager implementation | Added native resource catalog, admin routes, typed SDK and responsive editor | Integrated locally; backups and revision checks verified |
| Actual-config preview | Loaded native metadata/history and opened files using normal host access for SDK read locks | Read-only content verification; separate temporary UI state |
| Unsaved-draft/browser layout repair | Replaced blocking browser confirmation with an in-page dialog; bounded desktop/mobile editor scrolling | Scoped UI repair, browser checked |
| Workbench product iteration | Added project/navigation/settings surfaces, session organization, independent drafts, model picker and composer context flows | Built and browser checked at desktop/mobile sizes |
| Native configuration and startup selections | Added sanitized pre-Agent settings/model services and per-session model/thinking overrides | Native persistence and permissions covered by isolated tests |
| Multi-host browser connection repair | Namespaced cookies by persistent host identity; retained legacy compatibility and cleared submitted connection form state | Two-host cookie/revocation test and browser reload verified |

Repairs found during verification included native 1.3 API changes, delayed native
history append detection, child-process entry flags/cwd/TypeScript loader handling,
mobile execution-control overflow, native input placeholder semantics, and the
false disconnect status caused by an intentional subscription teardown. These
checks did not publish npm packages, install globally, or expose the host remotely.
GitHub repository synchronization is separate from npm publication.

## Repository guide review

The repository was synchronized with `origin/main` at `8e0a919` before the
documentation review. No newer upstream commits were present. The active npm
layout, capability status, storage ownership, maintenance seams and planned work
are summarized in [current-version.md](current-version.md).

This pass added a repository guide and document/skill indexes, updated the Claude
entry point, scoped retained Electron guides, and added the current npm project
skill. `skills/` and `.agents/skills/` retain matching copies. It did not change
application source, dependencies, package versions or native user data.

Checks completed for this pass:

- `npm run build`: SDK/app TypeScript builds, web typecheck and Vite assets passed.
- Standard skill validation passed for the new npm guide and its discovery copy.
- 41 local documentation links, five skill definitions and 11 matching files
  across the five source/discovery skill pairs were checked.
- `git diff --check` passed.

The older skills retain their custom routing metadata and were checked for YAML
validity and matching copies; the new guide uses standard frontmatter/UI metadata.
The 12-test runtime and browser evidence above describes the application baseline;
those flows were not rerun for this documentation-only change.
