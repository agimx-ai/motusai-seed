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

## 三、统一附件内嵌预览（`<AssetPreview />`）

工作台沙箱内禁止用 `<iframe src={blobUrl} />` 预览 PDF（浏览器内置 PDF 查看器会被隔离沙箱拦截白屏）。若要在页面双栏右侧或表单详情内常驻预览附件，请直接使用 `@workbench/ui` 的 `<AssetPreview />`：

- **内置全格式引擎**：离线按需加载渲染 PDF、Word（`.docx`）、Excel/CSV/TSV、图片、音视频、Markdown、JSON、代码与纯文本；无需工作台自行安装 `pdfjs-dist` / `xlsx` / `docx-preview`。
- **自适应工具栏**：宽度 `< 840px` 自动切换为「标题+动作」+「控制栏」双行排布，`< 500px` 自动紧凑排版；开启 `showExpandButton`（默认 `true`）时，点击右上角放大按钮可无缝在 `@workbench/sdk` 的 `previewAsset` 全屏窗中打开同一附件。
- **常用 Props**：`source`（`file` / `dataset` / `blob`）、`title`、`subtitle`、`badges`、`metadata`、`allowDownload`、`watermark`、`initialPage`、`initialSheet`、`actions`、`onAction`、`showExpandButton`、`height`、`className`。

```tsx
import { AssetPreview, SplitExplorer, SplitExplorerItem, SplitExplorerMain, SplitExplorerSidebar } from '@workbench/ui';
import { type PreviewAssetInput } from '@workbench/sdk';

<SplitExplorer sidebarWidth="296px">
  <SplitExplorerSidebar>
    {items.map((item) => (
      <SplitExplorerItem key={item.id} active={item.id === active.id} onClick={() => setActiveId(item.id)}>
        {item.filename}
      </SplitExplorerItem>
    ))}
  </SplitExplorerSidebar>
  <SplitExplorerMain>
    <AssetPreview
      source={active.source as PreviewAssetInput}
      title={active.filename}
      subtitle={`${active.code} · ${active.owner}`}
      badges={[{ label: active.statusLabel, tone: 'warning' }]}
      allowDownload={false}
      watermark="内部审阅"
      actions={[{ id: 'approve', label: '审批通过', variant: 'primary' }]}
      onAction={async (actionId) => {
        if (actionId === 'approve') await handleApprove(active.id);
      }}
      showExpandButton
      height={520}
    />
  </SplitExplorerMain>
</SplitExplorer>
```
