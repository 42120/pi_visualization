// ===== pi SDK 桥接层类型定义 =====

export interface PiEvent {
  type: string
  data?: unknown
  timestamp: number
}

export interface PiStatus {
  model: string
  isStreaming: boolean
  tokenUsage?: { input: number; output: number }
  cost?: number
}

// ===== 认证相关类型 =====

export interface AuthStatus {
  configured: boolean
  source?: string
  label?: string
}

export interface ProviderInfo {
  provider: string
  displayName: string
  authStatus: AuthStatus
  hasOAuth: boolean
  oauthProviderId?: string
  oauthProviderName?: string
}

export interface ModelInfo {
  id: string
  name: string
  provider: string
  qualifiedId: string
  hasAuth: boolean
}

export interface OAuthProviderSummary {
  id: string
  name: string
  usesCallbackServer?: boolean
}
