export interface PiAPI {
  init: () => Promise<{ success: boolean; info?: Record<string, unknown>; error?: string }>
  prompt: (message: string) => Promise<{ success: boolean; error?: string }>
  steer: (message: string) => Promise<{ success: boolean; error?: string }>
  followUp: (message: string) => Promise<{ success: boolean; error?: string }>
  getModels: () => Promise<{ success: boolean; models?: Array<{ id: string; name: string }>; error?: string }>
  setModel: (modelId: string) => Promise<{ success: boolean; error?: string }>
  abort: () => Promise<{ success: boolean; error?: string }>
  getSessionInfo: () => Promise<{ success: boolean; info?: Record<string, unknown>; error?: string }>
  getAllProviders: () => Promise<{ success: boolean; providers?: Array<{ provider: string; displayName: string; authStatus: { configured: boolean; source?: string; label?: string }; hasOAuth: boolean; oauthProviderId?: string; oauthProviderName?: string }>; error?: string }>
  setApiKey: (provider: string, key: string) => Promise<{ success: boolean; error?: string }>
  removeApiKey: (provider: string) => Promise<{ success: boolean; error?: string }>
  getOAuthProviders: () => Promise<{ success: boolean; oauthProviders?: Array<{ id: string; name: string; usesCallbackServer?: boolean }>; error?: string }>
  oauthLogin: (providerId: string) => Promise<{ success: boolean; error?: string }>
  oauthLogout: (provider: string) => Promise<{ success: boolean; error?: string }>
  getAllModels: () => Promise<{ success: boolean; models?: Array<{ id: string; name: string; provider: string; qualifiedId: string; hasAuth: boolean }>; error?: string }>
  refreshModels: () => Promise<{ success: boolean; models?: Array<{ id: string; name: string }>; error?: string }>
  onEvent: (callback: (event: unknown) => void) => () => void
  onStatus: (callback: (status: unknown) => void) => () => void
  onError: (callback: (error: string) => void) => () => void
  onAuthStatusChanged: (callback: (status: { provider: string; configured: boolean }) => void) => () => void
  onOAuthProgress: (callback: (message: string) => void) => () => void
}

declare global {
  interface Window {
    piAPI: PiAPI
  }
}
