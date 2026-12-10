import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createWorkbenchClient, WorkbenchError } from '@pi-webui/sdk';
import type { HostInfo, Workspace, Directory, SessionInfo, SessionPreview, RuntimeSnapshot, TranscriptMessage, Interaction, Device, AuthProvider, FilePage, FileContent, DiffEntry, ResolvedFileInfo, WorkspaceDiff, Scope, ConfigurationSaveInput, AuthMethodsInfo, AuthSecurityInfo, HostNetworkConfig, HostNetworkStatus } from '@pi-webui/sdk';
import Icon from './Icon';
import Transcript, { Markdown } from './Transcript';
import FilePreview, { type PreviewMode } from './FilePreview';
import BranchPanel from './BranchPanel';
import ResourcesManager, {UnsavedChangesDialog} from './ResourcesManager';
import WorkbenchSidebar, {surfaceLabels} from './WorkbenchSidebar';
import CommandPalette, {type PaletteAction} from './CommandPalette';
import ModelPicker from './ModelPicker';
import SettingsPage, {type SettingsTab} from './SettingsPage';
import {ProjectsPage, ActivityPage} from './WorkspacePages';
import {usePreferences, useWorkbenchDraft} from './useWorkbenchState';
import {matchCommandSuggestions, organizeSession, sessionTitle, type Surface} from './workbench-state';
import type {ConfigurationInfo, ManagedResource, ModelInfo} from '@pi-webui/sdk';
import { formatTokens } from './format';

const strip = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, '');
const shortDate = (value: string) => new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const shortTime = (ts?: number) => {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  return sameDay
    ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : d.toLocaleString([], { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
};
const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
const human = (size: number) => size > 1024 * 1024 ? `${(size / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(size / 1024)} KB`;
const statusLabel: Record<string, string> = { starting: '正在启动', idle: '就绪', running: '执行中', error: '需要处理', completed: '已完成', blocked: '等待处理', queued: '排队中', paused: '已暂停', failed: '失败', timed_out: '超时', interrupted: '已中断', killed: '已终止' };
// Keep the selected workspace and native session in the URL so a refresh (or a
// bookmarked link) returns to the same place. The host resolves the session ID
// against its live runtimes first, then the native history list.
const urlState = () => { const params = new URLSearchParams(location.search); return { workspace: params.get('workspace') ?? '', session: params.get('session') ?? '' }; };
const setUrlState = (workspace?: string, session?: string) => {
  const url = new URL(location.href);
  if (workspace) url.searchParams.set('workspace', workspace); else url.searchParams.delete('workspace');
  if (session) url.searchParams.set('session', session); else url.searchParams.delete('session');
  const next = url.pathname + url.search + url.hash;
  if (next !== location.pathname + location.search + location.hash) history.replaceState(history.state, '', next);
};
function Modal({ title, children, onClose, wide = false, className = '' }: { title: string; children: React.ReactNode; onClose: () => void; wide?: boolean; className?: string }) {
  const element = useRef<HTMLElement>(null);
  useEffect(() => { const previous = document.activeElement as HTMLElement; (element.current?.querySelector<HTMLElement>('[data-autofocus]') ?? element.current?.querySelector<HTMLElement>('input,textarea,select') ?? element.current?.querySelector<HTMLElement>('button,a[href]'))?.focus(); return () => previous?.focus(); }, []);
  useEffect(() => { const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); if (e.key === 'Tab') { const items = Array.from(element.current?.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href]') ?? []).filter(item => item.offsetParent !== null); const first = items[0]; const last = items.at(-1); if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); } } }; document.addEventListener('keydown', handler); return () => document.removeEventListener('keydown', handler); }, [onClose]);
  return <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}><section ref={element} role="dialog" aria-modal="true" aria-label={title} className={`modal ${wide ? 'wide' : ''} ${className}`}><header><div><span className="eyebrow">PI WORKBENCH</span><h2>{title}</h2></div><button className="icon-button" aria-label="关闭" onClick={onClose}><Icon name="close" /></button></header>{children}</section></div>;
}
function InteractionCard({ item, respond, sendKey }: { item: Interaction; respond: (value?: string | boolean) => void; sendKey?: (key: string) => void }) {
  const [value, setValue] = useState(item.prefill ?? '');
  const [copied, setCopied] = useState(false);
  const [remaining, setRemaining] = useState(item.expiresAt ? Math.ceil((item.expiresAt - Date.now()) / 1000) : undefined);
  useEffect(() => { if (!item.expiresAt) return; const timer = setInterval(() => setRemaining(Math.max(0, Math.ceil((item.expiresAt! - Date.now()) / 1000))), 1000); return () => clearInterval(timer); }, [item.expiresAt]);
  const kindLabel = item.kind === 'custom' ? '扩展组件' : item.blockedKind === 'permission' ? '权限确认' : item.blockedKind === 'login' ? '登录授权' : '等待你的决定';
  const body = item.message ? strip(item.message) : '';
  const handleCustomKey = (e: React.KeyboardEvent) => {
    if (item.kind !== 'custom' || !sendKey) return;
    if (e.key === 'Escape') { e.preventDefault(); respond('关闭'); }
    else if (e.key === 'Enter') { e.preventDefault(); sendKey('\r'); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sendKey('\x1b[A'); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); sendKey('\x1b[B'); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); sendKey('\x1b[C'); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); sendKey('\x1b[D'); }
    else if (e.key === 'Tab') { e.preventDefault(); sendKey('\t'); }
    else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); sendKey(e.key); }
  };
  return <section className="interaction-card" tabIndex={item.kind === 'custom' ? 0 : undefined} onKeyDown={handleCustomKey}><div className="interaction-title"><span className="approval-icon"><Icon name={item.kind === 'custom' ? 'puzzle' : 'warning'} /></span><div><span className="eyebrow">{kindLabel}{remaining !== undefined ? ` · ${remaining} 秒` : ''}</span><h3>{strip(item.title)}</h3></div></div>{body && <pre className={item.kind === 'custom' ? 'interaction-custom-pre' : undefined}>{body}</pre>}{item.url && <a href={item.url} target="_blank" rel="noreferrer">打开授权页面</a>}
    {['input', 'editor', 'oauth'].includes(item.kind) && <textarea autoFocus value={value} placeholder={item.placeholder} onChange={e => setValue(e.target.value)} rows={item.kind === 'editor' ? 6 : 2} aria-label={item.title} />}
    <div className="interaction-actions">{item.kind === 'custom' ? <>{sendKey && <><button type="button" className="secondary" title="上移 (↑)" onClick={() => sendKey('\x1b[A')}>↑</button><button type="button" className="secondary" title="下移 (↓)" onClick={() => sendKey('\x1b[B')}>↓</button><button type="button" className="secondary" title="确认 (Enter)" onClick={() => sendKey('\r')}>确认 ↵</button></>}{body && <button type="button" className="secondary" onClick={() => void navigator.clipboard.writeText(body).then(() => setCopied(true))}>{copied ? '已复制' : '复制'}</button>}<button className="primary" onClick={() => respond('关闭')}>关闭</button></> : item.kind === 'select' ? item.options?.map((option, i) => <button key={option} className={i === 0 ? 'primary' : 'secondary'} disabled={remaining === 0} onClick={() => respond(option)}>{strip(option)}</button>) : item.kind === 'confirm' ? <><button className="secondary" onClick={() => respond(false)}>拒绝</button><button className="primary" disabled={remaining === 0} onClick={() => respond(true)}>确认</button></> : <><button className="secondary" onClick={() => respond()}>取消</button><button className="primary" disabled={remaining === 0} onClick={() => respond(value)}>提交</button></>}</div>
  </section>;
}

export default function App() {
  const client = useMemo(() => createWorkbenchClient(), []);
  const [host, setHost] = useState<HostInfo>(); const [authChecked, setAuthChecked] = useState(false); const [credential, setCredential] = useState(''); const [deviceName, setDeviceName] = useState(/Mobile/i.test(navigator.userAgent) ? '我的手机' : '我的浏览器');
  const [authMethods, setAuthMethods] = useState<AuthMethodsInfo>({ connectionKeyEnabled: true, passwordEnabled: false, totpRequiredForPassword: false });
  const [loginMode, setLoginMode] = useState<'key' | 'password'>('key'); const [passwordInput, setPasswordInput] = useState(''); const [totpInput, setTotpInput] = useState('');
  const [authSecurity, setAuthSecurity] = useState<AuthSecurityInfo>(); const [hostNetwork, setHostNetwork] = useState<HostNetworkStatus>();
  const [workspace, setWorkspace] = useState<Workspace>(); const [recent, setRecent] = useState<Workspace[]>([]); const [sessions, setSessions] = useState<SessionInfo[]>([]); const [search, setSearch] = useState(''); const [allHistory, setAllHistory] = useState(true);
  const [snapshot, setSnapshot] = useState<RuntimeSnapshot>(); const [preview, setPreview] = useState<SessionPreview>(); const [connected, setConnected] = useState(true); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [notice, setNotice] = useState(''); const [workspaceNotices, setWorkspaceNotices] = useState<Array<{ id: string; title: string; message: string; type?: string; at: number }>>([]); const [expandedNotice, setExpandedNotice] = useState<{ title: string; message: string }>();
  const [behavior, setBehavior] = useState<'steer' | 'followUp'>('steer');
  const [surface, setSurface] = useState<Surface>(() => {const value = new URLSearchParams(location.search).get('view'); return ['chat','projects','customize','activity','settings'].includes(value??'') ? value as Surface : 'chat';});
  const [settingsTab, setSettingsTab] = useState<SettingsTab>(() => {const value = new URLSearchParams(location.search).get('tab'); return ['general','models','runtime','connections','archive'].includes(value??'') ? value as SettingsTab : 'general';}); const [paletteOpen, setPaletteOpen] = useState(false); const [allSessions, setAllSessions] = useState<SessionInfo[]>([]);
  const [configuration, setConfiguration] = useState<ConfigurationInfo>(); const [startupModel, setStartupModel] = useState(''); const [startupThinking, setStartupThinking] = useState(''); const [composerSkills,setComposerSkills] = useState<ManagedResource[]>([]);
  const [runtimeProviders,setRuntimeProviders] = useState<AuthProvider[]>([]);
  const [renaming,setRenaming] = useState<SessionInfo>(); const [renameText,setRenameText] = useState(''); const [undo,setUndo] = useState<()=>void>(); const [scrolledUp,setScrolledUp] = useState(false); const [dropActive,setDropActive] = useState(false); const [composerMenu,setComposerMenu] = useState(false); const [skillPickerOpen,setSkillPickerOpen] = useState(false); const [suggestionIndex,setSuggestionIndex] = useState(0); const [bashOutput,setBashOutput] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(false); const [panel, setPanel] = useState<'files' | 'tasks' | 'tree' | null>(() => {const value = new URLSearchParams(location.search).get('panel'); return ['files','tasks','tree'].includes(value??'') ? value as 'files' | 'tasks' | 'tree' : null;}); const [modal, setModal] = useState<'folder' | 'devices' | 'trust' | null>(null); const [resourceDirty, setResourceDirty] = useState(false); const [directory, setDirectory] = useState<Directory>(); const [folderPreview, setFolderPreview] = useState<Directory>(); const [folderPreviewLoading, setFolderPreviewLoading] = useState(false); const [folderInputStatus, setFolderInputStatus] = useState<'ok' | 'invalid'>('ok'); const [folderSubFilter, setFolderSubFilter] = useState(''); const [directoryInput, setDirectoryInput] = useState(''); const folderInputTimer = useRef<ReturnType<typeof setTimeout> | null>(null); const [folderNativeMatches, setFolderNativeMatches] = useState<string[]>(); const [folderBrowserOnly, setFolderBrowserOnly] = useState(false); const nativeDirInput = useRef<HTMLInputElement>(null);
  const [trustAction, setTrustAction] = useState<{ workspace: Workspace; sessionRef?: string }>(); const [files, setFiles] = useState<FilePage>(); const [filesLoading, setFilesLoading] = useState(false); const [filesTab, setFilesTab] = useState<'browse' | 'diff'>('browse'); const [workspaceDiff, setWorkspaceDiff] = useState<WorkspaceDiff>(); const [diffLoading, setDiffLoading] = useState(false); const [file, setFile] = useState<FileContent>(); const [fileLoading, setFileLoading] = useState(false); const [fileDiff, setFileDiff] = useState<DiffEntry>(); const [filePreviewMode, setFilePreviewMode] = useState<PreviewMode>(); const [fileDiffLoading, setFileDiffLoading] = useState(false); const [fileModalOpen, setFileModalOpen] = useState(false);
  const [sessionsLoading, setSessionsLoading] = useState(false); const [configLoading, setConfigLoading] = useState(false); const [resourceRefreshKey, setResourceRefreshKey] = useState(0);
  const [resourceClosePrompt, setResourceClosePrompt] = useState(false);
  const [oauthUrl, setOauthUrl] = useState('');
  const [devices, setDevices] = useState<Device[]>([]); const [pairing, setPairing] = useState<{ code: string; expiresAt: number }>(); const [pairRole, setPairRole] = useState<'viewer' | 'operator'>('operator');
  const scroll = useRef<HTMLDivElement>(null); const bottom = useRef<HTMLDivElement>(null); const stick = useRef(true); const programmaticScroll = useRef(false); const input = useRef<HTMLTextAreaElement>(null); const fileInput = useRef<HTMLInputElement>(null); const runtimeRef = useRef<string>();
  const pendingSend = useRef<{text: string; images: typeof attachments; draftKey: string; workspaceId: string; bash?: { command: string; excludeFromContext: boolean }}>(); const pendingOAuth=useRef<string>();
  const pendingNavigation=useRef<()=>void>(); const chatEpoch=useRef(0); const syncTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
  const streamBuffer=useRef<TranscriptMessage | null>(null); const streamRaf=useRef<number>(0);
  const can = (scope: Scope) => Boolean(host?.device.scopes.includes(scope) || host?.device.scopes.includes('admin'));
  const fail = (e: unknown) => { setError(e instanceof Error ? e.message : String(e)); if (e instanceof WorkbenchError && e.code === 'UNAUTHORIZED') setHost(undefined); };
  const [preferences,savePreferences] = usePreferences(client,host?.hostId,fail);
  const draftKey=(workspace?.id??'none')+':'+(snapshot?.sessionId||preview?.session.id||snapshot?.id||'new');
  const [draft,setDraft,attachments,setAttachments,completeDraft] = useWorkbenchDraft(host?.hostId,draftKey);
  const liveRef = useRef({ workspace, workspaceDiff, panel, files, file, surface, settingsTab, allHistory, snapshot, host });
  liveRef.current = { workspace, workspaceDiff, panel, files, file, surface, settingsTab, allHistory, snapshot, host };
  const patchHostRuntime = (runtimeId: string | undefined, patch: Partial<HostInfo['runtimes'][number]>) => {
    if (!runtimeId) return;
    setHost(prev => prev ? { ...prev, runtimes: prev.runtimes.map(r => r.id === runtimeId ? { ...r, ...patch } : r) } : prev);
  };
  const refreshSessions = async (ws = liveRef.current.workspace, all = liveRef.current.allHistory) => {
    setSessionsLoading(true);
    try {
      const list = await client.sessions.list(all ? undefined : ws?.id);
      setSessions(list);
      setAllSessions(previous => all || !ws ? list : [...previous.filter(session => session.cwd !== ws.cwd), ...list].sort((a, b) => b.modified.localeCompare(a.modified)));
    } catch (e) { fail(e); } finally { setSessionsLoading(false); }
  };
  const refreshComposerSkills = async (ws = liveRef.current.workspace) => {
    if (!ws || !can('admin')) return;
    try {
      const value = await client.resources.list(ws.id);
      setComposerSkills(value.skills.filter(skill => skill.enabled));
    } catch {}
  };
  const syncWorkspaceArtifacts = async (options: { files?: boolean; diff?: boolean; openFile?: boolean } = {}) => {
    const cur = liveRef.current;
    const ws = cur.workspace;
    if (!ws) return;
    if (options.diff !== false) {
      void client.files.diff(ws.id).then(next => {
        if (liveRef.current.workspace?.id === ws.id) setWorkspaceDiff(next);
      }).catch(() => {});
    }
    if (options.files && cur.panel === 'files') {
      void client.files.list(ws.id, cur.files?.path ?? '').then(next => {
        if (liveRef.current.workspace?.id === ws.id) setFiles(next);
      }).catch(() => {});
    }
    if (options.openFile && cur.panel === 'files' && cur.file && !cur.file.downloadUrl.startsWith('data:')) {
      const openPath = cur.file.path;
      void client.files.read(ws.id, openPath).then(next => {
        if (liveRef.current.workspace?.id === ws.id && liveRef.current.file?.path === openPath) setFile(next);
      }).catch(() => {});
      void client.files.diff(ws.id, openPath).then(next => {
        if (liveRef.current.workspace?.id === ws.id && liveRef.current.file?.path === openPath) setFileDiff(next.files[0]);
      }).catch(() => {});
    }
  };
  const scheduleWorkspaceSync = (options: { files?: boolean; diff?: boolean; openFile?: boolean } = { diff: true, files: true, openFile: true }) => {
    if (syncTimer.current) clearTimeout(syncTimer.current);
    syncTimer.current = setTimeout(() => {
      syncTimer.current = null;
      void syncWorkspaceArtifacts(options);
    }, 260);
  };
  const loadHost = async () => {
    const info = await client.host.describe(); setHost(info); setPreview(undefined); setSnapshot(undefined);
    const desired = urlState();
    let ws: Workspace;
    try { ws = await client.workspaces.open(desired.workspace || info.initialCwd); }
    catch { ws = await client.workspaces.open(info.initialCwd); }
    const [recentList, all] = await Promise.all([client.workspaces.recent(), client.sessions.list()]);
    const hasHomeOrEmptyStart = !desired.workspace && !desired.session && !info.runtimes.some(r => r.cwd === ws.cwd && r.status !== 'error') && ((info.homeDir && ws.cwd === info.homeDir) || !all.some(s => s.cwd === ws.cwd));
    if (hasHomeOrEmptyStart) {
      const preferred = all.find(s => !info.homeDir || s.cwd !== info.homeDir)?.cwd ?? recentList.find(w => !info.homeDir || w.cwd !== info.homeDir)?.cwd ?? all[0]?.cwd;
      if (preferred && preferred !== ws.cwd) {
        try { ws = await client.workspaces.open(preferred); } catch {}
      }
    }
    setWorkspace(ws); setRecent(recentList.some(w => w.id === ws.id) ? recentList : [ws, ...recentList]);
    setAllSessions(all);
    setSessions(liveRef.current.allHistory ? all : all.filter(session => session.cwd === ws.cwd));
    // A listed history entry is the normal restore path. A freshly created
    // session may not be listed yet, so also match live runtimes by native ID.
    const listed = desired.session ? all.find(session => session.id === desired.session) : undefined;
    if (listed) {
      const targetWs = listed.cwd === ws.cwd ? ws : await client.workspaces.open(listed.cwd);
      if (targetWs.cwd !== ws.cwd) { setWorkspace(targetWs); setRecent(await client.workspaces.recent()); }
      if (listed.runtimeId) setSnapshot(await client.sessions.snapshot(listed.runtimeId));
      else {
        setPreview(await client.sessions.preview(listed.ref));
        const canOp = Boolean(info.device.scopes.includes('operate') || info.device.scopes.includes('admin'));
        if (canOp && (!targetWs.needsTrust || targetWs.trusted !== null)) void openRuntime(targetWs, listed.ref, undefined, canOp);
      }
      setUrlState(targetWs.cwd, listed.id);
      return;
    }
    const live = desired.session ? info.runtimes.find(runtime => runtime.sessionId === desired.session) : undefined;
    if (live) {
      const liveWorkspace = live.cwd === ws.cwd ? ws : await client.workspaces.open(live.cwd);
      setWorkspace(liveWorkspace);
      if (liveWorkspace.cwd !== ws.cwd) { if (!liveRef.current.allHistory) setSessions(await client.sessions.list(liveWorkspace.id)); setRecent(await client.workspaces.recent()); }
      setSnapshot(await client.sessions.snapshot(live.id));
      setUrlState(liveWorkspace.cwd, desired.session);
      return;
    }
    const active = info.runtimes.find(runtime => runtime.cwd === ws.cwd && runtime.status !== 'error');
    if (active) { const next = await client.sessions.snapshot(active.id); setSnapshot(next); setUrlState(ws.cwd, next.sessionId || undefined); return; }
    setUrlState(ws.cwd);
  };
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        void client.authMethods().then(m => { if (active) setAuthMethods(m); }).catch(() => {});
        const hashToken = new URLSearchParams(location.hash.slice(1)).get('token');
        const searchParams = new URLSearchParams(location.search);
        const queryToken = searchParams.get('key') || searchParams.get('token');
        const token = hashToken || queryToken;
        if (token) {
          searchParams.delete('key');
          searchParams.delete('token');
          const nextSearch = searchParams.toString();
          history.replaceState(null, '', location.pathname + (nextSearch ? '?' + nextSearch : ''));
          await client.connect(token, deviceName);
        }
        if (active) await loadHost();
      } catch (e) {
        if (!(e instanceof WorkbenchError && e.code === 'UNAUTHORIZED')) fail(e);
      } finally {
        if (active) setAuthChecked(true);
      }
    })();
    return () => { active = false; };
  }, []);
  useEffect(() => { const timer = setTimeout(() => { if (host) void refreshSessions(); }, 180); return () => clearTimeout(timer); }, [workspace?.id, allHistory, host?.hostId]);
  useEffect(() => { if (notice) { const timer = setTimeout(() => {setNotice('');setUndo(undefined);}, 6000); return () => clearTimeout(timer); } }, [notice]);
  useEffect(() => { if (workspace?.cwd && (snapshot?.sessionId || preview?.session.id)) setUrlState(workspace.cwd, snapshot?.sessionId || preview?.session.id); }, [workspace?.cwd, snapshot?.sessionId, preview?.session.id]);
  useEffect(() => { const onKey = (e: KeyboardEvent) => {
    if (e.altKey && !e.metaKey && !e.ctrlKey && e.key.toLowerCase() === 't' && !modal && !renaming && !paletteOpen && !resourceClosePrompt && snapshot && !snapshot.streaming && can('operate')) {
      e.preventDefault(); void command('cycleThinking'); return;
    }
    if(!(e.metaKey||e.ctrlKey)||e.altKey||modal||renaming||paletteOpen||resourceClosePrompt)return;
    const key=e.key.toLowerCase();
    if(key==='k'){e.preventDefault();openPalette();}
    else if(key==='n'){e.preventDefault();newChat();}
    else if(key==='m'&&e.shiftKey&&snapshot&&!snapshot.streaming&&can('operate')){e.preventDefault();void command('cycleModel');}
    else if(key===','){e.preventDefault();navigate('settings');}
    else if(key==='b'){e.preventDefault();void savePreferences({sidebarCollapsed:!preferences.sidebarCollapsed});}
  }; document.addEventListener('keydown',onKey);return()=>document.removeEventListener('keydown',onKey);}, [workspace?.id,snapshot?.id,snapshot?.streaming,preview?.session.id,surface,resourceDirty,preferences.sidebarCollapsed,modal,renaming,paletteOpen,resourceClosePrompt]);
  useEffect(() => {
    runtimeRef.current = snapshot?.id; setConnected(true); setBashOutput('');
    if (!snapshot?.id) return;
    const flushStream = () => {
      streamRaf.current = 0;
      const buffered = streamBuffer.current;
      streamBuffer.current = null;
      if (!buffered) return;
      setSnapshot(prev => {
        if (!prev) return prev;
        const messages = [...prev.messages];
        const last = messages.at(-1);
        if (last && last.role === buffered.role && last.timestamp === buffered.timestamp) messages[messages.length - 1] = buffered;
        else messages.push(buffered);
        return { ...prev, messages };
      });
    };
    const unsub = client.subscribe(snapshot.id, event => {
      if (event.runtimeId !== runtimeRef.current) return;
      if (event.type === 'snapshot') {
        if (streamRaf.current) { cancelAnimationFrame(streamRaf.current); streamRaf.current = 0; }
        streamBuffer.current = null;
        const next = event.data as RuntimeSnapshot;
        if (!next.bashRunning) setBashOutput('');
        setSnapshot(next);
        if (next.error) setError(next.error);
        patchHostRuntime(next.id, { status: next.status, streaming: next.streaming, name: next.name, sessionId: next.sessionId });
        void refreshSessions();
        void client.host.describe().then(setHost).catch(() => {});
        void refreshComposerSkills();
        scheduleWorkspaceSync({ diff: true, files: true, openFile: true });
        if (liveRef.current.surface === 'settings') void refreshConfiguration();
        if (liveRef.current.surface === 'customize') setResourceRefreshKey(k => k + 1);
      } else if (event.type === 'state') {
        const patch = event.data as Partial<RuntimeSnapshot>;
        if (patch.bashRunning === false) setBashOutput('');
        setSnapshot(prev => prev ? { ...prev, ...patch } : prev);
        if (patch.error) setError(patch.error);
        patchHostRuntime(event.runtimeId, {
          ...(patch.status !== undefined ? { status: patch.status } : {}),
          ...(patch.streaming !== undefined ? { streaming: patch.streaming } : {}),
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(patch.sessionId !== undefined ? { sessionId: patch.sessionId } : {}),
        });
        if (patch.name !== undefined || patch.sessionId !== undefined) void refreshSessions();
        if (patch.bashRunning === false) {
          scheduleWorkspaceSync({ diff: true, files: true, openFile: true });
          void client.host.describe().then(setHost).catch(() => {});
        }
        if (patch.status === 'idle' || patch.extensions !== undefined || patch.commands !== undefined || patch.model !== undefined) {
          void refreshComposerSkills();
          void client.host.describe().then(setHost).catch(() => {});
          if (liveRef.current.surface === 'settings') void refreshConfiguration();
          if (liveRef.current.surface === 'customize') setResourceRefreshKey(k => k + 1);
        }
      } else if (event.type === 'pi') {
        const data = event.data as Record<string, unknown>;
        const message = data.message as TranscriptMessage | undefined;
        if (data.type === 'bash_execution_update' && typeof data.delta === 'string') {
          setBashOutput(prev => (prev + data.delta).slice(-4000));
          return;
        }
        if (data.type === 'message_update' && message && ['assistant', 'user', 'toolResult'].includes(message.role)) {
          streamBuffer.current = message;
          if (!streamRaf.current) streamRaf.current = requestAnimationFrame(flushStream);
          return;
        }
        if ((data.type === 'message_start' || data.type === 'message_end') && message && ['assistant', 'user', 'toolResult'].includes(message.role)) {
          if (streamRaf.current) { cancelAnimationFrame(streamRaf.current); streamRaf.current = 0; }
          streamBuffer.current = null;
          setSnapshot(prev => { if (!prev) return prev; const messages = [...prev.messages]; const last = messages.at(-1); if (last && last.role === message.role && last.timestamp === message.timestamp) messages[messages.length - 1] = message; else messages.push(message); return { ...prev, messages }; });
        }
        if (data.type === 'tool_execution_end') {
          scheduleWorkspaceSync({ diff: true, files: true, openFile: true });
          if (liveRef.current.surface === 'customize') setResourceRefreshKey(k => k + 1);
        }
        if (data.type === 'session_info_changed' || data.type === 'compaction_end' || data.type === 'branch_summarized') {
          void refreshSessions();
        }
        if (data.type === 'agent_start') {
          setSnapshot(prev => prev ? { ...prev, streaming: true, status: 'running' } : prev);
          patchHostRuntime(event.runtimeId, { streaming: true, status: 'running' });
          void client.host.describe().then(setHost).catch(() => {});
        }
        if (data.type === 'agent_settled') {
          if (streamRaf.current) { cancelAnimationFrame(streamRaf.current); streamRaf.current = 0; }
          streamBuffer.current = null;
          setSnapshot(prev => prev ? { ...prev, streaming: false, status: 'idle' } : prev);
          patchHostRuntime(event.runtimeId, { streaming: false, status: 'idle' });
          void refreshSessions();
          void client.host.describe().then(setHost).catch(() => {});
          void refreshComposerSkills();
          scheduleWorkspaceSync({ diff: true, files: true, openFile: true });
          if (liveRef.current.surface === 'settings') void refreshConfiguration();
          if (liveRef.current.surface === 'customize') setResourceRefreshKey(k => k + 1);
        }
      } else if (event.type === 'interaction') {
        const item = event.data as Interaction;
        setSnapshot(prev => prev ? { ...prev, interactions: [...prev.interactions.filter(i => i.id !== item.id), item] } : prev);
        if (item.kind === 'custom') setPanel('tasks');
      } else if (event.type === 'interaction_resolved') setSnapshot(prev => prev ? { ...prev, interactions: prev.interactions.filter(i => i.id !== (event.data as { id: string }).id) } : prev);
      else if (event.type === 'plugins') setSnapshot(prev => prev ? { ...prev, panels: event.data as RuntimeSnapshot['panels'] } : prev);
      else if (event.type === 'error') setError((event.data as { message: string }).message);
      else if (event.type === 'closed') setError('运行时已停止，历史仍保留。释放后可重新打开。');
      else if (event.type === 'status') {
        const data = event.data as { notification?: { message: string; type?: string }; editorText?: string; oauthUrl?: string };
        if (data.notification) {
          const text = strip(data.notification.message);
          if (text.includes('\n') || text.length > 140) {
            const firstLine = text.split('\n').find(line => line.trim())?.trim() || '扩展输出';
            setWorkspaceNotices(prev => [{ id: crypto.randomUUID?.() ?? String(Date.now()), title: firstLine.slice(0, 60), message: text, type: data.notification?.type, at: Date.now() }, ...prev].slice(0, 12));
            setPanel('tasks');
          } else { setNotice(text); }
        }
        if (data.editorText !== undefined) setDraft(data.editorText);
        if (data.oauthUrl) { setOauthUrl(data.oauthUrl); setNotice('授权页面已准备好，请打开登录链接。'); }
      }
    }, setConnected);
    return () => { if (streamRaf.current) { cancelAnimationFrame(streamRaf.current); streamRaf.current = 0; } streamBuffer.current = null; unsub(); };
  }, [snapshot?.id]);
  const scrollToBottom = () => {
    const el = scroll.current;
    if (!el) return;
    programmaticScroll.current = true;
    el.scrollTop = el.scrollHeight;
    requestAnimationFrame(() => {
      if (scroll.current && stick.current) {
        programmaticScroll.current = true;
        scroll.current.scrollTop = scroll.current.scrollHeight;
      }
      setScrolledUp(false);
      requestAnimationFrame(() => { programmaticScroll.current = false; });
    });
  };
  const activeSessionKey = snapshot?.sessionId || preview?.session.id || '';
  useEffect(() => {
    if (surface !== 'chat') return;
    stick.current = true;
    setScrolledUp(false);
    scrollToBottom();
  }, [activeSessionKey, surface]);
  useEffect(() => {
    if (surface !== 'chat') return;
    const target = scroll.current?.firstElementChild;
    if (!target) return;
    const observer = new ResizeObserver(() => { if (stick.current) scrollToBottom(); });
    observer.observe(target);
    return () => observer.disconnect();
  }, [activeSessionKey, surface, Boolean(snapshot?.messages.length || preview?.messages.length)]);
  useEffect(() => {
    if (surface === 'chat' && stick.current) scrollToBottom();
  }, [snapshot?.messages, preview?.messages, snapshot?.interactions.length, bashOutput]);
  useEffect(() => { if (input.current) { input.current.style.height = 'auto'; input.current.style.height = Math.min(input.current.scrollHeight, 180) + 'px'; } }, [draft]);
  useEffect(() => { if (!workspace) return; setWorkspaceDiff(undefined); void loadWorkspaceDiff(true); }, [workspace?.id]);
  useEffect(() => { if (panel === 'files' && workspace) { void loadFiles(files?.path ?? ''); void loadWorkspaceDiff(); if (file && !file.downloadUrl.startsWith('data:')) void syncWorkspaceArtifacts({ diff: false, files: false, openFile: true }); } }, [panel, workspace?.id]);
  useEffect(() => { if (panel === 'files' && workspace && !snapshot?.streaming) void loadWorkspaceDiff(true); }, [snapshot?.streaming]);
  useEffect(() => { if (snapshot?.cwd && workspace?.cwd !== snapshot.cwd) void client.workspaces.open(snapshot.cwd).then(setWorkspace).catch(fail); }, [snapshot?.cwd]);
  useEffect(() => {if(modal==='devices'&&can('admin'))void client.devices.list().then(setDevices).catch(fail);},[modal]);
  useEffect(() => {if(snapshot?.status==='idle'&&pendingOAuth.current){const provider=pendingOAuth.current;pendingOAuth.current=undefined;void client.auth.login(snapshot.id,provider).catch(fail);}},[snapshot?.id,snapshot?.status]);
  useEffect(() => { if (snapshot?.interactions.length) setModal(null); }, [snapshot?.interactions.length]);
  useEffect(() => {if (!resourceDirty) setResourceClosePrompt(false);}, [resourceDirty]);
  useEffect(()=>{let active=true;setRuntimeProviders([]);if(snapshot&&snapshot.status!=='starting'&&can('admin'))void client.auth.list(snapshot.id).then(value=>{if(active)setRuntimeProviders(value);}).catch(fail);return()=>{active=false;};},[snapshot?.id,snapshot?.status==='starting',surface==='settings']);
  useEffect(() => {
    if (!host || !workspace) return;
    let active = true;
    void client.configuration.describe(workspace.id).then(value => { if (active) setConfiguration(value); }).catch(e => { if (active) fail(e); });
    if (can('admin')) void client.resources.list(workspace.id).then(value => { if (active) setComposerSkills(value.skills.filter(skill => skill.enabled)); }).catch(() => {});
    if (surface === 'settings') { void refreshSessions(); loadAllSessions(); void client.host.describe().then(h => { if (active) setHost(h); }).catch(() => {}); }
    else if (surface === 'activity') { void client.host.describe().then(h => { if (active) setHost(h); }).catch(() => {}); loadAllSessions(); }
    else if (surface === 'projects') { void client.workspaces.recent().then(r => { if (active) setRecent(r); }).catch(() => {}); loadAllSessions(); }
    else if (surface === 'customize') { setResourceRefreshKey(k => k + 1); }
    return () => { active = false; };
  }, [host?.hostId, workspace?.id, surface]);
  useEffect(() => {
    if (!host) return;
    const syncOnFocus = () => {
      void client.host.describe().then(setHost).catch(() => {});
      void refreshSessions();
      scheduleWorkspaceSync({ diff: true, files: true, openFile: true });
      if (liveRef.current.surface === 'settings') void refreshConfiguration();
      if (['projects', 'activity', 'settings'].includes(liveRef.current.surface)) loadAllSessions();
    };
    const onVisible = () => { if (document.visibilityState === 'visible') syncOnFocus(); };
    window.addEventListener('focus', syncOnFocus);
    document.addEventListener('visibilitychange', onVisible);
    const active = surface === 'activity' || snapshot?.status === 'starting' || snapshot?.streaming || snapshot?.bashRunning;
    if (!active) return () => { window.removeEventListener('focus', syncOnFocus); document.removeEventListener('visibilitychange', onVisible); };
    const timer = setInterval(() => { void client.host.describe().then(setHost).catch(() => {}); }, 8000);
    return () => { clearInterval(timer); window.removeEventListener('focus', syncOnFocus); document.removeEventListener('visibilitychange', onVisible); };
  }, [host?.hostId, surface, snapshot?.status, snapshot?.streaming, snapshot?.bashRunning]);
  useEffect(() => () => { if (syncTimer.current) clearTimeout(syncTimer.current); if (folderInputTimer.current) clearTimeout(folderInputTimer.current); }, []);
  useEffect(() => {
    if (!host || !can('admin')) return;
    if (surface === 'settings' && settingsTab === 'connections') {
      void client.devices.security().then(setAuthSecurity).catch(() => {});
      void client.host.network().then(setHostNetwork).catch(() => {});
    }
  }, [host?.hostId, surface, settingsTab]);
  useEffect(() => {if(!host)return;const url=new URL(location.href);if(surface==='chat')url.searchParams.delete('view');else url.searchParams.set('view',surface);if(surface==='settings'&&settingsTab!=='general')url.searchParams.set('tab',settingsTab);else url.searchParams.delete('tab');if(surface==='chat'&&panel)url.searchParams.set('panel',panel);else url.searchParams.delete('panel');history.replaceState(history.state,'',url.pathname+url.search+url.hash);},[surface,settingsTab,panel,host?.hostId]);
  useEffect(() => {const close=(e:MouseEvent)=>{if(!(e.target as Element).closest('.composer-add-wrap'))setComposerMenu(false);};document.addEventListener('click',close);return()=>document.removeEventListener('click',close);},[]);

  function navigate(next:Surface,action?:()=>void){const go=()=>{setSurface(next);setSidebarOpen(false);setComposerMenu(false);setSkillPickerOpen(false);action?.();};if(surface==='customize'&&resourceDirty){pendingNavigation.current=go;setResourceClosePrompt(true);}else go();}
  function newChat(){navigate('chat',()=>{chatEpoch.current++;setSnapshot(undefined);setPreview(undefined);setStartupModel('');setStartupThinking('');setPanel(null);setFile(undefined);setFileModalOpen(false);setWorkspaceNotices([]);setError('');pendingSend.current=undefined;pendingOAuth.current=undefined;setUrlState(workspace?.cwd);stick.current=true;setScrolledUp(false);setTimeout(()=>input.current?.focus(),0);});}
  function openPalette(){setPaletteOpen(true);void client.sessions.list().then(setAllSessions).catch(fail);}
  function loadAllSessions(){void client.sessions.list().then(setAllSessions).catch(fail);}
  async function refreshConfiguration(){setConfigLoading(true);try{const ws=liveRef.current.workspace;const snap=liveRef.current.snapshot;if(ws)setConfiguration(await client.configuration.describe(ws.id));if(snap&&snap.status!=='starting'&&can('admin'))setRuntimeProviders(await client.auth.list(snap.id));}finally{setConfigLoading(false);}}
  function selectModel(model:string){if(snapshot){void command('model',{model});}else setStartupModel(model);}
  async function startingPrompt(initial:RuntimeSnapshot,pending:NonNullable<typeof pendingSend.current>){try{let active=initial;const deadline=Date.now()+120000;while(active.status==='starting'&&Date.now()<deadline){await new Promise(resolve=>setTimeout(resolve,200));active=await client.sessions.snapshot(initial.id);}if(active.status==='error')throw new Error(active.error||'会话启动失败');if(active.status==='starting')throw new Error('会话仍在准备，可在“正在运行”中查看。');if(pending.bash){await client.execution.bash(active.id,pending.bash.command,pending.bash.excludeFromContext);completeDraft(pending.draftKey,pending.text,pending.images);}else{await submit(active,pending.text,pending.images,pending.draftKey);}}catch(e){fail(e);}}
  async function showRuntime(id:string){navigate('chat',()=>{const epoch=++chatEpoch.current;void client.sessions.snapshot(id).then(async next=>{const ws=await client.workspaces.open(next.cwd);if(epoch!==chatEpoch.current)return;setWorkspace(ws);setSnapshot(next);setPreview(undefined);setStartupModel('');setStartupThinking('');setRecent(await client.workspaces.recent());setUrlState(ws.cwd,next.sessionId);void refreshSessions(ws);}).catch(fail);});}
  async function releaseRuntime(id:string){try{await client.sessions.release(id);if(snapshot?.id===id)newChat();setHost(await client.host.describe());void refreshSessions();}catch(e){fail(e);}}
  async function organize(ref:string,action:'pin'|'archive'){const before={pinnedSessions:preferences.pinnedSessions,archivedSessions:preferences.archivedSessions};if(await savePreferences(organizeSession(preferences,ref,action))){setNotice(action==='pin'?(preferences.pinnedSessions.includes(ref)?'已取消置顶':'会话已置顶'):(preferences.archivedSessions.includes(ref)?'会话已恢复':'会话已归档，原生历史仍保留。'));setUndo(()=>()=>{void savePreferences(before);setNotice('已撤销');setUndo(undefined);});}}
  async function renameSession(){if(!renaming)return;setBusy(true);try{const changed=await client.sessions.rename(renaming.ref,renameText,renaming.modified);setPreview(previous=>previous?.session.ref===changed.ref?{...previous,session:changed}:previous);setRenaming(undefined);setNotice('会话名称已保存到原生历史。');void refreshSessions();loadAllSessions();}catch(e){fail(e);}finally{setBusy(false);}}
  async function chooseWorkspace(path: string) {navigate('chat',()=>{const epoch=++chatEpoch.current;void(async()=>{try { const ws = await client.workspaces.open(path);if(epoch!==chatEpoch.current)return;setWorkspace(ws); setRecent(await client.workspaces.recent()); setPreview(undefined); setSnapshot(undefined);setStartupModel('');setStartupThinking(''); setUrlState(ws.cwd); setModal(null); setSidebarOpen(false); setPanel(null); setFile(undefined); setFileModalOpen(false); setWorkspaceNotices([]); setError(''); } catch (e) { fail(e); }})();});}
  async function browse(path?: string, preserveMatches = false) {
    if (folderInputTimer.current) { clearTimeout(folderInputTimer.current); folderInputTimer.current = null; }
    setFolderPreviewLoading(true);
    try {
      const next = await client.workspaces.browse(path);
      setDirectory(next);
      setFolderPreview(next);
      setDirectoryInput(next.path);
      setFolderSubFilter('');
      setFolderInputStatus('ok');
      setFolderBrowserOnly(false);
      if (!preserveMatches) setFolderNativeMatches(undefined);
      setModal('folder');
    } catch (e) { fail(e); } finally { setFolderPreviewLoading(false); }
  }
  async function applyNativeDirectoryPick(picked: { name: string; directories: { name: string; path: string }[]; files: { name: string; size: number }[]; markers: string[]; readmeSnippet?: string }) {
    setFolderPreviewLoading(true);
    try {
      const entryNames = [...picked.directories.map(d => d.name), ...picked.files.map(f => f.name)].slice(0, 40);
      const { matches } = await client.workspaces.match(picked.name, entryNames, directory?.path ?? workspace?.cwd).catch(() => ({ matches: [] as string[] }));
      if (matches.length > 0) {
        setFolderNativeMatches(matches.length > 1 ? matches : undefined);
        await browse(matches[0], true);
        return;
      }
      if (!directory) {
        try { setDirectory(await client.workspaces.browse(workspace?.cwd ?? host?.homeDir ?? '/')); } catch {}
      }
      setFolderNativeMatches(undefined);
      setFolderBrowserOnly(true);
      setFolderPreview({
        path: picked.name,
        parent: null,
        directories: picked.directories,
        files: picked.files,
        roots: directory?.roots ?? host?.roots ?? [],
        preview: {
          sessionCount: 0,
          isGitRepo: picked.markers.includes('.git'),
          hasPiConfig: picked.markers.includes('.pi') || picked.markers.includes('AGENTS.md'),
          markers: picked.markers,
          readmeSnippet: picked.readmeSnippet,
        },
      });
      setModal('folder');
    } finally {
      setFolderPreviewLoading(false);
    }
  }
  async function handleNativeDirInput(fileList: FileList | null) {
    if (!fileList?.length) return;
    const filesArr = Array.from(fileList);
    const firstRel = (filesArr[0] as File & { webkitRelativePath?: string }).webkitRelativePath || '';
    const rootName = firstRel.split('/')[0] || '选定目录';
    const subDirs = new Set<string>();
    const topFiles: { name: string; size: number }[] = [];
    const markerSet = new Set<string>();
    let readmeSnippet: string | undefined;
    const markerNames = new Set(['.git', '.pi', 'AGENTS.md', 'package.json', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'pom.xml', 'README.md', 'Makefile']);
    for (const f of filesArr) {
      const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
      const parts = rel.split('/').filter(Boolean);
      if (parts.length === 2) {
        const name = parts[1];
        if (markerNames.has(name)) markerSet.add(name);
        if (topFiles.length < 50) topFiles.push({ name, size: f.size });
        if (!readmeSnippet && /^(?:readme\.md|agents\.md)$/i.test(name)) {
          try {
            const text = (await f.slice(0, 1024).text()).trim();
            if (text) readmeSnippet = text.length >= 1024 ? text.slice(0, 900) + '…' : text;
          } catch {}
        }
      } else if (parts.length > 2) {
        const dirName = parts[1];
        if (markerNames.has(dirName)) markerSet.add(dirName);
        if (!dirName.startsWith('.')) subDirs.add(dirName);
      }
    }
    await applyNativeDirectoryPick({
      name: rootName,
      directories: [...subDirs].sort((a, b) => a.localeCompare(b)).map(name => ({ name, path: `${rootName}/${name}` })),
      files: topFiles.sort((a, b) => a.name.localeCompare(b.name)),
      markers: [...markerSet],
      readmeSnippet,
    });
  }
  async function openNativeDirectoryPicker() {
    type NativeHandle = { kind: 'file' | 'directory'; name: string; getFile?: () => Promise<File> };
    type NativeDirHandle = { name: string; values?: () => AsyncIterable<NativeHandle> };
    const win = window as unknown as { showDirectoryPicker?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<NativeDirHandle> };
    if (typeof win.showDirectoryPicker === 'function') {
      try {
        const handle = await win.showDirectoryPicker({ mode: 'read' });
        const dirs: { name: string; path: string }[] = [];
        const files: { name: string; size: number }[] = [];
        const markers: string[] = [];
        const markerNames = new Set(['.git', '.pi', 'AGENTS.md', 'package.json', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'pom.xml', 'README.md', 'Makefile']);
        let readmeSnippet: string | undefined;
        if (handle.values) {
          let count = 0;
          for await (const entry of handle.values()) {
            if (count++ > 200) break;
            if (markerNames.has(entry.name)) markers.push(entry.name);
            if (entry.kind === 'directory') {
              if (!entry.name.startsWith('.')) dirs.push({ name: entry.name, path: `${handle.name}/${entry.name}` });
            } else if (entry.kind === 'file') {
              try {
                const fileObj = await entry.getFile?.();
                if (files.length < 50) files.push({ name: entry.name, size: fileObj?.size ?? 0 });
                if (!readmeSnippet && fileObj && /^(?:readme\.md|agents\.md)$/i.test(entry.name)) {
                  const text = (await fileObj.slice(0, 1024).text()).trim();
                  if (text) readmeSnippet = text.length >= 1024 ? text.slice(0, 900) + '…' : text;
                }
              } catch {
                if (files.length < 50) files.push({ name: entry.name, size: 0 });
              }
            }
          }
        }
        await applyNativeDirectoryPick({
          name: handle.name,
          directories: dirs.sort((a, b) => a.name.localeCompare(b.name)),
          files: files.sort((a, b) => a.name.localeCompare(b.name)),
          markers,
          readmeSnippet,
        });
        return;
      } catch (e) {
        if (e instanceof Error && e.name === 'AbortError') return;
      }
    }
    nativeDirInput.current?.click();
  }
  async function previewFolder(path: string, syncInput = true) {
    if (syncInput) setDirectoryInput(path);
    setFolderInputStatus('ok');
    setFolderBrowserOnly(false);
    if (folderPreview?.path === path) return;
    setFolderPreviewLoading(true);
    try {
      const next = await client.workspaces.browse(path);
      setFolderPreview(next);
    } catch {} finally { setFolderPreviewLoading(false); }
  }
  function onDirectoryPathChange(value: string) {
    setDirectoryInput(value);
    if (folderInputTimer.current) clearTimeout(folderInputTimer.current);
    const trimmed = value.trim();
    if (!trimmed) { setFolderSubFilter(''); setFolderInputStatus('invalid'); return; }
    folderInputTimer.current = setTimeout(() => {
      folderInputTimer.current = null;
      void (async () => {
        setFolderPreviewLoading(true);
        try {
          const exact = await client.workspaces.browse(trimmed);
          setDirectory(exact);
          setFolderPreview(exact);
          setFolderSubFilter('');
          setFolderInputStatus('ok');
        } catch {
          const clean = trimmed.replace(/\/+$/, '');
          const slashIdx = clean.lastIndexOf('/');
          const parentPath = slashIdx > 0 ? clean.slice(0, slashIdx) : slashIdx === 0 ? '/' : '';
          const prefix = slashIdx >= 0 ? clean.slice(slashIdx + 1) : clean;
          if (parentPath) {
            try {
              const parentDir = await client.workspaces.browse(parentPath);
              setDirectory(parentDir);
              setFolderSubFilter(prefix);
              setFolderInputStatus('ok');
              const prefixLower = prefix.toLowerCase();
              const matched = parentDir.directories.find(d => d.name.toLowerCase() === prefixLower)
                ?? parentDir.directories.find(d => d.name.toLowerCase().startsWith(prefixLower));
              if (matched) {
                try { setFolderPreview(await client.workspaces.browse(matched.path)); } catch { setFolderPreview(parentDir); }
              } else {
                setFolderPreview(parentDir);
              }
              return;
            } catch {}
          }
          setFolderInputStatus('invalid');
        } finally {
          setFolderPreviewLoading(false);
        }
      })();
    }, 160);
  }
  const pathCrumbs = (dirPath: string, roots: string[]) => {
    const parts = dirPath.split('/').filter(Boolean);
    const isInsideRoots = (p: string) => roots.some(r => p === r || p.startsWith(r === '/' ? '/' : r + '/'));
    const out: { label: string; path: string; clickable: boolean }[] = [{ label: '/', path: '/', clickable: isInsideRoots('/') }];
    let acc = '';
    for (const part of parts) {
      acc += '/' + part;
      out.push({ label: part, path: acc, clickable: isInsideRoots(acc) });
    }
    return out;
  };
  async function openRuntime(ws = workspace, sessionRef?: string, trust?: boolean, allowOperate = can('operate')) {
    if (!ws || !allowOperate) return;
    if (trust === undefined && ws.needsTrust && ws.trusted === null) { setTrustAction({ workspace: ws, sessionRef }); setModal('trust'); return; }
    const knownSession = sessionRef && preview?.session.ref === sessionRef ? preview.session.id : undefined;
    const epoch=chatEpoch.current;setBusy(true); setError(''); try { const next = await client.sessions.open({ workspaceId: ws.id, sessionRef, trust,model:startupModel||undefined,thinking:startupThinking||preview?.thinking||configuration?.thinking||undefined });if(epoch===chatEpoch.current){setSnapshot(next); setPreview(undefined); setUrlState(ws.cwd, next.sessionId || knownSession);stick.current=true;setScrolledUp(false);}setModal(null);setSidebarOpen(false);const pending=pendingSend.current;if(pending&&pending.workspaceId===ws.id){pendingSend.current=undefined;void startingPrompt(next,pending);}void client.host.describe().then(setHost).catch(()=>{});return next; } catch (e) {pendingSend.current=undefined;pendingOAuth.current=undefined;fail(e); } finally { setBusy(false); }
  }
  async function inspectSession(session: SessionInfo) {navigate('chat',()=>{const epoch=++chatEpoch.current;setBusy(true);setError('');void(async()=>{try {const data=session.runtimeId?await client.sessions.snapshot(session.runtimeId):await client.sessions.preview(session.ref);if(epoch!==chatEpoch.current)return;const ws=session.cwd!==workspace?.cwd?await client.workspaces.open(session.cwd):workspace;if(epoch!==chatEpoch.current)return;if(ws&&ws.cwd!==workspace?.cwd){setWorkspace(ws);setRecent(await client.workspaces.recent());}if(session.runtimeId){setSnapshot(data as RuntimeSnapshot);setPreview(undefined);}else{setPreview(data as SessionPreview);setSnapshot(undefined);if(ws&&can('operate')&&(!ws.needsTrust||ws.trusted!==null))void openRuntime(ws,session.ref);}setStartupModel('');setStartupThinking('');setPanel(null);setFile(undefined);setFileModalOpen(false);setWorkspaceNotices([]);setUrlState(session.cwd,session.id);setSidebarOpen(false);stick.current=true;setScrolledUp(false);}catch(e){fail(e);}finally{setBusy(false);}})();});}
  async function submit(active: RuntimeSnapshot, text: string, images = attachments, originKey=draftKey) {
    setBusy(true); setError('');
    try {
      const trimmed = text.trimStart();
      if (trimmed.startsWith('!') && !images.length) {
        const exclude = trimmed.startsWith('!!');
        const cmd = trimmed.slice(exclude ? 2 : 1).trim();
        if (!cmd) { setBusy(false); return; }
        await client.execution.bash(active.id, cmd, exclude);
      } else {
        await client.execution.submit({ runtimeId: active.id, text, behavior: active.streaming ? behavior : undefined, images: images.map(a => ({ type: 'image', mimeType: a.mimeType, data: a.data })) });
      }
      completeDraft(originKey,text,images);stick.current = true;void client.host.describe().then(setHost).catch(()=>{});
    }
    catch (e) { fail(e); } finally { setBusy(false); }
  }
  async function send(text = draft) {
    if (busy || (!text.trim() && !attachments.length)) return;
    if (snapshot && snapshot.status !== 'starting') { await submit(snapshot, text); return; }
    if(!workspace)return;
    const trimmed = text.trimStart();
    const bash = trimmed.startsWith('!') && !attachments.length ? { excludeFromContext: trimmed.startsWith('!!'), command: trimmed.slice(trimmed.startsWith('!!') ? 2 : 1).trim() } : undefined;
    if (bash && !bash.command) return;
    pendingSend.current = { text, images: attachments, draftKey, workspaceId:workspace.id, bash };
    if (!snapshot) { const next = await openRuntime(workspace, preview?.session.ref); if (!next && !workspace?.needsTrust) pendingSend.current = undefined; }
  }
  async function clearQueueToDraft() {
    if (!snapshot) return;
    try {
      const receipt = await client.execution.clearQueue(snapshot.id);
      const data = receipt.data as { steering?: string[]; followUp?: string[] } | undefined;
      const items = [...(data?.steering ?? []), ...(data?.followUp ?? [])].filter(Boolean);
      if (items.length) {
        setDraft(prev => prev ? prev + '\n' + items.join('\n') : items.join('\n'));
        input.current?.focus();
      }
    } catch (e) { fail(e); }
  }
  async function saveConfig(patch: ConfigurationSaveInput) {
    if (!workspace) return;
    try {
      setConfiguration(await client.configuration.saveDefaults(workspace.id, patch));
      setNotice('原生运行策略已保存至 settings.json。');
    } catch (e) { fail(e); throw e; }
  }
  function exportSessionHtml() {
    if (!snapshot) return;
    window.open(client.sessions.exportHtmlUrl(snapshot.id), '_blank', 'noopener');
  }
  function toggleTool(name: string) {
    if (!snapshot || snapshot.streaming || !can('operate')) return;
    const active = new Set(snapshot.activeTools ?? snapshot.tools.map(t => t.name));
    if (active.has(name)) active.delete(name); else active.add(name);
    void command('setTools', { tools: [...active] });
  }
  async function command(action: string, args: Record<string, unknown> = {}) { if (!snapshot) return; setBusy(true); setError(''); try { const receipt = await client.sessions.command(snapshot.id, action, args); const data = receipt.data as { editorText?: string } | undefined; if (action === 'tree' && data?.editorText) { setDraft(data.editorText); input.current?.focus(); } if (['name', 'clone', 'fork', 'newSession', 'tree', 'compact'].includes(action)) { void refreshSessions(); void client.host.describe().then(setHost).catch(() => {}); } if (action === 'reload') { void refreshConfiguration().catch(() => {}); void refreshComposerSkills(); scheduleWorkspaceSync({ diff: true, files: true, openFile: true }); setResourceRefreshKey(k => k + 1); } } catch (e) { fail(e); } finally { setBusy(false); } }
  async function settings() {navigate('settings');loadAllSessions();}
  async function loadFiles(path: string) { if (!workspace) return; setFilesLoading(true); try { setFiles(await client.files.list(workspace.id, path)); } catch (e) { fail(e); } finally { setFilesLoading(false); } }
  async function loadWorkspaceDiff(silent = false) { if (!workspace) return; if (!silent) setDiffLoading(true); try { setWorkspaceDiff(await client.files.diff(workspace.id)); } catch (e) { if (!silent) fail(e); } finally { if (!silent) setDiffLoading(false); } }
  async function refreshFileDiff(path: string) { if (!workspace) return; setFileDiffLoading(true); try { const next = await client.files.diff(workspace.id, path); setFileDiff(next.files[0]); if (!workspaceDiff || workspaceDiff.gitAvailable !== next.gitAvailable) setWorkspaceDiff(prev => prev ?? next); } catch { setFileDiff(undefined); } finally { setFileDiffLoading(false); } }
  async function openDiffEntry(entry: DiffEntry) { if (!workspace) return; setFileModalOpen(false); setPanel('files'); setFilePreviewMode('diff'); setFileDiff(entry); if (entry.status === 'deleted') { setFile({ path: entry.path, mimeType: 'text/plain', size: 0, downloadUrl: '' }); return; } setFileLoading(true); try { setFile(await client.files.read(workspace.id, entry.path)); } catch { setFile({ path: entry.path, mimeType: 'text/plain', size: 0, downloadUrl: '' }); } finally { setFileLoading(false); } }
  async function readFile(path: string, initialMode?: PreviewMode) { if (!workspace) return; setFileLoading(true); try { setFileModalOpen(false); setPanel('files'); setFilePreviewMode(initialMode); setFileDiff(workspaceDiff?.files.find(f => f.path === path)); const loaded = await client.files.read(workspace.id, path); setFile(loaded); void refreshFileDiff(path); } catch (e) { fail(e); } finally { setFileLoading(false); } }
  const resolveTranscriptFiles = useCallback(async (paths: string[]): Promise<ResolvedFileInfo[]> => workspace ? client.files.resolve(workspace.id, paths) : [], [client, workspace?.id]);
  const openResolvedFile = useCallback((resolved: ResolvedFileInfo) => { void readFile(resolved.path); }, [workspace?.id, workspaceDiff]);
  const previewDataImage = useCallback((src: string, mimeType: string) => { const ext = mimeType.split('/')[1]?.replace('jpeg', 'jpg') || 'png'; setFileModalOpen(false); setPanel('files'); setFileDiff(undefined); setFilePreviewMode('image'); setFile({ path: `会话图片.${ext}`, mimeType, size: 0, downloadUrl: src }); }, []);
  async function attach(list: FileList | null) { if (!list) return; for (const file of Array.from(list)) { if (file.size > 8 * 1024 * 1024) { setError('附件最大为 8 MB。'); continue; } if (file.type.startsWith('image/')) { const data = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1]); reader.onerror = reject; reader.readAsDataURL(file); }); setAttachments(prev => [...prev, { name: file.name, mimeType: file.type, data }].slice(0, 8)); } else { const text = await file.text(); setDraft(prev => prev + '\n\n[附件：' + file.name + ']\n' + text.slice(0, 150000)); } } }
  const visible = sessions.filter(s => !search || ((s.name ?? '') + s.firstMessage + s.cwd).toLowerCase().includes(search.toLowerCase()));
  const messages = snapshot?.messages ?? preview?.messages ?? [];
  const canAct = Boolean(snapshot) && can('operate') && !snapshot?.streaming;
  const title = snapshot?.name || preview?.session.name || (snapshot ? sessions.find(session=>session.ref===snapshot.sessionRef)?.firstMessage.slice(0,36)||'新对话' : preview ? preview.session.firstMessage.slice(0,36)||'未命名会话' : '新对话');
  const usage = snapshot?.usage;
  const tokens = usage?.tokens ?? {};
  const context = usage?.contextUsage;
  const inputTokens = tokens.input ?? 0;
  const outputTokens = tokens.output ?? 0;
  const cacheRead = tokens.cacheRead ?? 0;
  const cacheWrite = tokens.cacheWrite ?? 0;
  const totalTokens = tokens.total ?? inputTokens + outputTokens + cacheRead + cacheWrite;
  const cost = usage?.cost ?? 0;
  const latestUsage = [...messages].reverse().find(message => message.role === 'assistant' && message.usage)?.usage as { input?: number; cacheRead?: number; cacheWrite?: number } | undefined;
  const promptTokens = (latestUsage?.input ?? 0) + (latestUsage?.cacheRead ?? 0) + (latestUsage?.cacheWrite ?? 0);
  const latestCacheRead = latestUsage?.cacheRead ?? 0;
  const cacheHit = promptTokens > 0 && latestCacheRead > 0 ? ((latestCacheRead / promptTokens) * 100).toFixed(1) : undefined;
  // Native footer order: all-time input, output, cache, cost, then context.
  const tokenParts = [
    '↑' + formatTokens(inputTokens),
    '↓' + formatTokens(outputTokens),
    'R' + formatTokens(cacheRead),
    'W' + formatTokens(cacheWrite),
    ...(cacheHit && (cacheRead || cacheWrite) ? ['CH' + cacheHit + '%'] : []),
    '$' + cost.toFixed(3),
  ];
  const contextPercent = context?.percent;
  const contextLevel = contextPercent === null || contextPercent === undefined ? (context ? 'unknown' : '') : contextPercent > 90 ? 'critical' : contextPercent > 70 ? 'warning' : '';
  const contextLabel = context ? `${context.percent === null ? '?' : context.percent.toFixed(1)}% / ${formatTokens(context.contextWindow)}${snapshot?.autoCompact ? ' (auto)' : ''}` : '';
  const usageTitle = [
    `本会话累计：输入 ${inputTokens} · 输出 ${outputTokens} · 缓存读 ${cacheRead} · 缓存写 ${cacheWrite} · 合计 ${totalTokens}`,
    cacheHit ? `缓存命中率：${cacheHit}%` : '',
    `费用：$${cost.toFixed(3)}`,
    context ? `上下文：${context.percent === null ? '未知' : context.percent.toFixed(1) + '%'} / ${formatTokens(context.contextWindow)} tokens${snapshot?.autoCompact ? '（自动压缩）' : ''}` : '',
  ].filter(Boolean).join('\n');
  // The runtime reports the resident levels for the current model. Thinking is
  // available for every model by default; keep the active value visible so the
  // controlled select never renders blank, including on older hosts.
  const thinkingLevels = snapshot ? [...new Set([...(snapshot.thinkingLevels ?? []), ...(snapshot.thinking ? [snapshot.thinking] : [])])] : [];
  const currentSession = preview?.session ?? sessions.find(session=>session.ref===snapshot?.sessionRef);
  const recentSession = sessions.find(session=>!preferences.archivedSessions.includes(session.ref));
  const selectedModel = snapshot?.model || startupModel || preview?.model || configuration?.defaultModel || '';
  const selectedThinking = snapshot?.thinking || startupThinking || preview?.thinking || configuration?.thinking || 'medium';
  const settingsConfiguration=configuration?{...configuration,providers:[...new Map([...configuration.providers,...runtimeProviders].map(provider=>[provider.id,provider])).values()]}:undefined;
  const modelCatalog = useMemo(()=>{const models=new Map<string,ModelInfo>();for(const model of [...(configuration?.models??[]),...(snapshot?.models??[])])models.set(model.qualifiedId,model);if(selectedModel&&!models.has(selectedModel))models.set(selectedModel,{id:selectedModel.split('/').slice(1).join('/'),provider:selectedModel.split('/')[0],name:selectedModel.split('/').slice(1).join('/'),qualifiedId:selectedModel,contextWindow:0,reasoning:false,available:false});return [...models.values()];},[configuration?.models,snapshot?.models,selectedModel]);
  const composerThinkingLevels = snapshot ? thinkingLevels : [...new Set([...(modelCatalog.find(model=>model.qualifiedId===selectedModel)?.thinkingLevels??['off','minimal','low','medium','high']),selectedThinking])];
  const rawSuggestions = [
    ...(!skillPickerOpen?(snapshot?.commands??[]).map(cmd=>({id:'command:'+cmd.name,label:'/'+cmd.name,text:'/'+cmd.name+' ',description:cmd.description,skill:false,sourceLabel:cmd.source==='prompt'?'模板':'扩展'})):[]),
    ...[...new Map([...composerSkills.map(skill=>[skill.name,{name:skill.name,description:skill.description}] as const),...(snapshot?.resources?.skills??[]).map(skill=>[skill.name,{name:skill.name,description:composerSkills.find(item=>item.name===skill.name)?.description||'当前会话提供的 Skill'}] as const)]).values()].map(skill=>({id:'skill:'+skill.name,label:'/skill:'+skill.name,text:'/skill:'+skill.name+' ',description:skill.description,skill:true,sourceLabel:'Skill'})),
  ];
  const suggestions = matchCommandSuggestions(rawSuggestions, draft, skillPickerOpen);
  const bashMode = draft.trimStart().startsWith('!!') ? 'excluded' : draft.trimStart().startsWith('!') ? 'included' : undefined;
  const activeWidgets = Object.entries(snapshot?.widgets ?? {}).filter(([, lines]) => lines.some(line => line.trim()));
  const activeStatuses = Object.entries(snapshot?.statuses ?? {}).filter(([key, value]) => key !== 'working' && Boolean(value?.trim())).map(([key, value]) => ({ key, text: strip(value) }));
  const inlineInteractions = (snapshot?.interactions ?? []).filter(item => item.kind !== 'custom');
  const customInteractions = (snapshot?.interactions ?? []).filter(item => item.kind === 'custom');
  const runningPanelsCount = snapshot?.panels.filter(p => p.status === 'running').length ?? 0;
  const workspaceAttentionCount = customInteractions.length + activeWidgets.length + activeStatuses.length + workspaceNotices.length + runningPanelsCount;
  useEffect(() => { setSuggestionIndex(0); }, [draft, skillPickerOpen]);
  const paletteActions:PaletteAction[] = [
    {id:'new',label:'新对话',detail:'在当前项目开始新的工作',group:'快捷操作',icon:'edit',run:newChat},
    {id:'folder',label:'打开文件夹',detail:'切换主机工作目录',group:'快捷操作',icon:'folder',run:()=>void browse(workspace?.cwd)},
    {id:'projects',label:'浏览项目',group:'快捷操作',icon:'grid',run:()=>{navigate('projects');loadAllSessions();}},
    ...(can('admin')?[{id:'resources',label:'Skills 与指令',detail:'自定义 Pi 的工作方式',group:'快捷操作',icon:'spark',run:()=>navigate('customize')}] : []),
    {id:'activity',label:'正在运行的会话',group:'快捷操作',icon:'activity',run:()=>navigate('activity')},
    {id:'settings',label:'打开设置',group:'快捷操作',icon:'settings',run:()=>{navigate('settings');loadAllSessions();}},
    ...(snapshot&&snapshot.status!=='starting'&&can('operate')?(snapshot.commands??[]).map(cmd=>({id:'command-'+cmd.name,label:'/'+cmd.name,detail:cmd.description||(cmd.source==='prompt'?'Prompt 模板':'扩展命令'),group:'命令与模板',icon:'terminal',run:()=>void command('prompt',{text:'/'+cmd.name})})):[]),
    ...recent.map(project=>({id:'project-'+project.id,label:project.name,detail:project.cwd,group:'项目',icon:'folder',run:()=>void chooseWorkspace(project.cwd)})),
    ...allSessions.filter(session=>!preferences.archivedSessions.includes(session.ref)).map(session=>({id:'session-'+session.ref,label:sessionTitle(session),detail:folderName(session.cwd)+' · '+shortDate(session.modified),group:'会话',icon:session.parentSessionPath?'branch':'chat',run:()=>void inspectSession(session)})),
    ...allSessions.filter(session=>preferences.archivedSessions.includes(session.ref)).map(session=>({id:'archived-'+session.ref,label:sessionTitle(session),detail:folderName(session.cwd),group:'归档会话',icon:'archive',run:()=>void inspectSession(session)})),
  ];

  const runningGlobal = Boolean(busy || filesLoading || fileLoading || diffLoading || sessionsLoading || configLoading || snapshot?.status === 'starting' || snapshot?.streaming || snapshot?.bashRunning);
  if (!authChecked) return <div className="loading-screen"><div className="brand-mark">π</div><div className="spinner" /><p>连接你的工作台…</p></div>;
  if (!host) return <main className="login-screen"><div className="login-art"><div className="brand-word">π <span>WORKBENCH</span></div><div className="login-copy"><span className="eyebrow">YOUR MACHINE. YOUR CONTEXT.</span><h1>项目、会话与工具，<br />都在熟悉的地方。</h1><p>独立的 Pi 图形工作台。沿用你的配置、历史与扩展，<br />从浏览器接着工作。</p></div><div className="login-footer">POWERED BY PI SDK <span>LOCAL FIRST</span></div></div><section className="login-panel"><div className="login-form"><span className="eyebrow">连接工作台</span><h2>连接 Pi</h2><p>{authMethods.passwordEnabled ? '使用连接密钥、API Key，或主机密码登录。' : '使用主机的连接密钥、API Key，或已授权设备生成的配对码。'}</p>{authMethods.passwordEnabled && <div className="projects-segmented login-mode-tabs"><button type="button" className={loginMode === 'key' ? 'active' : ''} onClick={() => { setLoginMode('key'); setError(''); }}>密钥 / 配对码</button><button type="button" className={loginMode === 'password' ? 'active' : ''} onClick={() => { setLoginMode('password'); setError(''); }}>密码登录</button></div>}<form onSubmit={e => { e.preventDefault(); setBusy(true); setError(''); const authPromise = loginMode === 'password' ? client.connectWithPassword(passwordInput, totpInput.trim() || undefined, deviceName) : client.connect(credential.trim(), deviceName); void authPromise.then(() => { setCredential(''); setPasswordInput(''); setTotpInput(''); return loadHost(); }).catch(fail).finally(() => setBusy(false)); }}><label>设备名称<input value={deviceName} onChange={e => setDeviceName(e.target.value)} autoComplete="nickname" /></label>{loginMode === 'password' ? <><label>登录密码<input type="password" value={passwordInput} onChange={e => setPasswordInput(e.target.value)} autoComplete="current-password" placeholder="输入设置好的登录密码" required autoFocus /></label>{(authMethods.totpRequiredForPassword || totpInput.length > 0) && <label>TOTP 动态验证码<input value={totpInput} onChange={e => setTotpInput(e.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={8} placeholder="输入 6 位验证器动态码" required={authMethods.totpRequiredForPassword} /></label>}</> : <label>连接密钥 / API Key / 配对码<input type="password" value={credential} onChange={e => setCredential(e.target.value)} autoComplete="one-time-code" placeholder="输入连接密钥、piw_ Key 或配对码" required autoFocus /></label>}{error && <div className="form-error">{error}</div>}<button className="primary" disabled={busy}>{busy ? '正在连接…' : '连接到主机'}<Icon name="arrowRight" /></button></form><p className="login-hint">主机运行 <code>pi-webui</code> 后，可在私有连接文件中找到密钥；也可在设置中配置密码、TOTP 与 API Key。</p></div></section></main>;

  return <div className={"app-shell workbench-shell surface-"+surface+(preferences.sidebarCollapsed?" sidebar-collapsed":"")}>
    {sidebarOpen && <button className="sidebar-scrim" aria-label="关闭导航" onClick={() => setSidebarOpen(false)} />}
    <WorkbenchSidebar host={host} workspace={workspace} recent={recent} sessions={visible} activeRef={snapshot?.sessionRef||preview?.session.ref} snapshot={snapshot} preferences={preferences} surface={surface} open={sidebarOpen} search={search} allHistory={allHistory} canOperate={can('operate')} refreshing={sessionsLoading} onSearch={setSearch} onAllHistory={()=>setAllHistory(!allHistory)} onNew={newChat} onWorkspace={path=>void chooseWorkspace(path)} onBrowse={()=>void browse(workspace?.cwd)} onSelect={session=>void inspectSession(session)} onRename={session=>{setRenaming(session);setRenameText(sessionTitle(session));}} onOrganize={(ref,action)=>void organize(ref,action)} onNavigate={view=>{navigate(view);if(view==='projects'||view==='settings'||view==='activity')loadAllSessions();}} onPalette={openPalette} onCollapse={()=>void savePreferences({sidebarCollapsed:!preferences.sidebarCollapsed})} onClose={()=>setSidebarOpen(false)} onRefresh={()=>void refreshSessions()} onLogout={()=>{void client.logout().then(()=>{setHost(undefined);setSnapshot(undefined);setCredential('');}).catch(fail);}} />

    <main className="workspace-main"><header className="topbar shell-topbar"><button className="icon-button mobile-menu" aria-label="打开导航" onClick={()=>setSidebarOpen(true)}><Icon name="menu"/></button><div className="shell-breadcrumb">{surface==='chat'?<button className="shell-chat-title" disabled={!currentSession||!can('operate')} title={workspace?.cwd} onClick={()=>{if(currentSession){setRenaming(currentSession);setRenameText(sessionTitle(currentSession));}}}><span>{title}</span></button>:<strong>{surfaceLabels[surface]}</strong>}<button className="topbar-project-chip" onClick={()=>void browse(workspace?.cwd)} title={workspace?.cwd}><Icon name="folder" size={13}/><span>{workspace?.name}</span></button></div><div className="top-actions">{surface==='chat'&&<>{snapshot&&(snapshot.status==='starting'||snapshot.streaming||snapshot.bashRunning||snapshot.status==='error')&&<span className={'runtime-badge '+(snapshot.status==='starting'?'starting':(snapshot.streaming||snapshot.bashRunning)?'working':'')}><i/>{snapshot.bashRunning?'Bash 执行中':statusLabel[snapshot.status]}</span>}<div className="inspector-switch"><button className={'icon-button '+(panel==='tree'?'active':'')} title="会话分支" aria-label="会话分支" onClick={()=>setPanel(panel==='tree'?null:'tree')}><Icon name="branch" size={16}/></button><button className={'icon-button inspector-badge-btn '+(panel==='files'?'active':'')} title="项目文件与预览" aria-label="项目文件与预览" onClick={()=>setPanel(panel==='files'?null:'files')}><Icon name="sidebar" size={16}/>{workspaceDiff?.files.length?<em className="inspector-dot is-amber">{workspaceDiff.files.length>99?'99+':workspaceDiff.files.length}</em>:null}</button><button className={'icon-button inspector-badge-btn '+(panel==='tasks'?'active':'')} title="右侧工作区（计划、扩展与控制）" aria-label="右侧工作区" onClick={()=>setPanel(panel==='tasks'?null:'tasks')}><Icon name="activity" size={16}/>{workspaceAttentionCount>0&&<em className="inspector-dot is-blue">{workspaceAttentionCount}</em>}</button></div></>}<button className="icon-button topbar-search" aria-label="搜索与快速跳转" title="快速跳转 (⌘K)" onClick={openPalette}><Icon name="search" size={16}/></button></div>{runningGlobal&&<div className={`topbar-progress ${snapshot?.bashRunning?'is-bash':snapshot?.status==='starting'?'is-starting':''}`} role="progressbar" aria-label="加载或运行中"><i className="topbar-progress-bar"/></div>}</header>
      {(error || !connected) && <div className="error-banner" role="alert"><Icon name="warning" size={16} /><span>{error || '连接已断开，正在重新同步。主机上的任务会继续执行。'}</span><button aria-label="关闭错误提示" onClick={() => setError('')}><Icon name="close" size={14} /></button></div>}{notice && <div className="toast" role="status"><Icon name="check" size={16} />{notice}{undo&&<button className="toast-undo" onClick={undo}>撤销</button>}<button onClick={() => setNotice('')} aria-label="关闭通知"><Icon name="close" size={14} /></button></div>}
      {oauthUrl && <div className="toast" role="status"><Icon name="globe" size={16} /><a href={oauthUrl} target="_blank" rel="noreferrer noopener">打开模型供应商授权页面</a><button onClick={() => setOauthUrl('')} aria-label="关闭登录链接"><Icon name="close" size={14} /></button></div>}
      {surface==='projects'&&<ProjectsPage recent={recent} sessions={allSessions} current={workspace} preferences={preferences} onPreferences={patch=>void savePreferences(patch)} onOpen={path=>void chooseWorkspace(path)} onBrowse={()=>void browse(workspace?.cwd)}/>}
      {surface==='activity'&&<ActivityPage host={host} sessions={allSessions} canOperate={can('operate')} onNew={newChat} onOpen={id=>void showRuntime(id)} onAbort={id=>void client.execution.abort(id).then(()=>client.host.describe()).then(setHost).catch(fail)} onRelease={id=>void releaseRuntime(id)}/>}
      {surface==='customize'&&workspace&&<section className="workspace-page customize-page"><header><div><span>让 Pi 按你的方式工作</span><h1>自定义</h1><p>Skills 与指令沿用主机上的原生文件。</p></div><span className="page-scope-label"><Icon name="folder" size={13}/>{workspace.name}</span></header>{can('admin')?<ResourcesManager client={client} workspace={workspace} snapshot={snapshot} refreshKey={resourceRefreshKey} onDirtyChange={setResourceDirty} onResourcesChanged={() => void refreshComposerSkills()} onUseSkill={name=>navigate('chat',()=>{setDraft(previous=>'/skill:'+name+' '+previous);setTimeout(()=>input.current?.focus(),0);})}/>:<div className="workspace-page-empty">此设备没有资源管理权限。</div>}</section>}
      {surface==='settings'&&workspace&&<SettingsPage host={host} workspace={workspace} config={settingsConfiguration} snapshot={snapshot} preferences={preferences} models={modelCatalog} sessions={allSessions} tab={settingsTab} onTab={tab=>{setSettingsTab(tab);if(tab==='archive')loadAllSessions();}} canOperate={can('operate')} canAdmin={can('admin')} refreshing={configLoading} authSecurity={authSecurity} hostNetwork={hostNetwork} onSetPassword={async(next,curr)=>{try{const s=await client.devices.setPassword(next,curr);setAuthSecurity(s);setAuthMethods(prev=>({...prev,passwordEnabled:s.passwordEnabled}));setNotice(next?'登录密码已更新。':'登录密码已清除。');}catch(e){fail(e);throw e;}}} onSetupTotp={async()=>{try{return await client.devices.setupTotp();}catch(e){fail(e);throw e;}}} onVerifyTotp={async code=>{try{const s=await client.devices.verifyTotp(code);setAuthSecurity(s);setAuthMethods(prev=>({...prev,totpRequiredForPassword:s.totpEnabled}));setNotice('TOTP 两步验证已启用。');}catch(e){fail(e);throw e;}}} onDisableTotp={async()=>{try{const s=await client.devices.disableTotp();setAuthSecurity(s);setAuthMethods(prev=>({...prev,totpRequiredForPassword:s.totpEnabled}));setNotice('TOTP 两步验证已停用。');}catch(e){fail(e);throw e;}}} onCreateKey={async(name,scopes)=>{try{const created=await client.devices.createKey(name,scopes);setAuthSecurity(await client.devices.security());setNotice('API Key 已签发（明文仅展示一次）。');return created;}catch(e){fail(e);throw e;}}} onRevokeKey={async id=>{try{await client.devices.revokeKey(id);setAuthSecurity(await client.devices.security());setNotice('API Key 已撤销。');}catch(e){fail(e);}}} onSaveHostNetwork={async patch=>{try{const next=await client.host.saveNetwork(patch as Partial<HostNetworkConfig>);setHostNetwork(next);setNotice(next.restartRequired?'监听配置已保存至 host.json，重启主机服务后按新地址生效。':'Host 监听配置已保存并应用。');}catch(e){fail(e);throw e;}}} onPreferences={patch=>void savePreferences(patch)} onDefault={async(model,thinking)=>{await saveConfig({model,thinking});}} onSaveConfig={saveConfig} onToggleExtension={async(path,enabled)=>{try{setConfiguration(await client.configuration.setExtensionEnabled(workspace.id,path,enabled));setNotice(enabled?'插件已启用，重载或新开会话后生效。':'插件已停用，重载或新开会话后生效。');}catch(e){fail(e);throw e;}}} onStartRuntime={!snapshot&&can('operate')?()=>{void openRuntime(workspace);}:undefined} onKey={async(provider,key)=>{try{if(snapshot&&snapshot.status!=='starting')await client.auth.setKey(snapshot.id,provider,key);else await client.configuration.setKey(workspace.id,provider,key);await refreshConfiguration();setNotice('认证已通过原生 Pi 服务保存。');}catch(e){fail(e);throw e;}}} onOAuth={provider=>{if(snapshot&&snapshot.status!=='starting')void client.auth.login(snapshot.id,provider).catch(fail);else{pendingOAuth.current=provider;if(!snapshot)void openRuntime();}}} onRefresh={()=>void refreshConfiguration().catch(fail)} onModel={model=>{selectModel(model);navigate('chat');}} onCommand={action=>{if(action==='release'&&snapshot)void releaseRuntime(snapshot.id);else void command(action);}} onExport={snapshot?exportSessionHtml:undefined} onDevices={()=>setModal('devices')} onCustomize={()=>navigate('customize')} onRestore={ref=>void organize(ref,'archive')} onSession={session=>void inspectSession(session)}/>}
      {surface==='chat'&&<div className={`conversation-column ${!messages.length && snapshot?.status !== 'starting' && !snapshot?.streaming ? 'is-empty' : ''}`}><div className="conversation-scroll" ref={scroll} onScroll={() => { const el = scroll.current; if (!el || programmaticScroll.current) return; const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 140; stick.current = nearBottom; setScrolledUp(!nearBottom); }}>
        {messages.length > 0 && snapshot?.status === 'starting' && <div className="runtime-boot-banner" role="status"><span className="spinner tiny" /><span>正在唤醒 Pi 运行时并加载扩展与工具…</span></div>}
        {messages.length ? <Transcript messages={messages} streaming={snapshot?.streaming} canAct={canAct} sessionKey={activeSessionKey} workspaceId={workspace?.id} scrollContainerRef={scroll} stickRef={stick} programmaticScrollRef={programmaticScroll} resolveFiles={resolveTranscriptFiles} onOpenFile={openResolvedFile} onPreviewDataImage={previewDataImage} onRegenerate={entryId => void command('regenerate', {entryId})} onEdit={(entryId, text) => void command('edit', {entryId, text})} onFork={entryId => void command('fork', {entryId, position: 'at'})} /> : snapshot?.status === 'starting' ? <div className="runtime-loading"><div className="spinner" /><h2>正在准备会话</h2><p>读取 Pi 配置、加载扩展和项目资源…</p></div> : <section className="welcome shell-welcome"><div className="welcome-symbol">π</div><span className="welcome-eyebrow">你的项目，随时继续</span><h1>从这里，开始下一步。</h1><p>默认已选中已有项目，也可切换项目或选择「新项目」浏览目录。</p><div className="welcome-project-bar"><label className="welcome-project-select-wrap" title={workspace?.cwd}><Icon name="folder" size={14} /><span>项目</span><select aria-label="选择项目" value={workspace?.cwd ?? ''} onChange={e => { if (e.target.value === '__new__') void browse(host.homeDir || '/'); else if (e.target.value) void chooseWorkspace(e.target.value); }}>{(recent.some(item => item.cwd === workspace?.cwd) ? recent : [...(workspace ? [workspace] : []), ...recent]).map(item => <option key={item.id} value={item.cwd}>{item.name}{item.cwd === host.homeDir ? '（主目录）' : ''}</option>)}<option value="__new__">+ 新项目（浏览目录）…</option></select></label><button type="button" className="welcome-project" title="选择新项目目录" onClick={() => void browse(host.homeDir || '/')}><Icon name="plus" size={13} /><span>新项目</span></button>{recent.filter(item => item.id !== workspace?.id && item.cwd !== host.homeDir).slice(0, 3).map(item => <button key={item.id} className="welcome-recent-chip" title={item.cwd} onClick={() => void chooseWorkspace(item.cwd)}><Icon name="folder" size={12} /><span>{item.name}</span></button>)}</div></section>}
        {snapshot?.streaming && <div className="working-line"><span className="working-dots"><i /><i /><i /></span><span>{snapshot.isRetrying ? '模型请求退避重试中…' : snapshot.isCompacting ? '正在压缩上下文…' : snapshot.statuses.working ? strip(snapshot.statuses.working) : 'Pi 正在工作'}</span>{snapshot.isRetrying && <button type="button" onClick={() => void command('abortRetry')}><Icon name="stop" size={12} />中止重试</button>}<button onClick={() => void command('abort')}><Icon name="stop" size={12} />停止</button></div>}
        {snapshot?.bashRunning && <div className="working-line bash-working-line"><span className="working-dots"><i /><i /><i /></span><span>{bashOutput ? bashOutput.split('\n').at(-1) || '正在执行本地命令…' : '正在执行本地命令…'}</span><button onClick={() => void command('abortBash')}><Icon name="stop" size={12} />中止 Bash</button></div>}
        {inlineInteractions.map(item => <InteractionCard key={item.id} item={item} respond={value => { void client.interactions.respond(snapshot!.id, item.id, value).catch(fail); }} />)}
        {customInteractions.length > 0 && panel !== 'tasks' && <div className="workspace-dock-notice"><Icon name="puzzle" size={14} /><span>插件交互视图已停靠到右侧工作区（{customInteractions.length} 项）</span><button type="button" className="secondary small" onClick={() => setPanel('tasks')}>前往查看</button><button type="button" className="text-button" onClick={() => customInteractions.forEach(item => void client.interactions.respond(snapshot!.id, item.id, '关闭').catch(fail))}>关闭</button></div>}<div ref={bottom} />
      </div>
      <div className={'composer-area '+(dropActive?'drop-active':'')} onDragOver={e=>{if(e.dataTransfer.types.includes('Files')){e.preventDefault();setDropActive(true);}}} onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setDropActive(false);}} onDrop={e=>{e.preventDefault();setDropActive(false);void attach(e.dataTransfer.files).catch(fail);}}>{scrolledUp&&<button className="jump-latest" aria-label="回到最新消息" onClick={()=>{stick.current=true;scrollToBottom();}}><Icon name="down" size={14}/>回到底部</button>}{dropActive&&<div className="composer-drop-hint"><Icon name="attach"/>松开以添加图片或文本文件</div>}{snapshot?.queue&&(snapshot.queue.steering.length>0||snapshot.queue.followUp.length>0)&&<div className="queued-messages"><Icon name="clock" size={14}/><span>等待发送</span>{snapshot.queue.steering.map((text,index)=><span key={'s'+index} title={text}>插入 · {text.slice(0,70)}</span>)}{snapshot.queue.followUp.map((text,index)=><span key={'f'+index} title={text}>后续 · {text.slice(0,70)}</span>)}<button type="button" className="queue-clear-btn" onClick={() => void clearQueueToDraft()}>清空并放回</button></div>}
        {workspaceAttentionCount > 0 && panel !== 'tasks' && <div className="workspace-hint-bar"><button type="button" className="workspace-hint-pill" onClick={() => setPanel('tasks')}><Icon name="tasks" size={13} /><span>右侧工作区有 {workspaceAttentionCount} 项计划 / 状态 / 扩展输出</span><small>点击展开 →</small></button></div>}
        <form className={`composer ${snapshot?.streaming ? 'is-working' : ''} ${bashMode ? 'is-bash' : ''}`} onSubmit={e => { e.preventDefault(); void send(); }}>{bashMode && <div className="composer-bash-bar"><Icon name="terminal" size={13} /><span>{bashMode === 'excluded' ? '!! Bash 模式 · 结果仅本地显示，不写入模型上下文' : '! Bash 模式 · 命令输出将写入模型上下文'}</span></div>}<textarea ref={input} value={draft} onChange={e => setDraft(e.target.value)} placeholder={snapshot?.status === 'starting' ? '正在加载运行时…' : '描述任务，/ 命令或模板，! 执行 Shell'} disabled={!can('operate') || snapshot?.status === 'starting'} aria-label="输入消息" rows={2} onPaste={e=>{if(e.clipboardData.files.length&&Array.from(e.clipboardData.files).some(file=>file.type.startsWith('image/'))){e.preventDefault();void attach(e.clipboardData.files).catch(fail);}}} onKeyDown={e => { const assistOpen = (skillPickerOpen || /^\/[^\s]*$/.test(draft)) && suggestions.length > 0; if (assistOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); const visibleCount = Math.min(7, suggestions.length); setSuggestionIndex(i => e.key === 'ArrowDown' ? (i + 1) % visibleCount : (i - 1 + visibleCount) % visibleCount); return; } if((e.key==='Tab' || (e.key==='Enter' && assistOpen && !e.shiftKey && !e.ctrlKey && !e.metaKey)) && assistOpen){e.preventDefault();const picked=suggestions[Math.min(suggestionIndex, suggestions.length-1)];setDraft(skillPickerOpen?picked.text+draft:picked.text);setSkillPickerOpen(false);return;} if(e.key==='Escape'){setSkillPickerOpen(false);setComposerMenu(false);} if (e.key === 'Enter' && !e.nativeEvent.isComposing && ((preferences.enterBehavior==='send'&&!e.shiftKey&&!e.ctrlKey&&!e.metaKey)||(e.ctrlKey||e.metaKey))) { e.preventDefault(); void send(); } }} />
          {(skillPickerOpen||(/^\/[^\s]*$/.test(draft)&&suggestions.length>0))&&<div className="composer-assist"><header><span>{skillPickerOpen?'使用一个 Skill':'命令、模板与 Skills'}</span><small>↑↓ 选择 · Tab 补全</small><button type="button" aria-label="关闭命令建议" onClick={()=>{setSkillPickerOpen(false);if(draft==='/')setDraft('');}}><Icon name="close" size={13}/></button></header>{suggestions.slice(0,7).map((item,idx)=><button type="button" key={item.id} className={idx===suggestionIndex?'is-active':''} onClick={()=>{setDraft(skillPickerOpen?item.text+draft:item.text);setSkillPickerOpen(false);input.current?.focus();}}><span className="composer-command-icon"><Icon name={item.skill?'spark':'terminal'} size={15}/></span><span><strong>{item.label} <em className="command-source-tag">{item.sourceLabel}</em></strong><small>{item.description}</small></span><kbd>↵</kbd></button>)}</div>}
          {attachments.length > 0 && <div className="attachments">{attachments.map((a, i) => <span key={i}><Icon name="file" size={13} />{a.name}<button type="button" aria-label="移除附件" onClick={() => setAttachments(prev => prev.filter((_, j) => i !== j))}><Icon name="close" size={12} /></button></span>)}</div>}
          <div className="composer-toolbar"><input ref={fileInput} type="file" multiple accept="image/png,image/jpeg,image/webp,image/gif,.md,.txt,.ts,.tsx,.js,.json,.csv,.py,.css,.html,.log" hidden onChange={e => { void attach(e.target.files).catch(fail); e.target.value = ''; }} /><div className="composer-add-wrap"><button type="button" className="icon-button composer-add-button" aria-label="添加文件、图片或能力" aria-expanded={composerMenu} disabled={!can('operate')} onClick={()=>setComposerMenu(!composerMenu)}><Icon name="plus" size={19}/></button>{composerMenu&&<div className="composer-add-menu" role="menu"><button type="button" role="menuitem" onClick={()=>{fileInput.current?.click();setComposerMenu(false);}}><Icon name="attach" size={16}/>添加图片或文本文件</button><button type="button" role="menuitem" onClick={()=>{setPanel('files');setComposerMenu(false);}}><Icon name="folder" size={16}/>浏览项目文件</button><button type="button" role="menuitem" onClick={()=>{setSkillPickerOpen(true);setComposerMenu(false);input.current?.focus();}}><Icon name="spark" size={16}/>使用 Skill</button></div>}</div><ModelPicker models={modelCatalog} value={selectedModel} favorites={preferences.favoriteModels} disabled={!can('operate')||snapshot?.streaming||snapshot?.status==='starting'} onSelect={selectModel} onFavorite={id=>void savePreferences({favoriteModels:preferences.favoriteModels.includes(id)?preferences.favoriteModels.filter(value=>value!==id):[id,...preferences.favoriteModels]})} onSettings={()=>{setSettingsTab('models');void settings();}}/><select className="thinking-select" aria-label="思考等级" title="当前模型的思考等级" disabled={snapshot?.streaming||snapshot?.status==='starting'||!can('operate')} value={selectedThinking} onChange={e=>snapshot?void command('thinking',{thinking:e.target.value}):setStartupThinking(e.target.value)}>{composerThinkingLevels.map(level=><option key={level} value={level}>思考 · {level}</option>)}</select>
            <div className="composer-spacer" />{snapshot?.streaming && <select className="behavior-select" aria-label="追加方式" value={behavior} onChange={e => setBehavior(e.target.value as 'steer' | 'followUp')}><option value="steer">插入当前任务</option><option value="followUp">完成后执行</option></select>}<button className={`send-button ${busy ? 'is-loading' : ''}`} title={snapshot?.streaming?'追加消息':'发送消息'} aria-label={snapshot?.streaming?'追加消息':'发送消息'} disabled={busy || !can('operate') || snapshot?.status === 'starting' || (!draft.trim() && !attachments.length)}>{busy ? <span className="spinner tiny" /> : <Icon name="arrow" size={18} />}</button></div>
        </form>{!messages.length && snapshot?.status !== 'starting' && <div className="quick-actions"><button onClick={() => recentSession ? void inspectSession(recentSession) : newChat()}><Icon name="clock" size={14} />{recentSession ? '继续最近会话' : '新对话'}</button><button onClick={() => setPanel('files')}><Icon name="code" size={14} />项目文件</button><button onClick={() => {setSkillPickerOpen(true);input.current?.focus();}}><Icon name="terminal" size={14} />使用 Skills</button></div>}<div className="composer-footnote"><span>{snapshot?'任务在主机上执行，浏览器关闭后可重新连接':preferences.enterBehavior==='send'?'Enter 发送 · Shift Enter 换行':'⌘ / Ctrl Enter 发送 · Enter 换行'}</span><span className="composer-usage" title={usageTitle || undefined}>{snapshot && tokenParts.length > 0 && <span className="usage-tokens">{tokenParts.join(' ')}</span>}{context ? <span className={`usage-context ${contextLevel}`}><span className="usage-track"><i style={{ width: `${Math.max(0, Math.min(100, context.percent ?? 0))}%` }} /></span>{contextLabel}</span> : null}</span></div>
      </div></div>}
    </main>

    {surface==='chat'&&panel&&<aside className={`detail-panel ${panel === 'files' && file && !fileModalOpen ? 'is-previewing' : ''}`}><header><h3><Icon name={panel === 'files' ? 'folder' : panel === 'tasks' ? 'tasks' : 'branch'} size={16} />{panel === 'files' ? (file && !fileModalOpen ? folderName(file.path) : '文件与预览') : panel === 'tasks' ? '工作区 · 计划与扩展' : '会话分支'}</h3><div className="detail-panel-head-actions">{panel === 'files' && file && !fileModalOpen && <><button type="button" className="icon-button" title="返回文件列表" aria-label="返回文件列表" onClick={() => { setFile(undefined); setFileDiff(undefined); }}><Icon name="return" size={15} /></button><button type="button" className="icon-button" title="弹窗放大查看" aria-label="弹窗放大查看" onClick={() => setFileModalOpen(true)}><Icon name="spark" size={15} /></button></>}<button className="icon-button" aria-label="关闭右侧工作区" onClick={() => setPanel(null)}><Icon name="close" size={16} /></button></div></header>
      <div className="inspector-tabs">{(['files','tasks','tree'] as const).map(tab=><button key={tab} className={panel===tab?'active':''} onClick={()=>setPanel(tab)}>{tab==='files'?<>文件{workspaceDiff?.files.length?<small>{workspaceDiff.files.length}</small>:null}</>:tab==='tasks'?<>工作区{workspaceAttentionCount>0?<small>{workspaceAttentionCount}</small>:null}</>:'分支'}</button>)}</div>
      {panel === 'files' && (file && !fileModalOpen ? <div className="docked-file-preview">{fileLoading && <div className="panel-loading-strip"><span className="spinner tiny" /><span>正在读取文件…</span></div>}<FilePreview file={file} fileDiff={fileDiff} diffLoading={fileDiffLoading} gitAvailable={workspaceDiff?.gitAvailable} initialMode={filePreviewMode} canOperate={can('operate')} onRefreshDiff={path => void refreshFileDiff(path)} onReference={path => { navigate('chat', () => { setDraft(previous => previous + (previous ? '\n\n' : '') + '参考项目文件：' + path + '\n'); setTimeout(() => input.current?.focus(), 0); }); }} /></div> : <>
        <div className="files-panel-tabs">
          <div className="projects-segmented" role="tablist">
            <button type="button" className={filesTab === 'browse' ? 'active' : ''} onClick={() => setFilesTab('browse')}>目录</button>
            <button type="button" className={filesTab === 'diff' ? 'active' : ''} onClick={() => { setFilesTab('diff'); void loadWorkspaceDiff(); }}>变更{workspaceDiff?.files.length ? ` (${workspaceDiff.files.length})` : ''}</button>
          </div>
          <button type="button" className="icon-button" title="打开文件目录（浏览器原生选择）" aria-label="打开文件目录" onClick={() => void openNativeDirectoryPicker()}><Icon name="folder" size={13} /></button>
          <button type="button" className={`icon-button ${(filesLoading || diffLoading) ? 'is-spinning' : ''}`} title="刷新" aria-label="刷新文件与变更" aria-busy={filesLoading || diffLoading || undefined} onClick={() => { void loadFiles(files?.path ?? ''); void loadWorkspaceDiff(); }}><Icon name="refresh" size={13} /></button>
        </div>
        {filesTab === 'browse' ? <>
          <div className="file-path"><button onClick={() => void loadFiles(files?.path ? files.path.split(/[\\/]/).slice(0, -1).join('/') : '')}>↑</button><code>{files?.path || workspace?.name}</code></div>
          {fileLoading && <div className="panel-loading-strip"><span className="spinner tiny" /><span>正在加载文件预览…</span></div>}
          <div className="file-list">{filesLoading && !files ? <div className="empty-detail"><div className="spinner" /><p>正在读取项目目录…</p></div> : files?.entries.map(entry => {
            const changed = entry.type === 'file' ? workspaceDiff?.files.find(d => d.path === entry.path) : undefined;
            return <button key={entry.path} onClick={() => entry.type === 'directory' ? void loadFiles(entry.path) : void readFile(entry.path)}>
              <Icon name={entry.type === 'directory' ? 'folder' : 'file'} size={15} />
              <span>{entry.name}</span>
              {changed && <em className={`file-git-dot status-${changed.status}`} title={`${changed.status} (+${changed.additions}/-${changed.deletions})`}>{changed.status === 'deleted' ? 'D' : changed.status === 'added' || changed.status === 'untracked' ? 'A' : 'M'}</em>}
              {entry.type === 'file' && <small>{human(entry.size)}</small>}
            </button>;
          })}{!filesLoading && !files?.entries.length && <p className="muted empty-detail">此目录为空</p>}</div>
        </> : <div className="diff-file-list">
          {workspaceDiff?.branch && <div className="diff-branch-bar"><Icon name="branch" size={13} /><code>{workspaceDiff.branch}</code>{workspaceDiff.truncated && <small>仅展示前 60 个变更</small>}</div>}
          {diffLoading && !workspaceDiff ? <div className="empty-detail"><div className="spinner" /><p>正在检查 Git 变更…</p></div> : !workspaceDiff?.gitAvailable ? <div className="empty-detail"><Icon name="branch" size={26} /><p>非 Git 工作区</p><small>当前文件夹未初始化 Git 仓库。</small></div> : !workspaceDiff.files.length ? <div className="empty-detail"><Icon name="check" size={26} /><p>工作区干净</p><small>没有未提交的文件变更。</small></div> : workspaceDiff.files.map(entry => <button key={entry.path} type="button" className="diff-file-row" onClick={() => void openDiffEntry(entry)}>
            <span className={`diff-status-badge status-${entry.status}`}>{entry.status === 'deleted' ? 'D' : entry.status === 'added' ? 'A' : entry.status === 'untracked' ? 'U' : entry.status === 'renamed' ? 'R' : 'M'}</span>
            <span className="diff-file-path" title={entry.path}>{entry.path}</span>
            <span className="diff-file-stats"><em className="add">+{entry.additions}</em><em className="del">-{entry.deletions}</em></span>
          </button>)}
        </div>}
      </>)}
      {panel === 'tasks' && <div className="details-content">
        {customInteractions.map(item => <div key={item.id} className="workspace-custom-dock"><InteractionCard item={item} respond={value => { void client.interactions.respond(snapshot!.id, item.id, value).catch(fail); }} sendKey={key => { void client.interactions.sendKey(snapshot!.id, item.id, key).catch(fail); }} /></div>)}
        {workspaceNotices.length > 0 && <section className="resource-card workspace-notices-card"><div className="workspace-card-head"><span className="eyebrow">扩展提示与命令输出</span><button type="button" className="text-button" onClick={() => setWorkspaceNotices([])}>清空</button></div><div className="workspace-notice-list">{workspaceNotices.map(item => <details key={item.id} className="workspace-notice-item" open><summary><strong>{item.title}</strong><span className="workspace-notice-meta"><small>{shortTime(item.at)}</small><small>{snapshot?.sessionId ? `当前会话 ${snapshot.sessionId.slice(0, 6)}` : '当前会话'}</small></span><span className="workspace-notice-actions"><button type="button" title="复制" onClick={e => { e.preventDefault(); void navigator.clipboard.writeText(item.message).then(() => setNotice('已复制到剪贴板')); }}><Icon name="copy" size={12} /></button><button type="button" title="弹窗放大" onClick={e => { e.preventDefault(); setExpandedNotice({ title: item.title, message: item.message }); }}><Icon name="spark" size={12} /></button><button type="button" title="移除" onClick={e => { e.preventDefault(); setWorkspaceNotices(prev => prev.filter(n => n.id !== item.id)); }}><Icon name="close" size={12} /></button></span></summary><pre>{item.message}</pre></details>)}</div></section>}
        {(activeWidgets.length > 0 || activeStatuses.length > 0) && <section className="resource-card workspace-plan-card"><div className="workspace-card-head"><span className="eyebrow">扩展计划与实时状态</span><small className="task-scope-pill">{snapshot?.sessionId ? `当前会话 · ${snapshot.sessionId.slice(0, 6)}` : '当前会话'}</small></div>{activeStatuses.length > 0 && <div className="workspace-status-tags">{activeStatuses.map(item => <span key={item.key} className="runtime-status-pill" title={item.key + ': ' + item.text}>{item.text}</span>)}</div>}{activeWidgets.map(([key, lines]) => <details key={key} className="extension-widget-card" open><summary><span>{key}</span><small>{lines.filter(line => line.trim()).length} 行</small></summary><pre>{lines.map(strip).join('\n')}</pre></details>)}</section>}
        {snapshot && <section className="resource-card runtime-controls-card"><span className="eyebrow">会话控制</span>
          <div className="runtime-control-grid">
            <button type="button" role="switch" aria-checked={Boolean(snapshot.autoCompact)} className={`resource-toggle ${snapshot.autoCompact ? 'enabled' : ''}`} disabled={!can('operate')} onClick={() => void command('autoCompact', { enabled: !snapshot.autoCompact })}><i />自动压缩</button>
            <button type="button" role="switch" aria-checked={Boolean(snapshot.autoRetry)} className={`resource-toggle ${snapshot.autoRetry ? 'enabled' : ''}`} disabled={!can('operate')} onClick={() => void command('autoRetry', { enabled: !snapshot.autoRetry })}><i />自动重试</button>
            <button type="button" className="secondary small" disabled={!can('operate')} onClick={() => void command('steeringMode', { mode: snapshot.steeringMode === 'all' ? 'one-at-a-time' : 'all' })}>插话: {snapshot.steeringMode === 'all' ? '全部' : '逐条'}</button>
            <button type="button" className="secondary small" disabled={!can('operate')} onClick={() => void command('cacheWarming', { mode: snapshot.cacheWarming === 'idle' ? 'streaming' : snapshot.cacheWarming === 'streaming' ? 'off' : 'idle' })}>预热: {snapshot.cacheWarming ?? 'idle'}</button>
          </div>
          <div className="runtime-action-row">
            <button type="button" className="secondary small" disabled={snapshot.streaming || !can('operate')} onClick={() => void command('compact')}>压缩</button>
            <button type="button" className="secondary small" onClick={exportSessionHtml}>导出 HTML</button>
            <button type="button" className="secondary small" disabled={snapshot.streaming || !can('operate')} onClick={() => void command('clone')}>克隆</button>
            <button type="button" className="secondary small" disabled={snapshot.streaming || !can('operate')} onClick={() => void command('newSession')}>重置</button>
          </div>
        </section>}
        {snapshot?.panels.length ? snapshot.panels.map(task => <details key={task.id} className="task-card" open={task.status === 'running'}><summary><span className={`task-status ${task.status}`} /><span className="task-title-col"><strong>{task.title}</strong><small className="task-meta-line">{shortTime(task.updatedAt ?? task.createdAt)}{task.ownerSessionId ? ` · 会话 ${task.ownerSessionId.slice(0, 6)}` : snapshot?.sessionId ? ` · 当前会话 ${snapshot.sessionId.slice(0, 6)}` : ' · 当前会话'}</small></span><small>{statusLabel[task.status] ?? task.status}</small></summary>{task.progress !== undefined && <div className="progress-track"><i style={{ width: `${Math.max(0, Math.min(100, task.progress))}%` }} /></div>}<p>{task.currentStep}</p>{task.conclusion && <Markdown text={task.conclusion} />}{task.detail && <details><summary>详细记录</summary><pre>{task.detail}</pre></details>}</details>) : (!customInteractions.length && !workspaceNotices.length && !activeWidgets.length && !activeStatuses.length) && <div className="empty-detail"><Icon name="tasks" size={28} /><p>工作区准备就绪</p><small>文件预览、扩展计划、交互视图与子 Agent 结论会集中停靠在这里。</small></div>}{snapshot && <section className="resource-card"><span className="eyebrow">已加载的能力</span><p>{snapshot.activeTools?.length ?? snapshot.tools.length} / {snapshot.tools.length} 个启用工具 · {snapshot.extensions.length} 个扩展</p>{snapshot.tools.length > 0 && <details className="tool-toggle-details"><summary>切换启用工具</summary><div className="tool-toggle-list">{snapshot.tools.map(t => { const enabled = snapshot.activeTools ? snapshot.activeTools.includes(t.name) : true; return <button key={t.name} type="button" role="switch" aria-checked={enabled} title={t.description || t.name} className={`tool-toggle-chip ${enabled ? 'enabled' : ''}`} disabled={snapshot.streaming || !can('operate')} onClick={() => toggleTool(t.name)}><i /><code>{t.name}</code></button>; })}</div></details>}{snapshot.extensions.map(ext => <details key={ext.path}><summary>{folderName(ext.path)}</summary><code>{ext.path}</code><p>{ext.tools.join(', ')}</p><p>{ext.commands.map(c => '/' + c).join(', ')}</p></details>)}</section>}</div>}
      {panel === 'tree' && <BranchPanel tree={snapshot?.tree ?? preview?.tree ?? []} leafId={snapshot?.leafId ?? preview?.leafId ?? null} streaming={Boolean(snapshot?.streaming)} canAct={canAct} onNavigate={entryId => void command('tree', {entryId})} onFork={(entryId, position) => void command('fork', {entryId, position})} onLabel={snapshot ? (entryId, label) => void command('label', {entryId, label}) : undefined} />}
    </aside>}

    {paletteOpen&&<CommandPalette actions={paletteActions} onClose={()=>setPaletteOpen(false)}/>}
    {renaming&&<Modal title="重命名会话" onClose={()=>setRenaming(undefined)}><form className="rename-session-form" onSubmit={e=>{e.preventDefault();void renameSession();}}><label>会话名称<input data-autofocus aria-label="会话名称" maxLength={200} value={renameText} onChange={e=>setRenameText(e.target.value)} required/></label><p>名称与 CLI 共用，会保存在原生会话历史中。</p><footer><button type="button" className="secondary" onClick={()=>setRenaming(undefined)}>取消</button><button className="primary" disabled={busy||!renameText.trim()}>{busy?'保存中…':'保存名称'}</button></footer></form></Modal>}
    {surface==='customize'&&resourceClosePrompt&&<UnsavedChangesDialog onKeep={()=>{pendingNavigation.current=undefined;setResourceClosePrompt(false);}} onDiscard={()=>{const go=pendingNavigation.current;pendingNavigation.current=undefined;setResourceClosePrompt(false);go?.();}}/>}
    {surface!=='chat'&&snapshot&&snapshot.interactions.length>0&&<Modal title="Pi 需要你的输入" onClose={()=>navigate('chat')}><div className="global-interactions">{snapshot.interactions.map(item=><InteractionCard key={item.id} item={item} respond={value=>{void client.interactions.respond(snapshot.id,item.id,value).catch(fail);}} sendKey={item.kind==='custom'?key=>{void client.interactions.sendKey(snapshot.id,item.id,key).catch(fail);}:undefined}/>)}</div></Modal>}
    <input ref={nativeDirInput} type="file" hidden multiple {...({ webkitdirectory: '', directory: '' } as Record<string, string>)} onChange={e => { void handleNativeDirInput(e.target.files); e.target.value = ''; }} />
    {modal === 'folder' && <Modal title="选择新项目目录" wide className="folder-browser-modal" onClose={() => setModal(null)}>
      <form className="folder-unified-bar" onSubmit={e => { e.preventDefault(); void browse(directoryInput.trim() || undefined); }}>
        {directory?.parent && <button type="button" className="icon-button folder-up-icon" title={`返回上一级 (${folderName(directory.parent)})`} aria-label="返回上一级" onClick={() => void browse(directory.parent!)}><Icon name="arrow" size={15} /></button>}
        <input aria-label="主机目录路径" className={folderInputStatus === 'invalid' ? 'is-invalid' : ''} value={directoryInput} onChange={e => onDirectoryPathChange(e.target.value)} placeholder="输入路径自动预览，或点选下方目录…" />
        <button type="button" className="secondary small folder-native-btn" title="使用浏览器原生文件目录选择器" onClick={() => void openNativeDirectoryPicker()}><Icon name="folder" size={13} />打开文件目录</button>
        <button type="submit" className={`secondary small folder-refresh-btn ${folderPreviewLoading ? 'is-spinning' : ''}`} title="刷新当前路径与目录预览"><Icon name="refresh" size={13} />刷新预览</button>
      </form>
      <div className="folder-breadcrumbs" aria-label="路径导航">
        {directory && pathCrumbs(directory.path, directory.roots).map((crumb, idx, arr) => (
          <span key={crumb.path} className="folder-crumb-item">
            {idx > 0 && <span className="folder-crumb-sep">/</span>}
            {crumb.clickable ? <button type="button" className={idx === arr.length - 1 ? 'current' : ''} onClick={() => void browse(crumb.path)}>{crumb.path === '/' ? '根目录 /' : crumb.label}</button> : <span className="disabled">{crumb.label}</span>}
          </span>
        ))}
        {host.homeDir && directory?.path !== host.homeDir && <button type="button" className="folder-quick-home" onClick={() => void browse(host.homeDir)}>主目录 (~)</button>}
        {folderSubFilter && <span className="folder-filter-pill">匹配：{folderSubFilter}</span>}
        {folderInputStatus === 'invalid' && <span className="folder-invalid-pill">未找到匹配目录</span>}
      </div>
      <div className="folder-browser-panes">
        <div className="folder-tree-pane">
          <div className="directory-picker" aria-label="可选子目录">
            {directory?.parent && <button type="button" className="dir-up-row" onClick={() => void browse(directory.parent!)}><Icon name="arrow" size={15} /><span>返回上一级</span><small>{folderName(directory.parent)}</small></button>}
            {(() => {
              const list = (directory?.directories ?? []).filter(dir => !folderSubFilter || dir.name.toLowerCase().includes(folderSubFilter.toLowerCase()));
              if (!list.length) return <p className="empty-detail">{folderSubFilter ? `没有匹配“${folderSubFilter}”的子目录` : '此目录下没有子文件夹'}</p>;
              return list.map(dir => {
                const selected = folderPreview?.path === dir.path;
                return <div key={dir.path} className={`dir-row ${selected ? 'selected' : ''}`}>
                  <button type="button" className="dir-row-select" onClick={() => void previewFolder(dir.path, true)} onDoubleClick={() => void browse(dir.path)} title="单击预览目录，双击进入目录（不会直接打开项目）">
                    <Icon name="folder" size={15} />
                    <span>{dir.name}</span>
                    {dir.isProject && <small className="dir-badge">项目</small>}
                  </button>
                  <button type="button" className="dir-row-enter" title={`进入 ${dir.name}`} aria-label={`进入 ${dir.name}`} onClick={() => void browse(dir.path)}><Icon name="chevron" size={14} /></button>
                </div>;
              });
            })()}
          </div>
        </div>
        <aside className="folder-preview-pane" aria-label="目录内容预览">
          {(() => {
            const target = folderPreview ?? directory;
            if (!target) return <div className="empty-detail"><div className="spinner" /><p>读取目录预览…</p></div>;
            const meta = target.preview;
            return <>
              <div className="folder-preview-head">
                <div>
                  <span className="eyebrow">目录预览</span>
                  <h3>{folderName(target.path)}</h3>
                  <code>{target.path}</code>
                </div>
                {folderPreviewLoading && <span className="spinner tiny" />}
              </div>
              <div className="folder-preview-badges">
                {folderBrowserOnly && <span className="fp-badge is-amber">浏览器本地预览（主机未匹配同名路径）</span>}
                {meta?.isGitRepo && <span className="fp-badge is-green">Git 仓库</span>}
                {meta?.hasPiConfig && <span className="fp-badge is-amber">含 Pi 配置 / 指令</span>}
                <span className="fp-badge is-blue">{target.directories.length} 个子目录 · {target.files?.length ?? 0} 个文件</span>
              </div>
              {folderNativeMatches && folderNativeMatches.length > 1 && <div className="folder-match-list"><span>发现多个同名目录：</span>{folderNativeMatches.map(m => <button key={m} type="button" className={target.path === m ? 'active' : ''} onClick={() => void browse(m, true)}>{m}</button>)}</div>}
              {Boolean(meta?.markers.length) && <div className="folder-preview-markers">{meta!.markers.map(m => <code key={m}>{m}</code>)}</div>}
              <div className="folder-preview-contents">
                <div className="folder-preview-col">
                  <strong>子目录（{target.directories.length}）</strong>
                  {target.directories.length ? <ul>{target.directories.slice(0, 20).map(d => <li key={d.path}>{folderBrowserOnly ? <span className="folder-preview-static"><Icon name="folder" size={12} /><span>{d.name}</span></span> : <button type="button" onClick={() => void browse(d.path)} title="点击进入该子目录"><Icon name="folder" size={12} /><span>{d.name}</span></button>}</li>)}</ul> : <p className="muted">无子目录</p>}
                </div>
                <div className="folder-preview-col">
                  <strong>文件（{target.files?.length ?? 0}）</strong>
                  {target.files?.length ? <ul>{target.files.slice(0, 20).map(f => <li key={f.name}><Icon name="file" size={12} /><span>{f.name}</span><small>{human(f.size)}</small></li>)}</ul> : <p className="muted">无顶层文件</p>}
                </div>
              </div>
              {meta?.readmeSnippet && <div className="folder-preview-readme"><strong>文档摘要</strong><pre>{meta.readmeSnippet}</pre></div>}
            </>;
          })()}
        </aside>
      </div>
      <footer className="modal-footer folder-modal-footer">
        <button type="button" className="primary" disabled={folderBrowserOnly || !(folderPreview ?? directory)} onClick={() => { const chosen = folderPreview ?? directory; if (chosen && !folderBrowserOnly) void chooseWorkspace(chosen.path); }}><Icon name="folder" size={15} />打开这个目录</button>
        <code title={folderBrowserOnly ? '仅浏览器本地预览，请在上方输入主机绝对路径' : (folderPreview ?? directory)?.path}>{folderBrowserOnly ? `${folderPreview?.path}（仅本地预览，请上方定位主机路径）` : (folderPreview ?? directory)?.path}</code>
        <button type="button" className="secondary" onClick={() => setModal(null)}>取消</button>
      </footer>
    </Modal>}
    {modal === 'trust' && trustAction && <Modal title="加载项目配置与扩展" onClose={() => { pendingSend.current = undefined;pendingOAuth.current=undefined; setModal(null); }}><p className="modal-description">此项目包含 Pi 配置或可执行扩展。选择加载范围后，Pi 会在对应目录创建运行时。</p><code className="path-box">{trustAction.workspace.cwd}</code><div className="trust-options"><button className="primary" onClick={() => void openRuntime(trustAction.workspace, trustAction.sessionRef, true)}>信任此项目并加载资源</button><button className="secondary" onClick={() => void openRuntime(trustAction.workspace, trustAction.sessionRef, false)}>仅加载用户级配置与扩展</button></div></Modal>}
    {modal === 'devices' && <Modal title="设备与远程连接" wide onClose={() => { setModal(null); setPairing(undefined); }}><div className="settings-grid"><section><span className="eyebrow">连接这台主机</span><h3>让工作跟着你走</h3><p className="modal-description">手机或其他 WebUI 打开此主机的可访问地址，输入一次性配对码。已有会话会继续在主机上运行。</p><label>新设备权限<select value={pairRole} onChange={e => setPairRole(e.target.value as 'viewer' | 'operator')}><option value="operator">操作与审批</option><option value="viewer">仅查看</option></select></label><button className="primary" onClick={() => void client.devices.pair(pairRole === 'viewer' ? ['read'] : ['read', 'operate', 'approve']).then(setPairing).catch(fail)}><Icon name="phone" size={16} />生成配对码</button>{pairing && <div className="pairing-code"><small>单次有效 · {new Date(pairing.expiresAt).toLocaleTimeString()} 前使用</small><code>{pairing.code}</code><button className="text-button" onClick={() => void navigator.clipboard.writeText(pairing.code).then(() => setNotice('配对码已复制'))}><Icon name="copy" size={14} />复制</button></div>}<div className="connection-note"><Icon name="globe" size={17} /><p>本机地址：<code>{location.origin}</code><br />外部访问需要主机监听对应网络接口，并配置 HTTPS 或私人加密网络。启动参数见 README。</p></div></section><section><span className="eyebrow">已授权设备</span><h3>管理连接权限</h3><div className="device-list">{devices.map(device => <div key={device.id}><span className="device-icon"><Icon name={/手机|Mobile/i.test(device.name) ? 'phone' : 'globe'} size={20} /></span><span><strong>{device.name}{device.id === host.device.id ? '（当前）' : ''}</strong><small>{device.scopes.includes('admin') ? '管理员' : device.scopes.includes('operate') ? '操作与审批' : '仅查看'} · {new Date(device.lastSeen).toLocaleDateString()}</small></span>{device.id !== host.device.id && <button className="text-button danger" onClick={() => void client.devices.revoke(device.id).then(() => client.devices.list()).then(setDevices).catch(fail)}>撤销</button>}</div>)}</div><button className="text-button" onClick={() => void client.devices.list().then(setDevices).catch(fail)}><Icon name="refresh" size={14} />刷新设备</button></section></div></Modal>}
    {file && fileModalOpen && <Modal title={folderName(file.path)} wide className="file-preview-modal" onClose={() => setFileModalOpen(false)}><FilePreview file={file} fileDiff={fileDiff} diffLoading={fileDiffLoading} gitAvailable={workspaceDiff?.gitAvailable} initialMode={filePreviewMode} canOperate={can('operate')} onRefreshDiff={path => void refreshFileDiff(path)} onReference={path => { setFileModalOpen(false); navigate('chat', () => { setDraft(previous => previous + (previous ? '\n\n' : '') + '参考项目文件：' + path + '\n'); setTimeout(() => input.current?.focus(), 0); }); }} /></Modal>}
    {expandedNotice && <Modal title={expandedNotice.title} wide onClose={() => setExpandedNotice(undefined)}><pre className="extension-output-pre">{expandedNotice.message}</pre><footer className="modal-footer"><button type="button" className="secondary" onClick={() => void navigator.clipboard.writeText(expandedNotice.message).then(() => setNotice('已复制到剪贴板'))}><Icon name="copy" size={14} />复制内容</button><button type="button" className="primary" onClick={() => setExpandedNotice(undefined)}>关闭</button></footer></Modal>}
  </div>;
}
