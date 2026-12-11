<div align="center">
  <img src="assets/logo.svg" alt="Midjourney Explore for Antigravity Logo" width="88" height="88" />
  <h1>Midjourney Explore for Antigravity</h1>
  <p><strong>基于 Google Antigravity（反重力）的 Midjourney 全功能伴侣插件</strong></p>
  <p>
    <img alt="Platform" src="https://img.shields.io/badge/Platform-Google%20Antigravity%20MCP%20App-6366f1?style=flat-square" />
    <img alt="Midjourney" src="https://img.shields.io/badge/Midjourney-V9%20%7C%20V8.2%20%7C%20Niji%207%20%7C%20Video%20%7C%20Moodboards-38bdf8?style=flat-square" />
    <img alt="Bridge" src="https://img.shields.io/badge/Sync-Chrome%20MV3%20Local%20RPC-10b981?style=flat-square" />
    <img alt="Version" src="https://img.shields.io/badge/Version-3.1.0-64748b?style=flat-square" />
    <img alt="License" src="https://img.shields.io/badge/License-MIT-94a3b8?style=flat-square" />
  </p>
</div>

---

**Midjourney Explore for Antigravity** 是一款严格遵循 **Google Antigravity（反重力）官方插件与 MCP App（SEP-1865 / `com.google.antigravity/ui`）规范** 开发的 Midjourney 左侧栏与对话侧边窗全功能伴侣插件。

针对 `alpha.midjourney.com` 原生限制 `X-Frame-Options: SAMEORIGIN` 与 Cloudflare 人机验证、无法直接 `<iframe>` 硬嵌的技术前提，本插件采用 **「Antigravity 原生 MCP App 工作台 + 本机 `127.0.0.1` Token 鉴权双向 RPC 桥 + 配套 Chrome MV3 扩展」** 架构——在不窃取 Cookie、不绕过 Cloudflare 的前提下，让你直接在反重力左侧插件栏内**实时读取并使用 Midjourney 网页端完整功能与真实生图模型**。

---

## 核心功能总结

### 1. ✨ 完整「生图 Create」工作台（直连网页端真实模型 + 全套后处理）
- **完整对齐 Midjourney 网页端生图模型与参数**：
  - 模型与模式：完整内置 **`Model v 9`（最新默认）** / **`v 8.2`** / **`v 8.1`** / **`v 8.0`** / `v 7` / **`Niji 7`** / `Niji 6` / `v 6.1` / `v 6` / `v 5.2`，并支持**从 Chrome 网页端动态嗅探新模型 + 自定义版本号输入框**（后续发布 `v 9.1` / `v 10` 无需改插件即可直接输入使用）；支持 **V9 `🧠 Thinking`（`--thinking` 深度思考模式）**、`Standard` / `Raw`、`Personalize --p` 全局开关、`Draft` 草图、`Tile` 无缝、`Stealth` 私密、`Fast / Relax / Turbo` 速度、质量 `--q`、批量 `--r` 及 **Video Animate（Low / High Motion）**；
  - 画幅与美学滑杆：9 档常用画幅预设（`9:16` 到 `21:9`）+ 自定义 `--ar`、**Stylization（`--s` 0–1000）**、**Weirdness（`--w` 0–3000）**、**Variety / Chaos（`--c` 0–100）**、负面词 `--no`、固定 `Seed` 与参考权重（`--sw` / `--iw` / `--ow` / `--cw`）；
  - 快捷参数配方：内置电影宽银幕 v9、深度思考 v9 Thinking、经典风格 v8.2、二次元 Niji 7、无缝材质 Tile 一键套用，底部实时预览最终拼装命令。
- **多槽参考托盘 + 本地图片直传垫图**：支持挂载灵感库作品、手动 URL/`--sref`/`--oref`/`--cref`、任意 **Moodboard（自动输出 `--p <code>`）**，更支持 **「+ 本地上传垫图」**——提交时由 Chrome 扩展通过 `DataTransfer` / 剪贴板直接将本机图片附加到 Midjourney 网页端 Imagine 输入框。
- **网页端提交执行、自动回传与完整后处理操作栏**：
  - 点击 **「🚀 提交到 Midjourney 网页端生图」** 后，扩展自动在你已登录的 Chrome `alpha.midjourney.com/imagine` 提交生成，并将 4 宫格成图缓存回侧栏；
  - 支持 **「🔄 从网页端读取我的历史出图」** 拉取你在网页端已生成的历史作品；
  - 每张成图卡片与详情抽屉均内置完整网页后处理操作栏：**`4K 放大（V9 4K Upscaler）`**、**`U·精细放大`**、**`U·创意放大`**、**`V·微调`**、**`V·强变`**、**`Rerun 重抽`**、**`Zoom 1.5x / 2x`**、**`Pan ← ↑ ↓ →`** 以及 **`🎬 Animate 转视频`**，点选即由 Chrome 在对应 Job 页触发并自动回传新结果。

![生图 Create 工作台全景（深色宿主主题）](docs/screenshots/01-create-studio.png)

---

### 2. 🧭 「灵感库 Explore」：网页端实时流 + 美术级视觉参考库
- **双视图无缝切换**：
  - **🌐 网页端实时 Explore**：直接在插件内切换 **`Top` / `Hot` / `Random` / `Likes`** 分区及站内搜索，一键拉取 `alpha.midjourney.com/explore` 最新实时作品流并在侧栏瀑布流浏览，每张实时图均可一键 `★ 收藏`、`✨ 复刻生图` 或 `🎨 挂载 --sref`；
  - **★ 我的永久收藏库**：配合 Chrome 网页端卡片悬停 **「+ 收进 Antigravity」**（+ 右下角 3 秒可选分组/情绪板/标签浮条 + 右键兜底 + 离线暂存队列），只收你挑中的精选作品。
- **本地原图缓存 + 视觉美术参考库增强**：
  - 原图与缩略图本地落盘至 `${PLUGIN_DATA}`（跨项目共享，经 app-only 工具以 `data:` URL 渲染，彻底免受 CDN 防盗链、过期链接与严格 CSP 影响，且对话 Agent 可直接读取本地原图）；
  - **MJ 参数自动拆解**：自动解析 `--sref`、`--p`、`--ar`、`--v`、`--niji`、`--raw`、`--s`、`--c`、`--w`、`--no` 等参数支持逐项一键复制（兼容全角破折号 `—ar` 归一化）；
  - **5 色主色调色卡与 9 大色系筛选**：纯 JS 像素量化自动提取每张图的 5 色 HEX 色卡，支持按**红/橙/黄/绿/青/蓝/紫/粉/黑白灰**色系、关键词、`--sref`、画幅、自定义分组与标签组合检索；
  - **多图并排对比视图 & 详情抽屉**：勾选 ≥2 张即可并排对比画面、色卡与参数规律；详情抽屉支持编辑备注与标签、一键复用参数去生图、直接执行网页后处理、一键导出到工作区或发进对话。

![灵感库瀑布流、主色系筛选与详情抽屉（含色卡/参数拆解/网页后处理）](docs/screenshots/02-explore-gallery-detail.png)

---

### 3. 🎨 「情绪板 Moodboards」：网页同步 + 2×2 拼贴 + 整板色卡圣经
- **本地自建 + 网页 `/personalize` 一键双向同步**：
  - 在情绪板页点击 **「🔄 一键从网页端读取全部 Moodboards」**（或在 Chrome 访问 `alpha.midjourney.com/personalize` 点左下角悬浮按钮），即可同步你账号下的全部网页端 Moodboards、官方 `--p` 代码与参考图；
  - 也支持在插件内本地自建情绪板、从灵感库批量挑图入板，或直接拖入多张本地图片归档。
- **视觉画风管理与一键创作接力**：
  - 自动生成 **2×2 真实缩略图拼贴封面** 与 **整板聚合 6 色主色调色卡**；
  - 支持一键 **「✨ 用此 Moodboard 去生图」**（自动挂载 `--p <code>`，无官方代码时自动挂载板内参考图作为风格参考）；
  - 支持一键 **「📦 导出整板到工作区」**（导出全部本地原图与 `moodboard.json` 风格档案）以及在对话侧边窗一键 **「💬 整板发进对话」**。

![情绪板 Moodboards 2×2 拼贴封面与整板 6 色聚合色卡](docs/screenshots/03-moodboards.png)

---

### 4. 🌗 严格跟随反重力宿主主题 & 双入口对话/工作区联动
- **原生双入口挂载**：
  - `global`：**左侧插件栏全屏工作台**（宽屏 4 列响应式瀑布流，专注生图、刷 Explore 与整理 Moodboards）；
  - `aux_pane`：**对话右侧辅助窗（`+` → Midjourney Explore）**，自动启用 `updateModelContext` 与 `sendMessage`——支持单张/多张一键附着为下条消息上下文，或直接发进当前对话做**提示词反推 / 电影分镜设计 / 多图风格对比分析 / Prompt 润色**。
- **严格响应宿主明暗主题**：通过 `@modelcontextprotocol/ext-apps` 监听 `onhostcontextchanged`，动态绑定 Antigravity 宿主 CSS 变量（`--color-background-*` / `--color-text-*` / `--color-border-*` / `--font-sans`），深浅主题无缝融合。
- **防覆盖工作区导出 & Agent 联动工具**：
  - 自动探测当前工作区下的 `videoStyle/` 画风分类目录（亦支持任意自定义子目录），导出原图与 `.mj.json` / `moodboard.json` 元数据时严格遵守**不覆盖已有文件**纪律；
  - 暴露 `open_midjourney_explore`、`search_midjourney_library`、`get_midjourney_item`、`list_midjourney_moodboards`、`create_midjourney_moodboard`、`submit_midjourney_imagine`、`list_midjourney_generations`、`sync_midjourney_web`、`export_midjourney_item` 等模型工具，并内置 [rules/AGENTS.md](rules/AGENTS.md) 让反重力对话自动按需调度。

![浅色宿主主题下的网页端实时 Explore 作品流（支持 Top / Hot / Random / Likes 切换）](docs/screenshots/04-explore-live-light.png)

---

## 架构概览

```mermaid
flowchart LR
  subgraph AGY["Google Antigravity（反重力）宿主"]
    Sidebar["左侧栏 (global) / 对话侧边窗 (aux_pane)"]
    Chat["反重力对话 Agent (受 rules/AGENTS.md 路由)"]
  end

  subgraph Plugin["midjourney-explore 插件"]
    UI["单文件 MCP App UI (dist/app.html)\n生图 Create · 灵感库 Explore · 情绪板 Moodboards"]
    Server["MCP Server (dist/server.mjs)\n9 个模型工具 · 17 个 app_* 工具 · LibraryStore"]
    Bridge["本机同步桥 (127.0.0.1:47821)\nToken 鉴权 · chrome-extension Origin 校验 · 双向 RPC 队列"]
  end

  subgraph Chrome["用户本机 Google Chrome（已正常登录）"]
    Ext["Chrome MV3 同步扩展 (chrome-extension/)\n自动读取 local-config.json 免填 Token 配对"]
    Web["alpha.midjourney.com\n/explore · /imagine · /personalize · /jobs"]
  end

  Sidebar <-->|postMessage / ext-apps SDK| UI
  UI <-->|app.callServerTool| Server
  Chat -->|open / search / submit / sync / export| Server
  Server <--> Bridge
  Bridge <-->|Loopback HTTP + X-MJ-Bridge-Token| Ext
  Ext <-->|只读 JSON 观察 + 官方输入框/按钮交互| Web
```

---

## 快速安装

### 环境要求
- **Google Antigravity**（支持 MCP Apps）
- **Node.js >= 22.0.0**
- **Google Chrome**（用于登录你自己的 Midjourney 网页账号并加载配套本地扩展）

### 1. 一键安装插件到 Antigravity
```bash
git clone https://github.com/AresJimmy25/agy-midjourney-explore.git midjourney-explore
cd midjourney-explore
npm install
npm run install:local
```

`npm run install:local` 会自动完成：
1. 生成 Chrome 扩展 PNG 图标、编译 MCP 服务端（`dist/server.mjs`）与单文件离线前端（`dist/app.html`）；
2. 将当前仓库软链接到 `~/.gemini/config/plugins/midjourney-explore`（Antigravity 自动发现，无需手动修改配置）。

### 2. 10 秒加载配套 Chrome 本地扩展（免手抄 Token）
1. 启动 Antigravity 并点开左侧栏 **Midjourney Explore**（服务端启动后会自动将本机配对配置以 `0600` 权限写入 `chrome-extension/local-config.json`，**无需手动复制粘贴 Token**）。
2. 在 Chrome 地址栏打开 `chrome://extensions`，打开右上角 **开发者模式**。
3. 点击 **加载已解压的扩展程序**（或直接拖拽文件夹），选择仓库内的 `chrome-extension/` 目录。
4. 在 Chrome 正常登录并打开 `https://alpha.midjourney.com/explore?tab=top`，回到 Antigravity 左侧栏看到右上角变绿显示 **「Chrome 已连线」** 后，点击 **「🔄 读取网页端」** 即可开始使用！

---

## 开发与测试

```bash
# TypeScript 严格类型检查
npm run typecheck

# 生成扩展图标并打包服务端与单文件 MCP App HTML
npm run build

# 运行全链路自动化测试（MCP stdio 握手、桥接鉴权/Origin 拦截、抓图去重、
# Moodboards 同步与色卡聚合、Imagine 队列与结果回传、实时 Explore 流、防覆盖导出）
npm test
```

---

## 安全与合规边界
- **零反爬绕过、零 Cookie 窃取**：严格尊重 `alpha.midjourney.com` 的登录认证与 Cloudflare 人机验证；所有生图、后处理与数据同步均经用户在真实 Chrome 正常登录的标签页完成，遇到未登录或人机验证会如实提示用户手动处理。
- **最小权限与本机隔离**：HTTP 同步桥仅绑定回环地址 `127.0.0.1`（不暴露局域网），所有写接口强制校验 `X-MJ-Bridge-Token`（恒定时间比对）与 `chrome-extension://` Origin；自动配对文件 `chrome-extension/local-config.json` 权限为 `0600`、已被 `.gitignore` 严格忽略且不列入 `web_accessible_resources`。
- **数据落盘隔离**：所有收藏原图、缩略图、Moodboards 与桥接令牌均保存在 Antigravity 分配的 `${PLUGIN_DATA}` 持久化目录中，绝不污染工作区或源码仓库。

## License
[MIT](LICENSE)
