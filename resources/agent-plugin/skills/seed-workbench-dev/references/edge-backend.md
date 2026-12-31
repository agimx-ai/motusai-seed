# Seed Edge 后端契约（Managed Collections 与 Cloud Functions）

## 一、可写业务表：`seed_workbench_sync_collection`

- 所有工作台可写业务表统一保存在 Edge PostgreSQL 的 `app_data.*` 命名空间下，自动在 Seed 桌面端、Web 端、钉钉端与企业微信端实时互通。
- 支持的字段类型：
  `string`、`text`、`integer`、`number`、`decimal`、`boolean`、`date`、`datetime`、`enum`、`json`、`file`、`user_ref`、`relation`。
- 变更表结构前可先传 `dry_run: true` 预览迁移计划；出于安全保护，外部 MCP 会自动拦截 `confirm_destructive: true`（如确实需要删除字段或收窄字段类型，请提示用户在 Seed 客户端内确认操作）。
- **私有表短名与 `.seedapp` 迁移**：当前工作台自建的私有业务表（`scope === 'workbench'`）在前端 `useItems` / `useItemMutation` 与云函数 `ctx.items` 中**优先使用短名**（如 `'orders'`），避免硬编码当前工作台的 `wb_<shortId>.` 前缀。导出 `.seedapp` 时会自动随包水合私有表 Schema（`collections/<slug>.json`，仅结构不含业务数据行）及预编译产物；导入时会自动在目标工作台建表/非破坏性增量同步，并将硬编码的源工作台前缀规范为短名。
- **跨工作台 / 组织 / 插件数据互通**：在 `seed_workbench_catalog` 中可以看到当前用户有权限访问的组织共享表（`org.<table_name>`）、插件托管表（`plg_<slug>.<table_name>`）以及其他工作台共享表（`wb_<shortId>.<collection>`），可直接在代码里通过完整 key 调用 `useItems(...)` / `useItemMutation(...)` 读写（**切勿**将托管表写入 `meta.json.datasets`）。

## 二、TypeScript 云函数扩展包：`seed_workbench_sync_function`

服务端独立后端扩展包，在 Edge 隔离沙箱内通过 `esbuild` 编译运行。

- **一体化本地工程目录（多文件 TS 模块）**：
  - 直接在 `.staging/<appId>/functions/<slug>/` 下编写 `index.ts`、子模块（如 `solver.ts`、`types.ts`）与可选 `function.json`，从 `@motus-ai/edge-function-sdk` 导入 `defineEdgeExtension`（`<runtimeDir>/workbench-sdk.d.ts` 已内置完整类型定义，`seed_workbench_open_workspace` 生成的 `tsconfig.workbench.json` 已映射路径，且 `seed_workbench_verify` 会统一对 `functions/**/*.ts` 做严格 `tsc` 类型检查，不打包进浏览器前端产物）。
  - 通过 `seed_workbench_sync_function({ appId, key, name, source_dir: 'functions/<slug>' })`（或直接传 `source_files`）部署后，平台会自动将源码与 `function.json` 镜像保存至 `.staging/<appId>/functions/<slug>/`，并在 `seed_workbench_publish` 时进入应用 Git 仓库；导出 `.seedapp` 或导入 `.seedapp` 也会携带并在联网时自动同步云函数到 Edge。
  - 修改已有云函数前如需读取最新版本，可调用 `seed_workbench_get_function({ appId, key, summary_only?: true })`；每次修改后务必调用 `seed_workbench_test_function({ appId, key, action, input })` 试运行并查看输出与日志。
- **扩展导出结构（`export default defineEdgeExtension({ ... })`）**：
  - `endpoints`：同步（`executionMode: 'sync'`）或异步（`executionMode: 'async'`）接口，支持多 Action 路由（默认 `'default'`），前端通过 `useFunction<TIn, TOut>(functionKey, action?)` 或 `edge.functions.invoke(...)` 调用。
  - `hooks`：支持数组 `[{ name, collection, events, handler }]` 或对象 `{ hook_name: { collection, events, handler } }`（支持工作台表短名或完整键）。`beforeCreate` 从 `ctx.trigger.items` 读入并返回 `{ items }`；`beforeUpdate` 从 `ctx.trigger.patch`、`ctx.trigger.previousItem` 与合并后的 `ctx.trigger.item` 读入并返回 `{ patch }`（局部 patch 如 `{ status: 'done' }` 时注意勿把缺省字段算成 0）；`after*` 从 `ctx.trigger.item` / `previousItem` 读入。
  - `schedules`：5 段 UTC Cron 定时任务（`{ cron: '0 9 * * 1-5', description, input, handler }`；运行时自动以工作台创建人绑定 `ctx.user`）。

## 三、沙箱内置 `ctx` 全能力清单

| 能力 | 核心方法 | 关键约束与用法 |
| --- | --- | --- |
| `ctx.items` | `query`、`list`、`queryAll`、`get`、`create`、`createMany`、`upsertMany`、`update`、`delete`、`deleteWhere`、`transaction(tx => ...)` | 集合名均为第 1 个参数；支持真实 PostgreSQL 多表原子事务 |
| `ctx.datasets` | `query(id, q)`、`queryAll(id, q)` | 只读企业数据集；同源 SQL 数据集支持 `joins` 与聚合，强制执行 RLS 与脱敏 |
| `ctx.ai` | `embed`、`rerank`、`generateText`、`generateObject` | 复用 Edge 组织模型目录（**免自定义 API Key 与出网白名单**，按调用人记入组织 AI 用量）；支持直接传 `fileId` 零 Base64 往返多模态向量化/重排；**需管理员在 Edge 管理台为该云函数开启「允许调用组织 AI（`ctx.ai`）」权限开关** |
| `ctx.directory` | `list`、`getById`、`listByDepartment`、`search` | 读取组织活跃成员与部门树（无邮箱/凭据），用于校验负责人或解析通知 `userIds` |
| `ctx.badge` | `set(payload)`、`clear(payload?)` | 无需打开工作台即可推送侧边栏数字/圆点角标；支持 `userIds` 定向与 `autoClearOnFocus` |
| `ctx.notify` | `wecom(payload)`、`dingtalk(payload)` | **必填接收人**（`userIds` 或 `touser`/`userid_list`，严禁留空）；推荐传 Edge `userIds`（如 `[ctx.user.id]`）；`wecom` 原生支持 `file: { fileId }` 或 `{ filename, data_base64, mime_type }`（≤20 MB）；`@all` 默认拦截，需管理员在「消息通知 → 云函数通知安全」显式开启 |
| `ctx.excel` | `parse({ fileId \| dataBase64, sheetName?, maxRows? })`、`build(sheets)` | 服务端解析与生成 `.xlsx` |
| `ctx.files` | `read`、`upload`、`delete` | 读写 Edge 托管附件存储 |
| `ctx.http` | `fetch(url, init)` | 统一校验 Edge「云函数 → 出网白名单」全局域名规则（支持 `host:port` 与 `*.domain.com`，自动拦截内网/云元数据地址） |
| `ctx.cache` / `ctx.secrets` | `cache.get/set/del`、`secrets.get(key)` | 跨运行 TTL 缓存与读取管理台托管加密密钥 |
| 运行控制 | `ctx.progress(pct, msg)`、`ctx.signal`、`ctx.log`、`ctx.user` | 异步进度推送、取消信号、结构化日志与调用人身份 |

## 四、标准代码示例

### 示例 1：批量多模态向量化、重排与结构化提取（`ctx.ai`）

```ts
import { defineEdgeExtension } from '@motus-ai/edge-function-sdk';

export default defineEdgeExtension({
  endpoints: {
    match_product: {
      executionMode: 'sync',
      handler: async (ctx, input: { queryFileId: string; topK?: number }) => {
        const catalog = await ctx.items.queryAll('product_samples', { limit: 200 });
        // 直接传托管 fileId，服务端同工作台鉴权直读图片，无需前端转 Base64
        const emb = await ctx.ai.embed({
          inputs: [{ fileId: input.queryFileId }],
          dimensions: 1024,
        });
        const ranked = await ctx.ai.rerank({
          query: { fileId: input.queryFileId, text: '匹配外观与口径最接近的同款样品' },
          documents: catalog.slice(0, 20).map((row) => ({
            text: String(row.spec ?? ''),
            fileId: String(row.image_file_id ?? ''),
          })),
          topN: input.topK ?? 5,
        });
        const topItem = catalog[ranked.results[0]?.index ?? 0];
        const parsed = await ctx.ai.generateObject<{ caliber_mm: number; material: string }>({
          prompt: `从规格中提取口径和材质：${String(topItem?.spec ?? '')}`,
          jsonSchema: {
            type: 'object',
            required: ['caliber_mm', 'material'],
            properties: {
              caliber_mm: { type: 'number' },
              material: { type: 'string' },
            },
          },
        });
        return {
          queryDims: emb.dimensions,
          matches: ranked.results.map((r) => ({ item: catalog[r.index], score: r.relevance_score })),
          topSpec: parsed.object,
        };
      },
    },
  },
});
```

### 示例 2：事务写入、Hooks、通讯录定向通知与角标推送

```ts
import { defineEdgeExtension } from '@motus-ai/edge-function-sdk';

export default defineEdgeExtension({
  endpoints: {
    sync_and_notify: {
      executionMode: 'async',
      handler: async (ctx, input: { orderNo: string; department: string; dry_run?: boolean }) => {
        ctx.progress(25, '请求外部 ERP 接口...');
        const res = await ctx.http.fetch('https://api.erp.internal/orders/sync', {
          method: 'POST',
          body: { orderNo: input.orderNo },
        });
        if (input.dry_run) return { ok: res.ok, dry_run: true };
        const members = await ctx.directory.listByDepartment(input.department);
        const userIds = members.length ? members.map((m) => m.id) : ctx.user ? [ctx.user.id] : [];
        if (userIds.length > 0) {
          await ctx.notify.wecom({
            userIds,
            message: `订单 ${input.orderNo} 外部同步完成（HTTP ${res.status}）`,
          });
          await ctx.badge.set({ count: 1, tone: 'info', autoClearOnFocus: true, userIds });
        }
        ctx.progress(100, '完成');
        return { ok: res.ok, status: res.status, notified: userIds.length };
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

## 五、运行保障与安全边界

- 所有云函数默认直接享有平台弹性算力上限（`300s` 超时、`512 MB` 堆内存、`10,000` 次数据调用），重型批处理建议设为 `executionMode: 'async'` 并开启 `concurrency_mode: 'single_flight'` 防并发重入。
- `ctx.http.fetch` 统一校验 Edge 管理台「云函数 → 出网白名单」全局域名规则；若返回 `function_http_blocked`，提示管理员在管理台添加域名即可。
- `ctx.ai` 受独立 `ai` 能力权限管控（默认关闭，防止意外成本消耗）；若返回权限未开启错误，提示管理员在 Edge 管理台「云函数 → 函数详情」打开「允许调用组织 AI（`ctx.ai`）」开关即可。
- 扩展包仅支持纯 TypeScript / JS 逻辑与主机提供的 `ctx.*` 能力，禁止 `node:*` 原生模块或数据库驱动直连。
