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
