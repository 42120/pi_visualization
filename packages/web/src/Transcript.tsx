import { memo, useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { TranscriptMessage, ContentBlock } from '@pi-webui/sdk';
import Icon from './Icon';
import { formatTokens } from './format';
import { DiffViewer, extractToolEditPatch, looksLikeUnifiedDiff } from './DiffViewer';

const markdownComponents = {
  a: ({ children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props} target="_blank" rel="noreferrer noopener">{children}</a>,
  pre: ({ children }: React.HTMLAttributes<HTMLPreElement>) => <div className="code-block"><div className="code-bar"><span>代码</span><button title="复制代码" onClick={event => { const text = event.currentTarget.parentElement?.nextElementSibling?.textContent; if (text) void navigator.clipboard.writeText(text); }}><Icon name="copy" size={13} />复制</button></div><pre>{children}</pre></div>,
};

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>{text}</ReactMarkdown>;
});

function Block({ block }: { block: ContentBlock }) {
  if (block.type === 'text') return <Markdown text={block.text ?? ''} />;
  if (block.type === 'thinking') return <details className="thinking"><summary><span className="thinking-dot" />思考过程</summary><div><Markdown text={block.thinking ?? ''} /></div></details>;
  if (block.type === 'image' && block.data) return <img className="message-image" src={`data:${block.mimeType};base64,${block.data}`} alt="会话附件" />;
  if (block.type === 'toolCall') return <details className="tool-call"><summary><Icon name="terminal" size={15} /><strong>{block.name}</strong><span>工具调用</span><Icon name="down" size={13} /></summary><pre>{JSON.stringify(block.arguments, null, 2)}</pre></details>;
  return <details className="tool-call"><summary>{block.type}</summary><pre>{JSON.stringify(block, null, 2)}</pre></details>;
}

type ToolCallItem = { block: ContentBlock; result?: TranscriptMessage };
type AgentLoop = { message: TranscriptMessage; calls: ToolCallItem[] };

// One-line summary of the arguments; the full JSON stays in the expanded row.
function argumentsPreview(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'object') return String(value).replace(/\s+/g, ' ').trim();
  return Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== null && item !== undefined)
    .map(([key, item]) => `${key}=${typeof item === 'string' ? item : JSON.stringify(item)}`)
    .join(' · ')
    .replace(/\s+/g, ' ')
    .trim();
}
function callsOf(message: TranscriptMessage, results: Map<string, TranscriptMessage>): ToolCallItem[] {
  if (!Array.isArray(message.content)) return [];
  return message.content.filter(block => block.type === 'toolCall').map(block => ({ block, result: block.id ? results.get(String(block.id)) : undefined }));
}
// The newest assistant text, reasoning, or tool output in the folded area.
// The collapsed hint keeps this line scrolled to its end so the latest output
// stays visible while a loop is running.
type LatestOutput = { text: string; prefix: string; kind: 'text' | 'thinking' | 'result' };
function latestOutput(messages: TranscriptMessage[]): LatestOutput | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message.role === 'toolResult') {
      const content = message.content;
      const text = typeof content === 'string' ? content : (content ?? []).map(block => block.text ?? '').join(' ');
      const line = text.replace(/\s+/g, ' ').trim();
      if (line) return { text: line.length > 4000 ? line.slice(-4000) : line, prefix: message.toolName ? message.toolName + ' · ' : '', kind: 'result' };
    }
    if (message.role !== 'assistant' || !Array.isArray(message.content)) continue;
    for (let j = message.content.length - 1; j >= 0; j--) {
      const block = message.content[j];
      const text = block.type === 'text' ? block.text : block.type === 'thinking' ? block.thinking : '';
      const line = text?.replace(/\s+/g, ' ').trim();
      if (line) return { text: line.length > 4000 ? line.slice(-4000) : line, prefix: '', kind: block.type === 'thinking' ? 'thinking' : 'text' };
    }
  }
  return undefined;
}
function withoutThinking(message: TranscriptMessage): { message: TranscriptMessage; empty: boolean } {
  if (typeof message.content === 'string') return { message, empty: !message.content.trim() };
  const content = message.content.filter(block => block.type !== 'thinking');
  return { message: { ...message, content }, empty: content.length === 0 };
}
function thinkingOnly(message: TranscriptMessage): TranscriptMessage | undefined {
  if (!Array.isArray(message.content)) return undefined;
  const content = message.content.filter(block => block.type === 'thinking');
  return content.length ? { ...message, content } : undefined;
}
type AssistantUsage = { input?: number; output?: number; cacheRead?: number; cacheWrite?: number; reasoning?: number; totalTokens?: number; cost?: { total?: number } };
type TaskUsage = { input: number; output: number; cacheRead: number; cacheWrite: number; total: number; cost: number; calls: number; toolCalls: number; modelMs: number; wallMs: number };
// Sum the whole task between non-tool outputs: every assistant request, tool
// call, and result in the turn. The rate uses the task wall time, including
// tool execution, so it reflects the task rather than one model response.
function taskUsage(messages: TranscriptMessage[]): TaskUsage | undefined {
  let input = 0, output = 0, cacheRead = 0, cacheWrite = 0, total = 0, cost = 0;
  let calls = 0, toolCalls = 0, modelMs = 0;
  let start: number | undefined, end: number | undefined;
  for (const message of messages) {
    const usage = message.usage as AssistantUsage | undefined;
    if (message.role === 'assistant') {
      if (usage) {
        input += usage.input ?? 0;
        output += usage.output ?? 0;
        cacheRead += usage.cacheRead ?? 0;
        cacheWrite += usage.cacheWrite ?? 0;
        total += usage.totalTokens ?? (usage.input ?? 0) + (usage.output ?? 0) + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0);
        cost += usage.cost?.total ?? 0;
        calls++;
      }
      if (Array.isArray(message.content)) toolCalls += message.content.filter(block => block.type === 'toolCall').length;
      const timestamp = typeof message.timestamp === 'number' ? message.timestamp : undefined;
      const duration = typeof message.durationMs === 'number' ? message.durationMs : undefined;
      if (timestamp !== undefined) {
        start = start === undefined ? timestamp : Math.min(start, timestamp);
        end = end === undefined ? timestamp + (duration ?? 0) : Math.max(end, timestamp + (duration ?? 0));
      }
      if (duration !== undefined) modelMs += duration;
    } else if (message.role === 'toolResult' && usage) {
      input += usage.input ?? 0;
      output += usage.output ?? 0;
      cacheRead += usage.cacheRead ?? 0;
      cacheWrite += usage.cacheWrite ?? 0;
      total += usage.totalTokens ?? (usage.input ?? 0) + (usage.output ?? 0) + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0);
      cost += usage.cost?.total ?? 0;
      const timestamp = typeof message.timestamp === 'number' ? message.timestamp : undefined;
      if (timestamp !== undefined) end = end === undefined ? timestamp : Math.max(end, timestamp);
    }
  }
  if (!calls && !total) return undefined;
  const wallMs = start !== undefined && end !== undefined && end > start ? end - start : modelMs;
  return { input, output, cacheRead, cacheWrite, total, cost, calls, toolCalls, modelMs, wallMs };
}
const TaskUsageFooter = memo(function TaskUsageFooter({ task, canAct, regenerateEntryId, forkEntryId, onRegenerate, onFork }: {
  task: TaskUsage; canAct?: boolean; regenerateEntryId?: string; forkEntryId?: string;
  onRegenerate?: (entryId: string) => void; onFork?: (entryId: string) => void;
}) {
  const [pending, setPending] = useState<'regenerate' | 'fork' | null>(null);
  const rate = task.wallMs > 0 && task.output > 0 ? task.output / (task.wallMs / 1000) : undefined;
  const modelRate = task.modelMs > 0 && task.output > 0 ? task.output / (task.modelMs / 1000) : undefined;
  const total = task.total || task.input + task.output + task.cacheRead + task.cacheWrite;
  const parts: string[] = [];
  if (total) parts.push(formatTokens(total) + ' tokens');
  if (rate !== undefined) parts.push(rate.toFixed(1) + ' tok/s');
  if (!parts.length) return null;
  const title = [
    `本次任务：模型调用 ${task.calls} 次 · 工具调用 ${task.toolCalls} 次`,
    `输入 ${task.input} · 输出 ${task.output} · 缓存读 ${task.cacheRead} · 缓存写 ${task.cacheWrite} · 合计 ${task.total}`,
    `任务耗时 ${(task.wallMs / 1000).toFixed(2)}s · 模型耗时 ${(task.modelMs / 1000).toFixed(2)}s`,
    rate !== undefined ? `任务速率 ${rate.toFixed(1)} tok/s${modelRate !== undefined && Math.abs(modelRate - rate) > 0.1 ? ` · 模型速率 ${modelRate.toFixed(1)} tok/s` : ''}` : '',
    task.cost ? `费用：$${task.cost.toFixed(4)}` : '',
  ].filter(Boolean).join('\n');
  const canRegenerate = Boolean(canAct && regenerateEntryId && onRegenerate);
  const canFork = Boolean(canAct && forkEntryId && onFork);
  return <div className="message-usage" title={title}>
    {(canRegenerate || canFork) && <div className="message-usage-actions">
      {pending === 'regenerate' ? <span className="message-confirm">重新生成会创建新分支，原内容保留。<button type="button" onClick={() => { setPending(null); onRegenerate?.(regenerateEntryId!); }}>确认</button><button type="button" onClick={() => setPending(null)}>取消</button></span> : pending === 'fork' ? <span className="message-confirm">新分支会创建新的会话，当前会话保留。<button type="button" onClick={() => { setPending(null); onFork?.(forkEntryId!); }}>确认</button><button type="button" onClick={() => setPending(null)}>取消</button></span> : <>
        {canRegenerate && <button type="button" className="message-action" title="重新生成本次任务，保留原分支" onClick={() => setPending('regenerate')}>重新生成</button>}
        {canFork && <button type="button" className="message-action" title="从当前输出创建新的会话分支" onClick={() => setPending('fork')}>新分支</button>}
      </>}
    </div>}
    <div className="message-usage-values"><span className="message-usage-label">本次任务</span>{parts.map((part, i) => <span key={i}>{part}</span>)}</div>
  </div>;
});

function messageText(message: TranscriptMessage) {
  return typeof message.content === 'string' ? message.content : (message.content ?? []).filter(block => block.type === 'text').map(block => block.text ?? '').join('\n');
}
function ToolResultBody({ message }: { message: TranscriptMessage }) {
  const content = message.content;
  return <div className={`tool-call-result ${message.isError ? 'is-error' : ''}`}>
    {typeof content === 'string'
      ? (looksLikeUnifiedDiff(content) ? <DiffViewer patch={content} compact /> : <pre>{content}</pre>)
      : (content ?? []).map((block, i) => block.type === 'image' && block.data
        ? <img key={i} className="message-image" src={`data:${block.mimeType};base64,${block.data}`} alt="工具结果图片" />
        : (block.text && looksLikeUnifiedDiff(block.text) ? <DiffViewer key={i} patch={block.text} compact /> : <pre key={i}>{block.text ?? JSON.stringify(block, null, 2)}</pre>))}
  </div>;
}
function ToolResultDetails({ message }: { message: TranscriptMessage }) {
  const isUserBash = Boolean(message.bashCommand);
  const statusBadge = isUserBash
    ? (message.cancelled ? '已取消' : message.exitCode === 0 ? 'exit 0' : `exit ${message.exitCode ?? '?'}`)
    : (message.isError ? '执行失败' : '已完成');
  return <div className={`tool-result ${message.isError ? 'tool-error' : ''} ${isUserBash ? 'user-bash-result' : ''}`}>
    <details open={isUserBash}>
      <summary>
        <Icon name={isUserBash ? 'terminal' : message.isError ? 'warning' : 'check'} size={14} />
        <strong>{isUserBash ? `! ${message.bashCommand}` : (message.toolName ?? '工具结果')}</strong>
        {message.excludeFromContext && <span className="bash-context-badge">未写入上下文</span>}
        <span>{statusBadge}</span>
        <Icon name="down" size={13} />
      </summary>
      <div className="tool-output">
        {typeof message.content === 'string'
          ? (looksLikeUnifiedDiff(message.content) ? <DiffViewer patch={message.content} compact /> : <pre>{message.content}</pre>)
          : (message.content ?? []).map((block, i) => block.type === 'image' ? <Block key={i} block={block} /> : (block.text && looksLikeUnifiedDiff(block.text) ? <DiffViewer key={i} patch={block.text} compact /> : <pre key={i}>{block.text ?? JSON.stringify(block)}</pre>))}
        {(message.truncated || message.fullOutputError || message.fullOutputPath) && <p className="muted bash-truncation-note">{message.fullOutputError ? `输出已截断（完整输出保存失败：${message.fullOutputError}）` : message.fullOutputPath ? `输出已截断，完整日志：${message.fullOutputPath}` : '输出已截断'}</p>}
      </div>
    </details>
  </div>;
}
const ToolCallRows = memo(function ToolCallRows({ calls, streaming }: { calls: ToolCallItem[]; streaming?: boolean }) {
  return <div className="tool-call-list">
    {calls.map((call, i) => {
      const result = call.result;
      const state = result ? (result.isError ? 'error' : 'done') : streaming ? 'pending' : 'idle';
      const editPatch = extractToolEditPatch(String(call.block.name ?? ''), call.block.arguments);
      const editPath = call.block.arguments && typeof call.block.arguments === 'object' ? (call.block.arguments as Record<string, unknown>).path : undefined;
      return <details className={`tool-call-row ${result?.isError ? 'is-error' : ''}`} key={String(call.block.id ?? i)}>
        <summary>
          <i className={`tool-status ${state}`} />
          <strong>{call.block.name}</strong>
          <code title={argumentsPreview(call.block.arguments)}>{argumentsPreview(call.block.arguments)}</code>
          <span>{result ? (result.isError ? '失败' : '完成') : streaming ? '执行中' : '无结果'}</span>
          <Icon name="down" size={12} />
        </summary>
        <div className="tool-call-detail">
          {editPatch ? <>
            <span className="tool-detail-label">变更预览</span>
            <DiffViewer patch={editPatch} title={typeof editPath === 'string' ? editPath : undefined} compact />
            <details className="tool-raw-args"><summary>原始参数 JSON</summary><pre className="tool-call-args">{JSON.stringify(call.block.arguments ?? {}, null, 2)}</pre></details>
          </> : <>
            <span className="tool-detail-label">参数</span>
            <pre className="tool-call-args">{JSON.stringify(call.block.arguments ?? {}, null, 2)}</pre>
          </>}
          <span className="tool-detail-label">结果</span>
          {result ? <ToolResultBody message={result} /> : <p className="tool-call-pending">{streaming ? '等待工具返回…' : '此调用没有返回结果。'}</p>}
        </div>
      </details>;
    })}
  </div>;
});

// One agent turn's intermediate loops (thinking + tool calls + results) fold
// into a single area. The final assistant text stays outside the group.
const AgentLoops = memo(function AgentLoops({ messages, results, streaming }: { messages: TranscriptMessage[]; results: Map<string, TranscriptMessage>; streaming?: boolean }) {
  const loops: AgentLoop[] = messages.filter(message => message.role === 'assistant').map(message => ({ message, calls: callsOf(message, results) }));
  const calls = loops.flatMap(loop => loop.calls);
  const callIds = new Set(calls.map(call => call.block.id).filter(Boolean).map(String));
  const orphanResults = messages.filter(message => message.role === 'toolResult' && !(message.toolCallId && callIds.has(String(message.toolCallId))));
  const pending = [...calls].reverse().find(call => !call.result);
  const latest = latestOutput(messages);
  const action = pending ? String(pending.block.name) : streaming ? 'think.' : 'done';
  const actionClass = pending ? 'tool' : streaming ? 'thinking' : 'done';
  const hint = pending ? (argumentsPreview(pending.block.arguments) || '执行中…') : latest ? latest.prefix + latest.text : '等待输出…';
  const hasError = !pending && calls.some(call => call.result?.isError);
  const currentState = pending ? 'pending' : streaming ? 'pending' : hasError ? 'error' : calls.length ? 'done' : 'idle';
  const ticker = useRef<HTMLDivElement>(null);
  useEffect(() => { const element = ticker.current; if (element) element.scrollLeft = element.scrollWidth; }, [hint]);
  return <details className="agent-loops">
    <summary>
      <Icon name="branch" size={15} />
      <strong>思考与工具调用</strong>
      <span className="tool-call-count">{loops.length} 轮{calls.length > 0 ? ` · ${calls.length} 次` : ''}</span>
      <code className={`agent-action ${actionClass}`}>{action}</code>
      <div className="agent-ticker" ref={ticker} title={hint}><span>{hint}</span></div>
      <i className={`tool-status ${currentState}`} />
      <Icon name="down" size={13} />
    </summary>
    <div className="agent-loop-list">
      {loops.map((loop, index) => {
        const blocks = Array.isArray(loop.message.content) ? loop.message.content.filter(block => block.type !== 'toolCall') : [];
        const names = [...new Set(loop.calls.map(call => String(call.block.name)))].join(' · ');
        return <section className="agent-loop" key={String(loop.message.entryId ?? `${loop.message.timestamp}-${index}`)}>
          <header><span className="agent-loop-index">第 {index + 1} 轮</span><span className="agent-loop-tools">{names || '思考'}</span></header>
          {blocks.map((block, i) => <Block key={i} block={block} />)}
          {loop.calls.length > 0 && <ToolCallRows calls={loop.calls} streaming={streaming} />}
        </section>;
      })}
      {orphanResults.map((message, i) => <ToolResultDetails key={String(message.entryId ?? `orphan-${i}`)} message={message} />)}
    </div>
  </details>;
});

export const Message = memo(function Message({ message, tail, task, canAct, regenerateEntryId, forkEntryId, onRegenerate, onFork, onEdit }: {
  message: TranscriptMessage; tail?: boolean; task?: TaskUsage; canAct?: boolean; regenerateEntryId?: string; forkEntryId?: string;
  onRegenerate?: (entryId: string) => void; onFork?: (entryId: string) => void; onEdit?: (entryId: string, text: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [copied, setCopied] = useState(false);
  message = {...message, content: message.content ?? []};
  const isUser = message.role === 'user';
  const isTool = message.role === 'toolResult' || message.role === 'tool';
  if (isTool) return <ToolResultDetails message={message} />;
  if (message.role === 'system') return <details className="system-message"><summary><Icon name="branch" size={14} />{message.customType === 'branch_summary' ? '分支摘要' : '上下文检查点'}</summary><Markdown text={typeof message.content === 'string' ? message.content : JSON.stringify(message.content)} /></details>;
  const editable = Boolean(canAct && isUser && message.entryId && onEdit && !tail);
  const startEdit = () => { setDraft(messageText(message)); setEditing(true); };
  const cancelEdit = () => { setEditing(false); setDraft(''); };
  const saveEdit = () => {
    if (!message.entryId || !onEdit || !draft.trim()) return;
    onEdit(String(message.entryId), draft.trim());
    setEditing(false);
  };
  const copyMessage = () => {
    const text = messageText(message);
    if (!text) return;
    void navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });
  };
  return <article className={`message ${isUser ? 'user-message' : 'assistant-message'}`}>
    <div className={`avatar ${isUser ? 'user-avatar' : ''}`}>{isUser ? '你' : 'π'}</div>
    <div className="message-body"><div className="message-label"><strong>{isUser ? '你' : message.customType ?? 'Pi'}</strong>{message.timestamp && <time>{new Date(message.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>}{editable && !editing && <button type="button" className="message-edit" title="编辑消息并创建新分支" onClick={startEdit}>编辑</button>}{!isUser && !tail && messageText(message) && <button type="button" className="message-edit" title="复制回复内容" onClick={copyMessage}>{copied ? '已复制' : '复制'}</button>}</div>
      {editing ? <div className="message-edit-box">
        <textarea className="message-edit-area" value={draft} onChange={event => setDraft(event.target.value)} rows={Math.min(12, Math.max(3, draft.split('\n').length))} autoFocus aria-label="编辑消息" />
        <div className="message-edit-actions"><span>保存后会创建新分支，原消息保留。</span><button type="button" className="secondary small" onClick={cancelEdit}>取消</button><button type="button" className="primary small" disabled={!draft.trim()} onClick={saveEdit}>保存并重发</button></div>
      </div> : <div className="markdown">{typeof message.content === 'string' ? <Markdown text={message.content} /> : message.content.map((block, i) => <Block key={i} block={block} />)}{typeof message.errorMessage === 'string' && <div className="form-error">{message.errorMessage}</div>}{message.stopReason === 'aborted' && <p className="muted">已中止</p>}{tail && <span className="stream-cursor" />}</div>}
      {!isUser && message.role === 'assistant' && !tail && task && <TaskUsageFooter task={task} canAct={canAct} regenerateEntryId={regenerateEntryId} forkEntryId={forkEntryId} onRegenerate={onRegenerate} onFork={onFork} />}
    </div>
  </article>;
});

export default function Transcript({ messages, streaming, canAct, onRegenerate, onEdit, onFork }: {
  messages: TranscriptMessage[]; streaming?: boolean; canAct?: boolean;
  onRegenerate?: (entryId: string) => void; onEdit?: (entryId: string, text: string) => void; onFork?: (entryId: string) => void;
}) {
  const [limit, setLimit] = useState(100);
  const shown = useMemo(() => messages.slice(-limit), [messages, limit]);
  const { items, results } = useMemo(() => {
    const activeAssistant = shown.findLastIndex(message => message.role === 'assistant');
    const activeMessage = activeAssistant >= 0 ? shown[activeAssistant] : undefined;
    const toolResults = new Map<string, TranscriptMessage>();
    for (const message of shown) if (message.role === 'toolResult' && message.toolCallId) toolResults.set(String(message.toolCallId), message);

    type Item = { kind: 'group'; messages: TranscriptMessage[]; active: boolean } | { kind: 'message'; message: TranscriptMessage; active: boolean; task?: TaskUsage; regenerateEntryId?: string; forkEntryId?: string };
    const built: Item[] = [];
    let turn: TranscriptMessage[] = [];
    let lastUserEntryId: string | undefined;
    const flushTurn = () => {
      if (!turn.length) return;
      const turnActive = Boolean(activeMessage && turn.includes(activeMessage));
      let finalIndex = -1;
      for (let i = turn.length - 1; i >= 0; i--) if (turn[i].role === 'assistant') { finalIndex = i; break; }
      let visible: TranscriptMessage | undefined;
      let finalIsActive = false;
      let fold: TranscriptMessage[] = [...turn];
      if (finalIndex >= 0) {
        const final = turn[finalIndex];
        const hasCalls = Array.isArray(final.content) && final.content.some(block => block.type === 'toolCall');
        if (!hasCalls) {
          const output = withoutThinking(final);
          if (!output.empty || output.message.errorMessage || output.message.stopReason === 'aborted') visible = output.message;
          fold = turn.map((message, index) => index === finalIndex ? thinkingOnly(message) : message).filter((message): message is TranscriptMessage => Boolean(message));
          finalIsActive = final === activeMessage;
        }
      }
      if (fold.length && fold.some(message => message.role === 'assistant')) built.push({ kind: 'group', messages: fold, active: turnActive });
      else for (const message of fold) built.push({ kind: 'message', message, active: false });
      if (visible) built.push({ kind: 'message', message: visible, active: finalIsActive, task: taskUsage(turn), regenerateEntryId: lastUserEntryId, forkEntryId: visible.entryId ? String(visible.entryId) : undefined });
      turn = [];
    };
    for (const message of shown) {
      if (message.role === 'assistant' || message.role === 'toolResult') { turn.push(message); continue; }
      flushTurn();
      built.push({ kind: 'message', message, active: false });
      if (message.role === 'user' && message.entryId) lastUserEntryId = String(message.entryId);
    }
    flushTurn();
    return { items: built, results: toolResults };
  }, [shown]);

  return <div className="transcript-inner">{messages.length > limit && <button className="load-older" onClick={() => setLimit(limit + 100)}>显示更早的 {Math.min(messages.length - limit, 100)} 条记录</button>}{items.map((item, i) => item.kind === 'group'
    ? <AgentLoops key={`group:${String(item.messages[0].entryId ?? i)}`} messages={item.messages} results={results} streaming={streaming && item.active} />
    : <Message key={`message:${String(item.message.entryId ?? `${item.message.timestamp}-${i}-${item.message.role}`)}`} message={item.message} task={item.task} canAct={canAct} regenerateEntryId={item.regenerateEntryId} forkEntryId={item.forkEntryId} onRegenerate={onRegenerate} onFork={onFork} onEdit={onEdit} tail={streaming && item.active && item.message.role === 'assistant'} />)}</div>;
}
