# Pi Desktop 🖥️🤖

> Historical Electron documentation. Use the
> [current repository README](../README.md) and
> [current-version map](../docs/current-version.md) for the npm application.
> Commands and versions below describe retained desktop code.

> **Pi Coding Agent 的可视化桌面操作系统**

Pi Desktop 是一个基于 [Electron](https://www.electronjs.org/) + [React](https://react.dev/) + [TypeScript](https://www.typescriptlang.org/) 构建的桌面应用，为 [Pi Coding Agent](https://pi.dev) 提供图形化操作界面。

将终端里的 AI 编程助手带到桌面窗口，告别黑底白字的命令行，享受现代化的交互体验。

---

## ✨ 功能详解

### 💬 AI 对话面板

核心交互界面，与 Pi Coding Agent 进行自然语言编程对话。

| 特性 | 说明 |
|------|------|
| **流式输出** | AI 思考过程逐字实时显示，打字机效果 |
| **消息历史** | 自动保存当前会话的所有对话记录 |
| **Enter 发送** | 回车直接发送，Shift+Enter 换行 |
| **多角色显示** | 用户 / AI / 工具调用三种消息样式区分 |
| **空状态引导** | 首次打开时显示使用提示 |
| **自动滚动** | 新消息自动滚动到最底部 |
| **加载动画** | AI 思考时显示脉冲状态提示和闪烁光标 |

### ⏹️ 中止控制

AI 思考或执行工具过程中，可随时打断。

| 特性 | 说明 |
|------|------|
| **一键中止** | 点击「中止」按钮立即打断当前操作 |
| **状态同步** | 中止后 UI 状态（按钮、状态栏）自动恢复 |
| **安全中断** | 通过 pi SDK 的 `session.abort()` 安全停止 |

### 📁 文件浏览器

侧边栏树形文件浏览，快速查看项目结构。

| 特性 | 说明 |
|------|------|
| **树形目录** | 可展开/折叠的目录树 |
| **文件图标** | 根据文件类型显示不同图标（TS/TSX/JSON 等） |
| **路径显示** | 顶部显示当前工作目录路径 |
| **统计信息** | 底部显示文件/文件夹数量统计 |
| **快速切换** | 点击侧边栏标签在对话和文件浏览间切换 |

### ⚙️ 模型切换

在已配置的可用模型间一键切换。

| 特性 | 说明 |
|------|------|
| **模型列表** | 自动检测所有已配置的可用模型 |
| **单选切换** | 点击 radio 按钮即时切换模型 |
| **状态反馈** | 切换中/切换完成的状态提示 |
| **持久化** | 通过 pi SDK 的 `session.setModel()` 无缝切换 |

### 📊 状态栏

底部状态栏实时显示系统运行状态。

| 特性 | 说明 |
|------|------|
| **模型名称** | 当前使用的 AI 模型（如 `anthropic/claude-sonnet-4`） |
| **工作状态** | 绿色脉冲圆点表示 AI 正在工作 |
| **Token 用量** | 输入/输出 Token 数量统计 |
| **费用统计** | 当前会话累计花费（USD） |
| **消息计数** | 当前会话消息总数 |
| **版本号** | 应用版本标识 |

### 🎨 深色主题

VS Code 风格暗色主题，护眼舒适。

| 特性 | 说明 |
|------|------|
| **CSS 变量** | 全局主题通过 CSS 自定义属性管理 |
| **语义色** | 主色/次要色/强调色/成功/警告/错误等语义化色彩 |
| **统一间距** | 基于 CSS 变量的统一间距系统 |
| **圆角体系** | 小/中/大三级圆角统一风格 |
| **等宽字体** | 代码和工具输出使用等宽字体 |
| **自定义滚动条** | 深色风格滚动条，与主题统一 |

### 🪟 桌面原生体验

Electron 原生窗口，操作系统级集成。

| 特性 | 说明 |
|------|------|
| **独立窗口** | 脱离终端独立运行 |
| **自定义标题栏** | 顶部标签导航栏（对话 / 文件 / 设置） |
| **最小窗口限制** | 最小 900×600 保证界面完整 |
| **任务栏集成** | 系统任务栏图标和管理 |
| **开发/生产模式** | 开发时连接 Vite HMR，生产时加载本地文件 |

---

## 🏗️ 架构

### 进程模型

```
┌───────────────────────────────────────────────────┐
│                  Electron 主进程                     │
│                                                     │
│  electron/main.ts                                    │
│  ├── BrowserWindow 管理                              │
│  ├── IPC 处理器 (ipcMain.handle)                     │
│  │   ├── pi:init        → 初始化 pi 会话              │
│  │   ├── pi:prompt      → 发送 prompt                 │
│  │   ├── pi:steer       → 流式输出中插入指令           │
│  │   ├── pi:followUp    → 完成后执行                  │
│  │   ├── pi:getModels   → 获取可用模型列表            │
│  │   ├── pi:setModel    → 切换模型                    │
│  │   ├── pi:abort       → 中止当前操作                │
│  │   └── pi:getSessionInfo → 获取会话信息             │
│  └── electron/pi-bridge.ts                           │
│      └── createPiBridge()                            │
│          ├── createAgentSession()  ← pi SDK          │
│          ├── session.subscribe()   ← 事件监听         │
│          └── session.prompt()      ← AI 交互          │
│                                                     │
├────────────────── IPC (contextBridge) ─────────────┤
│                                                     │
│                  Electron 渲染进程                     │
│                                                     │
│  src/                                               │
│  ├── App.tsx                    ← 主布局              │
│  ├── hooks/usePiSession.ts     ← 状态管理 Hook       │
│  └── components/                                     │
│      ├── ChatPanel.tsx          ← 对话界面            │
│      ├── FileExplorer.tsx       ← 文件浏览器          │
│      ├── StatusBar.tsx          ← 状态栏              │
│      └── SettingsPanel.tsx      ← 设置面板            │
└───────────────────────────────────────────────────┘
```

### 数据流

```
用户输入 → usePiSession.sendMessage()
         → window.piAPI.prompt(text)    [IPC invoke]
         → pi-bridge.session.prompt()   [pi SDK]
         → AI 响应 + 工具调用
         → session.subscribe() 事件     [pi SDK 事件]
         → window.piAPI.onEvent()       [IPC send]
         → usePiSession 状态更新
         → React 组件重新渲染
```

### 技术栈

| 层 | 技术 | 说明 |
|----|------|------|
| 桌面框架 | Electron 42 | 跨平台桌面应用壳 |
| 前端框架 | React 18 + TypeScript | 声明式 UI 开发 |
| 构建工具 | Vite 8 + vite-plugin-electron | 快速构建 & 热更新 |
| AI 引擎 | @earendil-works/pi-coding-agent 0.75.x | pi SDK (ESM-only) |
| 模型工具 | @earendil-works/pi-ai 0.75.x | 模型查询和费用计算 |
| 状态管理 | React Hooks (usePiSession) | 自定义 Hook 管理会话状态 |
| 进程通信 | ipcMain / ipcRenderer + contextBridge | 安全的进程间通信 |
| 打包工具 | electron-builder | Windows/macOS/Linux 打包 |

### ESM 兼容性说明

> `@earendil-works/pi-coding-agent` 是 **ESM-only 包**（package.json 中 `"type": "module"`，`"exports"` 只有 `"import"` 入口）。

Pi Desktop 的解决方案：
- 主进程编译为 **CJS 格式**（Electron 主进程的标准格式）
- pi SDK **不打包进主进程**，通过 `rollupOptions.external` 保持外部引用
- 运行时使用 `await import()` **动态加载** ESM 模块
- Vite 配置 `dynamicImportInCjs: true`，保留 `import()` 语法不被转成 `require()`
- Node.js 原生支持从 CJS 中动态 `import()` ESM 模块

```typescript
// pi-bridge.ts 中的导入方式
const [
  { AuthStorage, createAgentSession, ModelRegistry, SessionManager },
  { getModel },
] = await Promise.all([
  import('@earendil-works/pi-coding-agent'),  // ✅ 动态 import
  import('@earendil-works/pi-ai'),             // ✅ 动态 import
])
```

---

## 🚀 快速开始

### 前置条件

- **Node.js** >= 18（推荐 20+）
- **npm** >= 9
- **Pi Coding Agent** API Key（参见[配置 API Key](#%EF%B8%8F-配置-api-key)）

### 安装 & 运行

```bash
# 1. 进入项目目录
cd pi-desktop

# 2. 安装依赖（如果还没装）
npm install

# 3. 启动开发模式（自动打开 Electron 窗口 + 热更新）
npm run dev
```

> 首次启动 Electron 可能需要下载二进制文件，稍等片刻即可。
> 窗口弹出后如果显示「正在初始化」，说明正在连接 pi SDK。如果长时间卡住，检查 API Key 是否已配置。

### 构建 & 打包

```bash
# 构建生产版本（渲染进程 + 主进程）
npm run build

# 打包为 Windows 安装程序 (NSIS)
npm run electron:build:win

# 打包后的文件在 release/ 目录下
```

---

## 📁 项目结构

```
pi-desktop/
│
├── package.json                  # 项目配置 & 依赖
├── vite.config.ts                # Vite + Electron 构建配置
│   ├── @vitejs/plugin-react      # React 支持
│   ├── vite-plugin-electron      # Electron 主进程编译
│   │   ├── onstart.startup()     # 开发时自动启动 Electron
│   │   └── rollupOptions.external # 外部化 ESM-only 包
│   └── dynamicImportInCjs: true  # 保留动态 import()
│
├── tsconfig.json                 # TypeScript 配置
├── index.html                    # 入口 HTML
├── .gitignore
├── README.md                     # 项目说明文档
│
├── electron/                     # 主进程代码（Node.js 环境）
│   ├── main.ts                   # Electron 窗口管理 & IPC 注册
│   ├── preload.ts                # contextBridge 安全桥接
│   ├── pi-bridge.ts              # pi SDK 封装 & 事件转发
│   └── types.ts                  # 桥接层类型定义
│
├── src/                          # 渲染进程代码（React 环境）
│   ├── main.tsx                  # React 入口
│   ├── App.tsx                   # 主布局（标题栏 + 侧边栏 + 聊天区）
│   ├── App.css                   # 布局样式
│   ├── vite-env.d.ts             # Vite 类型声明
│   │
│   ├── types/
│   │   └── global.d.ts           # Window.piAPI 接口类型
│   │
│   ├── hooks/
│   │   └── usePiSession.ts       # Pi 会话状态管理 Hook
│   │       ├── init()            # 初始化 pi 会话
│   │       ├── sendMessage()     # 发送消息
│   │       ├── abort()           # 中止操作
│   │       ├── clearMessages()   # 清空对话
│   │       └── 状态:              messages, isStreaming, model,
│   │                             tokenUsage, cost, error
│   │
│   ├── components/
│   │   ├── ChatPanel.tsx         # 对话面板（消息列表 + 输入框）
│   │   ├── ChatPanel.css
│   │   ├── FileExplorer.tsx      # 文件浏览器（树形目录）
│   │   ├── FileExplorer.css
│   │   ├── StatusBar.tsx         # 状态栏（模型/Token/费用）
│   │   ├── StatusBar.css
│   │   ├── SettingsPanel.tsx     # 设置面板（模型切换/会话管理）
│   │   └── SettingsPanel.css
│   │
│   └── styles/
│       └── global.css            # 全局样式 & CSS 变量主题
│
├── resources/
│   └── icon.png                  # 应用图标
│
├── dist/                         # 构建产物 - 渲染进程
├── dist-electron/                # 构建产物 - 主进程
└── release/                      # electron-builder 打包输出
```

---

## 🔧 扩展指南

### 添加新的 IPC 处理器

在 `electron/main.ts` 中注册新的 IPC handler：

```typescript
// electron/main.ts
ipcMain.handle('my:customAction', async (_event, args) => {
  // 调用 pi SDK 或执行 Node.js 操作
  const result = await piBridge?.someMethod(args)
  return { success: true, result }
})
```

在 `electron/preload.ts` 中暴露给渲染进程：

```typescript
// electron/preload.ts
myCustomAction: (args: string) => ipcRenderer.invoke('my:customAction', args)
```

在 React 组件中调用：

```typescript
const result = await window.piAPI.myCustomAction('data')
```

### 监听 pi 事件

pi SDK 提供了丰富的事件订阅，可在 `electron/pi-bridge.ts` 中扩展：

```typescript
// pi SDK 事件类型
session.subscribe((event) => {
  // agent_start / agent_end    — Agent 生命周期
  // turn_start / turn_end      — 单个轮次
  // message_start / message_update / message_end — 消息流
  // tool_execution_start / update / end — 工具调用
  // queue_update               — 消息队列变化
  // compaction_start / end     — 上下文压缩
})
```

在渲染进程中通过 `usePiSession` Hook 已自动处理了核心事件，你也可以监听原始事件：

```typescript
useEffect(() => {
  const unsub = window.piAPI.onEvent((event) => {
    if (event.type === 'tool_execution_start') {
      console.log('工具开始执行:', event.data.toolName)
    }
  })
  return () => unsub()
}, [])
```

---

## ⚙️ 配置 API Key

Pi Desktop 基于 pi 的认证系统，支持以下方式配置：

### 1️⃣ 环境变量（推荐）

```bash
# Windows (cmd)
set ANTHROPIC_API_KEY=sk-ant-...
set OPENAI_API_KEY=sk-...

# Windows (PowerShell)
$env:ANTHROPIC_API_KEY="sk-ant-..."
```

### 2️⃣ 全局配置文件

pi 会自动在 `~/.pi/agent/auth.json` 中存储凭据：

```json
{
  "anthropic": {
    "apiKey": "sk-ant-..."
  },
  "openai": {
    "apiKey": "sk-..."
  }
}
```

### 3️⃣ OAuth 登录

在终端直接运行 `pi`，使用 `/login` 命令通过浏览器 OAuth 登录。登入后凭据保存在 `~/.pi/agent/auth.json`，Pi Desktop 会自动读取。

---

## 📜 可用脚本

| 命令 | 说明 |
|------|------|
| `npm run dev` | 启动 Vite 开发服务器 + Electron（热更新） |
| `npm run build` | TypeScript 检查 + 构建生产版本 |
| `npm run preview` | 预览构建结果 |
| `npm run electron:build` | 构建 + electron-builder 打包 |
| `npm run electron:build:win` | 构建 + 打包为 Windows 安装程序 |

---

## 🗺️ 路线图

### UI / 交互增强
- [ ] **真实文件浏览** — 通过 Node.js fs 模块读取真实文件系统
- [ ] **代码编辑器** — 集成 Monaco Editor 实现代码预览和编辑
- [ ] **拖拽上传** — 拖拽文件到聊天面板上传给 AI 分析
- [ ] **多面板布局** — 可拖拽调整的分屏/多面板布局
- [ ] **会话历史** — 保存和恢复历史对话，会话管理界面

### 功能增强
- [ ] **Git 集成** — 在状态栏显示分支/变更状态
- [ ] **自定义主题** — 用户可切换/创建主题
- [ ] **扩展市场** — 安装和管理第三方 Pi Packages
- [ ] **终端面板** — 内置终端，实时查看命令执行

### 工程化
- [ ] **macOS 打包** — 支持 dmg 打包和签名
- [ ] **Linux 打包** — 支持 AppImage / deb 打包
- [ ] **自动更新** — electron-updater 自动更新机制
- [ ] **单元测试** — 主进程和渲染进程测试覆盖

---

## 📄 许可证

MIT License

---

## 🙏 致谢

- [Pi Coding Agent](https://pi.dev) — 强大的 AI 编码助手
- [Electron](https://www.electronjs.org/) — 跨平台桌面框架
- [React](https://react.dev/) — UI 库
- [Vite](https://vitejs.dev/) + [vite-plugin-electron](https://github.com/electron-vite/vite-plugin-electron) — 构建工具链
