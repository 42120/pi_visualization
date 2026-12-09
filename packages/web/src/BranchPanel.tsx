import { useEffect, useMemo, useRef, useState } from 'react';
import type { TreeNode } from '@pi-webui/sdk';
import Icon from './Icon';

type ForkPosition = 'at' | 'before';
type TreeFilter = 'no-tools' | 'default' | 'user-only' | 'labeled-only';

const labels: Record<string, string> = {
  user: '你',
  assistant: 'Pi',
  system: '系统',
  custom_message: '扩展',
  compaction: '压缩',
  branch_summary: '分支摘要',
};

function isVisible(node: TreeNode, filter: TreeFilter = 'no-tools') {
  if (filter === 'labeled-only') return Boolean(node.label);
  if (filter === 'user-only') return node.type === 'message' && node.role === 'user';
  if (node.type === 'message') {
    if (filter === 'no-tools') return node.role === 'user' || node.role === 'assistant' || node.role === 'system';
    return node.role === 'user' || node.role === 'assistant' || node.role === 'system' || node.role === 'bashExecution';
  }
  return node.type === 'custom_message' || node.type === 'compaction' || node.type === 'branch_summary';
}
function labelOf(node: TreeNode) {
  return labels[node.role ?? ''] ?? labels[node.type] ?? node.role ?? node.type;
}
function timeOf(timestamp?: string) {
  if (!timestamp) return '';
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/**
 * Branch management aligned with Pi's native TreeSelector: prioritizes the
 * active branch, keeps single-child chains flat (indenting only at branch
 * points), and opens directly at the end of the current branch.
 */
export default function BranchPanel({ tree, leafId, streaming, canAct, onNavigate, onFork, onLabel }: {
  tree: TreeNode[];
  leafId: string | null;
  streaming: boolean;
  canAct: boolean;
  onNavigate: (entryId: string) => void;
  onFork: (entryId: string, position: ForkPosition) => void;
  onLabel?: (entryId: string, label?: string) => void;
}) {
  const [forkConfirm, setForkConfirm] = useState<string>();
  const [filter, setFilter] = useState<TreeFilter>('no-tools');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [labeling, setLabeling] = useState<string>();
  const [labelText, setLabelText] = useState('');
  const currentRef = useRef<HTMLDivElement>(null);

  const { rows, activePath, currentVisible, branchCount } = useMemo(() => {
    const byId = new Map(tree.map(node => [node.id, node]));
    const nearestVisible = (id: string | null): string | null => {
      let current = id;
      const seen = new Set<string>();
      while (current && !seen.has(current)) {
        seen.add(current);
        const node = byId.get(current);
        if (!node) return null;
        if (isVisible(node, filter)) return current;
        current = node.parentId;
      }
      return null;
    };
    const active = new Set<string>();
    let cursor = leafId;
    const walked = new Set<string>();
    while (cursor && !walked.has(cursor)) {
      walked.add(cursor);
      active.add(cursor);
      cursor = byId.get(cursor)?.parentId ?? null;
    }
    const currVis = nearestVisible(leafId);
    const children = new Map<string | null, TreeNode[]>();
    for (const node of tree.filter(n => isVisible(n, filter))) {
      const parent = nearestVisible(node.parentId);
      const list = children.get(parent) ?? [];
      list.push(node);
      children.set(parent, list);
    }
    // Sort siblings so the branch containing the active leaf comes first, mirroring Pi CLI.
    const containsActive = new Set<string>();
    for (const id of active) containsActive.add(id);
    for (const [parent, list] of children.entries()) {
      if (list.length > 1) {
        list.sort((a, b) => Number(containsActive.has(b.id)) - Number(containsActive.has(a.id)));
        children.set(parent, list);
      }
    }
    const flat: { node: TreeNode; depth: number; siblingCount: number }[] = [];
    let forks = 0;
    const roots = children.get(null) ?? [];
    if (roots.length > 1) forks += roots.length - 1;
    const stack: [TreeNode, number, number][] = [];
    for (let i = roots.length - 1; i >= 0; i--) stack.push([roots[i], roots.length > 1 ? 1 : 0, roots.length]);
    while (stack.length) {
      const [node, depth, siblingCount] = stack.pop()!;
      flat.push({ node, depth, siblingCount });
      const list = children.get(node.id) ?? [];
      if (list.length > 1) forks += list.length - 1;
      const nextDepth = list.length > 1 ? depth + 1 : depth;
      for (let i = list.length - 1; i >= 0; i--) stack.push([list[i], nextDepth, list.length]);
    }
    const q = query.trim().toLowerCase();
    const filtered = q ? flat.filter(({ node }) => (node.text + ' ' + (node.label ?? '') + ' ' + labelOf(node)).toLowerCase().includes(q)) : flat;
    return { rows: filtered, activePath: active, currentVisible: currVis, branchCount: forks + (flat.length ? 1 : 0) };
  }, [tree, leafId, filter, query]);

  const scrollToCurrent = () => {
    currentRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };

  useEffect(() => {
    setSelectedId(currentVisible);
    const raf = requestAnimationFrame(() => {
      currentRef.current?.scrollIntoView({ block: 'center' });
    });
    return () => cancelAnimationFrame(raf);
  }, [currentVisible, filter]);

  return <div className="branch-panel">
    <div className="branch-toolbar">
      <label className="branch-search">
        <Icon name="search" size={13} />
        <input aria-label="搜索分支节点" placeholder={`搜索节点 · 共 ${branchCount} 支`} value={query} onChange={e => setQuery(e.target.value)} />
      </label>
      {currentVisible && <button type="button" className="branch-jump-btn" title="定位到当前分支终点" onClick={scrollToCurrent}>定位当前</button>}
    </div>
    <div className="branch-filters" role="group" aria-label="分支视图筛选">
      {([['no-tools', '对话'], ['default', '全部'], ['user-only', '仅提问'], ['labeled-only', '已标记']] as const).map(([key, name]) => (
        <button key={key} type="button" className={filter === key ? 'active' : ''} onClick={() => setFilter(key)}>{name}</button>
      ))}
    </div>
    <div className="branch-tree">
      {rows.map(({ node, depth, siblingCount }) => {
        const active = activePath.has(node.id);
        const current = node.id === currentVisible;
        const selected = node.id === (selectedId ?? currentVisible);
        const text = node.text === 'Context compacted' ? '上下文检查点' : node.text === 'Branch summary' ? '分支摘要' : node.text || '（空）';
        return <div ref={current ? currentRef : undefined} className={`branch-node ${active ? 'active' : 'off-path'} ${current ? 'current' : ''} ${selected ? 'selected' : ''}`} style={{ paddingLeft: `${10 + Math.min(depth, 5) * 14}px` }} key={node.id} onClick={() => setSelectedId(node.id)}>
          <div className="branch-node-head">
            <span className={`branch-role ${node.role ?? node.type}`}>{labelOf(node)}</span>
            {siblingCount > 1 && <span className="branch-fork-pill">分支</span>}
            {node.label && <span className="branch-label-badge">{node.label}</span>}
            {node.timestamp && <span className="branch-time">{timeOf(node.timestamp)}</span>}
            {current && <span className="branch-current">当前终点</span>}
          </div>
          <p title={text}>{text}</p>
          {labeling === node.id && onLabel ? <form className="branch-label-form" onClick={e => e.stopPropagation()} onSubmit={e => { e.preventDefault(); onLabel(node.id, labelText.trim() || undefined); setLabeling(undefined); }}>
            <input autoFocus value={labelText} onChange={e => setLabelText(e.target.value)} placeholder="输入标签（留空清除）" maxLength={60} aria-label="分支节点标签" />
            <button type="submit" className="primary small">保存</button>
            <button type="button" className="secondary small" onClick={() => setLabeling(undefined)}>取消</button>
          </form> : canAct && !streaming && (selected || forkConfirm === node.id) && <div className="branch-actions" onClick={e => e.stopPropagation()}>
            {forkConfirm === node.id ? <span className="branch-confirm">从该节点创建新会话？原会话保留。<button onClick={() => { setForkConfirm(undefined); onFork(node.id, node.role === 'user' ? 'before' : 'at'); }}>确认</button><button onClick={() => setForkConfirm(undefined)}>取消</button></span> : <>
              <button title={node.role === 'user' ? '回到发送该消息之前' : '切换到此分支'} onClick={() => onNavigate(node.id)}>{node.role === 'user' ? '回到此前' : '切换至此'}</button>
              <button title="从该节点创建新的会话分支，原会话保留" onClick={() => setForkConfirm(node.id)}>分叉</button>
              {onLabel && <button title="标记或清除节点标签" onClick={() => { setLabeling(node.id); setLabelText(node.label ?? ''); }}>{node.label ? '改标' : '标记'}</button>}
            </>}
          </div>}
        </div>;
      })}
      {!rows.length && <p className="empty-detail">{query ? '没有匹配的节点。' : filter === 'labeled-only' ? '暂无已标记的节点。' : '打开会话后查看原生分支记录。'}</p>}
    </div>
  </div>;
}
