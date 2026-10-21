# Pi WebUI

An independent npm application for Pi: a Node.js host and a responsive browser
workbench using the official Pi 1.3.0 SDK. The regular `pi` CLI and this application
run independently, sharing native configuration, extensions, and JSONL history.

The application is implemented in `packages/`. The earlier Electron sources in
`src/` and `electron/` remain as reference; their original manifests and README
are saved in `legacy/`. The new build does not use Electron.

For a version walkthrough, start with the [current version](docs/current-version.md)
and [documentation map](docs/README.md). Contributors and coding agents should
use [AGENTS.md](AGENTS.md); `pi-desktop-*` guides apply to retained Electron code.

## Development

Use Node.js 22.19+ (24 LTS recommended) and npm.

```sh
npm ci
npm run dev
```

The API host listens on 127.0.0.1:4317 and Vite on 127.0.0.1:5173. Open the Vite
address and use the connection key from the host's private connection file.
Development uses the normal Pi configuration unless explicit host options are
supplied. Merely previewing history does not initialize an Agent.

For the compiled application:

```sh
npm run build
npm start -- /absolute/path/to/project
npm start -- serve /absolute/path/to/project --port 4317
```

The host opens a browser by default. `serve` or `--no-open` keeps it in the
foreground without opening a tab. Closing the browser leaves host tasks running.
Stopping the host stops its worker processes after bounded cleanup.

## npm packages

| Workspace | Role | Ships to consumers |
| --- | --- | --- |
| `@pi-webui/app` | CLI, host API, native SDK runtime | Built JavaScript, declarations, worker and compiled WebUI |
| `@pi-webui/sdk` | Browser/Node client and protocol | Dependency-free ESM and TypeScript declarations |
| `@pi-webui/web` | React browser workbench | Private build workspace; assets copied into the app |

These are local development names at version 0.1.0. Nothing has been published to
npm, and registry namespace ownership has not been established.

```sh
npm run build
npm run check:packages
```

The package check produces two tarballs in `artifacts/`, installs both in a clean
temporary consumer directory, starts the installed CLI from a different cwd, and
checks the bundled UI and native worker. It does not install globally or publish.

An explicit local installation can use both tarballs:

```sh
npm install --prefix /path/to/local-install \
  /absolute/path/to/artifacts/pi-webui-sdk-0.1.0.tgz \
  /absolute/path/to/artifacts/pi-webui-app-0.1.0.tgz
/path/to/local-install/node_modules/.bin/pi-webui /path/to/project
```

## Shared native resources

By default both CLI and UI use `~/.pi/agent`. `PI_CODING_AGENT_DIR` or
`--agent-dir` selects another native configuration directory. Native SDK services
load settings, model definitions, authentication, packages, extensions, prompts,
skills, project instructions, and applicable MCP configuration.

The selected host folder establishes cwd before project resources or a new runtime
load. Opening an existing session uses the cwd recorded in that native history.
History discovery supports native per-cwd directories, settings/environment session
directory overrides, `--session-dir`, and repeatable `--history-dir` additions.
The UI reads the complete active branch for display, including messages preceding
compaction; the SDK still manages the model's compacted context.

The **自定义** sidebar destination works before session startup. Administrators
can inspect the native user/project sources, create/edit Skills, switch their
registration, and edit `AGENTS.md`, `SYSTEM.md` and related instruction files.
Saves detect external edits and keep private backups with version restoration.
The editor distinguishes native prompt locations from files applied through
AGENTS/extension references, and can reload the current idle session. The default
shared user Skills location is `~/.agents/skills`; `~/.agent/skills` is supported
as an optional compatibility source. See [resource management](docs/resource-management.md).

The workbench has project navigation, a collapsible sidebar, global search,
date-grouped history, native rename, reversible pin/archive actions, a running
session list, and a dedicated settings page. Text drafts remain separate per
workspace/session and survive a tab reload. Choose the model and thinking level
before sending the first message; ordinary conversation selections leave native
defaults unchanged. Appearance supports neutral light/dark/system themes.
See [workbench experience](docs/workbench-experience.md) for the implemented flows,
reference review, storage semantics, and remaining product gaps.

The UI can preview without opening an Agent, resume the same JSONL, append messages,
rename, navigate the native tree, fork, and release a runtime. CLI and UI should
take turns writing a session. The upstream store does not supply a cross-program
writer lock; the UI's change detection is best effort, not concurrent editing.

User/project extension loading, tools, commands, lifecycle, status, and text
widgets use native SDK facilities. Browser adapters implement select, confirm,
input, editor, abort/expiry, and reconnection of pending requests. TUI custom
components require a web presentation adapter; unsupported components produce a
visible diagnostic. The existing PiAgent task panel has a read-only presentation
bridge. This does not change its execution logic.

## Remote browser and mobile

```sh
pi-webui serve /path/to/project --host 0.0.0.0 \
  --tls-cert /path/to/cert.pem --tls-key /path/to/key.pem \
  --root /path/to/allowed/projects
```

Remote binding requires HTTPS, or explicit `--allow-insecure` when already using a
private encrypted network. The default is loopback. An HTTPS reverse proxy may
forward to loopback; add its exact browser origin with `--allow-origin`.

Open the reachable host URL on a phone. A connected administrator can create a
single-use five-minute pairing code with read-only or operation/approval scopes,
then revoke the device later. The owner connection key is kept in the private UI
state directory; startup prints its file location without printing the key.
Native provider secrets are handled on the host and are not returned to clients.

Other WebUIs can use `@pi-webui/sdk`. Set `baseUrl` to the target host and add the
client's exact origin with `--allow-origin`. HTTP uses a device bearer token or
HttpOnly cookie. WebSocket connections use a single-use short-lived ticket;
reconnect begins with a fresh snapshot including partial output and interactions.
Commands accept request IDs to avoid duplicate execution on retries during one
host lifetime. The event journal is not durable across host restarts.

Allowed directory roots bound directory selection and artifact browsing. They
are not a sandbox for tools run by an authorized agent. Keep the host running to
retain live tasks; history remains native and persistent after shutdown.

## Checks and implementation references

```sh
npm run typecheck
npm test
PI_WEBUI_TEST_EXTENSION_DIR=/path/to/pi-agent-extensions npm test
npm run check:packages
npm audit --omit=dev
```

Tests use isolated temporary agent/config/workspace directories and an in-process
offline Pi provider. They do not call a paid provider or modify the user's CLI
configuration. The optional suite check loads an existing extension directory.

- [Architecture](docs/ui-architecture.md)
- [Current version and capability status](docs/current-version.md)
- [Documentation map](docs/README.md)
- [SDK and bridge contract](docs/sdk-contract.md)
- [Native resource management](docs/resource-management.md)
- [Workbench experience](docs/workbench-experience.md)
- [Package structure and release boundaries](docs/npm-package-design.md)
- [Application package](packages/app/README.md)
- [Client SDK](packages/sdk/README.md)
- [Verification and remaining limits](docs/verification.md)
