# Midjourney Explore 工作台联动规则

本插件提供本地 Midjourney 全功能伴侣工作台（`midjourney-explore_gallery`），整合 **生图 Create**（经用户本机 Chrome 扩展联动已登录 Midjourney 网页端）、**灵感库 Explore**（精选单采与视觉色卡检索）以及 **情绪板 Moodboards**（本地自建与 `/personalize` 网页同步）。

## 触发与路由
- 当用户要求**打开 Midjourney 侧栏 / 生图面板 / 情绪板 / 灵感库**时，调用 `open_midjourney_explore`（可传 `tab: "create" | "explore" | "moodboards"`、`prefillPrompt`、`moodboardId`、`query`、`colorFamily`、`sref`）。
- 当用户要在对话中**检索已收藏的 MJ 参考图或情绪板**时，优先调用 `search_midjourney_library`、`get_midjourney_item`、`list_midjourney_moodboards` 获取本地原图路径（`imagePath`）、Prompt、拆解参数、`--p` 代码与色卡。
- 当用户明确要求**用 Midjourney 生图**或**挂载情绪板生图**时，可调用 `submit_midjourney_imagine` 组装命令并排入 Chrome 网页端执行队列，随后用 `list_midjourney_generations` 查看状态与回传成品路径。
- 当用户要求**直接从 Midjourney 网页端同步最新 Explore 实时流、历史出图或全部 Moodboards**时，调用 `sync_midjourney_web` 下发实时同步指令。
- 当用户要求把参考图或整块情绪板导出到工作区（如 `videoStyle/`）时，调用 `export_midjourney_item` 或引导用户在面板导出；严禁覆盖已有文件。

## 安全边界
- 严禁绕过 `alpha.midjourney.com` 的 Cloudflare 校验或读取/外传浏览器 Cookie；生图与情绪板同步一律经用户在真实 Chrome 正常登录的页面完成。
- 切勿在对话中泄露本地同步桥的 `bridgeToken`。
