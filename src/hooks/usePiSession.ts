import { useState, useEffect, useCallback, useRef } from 'react'

// ===== 类型 =====

export interface PiMessage {
  id: string
  role: 'user' | 'assistant' | 'tool'
  content: string
  timestamp: number
  isStreaming?: boolean
}

export interface PiSessionState {
  initialized: boolean
  initializing: boolean
  isStreaming: boolean
  model: string
  messages: PiMessage[]
  tokenUsage: { input: number; output: number }
  cost?: number
  error: string | null
}

// ===== 辅助函数：在 state 中更新最后一条流式消息 =====

function updateStreamingMessage(prev: PiSessionState, newContent: string): PiSessionState {
  const msgs = [...prev.messages]
  const last = msgs[msgs.length - 1]
  if (last && last.isStreaming) {
    msgs[msgs.length - 1] = { ...last, content: newContent }
  }
  return { ...prev, messages: msgs }
}

function finalizeStreamingMessage(prev: PiSessionState): PiSessionState {
  const msgs = [...prev.messages]
  const last = msgs[msgs.length - 1]
  if (last && last.isStreaming) {
    msgs[msgs.length - 1] = { ...last, isStreaming: false }
  }
  return { ...prev, messages: msgs, isStreaming: false }
}

// ===== Hook =====

export function usePiSession() {
  const [state, setState] = useState<PiSessionState>({
    initialized: false,
    initializing: false,
    isStreaming: false,
    model: '',
    messages: [],
    tokenUsage: { input: 0, output: 0 },
    error: null,
  })

  // 使用 ref 存储流式内容，避免闭包问题
  const streamingContentRef = useRef('')
  const messageIdRef = useRef(0)
  const initializedRef = useRef(false)

  // 初始化 pi 会话
  const init = useCallback(async () => {
    if (initializedRef.current) return
    initializedRef.current = true

    setState((prev) => ({ ...prev, initializing: true, error: null }))

    try {
      if (!window.piAPI) {
        throw new Error('Preload 未加载，请重启应用')
      }
      const result = await window.piAPI.init()
      if (!result.success) {
        throw new Error(result.error ?? '初始化失败')
      }

      const infoResult = await window.piAPI.getSessionInfo()
      const info = infoResult.success ? infoResult.info : {}

      setState((prev) => ({
        ...prev,
        initialized: true,
        initializing: false,
        model: ((info as Record<string, unknown>)?.model as string) ?? '',
      }))
    } catch (err) {
      initializedRef.current = false
      setState((prev) => ({
        ...prev,
        initializing: false,
        error: String(err),
      }))
    }
  }, [])

  // 订阅 pi 事件
  useEffect(() => {
    if (!state.initialized) return

    const unsubEvent = window.piAPI.onEvent((eventData: unknown) => {
      const event = eventData as { type: string; data?: Record<string, unknown> }
      if (!event) return

      switch (event.type) {
        case 'message_update': {
          const assistantEvent = (event.data as Record<string, unknown>)?.assistantMessageEvent as Record<string, unknown> | undefined
          const eventType = assistantEvent?.type as string | undefined
          const delta = assistantEvent?.delta as string | undefined

          // 只处理文本 delta
          if (eventType === 'text_delta' && delta) {
            streamingContentRef.current += delta
            setState((prev) => updateStreamingMessage(prev, streamingContentRef.current))
          }
          break
        }

        case 'message_start': {
          const msg = event.data as Record<string, unknown>
          const message = msg?.message as Record<string, unknown> | undefined
          if (message?.role === 'assistant') {
            streamingContentRef.current = ''
            messageIdRef.current++
            const newMsg: PiMessage = {
              id: `msg-${messageIdRef.current}`,
              role: 'assistant',
              content: '',
              timestamp: Date.now(),
              isStreaming: true,
            }
            setState((prev) => ({
              ...prev,
              messages: [...prev.messages, newMsg],
              isStreaming: true,
            }))
          }
          break
        }

        case 'message_end': {
          const msgEnd = event.data as Record<string, unknown>
          const message = msgEnd?.message as Record<string, unknown> | undefined
          if (message?.role === 'assistant') {
            // 用最后累积的 content 设置消息内容
            const finalContent = streamingContentRef.current
            streamingContentRef.current = ''
            setState((prev) => {
              const msgs = [...prev.messages]
              const last = msgs[msgs.length - 1]
              if (last && last.isStreaming) {
                msgs[msgs.length - 1] = {
                  ...last,
                  content: finalContent || last.content,
                  isStreaming: false,
                }
              }
              return { ...prev, messages: msgs, isStreaming: false }
            })
          }
          break
        }

        case 'agent_start':
          setState((prev) => ({ ...prev, isStreaming: true, error: null }))
          break

        case 'agent_end':
          setState((prev) => ({ ...prev, isStreaming: false }))
          break

        case 'tool_execution_start': {
          const toolData = event.data as Record<string, unknown>
          if (toolData?.toolName) {
            messageIdRef.current++
            const toolMsg: PiMessage = {
              id: `tool-${messageIdRef.current}`,
              role: 'tool',
              content: `🔧 执行工具: ${toolData.toolName}`,
              timestamp: Date.now(),
            }
            setState((prev) => ({ ...prev, messages: [...prev.messages, toolMsg] }))
          }
          break
        }
      }
    })

    const unsubStatus = window.piAPI.onStatus((statusData: unknown) => {
      const status = statusData as {
        model?: string
        isStreaming?: boolean
        tokenUsage?: { input: number; output: number }
        cost?: number
      }
      if (!status) return
      setState((prev) => ({
        ...prev,
        model: status.model ?? prev.model,
        isStreaming: status.isStreaming ?? prev.isStreaming,
        tokenUsage: status.tokenUsage ?? prev.tokenUsage,
        cost: status.cost ?? prev.cost,
      }))
    })

    const unsubError = window.piAPI.onError((error: string) => {
      streamingContentRef.current = ''
      setState((prev) => ({ ...prev, error, isStreaming: false }))
    })

    return () => {
      unsubEvent()
      unsubStatus()
      unsubError()
    }
  }, [state.initialized])

  // 发送消息
  const sendMessage = useCallback(async (text: string) => {
    if (!text.trim()) return

    messageIdRef.current++
    const userMsg: PiMessage = {
      id: `msg-${messageIdRef.current}`,
      role: 'user',
      content: text,
      timestamp: Date.now(),
    }

    setState((prev) => ({
      ...prev,
      messages: [...prev.messages, userMsg],
    }))

    try {
      await window.piAPI.prompt(text)
    } catch (err) {
      setState((prev) => ({ ...prev, error: String(err), isStreaming: false }))
    }
  }, [])

  // 中止
  const abort = useCallback(async () => {
    streamingContentRef.current = ''
    await window.piAPI.abort()
    setState((prev) => ({ ...prev, isStreaming: false }))
  }, [])

  // 清除消息
  const clearMessages = useCallback(() => {
    streamingContentRef.current = ''
    messageIdRef.current = 0
    setState((prev) => ({ ...prev, messages: [] }))
  }, [])

  return {
    ...state,
    init,
    sendMessage,
    abort,
    clearMessages,
  }
}
