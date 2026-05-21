import { useState, useEffect, useCallback, useRef } from 'react'
import './SettingsPanel.css'

interface ProviderInfo {
  provider: string
  displayName: string
  authStatus: { configured: boolean; source?: string; label?: string }
  hasOAuth: boolean
  oauthProviderId?: string
  oauthProviderName?: string
}

interface ModelInfo {
  id: string
  name: string
  provider: string
  qualifiedId: string
  hasAuth: boolean
}

export default function SettingsPanel() {
  const [providers, setProviders] = useState<ProviderInfo[]>([])
  const [allModels, setAllModels] = useState<ModelInfo[]>([])
  const [selectedProvider, setSelectedProvider] = useState<ProviderInfo | null>(null)
  const [selectedModel, setSelectedModel] = useState('')
  const [modelStatus, setModelStatus] = useState<'idle' | 'switching' | 'done'>('idle')
  const [apiKeyInput, setApiKeyInput] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [saving, setSaving] = useState(false)
  const [oauthLoading, setOauthLoading] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [replaceApiKeyProvider, setReplaceApiKeyProvider] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  // ===== 加载数据 =====
  const loadData = useCallback(async () => {
    const [providersRes, modelsRes] = await Promise.all([
      window.piAPI.getAllProviders(),
      window.piAPI.getAllModels(),
    ])
    if (providersRes.success && providersRes.providers) {
      const list = providersRes.providers as ProviderInfo[]
      setProviders(list)
      // 更新选中供应商（保持引用最新）
      if (selectedProvider) {
        const updated = list.find((p) => p.provider === selectedProvider.provider)
        if (updated) setSelectedProvider(updated)
      }
    }
    if (modelsRes.success && modelsRes.models) {
      setAllModels(modelsRes.models as ModelInfo[])
    }
  }, [selectedProvider])

  useEffect(() => {
    loadData()
  }, [])

  // 监听认证状态变更
  useEffect(() => {
    return window.piAPI.onAuthStatusChanged(() => {
      loadData()
    })
  }, [loadData])

  // 监听 OAuth 进度
  useEffect(() => {
    return window.piAPI.onOAuthProgress((message: string) => {
      console.log('[PiDesktop] OAuth progress:', message)
    })
  }, [])

  // 切换选中供应商时重置输入状态
  useEffect(() => {
    setApiKeyInput('')
    setShowKey(false)
    setReplaceApiKeyProvider(null)
    setTimeout(() => inputRef.current?.focus(), 100)
  }, [selectedProvider?.provider])

  // ===== 供应商操作 =====
  const handleSetApiKey = async () => {
    if (!selectedProvider || !apiKeyInput.trim()) return
    setSaving(true)
    try {
      const result = await window.piAPI.setApiKey(selectedProvider.provider, apiKeyInput.trim())
      if (result.success) {
        setApiKeyInput('')
        setReplaceApiKeyProvider(null)
        await loadData()
      }
    } finally {
      setSaving(false)
    }
  }

  const handleRemoveApiKey = async (provider: string) => {
    await window.piAPI.removeApiKey(provider)
    await loadData()
  }

  const handleOAuthLogin = async () => {
    if (!selectedProvider?.oauthProviderId) return
    setOauthLoading(selectedProvider.oauthProviderId)
    try {
      await window.piAPI.oauthLogin(selectedProvider.oauthProviderId)
      await loadData()
    } finally {
      setOauthLoading(null)
    }
  }

  const handleOAuthLogout = async () => {
    if (!selectedProvider) return
    await window.piAPI.oauthLogout(selectedProvider.provider)
    await loadData()
  }

  // ===== 模型切换 =====
  const handleModelChange = async (qualifiedId: string) => {
    setSelectedModel(qualifiedId)
    setModelStatus('switching')
    try {
      await window.piAPI.setModel(qualifiedId)
      setModelStatus('done')
      setTimeout(() => setModelStatus('idle'), 2000)
    } catch {
      setModelStatus('idle')
    }
  }

  // ===== 过滤 =====
  const filteredProviders = searchQuery
    ? providers.filter(
        (p) =>
          p.displayName.toLowerCase().includes(searchQuery.toLowerCase()) ||
          p.provider.toLowerCase().includes(searchQuery.toLowerCase())
      )
    : providers

  // 当前选中供应商的模型
  const providerModels = selectedProvider
    ? allModels.filter((m) => m.provider === selectedProvider.provider)
    : []

  // ===== 认证来源文本 =====
  const getAuthLabel = (status: ProviderInfo['authStatus']) => {
    if (!status.configured) return null
    if (status.label) return status.label
    switch (status.source) {
      case 'stored': return 'API Key'
      case 'oauth': return 'OAuth'
      case 'environment': return '环境变量'
      case 'runtime': return '运行时'
      default: return '已配置'
    }
  }

  // ===== 渲染 =====

  return (
    <div className="settings-panel-full">
      {/* 左侧：供应商列表 */}
      <aside className="settings-sidebar">
        <div className="settings-sidebar-header">
          <h3 className="settings-sidebar-title">供应商</h3>
          <span className="text-muted" style={{ fontSize: 11 }}>
            {providers.filter((p) => p.authStatus.configured).length}/{providers.length} 已配置
          </span>
        </div>

        <div className="settings-search">
          <input
            className="settings-search-input"
            placeholder="搜索供应商..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>

        <div className="provider-nav-list">
          {filteredProviders.map((p) => (
            <button
              key={p.provider}
              className={`provider-nav-item ${selectedProvider?.provider === p.provider ? 'active' : ''}`}
              onClick={() => setSelectedProvider(p)}
            >
              <span className={`auth-dot ${p.authStatus.configured ? 'configured' : ''}`} />
              <div className="provider-nav-info">
                <span className="provider-nav-name">{p.displayName}</span>
                <span className="provider-nav-id">{p.provider}</span>
              </div>
              {p.authStatus.configured && <span className="auth-check">✓</span>}
            </button>
          ))}

          {filteredProviders.length === 0 && (
            <p className="text-muted" style={{ padding: 12, fontSize: 12 }}>无匹配供应商</p>
          )}
        </div>
      </aside>

      {/* 右侧：详情面板 */}
      <main className="settings-main">
        {selectedProvider ? (
          <div className="settings-detail">
            {/* 供应商详情头部 */}
            <section className="detail-section">
              <div className="detail-header">
                <div className="detail-header-left">
                  <span className={`auth-indicator-large ${selectedProvider.authStatus.configured ? 'configured' : ''}`} />
                  <div>
                    <h2 className="detail-provider-name">{selectedProvider.displayName}</h2>
                    <span className="text-muted" style={{ fontSize: 12, fontFamily: 'var(--font-mono)' }}>
                      {selectedProvider.provider}
                    </span>
                  </div>
                </div>
                <div className="detail-header-right">
                  {selectedProvider.authStatus.configured ? (
                    <span className="status-chip configured">
                      {getAuthLabel(selectedProvider.authStatus)}
                    </span>
                  ) : (
                    <span className="status-chip unconfigured">未配置</span>
                  )}
                </div>
              </div>
            </section>

            {/* 认证配置区 */}
            <section className="detail-section">
              <h3 className="detail-section-title">认证配置</h3>

              {selectedProvider.authStatus.configured && replaceApiKeyProvider !== selectedProvider.provider ? (
                <div className="auth-configured-info">
                  <div className="auth-info-row">
                    <span className="auth-info-label">方式</span>
                    <span className="auth-info-value">
                      {getAuthLabel(selectedProvider.authStatus)}
                      {selectedProvider.authStatus.source === 'environment' && (
                        <span className="text-muted" style={{ marginLeft: 8, fontSize: 11 }}>
                          （通过环境变量配置）
                        </span>
                      )}
                    </span>
                  </div>
                  <div className="auth-actions">
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        setApiKeyInput('')
                        setShowKey(false)
                        setReplaceApiKeyProvider(selectedProvider.provider)
                        setTimeout(() => inputRef.current?.focus(), 100)
                      }}
                    >
                      更换 API Key
                    </button>
                    <button
                      className="btn btn-ghost btn-sm btn-remove"
                      onClick={() => handleRemoveApiKey(selectedProvider.provider)}
                    >
                      清除
                    </button>
                    {selectedProvider.hasOAuth && selectedProvider.authStatus.source === 'oauth' && (
                      <button
                        className="btn btn-ghost btn-sm btn-oauth"
                        onClick={handleOAuthLogout}
                      >
                        OAuth 登出
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="auth-not-configured">
                  {replaceApiKeyProvider === selectedProvider.provider ? (
                    <p className="text-secondary" style={{ fontSize: 12, marginBottom: 12 }}>
                      输入新的 API Key 替换现有配置：
                      <button
                        className="btn btn-ghost btn-xs"
                        style={{ marginLeft: 8 }}
                        onClick={() => setReplaceApiKeyProvider(null)}
                      >
                        取消
                      </button>
                    </p>
                  ) : (
                    <p className="text-secondary" style={{ fontSize: 12, marginBottom: 12 }}>
                      未检测到认证配置。你可以通过以下方式配置：
                    </p>
                  )}

                  {/* API Key 输入 */}
                  <div className="api-key-form">
                    <label className="form-label">API Key</label>
                    <div className="api-key-input-row">
                      <input
                        ref={inputRef}
                        type={showKey ? 'text' : 'password'}
                        className="api-key-input-large"
                        placeholder="sk-..."
                        value={apiKeyInput}
                        onChange={(e) => setApiKeyInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleSetApiKey()
                        }}
                      />
                      <button
                        className="btn btn-ghost btn-sm"
                        onClick={() => setShowKey(!showKey)}
                        title={showKey ? '隐藏' : '显示'}
                      >
                        {showKey ? '隐藏' : '显示'}
                      </button>
                      <button
                        className="btn btn-primary btn-sm"
                        disabled={!apiKeyInput.trim() || saving}
                        onClick={handleSetApiKey}
                      >
                        {saving ? '保存中...' : '保存'}
                      </button>
                    </div>
                  </div>

                  {/* OAuth 登录 */}
                  {selectedProvider.hasOAuth && (
                    <div className="oauth-section">
                      <span className="form-divider-text">或</span>
                      <button
                        className="btn btn-ghost btn-oauth btn-sm"
                        disabled={oauthLoading === selectedProvider.oauthProviderId}
                        onClick={handleOAuthLogin}
                      >
                        {oauthLoading === selectedProvider.oauthProviderId
                          ? '登录中...'
                          : `通过 ${selectedProvider.oauthProviderName} 登录`}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* 模型列表 */}
            <section className="detail-section">
              <h3 className="detail-section-title">
                可用模型
                <span className="text-muted" style={{ fontWeight: 400, fontSize: 12, marginLeft: 8 }}>
                  {providerModels.length} 个
                </span>
              </h3>

              {providerModels.length > 0 ? (
                <div className="model-table">
                  {providerModels.map((m) => (
                    <label
                      key={m.qualifiedId}
                      className={`model-table-row ${!m.hasAuth ? 'disabled' : ''} ${selectedModel === m.qualifiedId ? 'selected' : ''}`}
                      title={!m.hasAuth ? '此模型未配置认证，请先在上方配置 API Key' : ''}
                    >
                      <input
                        type="radio"
                        name="model"
                        checked={selectedModel === m.qualifiedId}
                        onChange={() => handleModelChange(m.qualifiedId)}
                        disabled={!m.hasAuth}
                      />
                      <div className="model-table-info">
                        <span className="model-table-name">{m.name}</span>
                        <span className="model-table-provider">{m.provider}</span>
                      </div>
                      <div className="model-table-status">
                        {!m.hasAuth && <span className="text-warning" style={{ fontSize: 11 }}>需认证</span>}
                        {modelStatus === 'switching' && selectedModel === m.qualifiedId && (
                          <span className="text-warning" style={{ fontSize: 11 }}>切换中...</span>
                        )}
                        {modelStatus === 'done' && selectedModel === m.qualifiedId && (
                          <span className="text-success" style={{ fontSize: 11 }}>✓ 已切换</span>
                        )}
                      </div>
                    </label>
                  ))}
                </div>
              ) : (
                <p className="text-muted" style={{ fontSize: 12, padding: '12px 0' }}>
                  该供应商下没有可用模型
                </p>
              )}
            </section>
          </div>
        ) : (
          /* 未选中供应商时的引导页 */
          <div className="settings-welcome">
            <div className="settings-welcome-icon">⚙️</div>
            <h2>设置</h2>
            <p className="text-secondary">从左侧列表选择一个供应商来查看详情</p>
            <div className="settings-stats">
              <div className="stat-card">
                <span className="stat-number">{providers.length}</span>
                <span className="stat-label">可用供应商</span>
              </div>
              <div className="stat-card">
                <span className="stat-number">{providers.filter((p) => p.authStatus.configured).length}</span>
                <span className="stat-label">已配置</span>
              </div>
              <div className="stat-card">
                <span className="stat-number">{allModels.length}</span>
                <span className="stat-label">模型总数</span>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  )
}
