import { useState, useRef, useEffect } from 'react'
import type { PiMessage } from '../hooks/usePiSession'
import './ChatPanel.css'

interface Props {
  messages: PiMessage[]
  isStreaming: boolean
  error: string | null
  onSend: (text: string) => void
  onAbort: () => void
  onClear: () => void
}

export default function ChatPanel({ messages, isStreaming, error, onSend, onAbort, onClear }: Props) {
  const [input, setInput] = useState('')
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  // 自动滚动到底部
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  // 自动调整输入框高度
  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.style.height = 'auto'
      inputRef.current.style.height = Math.min(inputRef.current.scrollHeight, 200) + 'px'
    }
  }, [input])

  const handleSend = () => {
    const text = input.trim()
    if (!text || isStreaming) return
    onSend(text)
    setInput('')
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  return (
    <div className="chat-panel">
      {/* 消息列表 */}
      <div className="messages-container">
        {messages.length === 0 && (
          <div className="messages-empty">
            <div className="empty-icon">◆</div>
            <h2>Pi Desktop</h2>
            <p className="text-secondary">开始你的 AI 编程之旅</p>
            {/* <div className="empty-hints">
              <div className="hint">💬 输入问题，让 AI 帮你编码</div>
              <div className="hint">📁 查看文件浏览器管理项目</div>
              <div className="hint">⚙️ 在设置中切换模型</div>
            </div> */}
          </div>
        )}

        {messages.map((msg) => (
          <div key={msg.id} className={`message message-${msg.role}`}>
            <div className="message-avatar">
              {msg.role === 'user' ? '🧑' : msg.role === 'tool' ? '🔧' : '🤖'}
            </div>
            <div className="message-body">
              <div className="message-label">
                {msg.role === 'user' ? '你' : msg.role === 'tool' ? '工具' : 'Pi'}
              </div>
              <div className={`message-content font-mono ${msg.isStreaming ? 'streaming' : ''}`}>
                {msg.content || (msg.isStreaming ? <span className="cursor-blink">▊</span> : '')}
              </div>
            </div>
          </div>
        ))}

        {/* 错误提示 */}
        {error && (
          <div className="message message-error">
            <div className="message-avatar">⚠️</div>
            <div className="message-body">
              <div className="message-label text-error">错误</div>
              <div className="message-content">{error}</div>
            </div>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* 输入区 */}
      <div className="input-area">
        {isStreaming && (
          <div className="streaming-bar">
            <span className="streaming-dot" />
            AI 正在思考...
            <button className="btn btn-ghost btn-sm" onClick={onAbort}>
              中止
            </button>
          </div>
        )}

        <div className="input-wrapper">
          <textarea
            ref={inputRef}
            className="input-box"
            placeholder="输入消息... (Enter 发送, Shift+Enter 换行)"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            rows={1}
            disabled={isStreaming}
          />
          <div className="input-actions">
            <button
              className="btn btn-clear"
              onClick={onClear}
              title="清空对话"
            >
              🗑️
            </button>
            <button
              className="btn btn-send"
              onClick={handleSend}
              disabled={!input.trim() || isStreaming}
              title="发送"
            >
              ➤
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
