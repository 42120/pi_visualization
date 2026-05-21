import type { PiStatus, PiEvent } from './types'
import type { Model } from '@earendil-works/pi-ai'

// ===== 类型定义 =====

export interface PiBridgeOptions {
  onEvent: (event: PiEvent) => void
  onStatus: (status: PiStatus) => void
  onError: (error: string) => void
}

export interface PiBridge {
  prompt: (message: string) => Promise<void>
  steer: (message: string) => Promise<void>
  followUp: (message: string) => Promise<void>
  setModel: (modelId: string) => Promise<void>
  abort: () => Promise<void>
  getInfo: () => { model: string; sessionId: string }
  getAvailableModels: () => Array<{ id: string; name: string }>
  getSessionInfo: () => Record<string, unknown>
  dispose: () => void
}

// pi SDK 的类型（用于运行时动态导入）
type PiSdk = typeof import('@earendil-works/pi-coding-agent')
type PiAi = typeof import('@earendil-works/pi-ai')

// ===== Pi 桥接实现 =====

export async function createPiBridge(options: PiBridgeOptions): Promise<PiBridge> {
  const { onEvent, onStatus, onError } = options

  // 动态导入 pi SDK（ESM-only 包，CJS 必须用 import() 加载）
  const [
    { AuthStorage, createAgentSession, ModelRegistry, SessionManager },
    { getModel },
  ] = await Promise.all([
    import('@earendil-works/pi-coding-agent') as Promise<PiSdk>,
    import('@earendil-works/pi-ai') as Promise<PiAi>,
  ])

  // 初始化认证和模型注册表
  const authStorage = AuthStorage.create()
  const modelRegistry = ModelRegistry.create(authStorage)

  // 获取可用模型
  const availableModels = await modelRegistry.getAvailable()
  const defaultModel = availableModels[0] ?? getModel('anthropic', 'claude-sonnet-4-20250514' as any)

  if (!defaultModel) {
    throw new Error('没有找到可用的模型，请先配置 API Key')
  }

  // 创建 Agent Session
  const { session } = await createAgentSession({
    model: defaultModel,
    authStorage,
    modelRegistry,
    sessionManager: SessionManager.inMemory(),
    thinkingLevel: 'medium',
  })

  // 状态追踪
  let currentStatus: PiStatus = {
    model: `${defaultModel.provider}/${defaultModel.id}`,
    isStreaming: false,
  }

  // 订阅 pi 事件，转发到渲染进程
  const unsubscribe = session.subscribe((event) => {
    // 调试日志
    console.log('[PiDesktop:Main] Event:', event.type, event)

    const piEvent: PiEvent = {
      type: event.type,
      data: event,
      timestamp: Date.now(),
    }
    onEvent(piEvent)

    // 更新状态
    switch (event.type) {
      case 'agent_start':
        currentStatus = { ...currentStatus, isStreaming: true }
        onStatus(currentStatus)
        break
      case 'agent_end':
        currentStatus = { ...currentStatus, isStreaming: false }
        onStatus(currentStatus)
        break
      case 'message_end':
        if (event.message.role === 'assistant' && event.message.usage) {
          currentStatus = {
            ...currentStatus,
            tokenUsage: {
              input: event.message.usage.input ?? 0,
              output: event.message.usage.output ?? 0,
            },
            cost: event.message.usage.cost?.total,
          }
          onStatus(currentStatus)
        }
        break
    }
  })

  // ===== 公开 API =====

  return {
    async prompt(message: string) {
      try {
        await session.prompt(message)
      } catch (err) {
        onError(String(err))
        throw err
      }
    },

    async steer(message: string) {
      try {
        await session.steer(message)
      } catch (err) {
        onError(String(err))
        throw err
      }
    },

    async followUp(message: string) {
      try {
        await session.followUp(message)
      } catch (err) {
        onError(String(err))
        throw err
      }
    },

    async setModel(modelId: string) {
      try {
        const parts = modelId.split('/')
        const model = parts.length === 2
          ? modelRegistry.find(parts[0], parts[1] as any)
          : undefined
        if (model) {
          await session.setModel(model)
          currentStatus = { ...currentStatus, model: `${model.provider}/${model.id}` }
          onStatus(currentStatus)
        }
      } catch (err) {
        onError(String(err))
        throw err
      }
    },

    async abort() {
      await session.abort()
    },

    getInfo() {
      return {
        model: currentStatus.model,
        sessionId: session.sessionId,
      }
    },

    getAvailableModels() {
      return availableModels.map((m) => ({
        id: `${m.provider}/${m.id}`,
        name: m.name ?? m.id,
      }))
    },

    getSessionInfo() {
      return {
        sessionId: session.sessionId,
        messages: session.messages.length,
        isStreaming: session.isStreaming,
        model: currentStatus.model,
      }
    },

    dispose() {
      unsubscribe()
      session.dispose()
    },
  }
}
