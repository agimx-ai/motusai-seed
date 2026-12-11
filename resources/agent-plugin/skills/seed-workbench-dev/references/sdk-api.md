# `@workbench/sdk` 统一 API 速查

完整 TypeScript 类型定义请直接查看 `<runtimeDir>/workbench-sdk.d.ts`。

## 一、统一数据与集合读写（只读企业数据集 + 可写 Edge 集合）

- **`useItems<TRow>(collectionOrDatasetId, query?, options?)`**
  - 统一用于读取**只读企业数据集**（如 `epl_sap_*`）以及**可写 Edge Managed Collections**（如 `planning_version`，或跨工作台引用 `wb_<shortId>.<collection>`）。
  - 返回 `{ rows, total, page, pageSize, loading, error, refetch, ... }`。不要直接对 Hook 返回对象调用 `.filter()` / `.map()`，应使用 `rows`。
  - 使用企业数据集时注意遵守其 `cache_policy`；若需按数据模型关系关联子表/主表，可用 `{ field: 'id', op: 'in', value: keys }` 批量查询（排序参数需写 `dir: 'asc' as const`）。
- **`useItemMutation<TRow>(collection)`**
  - 返回 `{ create, update, remove, upsertMany, busy, error }`。
  - 仅适用于 Edge Managed Collections（可写集合名）；切勿对只读企业数据集发起写入。
- **`edge`**：Directus 风格的命令式客户端，适合在点击事件、表单提交或异步逻辑中使用（如 `edge.items(col).list(...)`、`edge.items(col).create(...)`、`edge.functions.invoke(...)`）。

## 二、云函数调用、文件上传与安全资源

- **`useFunction<TInput, TOutput>(functionKey, action?)`**：调用 Edge 云函数端点，返回 `{ run, cancel, busy, progress, progressMessage, runId, data, error }`（同时支持同步结果与异步任务进度轮询及取消）。
- **`useFileUpload()`**：上传文件到 Edge 托管存储（`upload(file)` 返回文件描述与访问标识）。
- **`useAsset(assetRef, { enabled })` / `fetchDatasetAsset(...)`**：安全获取带短期鉴权的本地 `blob:` 地址，用于展示图片、PDF 或触发附件下载。

## 三、界面偏好、业务助手集成与宿主能力

- **`useLocalPref<T>(key, initialValue)`**：返回 `[value, setValue]`，仅用于保存轻量浏览器界面偏好（如显示列、当前 Tab、布局模式）。**严禁将业务单据或核心业务数据存在这里。**
- **`useWorkbenchContext(key, value)`**（固定 2 个参数，无返回值）：将当前页面筛选条件、选中项或关键汇总实时暴露给 Seed 业务助手（Copilot）。
- **`useWorkbenchAction(spec, handler, deps)`**：向业务助手注册可执行的结构化界面动作（`useWorkbenchAction({ name, description, parameters }, handler, deps)`），让 AI 能像用户一样直接操作页面。
- **`toast`**：轻量消息提示 `{ info, success, warning, error }`。
- **`useWorkbenchBadge(input, options?)` / `setWorkbenchBadge` / `clearWorkbenchBadge`**：控制左侧边栏工作台图标上的持久角标（支持 `{ dot: true }`、数字计数、`tone: 'info' | 'warning' | 'danger'`、`autoClearOnFocus`）。
- **多语言（i18n）**：`getLocale()`、`onLocaleChange(cb)`、`useLocale()`。

## 四、已禁用旧版 API（会被 `seed_workbench_verify` 拦截）

严禁导入或使用：`useTableQuery`、`useTableMutation`、`useDatasetQuery`、`useCloudCollection`、`useKvState`、`schema.ts` 本地 SQLite 建表，或 `window.motusSeed`。
