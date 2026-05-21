import { useEffect, useState } from 'react'
import { usePiSession } from './hooks/usePiSession'
import ChatPanel from './components/ChatPanel'
import FileExplorer from './components/FileExplorer'
import StatusBar from './components/StatusBar'
import SettingsPanel from './components/SettingsPanel'
import './App.css'

type PanelTab = 'chat' | 'explorer' | 'settings'

export default function App() {
  const session = usePiSession()
  const [activePanel, setActivePanel] = useState<PanelTab>('chat')

  // 启动时初始化 pi
  useEffect(() => {
    session.init()
  }, [])

  // 初始化界面
  if (session.initializing) {
    return (
      <div className="app-loading">
        <div className="loading-spinner" />
        <p>正在初始化 Pi Desktop...</p>
        <p className="text-muted">连接 AI 引擎中</p>
      </div>
    )
  }

  if (!session.initialized && !session.initializing) {
    return (
      <div className="app-loading">
        <div className="error-icon">⚠️</div>
        <p>初始化失败</p>
        <p className="text-error">{session.error}</p>
        <button className="btn btn-primary" onClick={session.init}>
          重试
        </button>
      </div>
    )
  }

  return (
    <div className="app">
      {/* 自定义标题栏 */}
      <header className="titlebar">
        <div className="titlebar-drag">
          <span className="titlebar-icon">◆</span>
          <span className="titlebar-text">Pi Desktop</span>
        </div>
        <nav className="titlebar-tabs">
          <button
            className={`tab-btn ${activePanel === 'chat' ? 'active' : ''}`}
            onClick={() => setActivePanel('chat')}
          >
            💬 对话
          </button>
          <button
            className={`tab-btn ${activePanel === 'explorer' ? 'active' : ''}`}
            onClick={() => setActivePanel('explorer')}
          >
            📁 文件
          </button>
          <button
            className={`tab-btn ${activePanel === 'settings' ? 'active' : ''}`}
            onClick={() => setActivePanel('settings')}
          >
            ⚙️ 设置
          </button>
        </nav>
      </header>

      {/* 主内容区 */}
      <main className="main-content">
        {/* 侧边栏 */}
        <aside className="sidebar">
          {activePanel === 'explorer' && <FileExplorer />}
          {activePanel === 'settings' && <SettingsPanel />}
        </aside>

        {/* 聊天面板 */}
        <section className="chat-area">
          {activePanel === 'chat' && (
            <ChatPanel
              messages={session.messages}
              isStreaming={session.isStreaming}
              error={session.error}
              onSend={session.sendMessage}
              onAbort={session.abort}
              onClear={session.clearMessages}
            />
          )}
          {(activePanel === 'explorer' || activePanel === 'settings') && (
            <div className="chat-area-placeholder">
              <div className="placeholder-icon">{activePanel === 'explorer' ? '📁' : '⚙️'}</div>
              <p className="text-secondary">
                {activePanel === 'explorer' ? '文件浏览器已打开' : '设置面板已打开'}
              </p>
              <button className="btn btn-ghost" onClick={() => setActivePanel('chat')}>
                返回对话
              </button>
            </div>
          )}
        </section>
      </main>

      {/* 状态栏 */}
      <StatusBar
        model={session.model}
        isStreaming={session.isStreaming}
        tokenUsage={session.tokenUsage}
        cost={session.cost}
        messageCount={session.messages.length}
      />
    </div>
  )
}
