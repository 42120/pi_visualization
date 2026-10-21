# Pi WebUI

Use [AGENTS.md](AGENTS.md) as the current repository guide.

The active application is a Node host, a public client SDK and a React/Vite
workbench in `packages/`. It uses the official Pi SDK and shares native files
with an independent CLI. It does not use Electron IPC.

- Version/capability baseline: [docs/current-version.md](docs/current-version.md).
- Documentation map: [docs/README.md](docs/README.md).
- Current skill: [pi-webui-development](skills/pi-webui-development/SKILL.md).
- Retained Electron guide: [legacy/README.md](legacy/README.md).

Use the npm scripts in the root `package.json`. The `pi-desktop-*` skills and
Electron commands describe retained legacy code only.
