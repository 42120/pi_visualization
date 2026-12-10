import { useEffect, useMemo, useState } from 'react';
import type { DiffEntry, FileContent } from '@pi-webui/sdk';
import Icon from './Icon';
import { Markdown } from './Transcript';
import { DiffViewer } from './DiffViewer';

const human = (size: number) => (size > 1024 * 1024 ? `${(size / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.ceil(size / 1024))} KB`);

function fileLanguage(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  const map: Record<string, string> = {
    ts: 'TypeScript',
    tsx: 'TSX',
    js: 'JavaScript',
    jsx: 'JSX',
    mjs: 'ESM',
    cjs: 'CommonJS',
    json: 'JSON',
    md: 'Markdown',
    markdown: 'Markdown',
    mdx: 'MDX',
    css: 'CSS',
    scss: 'SCSS',
    html: 'HTML',
    svg: 'SVG',
    py: 'Python',
    rs: 'Rust',
    go: 'Go',
    sh: 'Shell',
    bash: 'Bash',
    yml: 'YAML',
    yaml: 'YAML',
    toml: 'TOML',
    sql: 'SQL',
    txt: 'Plain Text',
    log: 'Log',
  };
  return map[ext] ?? (ext ? ext.toUpperCase() : 'Text');
}

function renderHighlightedLine(line: string, query: string) {
  if (!query) return line || ' ';
  const lower = line.toLowerCase();
  const needle = query.toLowerCase();
  const parts: React.ReactNode[] = [];
  let start = 0;
  let idx = lower.indexOf(needle, start);
  let key = 0;
  while (idx !== -1) {
    if (idx > start) parts.push(line.slice(start, idx));
    parts.push(
      <mark key={key++} className="file-search-hit">
        {line.slice(idx, idx + query.length)}
      </mark>
    );
    start = idx + query.length;
    idx = lower.indexOf(needle, start);
  }
  if (start < line.length) parts.push(line.slice(start));
  return parts.length ? parts : ' ';
}

export type PreviewMode = 'code' | 'markdown' | 'image' | 'audio' | 'video' | 'pdf' | 'diff';

export default function FilePreview({
  file,
  fileDiff,
  diffLoading,
  gitAvailable,
  initialMode,
  canOperate,
  onReference,
  onRefreshDiff,
}: {
  file: FileContent;
  fileDiff?: DiffEntry;
  diffLoading?: boolean;
  gitAvailable?: boolean;
  initialMode?: PreviewMode;
  canOperate: boolean;
  onReference: (path: string) => void;
  onRefreshDiff: (path: string) => void;
}) {
  const isMarkdown = /\.(md|markdown|mdx)$/i.test(file.path);
  const isSvg = file.mimeType === 'image/svg+xml';
  const isRasterImage = file.mimeType.startsWith('image/') && !isSvg;
  const isAudio = file.mimeType.startsWith('audio/');
  const isVideo = file.mimeType.startsWith('video/');
  const isPdf = file.mimeType === 'application/pdf';
  const isInlineDataUrl = file.downloadUrl.startsWith('data:');
  const inlineSrc = isInlineDataUrl ? file.downloadUrl : `${file.downloadUrl}&inline=1`;
  const hasText = file.content !== undefined;

  const defaultMode: PreviewMode =
    initialMode === 'diff'
      ? 'diff'
      : isRasterImage
        ? 'image'
        : isAudio
          ? 'audio'
          : isVideo
            ? 'video'
            : isPdf
              ? 'pdf'
              : isMarkdown
                ? 'markdown'
                : isSvg
                  ? 'image'
                  : hasText
                    ? 'code'
                    : 'diff';

  const [mode, setMode] = useState<PreviewMode>(defaultMode);
  const [lineNumbers, setLineNumbers] = useState(true);
  const [wrap, setWrap] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setMode(defaultMode);
    setSearchQuery('');
  }, [file.path, file.downloadUrl, initialMode]);

  const lines = useMemo(() => (file.content ? file.content.replace(/\r\n/g, '\n').split('\n') : []), [file.content]);
  const matchLines = useMemo(() => {
    if (!searchQuery.trim()) return [];
    const q = searchQuery.toLowerCase();
    return lines.reduce<number[]>((acc, line, index) => {
      if (line.toLowerCase().includes(q)) acc.push(index + 1);
      return acc;
    }, []);
  }, [lines, searchQuery]);

  const lang = fileLanguage(file.path);

  return (
    <div className="file-preview-shell">
      <div className="file-preview-meta">
        <code className="file-preview-path" title={file.path}>
          {file.path}
        </code>
        <span className="file-meta-pill">{lang}</span>
        {file.size > 0 && <span className="file-meta-pill">{human(file.size)}</span>}
        {hasText && <span className="file-meta-pill">{lines.length} 行</span>}
        {fileDiff && (
          <span className={`file-meta-pill diff-badge status-${fileDiff.status}`}>
            +{fileDiff.additions} / -{fileDiff.deletions}
          </span>
        )}
        <div className="file-meta-actions">
          {!isInlineDataUrl && (
            <button type="button" className="secondary small" disabled={!canOperate} onClick={() => onReference(file.path)}>
              <Icon name="plus" size={13} />
              引用到对话
            </button>
          )}
          {file.downloadUrl && (
            <a className="secondary small" href={file.downloadUrl} download={file.path.split(/[\\/]/).pop() || 'download'}>
              <Icon name="arrow" size={13} />
              下载
            </a>
          )}
        </div>
      </div>

      <div className="file-preview-toolbar">
        <div className="projects-segmented" role="tablist">
          {hasText && (
            <button type="button" className={mode === 'code' ? 'active' : ''} onClick={() => setMode('code')}>
              源码
            </button>
          )}
          {isMarkdown && hasText && (
            <button type="button" className={mode === 'markdown' ? 'active' : ''} onClick={() => setMode('markdown')}>
              渲染预览
            </button>
          )}
          {(isSvg || isRasterImage) && (
            <button type="button" className={mode === 'image' ? 'active' : ''} onClick={() => setMode('image')}>
              图像预览
            </button>
          )}
          {isAudio && (
            <button type="button" className={mode === 'audio' ? 'active' : ''} onClick={() => setMode('audio')}>
              音频播放
            </button>
          )}
          {isVideo && (
            <button type="button" className={mode === 'video' ? 'active' : ''} onClick={() => setMode('video')}>
              视频播放
            </button>
          )}
          {isPdf && (
            <button type="button" className={mode === 'pdf' ? 'active' : ''} onClick={() => setMode('pdf')}>
              PDF 预览
            </button>
          )}
          {!isInlineDataUrl && (
            <button
              type="button"
              className={mode === 'diff' ? 'active' : ''}
              onClick={() => {
                setMode('diff');
                onRefreshDiff(file.path);
              }}
            >
              变更 Diff
              {fileDiff ? ` (${fileDiff.additions + fileDiff.deletions})` : ''}
            </button>
          )}
        </div>

        {mode === 'code' && hasText && (
          <div className="file-code-tools">
            <label className="file-search-box">
              <Icon name="search" size={12} />
              <input
                aria-label="在文件中搜索"
                placeholder="查找内容…"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
              />
              {searchQuery && <small>{matchLines.length} 行</small>}
            </label>
            <button
              type="button"
              className={`secondary small ${lineNumbers ? 'is-on' : ''}`}
              onClick={() => setLineNumbers(!lineNumbers)}
            >
              行号
            </button>
            <button type="button" className={`secondary small ${wrap ? 'is-on' : ''}`} onClick={() => setWrap(!wrap)}>
              换行
            </button>
            <button
              type="button"
              className="secondary small"
              onClick={() => {
                if (file.content === undefined) return;
                void navigator.clipboard.writeText(file.content).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1600);
                });
              }}
            >
              <Icon name={copied ? 'check' : 'copy'} size={12} />
              {copied ? '已复制' : '复制'}
            </button>
          </div>
        )}
      </div>

      {mode === 'code' && hasText && (
        <div className={`file-code-view ${wrap ? 'is-wrapped' : ''}`}>
          <table className="file-code-table">
            <tbody>
              {lines.map((line, index) => {
                const hit = Boolean(searchQuery.trim() && line.toLowerCase().includes(searchQuery.toLowerCase()));
                return (
                  <tr key={index} className={hit ? 'is-match' : undefined}>
                    {lineNumbers && <td className="file-ln">{index + 1}</td>}
                    <td className="file-line">
                      <pre>{renderHighlightedLine(line, searchQuery.trim())}</pre>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {mode === 'markdown' && hasText && (
        <div className="file-markdown-view message-body">
          <Markdown text={file.content ?? ''} />
        </div>
      )}

      {mode === 'image' && (
        <div className="file-image-view">
          {isSvg && file.content ? (
            <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(file.content)}`} alt={file.path} />
          ) : (
            <img src={inlineSrc} alt={file.path} />
          )}
        </div>
      )}

      {mode === 'audio' && (
        <div className="file-media-view">
          <Icon name="activity" size={28} />
          <strong>{file.path.split(/[\\/]/).pop()}</strong>
          <audio controls preload="metadata" src={inlineSrc} />
        </div>
      )}

      {mode === 'video' && (
        <div className="file-media-view is-video">
          <video controls preload="metadata" src={inlineSrc} />
        </div>
      )}

      {mode === 'pdf' && (
        <div className="file-pdf-view">
          <iframe className="file-pdf-frame" src={inlineSrc} title={file.path} />
        </div>
      )}

      {mode === 'diff' && (
        <div className="file-diff-view">
          {diffLoading ? (
            <div className="empty-detail">
              <div className="spinner" />
              <p>正在读取 Git 变更…</p>
            </div>
          ) : fileDiff && fileDiff.patch ? (
            <DiffViewer
              patch={fileDiff.patch}
              title={fileDiff.oldPath ? `${fileDiff.oldPath} → ${fileDiff.path}` : fileDiff.path}
              additions={fileDiff.additions}
              deletions={fileDiff.deletions}
              showMeta
            />
          ) : (
            <div className="empty-detail">
              <Icon name="branch" size={28} />
              <p>{gitAvailable === false ? '当前工作区不是 Git 仓库。' : '此文件在工作区中暂无未提交变更。'}</p>
            </div>
          )}
        </div>
      )}

      {!hasText && !isRasterImage && !isSvg && !isAudio && !isVideo && !isPdf && mode !== 'diff' && (
        <div className="empty-detail">
          <Icon name="file" size={32} />
          <p>此文件为二进制或过大文件，请下载或查看 Git 变更。</p>
        </div>
      )}

      {file.truncated && <p className="muted file-truncated-note">文本预览已截断至前 200 KB，下载可查看完整内容。</p>}
    </div>
  );
}
