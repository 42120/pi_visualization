import { useState } from 'react';
import type { TreeNode } from '@pi-webui/sdk';
import Icon from './Icon';

type ForkPosition = 'at' | 'before';

const labels: Record<string, string> = {
  user: '你',
  assistant: 'Pi',
  system: '系统',
  custom_message: '扩展',
  compaction: '压缩',
  branch_summary: '分支摘要',
};

function isVisible(node: TreeNode) {
  if (node.type === 'message') return node.role === 'user' || node.role === 'assistant' || node.role === 'system';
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
 * Branch management over the native session tree. Every entry stays in the
 * JSONL; switching only moves the active leaf and forking copies a branch to a
 * new session, so the old path remains recoverable.
 */
export default function BranchPanel({ tree, leafId, streaming, canAct, onNavigate, onFork }: {
  tree: TreeNode[];
  leafId: string | null;
  streaming: boolean;
  canAct: boolean;
  onNavigate: (entryId: string) => void;
  onFork: (entryId: string, position: ForkPosition) => void;
}) {
  const [forkConfirm, setForkConfirm] = useState<string>();
  const byId = new Map(tree.map(node => [node.id, node]));
  const nearestVisible = (id: string | null): string | null => {
    let current = id;
    const seen = new Set<string>();
    while (current && !seen.has(current)) {
      seen.add(current);
      const node = byId.get(current);
      if (!node) return null;
      if (isVisible(node)) return current;
      current = node.parentId;
    }
    return null;
  };
  const activePath = new Set<string>();
  let cursor = leafId;
  const walked = new Set<string>();
  while (cursor && !walked.has(cursor)) {
    walked.add(cursor);
    activePath.add(cursor);
    cursor = byId.get(cursor)?.parentId ?? null;
  }
  const currentVisible = nearestVisible(leafId);
  const children = new Map<string | null, TreeNode[]>();
  for (const node of tree.filter(isVisible)) {
    const parent = nearestVisible(node.parentId);
    const list = children.get(parent) ?? [];
    list.push(node);
    children.set(parent, list);
  }
  const rows: { node: TreeNode; depth: number }[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const node of children.get(parent) ?? []) {
      rows.push({ node, depth });
      walk(node.id, depth + 1);
    }
  };
  walk(null, 0);

  return <div className="branch-panel">
    <div className="branch-note">
      <Icon name="branch" size={13} />
      <span>{streaming ? '任务执行中，完成后可管理分支' : canAct ? '高亮为当前路径，旧分支会保留' : '打开会话后可切换分支'}</span>
    </div>
    <div className="branch-tree">
      {rows.map(({ node, depth }) => {
        const active = activePath.has(node.id);
        const current = node.id === currentVisible;
        const text = node.text === 'Context compacted' ? '上下文检查点' : node.text || '（空）';
        return <div className={`branch-node ${active ? 'active' : 'off-path'} ${current ? 'current' : ''}`} style={{ paddingLeft: `${9 + depth * 14}px` }} key={node.id}>
          <div className="branch-node-head">
            <span className={`branch-role ${node.role ?? node.type}`}>{labelOf(node)}</span>
            {node.timestamp && <span className="branch-time">{timeOf(node.timestamp)}</span>}
            {current && <span className="branch-current">当前</span>}
          </div>
          <p title={text}>{text}</p>
          {canAct && !streaming && <div className="branch-actions">
            {forkConfirm === node.id ? <span className="branch-confirm">从该节点创建新会话？原会话保留。<button onClick={() => { setForkConfirm(undefined); onFork(node.id, node.role === 'user' ? 'before' : 'at'); }}>确认</button><button onClick={() => setForkConfirm(undefined)}>取消</button></span> : <>
              <button title={node.role === 'user' ? '回到发送该消息之前' : '切换到此分支'} onClick={() => onNavigate(node.id)}>{node.role === 'user' ? '回到此前' : '切换'}</button>
              <button title="从该节点创建新的会话分支，原会话保留" onClick={() => setForkConfirm(node.id)}>分叉</button>
            </>}
          </div>}
        </div>;
      })}
      {!rows.length && <p className="empty-detail">打开会话后查看原生分支记录。</p>}
    </div>
  </div>;
}
