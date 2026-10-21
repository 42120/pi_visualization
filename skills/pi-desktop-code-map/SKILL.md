---
name: pi-desktop-code-map
description: Locate files and IPC routes in the retained Electron implementation under electron/ and src/. This legacy guide does not cover the current npm workbench under packages/.
model_tier: L0
skill_tier: atomic
version: 1.0.0
status: active
---

# Pi Desktop — Code Map

> Legacy Electron scope. Apply this guide only to retained `electron/` and
> `src/` code. For current `packages/` work, use the repository-root `AGENTS.md`
> and `skills/pi-webui-development/SKILL.md`. Historical commands below are not
> active root npm scripts.

> **L0 skill**: Must delegate lookup queries to Haiku. Do not execute file searches with main model.

## Directory Structure

```
pi-desktop/
│
├── electron/                  # Main process (Node.js)
│   ├── main.ts                # Window management, IPC handler registration
│   ├── preload.ts             # contextBridge API (piAPI)
│   ├── pi-bridge.ts           # pi SDK bridge, event forwarding, auth
│   └── types.ts               # Bridge-layer type definitions
│
├── src/                       # Renderer process (React)
│   ├── main.tsx               # React entry point
│   ├── App.tsx                # Main layout (titlebar + sidebar + chat)
│   ├── App.css                # Layout styles
│   ├── types/
│   │   └── global.d.ts        # Window.piAPI interface declaration
│   ├── hooks/
│   │   └── usePiSession.ts    # Pi session state management hook
│   ├── components/
│   │   ├── ChatPanel.tsx/css  # Chat UI, streaming display, input
│   │   ├── FileExplorer.tsx/css # File tree (UI skeleton)
│   │   ├── SettingsPanel.tsx/css # Provider auth, model switching
│   │   └── StatusBar.tsx/css  # Model, tokens, cost bar
│   └── styles/
│       └── global.css         # CSS variables, dark theme
│
├── index.html                 # Entry HTML
├── vite.config.ts             # Vite + Electron build config
├── package.json               # Dependencies, scripts, builder config
├── tsconfig.json              # TypeScript config
├── tsconfig.node.json         # TS config for Node (Vite/dev)
│
├── resources/
│   └── icon.png               # App icon
│
├── dist/                      # Build output — renderer
├── dist-electron/             # Build output — main process
└── release/                   # electron-builder installer output
```

## Layer Mapping

| Layer | Directory | Environment | Key File |
|-------|-----------|-------------|----------|
| Entry | `src/main.tsx` | Browser | React DOM root |
| UI Components | `src/components/` | Browser | `ChatPanel.tsx`, `SettingsPanel.tsx` |
| State/Lifecycle | `src/hooks/` | Browser | `usePiSession.ts` |
| IPC Bridge | `electron/preload.ts` → `electron/main.ts` | Node/Browser | contextBridge calls ipcMain |
| SDK Integration | `electron/pi-bridge.ts` | Node | pi SDK dynamic import, event subscription |
| Build | `vite.config.ts` | Node | Vite plugins, electron builder config |

## IPC Route Quick-Lookup

| Route | Direction | Handler in `main.ts` | Added to `preload.ts`? |
|-------|-----------|----------------------|----------------------|
| `pi:init` | Renderer → Main | ✅ | ✅ |
| `pi:prompt` | Renderer → Main | ✅ | ✅ |
| `pi:steer` | Renderer → Main | ✅ | ✅ |
| `pi:followUp` | Renderer → Main | ✅ | ✅ |
| `pi:getModels` | Renderer → Main | ✅ | ✅ |
| `pi:setModel` | Renderer → Main | ✅ | ✅ |
| `pi:abort` | Renderer → Main | ✅ | ✅ |
| `pi:getSessionInfo` | Renderer → Main | ✅ | ✅ |
| `pi:auth:*` (6 routes) | Renderer → Main | ✅ | ✅ |
| `pi:models:*` (2 routes) | Renderer → Main | ✅ | ✅ |
| `pi:event` | Main → Renderer | — | ✅ |
| `pi:status` | Main → Renderer | — | ✅ |
| `pi:error` | Main → Renderer | — | ✅ |
| `pi:auth:statusChanged` | Main → Renderer | — | ✅ |
| `pi:auth:oauthProgress` | Main → Renderer | — | ✅ |

## State Flow

```
User Input → usePiSession.sendMessage()
           → window.piAPI.prompt(text)    [IPC invoke]
           → pi-bridge.session.prompt()   [pi SDK]
           → AI response + tool calls
           → session.subscribe() events   [pi SDK]
           → window.piAPI.onEvent()       [IPC send]
           → usePiSession state update    [React setState]
           → React components re-render
```

## Quick File Lookup

| Need | File(s) |
|------|---------|
| Add a new IPC route | `electron/main.ts` + `electron/preload.ts` + `src/types/global.d.ts` |
| Change AI behavior | `electron/pi-bridge.ts` (SDK config) |
| Add a UI component | Create in `src/components/`, register in `App.tsx` |
| Change auth flow | `electron/pi-bridge.ts` (auth methods), `src/components/SettingsPanel.tsx` (UI) |
| Modify build | `vite.config.ts` + `package.json` (build config) |
| Update dependencies | `package.json` + check Vite config externals |
| Add a new event subscription | `electron/pi-bridge.ts` + `electron/preload.ts` + `src/hooks/usePiSession.ts` |

## Handoff

Found the right file? Switch to `pi-desktop-dev` for development conventions and coding patterns.

→ `skills/pi-desktop-dev/` — development standards, IPC patterns, coding conventions
