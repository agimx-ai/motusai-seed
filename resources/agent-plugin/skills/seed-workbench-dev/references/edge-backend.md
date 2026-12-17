# Seed Edge 后端契约（Managed Collections 与 Cloud Functions）

## 一、可写业务表：`seed_workbench_sync_collection`

- 所有工作台可写业务表统一保存在 Edge PostgreSQL 的 `app_data.*` 命名空间下，自动在 Seed 桌面端、Web 端、钉钉端与企业微信端实时互通。
- 支持的字段类型：
  `string`、`text`、`integer`、`number`、`decimal`、`boolean`、`date`、`datetime`、`enum`、`json`、`file`、`user_ref`、`relation`。
- 变更表结构前可先传 `dry_run: true` 预览迁移计划；出于安全保护，外部 MCP 会自动拦截 `confirm_destructive: true`（如确实需要删除字段或收窄字段类型，请提示用户在 Seed 客户端内确认操作）。
- **私有表短名与 `.seedapp` 迁移**：当前工作台自建的私有业务表（`scope === 'workbench'`）在前端 `useItems` / `useItemMutation` 与云函数 `ctx.items` 中**优先使用短名**（如 `'orders'`），避免硬编码当前工作台的 `wb_<shortId>.` 前缀。导出 `.seedapp` 时会自动随包水合私有表 Schema（`collections/<slug>.json`，仅结构不含业务数据行）及预编译产物；导入时会自动在目标工作台建表/非破坏性增量同步，并将硬编码的源工作台前缀规范为短名。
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
  - `ctx.datasets.query(id, query)` / `queryAll(id, query)`：只读访问企业数据集（`queryAll` 返回行数组；同源 SQL 数据集同样支持 `joins` 跨表关联与 `group_by`/`aggregations`，并严格执行 RLS 与脱敏策略）。
  - `ctx.excel.parse({ fileId | dataBase64, sheetName, maxRows })` / `ctx.excel.build(sheets)`：服务端解析与生成 `.xlsx`。
  - `ctx.files.read/upload/delete`、`ctx.cache.get/set/del`、`ctx.http.fetch(url, init)`（受企业全局出网白名单约束）、`ctx.notify.wecom/dingtalk`（默认开放，企微/钉钉通道已启用即可直接发送）、`ctx.progress(pct, message)`（同步触发进度事件）、`ctx.signal`（取消信号）、`ctx.log`、`ctx.secrets.get(key)`。
- **并发与运行保障（免后台配额/开关审批）**：
  - 所有云函数默认直接享有平台弹性算力上限（默认 `300s` 超时、`512 MB` 堆内存、`10,000` 次数据调用），无需在 Edge 管理台逐个设置算力档位或开启 `http` / `notify` 开关；工作台重部署代码时也会自动保留已有的启停状态与 AI 工具暴露配置。
  - 同步/异步与并发模式由代码和部署自主决定：重型排产/批处理建议设为 `executionMode: 'async'` 避免 HTTP 超时（前端 `useFunction` 自动轮询进度并支持 `cancel()`），并可开启 `concurrency_mode: 'single_flight'` 防止同一计算任务并发重入。
  - **企业全局 HTTP 出网白名单**：`ctx.http.fetch` 统一校验 Edge 管理台「云函数 → 出网白名单」的全局域名规则（支持精确域名、`host:port` 与 `*.domain.com` 通配子域，自动硬拦截云元数据地址）。若返回 `function_http_blocked`，提示管理员在「云函数 → 出网白名单」添加对应域名即可，无需改动函数代码。
  - **Edge 治理台只读/观测边界**：Edge 控制台仅提供运行日志观测、基本信息、加密密钥、企业调用权限、版本回滚、只读源码审计与 `.edgefn.zip` 导入导出（不提供在线代码编辑与易误触的后台试运行），所有代码修改与联调统一在工作区通过本 MCP 闭环完成。
  - 扩展包仅支持纯 TypeScript / 纯 JS 逻辑与主机提供的 `ctx.*` 能力，禁止 `node:*` 原生模块或数据库驱动直连。

- **外部请求与通知示例（`ctx.http.fetch` + `ctx.notify`）**：

```ts
import { defineEdgeExtension } from '@motus-ai/edge-function-sdk';

export default defineEdgeExtension({
  endpoints: {
    sync_and_notify: {
      executionMode: 'async',
      handler: async (ctx, input: { orderNo: string }) => {
        ctx.progress(25, '请求外部 ERP 接口...');
        const res = await ctx.http.fetch('https://api.erp.internal/orders/sync', {
          method: 'POST',
          body: { orderNo: input.orderNo },
        });
        await ctx.notify.wecom({ message: `订单 ${input.orderNo} 外部同步完成（HTTP ${res.status}）` });
        ctx.progress(100, '完成');
        return { ok: res.ok, status: res.status };
      },
    },
  },
});
```
