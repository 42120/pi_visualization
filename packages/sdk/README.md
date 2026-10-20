# Pi WebUI client SDK

A dependency-free ESM client for browsers and Node.js 22.19+. It connects to a
running `@pi-webui/app` host through authenticated HTTP and WebSocket events.

```ts
import {createWorkbenchClient} from '@pi-webui/sdk';
const client = createWorkbenchClient({baseUrl: 'https://your-host.example'});
await client.connect(pairingCode, 'My mobile client');
const host = await client.host.describe();
const workspace = await client.workspaces.open(host.initialCwd);
const history = await client.sessions.list(workspace.id);
const runtime = await client.sessions.open({workspaceId: workspace.id});
const unsubscribe = client.subscribe(runtime.id, event => {
  if (event.type === 'snapshot') console.log(event.data);
});
// Wait for an idle snapshot before submitting the first message.
await client.execution.submit({runtimeId: runtime.id, text: 'Explain this project'});
unsubscribe();
```

Use `token` in client options for an existing device bearer token. Browser clients
also use the host's HttpOnly, SameSite cookie; do not put persistent tokens in URLs
or localStorage. A cross-origin UI needs an explicit host `--allow-origin` entry.
Node clients should retain the device token from `connect()` if needed across
processes. This SDK exposes no existing Pi provider secrets.

API groups: `host`, `workspaces`, `sessions`, `execution`, `interactions`, `files`,
`auth`, and `devices`. Protocol DTOs are exported from `@pi-webui/sdk/protocol`.
`WorkbenchError` provides `code`, `message`, and optional `details`.

Commands accept a caller-supplied `requestId` for retry deduplication while the host
is running. WebSocket connections use a 30-second single-use ticket. Reconnect
begins with a fresh runtime snapshot, including pending interactions and partial
assistant output; subscribers then receive ordered events (`streamId`, `seq`).
No event replay across host restarts is promised. Native JSONL history persists.

Directory paths refer to the host. `sessionRef` identifies host-discovered native
history; `runtimeId` identifies an active host process. Release the runtime before
continuing its file from a separate CLI. Closing the client keeps the task running.

The package name/version describe a local development package, not a published
registry release.
