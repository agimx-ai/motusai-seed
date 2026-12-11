# Seed Edge 后端契约（Managed Collections 与 Cloud Functions）

## 一、可写业务表：`seed_workbench_sync_collection`

- 所有工作台可写业务表统一保存在 Edge PostgreSQL 的 `app_data.*` 命名空间下，自动在 Seed 桌面端、Web 端、钉钉端与企业微信端实时互通。
- 支持的字段类型：
  `string`、`text`、`integer`、`number`、`decimal`、`boolean`、`date`、`datetime`、`enum`、`json`、`file`、`user_ref`、`relation`。
- 变更表结构前可先传 `dry_run: true` 预览迁移计划；出于安全保护，外部 MCP 会自动拦截 `confirm_destructive: true`（如确实需要删除字段或收窄字段类型，请提示用户在 Seed 客户端内确认操作）。
- **跨工作台数据互通**：在 `seed_workbench_catalog` 中可以看到当前用户有权限访问的其他工作台表（键名为 `wb_<shortId>.<collection>`），可直接在代码里通过 `useItems('wb_<shortId>.<collection>')` / `useItemMutation(...)` 读写，无需重复建表同步。

## 二、TypeScript 云函数扩展包：`seed_workbench_sync_function`

Directus 风格的独立后端扩展包，在 Edge 的隔离 `worker_threads` + VM 沙箱内通过 `esbuild` 编译运行。

- **一体化本地工程目录（多文件 TS 模块）**：
  - 直接在 `.staging/<appId>/functions/<slug>/` 下编写 `index.ts`、子模块（如 `solver.ts`、`types.ts`）与可选 `function.json`，从 `@motus-ai/edge-function-sdk` 导入 `defineEdgeExtension`（`<runtimeDir>/workbench-sdk.d.ts` 已内置完整类型定义，`seed_workbench_open_workspace` 生成的 `tsconfig.workbench.json` 已映射路径，且 `seed_workbench_verify` 会统一对 `functions/**/*.ts` 做严格 `tsc` 类型检查，不打包进浏览器前端产物）。
  - 通过 `seed_workbench_sync_function({ appId, key, name, source_dir: 'functions/<slug>' })`（或直接传 `source_files`）部署后，平台会自动将源码与 `function.json` 镜像保存至 `.staging/<appId>/functions/<slug>/`，并在 `seed_workbench_publish` 时进入应用 Git 仓库；导出 `.seedapp` 或导入 `.seedapp` 也会携带并在联网时自动同步云函数到 Edge。
  - 修改已有云函数前如需读取最新版本，可调用 `seed_workbench_get_function({ appId, key, summary_only?: true })`；每次修改后务必调用 `seed_workbench_test_function({ appId, key, action, input })` 试运行并查看输出与日志。
- **标准最小骨架（`functions/<slug>/index.ts`）**：

```ts
import { defineEdgeExtension } from '@motus-ai/edge-function-sdk';

export default defineEdgeExtension({
  endpoints: {
    batch_import: {
      executionMode: 'sync',
      handler: async (ctx) => {
        const rows = (ctx.input as { rows?: Array<Record<string, unknown>> }).rows ?? [];
        return ctx.items.transaction((tx) => tx.upsertMany('orders', rows, ['order_no']));
      },
    },
    run_schedule: {
      executionMode: 'async',
      handler: async (ctx) => {
        ctx.progress(30, '读取待处理数据');
        if (ctx.signal.aborted) return { aborted: true };
        ctx.progress(100, '处理完成');
        return { ok: true };
      },
    },
  },
  hooks: [
    {
      name: 'calc_totals',
      collection: 'orders',
      events: ['beforeCreate', 'beforeUpdate'],
      handler: (ctx) => {
        if (ctx.trigger.op === 'create') {
          const items = (ctx.trigger.items ?? []).map((row) => ({
            ...row,
            total_amount: Number(row.qty ?? 0) * Number(row.unit_price ?? 0),
          }));
          return { items };
        }
        const patch = ctx.trigger.patch ?? {};
        const merged = { ...(ctx.trigger.previousItem ?? {}), ...(ctx.trigger.item ?? {}), ...patch };
        if ('qty' in patch || 'unit_price' in patch || merged.total_amount == null) {
          return {
            patch: { ...patch, total_amount: Number(merged.qty ?? 0) * Number(merged.unit_price ?? 0) },
          };
        }
        return { patch };
      },
    },
  ],
});
```
- **扩展导出结构（`export default defineEdgeExtension({ ... })`）**：
  - `endpoints`：同步（`executionMode: 'sync'`）或异步（`executionMode: 'async'`）接口，支持多 Action 路由（默认 `'default'`），前端通过 `useFunction<TIn, TOut>(functionKey, action?)` 或 `edge.functions.invoke(...)` 调用。
  - `hooks`：支持数组 `[{ name, collection, events, handler }]` 或对象 `{ hook_name: { collection, events, handler } }`（支持工作台表短名或完整键）。`beforeCreate` 从 `ctx.trigger.items` 读入并返回 `{ items }`；`beforeUpdate` 从 `ctx.trigger.patch`、`ctx.trigger.previousItem` 与合并后的 `ctx.trigger.item` 读入并返回 `{ patch }`（局部 patch 如 `{ status: 'done' }` 时注意勿把缺省字段算成 0）；`after*` 从 `ctx.trigger.item` / `previousItem` 读入。
  - `schedules`：5 段 UTC Cron 定时任务（`{ cron: '0 9 * * 1-5', description, input, handler }`）。
- **沙箱内置 `ctx` 能力（集合名均为第 1 个参数）**：
  - `ctx.items`：`query(col, q)`、`list(col, q)`、`queryAll(col, q)`（返回行数组）、`get(col, id)`、`create(col, item)`、`createMany(col, items)`、`upsertMany(col, items, ['unique_col'])`、`update(col, id, patch, expectedVersion?)`、`delete(col, id, hard?)`、`deleteWhere(col, filters)`，以及真实 PG 事务 `ctx.items.transaction(async (tx) => { await tx.upsertMany(col, rows, ['unique_col']); })`（`tx` 与 `ctx.items` 同签名）。
  - `ctx.datasets.query(id, query)` / `queryAll(id, query)`：只读访问企业数据集（`queryAll` 返回行数组）。
  - `ctx.excel.parse({ fileId | dataBase64, sheetName, maxRows })` / `ctx.excel.build(sheets)`：服务端解析与生成 `.xlsx`。
  - `ctx.files.read/upload/delete`、`ctx.cache.get/set/del`、`ctx.http.fetch(url, init)`、`ctx.notify.wecom/dingtalk`、`ctx.progress(pct, message)`（同步触发进度事件）、`ctx.signal`（取消信号）、`ctx.log`、`ctx.secrets.get(key)`。
- **并发与大算力配置**：
  - 重型排产/批处理建议设为 `execution_mode: 'async'` 避免 HTTP 超时（前端 `useFunction` 自动轮询进度并支持 `cancel()`），并可开启 `concurrency_mode: 'single_flight'` 防止同一计算任务并发重入。
  - 扩展包仅支持纯 TypeScript / 纯 JS 逻辑与主机提供的 `ctx.*` 能力，禁止 `node:*` 原生模块或数据库驱动直连。
