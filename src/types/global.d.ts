export interface PiAPI {
  init: () => Promise<{ success: boolean; info?: Record<string, unknown>; error?: string }>
  prompt: (message: string) => Promise<{ success: boolean; error?: string }>
  steer: (message: string) => Promise<{ success: boolean; error?: string }>
  followUp: (message: string) => Promise<{ success: boolean; error?: string }>
  getModels: () => Promise<{ success: boolean; models?: Array<{ id: string; name: string }>; error?: string }>
  setModel: (modelId: string) => Promise<{ success: boolean; error?: string }>
  abort: () => Promise<{ success: boolean; error?: string }>
  getSessionInfo: () => Promise<{ success: boolean; info?: Record<string, unknown>; error?: string }>
  onEvent: (callback: (event: unknown) => void) => () => void
  onStatus: (callback: (status: unknown) => void) => () => void
  onError: (callback: (error: string) => void) => () => void
}

declare global {
  interface Window {
    piAPI: PiAPI
  }
}
