# `@workbench/sdk` 统一 API 速查

完整 TypeScript 类型定义请直接查看 `<runtimeDir>/workbench-sdk.d.ts`。

## 一、统一数据与集合读写（只读企业数据集 + 可写 Edge 集合）

- **`useItems<TRow>(collectionOrDatasetId, query?, options?)`**
  - 统一用于读取**只读企业数据集**（如 `epl_sap_*`）以及**可写 Edge Managed Collections**（本工作台私有表用短名如 `'planning_version'`；跨场景复用组织表 `org.<table_name>`、插件表 `plg_<slug>.<table_name>` 或他人工作台共享表 `wb_<shortId>.<collection>`）。
  - 返回 `{ rows, total, page, pageSize, loading, error, refetch, ... }`。不要直接对 Hook 返回对象调用 `.filter()` / `.map()`，应使用 `rows`。
  - **强约束**：凡解构 `total` 用于 KPI 卡片或分页总数展示时，**必须**在 `query` 中显式传 `include_total: true`（否则 Edge 默认跳过全表计数返回 `null`）。
  - 使用企业数据集时注意遵守其 `cache_policy`；同源 SQL 企业数据集原生支持受控跨表关联 **`joins`**（最多 3 张表，`{ dataset, as, type?: 'inner' | 'left', on: [{ left_field, right_field }], filters? }`，在 `select`/`filters`/`group_by`/`sort`/`metrics` 中通过 `alias.field` 引用关联列，自动继承 RLS 与脱敏约束）；跨异构数据源再退回按主键/外键 `{ field: 'id', op: 'in', value: keys }` 分批查询（排序参数需写 `dir: 'asc' as const`）。
- **`useItemMutation<TRow>(collection)`**
  - 返回 `{ create, update, remove, upsertMany, busy, error }`。
  - 仅适用于 Edge Managed Collections（可写集合名）；切勿对只读企业数据集发起写入。
- **`edge`**：统一命令式 Edge 客户端，适合在点击事件、表单提交或异步逻辑中使用（如 `edge.items(col).list(...)`、`edge.items(col).create(...)`、`edge.functions.invoke(...)`）。

## 二、模型选择、多模态 AI 推理与向量化/重排（零密钥）

工作台微应用**严禁自行索要模型 API Key 或配置外网代理**。通过以下 API 直接复用当前个人空间（Seed Cloud 积分）或企业组织（Seed Edge 组织模型，绝不静默回退云积分）统一授权的模型目录：

- **`listModels({ forceRefresh? })` / `useModels({ enabled? })`**
  - 读取当前空间已授权的大模型列表，返回 `{ models, defaultModel, loading, error, refresh }`（含 `thinking_levels`、`input_modalities`、`context_window`、`source`）。
  - 页面内需要用户挑模型或思考深度时，直接使用 `@workbench/ui` 的 **`<ModelPicker />`**（支持 `requireVision`）。
- **`useWorkbenchAI()`**
  - 返回 `{ generateText, generateObject, embed, rerank, listRetrievalModels, busy }`：
  - **文本与看图推理**：
    - `generateText({ prompt, systemPrompt?, model?, thinking?, maxTokens?, images? })` → `{ text, reasoning?, usage?, model_id?, finish_reason? }`
    - `generateObject<T>({ prompt, systemPrompt?, jsonSchema, model?, thinking?, maxTokens?, images? })` → `{ object: T, raw_text, reasoning?, usage?, model_id? }`
    - 图片必须通过 `images` 数组传入（支持 `File`/`Blob`、Data URL 或 `{ mimeType, data }`，最多 10 张，单张 ≤ 10 MB，总计 ≤ 20 MB），**禁止把图片 Base64 拼入 `prompt`**。
  - **平台级多模态向量化与重排（以图搜图 / 语义检索 / 跨模态精排）**：
    - `listRetrievalModels()` → `{ embedding: { enabled, configured, default_model_id, supports_multimodal, models }, rerank: { ... } }`
    - `embed({ inputs, model?, dimensions?, instruct? })`：单次最多 `32` 条；每条可为纯字符串，或 `{ text?, image?, fileId? }`（`image` 支持 `File`/`Blob`、Data URL 或 `https://` 图片地址；`fileId` 仅企业 Edge 模式支持，由服务端零 Base64 往返直接读取托管图）；不传 `model` 时自动路由到默认多模态或纯文本向量模型。返回 `{ model_id, route, dimensions, embeddings: [{ index, values }], usage }`。
    - `rerank({ query, documents, model?, topN?, instruct? })`：单次最多 `100` 条候选（`query` 与 `documents[]` 均支持纯文本或 `{ text?, image?, fileId? }`），返回 `{ model_id, results: [{ index, relevance_score }], usage }`。
  ```tsx
  import { useWorkbenchAI } from '@workbench/sdk';

  const { listRetrievalModels, embed, rerank, busy } = useWorkbenchAI();
  const catalog = await listRetrievalModels();
  const qVec = await embed({ inputs: [{ image: queryFile }], dimensions: 1024 });
  const ranked = await rerank({
    query: { image: queryFile, text: '找同款型号' },
    documents: candidates.map((c) => ({ text: c.desc, fileId: c.fileId })),
    topN: 5,
  });
  ```

## 三、云函数调用、文件上传与安全附件预览

- **`useFunction<TInput, TOutput>(functionKey, action?)`**：调用 Edge 云函数端点，返回 `{ run, cancel, busy, progress, progressMessage, runId, data, error }`（同时支持同步结果与异步任务进度轮询及取消）。
- **`useFileUpload()`**：上传文件到 Edge 托管存储（`upload(file, opts?)` 返回 `{ fileId, filename, mimeType, size }`）。
- **`useAsset(assetRef, { enabled })` / `fetchDatasetAsset(...)`**：仅用于小图缩略图（`<img src={url} />`）、下载按钮或自定义二进制读取（**禁止用于 `<iframe src={blobUrl} />` 预览 PDF**）。
- **`previewAsset(input, options?)`**：在宿主原生全屏弹窗中安全预览单个或多个附件，支持 PDF、`.docx`、`.xlsx`/`.xls`/`.csv`、图片、音视频、Markdown、JSON 与代码文本，微应用无需安装任何解析依赖。
  - **支持 3 种输入来源（单次最多 `100` 项）**：
    - 托管文件：`{ kind: 'file', fileId, ...meta }`
    - 企业只读数据集附件：`{ kind?: 'dataset', datasetId, recordId, field, ...meta }`
    - 本地/内存二进制：`{ kind: 'blob', blob, filename, mimeType?, ...meta }`（单个 `blob` 上限 `50 MB`）
  - **可配置项**：`title`、`subtitle`、`badges`（≤12）、`metadata`（≤40）、`allowDownload`、`watermark`、`initialPage`、`initialSheet`、`actions`（≤8）、`onAction(actionId, { index, item, close, setIndex })`、`onIndexChange`、`onClose`。
  - **返回控制句柄 `PreviewAssetHandle`**：`{ sessionId, close(), setIndex(index), closed }`。

## 四、当前用户身份、组织通讯录与语音转写

- **`useCurrentUser()` / `getCurrentUser({ forceRefresh? })`**：
  - 返回 `{ user, loading, error, refresh }`（无邮箱/令牌）；企业 Edge 模式与 Web Player 返回 `source: 'edge'` 且 `user.id` 匹配业务表 `user_ref` 字段；个人模式返回 `source: 'seed'`；匿名公开分享返回 `null`。
  - 仅用于前端展示、默认过滤与表单预填；真实写权限必须由 Edge 策略或云函数从服务端令牌校验。
- **`useOrgDirectory({ enabled? })` / `getOrgDirectory({ forceRefresh? })`**：
  - 返回 `{ members, departments, loading, error, refresh }`（个人模式与匿名链接返回 `null`）；表单选人优先直接使用 `@workbench/ui` 的 `<MemberPicker />`。
- **`useVoiceInput()`**：实时麦克风流式听写，返回 `{ start, stop, cancel, state, isRecording, isTranscribing, transcript, confirmedText, interimText, lastResult, error }`（录音时流式更新 `transcript`）。
- **`useAudioTranscription()`**：音频文件 / Base64 转写，返回 `{ transcribeFile(file, opts?), transcribeBase64(...), busy, error }`（支持 `saveToMeeting: true`）。

## 五、业务助手集成、一键引用、代劳剧本与宿主能力

- **`useWorkbenchCopilot(config)`**：为宿主原生业务助手（Copilot）定制专属领域身份、快捷策略指令与实时领域规则（禁止在页面内自建右栏/悬浮聊天气泡）。
  - 参数：`{ name?, icon?, badge?, placeholder?, instructions?, starterPrompts?: Array<{ label, prompt }> }`（`instructions` 上限 `8,000` 字；`starterPrompts[].prompt` 必须写纯业务自然语言，严禁包含内部动作名或参数）。
  - **`instructions` 编写边界**：写清业务口径与表关联意图即可，切勿引导助手先导出 Excel 或调用本机脚本离线分析企业数据。
- **`useWorkbenchContext(key, value)`**（固定 2 个参数，无返回值）：将当前页面筛选条件、选中项或关键汇总实时暴露给业务助手。
- **`useWorkbenchAction({ name, description, parameters?, handler })`**：向业务助手注册可执行的结构化界面动作；返回值支持可选 `presentation: { title?, summary?, metrics?, actions? }` 渲染指标变化 Delta 胶囊与零延迟快捷按钮（宣称同步/抓取/刷新类的动作必须有真实异步实现，禁止仅切换页签的空壳实现）。
- **`quoteToCopilot(input, options?)` / `clearCopilotQuotes(ids?)` / `openWorkbenchCopilot(options?)`**：
  - 将单条或多条结构化业务对象（`{ id?, kind?, label, summary?, data?, source? }`）推送至宿主业务助手统一引用托盘，并可自动展开/聚焦输入框或预填 `prompt`（支持 `autoSend`、`replace`、`open`）；列表/卡片上可直接使用 `@workbench/ui` 的 `<CopilotQuoteButton reference={...} />`。
- **`useBrowserPlaybook(playbookId, options?)` & `useSeedCapability()`**：
  - 从外部无 API 网页采集数据时，将脱敏 YAML 剧本放 `playbooks/<slug>.yaml` 并在 `meta.json.capabilities` 声明 `"browser"`，优先用 `useBrowserPlaybook('workbench:<slug>', { columnMap, mapRow, syncToCollection, upsertOn, background, onLoginRequired, keepTabOpen, tabTtlMs })`（3 行完成 0-Token RPA 采数、防吞错与自动落库）。
  - 底层强类型 `useSeedCapability().invoke('browser', method, args)` 支持 `open`、`tabs`、`navigate`、`snapshot`、`screenshot`、`capture_long_screenshot`、`read({ mode: 'media' })`、`save_media`、`diagnostics`、`handover`、`list_playbooks`、`run_playbook`、`save_playbook`；同时支持 `recording` 面聊录音控制能力。
- **`useWorkbenchBadge(input, options?)` / `setWorkbenchBadge` / `clearWorkbenchBadge`**：控制左侧边栏工作台图标上的持久角标（`{ dot: true }`、数字计数、`tone: 'info' | 'warning' | 'danger'`、`autoClearOnFocus`）。
- **`useLocalPref<T>(key, initialValue)`**：仅用于保存轻量浏览器界面偏好（严禁存业务数据）。
- **`navigateApp` / `openAssistant` / `toast` / `getLocale` / `onLocaleChange` / `useLocale`**：宿主路由跳转、消息提示与多语言响应。

## 六、已禁用旧版 API（会被 `seed_workbench_verify` 拦截）

严禁导入或使用：`useTableQuery`、`useTableMutation`、`useDatasetQuery`、`useCloudCollection`、`useKvState`、`schema.ts` 本地 SQLite 建表，或 `window.motusSeed`。
