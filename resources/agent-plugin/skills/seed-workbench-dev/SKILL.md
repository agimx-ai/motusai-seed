---
name: seed-workbench-dev
version: "1.4.0"
description: 在 Codex、Antigravity、WorkBuddy 或其他外部编程助手中，通过原生文件编辑与 Seed 本机 MCP 直接开发、实时预览、视觉核验并发布 MotusAI Seed 工作台微应用。
---

# MotusAI Seed 工作台开发工作流

当用户需要在外部编程助手中创建、查看、排错、重构或增强 **MotusAI Seed 工作台微应用（Workbench）** 时，使用本 Skill。

## 文档溯源与防自行发挥红线（强制）

开发过程中**必须严格遵守 MotusAI Seed 官方开发手册与本机契约，禁止凭记忆猜测 API、编造未声明参数或私自引入替代方案自行发挥**。遇到不确定的能力、组件属性、云函数原语或边界限制时，必须按以下顺序查证：

1. **第一顺位（本机权威契约）**：先查阅 `<runtimeDir>/workbench-sdk.d.ts`、`workbench-ui.d.ts`、`ui-catalog.md`、`data-catalog.md` 以及本 Skill 内置的 `references/*.md`。
2. **第二顺位（官方在线开发手册）**：若本机契约与内置速查未覆盖相关细则、架构规范或完整用法，**必须先查阅官网开发手册**（支持直读 AI 友好的纯 Markdown 索引，或给任意文档页追加 `.md` / `Accept: text/markdown`）：
   - 工作台开发手册：`https://motusseed.com/docs/workbench`（AI 汇总索引：`https://motusseed.com/llms-workbench.txt`）
   - Seed Edge 后端与云函数手册：`https://motusseed.com/docs/edge`（AI 汇总索引：`https://motusseed.com/llms-edge.txt`）
   - 插件与全站文档索引：`https://motusseed.com/docs/plugins`（总索引：`https://motusseed.com/llms.txt`）
3. **第三顺位（分级处理：边界问题停步等授权，常规实现继续干并明确提示）**：
   - **必须先停步、等开发者授权**：若涉及**平台能力缺失、安全/沙箱边界或技术路线分叉**（例如本机 `.d.ts` 与官网手册均未提供的宿主/Edge 能力、需要工作台自填外部 API Key 或申请出网白名单、需要绕过沙箱规则、或面临“改需求 vs 走替代路线”的架构取舍），**严禁自行拍脑袋发挥、伪造接口或私自换路线**——必须立即停步，列出已核对的契约/手册、具体缺失点与备选方案，经开发者明确授权后再动手。
   - **可以继续干，但必须显式提示**：若属于**纯前端业务/交互逻辑**（标准 React、Tailwind、常规浏览器库或纯前端算法），或本机 `.d.ts` 已有准确签名、仅是官网暂不可达/未查到长篇范例，可基于本机契约与标准前端能力先继续完成（仍禁止编造不存在的平台 API），并在交付说明中**明确标注**未查到官网范例或按常规前端实现的部分，供开发者复核。

## 核心工作模型

1. **原生文件工具直接读写代码**：不要让 MCP 返回整份文件源码快照。先调用 `seed_workbench_open_workspace`（或 `seed_workbench_create`）获取磁盘上的真实 `stagingDir` 与 `runtimeDir` 路径，随后直接用编程助手原生文件工具（`read_file`、`apply_patch`、`rg` 等）在 `stagingDir` 内读写代码。
2. **保存即热更新（Live HMR）**：`seed_workbench_open_workspace` 会持续监听 `stagingDir`（250ms 防抖），每次保存文件都会自动触发 Seed 客户端预览窗实时热更新；需要同步获取编译结果时可调用 `seed_workbench_preview`。
3. **Seed 持有企业认证与 Edge 后端**：所有企业数据源查询、Edge Managed Collections 建表/改表、Edge Cloud Functions 编译部署与测试、平台大模型/向量化/重排路由、npm 依赖安装、沙箱编译校验及页面视觉截图，均通过 `seed_workbench_*` MCP 工具与宿主桥接完成。

## 标准四步工作流

### 一、发现并打开工作区
- 未指定 `appId` 时先调用 `seed_workbench_list` 列出可用工作台；新建微应用时调用 `seed_workbench_create`。
- 调用 `seed_workbench_open_workspace({ appId })` 初始化 `.staging/<appId>`、开启文件监听与实时热更新、切入并聚焦 Seed 预览窗，返回：
  - `stagingDir`：微应用源码目录，**仅在该目录内修改**（禁止绕过 staging 直接改动正式发布目录 `apps/<appId>`）。
  - `runtimeDir`：只读 TypeScript 契约与目录文档所在路径（含 `workbench-sdk.d.ts`、`workbench-ui.d.ts`、`workbench-react.d.ts`、`ui-catalog.md`、`data-catalog.md`、`tsconfig.workbench.json`）。

### 二、先查后写：摸清数据源与后端结构
- 涉及业务数据、企业数据集或 Edge 表/云函数时，先调用 `seed_workbench_catalog({ appId, keyword })`。
- **强约束**：引用任意企业数据集字段前，必须先调用 `seed_workbench_preview_dataset({ datasetId, limit: 3 })` 查看真实列名、字段类型和样例数据。严禁凭猜测写字段名；凡引用的**只读外部企业数据集 ID**，都必须写入 `meta.json` 的 `"datasets"` 字段中（托管表 `org.*` / `plg_*.*` / `wb_*.*` 与本工作台短名表**不要**写入 `meta.json.datasets`）。
- 企业数据集（Datasets）**严格只读**。
- 若需要持久化可读写的自定义业务表或多步骤后端逻辑：
  1. 调用 `seed_workbench_sync_collection` 创建或演进 Edge PostgreSQL Managed Collections（`app_data.*`）。本工作台私有表优先使用短名；严禁编写本地 SQLite schema（`schema.ts` / `*.sqlite`）或使用已废弃的 `useTableQuery` / `useCloudCollection`。
  2. 复杂计算、跨表 PG 事务、Excel 导入导出、批量向量化/重排、生命周期 Hook 或 Cron 定时任务使用 TypeScript 云函数扩展包：修改现有云函数前先调用 `seed_workbench_get_function` 读取源码；建议在 `stagingDir/functions/<slug>/index.ts`（支持多文件拆分与 `@motus-ai/edge-function-sdk` 类型提示）编写扩展代码，再调用 `seed_workbench_sync_function` 编译部署，并用 `seed_workbench_test_function` 与 `seed_workbench_list_function_runs` 联调验证日志与输出。
  - 详细后端契约参见：`references/edge-backend.md`（含 `ctx.ai`、`ctx.directory`、`ctx.badge` 与 `ctx.notify` 规范）。

### 三、按精确契约模块化编码
- 编码前直接读取 `<runtimeDir>/workbench-ui.d.ts`、`<runtimeDir>/workbench-sdk.d.ts`，或参考 `references/sdk-api.md` 与 `references/ui-components.md` 核对组件 Props 与 SDK 签名。
- 仅运行环境预置库（`react`、`react-dom`、`lucide-react`、`i18next`、`react-i18next`、`zod`、`@workbench/sdk`、`@workbench/ui`）可直接导入。
- 需要引入其他纯浏览器 npm 依赖（如 `echarts`、`xlsx`、`dayjs`、`@xyflow/react`、`@dnd-kit/core` 等）时，**必须先调用 `seed_workbench_install_packages({ appId, packages })`**，由 Seed 自动解析安装并写入 `meta.json`。禁止手改 `meta.json` 的 `dependencies` 猜测版本号，也不要在 `stagingDir` 内手动执行 `npm install`。
- 严禁导入 `node:*`、Node 原生模块、调用 `require()`、读取 `process.env`、直接 `import` `functions/` 或 `playbooks/` 目录，或访问 `window.motusSeed`。
- 严禁使用浏览器阻塞弹窗（`alert`、`confirm`、`prompt` 在 Electron iframe 中会静默失效），请改用 `@workbench/ui` 的 `Dialog`、`AlertDialog` 或 `toast`；严禁手写裸 `<table>` 或 `<select>`，统一使用 `@workbench/ui` 的 `<DataTable>`、`<Select>` / `<Combobox>`；从 `useItems` 解构 `total` 时必须传 `include_total: true`。
- **平台 AI、向量检索与多模态统一入口**：页面内文本/看图/JSON 提取使用 `useWorkbenchAI().generateText / generateObject` 搭配 `<ModelPicker />`；以图搜图、图文融合检索与跨模态重排使用 `useWorkbenchAI().listRetrievalModels / embed / rerank`（批量建库或后端检索使用云函数 `ctx.ai`，需管理员在 Edge 管理台开启云函数 AI 权限）。**严禁让工作台自己索要模型 API Key 或配置外网代理。**
- **身份、选人、语音、引用与代劳剧本**：当前用户用 `useCurrentUser()`；人员选择用 `<MemberPicker />` / `useOrgDirectory()`；语音听写与音频转写用 `useVoiceInput()` / `useAudioTranscription()`；行级/卡片一键引用到业务助手用 `quoteToCopilot` / `<CopilotQuoteButton />`；外部无 API 网页采数将脱敏剧本放 `playbooks/<slug>.yaml` 并用 `useBrowserPlaybook('workbench:<slug>', ...)` 调用（需在 `meta.json.capabilities` 声明 `"browser"`）。
- **附件预览统一入口**：点击全屏弹窗、多附件画廊、防下载或审批动作回调请调用 `@workbench/sdk` 的 `previewAsset`；双栏常驻或表单内嵌预览请使用 `@workbench/ui` 的 `<AssetPreview />`（内置 PDF、Word `.docx`、Excel/CSV、图片、音视频、Markdown 与代码渲染）。**严禁使用 `<iframe src={blobUrl} />` 预览 PDF，也不要为纯预览安装 `pdfjs-dist`、`xlsx` 或 `docx-preview`。**
- 界面可见文案应全部通过 `locales/*.json` 与 `react-i18next`（`useTranslation`）接入多语言。

### 四、编译校验、视觉核验与本地发布
1. 调用 `seed_workbench_preview({ appId })` 确认前端产物与 CSS 编译零错误。
2. 调用 `seed_workbench_verify({ appId, runTypecheck: true })` 执行类型检查与安全规则校验，并修完所有问题。
3. 调用 `seed_workbench_inspect_page({ appId, mode: "visual" })` 获取真实渲染后的 DOM 摘要、控制台报错及页面截图，核对布局、亮暗主题对比度、横向/纵向溢出、空态及异常状态。
4. **默认强约束 — 验证通过后必须让改动在本地生效**：
   - **一定要分清两个概念**：`seed_workbench_publish` **仅仅**把 `.staging/<appId>` 草稿应用到客户端本机正式运行目录（`apps/<appId>`）并创建本地 Git 提交，**绝对不会**推送到企业云端或分享给其他人；云端发布只能由用户在客户端右上角手动点击「发布 / 发布更新」。
   - 当 `verify.ok === true` 且视觉验收无误后，除非用户明确说「只保留草稿、先别应用/发布」，**必须主动调用 `seed_workbench_publish({ appId, commitMessage })`** 使作品在本机正式生效（同时会自动停止调试监听并关闭顶部提示条）；否则用户一点「退出编辑」就会退回原来的空白模板或旧版本！
   - **仅保留草稿、暂不生效时**：当用户明确要求暂不应用到本地正式版、只保留 `.staging` 草稿或中途叫停调试时，调用 `seed_workbench_close_workspace({ appId })` 停止监听并退出调试状态（15 分钟无改动也会自动空闲退出）。
5. **云端同步边界**：提醒用户本机已生效；如需同步到企业云端、网页分享或团队协作，可在 Seed 客户端右上角点击「发布 / 发布更新」。
