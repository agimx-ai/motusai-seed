# `@workbench/sdk` 统一 API 速查

完整 TypeScript 类型定义请直接查看 `<runtimeDir>/workbench-sdk.d.ts`。

## 一、统一数据与集合读写（只读企业数据集 + 可写 Edge 集合）

- **`useItems<TRow>(collectionOrDatasetId, query?, options?)`**
  - 统一用于读取**只读企业数据集**（如 `epl_sap_*`）以及**可写 Edge Managed Collections**（如 `planning_version`，或跨工作台引用 `wb_<shortId>.<collection>`）。
  - 返回 `{ rows, total, page, pageSize, loading, error, refetch, ... }`。不要直接对 Hook 返回对象调用 `.filter()` / `.map()`，应使用 `rows`。
  - 使用企业数据集时注意遵守其 `cache_policy`；同源 SQL 企业数据集现已原生支持受控跨表关联 **`joins`**（最多 3 张表，`{ dataset, as, type?: 'inner' | 'left', on: [{ left_field, right_field }], filters? }`，在 `select`/`filters`/`group_by`/`sort`/`metrics` 中通过 `alias.field` 引用关联列，自动继承 RLS 与脱敏约束）；跨异构数据源再退回按主键/外键 `{ field: 'id', op: 'in', value: keys }` 分批查询（排序参数需写 `dir: 'asc' as const`）。
- **`useItemMutation<TRow>(collection)`**
  - 返回 `{ create, update, remove, upsertMany, busy, error }`。
  - 仅适用于 Edge Managed Collections（可写集合名）；切勿对只读企业数据集发起写入。
- **`edge`**：Directus 风格的命令式客户端，适合在点击事件、表单提交或异步逻辑中使用（如 `edge.items(col).list(...)`、`edge.items(col).create(...)`、`edge.functions.invoke(...)`）。

## 二、云函数调用、文件上传与安全资源

- **`useFunction<TInput, TOutput>(functionKey, action?)`**：调用 Edge 云函数端点，返回 `{ run, cancel, busy, progress, progressMessage, runId, data, error }`（同时支持同步结果与异步任务进度轮询及取消）。
- **`useFileUpload()`**：上传文件到 Edge 托管存储（`upload(file)` 返回文件描述与访问标识 `{ fileId, filename, mimeType, size }`）。
- **`useAsset(assetRef, { enabled })` / `fetchDatasetAsset(...)`**：仅用于小图缩略图（`<img src={url} />`）、下载按钮或自定义二进制读取（**禁止用于 `<iframe src={blobUrl} />` 预览 PDF**）。
- **`previewAsset(input, options?)`**：在宿主原生全屏弹窗中安全预览单个或多个附件，支持 PDF、`.docx`、`.xlsx`/`.xls`/`.csv`、图片、音视频、Markdown、JSON 与代码文本，微应用无需安装任何解析依赖。
  - **支持 3 种输入来源（单次最多 `100` 项）**：
    - 托管文件：`{ kind: 'file', fileId, ...meta }`
    - 企业只读数据集附件：`{ kind?: 'dataset', datasetId, recordId, field, ...meta }`
    - 本地/内存二进制：`{ kind: 'blob', blob, filename, mimeType?, ...meta }`（单个 `blob` 上限 `50 MB`）
  - **可配置项（条目级与会话级均可设置）**：`title`、`subtitle`、`badges`（最多 12 项）、`metadata`（最多 40 项，系统自动追加带原始 MIME 悬停提示的双语友好格式名）、`allowDownload`（设为 `false` 时隐藏下载与复制控件并禁用媒体下载）、`watermark`（按 PDF/DOCX 白纸、图片与深浅主题自动适配墨迹）、`initialPage`、`initialSheet`、`actions`（最多 8 个）、`onAction(actionId, { index, item, close, setIndex })`、`onIndexChange`、`onClose`。
  - **返回控制句柄 `PreviewAssetHandle`**：`{ sessionId, close(), setIndex(index), closed }`。
  ```tsx
  import { previewAsset, toast } from '@workbench/sdk';

  const handle = await previewAsset(
    [
      {
        kind: 'file',
        fileId: 'file_01',
        id: 'doc-1',
        filename: '保密协议.pdf',
        subtitle: 'AGR-2026-0418 · 法务部',
        badges: [{ label: '待审批', tone: 'warning' }],
        metadata: [{ label: '提交人', value: '林予安' }],
        initialPage: 1,
      },
      {
        kind: 'blob',
        blob: xlsxBytes,
        filename: '项目报价单.xlsx',
        initialSheet: '报价总览',
      },
    ],
    {
      allowDownload: false,
      watermark: '内部审阅 · 严禁外传',
      actions: [
        { id: 'approve', label: '审批通过', variant: 'primary' },
        { id: 'reject', label: '退回修改', variant: 'secondary' },
      ],
      onAction: async (actionId, ctx) => {
        if (actionId === 'approve') {
          await submitApproval(ctx.item.id);
          toast.success('已审批通过');
          await ctx.close();
        } else if (actionId === 'reject') {
          await submitRejection(ctx.item.id);
          await ctx.setIndex(1);
        }
      },
    },
  );
  ```

## 三、界面偏好、业务助手集成与宿主能力

- **`useLocalPref<T>(key, initialValue)`**：返回 `[value, setValue]`，仅用于保存轻量浏览器界面偏好（如显示列、当前 Tab、布局模式）。**严禁将业务单据或核心业务数据存在这里。**
- **`useWorkbenchCopilot(config)`**：为宿主原生业务助手（Copilot）定制专属领域身份、快捷策略指令与实时领域规则（禁止在页面内自建右栏/悬浮聊天气泡）。
  - 参数：`{ name?, icon?, badge?, placeholder?, instructions?, starterPrompts?: Array<{ label, prompt }> }`（`instructions` 上限 `8,000` 字；`starterPrompts[].prompt` 必须写纯业务自然语言，严禁包含内部动作名或参数）。
  - **`instructions` 编写边界**：只需写清业务口径与表关联意图（如优先按工艺路线关联物料与机台），宿主助手会自动调用同源 SQL `joins` 与聚合直出结果；**切勿在 `instructions` 中引导助手先导出 Excel 或调用本机 Bash/Python 脚本来离线分析企业数据**（仅用户明确要求下载文件时才触发导出）。
- **`useWorkbenchContext(key, value)`**（固定 2 个参数，无返回值）：将当前页面筛选条件、选中项或关键汇总实时暴露给 Seed 业务助手（Copilot）。
- **`useWorkbenchAction({ name, description, parameters?, handler })`**：向业务助手注册可执行的结构化界面动作，让 AI 能像用户一样直接操作页面。
  - 返回值除 `{ ok, summary?, data? }` 外，还支持可选 **`presentation: { title?, summary?, metrics?, actions? }`**，用于在原生气泡内直接渲染指标变化 Delta 胶囊（`metrics: Array<{ label, before?, after, unit?, polarity?: 'lower-is-better' | 'higher-is-better' | 'neutral' }>`）与零延迟直连快捷按钮（`actions: Array<{ label, action, args?, variant?: 'primary' | 'secondary' | 'destructive' }>`）。
  - `presentation.title` 与 AI 回复应面向业务用户，严禁暴露内部动作名、英文策略枚举或原始参数结构。
  ```tsx
  useWorkbenchCopilot({
    name: '排产策略助理',
    icon: 'sparkles',
    badge: '规则联审',
    placeholder: '输入排产要求，如“先消设备冲突”…',
    instructions: rulesMd + '\n回复请使用通俗中文业务语言，严禁暴露内部动作名或英文枚举。',
    starterPrompts: [{ label: '消硬冲突', prompt: '先把当前的设备和模具硬冲突消掉，急单别动。' }],
  });
  useWorkbenchAction({
    name: 'presched.resolve_conflicts',
    description: '消除设备与模具硬冲突并返回指标对比',
    handler: () => ({
      ok: true,
      summary: '已消除设备和模具硬冲突。',
      presentation: {
        title: '设备与模具硬冲突消除',
        metrics: [{ label: '设备硬冲突', before: 1, after: 0, polarity: 'lower-is-better' }],
        actions: [{ label: '撤回本轮', action: 'presched.undo', variant: 'secondary' }],
      },
    }),
  });
  ```
- **`toast`**：轻量消息提示 `{ info, success, warning, error }`。
- **`useWorkbenchBadge(input, options?)` / `setWorkbenchBadge` / `clearWorkbenchBadge`**：控制左侧边栏工作台图标上的持久角标（支持 `{ dot: true }`、数字计数、`tone: 'info' | 'warning' | 'danger'`、`autoClearOnFocus`）。
- **多语言（i18n）**：`getLocale()`、`onLocaleChange(cb)`、`useLocale()`。

## 四、已禁用旧版 API（会被 `seed_workbench_verify` 拦截）

严禁导入或使用：`useTableQuery`、`useTableMutation`、`useDatasetQuery`、`useCloudCollection`、`useKvState`、`schema.ts` 本地 SQLite 建表，或 `window.motusSeed`。
