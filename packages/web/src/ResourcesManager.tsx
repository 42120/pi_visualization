import {useEffect, useRef, useState} from 'react';
import type {ManagedResource, ResourceCatalog, ResourceDocument, ResourceVersion, RuntimeSnapshot, WorkbenchClient, Workspace} from '@pi-webui/sdk';
import Icon from './Icon';
import {Markdown} from './Transcript';

type Props = {client: WorkbenchClient; workspace: Workspace; snapshot?: RuntimeSnapshot; refreshKey?: number; onDirtyChange: (dirty: boolean) => void; onUseSkill?: (name:string)=>void; onResourcesChanged?: ()=>void};
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const versionDate = (value: string) => new Date(value).toLocaleString();

export function UnsavedChangesDialog({onKeep, onDiscard}: {onKeep: () => void; onDiscard: () => void}) {
  const keep = useRef<HTMLButtonElement>(null);
  const discard = useRef<HTMLButtonElement>(null);
  useEffect(() => {const previous = document.activeElement as HTMLElement; keep.current?.focus(); return () => previous?.focus();}, []);
  return <div className="resource-confirm-backdrop" onKeyDown={event => {
    if (event.key === 'Escape') {event.preventDefault(); event.stopPropagation(); onKeep();}
    if (event.key === 'Tab') {event.preventDefault(); event.stopPropagation(); (document.activeElement === keep.current ? discard : keep).current?.focus();}
  }}><section role="alertdialog" aria-modal="true" aria-labelledby="resource-unsaved-title" aria-describedby="resource-unsaved-description" className="resource-confirm"><Icon name="file" size={24} /><h3 id="resource-unsaved-title">保留未保存的修改？</h3><p id="resource-unsaved-description">当前文件有未保存的内容。你可以返回继续编辑，或放弃修改后继续操作。</p><div><button ref={discard} className="secondary" onClick={onDiscard}>放弃修改</button><button ref={keep} className="primary" onClick={onKeep}>继续编辑</button></div></section></div>;
}

export default function ResourcesManager({client, workspace, snapshot, refreshKey, onDirtyChange, onUseSkill, onResourcesChanged}: Props) {
  const [catalog, setCatalog] = useState<ResourceCatalog>();
  const [kind, setKind] = useState<'skill' | 'instruction'>('skill');
  const [source, setSource] = useState('');
  const [query, setQuery] = useState('');
  const [document, setDocument] = useState<ResourceDocument>();
  const [selected, setSelected] = useState('');
  const [content, setContent] = useState('');
  const [view, setView] = useState<'edit' | 'preview'>('edit');
  const [versions, setVersions] = useState<ResourceVersion[]>([]);
  const [versionId, setVersionId] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [creating, setCreating] = useState(false);
  const [createSource, setCreateSource] = useState('');
  const [name, setName] = useState('');
  const [discardDecision, setDiscardDecision] = useState<((accept: boolean) => void)>();
  const request = useRef(0);
  const dirty = Boolean(document && content !== document.content);
  const active = snapshot?.cwd === workspace.cwd ? snapshot : undefined;
  const runtimeId = active?.status !== 'error' ? active?.id : undefined;
  const resource = [...(catalog?.skills ?? []), ...(catalog?.instructions ?? [])].find(r => r.id === selected) ?? document?.resource;
  const sourceInfo = catalog?.sources.find(s => s.id === resource?.sourceId);
  const entries = (kind === 'skill' ? catalog?.skills ?? [] : catalog?.instructions ?? []).filter(r => (!source || r.sourceId === source) && (!query || (r.name + ' ' + r.description + ' ' + r.path).toLowerCase().includes(query.toLowerCase())));
  const sources = catalog?.sources.filter(s => kind === 'instruction' || s.canCreateSkill || catalog.skills.some(r => r.sourceId === s.id)) ?? [];

  useEffect(() => {onDirtyChange(dirty); return () => onDirtyChange(false);}, [dirty, onDirtyChange]);
  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {if (dirty) {event.preventDefault(); event.returnValue = '';}};
    window.addEventListener('beforeunload', handler); return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);
  useEffect(() => {
    let live = true;
    setLoading(true); setError('');
    void client.resources.list(workspace.id, runtimeId).then(next => {if (live) setCatalog(next);}).catch(e => {if (live) setError(message(e));}).finally(() => {if (live) setLoading(false);});
    return () => {live = false; request.current++;};
  }, [client, workspace.id, runtimeId, refreshKey]);

  function discard(): Promise<boolean> {return dirty ? new Promise(resolve => setDiscardDecision(() => resolve)) : Promise.resolve(true);}
  function decideDiscard(accept: boolean) {discardDecision?.(accept); setDiscardDecision(undefined);}
  async function refresh() {const next = await client.resources.list(workspace.id, runtimeId); setCatalog(next); onResourcesChanged?.(); return next;}
  async function run(work: () => Promise<void>) {
    setBusy(true); setError(''); setNotice('');
    try {await work();} catch (e) {setError(message(e));} finally {setBusy(false);}
  }
  async function open(item: ManagedResource, force = false) {
    if (!force && !await discard()) return;
    const sequence = ++request.current;
    setSelected(item.id); setDocument(undefined); setContent(''); setVersions([]); setVersionId(''); setView('edit');
    await run(async () => {
      const next = await client.resources.read(workspace.id, item.id);
      if (sequence !== request.current) return;
      setDocument(next); setContent(next.content);
      setVersions(await client.resources.versions(workspace.id, item.id));
    });
  }
  async function changeKind(next: typeof kind) {
    if (next === kind || !await discard()) return;
    request.current++; setKind(next); setSource(''); setSelected(''); setDocument(undefined); setContent(''); setError(''); setCreating(false);
  }
  async function save() {
    if (!document) return;
    await run(async () => {
      const next = await client.resources.save(workspace.id, document.resource.id, content, document.revision);
      setDocument(next); setContent(next.content); await refresh();
      setVersions(await client.resources.versions(workspace.id, next.resource.id));
      setNotice('已保存。新会话会读取此文件；当前会话可在空闲时重载。');
    });
  }
  async function toggle() {
    if (!resource) return;
    await run(async () => {
      await client.resources.setEnabled(workspace.id, resource.id, !resource.enabled); await refresh();
      setNotice(resource.enabled ? '已停用注册，文件仍保留。新会话或重载后生效。' : '已启用注册，新会话或重载后生效。');
    });
  }
  async function create() {
    if (!await discard()) return;
    await run(async () => {
      const next = await client.resources.createSkill(workspace.id, createSource, name);
      setDocument(next); setContent(next.content); setSelected(next.resource.id); setSource(''); setQuery(''); setView('edit'); setVersions([]); setCreating(false); setName(''); await refresh();
      setNotice('Skill 已创建，可编辑说明和触发条件。');
    });
  }
  async function restore() {
    if (!document || !versionId || !await discard()) return;
    await run(async () => {
      const next = await client.resources.restore(workspace.id, document.resource.id, versionId, document.revision);
      setDocument(next); setContent(next.content); setVersionId(''); await refresh(); setVersions(await client.resources.versions(workspace.id, next.resource.id));
      setNotice('已恢复此版本，恢复前的内容也已备份。');
    });
  }
  async function reload() {
    if (!runtimeId || !await discard()) return;
    await run(async () => {
      await client.sessions.command(runtimeId, 'reload'); await refresh();
      if (resource) {const next = await client.resources.read(workspace.id, resource.id); setDocument(next); setContent(next.content);}
      setNotice('当前会话已通过 Pi 原生 SDK 重载资源。');
    });
  }
  const badge = (item: ManagedResource) => !item.exists ? '可创建' : item.kind === 'skill' && !item.enabled ? '已停用' : item.loaded ? '会话已加载' : item.requiresTrust ? '项目需信任' : !item.native ? '引用生效' : item.loaded === false ? '未加载' : '原生资源';

  return <div className="resource-manager">
    <div className="resource-intro"><div><p>与 CLI 共用文件，按工作目录加载。</p><code>{workspace.cwd}</code></div><button className="secondary" disabled={busy || !runtimeId || active?.streaming || active?.status === 'starting'} onClick={() => void reload()} title={runtimeId ? '重新读取当前会话的 Skills、扩展和指令' : '启动会话后可重载'}><Icon name="refresh" size={14} />重载当前会话</button></div>
    <div className="resource-topline"><div className="resource-tabs" role="tablist" aria-label="资源类型"><button role="tab" aria-selected={kind === 'skill'} disabled={busy} onClick={() => changeKind('skill')}>Skills <span>{catalog?.skills.length ?? '—'}</span></button><button role="tab" aria-selected={kind === 'instruction'} disabled={busy} onClick={() => changeKind('instruction')}>指令文件 <span>{catalog?.instructions.filter(r => r.exists).length ?? '—'}</span></button></div><button className={`icon-button ${loading?'is-spinning':''}`} aria-label="刷新资源列表" aria-busy={loading||undefined} disabled={busy || loading} onClick={() => void run(async () => {await refresh();})}><Icon name="refresh" size={16} /></button>{kind === 'skill' && <button className="primary small" disabled={busy || !catalog} onClick={() => {setCreating(!creating); setCreateSource(catalog?.sources.find(s => s.canCreateSkill && s.exists)?.id ?? '');}}><Icon name="plus" size={14} />新建 Skill</button>}</div>
    {creating && <form className="resource-create" onSubmit={e => {e.preventDefault(); void create();}}><label>保存位置<select aria-label="新 Skill 保存位置" value={createSource} onChange={e => setCreateSource(e.target.value)}>{catalog?.sources.filter(s => s.canCreateSkill).map(s => <option key={s.id} value={s.id}>{s.label} · {s.path}</option>)}</select></label><label>名称<input aria-label="新 Skill 名称" required pattern="[a-z0-9]+(-[a-z0-9]+)*" maxLength={64} value={name} onChange={e => setName(e.target.value)} placeholder="例如 code-review" /></label><button className="primary" disabled={busy || !name || !createSource}>创建</button><button className="text-button" type="button" onClick={() => setCreating(false)}>取消</button></form>}
    {error && <div className="resource-feedback error" role="alert"><Icon name="warning" size={15} /><span>{error}</span>{resource && <button disabled={busy} onClick={() => void open(resource)}>重新读取文件</button>}</div>}
    {notice && <div className="resource-feedback" role="status"><Icon name="check" size={15} /><span>{notice}</span></div>}
    <div className={`resource-columns ${selected ? 'has-selection' : ''}`}>
      <aside className="resource-browser"><div className="resource-filters"><div className="resource-search"><Icon name="search" size={15} /><input aria-label="搜索资源" placeholder={kind === 'skill' ? '搜索 Skills' : '搜索指令或路径'} value={query} onChange={e => setQuery(e.target.value)} /></div><select aria-label="按资源来源筛选" value={source} onChange={e => setSource(e.target.value)}><option value="">所有来源</option>{sources.map(s => <option key={s.id} value={s.id}>{s.label}{!s.exists ? ' · 尚未创建' : ''}</option>)}</select></div>
        <div className="resource-list" aria-label={kind === 'skill' ? 'Skills 列表' : '指令文件列表'}>{loading && !catalog ? <div className="resource-placeholder"><span className="spinner" /><p>读取资源目录…</p></div> : entries.length ? entries.map(item => <button className={`resource-item ${selected === item.id ? 'selected' : ''} ${!item.exists ? 'missing' : ''}`} key={item.id} disabled={busy} onClick={() => void open(item)}><span className="resource-item-head"><Icon name={kind === 'skill' ? 'code' : 'file'} size={15} /><strong>{item.name}</strong><small>{badge(item)}</small></span><p>{item.description || '缺少说明，可打开修复'}</p><span className="resource-item-source">{catalog?.sources.find(s => s.id === item.sourceId)?.label}{!item.writable ? ' · 只读' : ''}</span></button>) : <div className="resource-placeholder"><Icon name="code" size={28} /><p>{query ? '没有匹配的资源' : '此来源暂无 Skills'}</p><small>可新建 SKILL.md，或把已有 Skill 放入 Skills 目录。</small></div>}</div>
        <details className="resource-source-details"><summary>默认资源位置</summary>{catalog?.sources.filter(s => s.scope !== 'package').map(s => <p key={s.id}><span>{s.label}{!s.exists ? '（不存在）' : ''}</span><code>{s.path}</code></p>)}</details>
      </aside>
      <section className="resource-detail" aria-label="资源编辑器">{resource ? <><header className="resource-detail-header"><div><button className="resource-back text-button" disabled={busy} onClick={() => {void discard().then(accepted => {if (accepted) {setSelected(''); setDocument(undefined); setContent('');}});}}>返回列表</button><h3>{resource.name}{dirty && <span className="resource-unsaved">未保存</span>}</h3><span>{sourceInfo?.label} · {sourceInfo?.scope === 'project' ? '当前项目' : sourceInfo?.scope === 'package' ? '包资源' : '所有工作区'}</span></div>{resource.kind === 'skill' && <button className={`resource-toggle ${resource.enabled ? 'enabled' : ''}`} role="switch" aria-checked={resource.enabled} aria-label="启用此 Skill" disabled={busy || !resource.writable || sourceInfo?.scope === 'package'} onClick={() => void toggle()}><i />{resource.enabled ? '已启用' : '已停用'}</button>}</header><code className="resource-path">{resource.path}</code><p className="resource-description">{resource.description}</p>{resource.diagnostics.length > 0 && <div className="resource-problems">{resource.diagnostics.map((text, i) => <p key={i}>{text}</p>)}</div>}
        {resource.kind==='skill'&&onUseSkill&&<button className="resource-use-skill secondary small" disabled={busy||!resource.enabled||!resource.exists} onClick={()=>onUseSkill(resource.name)}><Icon name="spark" size={14}/>用于对话</button>}
        {!resource.native && <p className="resource-scope-note">此位置的文件不会自动替换 Pi 系统提示，由 AGENTS 或扩展引用时生效。</p>}
        {resource.requiresTrust && <p className="resource-scope-note">启动会话时信任项目后，Pi 才会加载该项目 Skill。</p>}
        {document ? <><div className="resource-editor-toolbar"><div className="resource-view-tabs"><button className={view === 'edit' ? 'active' : ''} onClick={() => setView('edit')}>源码</button><button className={view === 'preview' ? 'active' : ''} onClick={() => setView('preview')}>预览</button></div><span>{!resource.writable ? '只读' : !resource.exists ? '保存后创建文件' : `${new TextEncoder().encode(content).length.toLocaleString()} 字节`}</span></div>{view === 'edit' ? <textarea className="resource-editor" aria-label="资源 Markdown 内容" spellCheck={false} readOnly={!resource.writable || busy} value={content} onChange={e => setContent(e.target.value)} placeholder={resource.kind === 'instruction' ? '# 添加工作约定或系统指令\n' : '添加 Skill 内容…'} /> : <div className="resource-preview"><Markdown text={content || '*文件尚未创建。*'} /></div>}<div className="resource-save-row"><button className="text-button" disabled={busy} onClick={() => void open(resource)}><Icon name="refresh" size={13} />重新读取</button><span>覆盖前自动备份</span><button className="primary" disabled={busy || !resource.writable || !dirty && resource.exists} onClick={() => void save()}>{busy ? '处理中…' : resource.exists ? '保存修改' : '创建文件'}</button></div>{versions.length > 0 && <div className="resource-versions"><Icon name="clock" size={14} /><select aria-label="历史备份版本" value={versionId} onChange={e => setVersionId(e.target.value)}><option value="">历史备份（{versions.length}）</option>{versions.map(v => <option key={v.id} value={v.id}>{versionDate(v.createdAt)}</option>)}</select><button className="secondary small" disabled={busy || !versionId || !resource.writable} onClick={() => void restore()}>恢复此版本</button></div>}</> : <div className="resource-placeholder">{busy ? <span className="spinner" /> : <p>无法读取此资源，请检查上方提示。</p>}</div>}</> : <div className="resource-placeholder resource-start"><span className="resource-start-icon"><Icon name={kind === 'skill' ? 'code' : 'file'} size={28} /></span><h3>{kind === 'skill' ? '管理你的 Skills' : '编辑工作约定与系统指令'}</h3><p>从左侧选择文件，查看来源和内容。<br />用户资源与 CLI 共用，项目资源跟随工作目录。</p><small>文件保存在主机，无需启动模型会话。</small></div>}</section>
    </div>
    {Boolean(catalog?.diagnostics.length) && <details className="resource-diagnostics"><summary>{catalog?.diagnostics.length} 条资源加载提示</summary>{catalog?.diagnostics.map((text, i) => <p key={i}>{text}</p>)}</details>}
    {discardDecision && <UnsavedChangesDialog onKeep={() => decideDiscard(false)} onDiscard={() => decideDiscard(true)} />}
  </div>;
}
