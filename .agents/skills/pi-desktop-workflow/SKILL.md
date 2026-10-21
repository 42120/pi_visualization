---
name: pi-desktop-workflow
description: Use the retained Electron development, build, IPC and installer workflows when explicitly working on legacy desktop sources. Current npm workbench workflows are in the repository guide.
model_tier: L1
skill_tier: functional
version: 1.0.0
status: active
---

# Pi Desktop — Workflows

> Legacy Electron scope. Apply this guide only to retained `electron/` and
> `src/` code. For current `packages/` work, use the repository-root `AGENTS.md`
> and `skills/pi-webui-development/SKILL.md`. Historical commands below are not
> active root npm scripts.

> **Functional-tier skill**: Delegate L0 sub-tasks (file lookup, version check, grep) to Haiku.

## Workflow Catalog

| # | Workflow | Scope | Est. Time |
|---|----------|-------|-----------|
| 1 | Dev Loop | Hot-reload development | Continuous |
| 2 | Production Build | TypeScript check + Vite build | 30s–2m |
| 3 | Windows Package | Build + electron-builder NSIS | 2–5m |
| 4 | Add IPC Route | New main↔renderer channel | 10–20m |
| 5 | Add UI Component | New React component | 15–30m |

---

## W1: Dev Loop

**Goal**: Start local development environment with HMR.

**Steps**:
1. Ensure `node_modules` exists (`npm install` if missing)
2. Run `npm run dev`
   - Vite dev server starts on random port
   - vite-plugin-electron auto-compiles `electron/main.ts` and `electron/preload.ts`
   - Electron window opens automatically via `onstart.startup()`
3. Edit files — Vite HMR re-renders React; main process recompiles on save
4. Stop with `Ctrl+C` in terminal

**Checklist**:
- [ ] `node_modules` installed
- [ ] No port conflicts (Vite picks available port)
- [ ] Electron window appears with "正在初始化" (wait for pi SDK connection)

---

## W2: Production Build

**Goal**: Compile TypeScript + bundle for production.

**Steps**:
1. `npm run build` — runs `tsc` then `vite build`
2. Output:
   - `dist/` — renderer bundle (React + CSS)
   - `dist-electron/` — main process bundle (`main.js` + `preload.js`)
3. Verify build: `npm run preview`

**Error Recovery**:

| Symptom | Likely Cause | Fix |
|---------|-------------|-----|
| `Cannot find module` | Missing dependency | `npm install` |
| TypeScript errors | Type mismatch | Check `tsconfig.json`, fix types |
| Vite build fails on ESM | External not configured | Check `rollupOptions.external` in `vite.config.ts` |

**Checklist**:
- [ ] `tsc` passes with no errors
- [ ] `dist/index.html` exists after build
- [ ] `dist-electron/main.js` exists after build

---

## W3: Windows Package

**Goal**: Build + package as NSIS installer.

**Steps**:
1. Run `npm run electron:build:win`
2. electron-builder:
   - Takes files from `dist/` + `dist-electron/`
   - Uses `resources/icon.png` as app icon
   - Produces `release/pi-desktop Setup X.X.X.exe`
3. Verify installer runs and app launches

**Checklist**:
- [ ] Build step succeeds first
- [ ] Icon file exists at `resources/icon.png`
- [ ] Output in `release/` directory

---

## W4: Add IPC Route

**Goal**: Create a new communication channel between renderer and main process.

**Steps**:

### Phase 1: Main Process Handler
Edit `electron/main.ts`:
```typescript
ipcMain.handle('my:action', async (_event, args) => {
  try {
    const result = await piBridge?.someMethod(args)
    return { success: true, result }
  } catch (err) {
    return { success: false, error: String(err) }
  }
})
```

### Phase 2: Preload Exposure
Edit `electron/preload.ts` — add to the returned object:
```typescript
myAction: (args: string) => ipcRenderer.invoke('my:action', args),
```

### Phase 3: Type Declaration
Edit `src/types/global.d.ts` — add method signature to `PiAPI` interface and `satisfies PiAPI` object.

### Phase 4: Consume in React
In any component or hook:
```typescript
const result = await window.piAPI.myAction('data')
```

**Checklist**:
- [ ] 3 files modified: `main.ts` + `preload.ts` + `global.d.ts`
- [ ] Route name uses `namespace:action` format
- [ ] Handler returns `{ success: true/false, ... }` object
- [ ] `satisfies PiAPI` compiles (TypeScript checks the match)

---

## W5: Add UI Component

**Goal**: Create a new React component following project conventions.

**Steps**:
1. Create `src/components/MyComponent.tsx` with:
   - Props interface at top
   - Default export function component
   - CSS module or colocated `MyComponent.css`
2. Create `src/components/MyComponent.css` using CSS variables from `global.css`
3. Register in `src/App.tsx` — import + render in appropriate panel
4. Wire up to `usePiSession` if it needs pi session state

**Component Pattern**:
```tsx
import './MyComponent.css'

interface Props {
  // ... props
}

export default function MyComponent({ ...props }: Props) {
  return <div className="my-component">{/* ... */}</div>
}
```

**Checklist**:
- [ ] Colocated CSS file created
- [ ] Uses CSS custom properties (`--color-*`, `--spacing-*`, `--radius-*`)
- [ ] Registered in `App.tsx` if needed
- [ ] No direct DOM manipulation (use React state/effects)

## Handoff

- If the task involves modifying 2+ modules (electron + src), recommend `pi-desktop-change-model` for structured change analysis.
- If you need to look up file locations, use `pi-desktop-code-map`.
- For coding conventions, use `pi-desktop-dev`.

→ `skills/pi-desktop-change-model/` — change impact analysis
→ `skills/pi-desktop-code-map/` — file location lookup
→ `skills/pi-desktop-dev/` — development standards
