# Pi Desktop — Change Checklist (Detailed)

Use this when implementing a change of risk level R1 or above.

## Before Starting

- [ ] Current branch is up to date with target branch
- [ ] No uncommitted changes that would conflict
- [ ] Understanding of which users/features this change affects

## During Implementation

### IPC Route (if applicable)
- [ ] Handler registered in `electron/main.ts` with `ipcMain.handle`
- [ ] Method exposed in `electron/preload.ts` contextBridge
- [ ] Type signature added to `PiAPI` interface in `src/types/global.d.ts`
- [ ] `satisfies PiAPI` check compiles

### pi-bridge Changes (if applicable)
- [ ] Dynamic `import()` used (not static import) for pi SDK packages
- [ ] New methods added to `PiBridge` interface and `createPiBridge` return object
- [ ] Event forwarding callbacks connected (`onEvent`, `onStatus`, `onError`)
- [ ] `dispose()` cleans up any new subscriptions

### State Changes (if applicable)
- [ ] New fields added to `PiSessionState` interface
- [ ] `updateStreamingMessage` / `finalizeStreamingMessage` updated if message shape changed
- [ ] `useEffect` dependency array correct (no stale closures)
- [ ] `streamingContentRef` usage reviewed for new message types

### UI Changes (if applicable)
- [ ] Component follows pattern: Props interface + default export + colocated CSS
- [ ] CSS uses `var(--color-*)` / `var(--spacing-*)` / `var(--radius-*)` tokens
- [ ] Component registered in `App.tsx` if it needs a panel tab
- [ ] Empty/loading/error states handled

## After Completion

- [ ] `npm run build` succeeds (tsc + vite)
- [ ] `npm run dev` launches without runtime errors
- [ ] If modifying IPC: verify data flows in both directions
- [ ] If modifying auth: test provider list refresh, API key save/remove, OAuth flow
- [ ] If modifying build config: test `npm run electron:build:win` (or at least `npm run build`)
- [ ] Changed files committed with descriptive message
