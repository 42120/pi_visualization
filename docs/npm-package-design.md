# npm package development and runtime

Status: implemented local packages, version 0.1.0. Registry publication and
namespace ownership remain an explicit future release decision.

## Layout

```text
package.json                 private npm Workspaces root
package-lock.json            shared development lockfile
scripts/build.mjs            SDK → app → WebUI → copy assets
scripts/dev.mjs              SDK build, TypeScript host, Vite
scripts/check-packages.mjs   tarballs + clean consumer verification
packages/sdk/                @pi-webui/sdk (public client and protocol)
packages/app/                @pi-webui/app (Node host, CLI, workers)
packages/web/                @pi-webui/web (private React/Vite workspace)
legacy/                      previous Electron manifests and README
src/, electron/              retained legacy source, excluded from new build
docs/                        current architecture and contract
```

The app depends on the official Pi SDK 1.3.0, the matching client SDK version, and
`ws`. Its tarball includes `dist/cli.js`, server/catalog/runtime JavaScript,
TypeScript declarations, and `dist/public/` compiled assets. The WebUI workspace
is not a runtime dependency and consumers do not need Vite or Electron.

The client SDK exports `.` and `./protocol` with ESM and declarations. The app
exports a Node-only `./server` for `startServer()`. Ordinary exact package
dependencies allow workspace linking locally and registry resolution after an
actual release. No production dependency uses an absolute path or `file:` link to
the development checkout.

## Command

`pi-webui [serve] [directory] [options]` starts the host in the foreground.
An omitted directory uses invocation cwd. Default host/port are 127.0.0.1:4317.
The ordinary `pi` command remains independent.

`--no-open` or `serve` suppresses browser launch. `--agent-dir` selects shared
native configuration. `--state-dir` selects private UI state. `--session-dir`
overrides native session output, and repeatable `--history-dir` discovers extra
history. `--root` restricts bridge paths. `--extension` adds a native package or
extension path.

Remote options are `--host`, `--tls-cert`, `--tls-key`, `--allow-origin`, and an
explicit `--allow-insecure` for an already-private encrypted network. Use
`--token-env` to supply the initial owner connection key from a named environment
variable. Startup prints a private connection-file location instead of its key.

The installed binary resolves compiled assets and worker entry points relative to
its own package. It does not depend on invocation cwd, a global Pi CLI, or source
TypeScript. Normal shutdown disposes workers; it does not register a system service.

## Build and consumer verification

```sh
npm ci
npm run build
npm test
npm run check:packages
```

The package check writes both tarballs to `artifacts/`, validates required files
and excluded development directories, installs into an isolated consumer prefix,
checks help from another cwd, launches the installed CLI on an ephemeral loopback
port with isolated state/configuration, serves the UI, and initializes the native
worker. It stops the process and removes its temporary consumer.

Local installation requires both tarballs while the SDK is unpublished. See the
root README. No global install, npm publication, CLI upgrade, service registration,
or external exposure is performed as part of this development work.

## Release boundary

Before a registry release, choose an owned namespace, finalize package metadata
and licensing, review the current verification report and dependency audit, align
app/SDK versions, then explicitly authorize publication. Package-building scripts
do not publish. The native SDK is pinned so a later upstream migration is reviewed
as a separate change.
