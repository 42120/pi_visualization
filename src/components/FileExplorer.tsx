import { useState, useEffect, useCallback } from 'react'
import './FileExplorer.css'

interface FileEntry {
  name: string
  path: string
  type: 'file' | 'dir'
  size?: number
  modified?: string
}

// 读取当前目录（通过 pi 的 bash 工具）
// 注意：实际项目中应通过 IPC 调用 fs / pi 的 bash
// 这里先展示 UI 骨架

export default function FileExplorer() {
  const [currentPath, setCurrentPath] = useState('')
  const [entries, setEntries] = useState<FileEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(new Set())

  // 获取工作目录
  useEffect(() => {
    // 模拟获取项目目录
    // 真实场景通过 window.piAPI 或 IPC 获取
    window.piAPI.getSessionInfo().then((result) => {
      if (result.success && result.info) {
        const cwd = (result.info as Record<string, unknown>)?.cwd as string ?? ''
        setCurrentPath(cwd || '/home/project')
      }
    })
  }, [])

  const toggleDir = (path: string) => {
    setExpandedDirs((prev) => {
      const next = new Set(prev)
      if (next.has(path)) {
        next.delete(path)
      } else {
        next.add(path)
      }
      return next
    })
  }

  // 树形渲染（模拟数据）
  const items: FileEntry[] = [
    { name: 'src', path: '/src', type: 'dir' },
    { name: 'components', path: '/src/components', type: 'dir' },
    { name: 'App.tsx', path: '/src/App.tsx', type: 'file' },
    { name: 'main.tsx', path: '/src/main.tsx', type: 'file' },
    { name: 'electron', path: '/electron', type: 'dir' },
    { name: 'main.ts', path: '/electron/main.ts', type: 'file' },
    { name: 'preload.ts', path: '/electron/preload.ts', type: 'file' },
    { name: 'package.json', path: '/package.json', type: 'file' },
    { name: 'tsconfig.json', path: '/tsconfig.json', type: 'file' },
    { name: 'vite.config.ts', path: '/vite.config.ts', type: 'file' },
  ]

  return (
    <div className="file-explorer">
      <div className="explorer-header">
        <span className="explorer-title">文件浏览器</span>
      </div>

      <div className="explorer-path">
        <span className="path-icon">📁</span>
        <span className="path-text">{currentPath}</span>
      </div>

      <div className="explorer-tree">
        {/* 根目录 */}
        <div className="tree-item" onClick={() => toggleDir('/')}>
          <span className="tree-toggle">{expandedDirs.has('/') ? '▼' : '▶'}</span>
          <span className="tree-icon">📂</span>
          <span className="tree-name">{currentPath.split('\\').pop()?.split('/').pop() || 'project'}</span>
        </div>

        {expandedDirs.has('/') && (
          <div className="tree-children">
            {items.map((item) => (
              <div key={item.path} className="tree-item">
                <span className="tree-spacer" />
                {item.type === 'dir' ? (
                  <>
                    <span className="tree-toggle" onClick={() => toggleDir(item.path)}>
                      {expandedDirs.has(item.path) ? '▼' : '▶'}
                    </span>
                    <span className="tree-icon">📂</span>
                    <span className="tree-name">{item.name}</span>
                  </>
                ) : (
                  <>
                    <span className="tree-spacer-double" />
                    <span className="tree-icon">
                      {item.name.endsWith('.ts') || item.name.endsWith('.tsx') ? '📄' :
                       item.name.endsWith('.json') ? '📋' : '📄'}
                    </span>
                    <span className="tree-name file">{item.name}</span>
                  </>
                )}
              </div>
            ))}
          </div>
        )}

        {/* 文件类型统计 */}
        <div className="explorer-footer">
          <span className="text-muted">{items.filter(i => i.type === 'file').length} 个文件</span>
          <span className="text-muted"> · </span>
          <span className="text-muted">{items.filter(i => i.type === 'dir').length} 个目录</span>
        </div>
      </div>
    </div>
  )
}
