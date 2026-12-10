# `@workbench/ui` 组件与页面布局规范

全部可用组件及精确 Props 类型请查阅 `<runtimeDir>/workbench-ui.d.ts` 与 `<runtimeDir>/ui-catalog.md`。

## 一、布局规范

- 根容器必须使用 `<WorkbenchPage>`（自适应撑满工作台内容区；不要套 `max-w-3xl` / `max-w-4xl` 等窄居中盒子导致左右留白过大）。
- 桌面端典型沙箱预览宽度为 **740–960px**。指标卡推荐使用 `<StatGrid columns={4}>` 或 `grid-cols-2 sm:grid-cols-4`（请用 `sm:` 断点，不要用 `md:` / `lg:`，避免常用宽度的 KPI 卡片过早折成两行）。
- Seed 顶部标题栏已展示当前工作台名称时，页面内部不要重复堆砌超大 Hero 标题栏；直接从紧凑 KPI、筛选工具栏与主数据视图开始，首屏即呈现内容。
- 颜色请统一使用 Tailwind 语义 OKLCH 令牌（`bg-background`、`bg-card`、`bg-muted`、`text-foreground`、`text-muted-foreground`、`border-border` 等），保证浅色与深色模式均可清晰阅读。

## 二、高频组件注意事项

- **`SearchInput` 与 `FilterChipGroup`**：值变更回调属性名是 `onChange`（**不是** `onValueChange`）。
- **`DataTable` / `Pagination`**：展示企业数据集或长列表时必须接入分页，避免直接写原生 `<table>` 或一次性渲染上千行数据。
- **图表（`BarChart`、`LineChart`、`PieChart`）**：使用 `@workbench/ui` 内置图表或通过 `seed_workbench_install_packages` 安装 `echarts`；不要手搓 `<div>` 柱状图。画完后请调用 `seed_workbench_inspect_page({ mode: "visual" })` 核验图表容器宽高非零且渲染正常。
- **弹窗与二次确认**：使用 `@workbench/ui` 的 `Dialog` / `AlertDialog`，严禁调用 `window.alert()`、`window.confirm()` 或 `window.prompt()`。
- **工具栏对齐**：同一行工具栏内的按钮、输入框、下拉框请保持一致尺寸档位（统一 `xs` `h-7`、`sm` `h-8` 或 `default` `h-9`）。
- **图标规范**：仅从 `lucide-react` 导入真实存在的图标名（不确定时可查阅 `<runtimeDir>/workbench-react.d.ts`）。
