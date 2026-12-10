import { memo, useMemo, useState } from 'react';
import Icon from './Icon';

export interface DiffRow {
  kind: 'meta' | 'hunk' | 'add' | 'del' | 'context';
  oldLine?: number;
  newLine?: number;
  text: string;
}

export function looksLikeUnifiedDiff(text: string): boolean {
  if (!text || text.length > 250_000) return false;
  if (/^diff --git /m.test(text)) return true;
  if (/^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/m.test(text)) return true;
  return /^--- [^\n]+\n\+\+\+ [^\n]+/m.test(text);
}

export function parseUnifiedDiff(patch: string): DiffRow[] {
  const rows: DiffRow[] = [];
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;
  for (const line of patch.replace(/\r\n/g, '\n').split('\n')) {
    const hunk = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      inHunk = true;
      rows.push({ kind: 'hunk', text: line });
      continue;
    }
    if (
      line.startsWith('diff --git ') ||
      line.startsWith('index ') ||
      line.startsWith('new file mode ') ||
      line.startsWith('deleted file mode ') ||
      line.startsWith('rename from ') ||
      line.startsWith('rename to ') ||
      line.startsWith('similarity index ') ||
      (!inHunk && (line.startsWith('--- ') || line.startsWith('+++ ')))
    ) {
      rows.push({ kind: 'meta', text: line });
      continue;
    }
    if (inHunk && line.startsWith('+')) {
      rows.push({ kind: 'add', newLine: newLine++, text: line.slice(1) });
      continue;
    }
    if (inHunk && line.startsWith('-')) {
      rows.push({ kind: 'del', oldLine: oldLine++, text: line.slice(1) });
      continue;
    }
    if (inHunk && line.startsWith('\\ No newline')) {
      rows.push({ kind: 'meta', text: line });
      continue;
    }
    if (inHunk) {
      rows.push({
        kind: 'context',
        oldLine: oldLine++,
        newLine: newLine++,
        text: line.startsWith(' ') ? line.slice(1) : line,
      });
    } else if (line.trim()) {
      rows.push({ kind: 'meta', text: line });
    }
  }
  return rows;
}

type DiffOp = { kind: 'context' | 'del' | 'add'; text: string };

function diffLines(oldText: string, newText: string): DiffOp[] {
  const a = oldText.replace(/\r\n/g, '\n').split('\n');
  const b = newText.replace(/\r\n/g, '\n').split('\n');
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < a.length - prefix && suffix < b.length - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix++;

  const ops: DiffOp[] = [];
  for (let i = 0; i < prefix; i++) ops.push({ kind: 'context', text: a[i] });

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);

  if (midA.length * midB.length <= 160_000) {
    const m = midA.length;
    const n = midB.length;
    const dp = new Int32Array((m + 1) * (n + 1));
    const cols = n + 1;
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        dp[i * cols + j] =
          midA[i] === midB[j]
            ? dp[(i + 1) * cols + (j + 1)] + 1
            : Math.max(dp[(i + 1) * cols + j], dp[i * cols + (j + 1)]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        ops.push({ kind: 'context', text: midA[i] });
        i++;
        j++;
      } else if (dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)]) {
        ops.push({ kind: 'del', text: midA[i++] });
      } else {
        ops.push({ kind: 'add', text: midB[j++] });
      }
    }
    while (i < m) ops.push({ kind: 'del', text: midA[i++] });
    while (j < n) ops.push({ kind: 'add', text: midB[j++] });
  } else {
    for (const line of midA) ops.push({ kind: 'del', text: line });
    for (const line of midB) ops.push({ kind: 'add', text: line });
  }

  for (let i = a.length - suffix; i < a.length; i++) ops.push({ kind: 'context', text: a[i] });
  return ops;
}

export function buildUnifiedPatch(oldText: string, newText: string, label?: string): string {
  const ops = diffLines(oldText, newText);
  const changed = ops.map((op, idx) => (op.kind !== 'context' ? idx : -1)).filter(idx => idx >= 0);
  const out: string[] = [];
  if (label) out.push(`--- a/${label}`, `+++ b/${label}`);
  if (!changed.length) return out.join('\n');

  const ctx = 3;
  const groups: Array<[number, number]> = [];
  for (const idx of changed) {
    const start = Math.max(0, idx - ctx);
    const end = Math.min(ops.length - 1, idx + ctx);
    const last = groups.at(-1);
    if (last && start <= last[1] + 1) last[1] = Math.max(last[1], end);
    else groups.push([start, end]);
  }

  const oldPosBefore = new Int32Array(ops.length + 1);
  const newPosBefore = new Int32Array(ops.length + 1);
  for (let i = 0; i < ops.length; i++) {
    oldPosBefore[i + 1] = oldPosBefore[i] + (ops[i].kind === 'add' ? 0 : 1);
    newPosBefore[i + 1] = newPosBefore[i] + (ops[i].kind === 'del' ? 0 : 1);
  }

  for (const [start, end] of groups) {
    const oldStart = oldPosBefore[start] + 1;
    const newStart = newPosBefore[start] + 1;
    const slice = ops.slice(start, end + 1);
    const oldCount = slice.filter(o => o.kind !== 'add').length;
    const newCount = slice.filter(o => o.kind !== 'del').length;
    out.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);
    for (const op of slice) {
      out.push((op.kind === 'add' ? '+' : op.kind === 'del' ? '-' : ' ') + op.text);
    }
  }
  return out.join('\n');
}

export function extractToolEditPatch(toolName: string, args: unknown): string | undefined {
  if (!args || typeof args !== 'object') return undefined;
  const record = args as Record<string, unknown>;
  const path = typeof record.path === 'string' ? record.path : undefined;
  if (toolName === 'edit' || typeof record.oldText === 'string' || Array.isArray(record.edits)) {
    const patches: string[] = [];
    if (typeof record.oldText === 'string' && typeof record.newText === 'string') {
      patches.push(buildUnifiedPatch(record.oldText, record.newText, path));
    }
    if (Array.isArray(record.edits)) {
      for (const item of record.edits) {
        if (item && typeof item === 'object') {
          const e = item as Record<string, unknown>;
          if (typeof e.oldText === 'string' && typeof e.newText === 'string') {
            patches.push(buildUnifiedPatch(e.oldText, e.newText, patches.length === 0 ? path : undefined));
          }
        }
      }
    }
    const joined = patches.filter(Boolean).join('\n');
    return joined || undefined;
  }
  if (toolName === 'write' && typeof record.content === 'string') {
    const lines = record.content.replace(/\r\n/g, '\n').split('\n').slice(0, 400);
    return [
      path ? `+++ b/${path}` : '+++ write',
      `@@ -0,0 +1,${lines.length} @@`,
      ...lines.map(l => '+' + l),
    ].join('\n');
  }
  return undefined;
}

export const DiffViewer = memo(function DiffViewer({
  patch,
  title,
  additions,
  deletions,
  compact = false,
  showMeta = false,
}: {
  patch: string;
  title?: string;
  additions?: number;
  deletions?: number;
  compact?: boolean;
  showMeta?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(!compact);
  const rows = useMemo(() => parseUnifiedDiff(patch), [patch]);
  const stats = useMemo(() => {
    let add = 0;
    let del = 0;
    for (const row of rows) {
      if (row.kind === 'add') add++;
      else if (row.kind === 'del') del++;
    }
    return { add: additions ?? add, del: deletions ?? del };
  }, [rows, additions, deletions]);

  const visibleRows = useMemo(
    () => (showMeta ? rows : rows.filter(r => r.kind !== 'meta')),
    [rows, showMeta]
  );
  const truncatedRows = !expanded && visibleRows.length > 60 ? visibleRows.slice(0, 60) : visibleRows;

  if (!patch.trim()) {
    return <div className="diff-empty">无文本差异内容。</div>;
  }

  return (
    <div className={`diff-viewer ${compact ? 'is-compact' : ''}`}>
      <div className="diff-viewer-head">
        <div className="diff-viewer-title">
          {title ? <code>{title}</code> : <span>变更详情</span>}
          <span className="diff-stat-add">+{stats.add}</span>
          <span className="diff-stat-del">-{stats.del}</span>
        </div>
        <button
          type="button"
          className="diff-copy-btn"
          onClick={() => {
            void navigator.clipboard.writeText(patch).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1600);
            });
          }}
        >
          <Icon name={copied ? 'check' : 'copy'} size={12} />
          {copied ? '已复制' : '复制 Diff'}
        </button>
      </div>
      <div className="diff-table-wrap">
        <table className="diff-table">
          <tbody>
            {truncatedRows.map((row, idx) => (
              <tr key={idx} className={`diff-row diff-${row.kind}`}>
                <td className="diff-ln">{row.oldLine ?? ''}</td>
                <td className="diff-ln">{row.newLine ?? ''}</td>
                <td className="diff-sign">
                  {row.kind === 'add' ? '+' : row.kind === 'del' ? '-' : row.kind === 'hunk' ? '@@' : ''}
                </td>
                <td className="diff-code">
                  <pre>{row.text || ' '}</pre>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!expanded && visibleRows.length > 60 && (
        <button type="button" className="diff-expand-btn" onClick={() => setExpanded(true)}>
          展开剩余 {visibleRows.length - 60} 行变更
        </button>
      )}
    </div>
  );
});
