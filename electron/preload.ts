import { contextBridge, ipcRenderer } from 'electron'

// 类型定义
export interface PiAPI {
  init: () => Promise<{ success: boolean; info?: unknown; error?: string }>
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

// 通过 contextBridge 安全地暴露 API 给渲染进程
contextBridge.exposeInMainWorld('piAPI', {
  // 命令（渲染 → 主进程）
  init: () => ipcRenderer.invoke('pi:init'),
  prompt: (message: string) => ipcRenderer.invoke('pi:prompt', message),
  steer: (message: string) => ipcRenderer.invoke('pi:steer', message),
  followUp: (message: string) => ipcRenderer.invoke('pi:followUp', message),
  getModels: () => ipcRenderer.invoke('pi:getModels'),
  setModel: (modelId: string) => ipcRenderer.invoke('pi:setModel', modelId),
  abort: () => ipcRenderer.invoke('pi:abort'),
  getSessionInfo: () => ipcRenderer.invoke('pi:getSessionInfo'),

  // 事件监听（主进程 → 渲染进程）
  onEvent: (callback: (event: unknown) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: unknown) => callback(data)
    ipcRenderer.on('pi:event', handler)
    return () => ipcRenderer.removeListener('pi:event', handler)
  },
  onStatus: (callback: (status: unknown) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: unknown) => callback(data)
    ipcRenderer.on('pi:status', handler)
    return () => ipcRenderer.removeListener('pi:status', handler)
  },
  onError: (callback: (error: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: string) => callback(data)
    ipcRenderer.on('pi:error', handler)
    return () => ipcRenderer.removeListener('pi:error', handler)
  },
} satisfies PiAPI)
