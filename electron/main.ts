import { app, BrowserWindow, ipcMain } from 'electron'
import { join } from 'node:path'
import { createPiBridge, type PiBridge } from './pi-bridge'

let mainWindow: BrowserWindow | null = null
let piBridge: PiBridge | null = null

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    titleBarStyle: 'hiddenInset',
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
    show: false,
  })

  // 开发模式加载 Vite dev server，生产加载打包文件
  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL)
  } else {
    mainWindow.loadFile(join(__dirname, '../dist/index.html'))
  }

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show()
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

// ===== IPC 处理器 =====

function setupIPC() {
  // 初始化 pi 会话
  ipcMain.handle('pi:init', async () => {
    try {
      if (!piBridge) {
        piBridge = await createPiBridge({
          onEvent: (event) => {
            mainWindow?.webContents.send('pi:event', event)
          },
          onStatus: (status) => {
            mainWindow?.webContents.send('pi:status', status)
          },
          onError: (error) => {
            mainWindow?.webContents.send('pi:error', error)
          },
        })
      }
      const info = piBridge.getInfo()
      return { success: true, info }
    } catch (err) {
      return { success: false, error: String(err) }
    }
  })

  // 发送 prompt
  ipcMain.handle('pi:prompt', async (_event, message: string) => {
    try {
      await piBridge?.prompt(message)
      return { success: true }
    } catch (err) {
      return { success: false, error: String(err) }
    }
  })

  // 发送 steer 消息（在流式输出中插入指令）
  ipcMain.handle('pi:steer', async (_event, message: string) => {
    try {
      await piBridge?.steer(message)
      return { success: true }
    } catch (err) {
      return { success: false, error: String(err) }
    }
  })

  // 发送 followUp 消息
  ipcMain.handle('pi:followUp', async (_event, message: string) => {
    try {
      await piBridge?.followUp(message)
      return { success: true }
    } catch (err) {
      return { success: false, error: String(err) }
    }
  })

  // 获取模型列表
  ipcMain.handle('pi:getModels', async () => {
    try {
      const models = piBridge?.getAvailableModels() ?? []
      return { success: true, models }
    } catch (err) {
      return { success: false, error: String(err) }
    }
  })

  // 切换模型
  ipcMain.handle('pi:setModel', async (_event, modelId: string) => {
    try {
      await piBridge?.setModel(modelId)
      return { success: true }
    } catch (err) {
      return { success: false, error: String(err) }
    }
  })

  // 中止当前操作
  ipcMain.handle('pi:abort', async () => {
    try {
      await piBridge?.abort()
      return { success: true }
    } catch (err) {
      return { success: false, error: String(err) }
    }
  })

  // 获取会话信息
  ipcMain.handle('pi:getSessionInfo', async () => {
    try {
      const info = piBridge?.getSessionInfo()
      return { success: true, info }
    } catch (err) {
      return { success: false, error: String(err) }
    }
  })
}

// ===== 应用生命周期 =====

app.whenReady().then(() => {
  setupIPC()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  piBridge?.dispose()
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => {
  piBridge?.dispose()
})
