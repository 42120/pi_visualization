# Current version: the independent Pi npm workbench

Reviewed against baseline `8e0a919` on `main`. This is the npm architecture that
follows the retained Electron version. The application remains a `0.1.0`
development package; its embedded official Pi SDK is `1.8.0`. Source sync and
documentation organization do not change these versions or publish packages.

## Position and baseline

The UI is an independent application built around the official Pi kernel SDK.
A Node host owns authenticated APIs and child workers; each root worker owns a
native AgentSessionRuntime, model service, loader and extension lifecycle.

| Component | Baseline | Authority |
| --- | --- | --- |
| Root | Private npm Workspaces project, `0.1.0` | `package.json` |
| Application | `@pi-webui/app@0.1.0`, executable `pi-webui` | `packages/app/package.json` |
| Client SDK | `@pi-webui/sdk@0.1.0`, dependency-free ESM/types | `packages/sdk/package.json` |
| Browser | Private `@pi-webui/web@0.1.0`, React `18.3.1`, Vite `8.3.4` | `packages/web/package.json` |
| Native kernel | `@earendil-works/pi-coding-agent@1.8.0` | App dependency |
| Toolchain | Node `22.19+`, TypeScript `5.9.3` | Root manifest |
| Bridge protocol | Version `1`, development compatibility | SDK DTOs and host response |

The normal `pi` executable is separate. Native files and JSONL enable sequential
continuation, without attaching to a running CLI. This checkout does not require
upgrading the independently installed CLI or using its SDK installation.

## Active layout and retained files

```text
AGENTS.md                    current development guide
CLAUDE.md                    entry point to the same guide
package.json                 workspaces and actual npm commands
tsconfig.base.json           active shared TypeScript configuration
packages/
  sdk/src/                   public client, DTOs and transport
  app/src/
    cli.ts                   executable and foreground lifecycle
    server/                  HTTP/WS, devices, scopes and private store
    catalog/                 workspaces, native history and files
    configuration/           pre-Agent models, defaults and credentials
    resources/               Skills/instructions, revisions and backups
    runtime/                 child manager and native Pi worker adapter
  web/src/                   current browser workbench
scripts/                     development, ordered build and consumer check
tests/                       offline fixtures and behavioral checks
skills/                      maintained project skills
.agents/skills/              matching discovery copies
docs/                        current design, contracts and verification
legacy/                      original Electron manifests and README
electron/, src/              retained source, excluded from new build
```

Root `index.html`, `vite.config.ts`, `tsconfig.json` and `tsconfig.node.json`
also belong to retained Electron code. The active browser uses its own files
under `packages/web/`; active TypeScript projects extend `tsconfig.base.json`.
Old `electron:build:win` and `preview` instructions are historical, not root npm
scripts.

This pass moves no legacy source. The repository guide, Claude entry point,
document index and skill scopes identify which version they describe.
`pi-desktop-*` names remain available for retained desktop work;
`pi-webui-development` covers current npm development.

## Runtime and data ownership

```mermaid
flowchart LR
  Browser[Browser / mobile / external WebUI] --> Client[Workbench client SDK]
  Client --> Host[Authenticated Node host]
  Host --> Catalog[Read catalog / configuration / resources]
  Host --> Worker[UI-owned root worker]
  Worker --> Pi[Official Pi SDK and extensions]
  Catalog --> Shared[Native configuration and JSONL history]
  Pi --> Shared
  CLI[Independent Pi CLI] --> Shared
```

| Data | Owner and behavior |
| --- | --- |
| Settings, models, provider auth | Native Pi files, normally `~/.pi/agent`; explicit default/key saves use native services |
| History and branches | Native SessionManager JSONL; preview is read-only, continuation uses the same history |
| Skills and instructions | Native user/project files, shared `.agents/skills`, optional `.agent/skills`, native trust and precedence |
| Devices, host identity, UI preferences, resource backups | Private UI state, normally `~/.local/state/pi-webui` |
| Draft text | Browser tab sessionStorage, scoped by host/workspace/session |
| Unsent images | Browser memory; reload loses them |
| Live tasks and command deduplication | Host/worker memory; browser closure retains work while the host stays alive |
| Web assets | Built and copied into `packages/app/dist/public/` for the app tarball |

Catalogs, settings and resources work before an Agent is created. Models/providers
defined only by extensions become known after the extension loads in a worker.
Inventory and pre-start credential metadata do not prove a provider connection
or actual resource load.

## Capability status

| Area | Implemented | Boundary |
| --- | --- | --- |
| Projects and sessions | Folder selection, native history, preview, continuation, rename, tree/fork/edit/regenerate | CLI/UI take turns writing; no live CLI attachment |
| Navigation | Projects, customization, running work, settings, search, sidebar rail/mobile drawer | URL restoration, not a full browser-history router |
| Input | Model search/favorites, thinking, files/images, Skill/native-command suggestions, steering/follow-up | File references are textual; no Git patch application |
| Organization | Pinned/date-grouped history, archive/restore, separate drafts | Archive does not delete history; drafts are not cross-device sync |
| Models/auth | Pre-Agent catalog, shared defaults, native key persistence and OAuth entry | Real provider/OAuth/MCP combinations are not exhaustively verified |
| Skills/instructions | Discovery, edits, registration, source/precedence labels, revisions, backups, restore, reload | Package resources can be read-only; no installation marketplace |
| Extensions | Native tools/commands/lifecycle, standard dialogs, status/text widgets, PiAgent task-state display | Custom TUI needs web adapters; task-state display is read-only |
| Remote bridge | Typed HTTP/WS, scopes, pairing, tickets, revocation, reconnect snapshot | External network/TLS deployment needs operational validation |
| Mobile/web shell | Responsive UI, manifest and shell-caching service worker | Execution still needs a reachable live host |
| Packaging | App/SDK tarballs and clean consumer validation | Namespace, license/release metadata and npm publication are pending |

## Development and evidence

Start with `AGENTS.md` and the owning source. The build order is SDK → app → web
→ asset copying. Development builds the SDK, then starts a TypeScript host and
Vite. Host/worker edits need a host restart; browser edits use HMR.

[Verification evidence](verification.md) records 12 passing tests with the optional
extension suite enabled, package consumer checks and desktop/mobile browser
checks. These are recorded results, not a claim that a documentation change reran
every check. New verification follows the changed behavior and package boundary.

## Maintenance boundaries

- `App.tsx` currently coordinates authentication, workspace/session lifecycle,
  event reconciliation, navigation and input. Extracting these responsibilities
  later should preserve draft ownership, pending startup sends and interactions;
  a component split alone does not verify that continuity.
- Both `packages/web/src/styles.css` and `workbench.css` are active. `main.tsx`
  imports the workbench overrides last. Existing transcript, resource and branch
  styles still use the base sheet, so it is not the same as retained root `src/`.
- Native upgrades touch specific adapter seams: `catalog.resolveSessionDir`
  reproduces a native path helper that is not exported at the package root;
  `runtime/worker.ts` supplies builtin extension factories and thinking-level
  adaptation. Keep their native integration checks when changing the Pi pin.
- Automated coverage primarily exercises host/native integration plus pure UI
  state. Complete browser flows currently have recorded manual checks; a passing
  native suite alone does not verify every navigation, input or responsive flow.

## Next product priorities

1. **Project change review.** Add real working-tree status, file diffs and explicit
   apply/revert operations through host and typed SDK. The current file browser
   is read-only.
2. **Extension presentation.** Add typed adapters for concrete plugin task/control
   surfaces while preserving native execution and unsupported diagnostics.
   Successful loading alone does not establish complete web compatibility.
3. **Operational continuity.** Define service lifecycle, recovery and durable
   command outcomes before promising host-restart task continuation or unattended
   scheduling. Validate the remote path using an external client.
4. **Release preparation.** Resolve namespace ownership, licensing and package
   metadata, align app/SDK versions and verify consumers for an explicitly
   requested registry release.

These are planned directions. This pass organizes the current implementation and
guidance; it does not implement these features or change shared native data.
