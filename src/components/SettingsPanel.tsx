import { useState, useEffect } from 'react'
import './SettingsPanel.css'

interface ModelOption {
  id: string
  name: string
}

export default function SettingsPanel() {
  const [models, setModels] = useState<ModelOption[]>([])
  const [selectedModel, setSelectedModel] = useState('')
  const [status, setStatus] = useState<'idle' | 'switching' | 'done'>('idle')

  // 获取模型列表
  useEffect(() => {
    window.piAPI.getModels().then((result) => {
      if (result.success && result.models) {
        setModels(result.models)
      }
    })
  }, [])

  // 切换模型
  const handleModelChange = async (modelId: string) => {
    setSelectedModel(modelId)
    setStatus('switching')
    try {
      await window.piAPI.setModel(modelId)
      setStatus('done')
      setTimeout(() => setStatus('idle'), 2000)
    } catch {
      setStatus('idle')
    }
  }

  // 清空会话
  const handleNewSession = async () => {
    // 实际实现需要重启 pi 会话
    // 这里展示 UI 逻辑
  }

  return (
    <div className="settings-panel">
      <div className="settings-header">
        <span className="settings-title">设置</span>
      </div>

      <div className="settings-body">
        {/* 模型选择 */}
        <section className="settings-section">
          <h3 className="section-title">模型</h3>
          <p className="section-desc">选择 AI 模型</p>

          <div className="model-list">
            {models.map((m) => (
              <label key={m.id} className="model-item">
                <input
                  type="radio"
                  name="model"
                  checked={selectedModel === m.id}
                  onChange={() => handleModelChange(m.id)}
                />
                <div className="model-info">
                  <span className="model-name">{m.name}</span>
                  <span className="model-id">{m.id}</span>
                </div>
                {status === 'switching' && selectedModel === m.id && (
                  <span className="model-status switching">切换中...</span>
                )}
                {status === 'done' && selectedModel === m.id && (
                  <span className="model-status done">✓ 已切换</span>
                )}
              </label>
            ))}
          </div>

          {models.length === 0 && (
            <div className="settings-empty">
              <p className="text-muted">未检测到可用模型</p>
              <p className="text-muted" style={{ fontSize: 12 }}>
                请先配置 API Key（环境变量或 ~/.pi/agent/auth.json）
              </p>
            </div>
          )}
        </section>

        {/* 分割线 */}
        <div className="settings-divider" />

        {/* 会话管理 */}
        <section className="settings-section">
          <h3 className="section-title">会话</h3>
          <p className="section-desc">管理当前会话</p>

          <button className="btn btn-danger btn-block" onClick={handleNewSession}>
            🗑️ 新建会话（清除上下文）
          </button>
        </section>

        {/* 关于 */}
        <div className="settings-divider" />
        <section className="settings-section">
          <h3 className="section-title">关于</h3>
          <div className="about-info">
            <p>Pi Desktop v1.0.0</p>
            <p className="text-muted" style={{ fontSize: 12 }}>
              基于 @earendil-works/pi-coding-agent SDK 构建
            </p>
            <p className="text-muted" style={{ fontSize: 12 }}>
              Electron + React + TypeScript
            </p>
          </div>
        </section>
      </div>
    </div>
  )
}
