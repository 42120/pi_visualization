# Pi WebUI

An independent Node.js application using the official Pi 1.3 SDK. The npm tarball
contains the host, CLI binary, session worker, and compiled responsive WebUI.
Node.js 22.19+ is required; Node.js 24 LTS is recommended.

```sh
pi-webui /path/to/project
pi-webui serve /path/to/project --port 4317
pi-webui --help
```

The executable is `pi-webui`; the ordinary `pi` CLI remains independent. Both use
`~/.pi/agent` by default, including native settings, authentication, extensions,
and JSONL sessions. Use `--agent-dir`, `--session-dir`, `--history-dir`, and `--root`
for explicit locations. Releasing a session allows sequential continuation in CLI.
Do not write the same session concurrently from CLI and WebUI.

The **自定义** sidebar destination manages shared `~/.pi/agent` and
`~/.agents/skills` resources, optional `~/.agent/skills`, and project resources.
Administrators can create/edit Skills, change registration, edit AGENTS/SYSTEM
files, and restore private backups without starting an Agent. Native instruction
precedence is retained; idle sessions can reload resources through the SDK.

The browser workbench includes project navigation, history search and native
rename, UI-only pins/archives, independent text drafts, running sessions, and
sectioned settings. Model selection works before Agent startup. Explicitly
saving model defaults uses native settings; conversation-only selections do not
change those defaults. The appearance can follow light/dark/system preferences.

The host listens on loopback by default. Startup opens an authenticated browser;
`serve` or `--no-open` suppresses this. The private UI state directory contains
`connection.json` (mode 0600) for manual connection. Never share the owner key;
create a scoped, single-use, five-minute device pairing code in the UI instead.

Remote HTTPS:

```sh
pi-webui serve /path/to/project --host 0.0.0.0 \
  --tls-cert /path/to/cert.pem --tls-key /path/to/key.pem
```

On an existing private encrypted network, `--allow-insecure` explicitly allows
remote HTTP. Another WebUI may use `@pi-webui/sdk` with an authenticated host URL;
configure its exact origin through `--allow-origin https://your-webui.example`.
Mobile clients open the host's reachable HTTPS URL and enter their pairing code.
The host process must remain running; browser closure does not stop its sessions.

Programmatic startup (Node only):

```js
import {startServer} from '@pi-webui/app/server';
const host = await startServer({cwd: process.cwd(), port: 4317});
// Keep host.auth.bootstrap private, or distribute scoped pairing codes.
await host.close();
```

Native tools, commands, resources, model authentication, and extension lifecycle
run in the host. Select/confirm/input/editor, status lines, and text widgets are
adapted to the browser. Arbitrary terminal components use a diagnostic fallback;
they are not automatically converted to web components. Directory roots restrict
the bridge's file browser, not the tools of an authorized agent.

Version 0.1.0 is a local development package. No npm publication is implied.
