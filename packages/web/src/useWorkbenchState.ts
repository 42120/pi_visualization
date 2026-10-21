import {useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction} from 'react';
import type {WorkbenchClient} from '@pi-webui/sdk';
import {defaultPreferences, preferencesFrom, restoreDrafts, serializeDrafts, updateDraft, type Draft, type Drafts, type Preferences} from './workbench-state';

export function usePreferences(client: WorkbenchClient, hostId: string | undefined, onError: (error: unknown) => void) {
  const [preferences, setPreferences] = useState(defaultPreferences);
  const current = useRef(preferences); const fail = useRef(onError); fail.current = onError;
  const revision = useRef(0);
  useEffect(() => {let active = true; const version = revision.current; if (hostId) void client.host.preferences().then(result => {if (active && version === revision.current) {const next = preferencesFrom(result.settings); current.current = next; setPreferences(next);}}).catch(e => fail.current(e)); return () => {active = false;};}, [client, hostId]);
  const save = useCallback(async (patch: Partial<Preferences>) => {
    const before = current.current; const next = {...before, ...patch}; const version = ++revision.current;
    current.current = next; setPreferences(next);
    try {await client.host.savePreferences(patch); return true;} catch (error) {if (version === revision.current) {current.current = before; setPreferences(before);} fail.current(error); return false;}
  }, [client]);
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {document.documentElement.dataset.theme = preferences.theme === 'system' ? media.matches ? 'dark' : 'light' : preferences.theme;};
    apply(); document.documentElement.dataset.density = preferences.density; document.documentElement.dataset.fontSize = preferences.fontSize;
    media.addEventListener('change', apply); return () => media.removeEventListener('change', apply);
  }, [preferences.theme, preferences.density, preferences.fontSize]);
  return [preferences, save] as const;
}

export function useWorkbenchDraft(hostId: string | undefined, key: string) {
  const namespace = 'pi-webui:drafts:' + (hostId ?? 'disconnected');
  const [state, setState] = useState<{namespace: string; drafts: Drafts}>({namespace:'',drafts:{}});
  const active = useRef({namespace,key}); active.current = {namespace,key};
  useEffect(() => {let drafts: Drafts = {}; try {drafts = restoreDrafts(sessionStorage.getItem(namespace));} catch {} setState({namespace,drafts});}, [namespace]);
  useEffect(() => {if (state.namespace !== namespace || !hostId) return; try {sessionStorage.setItem(namespace,serializeDrafts(state.drafts));} catch {}}, [state, namespace, hostId]);
  const set = useCallback(<K extends keyof Draft>(field: K, value: SetStateAction<Draft[K]>) => {
    const target = {...active.current};
    setState(before => {let drafts = before.namespace === target.namespace ? before.drafts : {}; const previous = drafts[target.key]?.[field] ?? (field === 'text' ? '' : []); const next = typeof value === 'function' ? (value as (value: Draft[K]) => Draft[K])(previous as Draft[K]) : value; return {namespace:target.namespace,drafts:updateDraft(drafts,target.key,{[field]:next})};});
  }, []);
  const setText: Dispatch<SetStateAction<string>> = useCallback(value => set('text',value),[set]);
  const setAttachments: Dispatch<SetStateAction<Draft['attachments']>> = useCallback(value => set('attachments',value),[set]);
  const complete = useCallback((targetKey: string, text: string, attachments: Draft['attachments']) => {
    const target = active.current.namespace;
    setState(before => {if (before.namespace !== target) return before; const draft = before.drafts[targetKey]; if (!draft) return before; return {...before,drafts:updateDraft(before.drafts,targetKey,{text:draft.text===text?'':draft.text,attachments:draft.attachments===attachments?[]:draft.attachments})};});
  }, []);
  const draft = state.namespace === namespace ? state.drafts[key] : undefined;
  return [draft?.text ?? '',setText,draft?.attachments ?? [],setAttachments,complete] as const;
}
