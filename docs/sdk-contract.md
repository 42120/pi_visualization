# Workbench SDK and bridge contract

Status: implemented development API, protocol version 1 / package version 0.1.0.
Authoritative DTOs: `packages/sdk/src/protocol.ts`; client: `src/index.ts`.

## Two SDK responsibilities

The official Pi SDK handles AgentSession, models, native authentication, tools,
extensions, resources, compaction, and session persistence on the host. The
Workbench SDK is a dependency-free browser/Node HTTP and WebSocket client.

No Pi SDK instances, filesystem handles, provider credentials, Node imports, or
Electron interfaces are exported into the browser bundle.

## Identities and lifecycle

| Identity | Meaning |
| --- | --- |
| `hostId` | Persistent UI host identity |
| `workspaceId` | Allowed canonical host cwd |
| `sessionRef` | Host catalog reference to a native history path |
| `sessionId` | Native Pi session ID |
| `runtimeId` | Active UI-owned worker |
| `requestId` | Command deduplication within a host lifetime |
| `interaction.id` | A pending approval/input request |
| `streamId`, `seq` | Stream generation and ordering |

List or preview history before opening a `sessionRef`. Preview is read-only.
Opening a runtime returns `starting`; subscribe or fetch snapshots until `idle`
before sending its first command. A browser disconnect leaves the worker running.
Release an idle runtime to continue its history from CLI.

## Client API

```ts
import {createWorkbenchClient, WorkbenchError} from '@pi-webui/sdk';
const client = createWorkbenchClient({baseUrl: 'https://host.example'});
await client.connect(pairingCode, 'My client');
const host = await client.host.describe();
const ws = await client.workspaces.open(host.initialCwd);
const history = await client.sessions.list(ws.id);
const preview = history[0] && await client.sessions.preview(history[0].ref);
const initial = await client.sessions.open({workspaceId: ws.id});
const stop = client.subscribe(initial.id, event => {
  // Render snapshot / native Pi event / pending interaction / plugin panel.
});
// Submit only after receiving an idle snapshot.
await client.execution.submit({
  runtimeId: initial.id,
  requestId: crypto.randomUUID(),
  text: 'Explain this workspace',
});
stop();
```

| Group | Operations |
| --- | --- |
| `host` | describe, preferences, savePreferences |
| `workspaces` | browse, open, recent |
| `sessions` | list, preview, open, snapshot, release, command |
| `execution` | submit, abort, setModel, setThinking |
| `interactions` | respond |
| `files` | list, read |
| `auth` | list status, setKey, login, logout |
| `devices` | list, pair, revoke |

Runtime commands are `prompt`, `abort`, `model`, `thinking`, `name`, `compact`,
`tree`, `fork`, `reload`, `apiKey`, `login`, `logout`, `regenerate`, and `edit`.
`regenerate` and `edit` navigate the native tree back before the selected user
message and resend there, so the old branch remains in the same JSONL. `fork`
accepts `position: "at"` to copy the branch through any selected entry into a new
session.
API-key/OAuth commands require administrator scope; ordinary execution requires
operation scope; interactions require approval scope.

## Authentication and transport

All API paths begin `/api/v1`. `POST /connect` accepts an owner connection key or
single-use five-minute pairing code, then creates a device. Browser sign-in sets
an HttpOnly SameSite cookie; the SDK can also send its device bearer token.
Existing native provider secrets are never returned.

A WebSocket uses a 30-second single-use ticket obtained from
`POST /events/ticket`. Persistent device tokens are not placed in WebSocket URLs.
An explicit allowed browser origin is required for a separate-origin UI.
Revoking a device invalidates subsequent requests and closes its sockets.

Events contain `streamId`, `seq`, `runtimeId`, `type`, and `data`. Event types:
`snapshot`, `pi`, `interaction`, `interaction_resolved`, `status`, `error`,
`closed`, and `plugins`. Reconnect uses snapshot resynchronization rather than a
promise of replay. Client code replaces state on snapshot before applying deltas.
Pending approvals retain identity and expiry. Duplicate/expired responses fail.

Identical command retries with the same request ID reuse the receipt. Reusing the
ID for different arguments returns `REQUEST_ID_CONFLICT`. The journal is bounded
and in memory. After host restart, inspect native history before resubmitting.

Errors use `{error:{code,message,details?}}`; the SDK throws `WorkbenchError`.
Native provider failures remain visible in assistant output as well as host error
events. Extension terminal-presentation gaps appear in snapshot diagnostics.

## Compatibility

Protocol/package version 0.1.0 is a development baseline, not a stable public
compatibility guarantee. Future wire changes must update protocol DTOs, server,
client, UI, tests, and this document together. No packages have been published.
