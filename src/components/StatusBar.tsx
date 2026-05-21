import './StatusBar.css'

interface Props {
  model: string
  isStreaming: boolean
  tokenUsage: { input: number; output: number }
  cost?: number
  messageCount: number
}

export default function StatusBar({ model, isStreaming, tokenUsage, cost, messageCount }: Props) {
  return (
    <footer className="statusbar">
      {/* 左侧：模型 + 状态 */}
      <div className="statusbar-left">
        <span className={`status-indicator ${isStreaming ? 'active' : ''}`} />
        <span className="status-model">{model || '未连接'}</span>
        {isStreaming && <span className="status-streaming">工作中...</span>}
      </div>

      {/* 右侧：统计信息 */}
      <div className="statusbar-right">
        <span className="status-item" title="Token 用量">
          <span className="status-icon">📊</span>
          {tokenUsage.input.toLocaleString()} in / {tokenUsage.output.toLocaleString()} out
        </span>

        {cost !== undefined && (
          <span className="status-item" title="总花费">
            <span className="status-icon">💰</span>
            ${cost.toFixed(4)}
          </span>
        )}

        <span className="status-item" title="消息数">
          <span className="status-icon">💬</span>
          {messageCount}
        </span>

        <span className="status-item status-version">
          Pi Desktop v1.0.0
        </span>
      </div>
    </footer>
  )
}
