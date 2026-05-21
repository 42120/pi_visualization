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
  getAllProviders: () => Promise<{ success: boolean; providers?: unknown[]; error?: string }>
  setApiKey: (provider: string, key: string) => Promise<{ success: boolean; error?: string }>
  removeApiKey: (provider: string) => Promise<{ success: boolean; error?: string }>
  getOAuthProviders: () => Promise<{ success: boolean; oauthProviders?: unknown[]; error?: string }>
  oauthLogin: (providerId: string) => Promise<{ success: boolean; error?: string }>
  oauthLogout: (provider: string) => Promise<{ success: boolean; error?: string }>
  getAllModels: () => Promise<{ success: boolean; models?: unknown[]; error?: string }>
  refreshModels: () => Promise<{ success: boolean; models?: unknown[]; error?: string }>
  onEvent: (callback: (event: unknown) => void) => () => void
  onStatus: (callback: (status: unknown) => void) => () => void
  onError: (callback: (error: string) => void) => () => void
  onAuthStatusChanged: (callback: (status: unknown) => void) => () => void
  onOAuthProgress: (callback: (message: string) => void) => () => void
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

  // 认证管理
  getAllProviders: () => ipcRenderer.invoke('pi:auth:getAllProviders'),
  setApiKey: (provider: string, key: string) => ipcRenderer.invoke('pi:auth:setApiKey', provider, key),
  removeApiKey: (provider: string) => ipcRenderer.invoke('pi:auth:removeApiKey', provider),
  getOAuthProviders: () => ipcRenderer.invoke('pi:auth:getOAuthProviders'),
  oauthLogin: (providerId: string) => ipcRenderer.invoke('pi:auth:oauthLogin', providerId),
  oauthLogout: (provider: string) => ipcRenderer.invoke('pi:auth:oauthLogout', provider),

  // 模型管理
  getAllModels: () => ipcRenderer.invoke('pi:models:getAll'),
  refreshModels: () => ipcRenderer.invoke('pi:models:refresh'),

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
  onAuthStatusChanged: (callback: (status: unknown) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: unknown) => callback(data)
    ipcRenderer.on('pi:auth:statusChanged', handler)
    return () => ipcRenderer.removeListener('pi:auth:statusChanged', handler)
  },
  onOAuthProgress: (callback: (message: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: string) => callback(data)
    ipcRenderer.on('pi:auth:oauthProgress', handler)
    return () => ipcRenderer.removeListener('pi:auth:oauthProgress', handler)
  },
} satisfies PiAPI)
