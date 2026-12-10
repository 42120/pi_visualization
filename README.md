# Pi WebUI

基于官方 Pi 1.8.0 SDK（`@earendil-works/pi-coding-agent`）构建的独立、低开销现代化浏览器工作台。  
Pi CLI 与 Pi WebUI 相互独立运行，完全共用主机原生的 `~/.pi/agent` 配置、模型、认证凭据、扩展插件、Prompt 模板、Skills、指令文档与 JSONL 会话历史。

> **许可说明 / License**：本项目采用 **非商业源码许可协议（Non-Commercial License）**。个人学习、科研及非商业自部署与二次开发免费开放；禁止未经书面授权的商业销售、收费商业 SaaS 托管及商业化再分发。完整条款见 [LICENSE](LICENSE)。

---

## 核心特性

### 1. 原生 Pi 1.8.0 能力完整适配
- **配置与历史零入侵共用**：默认读取 `~/.pi/agent`（支持 `PI_CODING_AGENT_DIR` / `--agent-dir`、`--session-dir`、`--history-dir`）；历史对话自动按其记录的 `cwd` 恢复，打开历史会话即时直达底部并可无缝续接。
- **低开销增量同步**：轻量 `state` 增量通道 + 流式 RAF 批处理与长列表 `content-visibility: auto` 优化；支持模型/思考等级（会话级与全局持久化）、单个工具实时开关（`setTools`）、`!` / `!!` 本地 Bash 执行、等待队列插话/清空放回。
- **分支管理与会谈操控**：对齐 Pi CLI `/tree` 的分支树视图（当前分支优先、单链扁平防偏移、自动定位当前终点、关键词检索与筛选），支持消息编辑、重新生成、节点标记（`label`）、分叉（`fork`）、克隆、压缩与 HTML 导出。

### 2. Pi 插件体系通用适配与可视管理
- **基础组件行为兼容**：Worker 侧完整实现虚拟 84 列终端、`OverlayHandle`、标准 `Keybindings` 键值匹配、组件工厂型 `setWidget`（实时刷新与 `dispose()`）、可交互 `ctx.ui.custom()`（键盘与按钮透传 `sendKey`）、多行 `ctx.ui.notify` 弹窗、系统状态栏（`setStatus`）及 `setEditorText` / `pasteToEditor` / `getEditorText` 缓冲一致性。
- **设置页插件中心（设置 → 插件与运行）**：未启动 Agent 即可通过原生 `DefaultPackageManager` 查看内置、用户级、项目级及包内插件列表；支持原生 `+`/`-` 开关持久化到 `settings.json`、查看每个插件注册的工具描述/斜杠命令/快捷键，以及配置 `defaultProjectTrust` 与 `quietStartup`。

### 3. 现代化工作台体验
- **项目与导航**：支持卡片/列式项目视图与按名称/使用时间排序；新对话欢迎区与文件夹选择弹窗支持一键切换最近项目；精简顶栏与无遮挡对话展示区，支持浅色 / 深色 / 跟随系统主题与紧凑密度；`⌘/Ctrl + K` 全局命令面板支持搜索切换项目、历史会话、设置与所有已注册 `/` 命令。
- **自定义资源编辑器**：在「自定义」页可视化创建、编辑、启停 Skills 与 `AGENTS.md` / `SYSTEM.md` 等指令文件，内置修订冲突校验与私有备份恢复。

### 4. 多方式鉴权、API Key 调用与 Host 监听配置
- **多模式登录**：支持主机随机连接密钥、一次性 5 分钟设备配对码、以及在「设置 → 设备与安全」配置的 **登录密码（`scrypt`）+ RFC 6238 TOTP 动态口令（2FA）**。
- **作用域 API Key 与面板直达**：支持签发指定权限（`read` / `operate` / `approve` / `admin`）的 `piw_` 前缀 API Key；既可用于脚本 `Authorization: Bearer <key>` 鉴权，也可通过 `?key=<key>&view=...&tab=...&panel=...` URL 免密直达分支、文件、插件设置、运行列表或项目等指定面板（接入后自动从地址栏移除敏感参数）。
- **Host 网络与监听配置**：可在「设置 → 设备与安全」查看并配置监听地址（`host`）、端口（`port`）、额外允许跨域（`allowedOrigins`，即时生效）、私有加密网络非 TLS 开关（`allowInsecure`）及 TLS 证书路径，配置持久化于私有 `host.json`，CLI 启动时自动加载。

---

## 快速开始

环境要求：**Node.js 22.19+**（推荐 Node.js 24 LTS）与 npm。

### 开发模式

```sh
npm ci
npm run dev
```

- Host API 监听 `http://127.0.0.1:4317`，Vite 前端运行在 `http://127.0.0.1:5173`。
- 从主机私有状态目录的 `connection.json`（默认 `~/.local/state/pi-webui/connection.json`）获取连接密钥，或使用设置中配置的登录密码登录。

### 编译构建与运行

```sh
npm run build
npm start -- /absolute/path/to/project
# 或仅启动后台/前台服务但不自动打开浏览器标签页：
npm start -- serve /absolute/path/to/project --port 4317
```

浏览器关闭不会中断主机上正在运行的任务；停止 Host 服务时，原生会话历史已持久化至 JSONL。

### 远程访问常用参数

```sh
pi-webui serve /path/to/project \
  --host 0.0.0.0 \
  --tls-cert /path/to/cert.pem \
  --tls-key /path/to/key.pem \
  --root /path/to/allowed/projects
```

> 非本机回环地址监听必须配置 `--tls-cert` / `--tls-key`，或在私人加密内网（如 Tailscale / WireGuard）下显式传入 `--allow-insecure`（或在「设置 → 设备与安全」中保存至 `host.json`）。反向代理部署时请用 `--allow-origin` 或设置中的允许 Origin 列表声明精确来源。

---

## 工作区结构与打包

| 工作区 | 职责 | 说明 |
| --- | --- | --- |
| `@pi-webui/sdk` | 浏览器 / Node 类型化客户端与线协议 | 零运行时依赖 ESM + `.d.ts` |
| `@pi-webui/app` | CLI、HTTP/WS 鉴权服务端与 Pi SDK Worker | 内含静态 WebUI 产物与原生运行桥接 |
| `@pi-webui/web` | React 18 浏览器工作台 | 私有构建工作区，编译产物打包进 `@pi-webui/app` |

```sh
npm run typecheck
npm test
PI_WEBUI_TEST_EXTENSION_DIR=/path/to/pi-agent-extensions npm test
npm run check:packages
```

- `npm test` 使用隔离的临时配置、历史目录与进程内离线测试 Provider，不调用付费模型 API，也不修改真实 `~/.pi/agent`。
- `npm run check:packages` 会在 `artifacts/` 下生成 `@pi-webui/sdk` 与 `@pi-webui/app` 本地 `.tgz` 包，并在独立临时目录完成安装与端到端冒烟验证。

---

## 文档导航

- [当前版本基线与能力边界](docs/current-version.md)
- [整体架构设计](docs/ui-architecture.md)
- [SDK 与 HTTP/WS 协议契约](docs/sdk-contract.md)
- [原生资源管理说明](docs/resource-management.md)
- [工作台交互设计](docs/workbench-experience.md)
- [npm 打包设计](docs/npm-package-design.md)
- [全部文档索引](docs/README.md) · [开发协作规范](AGENTS.md)

> 注：仓库根目录下的 `src/`、`electron/` 与 `legacy/` 为早期桌面版留存参考，不参与当前 `packages/` 构建与运行。

---

## 开源与非商用许可（License）

本软件依据 [LICENSE](LICENSE) 授权发布：

- **允许**：个人使用、学术研究、非营利教学、个人自部署及基于非商业目的的源码修改与再分发（需保留完整版权与许可声明）。
- **禁止**：未经版权方书面授权的任何商业使用、商业分发、软件售卖、商业产品捆绑或收费 SaaS / 云服务托管。

Copyright © 2026 [lilongang (caigo33)](https://github.com/caigo33/pi_visualization).
