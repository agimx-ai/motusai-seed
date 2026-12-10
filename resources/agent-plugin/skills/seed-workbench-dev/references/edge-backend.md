# Seed Edge 后端契约（Managed Collections 与 Unified Flows）

## 一、可写业务表：`seed_workbench_sync_collection`

- 所有工作台可写业务表统一保存在 Edge PostgreSQL 的 `app_data.*` 命名空间下，自动在 Seed 桌面端、Web 端、钉钉端与企业微信端实时互通。
- 支持的字段类型：
  `string`、`text`、`integer`、`number`、`decimal`、`boolean`、`date`、`datetime`、`enum`、`json`、`file`、`user_ref`、`relation`。
- 变更表结构前可先传 `dry_run: true` 预览迁移计划；出于安全保护，外部 MCP 会自动拦截 `confirm_destructive: true`（如确实需要删除字段或收窄字段类型，请提示用户在 Seed 客户端内确认操作）。
- **跨工作台数据互通**：在 `seed_workbench_catalog` 中可以看到当前用户有权限访问的其他工作台表（键名为 `wb_<shortId>.<collection>`），可直接在代码里通过 `useItems('wb_<shortId>.<collection>')` / `useItemMutation(...)` 读写，无需重复建表同步。

## 二、统一业务工作流：`seed_workbench_sync_flow`

- **修改前先读结构**：改动已有 Flow 前务必先调用 `seed_workbench_get_flow({ appId, key })`，保留用户在 Edge 管理台可视化画布中已经配置好的节点位置、分支条件和步骤。
- 触发器类型（`trigger_kind`）：
  - `api`：由前端界面通过 `useFlow(flowKey)` 同步调用（设置 `expose_as_agent_tool: true` 后也可作为业务助手工具），建议明确声明 `input_schema` 与 `output_schema`。
  - `collection_hook`：监听 Managed Collection 的 `create` / `update` / `delete` 生命周期事件自动触发。
  - `cron`：按 5 段 UTC Cron 表达式定时执行（如 `trigger_config: { cron: "0 9 * * 1-5" }`）。
- 节点类型（`kind`）：
  - `read_items`、`mutate_items`、`condition`、`transform`、`script`（隔离异步 JS 沙箱，支持 `ctx.input`、`ctx.trigger`、`ctx.steps`、`ctx.items.list/get/create/update/delete`、`ctx.datasets.query`、`ctx.log`）。
- **模板占位符强约束**：
  - 在 `mutate_steps`、`transform_template` 及 `read_config.filter` 等配置字段中，**必须使用双花括号 Mustache 语法**：`{{input.amount}}`、`{{steps.calc.approved_amount}}`、`{{trigger.item.id}}`。
  - **严禁**在 Flow 步骤配置里使用 `${...}` JavaScript 模板字符串语法。
