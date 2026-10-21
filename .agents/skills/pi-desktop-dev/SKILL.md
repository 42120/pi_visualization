---
name: pi-desktop-dev
description: Maintain the retained Electron main, preload and renderer code under electron/ and src/. Use this legacy guide for IPC and desktop conventions, not the current packages/ npm application.
model_tier: L1
skill_tier: atomic
version: 1.0.0
status: active
---

# Pi Desktop — Development Standards

> Legacy Electron scope. Apply this guide only to retained `electron/` and
> `src/` code. For current `packages/` work, use the repository-root `AGENTS.md`
> and `skills/pi-webui-development/SKILL.md`. Historical commands below are not
> active root npm scripts.

## Tech Stack

| Layer | Technology | Version |
|-------|-----------|---------|
| Desktop framework | Electron | ^42.0.0 |
| Frontend | React 18 + TypeScript | ^18.3.1 / ^6.0.0 |
| Build tool | Vite 8 + vite-plugin-electron | ^8.0.0 / ^0.29.0 |
| AI engine | @earendil-works/pi-coding-agent | ^0.75.0 |
| Model tools | @earendil-works/pi-ai | ^0.75.0 |
| Packaging | electron-builder | ^26.8.0 |

## Architecture Principles

### 1. Two-Process Model

```
Main Process (Node.js)  ←─ IPC (contextBridge) ─→  Renderer Process (React)
```

- **Main process** (`electron/`): Electron window management, pi SDK integration, IPC handlers
- **Renderer process** (`src/`): React UI, state management via `usePiSession` hook
- Communication: `ipcMain.handle` / `ipcRenderer.invoke` (strictly typed via `PiAPI` interface)

### 2. ESM Dynamic Import Pattern

pi SDK packages are ESM-only. In CJS main process, import them via dynamic `import()`:

```typescript
// ✅ Correct — dynamic import in CJS
const [{ createAgentSession }, { getModel }] = await Promise.all([
  import('@earendil-works/pi-coding-agent'),
  import('@earendil-works/pi-ai'),
])

// ❌ Wrong — static import will fail in CJS
import { createAgentSession } from '@earendil-works/pi-coding-agent'
```

Vite config must keep `dynamicImportInCjs: true` in `rollupOptions.output`.

### 3. IPC Bridge Pattern

Every new IPC feature follows this 3-layer chain:

```
① electron/main.ts     — ipcMain.handle('namespace:action', handler)
② electron/preload.ts  — contextBridge.exposeInMainWorld('piAPI', { action: ... })
③ src/types/global.d.ts — PiAPI interface declaration + Window type augmentation
```

### 4. React Component Conventions

- **One component per file** in `src/components/`
- **Colocated CSS**: `ComponentName.css` alongside the TSX
- **Props interface** defined above the component function
- **State management**: `usePiSession` hook for all pi session state; local `useState` for UI-only state

### 5. Error Handling

- Main process IPC handlers return `{ success: true, data }` or `{ success: false, error }`
- pi SDK errors caught in `pi-bridge.ts`, forwarded via `onError` callback
- Renderer displays errors inline in chat panel

## Key Modules

| Module | Path | Responsibility |
|--------|------|---------------|
| pi-bridge | `electron/pi-bridge.ts` | pi SDK lifecycle, event forwarding, auth/model management |
| main | `electron/main.ts` | Window management, IPC handler registration |
| preload | `electron/preload.ts` | contextBridge API exposure |
| usePiSession | `src/hooks/usePiSession.ts` | Session state, event subscriptions, send/abort/clear |
| ChatPanel | `src/components/ChatPanel.tsx` | Message list, streaming display, input area |
| SettingsPanel | `src/components/SettingsPanel.tsx` | Provider auth, model switching, key management |
| StatusBar | `src/components/StatusBar.tsx` | Model name, token usage, cost, message count |
| FileExplorer | `src/components/FileExplorer.tsx` | File tree (UI skeleton) |

## Available Scripts

| Command | Action |
|---------|--------|
| `npm run dev` | Start Vite dev server + Electron (HMR) |
| `npm run build` | TypeScript check + production build |
| `npm run electron:build:win` | Build + package Windows NSIS installer |

## Handoff

After completing a task involving file modifications or new component creation, recommend switching to `pi-desktop-code-map` for codebase navigation.

→ `skills/pi-desktop-code-map/` — look up file locations and structure
