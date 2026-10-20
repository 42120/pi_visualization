# Pi Desktop

## A. Project Identity

Electron + React + TypeScript 桌面应用，为 Pi Coding Agent 提供图形化操作界面。

## B. Behavioral Constitution

1. **Think Before Coding** — Understand the codebase and intent before making changes.
2. **Simplicity First** — Prefer the simplest solution that works. Avoid over-engineering.
3. **Surgical Changes** — Make minimal, targeted modifications. Don't refactor unrelated code.
4. **Goal-Driven Execution** — Keep the end goal in focus. Don't get lost in tangential improvements.
5. **Discover→Report** — When entering a new or unfamiliar area, first explore and report findings before proposing changes.
6. **Change→Test** — After any modification, verify the build compiles (`npm run build`).
7. **Complete→Archive** — After finishing a task, offer to summarize what was done.

## C. Skill Routing

| Skill | Path | Purpose |
|-------|------|---------|
| pi-desktop-dev | `.claude/skills/pi-desktop-dev/SKILL.md` | Development standards, architecture, IPC patterns |
| pi-desktop-code-map | `.claude/skills/pi-desktop-code-map/SKILL.md` | Codebase navigation, file lookup, IPC routes |
| pi-desktop-workflow | `.claude/skills/pi-desktop-workflow/SKILL.md` | Dev/build/package/IPC workflows |
| pi-desktop-change-model | `.claude/skills/pi-desktop-change-model/SKILL.md` | Change management, impact analysis, risk assessment |

### Global Skills

Project skills take priority, but don't forget globally installed skills (`~/.claude/skills/`).
Use `/skills` to list all available skills. Don't reimplement what a global skill already does.

## D. Quick Commands

| Command | Action |
|---------|--------|
| `npm run dev` | Start dev server + Electron (HMR) |
| `npm run build` | TypeScript check + production build |
| `npm run electron:build:win` | Build + package Windows NSIS installer |

## M1. Tech Stack

| Layer | Version |
|-------|---------|
| Electron | ^42.0.0 |
| React | ^18.3.1 |
| TypeScript | ^6.0.0 |
| Vite | ^8.0.0 |
| pi-coding-agent | ^0.75.0 |
| pi-ai | ^0.75.0 |

## M2. Key Directories

- `electron/` — Main process: window management, IPC, pi SDK bridge
- `src/components/` — React UI components (ChatPanel, SettingsPanel, StatusBar, FileExplorer)
- `src/hooks/` — React hooks (usePiSession — core session state management)
- `src/types/` — TypeScript type declarations (Window.piAPI interface)
- `src/styles/` — Global CSS theme (CSS variables, dark theme)

## M5. Domain Glossary

| Term | Meaning |
|------|---------|
| pi SDK | `@earendil-works/pi-coding-agent` — AI engine SDK |
| pi-bridge | `electron/pi-bridge.ts` — wraps pi SDK for IPC communication |
| usePiSession | Custom React hook managing session lifecycle, event subscription, and UI state |
| IPC Route | Named channel (`namespace:action`) between renderer and main process |
| Provider | AI model provider (e.g., anthropic, openai) with its auth configuration |
