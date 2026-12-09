# Independent Pi WebUI architecture

Status: implemented development baseline, version 0.1.0. The source and protocol
types in `packages/` are authoritative; verification results are recorded separately.

## Ownership

```mermaid
flowchart LR
  CLI[Independent Pi CLI] --> Config[Native Pi configuration]
  CLI --> History[Native JSONL sessions]
  Web[Browser / mobile / another WebUI] --> Client[Client SDK]
  Client --> Host[Authenticated Node host]
  Host --> Catalog[Host workspace and history catalog]
  Host --> Worker[One child process per root session]
  Worker --> SDK[Official Pi SDK 1.8.0]
  SDK --> Config
  SDK --> History
  SDK --> Plugins[Native extensions / tools / resources]
```

There is no RPC relationship with a running independent CLI. The two programs
reuse libraries and disk contracts. They continue history sequentially.

## Host

`packages/app/src/server/` owns authenticated HTTP routes, device pairing,
permissions, WebSocket tickets, static assets, and request deduplication.
`catalog/` owns allowed host roots, cwd selection, recent folders, native history
discovery, preview, and artifact browsing. History preview does not create an Agent.

`resources/` indexes native user/project Skills and instruction files separately
from runtime startup. Its admin-only API provides optimistic document writes,
private backups, recovery, and native Skill registration. The resource manager
preserves Pi context/system-prompt precedence and displays actual loaded paths
from the worker when a session exists. See [resource management](resource-management.md).

`configuration/` reads native settings/model metadata before session startup.
It disables network/OAuth refresh and extension execution for that read, uses
native global settings for explicitly saved defaults, and uses native credential
storage for explicitly supplied API keys. Conversation-only startup choices are
applied by the worker before it leaves the `starting` state.

The UI-only state directory is separate from the shared native agent directory.
It holds device-token hashes, the private owner connection key, host identity,
and UI preferences. Neither state nor native credential directories are available
through the file browser. Raw artifacts download as attachments with a restrictive
content policy.
Resource backups also use the private state directory and are available only
through the validated resource-version routes, never the generic file browser.

## Runtime

`runtime/manager.ts` forks one `worker` per root session, with the shared agent
directory set before native SDK import. Each worker owns its native model runtime,
settings, resources, extensions, and AgentSessionRuntime. Global plugin state is
isolated between root processes. At most eight root runtimes are retained by one
host. Release unused sessions explicitly.

New sessions use the selected cwd and resolved history location. Existing history
uses its header cwd before resources load. Native runtime replacement handles
extension new/switch/fork flows; the host rebinds event subscriptions and UI hooks.
Native compaction changes model context while full active-branch display remains
available from session entries.

Builtin codemode, tool_search, and MCP extension factories are supplied explicitly,
as required by the bare SDK. Native settings determine their behavior. The host
does not depend on a globally installed CLI or change its SDK version.

## Extension presentation

Native lifecycle, commands, tools, prompts, skills, and other resources remain SDK
responsibilities. The host adapts `ExtensionUIContext` using the supported `rpc`
mode: select, confirm, input, editor, notification, status, and text widgets.
Signals, timeouts, and once-only response handling invalidate stale interactions.

Custom TUI components, terminal keyboard hooks, custom headers/footers, and TUI
editors cannot be translated automatically. The UI records a diagnostic. The
PiAgent suite's task-panel state has an application-local read-only adapter.

Loading an extension does not prove that every optional operation of that extension
is compatible. Extension-specific provider access, child execution, browser tools,
and external MCP services retain their own configuration and requirements.

## Browser and remote control

The workbench follows the user's DSH / ChatGPT / Codex direction: neutral white
and gray surfaces, a compact history sidebar, centered empty-state composer, and
restrained controls. Conversation content takes precedence over decorative
headings or promotional cards. Mobile uses the same controls with an overlay
sidebar and full-width detail panels.

Stable destinations separate conversations, projects, customization, running
sessions, and settings. Global search opens projects, history, and actions.
History pin/archive state and appearance preferences live in private UI state;
rename appends native metadata. Draft text is scoped by host/workspace/session
in the browser tab's sessionStorage. Unsent image bytes remain in memory. Leaving
a resource editor with unsaved content requires a local discard/keep decision.
See [workbench experience](workbench-experience.md) for the delivered flows and
remaining product gaps.

The responsive React workbench uses the same public client SDK as an external UI.
The host streams native Pi events and periodic complete snapshots. A reconnect
starts from a fresh snapshot, including partial assistant output and pending
interactions; it then receives ordered events from that stream generation.

Remote access uses scoped devices, single-use pairing, explicit origins, and HTTPS
or an explicitly allowed private-network HTTP deployment. Phone control targets
the host's UI runtime. Closing a browser does not kill tasks; host shutdown does.

## Boundaries

- CLI/UI live synchronization is outside scope.
- Concurrent writes to one native history file are unsupported. Change detection
  catches some conflicts but is not a cross-process writer lock.
- Device scopes cover the bridge; trusted executable extensions retain native
  process privileges.
- The browser file viewer is not an agent filesystem sandbox.
- Host restart restores history, not an in-flight tool process or durable event log.
- Electron sources are retained only as legacy reference.
