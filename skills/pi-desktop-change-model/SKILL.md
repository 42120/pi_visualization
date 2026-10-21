---
name: pi-desktop-change-model
description: Assess changes across the retained Electron main, preload and renderer boundary. This legacy change guide does not describe the current npm host, client SDK and browser workbench.
model_tier: L1
skill_tier: functional
version: 1.0.0
status: active
---

# Pi Desktop — Change Model

> Legacy Electron scope. Apply this guide only to retained `electron/` and
> `src/` code. For current `packages/` work, use the repository-root `AGENTS.md`
> and `skills/pi-webui-development/SKILL.md`. Historical commands below are not
> active root npm scripts.

## Purpose

Standardized change process: understand **WHY**, define **WHAT**, plan **HOW**, and run **VALIDATION** before closing.

> **Risk levels**: R0 (cosmetic) · R1 (localized) · R2 (cross-module) · R3 (architectural)
> **Not to be confused with** model execution tiers L0–L3.

## Why Change Model?

Pi Desktop has a **cross-layer architecture** — a single feature often touches 2–4 layers:

```
Renderer (React)  ←IPC→  Main Process (Node.js)  ←SDK→  pi AI Engine
```

Modifying one layer without checking the others introduces subtle breakage (wrong event types, missing IPC routes, state desync).

## Change Process

### Step 1: WHY — Define Intent

| Question | Example |
|----------|---------|
| What user problem does this solve? | "User can't see token cost in real-time" |
| What's the expected outcome? | "Cost updates every streaming chunk, not just at end" |
| Is this a fix, feature, refactor, or experiment? | Feature |

### Step 2: WHAT — Layer Impact Scan

Identify which layers are affected by the change:

| Layer | Files | Check |
|-------|-------|-------|
| 🟢 IPC (API) | `electron/main.ts`, `electron/preload.ts`, `src/types/global.d.ts` | New/Changed IPC routes? |
| 🔵 Bridge (Service) | `electron/pi-bridge.ts` | SDK integration changes? |
| 🟡 State | `src/hooks/usePiSession.ts` | New state fields? Event subscription changes? |
| 🟠 UI (Component) | `src/components/*.tsx`, `*.css` | Visual/UX changes? |
| ⚪ Build/Config | `vite.config.ts`, `package.json` | Dependency or build changes? |

### Step 3: HOW — Implementation Plan

Write in format: `{Layer}: {action} — {file}`

```
IPC:    Add new route "pi:getCost" — main.ts + preload.ts + global.d.ts
Bridge: Expose cost from session.subscribe() — pi-bridge.ts
State:  Add cost field to PiSessionState — usePiSession.ts
UI:     Display real-time cost in StatusBar — StatusBar.tsx
```

### Step 4: VALIDATION — Checklist

- [ ] TypeScript compiles: `npm run build` (or `tsc --noEmit`)
- [ ] IPC route 3-layer chain complete (main.ts + preload.ts + global.d.ts)
- [ ] ESM dynamic import used if touching pi SDK packages
- [ ] All `{ role, content }` message shapes preserved (usePiSession expects specific structure)
- [ ] Error paths handled: pi-bridge catches + forwards, UI shows inline error
- [ ] State updates don't cause re-render loops (check useEffect deps in usePiSession)
- [ ] New UI uses CSS variables (not hardcoded colors)
- [ ] Risk level assessed: **R0**/**R1**/**R2**/**R3**

### Risk Level Reference

| Level | Criteria | Examples |
|-------|----------|----------|
| **R0** | Cosmetic, CSS-only changes | Theme color, spacing, typography |
| **R1** | Localized to one layer, no data flow change | New static component, comment, docs |
| **R2** | Crosses 2–3 layers, changes state shape | New IPC route, new event subscription, model switch flow |
| **R3** | Multiple layers + external dependency change | pi SDK upgrade, auth system change, build system change |

### When to Use

Trigger this skill when:
- Modifying 2 or more modules in one PR/task
- Adding a new IPC route or event subscription
- Changing the pi SDK integration
- Modifying state management in `usePiSession.ts`
- Any change touching both `electron/` and `src/`

## References

Detailed checklist template: `references/change-checklist.md`

## Handoff

- If change spans 3+ layers (IPC → Bridge → State → UI), recommend `pi-desktop-call-chain` for end-to-end trace.
- For navigating to a specific file, use `pi-desktop-code-map`.

→ `skills/pi-desktop-code-map/` — locate files by layer
→ `skills/pi-desktop-dev/` — development conventions
