import type { DataCatalog } from './contracts.js';
import { LUCIDE_CANONICAL_ICON_NAMES } from './lucide-icons.js';

export { LUCIDE_CANONICAL_ICON_NAMES };

const LUCIDE_ICON_DECLARATIONS = [
  '  export const Icon: LucideIcon;',
  ...LUCIDE_CANONICAL_ICON_NAMES.flatMap((name) => [
    `  export const ${name}: LucideIcon;`,
    `  export const ${name}Icon: LucideIcon;`,
  ]),
].join('\n');

export const WORKBENCH_GITIGNORE = `# Managed by MotusAI Seed Workbench. Do not track local databases or build outputs.
*.sqlite
*.sqlite-*
**/*.sqlite
**/*.sqlite-*
dist/
node_modules/
`;

export const WORKBENCH_AGENTS_MD = `# MotusAI Seed 个人工作台微应用开发规范

## 文档溯源与防自行发挥红线（强制）

开发工作台必须严格遵守本机契约与官方开发手册，**禁止凭记忆猜 API、私自编造参数或绕过规范自行发挥**：
1. 先查阅 \`_runtime/workbench-sdk.d.ts\`、\`_runtime/workbench-ui.d.ts\`、\`_runtime/ui-catalog.md\` 与 \`_runtime/data-catalog.md\`；
2. 本地说明未覆盖的细则或完整范例，优先查阅官方开发手册（支持纯 Markdown 索引或任意页面加 \`.md\`）：工作台手册 \`https://motusseed.com/docs/workbench\`（\`https://motusseed.com/llms-workbench.txt\`）、Edge 后端与云函数手册 \`https://motusseed.com/docs/edge\`（\`https://motusseed.com/llms-edge.txt\`）、全站索引 \`https://motusseed.com/llms.txt\`；
3. 若本机契约与官网手册均未找到对应定义：**触及平台能力缺失、安全/沙箱边界、外网密钥或技术路线取舍时，必须立即停步并列出备选方案等待开发者授权**；属于纯前端常规逻辑或本机 \`.d.ts\` 已有精确签名（仅官网暂不可达/缺范例）时，可在不编造平台 API 的前提下继续实现，并在交付时显式提示开发者复核。

## 目录结构

- \`_runtime/\`：平台托管契约（**严格只读**），包含 React / SDK / \`@workbench/ui\` 类型声明、UI 组件清单、已授权插件能力与企业数据集目录（\`data-catalog.md\`）。
- \`workbench.json\`：工作台全局索引与云端绑定元数据（由平台管理）。
- \`apps/<appId>/\`：独立微应用目录，每个应用自带独立版本库与本地存储：
  - 前端源码：\`meta.json\`、\`App.tsx\`、\`i18n.ts\`、\`locales/*.json\`、模块化子组件 \`components/*.tsx\`。其中 \`meta.json\` 的可选 \`theme\` 字段保存工作台主题插件引用（\`{ kind: 'plugin', pluginId, themeId }\`），由宿主在创建/切换主题时自动同步并随 \`.seedapp\`、云端发布/分享与 Fork 流转（不打包主题文件，未安装对应主题插件时自动回退跟随客户端默认主题）；编辑 \`meta.json\` 时不要手动删除或篡改 \`theme\` 字段（宿主写入暂存区时也会自动保留）。
  - 服务端云函数（按需存在）：\`functions/<slug>/\`（\`function.json\`、\`index.ts\` 及子模块），不参与浏览器前端打包，由 \`workbench_verify\` 统一做 TypeScript 类型检查，并随应用 Git 提交、\`.seedapp\` 与 Fork 同步流转。
  - 私有业务表结构（按需随 \`.seedapp\` 导出/导入，不含业务数据）：\`collections/<slug>.json\`，导入时自动在目标工作台建表或非破坏性增量同步。
  - 随包代劳自动化剧本（按需存在，不含任何用户密码或 Cookie）：\`playbooks/<slug>.yaml\`，不参与前端打包，随应用 Git 提交、\`.seedapp\` 导出/导入、云端分享与 Fork 自动流转；业务助手与构建助手可通过 \`browser_run_playbook({ playbook_id: "workbench:<slug>", params })\` 直接驱动宿主内置「代劳」浏览器后台抓取或同步外部网页数据。
  - 独立版本库：\`apps/<appId>/.git\`、\`.gitignore\`。
- \`.staging/<appId>/\`：预览暂存区，写入即触发实时 HMR 渲染，不污染应用 Git 历史。

## 开发与发布流程

1. **增量写入暂存区**：仅在全局未绑定应用且需新建微应用时可调用 \`workbench_create_app\`；在具体工作台内构建或编辑时直接向当前应用的 \`.staging/<appId>/\` 增量写入（跨应用越界操作会在工具层被拦截）。
2. **先建表再写页面（连入 Edge 时）**：若微应用需要持久化业务数据，先调用 \`workbench_sync_collection\` 在 Edge 声明或演进托管业务表，再通过 \`useItems\` / \`useItemMutation\` 读写；**当前工作台自建的私有业务表在代码中优先使用短名**（如 \`'orders'\`、\`'team_tasks'\`），避免硬编码当前工作台的 \`wb_<short8>.\` 前缀，以保证 Fork、\`.seedapp\` 副本导入与跨组织迁移天然零串表；未连接 Edge 时工作台处于无持久化存储模式，仅能做纯前端页面看板或端侧实时工具。
2. **分阶段渐进构建（2～3 步）**：禁止把整页逻辑堆进单个 \`App.tsx\`：
   - **第 1 阶段（首屏骨架）**：写入 \`meta.json\`、轻量 \`App.tsx\`（\`WorkbenchPage\` + 按需紧凑 \`PageHeader\`）及第 1 个核心业务模块（如 \`components/OverviewSection.tsx\`），其余 \`components/*.tsx\` 先放语义化占位（各模块均带 \`data-section\` 与中文 \`data-section-title\`），确保首屏秒级渲染。
   - **第 2～3 阶段（逐块替换）**：每次替换 1～2 个 \`components/*.tsx\` 为完整交互实现，保持 \`data-section\` 与 \`data-section-title\` 不变。
   - **修改已有应用**：仅改动受影响的文件，不重写无关模块。
3. **校验闭环**：每次定稿前必须通过 \`workbench_verify\` 再执行 \`workbench_publish\`；遇到类型或合规报错按精确行号修复。

## 依赖与数据边界

- **预置运行时 + 按需安装第三方前端库**：
  - 免安装内置库：\`react\`、\`react-dom\`、\`lucide-react\`、\`zod\`、\`i18next\`、\`react-i18next\`、\`@workbench/sdk\`、\`@workbench/ui\`；
  - 任意纯前端 npm 包（如 \`echarts\`、\`@dnd-kit/core\`、\`@xyflow/react\`、\`xlsx\`、\`dayjs\`、\`qrcode\`、\`three\`、\`leaflet\` 等）：在引入前先调用 \`workbench_install_packages\`（会自动写入 \`meta.json\` \`dependencies\` 并打包进浏览器产物，不依赖本机 Node/npm 也不执行安装脚本）；
  - 严禁引用 \`node:*\`、Node 服务端/原生模块或绕过沙盒访问本地系统。
- **单一存储与企业数据源边界（无本地数据库）**：
  - 外部接入的企业数据集**永久只读**，严禁尝试写入或修改；多表关联按 \`data-catalog.md\` 中的关系字段查询，避免 \`1:N\` 明细行重复累加主表汇总。
  - **Edge 是唯一的持久化业务存储来源**：所有可写业务数据必须使用 \`workbench_sync_collection\` 建立 Edge 托管表并通过 \`useItems\` / \`useItemMutation\` 读写（同一套代码在 Seed 桌面端、Web、钉钉与企业微信中自动实时同步）。本工作台自建私有表优先传短名（如 \`'orders'\`）；企业共享表（\`org.<table_name>\`）、插件业务表（\`plg_*.*\`）及其他工作台共享表（\`wb_*.*\`）统一通过完整 key 调用 \`useItems\` / \`useItemMutation\` 读写，且**严禁**写入 \`meta.json\` 的 \`datasets\`（\`meta.json.datasets\` 仅声明外部只读数据集，\`workbench_verify\` 会直接拦截报错）。\`useLocalPref\` 仅用于浏览器级界面筛选/排版偏好，严禁存业务数据。
- **附件上传与统一预览**：托管附件上传使用 \`useFileUpload\`；**严禁使用 \`<iframe src={blobUrl} />\` 预览 PDF 或自行安装 \`pdfjs-dist\` / \`xlsx\`**（隔离沙箱会拦截 \`blob:null/...\` PDF 内置预览导致白屏）。点击弹窗、多附件画廊、审批动作、水印或权限控制预览统一调用 \`@workbench/sdk\` 的 \`previewAsset(items, options)\`；分栏左侧常驻或表单内嵌预览使用 \`@workbench/ui\` 的 \`<AssetPreview source={...} />\`（内置 PDF/Word/Excel/图片/音视频/Markdown/文本原生渲染及一键放大按钮）；\`useAsset\` 仅用于小图缩略图（\`<img src={url} />\`）、下载或自定义二进制读取，严禁手工拼接路径请求。最小写法骨架：

\`\`\`tsx
import { previewAsset } from '@workbench/sdk';
import { AssetPreview } from '@workbench/ui';

// 1) 命令式多附件画廊弹窗（支持 file / dataset / blob、防下载、水印与审批回调）
await previewAsset(
  [
    { kind: 'file', fileId, filename: '保密协议.pdf', badges: [{ label: '待审批', tone: 'warning' }] },
    { kind: 'dataset', datasetId: 'supplier_docs', recordId: rowId, field: 'quote_file', filename: '报价单.xlsx' },
  ],
  {
    allowDownload: false,
    watermark: '内部审阅',
    actions: [{ id: 'approve', label: '审批通过', variant: 'primary' }],
    onAction: async (actionId, ctx) => {
      if (actionId === 'approve') {
        await approveItem(ctx.item.id);
        await ctx.close();
      }
    },
  },
);

// 2) 分栏或表单内嵌预览（支持窄栏自动双行工具栏与右上角一键放大进 previewAsset）
<AssetPreview
  source={{ kind: 'file', fileId, filename: '保密协议.pdf' }}
  subtitle="AGR-2026-0418"
  allowDownload={false}
  watermark="内部审阅"
  showExpandButton
  height={480}
/>;
\`\`\`
- **当前登录用户身份（\`useCurrentUser\` / \`getCurrentUser\`）**：用于个性化展示、默认筛选「我负责的 / 我提交的」以及新建表单自动预填申请人。在企业 Edge 模式及 Edge Web Player 中返回的 \`user.id\` 为权威 Edge 员工 ID（与业务表 \`user_ref\` 字段一致），\`source\` 为 \`'edge'\`；在个人模式中为 Seed 账号（\`source: 'seed'\`）；在匿名公开分享链接中为 \`null\`。**前端身份仅用于展示与默认筛选，真实权限与 \`created_by\` / 审批人校验必须由 Edge 权限策略或云函数服务端从令牌权威解析。** 最小写法骨架：

\`\`\`tsx
import { useCurrentUser, useItems } from '@workbench/sdk';

const { user, loading: userLoading } = useCurrentUser();
const { rows: myTasks } = useItems<Task>(
  'tasks',
  user ? { filters: [{ field: 'assignee_id', op: 'eq', value: user.id }] } : undefined,
);
\`\`\`
- **组织通讯录与成员选择（\`useOrgDirectory\` / \`<MemberPicker />\` / 云函数 \`ctx.directory\`）**：
  - 前端表单指派、审批人/抄送人多选优先直接使用 \`@workbench/ui\` 的 **\`<MemberPicker />\`**（内部自动复用 \`useOrgDirectory()\`，支持姓名/账号/部门检索、按 \`department\` 含子部门过滤、单选/多选与历史离职 ID 回显），无需手写下拉框与 ID→姓名映射。
  - 需要部门树或自定义统计展示时调用 \`@workbench/sdk\` 的 \`useOrgDirectory()\` / \`getOrgDirectory()\`（个人模式及匿名公开链接返回 \`null\`，绝不泄露通讯录）。
  - 服务端钩子/定时任务/端点校验在职状态或按部门推送角标与通知时调用 \`ctx.directory\`（\`list\` / \`getById\` / \`listByDepartment\` / \`search\`）。最小写法骨架：

\`\`\`tsx
import { MemberPicker } from '@workbench/ui';

<MemberPicker value={assigneeId} onValueChange={(id) => setAssigneeId(id)} />
<MemberPicker multiple department="制造中心" value={ccIds} onValueChange={(ids) => setCcIds(ids)} />
\`\`\`
- **录音与语音转写（\`useVoiceInput\` / \`useAudioTranscription\` / \`recording\` 能力）**：
  - 实时麦克风听写用 \`useVoiceInput()\`（返回 \`start\`、\`stop\`、\`cancel\`、\`state\`、\`isRecording\`、\`isTranscribing\`、\`transcript\`、\`confirmedText\`、\`interimText\`、\`lastResult\`、\`error\`；录音期间实时流式更新 \`transcript\` / \`confirmedText\` / \`interimText\`，组件卸载时自动取消未结束会话）。
  - 音频文件或 Base64 转写用 \`useAudioTranscription()\`（底层调用内置 \`recording.transcribe_audio\`，支持 \`File\` / \`Blob\` / \`audioBase64\`，单次上限 25 MiB，可选 \`saveToMeeting: true\` 写入面聊记录）。
  - 控制或查询面聊录音用 \`useSeedCapability().invoke('recording', method, args)\`，支持 \`status\`、\`start\`、\`pause\`、\`resume\`、\`stop\`、\`cancel\`、\`switch_source\`、\`list\`、\`get\`、\`transcribe_audio\`（个人账号自动走 Cloud 积分，企业账号自动走 Edge 并按人民币计费）。最小写法骨架：

\`\`\`tsx
import { useVoiceInput, useAudioTranscription, useSeedCapability } from '@workbench/sdk';

const voice = useVoiceInput();
const { transcribeFile, busy } = useAudioTranscription();
const seedCap = useSeedCapability();

// 1. 实时听写：await voice.start(); 录音中读取 voice.transcript / voice.confirmedText / voice.interimText 实时出字，结束时 const res = await voice.stop();
// 2. 文件转写：const out = await transcribeFile(file, { language: 'auto', saveToMeeting: true });
// 3. 面聊控制：await seedCap.invoke('recording', 'status', {});
\`\`\`
- **云函数与服务端扩展（Cloud Functions）**：发送钉钉/企微通知、调用企业内部写接口、Excel 导入导出、执行 PG 跨表事务或独立沙箱计算（TypeScript 多文件包），部署后自动镜像到 \`.staging/<appId>/functions/<slug>/\`，前端统一使用 \`useFunction<TInput, TOut>(functionKey, action?)\` 或 \`edge.functions.invoke(...)\` 调用（**禁止**前端直接 \`import\` \`functions/\` 下文件）。标准写法骨架：

\`\`\`ts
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
    run_job: {
      executionMode: 'async',
      handler: async (ctx) => {
        ctx.progress(20, '加载数据');
        if (ctx.signal.aborted) return { aborted: true };
        ctx.progress(100, '完成');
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
            total: Number(row.qty ?? 0) * Number(row.unit_price ?? 0),
          }));
          return { items };
        }
        const patch = ctx.trigger.patch ?? {};
        const merged = { ...(ctx.trigger.previousItem ?? {}), ...(ctx.trigger.item ?? {}), ...patch };
        if ('qty' in patch || 'unit_price' in patch || merged.total == null) {
          return { patch: { ...patch, total: Number(merged.qty ?? 0) * Number(merged.unit_price ?? 0) } };
        }
        return { patch };
      },
    },
    {
      name: 'after_order_badge',
      collection: 'orders',
      events: ['afterCreate'],
      handler: async (ctx) => {
        // 即使工作台未打开或未开启后台运行，云函数也可实时推送侧边栏角标
        await ctx.badge.set({ dot: true, tone: 'info', autoClearOnFocus: true });
      },
    },
  ],
  schedules: {
    daily_pending_check: {
      cron: '0 9 * * 1-5',
      description: '工作日 09:00 检查待办并更新工作台侧边栏角标',
      handler: async (ctx) => {
        const pending = await ctx.items.queryAll('orders', { filters: [{ field: 'status', op: 'eq', value: 'pending' }] });
        if (pending.length > 0) await ctx.badge.set({ count: pending.length, tone: 'warning', autoClearOnFocus: true });
        else await ctx.badge.clear();
        return { count: pending.length };
      },
    },
  },
});
\`\`\`
- **运行保障与出网边界**：云函数默认享有平台弹性算力上限（\`300s\` / \`512 MB\` / \`10,000\` 次数据调用）且默认开放 \`ctx.notify\` 企微/钉钉通知与 \`ctx.badge\` 侧边栏角标推送（定时任务或数据钩子无需打开工作台即可更新未读角标），\`executionMode\`（\`sync\` / \`async\`）与 \`concurrency_mode\`（\`unlimited\` / \`single_flight\`）由源码及部署声明自主决定；外部 HTTP 请求（\`ctx.http.fetch\`）统一受 Edge 管理台「云函数 → 出网白名单」企业全局域名白名单管控（支持精确域名、\`host:port\` 与 \`*.domain.com\`）。
- **企微 / 钉钉通知与文件附件（\`ctx.notify\`）**：
  - **强制指定接收人**：\`ctx.notify.wecom\` 与 \`ctx.notify.dingtalk\` **严禁留空接收人**（必须显式传 \`userIds\` 或 \`touser\` / \`userid_list\`；仅在用户明确要求全员群发时才传 \`'@all'\`）；若支持 \`dry_run\` 参数，必须在调用 \`ctx.notify\` **之前**短路返回，且禁止把失败的群机器人 Webhook 静默回退到无接收人的应用通知。
  - **优先传 Edge \`userIds\`（免手填企微/钉钉 ID）**：服务端会自动把 Edge 员工 ID 解析为对应的企微/钉钉账号。用户说「发给我 / 每月定时发给我」时，直接在云函数里传 \`userIds: [ctx.user.id]\`（定时任务 \`schedules\` 会自动以工作台创建人身份运行，\`ctx.user.id\` 即“我”）；需要发给指定同事或多人时，前端使用 \`<MemberPicker multiple />\`（可默认预填 \`useCurrentUser().user?.id\`）保存 Edge 员工 ID 数组并传给 \`userIds\`，**无需让员工手工查找企微英文 userid**。
  - **企微直接发导出文件（Excel / CSV / PDF）**：\`ctx.notify.wecom\` 原生支持 \`file: { filename, data_base64, mime_type }\` 或 \`file: { fileId }\`（上限 20 MB），可配合 \`ctx.excel.build(...)\` 一步生成并直发给 \`userIds: [ctx.user.id]\`，无需搭建企微群机器人 Webhook 或申请出网白名单。
- **微应用内模型选择、思考等级与多模态 AI 推理（\`<ModelPicker />\` / \`useModels\` / \`useWorkbenchAI\`）**：
  - 让用户在微应用内选模型和思考等级时，直接使用 \`@workbench/ui\` 同源组件 **\`<ModelPicker />\`**（内部自动调用 \`useModels()\`，自带搜索、组织分组、视觉/推理能力徽标与思考等级滑块；仅需看图模型时加 \`requireVision\`，禁止手写模型下拉框）；
  - 需要纯文本/看图问答/模型评测时调用 \`useWorkbenchAI().generateText({ prompt, images?, systemPrompt?, model?, thinking?, maxTokens? })\`（返回 \`{ text, reasoning?, usage?, model_id?, finish_reason? }\`），需要严格 JSON 结构化输出时调用 \`generateObject({ ..., jsonSchema })\`；
  - 需要**以图搜图 / 跨模态图文检索 / 语义召回与重排**时，直接调用 \`useWorkbenchAI().embed({ inputs, model?, dimensions?, instruct? })\` 与 \`rerank({ query, documents, model?, topN?, instruct? })\`（以及 \`listRetrievalModels()\` 查询当前已配置的向量化/重排模型目录；前端支持传入纯文本、\`File\`/\`Blob\`、Data URL、\`https://\` 图片链接或 Edge \`fileId\`；在 Edge 云函数服务端批量建库或后端检索时则直接调用 \`ctx.ai.embed(...)\` / \`ctx.ai.rerank(...)\` / \`ctx.ai.generateText(...)\` / \`ctx.ai.generateObject(...)\`，需管理员在 Edge 管理台为该函数开启 \`ai\` 权限；**严禁让工作台自己索要百炼/OpenAI API Key 或手工配置出网白名单**）；
  - **图片必须通过 \`images\` 数组传入**（原生支持 \`File\` / \`Blob\`、\`data:image/...;base64,...\` Data URL 或 \`{ mimeType, data }\`，单次最多 10 张 PNG/JPEG/WebP/GIF，单张上限 10 MB），**严禁把图片 Base64 拼进纯文本 \`prompt\`**。最小写法骨架：

\`\`\`tsx
import { useState } from 'react';
import { useWorkbenchAI } from '@workbench/sdk';
import { ModelPicker } from '@workbench/ui';

const [modelId, setModelId] = useState('');
const [thinking, setThinking] = useState('');
const { generateText, busy } = useWorkbenchAI();

<ModelPicker
  requireVision
  value={modelId}
  thinkingValue={thinking}
  onSelectionChange={(id, level) => { setModelId(id); setThinking(level); }}
/>;
const res = await generateText({ prompt: '分析这张质检图', images: [file], model: modelId, thinking: thinking as never });

// 以图搜图 / 多模态向量化与重排（免 API Key，自动按空间路由 Edge 或 Cloud）
const { listRetrievalModels, embed, rerank } = useWorkbenchAI();
const catalog = await listRetrievalModels();
const vec = await embed({ inputs: [{ image: file }], dimensions: 1024 });
const top = await rerank({
  query: { image: file, text: '找同款型号' },
  documents: candidates.map((c) => ({ text: c.desc, fileId: c.fileId })),
  topN: 5,
});
\`\`\`
- **端侧能力与代劳剧本采数（\`useBrowserPlaybook\` / \`useSeedCapability\`）**：
  - **首选官方 Hook \`useBrowserPlaybook(playbookId, options)\`（3 行完成 0-Token RPA 取数 + 表头映射 + Edge 落库，自动防吞错）**：只需传入随包剧本 ID（\`'workbench:<slug>'\`）或个人剧本 ID，即可自动按严格入参执行 \`browser.run_playbook\`、检查 \`res.ok\` 并向上抛错（绝不吞错伪造成功）、提取 \`res.outputs[outputKey]?.rows\`、按 \`columnMap\`/\`mapRow\` 映射字段，并可选通过 \`syncToCollection\` + \`upsertOn\` 直接写入 Edge 托管表并自动刷新 \`useItems\`（需在 \`meta.json\` \`capabilities\` 声明 \`"browser"\`）：

\`\`\`tsx
import { useBrowserPlaybook, toast } from '@workbench/sdk';

const syncOrders = useBrowserPlaybook('workbench:sync-erp-orders', {
  columnMap: { 订单号: 'order_no', 客户名称: 'customer', 数量: 'qty' },
  syncToCollection: 'orders',
  upsertOn: ['order_no'],
});
// 按钮或 useWorkbenchAction 内直接调用：const res = await syncOrders.run({ month });
// 失败会直接抛出 Error 并写入 syncOrders.error，不会吞错误报成功
\`\`\`
  - **底层通用调用 \`useSeedCapability\`**：仅用于本机自动化/本地文件采集，调用内置 \`browser\` 能力时必须严格遵守 \`_runtime/seed-capabilities.d.ts\` 强类型契约：
    - \`list_playbooks\`：入参为空对象 \`{}\`，返回 \`{ playbooks }\`；
    - \`run_playbook\`：入参**仅允许** \`{ playbook_id?, yaml?, params?, tab_id?, background?, on_login_required?, keep_tab_open?, tab_ttl_ms? }\`（严禁传未声明的额外字段如 \`trigger_source\`）；返回值表格位于 \`res.outputs[outputKey]?.rows\`（不是 \`res.rows\`），且必须检查 \`res.ok\`；
    - \`save_playbook\`：入参 \`{ yaml, id? }\`，保存通过白名单校验的标准 YAML 到本机个人代劳剧本库；
    - \`open\` / \`handover\`：用户主动点「去登录」时，显式将客户端切换到「代劳」对应标签页并开放人工输入；
    - \`navigate\`：支持 \`{ action?: 'goto' | 'reload' | 'wait', url?, tab_id?, wait_for_selector?, wait_for_text?, timeout_ms?, required? }\`（同源与跨域 \`<iframe>\` 自动穿透，同 URL 重复导航安全刷新）；
    - \`read\` / \`save_media\` / \`capture_long_screenshot\` / \`diagnostics\`：探测当前页音视频并同会话安全下载、通用长截图拼接与脱敏会话诊断。
- **静态护栏提醒（\`workbench_verify\` 强制检查）**：
  1. 严禁在前端 TSX 中手写裸 \`<select>\` 或 \`<table>\`，统一使用 \`@workbench/ui\` 的 \`<Select>\` / \`<Combobox>\` 与 \`<DataTable>\`；
  2. 本工作台私有表统一使用短名（如 \`'orders'\`），严禁未引用他人工作台却硬编码他人 \`wb_<other8>.*\` 集合键；
  3. 凡从 \`useItems\` 解构 \`total\` 用于 KPI/统计时，必须在查询对象中显式传 \`include_total: true\`（否则 Edge 默认不计算总数导致展示 \`—\`）；
  4. \`useWorkbenchAction\` 必须声明合法 \`parameters\` 对象 Schema，且宣称“同步/抓取/刷新/导入”的动作必须执行真实异步调用，禁止用 \`setTab(...)\` 空壳敷衍。
- **随包代劳自动化剧本（\`playbooks/<slug>.yaml\`）**：当微应用需要从无 API 外部网页后台采集或同步数据时，可将脱敏后的标准 YAML 剧本写入源码目录 \`playbooks/<slug>.yaml\`（**严禁**前端 TSX 直接 \`import\` 该目录，也严禁写入任何账号密码或 Cookie；遇登录步骤必须写 \`action: handover_login\` 或 \`on_login_required: handover\`；对 Vue/React 等 SPA 异步渲染页面可在 \`extract\` 前加 \`action: wait_for\` + \`wait_for_selector\` / \`wait_for_text\` / \`timeout_ms\`，同源与跨域 \`<iframe>\` 表格及控件均自动穿透）。\`workbench_verify\` 会自动校验 YAML 安全边界，且该文件会随 Git 提交、\`.seedapp\` 导出导入、云端分享与 Fork 自动流转。搭配 \`useWorkbenchCopilot\` 引导业务助手一键运行 \`workbench:<slug>\` 的标准写法：

\`\`\`yaml
# playbooks/sync-erp-orders.yaml
version: 1
name: 抓取 ERP 待发货订单
description: 打开 ERP 订单页按月份筛选并提取待发货明细表
site_origin: https://erp.company.com
start_url: https://erp.company.com/orders
risk_level: read
inputs:
  - key: month
    label: 查询月份
    type: date
    default: "2026-12"
outputs:
  - key: orders_table
    kind: table
    label: 订单明细表
steps:
  - id: s1
    action: navigate
    url: https://erp.company.com/orders
    intent: 打开 ERP 订单页
    on_login_required: handover
  - id: s2
    action: fill
    locator: { role: textbox, name: 查询月份 }
    value: "{{month}}"
    intent: 输入查询月份
  - id: s3
    action: click
    locator: { role: button, name: 查询订单 }
    intent: 点击查询订单
  - id: s4
    action: wait_for
    wait_for_selector: "#ordersTable tbody tr"
    timeout_ms: 10000
    intent: 等待异步订单明细表格渲染完成
  - id: s5
    action: extract
    locator: { fallback_css: "#ordersTable" }
    extract_key: orders_table
    extract_mode: table
    intent: 采集订单明细表
\`\`\`

\`\`\`tsx
useWorkbenchCopilot({
  name: '订单同步助理',
  instructions: '当用户要求拉取最新 ERP 订单时，直接调用本工作台随包代劳剧本 workbench:sync-erp-orders 获取实时表格，并写入订单业务表。',
  starterPrompts: [
    { label: '同步本月 ERP 订单', prompt: '帮我抓取本月最新的 ERP 待发货订单并更新到看板。' },
  ],
});
\`\`\`

## 布局与 UI 规范

- **满宽与响应式**：顶层始终使用 \`<WorkbenchPage>\` 铺满画布（勿套 \`max-w-3xl\` / \`max-w-4xl\` 窄容器）。沙箱默认桌面宽度约 \`740–960px\`，4 列指标卡统一使用 \`<StatGrid columns={4}>\` 或 \`grid-cols-2 sm:grid-cols-4\`（用 \`sm:\` 而非 \`md:\` / \`lg:\`），确保桌面端保持单行 4 列。
- **克制首屏结构**：遵循选定视觉风格，仅在\`流光玻璃 (Glass Aura)\`或明确汇报展示场景下使用摘要横幅；填报、台账、审批、库存类工作台直接从紧凑核心指标、筛选栏与主表区起手，宿主顶栏已展示标题时可省略多余的 \`<PageHeader>\`。
- **统一组件与令牌**：
  - 颜色与表面使用 OKLCH 语义令牌（\`bg-background\`、\`bg-card\`、\`bg-muted\`、\`text-foreground\`、\`text-muted-foreground\`、\`border-border\` 等），同时兼顾亮暗双主题对比度。
  - 优先复用 \`@workbench/ui\` 原语与复合组件（\`Checkbox\`、\`Combobox\`、\`DatePicker\`、\`MonthPicker\`、\`DropdownMenu\`、\`Dialog\`、\`AlertDialog\`、\`Pagination\`、\`DataTable\`、\`BarChart\` / \`LineChart\` / \`PieChart\`、\`StatusBadge\`），禁止手写裸 \`<table>\`、原生 \`<select>\`、原生日期输入框或 \`<div>\` 柱状图。
  - **禁止原生阻塞弹窗**：Electron 沙箱 iframe 不支持 \`window.prompt\` / \`window.alert\` / \`window.confirm\`（调用会静默返回 \`null\`），请统一使用 \`@workbench/ui\` 的 \`Dialog\`、\`AlertDialog\` 或 \`toast\`。
  - 长列表或企业数据集表格必须开启分页（\`<Pagination />\` 或 \`<DataTable pagination={...} />\`）；同一行/工具栏控件保持统一尺寸档位（\`default\` \`h-9\` / \`sm\` \`h-8\` / \`xs\` \`h-7\`）。

## 多语言与 i18n 规范

- **统一使用 \`i18next\` + \`react-i18next\`**：所有微应用界面文案、表头、状态、提示语与弹窗标题必须集中维护在 \`locales/zh-CN.json\`、\`locales/en-US.json\`（或更多语种 JSON）中，通过组件内的 \`useTranslation()\` / \`t('...')\` 渲染。
- **SDK 仅负责通知**：在 \`i18n.ts\` 中用 \`i18next.createInstance().use(initReactI18next).init({ lng: getLocale(), fallbackLng: 'zh-CN', ... })\` 初始化独立实例，并调用 \`@workbench/sdk\` 的 \`onLocaleChange((lng) => { void i18n.changeLanguage(lng); })\` 监听宿主语言切换，根节点包一层 \`<I18nextProvider i18n={i18n}>\`；宿主切换语言时微应用会在不重载沙箱的前提下实时响应。
- **禁止硬编码三元文案**：严禁在业务组件中写死单语文案，更禁止写 \`locale === 'en-US' ? '...' : '...'\`；\`@workbench/ui\` 内置原语（\`Pagination\`、\`DatePicker\`、\`MonthPicker\`、\`Combobox\`、\`DataTable\`、\`SearchInput\`、\`Chart\`、\`StatusBadge\` 等）会自动跟随宿主语言。

## 业务助手与宿主提醒集成

- **上下文与动作暴露**：对包含筛选、表单录入、批量填报、状态切换或草稿保存的工作台，从 \`@workbench/sdk\` 引入 \`useWorkbenchContext\`、\`useWorkbenchAction\`、\`useWorkbenchCopilot\` 与 \`quoteToCopilot\`：通过 \`useWorkbenchCopilot({ name, icon, badge, placeholder, instructions, starterPrompts })\` 为宿主原生业务助手定制专属身份、快捷策略指令与实时领域规则（**禁止另外自建悬浮或右侧聊天栏**）；\`useWorkbenchAction\` 返回对象支持可选 \`presentation: { title, summary, metrics, actions }\`，让业务助手在回复中直接渲染指标变化芯片与零延迟快捷操作按钮。
- **行级 / 卡片业务对象引用（\`quoteToCopilot\` / \`<CopilotQuoteButton />\`）**：需要点击表格行、异常卡片或图表节点一键唤起右下角业务助手并带上该业务记录时，直接调用 \`quoteToCopilot({ id, kind, label, summary, data }, { prompt?, autoSend?, replace?, open? })\`（或直接使用 \`@workbench/ui\` 的 \`<CopilotQuoteButton reference={...} />\`），宿主会自动展开原生业务助手、将该对象挂入统一引用托盘（支持连点多条累加、同 \`id\` 自动更新、悬停预览、点击移除）并聚焦输入框；另提供 \`clearCopilotQuotes(ids?)\` 与 \`openWorkbenchCopilot(options?)\`。
- **用户体验规范**：\`starterPrompts\` 的 \`prompt\` 必须写用户真实自然语言，\`presentation.title\` 与助手回复须使用面向用户的产品/业务语言（严禁向用户暴露内部 \`action\` 名称、英文枚举代码或参数字段）。
- **最小示例**：
  \`\`\`tsx
  useWorkbenchCopilot({
    name: '策略助理',
    icon: 'sparkles',
    badge: '规则校验',
    placeholder: '描述你想调整的条件或规则…',
    instructions: rulesMd + '\\n回复请使用通俗中文业务语言，严禁暴露内部动作名与参数字段。',
    starterPrompts: [{ label: '一键消冲突', prompt: '帮我先消除当前排产硬冲突，急单尽量不动。' }],
  });
  useWorkbenchContext('view_state', { changedCount, hardConflicts });
  useWorkbenchAction({
    name: 'view.resolve_conflicts',
    description: '消除硬冲突并返回指标对比',
    handler: () => ({
      ok: true,
      summary: '已完成冲突消除。',
      presentation: {
        title: '硬冲突消除结果',
        metrics: [{ label: '硬冲突', before: 2, after: 0, polarity: 'lower-is-better' }],
        actions: [{ label: '撤回本轮', action: 'view.undo', variant: 'secondary' }],
      },
    }),
  });
  \`\`\`
- **侧边栏图标角标（前端持久化 + 云函数实时推送）**：
  - 客户端默认按组织持久化最后一次角标状态（切换走或未开后台运行也不会丢失），仅在显式清零、删除工作台或设 \`autoClearOnFocus: true\` 后聚焦工作台时清除；
  - 前台打开时使用 \`useWorkbenchBadge(count, options?)\` / \`setWorkbenchBadge\` / \`clearWorkbenchBadge\`（\`count > 9\` 显示 \`9+\`，\`{ dot: true }\` 显示圆点，\`tone: 'info' | 'warning' | 'danger'\`）；
  - **推荐做法**：对于关闭页签、不开启后台运行仍需即时提醒的待办/审批/定时巡检场景，直接在 Edge 云函数 \`schedules\` 或 \`hooks\` 中调用 \`ctx.badge.set({ count, tone, autoClearOnFocus, userIds? })\` / \`ctx.badge.clear({ userIds? })\`，服务端会持久化并经实时通道直接点亮客户端角标（\`autoClearOnFocus: true\` 点击进入工作台后仅清理当前用户已读状态）。
`;

export const WORKBENCH_REACT_DTS = `// Built-in ambient declarations for Workbench React 19 / JSX / lucide-react / zod typechecking.
declare namespace JSX {
  type Element = any;
  interface IntrinsicAttributes {
    key?: string | number | null;
  }
  interface IntrinsicElements {
    input: import('react').InputHTMLAttributes<HTMLInputElement>;
    select: import('react').SelectHTMLAttributes<HTMLSelectElement>;
    textarea: import('react').TextareaHTMLAttributes<HTMLTextAreaElement>;
    button: import('react').ButtonHTMLAttributes<HTMLButtonElement>;
    form: import('react').FormHTMLAttributes<HTMLFormElement>;
    [elemName: string]: import('react').HTMLAttributes<any>;
  }
  interface ElementAttributesProperty {
    props: {};
  }
  interface ElementChildrenAttribute {
    children: {};
  }
}

declare module 'react' {
  export type ReactNode = any;
  export type ReactElement<P = any> = any;
  export type FC<P = {}> = (props: P) => ReactNode;
  export type CSSProperties = Record<string, string | number | undefined>;
  export type SyntheticEvent<T = Element> = {
    preventDefault(): void;
    stopPropagation(): void;
    currentTarget: T;
    target: any;
    nativeEvent: any;
    bubbles: boolean;
    cancelable: boolean;
    defaultPrevented: boolean;
    timeStamp: number;
    type: string;
    [key: string]: any;
  };
  export type ChangeEvent<T = Element> = SyntheticEvent<T> & {
    target: T & { value: string; checked?: boolean; files?: FileList | null; name?: string };
    currentTarget: T;
  };
  export type FormEvent<T = Element> = SyntheticEvent<T>;
  export type KeyboardEvent<T = Element> = SyntheticEvent<T> & {
    key: string;
    code: string;
    altKey: boolean;
    ctrlKey: boolean;
    metaKey: boolean;
    shiftKey: boolean;
    repeat: boolean;
  };
  export type MouseEvent<T = Element> = SyntheticEvent<T> & {
    clientX: number;
    clientY: number;
    pageX: number;
    pageY: number;
    screenX: number;
    screenY: number;
    button: number;
    buttons: number;
    altKey: boolean;
    ctrlKey: boolean;
    metaKey: boolean;
    shiftKey: boolean;
    relatedTarget: EventTarget | null;
  };
  export type DragEvent<T = Element> = MouseEvent<T> & {
    dataTransfer: DataTransfer;
  };
  export type FocusEvent<T = Element> = SyntheticEvent<T> & {
    relatedTarget: EventTarget | null;
  };
  export type PointerEvent<T = Element> = MouseEvent<T> & {
    pointerId: number;
    pointerType: string;
    isPrimary: boolean;
  };
  export type WheelEvent<T = Element> = MouseEvent<T> & {
    deltaX: number;
    deltaY: number;
    deltaZ: number;
    deltaMode: number;
  };
  export type TouchEvent<T = Element> = SyntheticEvent<T> & {
    touches: any;
    targetTouches: any;
    changedTouches: any;
  };
  export type ClipboardEvent<T = Element> = SyntheticEvent<T> & {
    clipboardData: DataTransfer;
  };
  export type UIEvent<T = Element> = SyntheticEvent<T> & {
    detail: number;
  };
  export type EventHandler<E> = (event: E) => void;
  export type HTMLAttributes<T = any> = {
    key?: string | number | null;
    ref?: any;
    className?: string;
    style?: CSSProperties;
    id?: string;
    title?: string;
    children?: ReactNode;
    onClick?: EventHandler<MouseEvent<T>>;
    onDoubleClick?: EventHandler<MouseEvent<T>>;
    onContextMenu?: EventHandler<MouseEvent<T>>;
    onMouseDown?: EventHandler<MouseEvent<T>>;
    onMouseUp?: EventHandler<MouseEvent<T>>;
    onMouseEnter?: EventHandler<MouseEvent<T>>;
    onMouseLeave?: EventHandler<MouseEvent<T>>;
    onMouseMove?: EventHandler<MouseEvent<T>>;
    onMouseOver?: EventHandler<MouseEvent<T>>;
    onMouseOut?: EventHandler<MouseEvent<T>>;
    onDrag?: EventHandler<DragEvent<T>>;
    onDragStart?: EventHandler<DragEvent<T>>;
    onDragEnd?: EventHandler<DragEvent<T>>;
    onDragEnter?: EventHandler<DragEvent<T>>;
    onDragLeave?: EventHandler<DragEvent<T>>;
    onDragOver?: EventHandler<DragEvent<T>>;
    onDrop?: EventHandler<DragEvent<T>>;
    onKeyDown?: EventHandler<KeyboardEvent<T>>;
    onKeyUp?: EventHandler<KeyboardEvent<T>>;
    onKeyPress?: EventHandler<KeyboardEvent<T>>;
    onFocus?: EventHandler<FocusEvent<T>>;
    onBlur?: EventHandler<FocusEvent<T>>;
    onChange?: EventHandler<FormEvent<T>>;
    onInput?: EventHandler<FormEvent<T>>;
    onSubmit?: EventHandler<FormEvent<T>>;
    onReset?: EventHandler<FormEvent<T>>;
    onScroll?: EventHandler<UIEvent<T>>;
    onWheel?: EventHandler<WheelEvent<T>>;
    onPointerDown?: EventHandler<PointerEvent<T>>;
    onPointerMove?: EventHandler<PointerEvent<T>>;
    onPointerUp?: EventHandler<PointerEvent<T>>;
    onPointerCancel?: EventHandler<PointerEvent<T>>;
    onTouchStart?: EventHandler<TouchEvent<T>>;
    onTouchMove?: EventHandler<TouchEvent<T>>;
    onTouchEnd?: EventHandler<TouchEvent<T>>;
    onCopy?: EventHandler<ClipboardEvent<T>>;
    onCut?: EventHandler<ClipboardEvent<T>>;
    onPaste?: EventHandler<ClipboardEvent<T>>;
    [key: string]: any;
  };
  export type FormHTMLAttributes<T = any> = HTMLAttributes<T> & {
    action?: string;
    method?: string;
    noValidate?: boolean;
  };
  export type ButtonHTMLAttributes<T = any> = HTMLAttributes<T> & {
    type?: 'button' | 'submit' | 'reset';
    disabled?: boolean;
  };
  export type InputHTMLAttributes<T = any> = HTMLAttributes<T> & {
    type?: string;
    value?: string | number | readonly string[];
    defaultValue?: string | number | readonly string[];
    checked?: boolean;
    defaultChecked?: boolean;
    placeholder?: string;
    disabled?: boolean;
    required?: boolean;
    onChange?: (event: ChangeEvent<T>) => void;
  };
  export type SelectHTMLAttributes<T = any> = HTMLAttributes<T> & {
    value?: string | number | readonly string[];
    defaultValue?: string | number | readonly string[];
    disabled?: boolean;
    onChange?: (event: ChangeEvent<T>) => void;
  };
  export type TextareaHTMLAttributes<T = any> = HTMLAttributes<T> & {
    value?: string | number | readonly string[];
    defaultValue?: string | number | readonly string[];
    placeholder?: string;
    rows?: number;
    disabled?: boolean;
    onChange?: (event: ChangeEvent<T>) => void;
  };
  export type RefObject<T> = { current: T | null };
  export type MutableRefObject<T> = { current: T };
  export type Dispatch<A> = (value: A) => void;
  export type SetStateAction<S> = S | ((prevState: S) => S);

  export function useState<S>(initialState: S | (() => S)): [S, Dispatch<SetStateAction<S>>];
  export function useState<S = undefined>(): [S | undefined, Dispatch<SetStateAction<S | undefined>>];
  export function useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
  export function useLayoutEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
  export function useMemo<T>(factory: () => T, deps: readonly unknown[]): T;
  export function useCallback<T extends (...args: any[]) => any>(callback: T, deps: readonly unknown[]): T;
  export function useRef<T>(initialValue: T): MutableRefObject<T>;
  export function useRef<T>(initialValue: T | null): RefObject<T>;
  export function useReducer<S, A>(reducer: (state: S, action: A) => S, initialState: S): [S, Dispatch<A>];
  export function useId(): string;
  export const Fragment: FC<{ children?: ReactNode }>;
  const React: Record<string, any>;
  export default React;
}

declare module 'react/jsx-runtime' {
  export const Fragment: any;
  export function jsx(type: any, props: any, key?: any): any;
  export function jsxs(type: any, props: any, key?: any): any;
}

declare module 'lucide-react' {
  import type { FC } from 'react';
  export type LucideProps = { size?: number | string; strokeWidth?: number | string; className?: string; color?: string; 'aria-hidden'?: boolean | 'true' | 'false'; [key: string]: any };
  export type LucideIcon = FC<LucideProps>;
  const icons: Record<string, LucideIcon>;
  export { icons };
${LUCIDE_ICON_DECLARATIONS}
}

declare module 'zod' {
  export const z: any;
  export default z;
}

declare module 'i18next' {
  export type TFunction = (key: string, options?: Record<string, unknown>) => string;
  export type Resource = Record<string, Record<string, Record<string, unknown>>>;
  export type InitOptions = {
    lng?: string;
    fallbackLng?: string | string[];
    defaultNS?: string;
    ns?: string | string[];
    initAsync?: boolean;
    resources?: Resource;
    interpolation?: { escapeValue?: boolean };
    returnNull?: boolean;
    returnEmptyString?: boolean;
    [key: string]: unknown;
  };
  export interface i18n {
    language: string;
    resolvedLanguage?: string;
    use: (module: any) => i18n;
    init: (options?: InitOptions) => Promise<TFunction>;
    changeLanguage: (lng: string) => Promise<TFunction>;
    t: TFunction;
    exists: (key: string, options?: Record<string, unknown>) => boolean;
    on: (event: string, callback: (...args: any[]) => void) => void;
    off: (event: string, callback: (...args: any[]) => void) => void;
    addResourceBundle: (
      lng: string,
      ns: string,
      resources: Record<string, unknown>,
      deep?: boolean,
      overwrite?: boolean,
    ) => i18n;
  }
  export function createInstance(): i18n;
  const i18next: {
    createInstance: typeof createInstance;
    [key: string]: any;
  };
  export default i18next;
}

declare module 'react-i18next' {
  import type { FC, ReactNode } from 'react';
  import type { i18n, TFunction } from 'i18next';
  export const initReactI18next: { type: '3rdParty'; init: (instance: i18n) => void };
  export const I18nextProvider: FC<{ i18n: i18n; defaultNS?: string; children?: ReactNode }>;
  export function useTranslation(ns?: string | string[]): {
    t: TFunction;
    i18n: i18n;
    ready: boolean;
  };
}
`;

export const WORKBENCH_SDK_DTS = `declare module '@workbench/sdk' {
  export type EdgeFilterOp =
    | 'eq'
    | 'neq'
    | 'gt'
    | 'gte'
    | 'lt'
    | 'lte'
    | 'in'
    | 'not_in'
    | 'contains'
    | 'not_contains'
    | 'starts_with'
    | 'between'
    | 'is_null'
    | 'is_not_null';
  export type EdgeFilter = {
    field: string;
    op: EdgeFilterOp;
    value?: unknown;
  };
  export type EdgeJoinOnCondition = {
    left_field: string;
    right_field: string;
  };
  export type EdgeJoinSpec = {
    dataset: string;
    as: string;
    type?: 'inner' | 'left';
    on: EdgeJoinOnCondition[];
    filters?: EdgeFilter[];
  };
  export type ItemsQuery = {
    select?: string[];
    filters?: EdgeFilter[];
    search?: { text: string; fields?: string[] };
    joins?: EdgeJoinSpec[];
    group_by?: string[];
    time_buckets?: Array<{ field: string; bucket: 'day' | 'week' | 'month' | 'quarter' | 'year'; as: string }>;
    metrics?: Array<{ as: string; fn: 'count' | 'count_distinct' | 'sum' | 'avg' | 'min' | 'max'; field?: string }>;
    aggregations?: Array<{ as: string; fn: 'count' | 'count_distinct' | 'sum' | 'avg' | 'min' | 'max'; field?: string }>;
    having?: EdgeFilter[];
    sort?: Array<{ field: string; dir?: 'asc' | 'desc'; direction?: 'asc' | 'desc' }>;
    page?: number;
    page_size?: number;
    limit?: number;
    cursor?: string;
    include_total?: boolean;
    include_deleted?: boolean;
    bypass_cache?: boolean;
  };
  export type ItemsQueryResult<TRow = Record<string, unknown>> = {
    collection: string;
    kind: 'managed_collection' | 'external_dataset';
    read_only: boolean;
    rows: TRow[];
    total: number | null;
    has_more: boolean;
    next_cursor: string | null;
    page: number;
    page_size: number;
    fetched_at: string;
  };
  export const edge: {
    readItems<TRow = Record<string, unknown>>(collection: string, query?: ItemsQuery): Promise<ItemsQueryResult<TRow>>;
    readItem<TRow = Record<string, unknown>>(collection: string, id: string): Promise<TRow>;
    createItem<TRow = Record<string, unknown>>(collection: string, item: Record<string, unknown>): Promise<{ rows: TRow[]; inserted: number; updated: number }>;
    upsertItems<TRow = Record<string, unknown>>(collection: string, items: Array<Record<string, unknown>>, upsertOn?: string[]): Promise<{ rows: TRow[]; inserted: number; updated: number }>;
    updateItem<TRow = Record<string, unknown>>(collection: string, id: string, patch: Record<string, unknown>, expectedVersion?: number): Promise<TRow>;
    deleteItem(collection: string, id: string, hard?: boolean): Promise<{ deleted: true; id: string }>;
    functions: {
      list(): Promise<{ functions: Array<Record<string, unknown>> }>;
      invoke<TOut = unknown>(
        functionKey: string,
        options?: { action?: string; input?: Record<string, unknown>; async?: boolean; lockKey?: string },
      ): Promise<{
        run_id: string;
        status: 'running' | 'succeeded';
        execution_mode: 'sync' | 'async';
        output?: TOut;
        progress_pct?: number;
        progress_message?: string;
        duration_ms: number | null;
      }>;
      getRun<TOut = unknown>(runId: string): Promise<{
        run: {
          id: string;
          status: 'running' | 'succeeded' | 'failed' | 'cancelled';
          progress_pct: number;
          progress_message: string;
          output_json: TOut | null;
          error_message: string | null;
          duration_ms: number | null;
        };
      }>;
      cancelRun(runId: string): Promise<{ run: Record<string, unknown> }>;
    };
  };
  export function useItems<TRow extends object = Record<string, unknown>>(
    collection: string,
    query?: ItemsQuery,
    options?: { enabled?: boolean; realtime?: boolean; refreshSeconds?: number },
  ): {
    data: ItemsQueryResult<TRow> | null;
    rows: TRow[];
    total: number | null;
    hasMore: boolean;
    nextCursor: string | null;
    readOnly: boolean;
    loading: boolean;
    error: string | null;
    refetch: () => Promise<void>;
  };
  export function useItemMutation<TRow extends object = Record<string, unknown>>(
    collection: string,
  ): {
    create: (item: Partial<TRow>) => Promise<TRow>;
    upsertMany: (rows: Array<Partial<TRow>>, options?: { upsertOn?: string[] }) => Promise<{ rows: TRow[]; inserted: number; updated: number }>;
    update: (id: string | number, patch: Partial<TRow>, expectedVersion?: number) => Promise<TRow>;
    remove: (id: string | number, hard?: boolean) => Promise<{ deleted: boolean }>;
    busy: boolean;
    error: string | null;
  };
  export function useFunction<TInput extends object = Record<string, unknown>, TOutput = unknown>(
    functionKey: string,
    defaultAction?: string,
  ): {
    run: (
      input?: TInput,
      options?: { action?: string; async?: boolean; lockKey?: string; pollIntervalMs?: number },
    ) => Promise<TOutput>;
    cancel: () => Promise<void>;
    busy: boolean;
    progress: number;
    progressMessage: string;
    runId: string | null;
    data: TOutput | null;
    error: string | null;
  };
  export type UploadedFileMeta = {
    id: string;
    filename: string;
    mime_type: string;
    size_bytes: number;
    sha256: string;
    storage_driver: 'local' | 's3';
    created_at: string;
  };
  export function useFileUpload(): {
    upload: (file: File, meta?: { collection?: string; itemId?: string }) => Promise<UploadedFileMeta>;
    busy: boolean;
    error: string | null;
  };
  export type AssetRef =
    | { kind: 'file'; fileId: string }
    | { kind?: 'dataset'; datasetId: string; recordId: string | number; field: string };
  export function useAsset(
    ref: AssetRef | null | undefined,
    options?: { enabled?: boolean },
  ): {
    url: string | null;
    blob: Blob | null;
    mimeType: string | null;
    filename: string | null;
    size: number;
    loading: boolean;
    error: string | null;
    refetch: () => Promise<void>;
  };
  export type PreviewAssetBadgeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';
  export type PreviewAssetBadge = { label: string; tone?: PreviewAssetBadgeTone };
  export type PreviewAssetMetaItem = { label: string; value: string };
  export type PreviewAssetActionVariant = 'primary' | 'secondary' | 'destructive';
  export type PreviewAssetAction = {
    id: string;
    label: string;
    variant?: PreviewAssetActionVariant;
    disabled?: boolean;
  };
  export type PreviewAssetItemMeta = {
    id?: string;
    filename?: string;
    mimeType?: string;
    title?: string;
    subtitle?: string;
    badges?: PreviewAssetBadge[];
    metadata?: PreviewAssetMetaItem[];
    allowDownload?: boolean;
    watermark?: string;
    initialPage?: number;
    initialSheet?: string;
    actions?: PreviewAssetAction[];
  };
  export type PreviewAssetInput =
    | ({ kind: 'file'; fileId: string } & PreviewAssetItemMeta)
    | ({ kind?: 'dataset'; datasetId: string; recordId: string | number; field: string } & PreviewAssetItemMeta)
    | ({ kind: 'blob'; blob: Blob | File | ArrayBuffer | Uint8Array; filename: string; mimeType?: string } & PreviewAssetItemMeta);
  export type PreviewAssetActionContext = {
    index: number;
    item: PreviewAssetInput;
    close: () => Promise<void>;
    setIndex: (index: number) => Promise<void>;
  };
  export type PreviewAssetOptions = {
    initialIndex?: number;
    title?: string;
    subtitle?: string;
    badges?: PreviewAssetBadge[];
    metadata?: PreviewAssetMetaItem[];
    allowDownload?: boolean;
    watermark?: string;
    initialPage?: number;
    initialSheet?: string;
    actions?: PreviewAssetAction[];
    onAction?: (actionId: string, context: PreviewAssetActionContext) => void | Promise<void>;
    onIndexChange?: (index: number) => void;
    onClose?: () => void;
  };
  export type PreviewAssetHandle = {
    sessionId: string;
    close: () => Promise<void>;
    setIndex: (index: number) => Promise<void>;
    closed: Promise<void>;
  };
  export function previewAsset(
    input: PreviewAssetInput | PreviewAssetInput[],
    options?: PreviewAssetOptions,
  ): Promise<PreviewAssetHandle>;
  export function useLocalPref<T>(key: string, initialValue: T): [T, (next: T) => void];
  export type SeedBrowserCapabilityMethods = import('./seed-capabilities').SeedBrowserCapabilityMethods;
  export type SeedBrowserPlaybookRunResult = import('./seed-capabilities').SeedBrowserPlaybookRunResult;
  export type SeedBrowserPlaybookSummary = import('./seed-capabilities').SeedBrowserPlaybookSummary;
  export type SeedBrowserPlaybookDownload = import('./seed-capabilities').SeedBrowserPlaybookDownload;
  export type SeedBrowserTableOutput = import('./seed-capabilities').SeedBrowserTableOutput;
  export interface SeedCapabilityInvokeFn {
    <M extends keyof SeedBrowserCapabilityMethods>(
      capability: 'browser',
      method: M,
      args?: SeedBrowserCapabilityMethods[M]['args'],
    ): Promise<SeedBrowserCapabilityMethods[M]['result']>;
    <T = unknown, C extends string = string>(
      capability: C extends 'browser' ? never : C,
      method: string,
      args?: Record<string, unknown>,
    ): Promise<T>;
  }
  export function useSeedCapability(): {
    invoke: SeedCapabilityInvokeFn;
    busy: boolean;
  };
  export type UseBrowserPlaybookOptions<TRow extends Record<string, unknown> = Record<string, string>> = {
    outputKey?: string;
    defaultParams?: Record<string, unknown>;
    tabId?: string;
    columnMap?: Record<string, string>;
    mapRow?: (row: Record<string, string>, index: number) => TRow;
    syncToCollection?: string;
    upsertOn?: string[];
    yaml?: string;
  };
  export type BrowserPlaybookHookRunResult<TRow extends Record<string, unknown> = Record<string, string>> = {
    ok: true;
    playbookId: string;
    playbookName: string;
    runMode: 'deterministic' | 'healed';
    outputKey: string | null;
    columns: string[];
    rows: TRow[];
    rawRows: Array<Record<string, string>>;
    rowCount: number;
    syncedCount: number;
    outputs: SeedBrowserPlaybookRunResult['outputs'];
    downloads: SeedBrowserPlaybookDownload[];
    finalUrl: string;
    finalTitle: string;
    durationMs: number;
    ranAt: string;
    raw: SeedBrowserPlaybookRunResult;
  };
  /** Official high-level hook for Delegate Browser playbooks with strict args, error propagation, column mapping, and optional Edge collection sync. */
  export function useBrowserPlaybook<TRow extends Record<string, unknown> = Record<string, string>>(
    playbookId?: string,
    options?: UseBrowserPlaybookOptions<TRow>,
  ): {
    run: (
      params?: Record<string, unknown>,
      override?: { playbookId?: string; yaml?: string; outputKey?: string; tabId?: string },
    ) => Promise<BrowserPlaybookHookRunResult<TRow>>;
    running: boolean;
    busy: boolean;
    rows: TRow[];
    columns: string[];
    lastResult: BrowserPlaybookHookRunResult<TRow> | null;
    lastRunAt: string | null;
    error: string | null;
    reset: () => void;
  };
  export type SeedAgentModel = {
    id: string;
    name: string;
    provider: string;
    model?: string;
    is_default: boolean;
    thinking_levels: string[];
    default_thinking_level?: string;
    input_modalities?: string[];
    output_modalities?: string[];
    supported_parameters?: string[];
    context_window?: number;
    max_output_tokens?: number;
    reasoning_mandatory?: boolean;
    icon_data_url?: string;
    icon_dark_data_url?: string;
    badge?: string;
    display_original_multiplier_basis_points?: number;
    display_discounted_multiplier_basis_points?: number;
    source?: 'platform' | 'organization';
    organization_id?: string;
    organization_name?: string;
    billing_type?: 'credits' | 'org_byok';
  };
  export function listModels(options?: { forceRefresh?: boolean }): Promise<SeedAgentModel[]>;
  export function useModels(options?: { enabled?: boolean }): {
    models: SeedAgentModel[];
    defaultModel: SeedAgentModel | null;
    loading: boolean;
    error: string | null;
    refresh: () => Promise<SeedAgentModel[]>;
  };
  export type WorkbenchAIThinkingLevel = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  export type WorkbenchAIImageMimeType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
  export type WorkbenchAIImageInput =
    | Blob
    | string
    | {
        mimeType?: string;
        data?: string;
        dataUrl?: string;
      };
  export type WorkbenchAIUsage = {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
  export type WorkbenchAITextResult = {
    text: string;
    reasoning?: string;
    usage?: WorkbenchAIUsage;
    model_id?: string;
    finish_reason?: string;
  };
  export type WorkbenchAIObjectResult<T = unknown> = {
    object: T;
    raw_text: string;
    reasoning?: string;
    usage?: WorkbenchAIUsage;
    model_id?: string;
  };
  export type WorkbenchAIRetrievalItemInput =
    | string
    | {
        text?: string;
        image?: WorkbenchAIImageInput;
        fileId?: string;
        file_id?: string;
      };
  export type WorkbenchAIRetrievalUsage = {
    input_tokens: number;
    image_tokens: number;
    total_tokens: number;
  };
  export type WorkbenchAIEmbedResult = {
    model_id: string;
    upstream_model_id?: string;
    provider?: string;
    route?: 'text' | 'multimodal';
    dimensions: number;
    embeddings: Array<{ index: number; values: number[] }>;
    usage?: WorkbenchAIRetrievalUsage;
  };
  export type WorkbenchAIRerankResult = {
    model_id: string;
    upstream_model_id?: string;
    provider?: string;
    results: Array<{ index: number; relevance_score: number }>;
    usage?: WorkbenchAIRetrievalUsage;
  };
  export type WorkbenchAIRetrievalModelSummary = {
    model_id: string;
    display_name: string;
    model_type: 'embedding' | 'rerank';
    provider?: string;
    supports_multimodal: boolean;
    badge?: string | null;
    is_default?: boolean;
  };
  export type WorkbenchAIRetrievalCatalog = {
    embedding: {
      enabled: boolean;
      configured?: boolean;
      default_model_id: string;
      supports_multimodal: boolean;
      models: WorkbenchAIRetrievalModelSummary[];
    };
    rerank: {
      enabled: boolean;
      configured?: boolean;
      default_model_id: string;
      supports_multimodal: boolean;
      models: WorkbenchAIRetrievalModelSummary[];
    };
  };
  export function useWorkbenchAI(): {
    generateText: (input: {
      prompt: string;
      systemPrompt?: string;
      model?: string;
      thinking?: WorkbenchAIThinkingLevel | '';
      maxTokens?: number;
      images?: WorkbenchAIImageInput[];
    }) => Promise<WorkbenchAITextResult>;
    generateObject: <T = unknown>(input: {
      prompt: string;
      systemPrompt?: string;
      jsonSchema: Record<string, unknown>;
      model?: string;
      thinking?: WorkbenchAIThinkingLevel | '';
      maxTokens?: number;
      images?: WorkbenchAIImageInput[];
    }) => Promise<WorkbenchAIObjectResult<T>>;
    embed: (input: {
      inputs: WorkbenchAIRetrievalItemInput[];
      model?: string;
      route?: 'auto' | 'text' | 'multimodal';
      dimensions?: number;
      instruct?: string;
    }) => Promise<WorkbenchAIEmbedResult>;
    rerank: (input: {
      query: WorkbenchAIRetrievalItemInput;
      documents: WorkbenchAIRetrievalItemInput[];
      model?: string;
      topN?: number;
      top_n?: number;
      instruct?: string;
    }) => Promise<WorkbenchAIRerankResult>;
    listRetrievalModels: () => Promise<WorkbenchAIRetrievalCatalog>;
    busy: boolean;
  };
  export type WorkbenchCopilotStarterPrompt = {
    label: string;
    prompt: string;
  };
  export type WorkbenchCopilotConfig = {
    name?: string;
    icon?: string;
    badge?: string;
    placeholder?: string;
    instructions?: string;
    starterPrompts?: WorkbenchCopilotStarterPrompt[];
  };
  export type WorkbenchActionMetricPolarity = 'lower-is-better' | 'higher-is-better' | 'neutral';
  export type WorkbenchActionMetricDelta = {
    label: string;
    before?: number | string;
    after: number | string;
    unit?: string;
    polarity?: WorkbenchActionMetricPolarity;
  };
  export type WorkbenchActionButtonVariant = 'primary' | 'secondary' | 'destructive';
  export type WorkbenchActionQuickAction = {
    label: string;
    action: string;
    args?: Record<string, unknown>;
    variant?: WorkbenchActionButtonVariant;
  };
  export type WorkbenchActionPresentation = {
    title?: string;
    summary?: string;
    metrics?: WorkbenchActionMetricDelta[];
    actions?: WorkbenchActionQuickAction[];
  };
  export type WorkbenchActionResult<TData = unknown> = {
    ok: boolean;
    summary?: string;
    data?: TData;
    presentation?: WorkbenchActionPresentation;
  };
  export type WorkbenchCopilotReferenceInput = {
    /** Stable business identifier (e.g. "sku:14010002" or "po:PO-2026-008"); deduplicates/updates existing references. */
    id?: string;
    /** Short category badge displayed in the Copilot reference tray (e.g. "SKU", "订单", "客户"). */
    kind?: string;
    /** Concise human-readable title shown in the reference pill and chat bubble. */
    label: string;
    /** Optional 1-2 line summary shown below the title in the preview card. */
    summary?: string;
    /** Optional structured business payload forwarded to Copilot (row object, IDs, metrics, etc.). */
    data?: unknown;
    /** Optional logical source identifier or UI path. */
    source?: string;
  };
  export type WorkbenchCopilotQuoteOptions = {
    /** Optional draft prompt pre-filled into the Copilot composer (or sent immediately when \`autoSend: true\`). */
    prompt?: string;
    /** Automatically send the prompt with the attached references instead of waiting for user input (default false). */
    autoSend?: boolean;
    /** Replace any currently attached references instead of appending/updating (default false). */
    replace?: boolean;
    /** Automatically expand the host Copilot drawer/floating panel (default true). */
    open?: boolean;
  };
  export type WorkbenchOpenCopilotOptions = {
    references?: WorkbenchCopilotReferenceInput | WorkbenchCopilotReferenceInput[];
    prompt?: string;
    autoSend?: boolean;
    replace?: boolean;
  };
  export function useWorkbenchCopilot(config: WorkbenchCopilotConfig | null | undefined): void;
  export function useWorkbenchContext(key: string, value: unknown): void;
  export function useWorkbenchAction<
    TArgs extends Record<string, unknown> = Record<string, unknown>,
    TResult = WorkbenchActionResult | unknown,
  >(spec: {
    name: string;
    description: string;
    parameters?: Record<string, unknown>;
    handler: (args: TArgs) => TResult | Promise<TResult>;
  }): void;
  /** Push structured business object reference(s) into the host Workbench Copilot's unified reference tray and expand Copilot. */
  export function quoteToCopilot(
    input: WorkbenchCopilotReferenceInput | WorkbenchCopilotReferenceInput[],
    options?: WorkbenchCopilotQuoteOptions,
  ): Promise<{ ok: boolean; count?: number }>;
  /** Clear all attached references (or only the specified reference IDs) from the host Workbench Copilot tray. */
  export function clearCopilotQuotes(ids?: string | string[]): Promise<{ ok: boolean }>;
  /** Expand the host Workbench Copilot drawer directly, optionally attaching references and/or pre-filling/sending a prompt. */
  export function openWorkbenchCopilot(
    options?: WorkbenchOpenCopilotOptions,
  ): Promise<{ ok: boolean; count?: number }>;
  export type WorkbenchLocale = string;
  export function getLocale(): WorkbenchLocale;
  export function onLocaleChange(listener: (locale: WorkbenchLocale) => void): () => void;
  export function useLocale(): WorkbenchLocale;
  export type WorkbenchCurrentUserOrganization = {
    id: string;
    name: string;
  };
  /** Public current-user identity exposed to sandboxed workbenches; never includes tokens or email. */
  export type WorkbenchCurrentUser = {
    id: string;
    displayName: string;
    username?: string;
    avatarUrl?: string | null;
    role?: string;
    department?: string;
    organization?: WorkbenchCurrentUserOrganization | null;
    source: 'edge' | 'seed';
  };
  /** Read the current authenticated user (Edge employee in Edge mode, Seed account otherwise, null if anonymous). */
  export function getCurrentUser(options?: { forceRefresh?: boolean }): Promise<WorkbenchCurrentUser | null>;
  /** React hook for reading the current authenticated user for display, default filters, and form pre-filling. */
  export function useCurrentUser(): {
    user: WorkbenchCurrentUser | null;
    loading: boolean;
    error: string | null;
    refresh: () => Promise<WorkbenchCurrentUser | null>;
  };
  export type WorkbenchOrgMember = {
    id: string;
    username: string;
    displayName: string;
    department: string;
    role: string;
  };
  export type WorkbenchOrgDepartment = {
    id: string;
    parentId: string | null;
    name: string;
    fullPath: string;
    memberCount: number;
    members: WorkbenchOrgMember[];
  };
  export type WorkbenchOrgDirectory = {
    organizationName: string;
    currentUserId?: string;
    departments: WorkbenchOrgDepartment[];
    unassignedMembers: WorkbenchOrgMember[];
    members: WorkbenchOrgMember[];
  };
  /** Read active organization members & departments (null in personal mode or anonymous public links). */
  export function getOrgDirectory(options?: { forceRefresh?: boolean }): Promise<WorkbenchOrgDirectory | null>;
  /** React hook returning the active organization directory, deduplicated members, and departments. */
  export function useOrgDirectory(options?: { enabled?: boolean }): {
    directory: WorkbenchOrgDirectory | null;
    members: WorkbenchOrgMember[];
    departments: WorkbenchOrgDepartment[];
    loading: boolean;
    error: string | null;
    refresh: () => Promise<WorkbenchOrgDirectory | null>;
  };
  export type WorkbenchVoiceState = 'idle' | 'starting' | 'recording' | 'transcribing';
  export type WorkbenchVoiceResult = {
    text: string;
    durationMs: number;
  };
  export type WorkbenchAudioTranscriptSegment = {
    speaker: string;
    speaker_index: number;
    start_ms: number;
    end_ms: number;
    text: string;
  };
  export type WorkbenchAudioTranscriptionResult = {
    text: string;
    duration_ms: number;
    language: 'auto' | 'zh' | 'en';
    segments: WorkbenchAudioTranscriptSegment[];
    meeting_id?: string;
  };
  /** Lightweight live streaming microphone dictation hook (auto-routes Cloud credits or Edge). */
  export function useVoiceInput(): {
    state: WorkbenchVoiceState;
    isRecording: boolean;
    isTranscribing: boolean;
    /** Full live transcript updated in real time (confirmedText + interimText). */
    transcript: string;
    /** Finalized sentences accumulated so far during the current voice session. */
    confirmedText: string;
    /** Mutable in-progress phrase currently being recognized. */
    interimText: string;
    error: string | null;
    lastResult: WorkbenchVoiceResult | null;
    start: () => Promise<string>;
    stop: () => Promise<WorkbenchVoiceResult | null>;
    cancel: () => Promise<void>;
  };
  /** Transcribe an audio File/Blob or base64 payload via built-in \`recording.transcribe_audio\`. */
  export function useAudioTranscription(): {
    busy: boolean;
    error: string | null;
    transcribeFile: (
      file: File | Blob,
      options?: {
        filename?: string;
        mimeType?: string;
        language?: 'auto' | 'zh' | 'en';
        saveToMeeting?: boolean;
        title?: string;
      },
    ) => Promise<WorkbenchAudioTranscriptionResult>;
    transcribeBase64: (input: {
      audioBase64: string;
      filename?: string;
      mimeType?: string;
      language?: 'auto' | 'zh' | 'en';
      saveToMeeting?: boolean;
      title?: string;
    }) => Promise<WorkbenchAudioTranscriptionResult>;
  };
  export const toast: {
    info: (message: string) => void;
    success: (message: string) => void;
    warning: (message: string) => void;
    error: (message: string) => void;
  };
  /** Badge tone on the workbench sidebar icon. Defaults to 'info' (blue). */
  export type WorkbenchBadgeTone = 'danger' | 'info' | 'warning';
  export type WorkbenchBadgeOptions = {
    tone?: WorkbenchBadgeTone;
    autoClearOnFocus?: boolean;
  };
  export type WorkbenchBadgeInput =
    | number
    | null
    | undefined
    | {
        count?: number | null;
        dot?: boolean;
        tone?: WorkbenchBadgeTone;
        autoClearOnFocus?: boolean;
      };
  /** Set or update the badge on this workbench's sidebar icon (> 9 renders 9+, 0 or empty clears). */
  export function setWorkbenchBadge(input: WorkbenchBadgeInput, options?: WorkbenchBadgeOptions): void;
  /** Clear any active badge from this workbench's sidebar icon. */
  export function clearWorkbenchBadge(): void;
  /** Synchronize this workbench's sidebar icon badge with React state and clear on unmount. */
  export function useWorkbenchBadge(input: WorkbenchBadgeInput, options?: WorkbenchBadgeOptions): void;
}

declare module '@motus-ai/edge-function-sdk' {
  import type { EdgeFilter, ItemsQuery, ItemsQueryResult } from '@workbench/sdk';
  export type EdgeFunctionItemsClient = {
    query: <TRow = Record<string, unknown>>(collection: string, query?: ItemsQuery) => Promise<ItemsQueryResult<TRow>>;
    list: <TRow = Record<string, unknown>>(collection: string, query?: ItemsQuery) => Promise<ItemsQueryResult<TRow>>;
    queryAll: <TRow = Record<string, unknown>>(
      collection: string,
      query?: Omit<ItemsQuery, 'cursor' | 'page'>,
    ) => Promise<TRow[]>;
    get: <TRow = Record<string, unknown>>(collection: string, id: string) => Promise<{ item: TRow }>;
    create: <TRow = Record<string, unknown>>(collection: string, item: Record<string, unknown>) => Promise<TRow>;
    createMany: <TRow = Record<string, unknown>>(
      collection: string,
      items: Array<Record<string, unknown>>,
    ) => Promise<{ inserted: number; rows: TRow[] }>;
    upsertMany: <TRow = Record<string, unknown>>(
      collection: string,
      items: Array<Record<string, unknown>>,
      upsertOn?: string[] | { upsert_on?: string[]; upsertOn?: string[] },
    ) => Promise<{ inserted: number; updated: number; rows: TRow[] }>;
    update: <TRow = Record<string, unknown>>(
      collection: string,
      id: string,
      patch: Record<string, unknown>,
      expectedVersion?: number,
    ) => Promise<{ item: TRow }>;
    delete: (collection: string, id: string, hard?: boolean) => Promise<{ deleted: true; id: string }>;
    deleteWhere: (
      collection: string,
      filters: EdgeFilter[],
      opts?: { hard?: boolean; allowAll?: boolean },
    ) => Promise<{ deleted: number; ids: string[] }>;
  };
  export type EdgeFunctionContext<TIn = Record<string, unknown>> = {
    runId: string;
    functionKey: string;
    action: string;
    triggerKind: 'endpoint' | 'hook' | 'schedule';
    input: TIn;
    /** Event details (beforeCreate: { items }, beforeUpdate: { patch, previousItem, item }, after*: { item, previousItem }). */
    trigger: {
      event?: string;
      op?: 'create' | 'update' | 'delete';
      collection?: string;
      items?: Array<Record<string, unknown>>;
      item?: Record<string, unknown>;
      previousItem?: Record<string, unknown> | null;
      itemId?: string;
      patch?: Record<string, unknown>;
      schedule?: string;
      cron?: string;
      scheduled_at?: string;
    };
    user: {
      id: string;
      username: string;
      display_name: string | null;
      department: string;
      role: string;
    } | null;
    signal: AbortSignal;
    log: {
      info: (...args: unknown[]) => void;
      warn: (...args: unknown[]) => void;
      error: (...args: unknown[]) => void;
    };
    progress: (pct: number, message?: string) => void;
    items: EdgeFunctionItemsClient & {
      transaction: <T>(fn: (tx: EdgeFunctionItemsClient) => Promise<T>) => Promise<T>;
    };
    datasets: {
      query: <TRow = Record<string, unknown>>(datasetIdOrKey: string, query?: ItemsQuery) => Promise<ItemsQueryResult<TRow>>;
      queryAll: <TRow = Record<string, unknown>>(
        datasetIdOrKey: string,
        query?: Omit<ItemsQuery, 'cursor' | 'page'>,
      ) => Promise<TRow[]>;
    };
    files: {
      read: (fileId: string) => Promise<{ filename: string; mime_type: string; size_bytes: number; data_base64: string }>;
      upload: (input: {
        filename: string;
        mime_type?: string;
        data_base64: string;
        collection?: string;
        item_id?: string;
      }) => Promise<{ id: string; filename: string; mime_type: string; size_bytes: number }>;
      delete: (fileId: string) => Promise<{ deleted: true; id: string }>;
    };
    excel: {
      parse: (input: {
        fileId?: string;
        dataBase64?: string;
        sheetName?: string;
        maxRows?: number;
      }) => Promise<{
        sheets: Array<{ name: string; columns: string[]; rows: Array<Record<string, unknown>> }>;
      }>;
      build: (
        sheets: Array<{ name?: string; columns?: string[]; rows?: Array<Record<string, unknown>> }>,
      ) => Promise<{ data_base64: string; mime_type: string }>;
    };
    http: {
      /** Outbound HTTP request governed by Edge's enterprise-wide HTTP domain whitelist. */
      fetch: (
        url: string,
        init?: {
          method?: string;
          headers?: Record<string, string>;
          body?: unknown;
          timeoutMs?: number;
          signHmac?: boolean;
        },
      ) => Promise<{ ok: boolean; status: number; headers: Record<string, string>; data: unknown }>;
    };
    notify: {
      /**
       * Sends WeCom / DingTalk notifications directly when enterprise channels are configured.
       * Recipients are REQUIRED (pass Edge \`userIds\`, e.g. \`[ctx.user.id]\`, or explicit \`touser\` / \`userid_list\`;
       * pass \`'@all'\` only when the user explicitly requests a full-company broadcast).
       * WeCom also natively supports binary file attachments (up to 20 MB, e.g. from \`ctx.excel.build()\` or \`fileId\`).
       */
      wecom: (
        payload: (
          | { touser: string; userIds?: string[] }
          | { userIds: string[]; touser?: string }
        ) & (
          | {
              message: string;
              file?:
                | { fileId: string; filename?: string; mime_type?: string }
                | { filename: string; data_base64: string; mime_type?: string };
            }
          | {
              file:
                | { fileId: string; filename?: string; mime_type?: string }
                | { filename: string; data_base64: string; mime_type?: string };
              message?: string;
            }
        ),
      ) => Promise<{
        ok: boolean;
        msgid?: string | null;
        media_id?: string;
        file_msgid?: string | null;
        unresolved_users?: string[];
      }>;
      dingtalk: (
        payload: { message: string } & (
          | { userid_list: string; userIds?: string[] }
          | { userIds: string[]; userid_list?: string }
        ),
      ) => Promise<{ ok: boolean; task_id?: number | null; unresolved_users?: string[] }>;
    };
    badge: {
      /** Updates the Seed client sidebar badge for the workbench (pushed in real time even when closed). */
      set: (payload: {
        count?: number;
        dot?: boolean;
        tone?: 'danger' | 'warning' | 'info' | 'neutral';
        autoClearOnFocus?: boolean;
        /** Required only for org-scoped functions invoked outside a workbench; workbench-scoped functions default to owner workbench. */
        workbenchId?: string;
        /** Optional target user IDs; omit to broadcast to all authorized members of the workbench. */
        userIds?: string[];
      }) => Promise<{
        workbench_id: string;
        count: number;
        dot: boolean;
        tone: 'danger' | 'warning' | 'info' | 'neutral';
        auto_clear_on_focus: boolean;
        updated_at: string;
      }>;
      /** Clears the sidebar badge for the target workbench (or specified users). */
      clear: (payload?: { workbenchId?: string; userIds?: string[] }) => Promise<{
        workbench_id: string;
        count: number;
        dot: boolean;
        tone: 'danger' | 'warning' | 'info' | 'neutral';
        auto_clear_on_focus: boolean;
        updated_at: string;
      }>;
    };
    cache: {
      get: <T = unknown>(key: string) => Promise<T | null>;
      set: (key: string, value: unknown, ttlSeconds?: number) => Promise<void>;
      del: (key: string) => Promise<void>;
    };
    directory: {
      /** Read-only active employee & department directory (never includes emails or credentials). */
      list: (opts?: { department?: string; role?: string }) => Promise<{
        members: Array<{ id: string; username: string; displayName: string; department: string; role: string }>;
        departments: Array<{ id: string; parentId: string | null; name: string; fullPath: string; memberCount: number }>;
      }>;
      getById: (id: string) => Promise<{
        id: string;
        username: string;
        displayName: string;
        department: string;
        role: string;
      } | null>;
      /** Matches department id, name, fullPath (including sub-departments), or member.department. */
      listByDepartment: (department: string) => Promise<Array<{
        id: string;
        username: string;
        displayName: string;
        department: string;
        role: string;
      }>>;
      search: (query: string, limit?: number) => Promise<Array<{
        id: string;
        username: string;
        displayName: string;
        department: string;
        role: string;
      }>>;
    };
    secrets: {
      get: (key: string) => Promise<string | undefined>;
    };
    /** Platform AI capabilities governed by the Edge function 'ai' permission toggle (zero custom API keys or HTTP whitelist required). */
    ai: {
      embed: (input: {
        inputs: Array<string | { text?: string; image?: string; fileId?: string; file_id?: string }>;
        model?: string;
        route?: 'auto' | 'text' | 'multimodal';
        dimensions?: number;
        instruct?: string;
      }) => Promise<{
        model_id: string;
        upstream_model_id: string;
        provider: string;
        route: 'text' | 'multimodal';
        dimensions: number;
        embeddings: Array<{ index: number; values: number[] }>;
        usage: { input_tokens: number; image_tokens: number; total_tokens: number };
      }>;
      rerank: (input: {
        query: string | { text?: string; image?: string; fileId?: string; file_id?: string };
        documents: Array<string | { text?: string; image?: string; fileId?: string; file_id?: string }>;
        model?: string;
        topN?: number;
        top_n?: number;
        instruct?: string;
      }) => Promise<{
        model_id: string;
        upstream_model_id: string;
        provider: string;
        results: Array<{ index: number; relevance_score: number }>;
        usage: { input_tokens: number; image_tokens: number; total_tokens: number };
      }>;
      generateText: (input: {
        prompt: string;
        systemPrompt?: string;
        model?: string;
        maxTokens?: number;
        temperature?: number;
        images?: Array<{ mimeType: string; data: string } | { fileId: string } | string>;
      }) => Promise<{
        text: string;
        raw_text: string;
        model_id: string;
        usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
        finish_reason?: string;
      }>;
      generateObject: <T = unknown>(input: {
        prompt: string;
        systemPrompt?: string;
        jsonSchema: Record<string, unknown>;
        model?: string;
        maxTokens?: number;
        temperature?: number;
        images?: Array<{ mimeType: string; data: string } | { fileId: string } | string>;
      }) => Promise<{
        object: T;
        raw_text: string;
        model_id: string;
        usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
      }>;
    };
  };
  export type EdgeExtensionHookDef = {
    name?: string;
    collection: string;
    events: Array<'beforeCreate' | 'afterCreate' | 'beforeUpdate' | 'afterUpdate' | 'beforeDelete' | 'afterDelete'>;
    whenFieldsChanged?: string[];
    when_fields_changed?: string[];
    match?: Record<string, unknown>;
    handler: (ctx: EdgeFunctionContext, trigger?: EdgeFunctionContext['trigger']) => Promise<unknown> | unknown;
  };
  export type EdgeExtensionDefinition = {
    endpoints?: Record<
      string,
      | ((ctx: EdgeFunctionContext) => Promise<unknown> | unknown)
      | {
          description?: string;
          executionMode?: 'sync' | 'async';
          execution_mode?: 'sync' | 'async';
          inputSchema?: Record<string, unknown>;
          input_schema?: Record<string, unknown>;
          outputSchema?: Record<string, unknown>;
          output_schema?: Record<string, unknown>;
          handler: (ctx: EdgeFunctionContext) => Promise<unknown> | unknown;
        }
    >;
    hooks?: EdgeExtensionHookDef[] | Record<string, EdgeExtensionHookDef>;
    schedules?: Record<
      string,
      {
        cron: string;
        description?: string;
        input?: Record<string, unknown>;
        handler: (ctx: EdgeFunctionContext) => Promise<unknown> | unknown;
      }
    >;
  };
  export function defineEdgeExtension<T extends EdgeExtensionDefinition>(spec: T): T;
  export function defineEdgeFunction<TIn = Record<string, unknown>, TOut = unknown>(
    spec:
      | ((ctx: EdgeFunctionContext<TIn>) => Promise<TOut> | TOut)
      | {
          description?: string;
          executionMode?: 'sync' | 'async';
          execution_mode?: 'sync' | 'async';
          inputSchema?: Record<string, unknown>;
          input_schema?: Record<string, unknown>;
          outputSchema?: Record<string, unknown>;
          output_schema?: Record<string, unknown>;
          handler: (ctx: EdgeFunctionContext<TIn>) => Promise<TOut> | TOut;
        },
  ): typeof spec;
}
`;

export const WORKBENCH_UI_DTS = `declare module '@workbench/ui' {
  import type { ButtonHTMLAttributes, HTMLAttributes, InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from 'react';
  export function cn(...inputs: unknown[]): string;

  // shadcn/ui New York v4 Primitives
  export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: 'default' | 'destructive' | 'outline' | 'secondary' | 'ghost' | 'link';
    size?: 'default' | 'sm' | 'xs' | 'lg' | 'icon' | 'icon-sm';
    asChild?: boolean;
  };
  export function Button(props: ButtonProps): ReactNode;
  export type BadgeVariant = 'default' | 'secondary' | 'outline' | 'success' | 'warning' | 'destructive';
  export function Badge(props: HTMLAttributes<HTMLSpanElement> & { variant?: BadgeVariant }): ReactNode;
  export type InputProps = InputHTMLAttributes<HTMLInputElement> & {
    size?: 'default' | 'sm' | 'xs';
    htmlSize?: number;
  };
  export function Input(props: InputProps): ReactNode;
  export function Textarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>): ReactNode;
  export function Label(props: HTMLAttributes<HTMLLabelElement> & { htmlFor?: string }): ReactNode;
  export function Card(props: HTMLAttributes<HTMLDivElement>): ReactNode;
  export function CardHeader(props: HTMLAttributes<HTMLDivElement>): ReactNode;
  export function CardTitle(props: HTMLAttributes<HTMLDivElement>): ReactNode;
  export function CardDescription(props: HTMLAttributes<HTMLDivElement>): ReactNode;
  export function CardAction(props: HTMLAttributes<HTMLDivElement>): ReactNode;
  export function CardContent(props: HTMLAttributes<HTMLDivElement>): ReactNode;
  export function CardFooter(props: HTMLAttributes<HTMLDivElement>): ReactNode;
  export function Separator(props: { orientation?: 'horizontal' | 'vertical'; className?: string }): ReactNode;
  export function Skeleton(props: HTMLAttributes<HTMLDivElement>): ReactNode;
  export function Switch(props: { checked?: boolean; defaultChecked?: boolean; onCheckedChange?: (checked: boolean) => void; disabled?: boolean; ariaLabel?: string; className?: string }): ReactNode;
  export type CheckboxProps = {
    checked?: boolean | 'indeterminate';
    defaultChecked?: boolean;
    onCheckedChange?: (checked: boolean) => void;
    disabled?: boolean;
    label?: ReactNode;
    description?: ReactNode;
    id?: string;
    ariaLabel?: string;
    'aria-label'?: string;
    className?: string;
  };
  export function Checkbox(props: CheckboxProps): ReactNode;

  // Searchable Combobox (single & multiple)
  export type ComboboxOption = {
    value: string;
    label: string;
    description?: string;
    keywords?: string[];
    disabled?: boolean;
    group?: string;
  };
  export type ComboboxProps = {
    options: ComboboxOption[];
    multiple?: boolean;
    value?: string | string[];
    defaultValue?: string | string[];
    onValueChange?: (value: any) => void;
    placeholder?: string;
    searchPlaceholder?: string;
    emptyText?: string;
    clearable?: boolean;
    disabled?: boolean;
    maxDisplayTags?: number;
    size?: 'default' | 'sm' | 'xs';
    className?: string;
    contentClassName?: string;
  };
  export function Combobox(props: ComboboxProps): ReactNode;

  // Date & Month Pickers
  export type DatePickerProps = {
    value?: string;
    onValueChange?: (value: string) => void;
    placeholder?: string;
    min?: string;
    max?: string;
    clearable?: boolean;
    disabled?: boolean;
    size?: 'default' | 'sm' | 'xs';
    className?: string;
  };
  export function DatePicker(props: DatePickerProps): ReactNode;
  export type MonthPickerProps = {
    value?: string;
    onValueChange?: (value: string) => void;
    valueFormat?: 'YYYY-MM' | 'YYYYMM';
    placeholder?: string;
    min?: string;
    max?: string;
    clearable?: boolean;
    disabled?: boolean;
    size?: 'default' | 'sm' | 'xs';
    className?: string;
  };
  export function MonthPicker(props: MonthPickerProps): ReactNode;

  // DropdownMenu (declarative items or composable subcomponents)
  export type DropdownMenuItemOption = {
    key?: string;
    label: ReactNode;
    icon?: ReactNode;
    shortcut?: string;
    destructive?: boolean;
    disabled?: boolean;
    separatorBefore?: boolean;
    onSelect?: () => void;
  };
  export type DropdownMenuProps = {
    trigger?: ReactNode;
    items?: DropdownMenuItemOption[];
    align?: 'start' | 'center' | 'end';
    side?: 'top' | 'right' | 'bottom' | 'left';
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    className?: string;
    children?: ReactNode;
  };
  export function DropdownMenu(props: DropdownMenuProps): ReactNode;
  export function DropdownMenuRoot(props: { open?: boolean; defaultOpen?: boolean; onOpenChange?: (open: boolean) => void; children: ReactNode }): ReactNode;
  export function DropdownMenuTrigger(props: { asChild?: boolean; children: ReactNode }): ReactNode;
  export function DropdownMenuContent(props: { align?: 'start' | 'center' | 'end'; side?: 'top' | 'right' | 'bottom' | 'left'; sideOffset?: number; className?: string; children: ReactNode }): ReactNode;
  export function DropdownMenuItem(props: { icon?: ReactNode; shortcut?: string; destructive?: boolean; disabled?: boolean; keepOpen?: boolean; onSelect?: () => void; className?: string; children: ReactNode }): ReactNode;
  export function DropdownMenuLabel(props: HTMLAttributes<HTMLDivElement>): ReactNode;
  export function DropdownMenuSeparator(props: HTMLAttributes<HTMLDivElement>): ReactNode;

  // AlertDialog
  export type AlertDialogProps = {
    open: boolean;
    onOpenChange?: (open: boolean) => void;
    onClose?: () => void;
    title: ReactNode;
    description?: ReactNode;
    confirmText?: string;
    cancelText?: string;
    variant?: 'default' | 'destructive';
    loading?: boolean;
    onConfirm?: () => void | Promise<void>;
    children?: ReactNode;
    className?: string;
  };
  export function AlertDialog(props: AlertDialogProps): ReactNode;

  // Radix Select (never use raw <select>, and never pass empty string to SelectItem value)
  export function Select(props: { value?: string; defaultValue?: string; onValueChange?: (value: string) => void; disabled?: boolean; children: ReactNode }): ReactNode;
  export function SelectGroup(props: { children: ReactNode }): ReactNode;
  export function SelectValue(props: { placeholder?: string }): ReactNode;
  export function SelectTrigger(props: { size?: 'default' | 'sm' | 'xs'; className?: string; children: ReactNode }): ReactNode;
  export function SelectContent(props: { className?: string; children: ReactNode }): ReactNode;
  export function SelectLabel(props: { className?: string; children: ReactNode }): ReactNode;
  export function SelectItem(props: { value: string; disabled?: boolean; className?: string; children: ReactNode }): ReactNode;
  export function SelectSeparator(props: { className?: string }): ReactNode;

  // Radix Tabs
  export function Tabs(props: { value?: string; defaultValue?: string; onValueChange?: (value: string) => void; className?: string; children: ReactNode }): ReactNode;
  export function TabsList(props: { size?: 'default' | 'sm' | 'xs'; variant?: 'segmented' | 'ghost'; className?: string; children: ReactNode }): ReactNode;
  export function TabsTrigger(props: { value: string; size?: 'default' | 'sm' | 'xs'; disabled?: boolean; className?: string; children: ReactNode }): ReactNode;
  export function TabsContent(props: { value: string; className?: string; children: ReactNode }): ReactNode;

  // Radix Dialog
  export function Dialog(props: { open: boolean; onOpenChange?: (open: boolean) => void; onClose?: () => void; title?: ReactNode; description?: ReactNode; widthClass?: string; footer?: ReactNode; hideClose?: boolean; children: ReactNode }): ReactNode;
  export function DialogRoot(props: { open?: boolean; onOpenChange?: (open: boolean) => void; children: ReactNode }): ReactNode;
  export function DialogTrigger(props: { asChild?: boolean; children: ReactNode }): ReactNode;
  export function DialogContent(props: { className?: string; hideClose?: boolean; children: ReactNode }): ReactNode;
  export function DialogHeader(props: HTMLAttributes<HTMLDivElement>): ReactNode;
  export function DialogFooter(props: HTMLAttributes<HTMLDivElement>): ReactNode;
  export function DialogTitle(props: HTMLAttributes<HTMLHeadingElement>): ReactNode;
  export function DialogDescription(props: HTMLAttributes<HTMLParagraphElement>): ReactNode;
  export function DialogClose(props: { asChild?: boolean; children: ReactNode }): ReactNode;

  // Radix Popover & Tooltip
  export function Popover(props: { open?: boolean; onOpenChange?: (open: boolean) => void; children: ReactNode }): ReactNode;
  export function PopoverTrigger(props: { asChild?: boolean; children: ReactNode }): ReactNode;
  export function PopoverContent(props: { align?: 'start' | 'center' | 'end'; sideOffset?: number; className?: string; children: ReactNode }): ReactNode;
  export function Tooltip(props: { content: ReactNode; children: ReactNode; delayMs?: number; side?: 'top' | 'right' | 'bottom' | 'left'; className?: string }): ReactNode;

  // Table Primitives
  export function Table(props: HTMLAttributes<HTMLTableElement> & { containerClassName?: string; bordered?: boolean }): ReactNode;
  export function TableHeader(props: HTMLAttributes<HTMLTableSectionElement> & { sticky?: boolean }): ReactNode;
  export function TableBody(props: HTMLAttributes<HTMLTableSectionElement>): ReactNode;
  export function TableRow(props: HTMLAttributes<HTMLTableRowElement>): ReactNode;
  export function TableHead(props: HTMLAttributes<HTMLTableCellElement>): ReactNode;
  export function TableCell(props: HTMLAttributes<HTMLTableCellElement>): ReactNode;

  // Studio Admin Composite Layer
  export type PaginationProps = {
    page: number;
    pageSize: number;
    total: number;
    onPageChange: (page: number) => void;
    onPageSizeChange?: (pageSize: number) => void;
    pageSizeOptions?: number[];
    showQuickJumper?: boolean;
    summary?: ReactNode;
    disabled?: boolean;
    className?: string;
  };
  export function Pagination(props: PaginationProps): ReactNode;
  export type DataTablePaginationConfig = {
    mode?: 'client' | 'server';
    page?: number;
    pageSize?: number;
    total?: number;
    pageSizeOptions?: number[];
    showQuickJumper?: boolean;
    summary?: ReactNode;
    onPageChange?: (page: number) => void;
    onPageSizeChange?: (pageSize: number) => void;
  };
  export type ColumnDef<TData, TValue = unknown> = {
    id?: string;
    accessorKey?: keyof TData & string | string;
    accessorFn?: (row: TData, index: number) => TValue;
    header?: ReactNode | ((ctx: any) => ReactNode);
    cell?: (ctx: { row: { original: TData; index: number }; getValue: () => TValue }) => ReactNode;
    enableSorting?: boolean;
    meta?: { headClassName?: string; cellClassName?: string };
  };
  export function DataTable<TData>(props: {
    columns: ColumnDef<TData, any>[];
    data: TData[];
    emptyText?: string;
    stickyHeader?: boolean;
    bordered?: boolean;
    sortable?: boolean;
    pagination?: boolean | DataTablePaginationConfig;
    containerClassName?: string;
    onRowClick?: (row: TData) => void;
    getRowId?: (row: TData, index: number) => string;
  }): ReactNode;
  export function PageHeader(props: { title: ReactNode; description?: ReactNode; actions?: ReactNode; badge?: ReactNode; className?: string }): ReactNode;
  export function MetricCard(props: { label: string; value: ReactNode; badge?: ReactNode; footerTitle?: ReactNode; footerSubtitle?: ReactNode; className?: string }): ReactNode;
  export type SemanticStatus = 'connected' | 'failed' | 'untested' | 'readonly' | 'ok' | 'denied' | 'error' | 'active' | 'disabled' | 'published' | 'available' | 'planned' | 'pending' | 'success' | 'warning' | 'danger' | 'neutral';
  export function StatusBadge(props: { status?: SemanticStatus; label?: ReactNode; children?: ReactNode; title?: string; className?: string }): ReactNode;
  export function SearchInput(props: { value: string; onChange: (value: string) => void; placeholder?: string; size?: 'default' | 'sm' | 'xs'; className?: string; inputClassName?: string }): ReactNode;
  export type FilterChipOption<T extends string = string> = { value: T; label: ReactNode; title?: string; mono?: boolean };
  export function FilterChipGroup<T extends string = string>(props: { options: Array<FilterChipOption<T>>; value: T | T[]; onChange: (next: any) => void; mode?: 'single' | 'multiple'; tone?: 'primary' | 'danger'; size?: 'default' | 'sm' | 'xs'; className?: string }): ReactNode;
  export type HealthBarData = { score: number | null; sample_count: number; ok_count: number; latest_ok: boolean | null; latest_latency_ms: number | null; avg_latency_ms: number | null; last_checked_at: string | null; last_error: string | null };
  export function HealthBar(props: { health?: HealthBarData | null; segments?: number; className?: string }): ReactNode;
  export function EmptyState(props: { icon?: ReactNode; title: ReactNode; description?: ReactNode; action?: ReactNode; className?: string }): ReactNode;
  export function SplitExplorer(props: { sidebarWidth?: '296px' | '340px'; className?: string; children: ReactNode }): ReactNode;
  export function SplitExplorerSidebar(props: { header?: ReactNode; className?: string; children: ReactNode }): ReactNode;
  export function SplitExplorerItem(props: { active: boolean; onClick: () => void; className?: string; children: ReactNode }): ReactNode;
  export function SplitExplorerMain(props: { toolbar?: ReactNode; className?: string; bodyClassName?: string; children: ReactNode }): ReactNode;
  export function EditorWorkspace(props: { left: ReactNode; actions?: ReactNode; className?: string; bodyClassName?: string; children: ReactNode }): ReactNode;
  export function FormSection(props: { title: ReactNode; description?: ReactNode; actions?: ReactNode; className?: string; children: ReactNode }): ReactNode;

  // Workbench Layout & Analytical Helpers
  export function WorkbenchPage(props: { children: ReactNode; className?: string }): ReactNode;
  export function Section(props: { title?: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }): ReactNode;
  export function StatGrid(props: { children: ReactNode; columns?: 2 | 3 | 4; className?: string }): ReactNode;
  export function FilterBar(props: { children: ReactNode; className?: string }): ReactNode;
  export function FormField(props: { label: ReactNode; hint?: ReactNode; error?: ReactNode; children: ReactNode; className?: string }): ReactNode;
  export function Alert(props: { tone?: 'info' | 'warning' | 'destructive' | 'success'; title?: ReactNode; children: ReactNode; className?: string }): ReactNode;
  export function KeyValueList(props: { items: Array<{ label: ReactNode; value: ReactNode }>; className?: string }): ReactNode;
  export function SimpleBarChart(props: { data: Array<{ label: string; value: number; tone?: 'primary' | 'warning' | 'destructive' | 'success' }>; unit?: string; className?: string }): ReactNode;

  // Unified Attachment Inline Preview (supports file, dataset, blob across PDF/DOCX/XLSX/CSV/Image/Audio/Video/Markdown/JSON/Text)
  export type AssetPreviewProps = {
    source: import('@workbench/sdk').PreviewAssetInput | null | undefined;
    title?: string;
    subtitle?: string;
    badges?: import('@workbench/sdk').PreviewAssetBadge[];
    metadata?: import('@workbench/sdk').PreviewAssetMetaItem[];
    allowDownload?: boolean;
    watermark?: string;
    initialPage?: number;
    initialSheet?: string;
    actions?: import('@workbench/sdk').PreviewAssetAction[];
    onAction?: (actionId: string) => void | Promise<void>;
    showExpandButton?: boolean;
    height?: number | string;
    className?: string;
  };
  export function AssetPreview(props: AssetPreviewProps): ReactNode;

  // Responsive SVG Charts (BarChart, LineChart / Area, PieChart / Donut)
  export type ChartSeries = { key: string; label: string; color?: string };
  export type BarChartProps<TDatum extends Record<string, unknown> = Record<string, unknown>> = {
    data: TDatum[];
    xKey: string;
    series: ChartSeries[];
    stacked?: boolean;
    height?: number;
    unit?: string;
    valueFormatter?: (value: number) => string;
    showLegend?: boolean;
    showValues?: boolean;
    emptyText?: string;
    onSelectDatum?: (datum: TDatum, seriesKey: string, index: number) => void;
    className?: string;
  };
  export function BarChart<TDatum extends Record<string, unknown> = Record<string, unknown>>(props: BarChartProps<TDatum>): ReactNode;
  export type LineChartProps<TDatum extends Record<string, unknown> = Record<string, unknown>> = {
    data: TDatum[];
    xKey: string;
    series: ChartSeries[];
    area?: boolean;
    smooth?: boolean;
    showDots?: boolean;
    height?: number;
    unit?: string;
    valueFormatter?: (value: number) => string;
    showLegend?: boolean;
    emptyText?: string;
    onSelectDatum?: (datum: TDatum, seriesKey: string, index: number) => void;
    className?: string;
  };
  export function LineChart<TDatum extends Record<string, unknown> = Record<string, unknown>>(props: LineChartProps<TDatum>): ReactNode;
  export type PieChartDatum = { label: string; value: number; color?: string };
  export type PieChartProps = {
    data: PieChartDatum[];
    donut?: boolean;
    centerLabel?: ReactNode;
    centerValue?: ReactNode;
    height?: number;
    unit?: string;
    valueFormatter?: (value: number) => string;
    showLegend?: boolean;
    emptyText?: string;
    onSelectSlice?: (slice: { label: string; value: number; ratio: number }, index: number) => void;
    className?: string;
  };
  export function PieChart(props: PieChartProps): ReactNode;
  export type MemberPickerSingleProps = {
    members?: Array<{ id: string; username: string; displayName: string; department: string; role: string }>;
    department?: string;
    filterMember?: (member: { id: string; username: string; displayName: string; department: string; role: string }) => boolean;
    highlightCurrentUser?: boolean;
    multiple?: false;
    value?: string;
    defaultValue?: string;
    onValueChange?: (
      value: string,
      member: { id: string; username: string; displayName: string; department: string; role: string } | null,
    ) => void;
    placeholder?: string;
    searchPlaceholder?: string;
    emptyText?: string;
    clearable?: boolean;
    disabled?: boolean;
    size?: 'default' | 'sm' | 'xs';
    className?: string;
    contentClassName?: string;
  };
  export type MemberPickerMultipleProps = Omit<MemberPickerSingleProps, 'multiple' | 'value' | 'defaultValue' | 'onValueChange'> & {
    multiple: true;
    value?: string[];
    defaultValue?: string[];
    maxDisplayTags?: number;
    onValueChange?: (
      value: string[],
      members: Array<{ id: string; username: string; displayName: string; department: string; role: string }>,
    ) => void;
  };
  export type MemberPickerProps = MemberPickerSingleProps | MemberPickerMultipleProps;
  /** Unified organization member picker bound to Edge \`user_ref\` IDs; auto-loads via \`useOrgDirectory()\`. */
  export function MemberPicker(props: MemberPickerProps): ReactNode;

  export type CopilotQuoteButtonProps = Omit<ButtonProps, 'onClick'> & {
    reference: import('@workbench/sdk').WorkbenchCopilotReferenceInput | import('@workbench/sdk').WorkbenchCopilotReferenceInput[];
    prompt?: string;
    autoSend?: boolean;
    replace?: boolean;
    open?: boolean;
    tooltip?: string;
    stopPropagation?: boolean;
    onQuoted?: (result: { ok: boolean; count?: number }) => void;
    onQuoteError?: (error: Error) => void;
  };
  /** Compact drop-in trigger button for table rows, cards, and charts that quotes a business object into the host Workbench Copilot. */
  export function CopilotQuoteButton(props: CopilotQuoteButtonProps): ReactNode;

  export type ModelPickerProps = {
    models?: readonly import('@workbench/sdk').SeedAgentModel[];
    requireVision?: boolean;
    filterModel?: (model: import('@workbench/sdk').SeedAgentModel) => boolean;
    value?: string;
    defaultValue?: string;
    onChange?: (id: string) => void;
    thinkingValue?: string;
    onThinkingChange?: (level: string) => void;
    onSelectionChange?: (modelId: string, thinkingLevel: string) => void;
    searchable?: boolean;
    disabled?: boolean;
    loading?: boolean;
    size?: 'sm' | 'md' | 'form';
    surfaceVariant?: 'solid' | 'glass';
    appearance?: 'light' | 'dark';
    iconOnly?: boolean;
    triggerClassName?: string;
    placeholder?: string;
    unavailableText?: string;
    loadingText?: string;
    searchPlaceholder?: string;
    emptyText?: string;
    ariaLabelPrefix?: string;
    className?: string;
  };
  /** Host-identical model & thinking-level selector; auto-loads models via \`useModels()\` and supports \`requireVision\`. */
  export function ModelPicker(props: ModelPickerProps): ReactNode;
  export function resolvePreferredThinkingLevel(
    levels: readonly string[] | undefined,
    currentValue?: string,
    defaultEffort?: string | null,
  ): string;
}
`;

export const WORKBENCH_UI_CATALOG_MD = `# @workbench/ui 组件目录（Studio Admin + shadcn/ui New York v4）

所有组件已绑定 Studio Admin OKLCH 亮/暗主题令牌，严禁手写裸 \`<table>\`、原生 \`<select>\`、原生 \`<input type="checkbox">\` / \`date\` / \`month\`：

- **shadcn/ui 原语**：\`Button\`（\`default\`/\`outline\`/\`secondary\`/\`ghost\`/\`destructive\`/\`link\`）、\`Badge\`、\`Input\`、\`Textarea\`、\`Label\`、\`Checkbox\`（支持 \`indeterminate\` 与 \`label\`）、\`Combobox\`（可搜索单选 / \`multiple\` 多选）、\`DatePicker\`（\`YYYY-MM-DD\`）、\`MonthPicker\`（支持 \`valueFormat="YYYYMM"\` 与 \`YYYY-MM\`）、\`Select\` / \`SelectTrigger\` / \`SelectValue\` / \`SelectContent\` / \`SelectItem\`、\`DropdownMenu\`（支持声明式 \`items\` 与 \`destructive\`）、\`Switch\`、\`Tabs\` / \`TabsList\` / \`TabsTrigger\` / \`TabsContent\`、\`Card\` / \`CardHeader\` / \`CardTitle\` / \`CardDescription\` / \`CardContent\` / \`CardFooter\`、\`Dialog\`、\`AlertDialog\`（二次确认 / \`variant="destructive"\`）、\`Popover\`、\`Tooltip\`、\`Separator\`、\`Skeleton\`
- **Studio Admin 复合组件**：\`PageHeader\`、\`MetricCard\`、\`DataTable\`（自带圆角外框与横向滚动容器 \`bordered=true\`，支持 \`sortable\` / \`stickyHeader\` / \`pagination\` / \`ColumnDef\`；请直接渲染 \`<DataTable />\`，禁止再套 \`<Card><CardContent className="p-0">\` 造成双层边框，需搭配 \`<CardHeader>\` 时使用 \`<Card padded={false}>\` + \`<DataTable bordered={false} />\`）、\`Pagination\`（统一紧凑分页条，支持每页条数切换、省略号页码、跳页及 \`summary\` 汇总槽位）、\`StatusBadge\`（白底描边克制胶囊）、\`SearchInput\`、\`FilterChipGroup\`、\`HealthBar\`、\`EmptyState\`、\`SplitExplorer\`（双栏 Master-Detail）、\`EditorWorkspace\` + \`FormSection\`
- **工作台图表与布局**：\`BarChart\`（多系列分组 / \`stacked\` 堆叠柱状图）、\`LineChart\`（多系列折线 / \`area\` 渐变面积图）、\`PieChart\`（环形 \`donut\` / 饼图与图例）、\`SimpleBarChart\`、\`MemberPicker\`（统一组织成员选择器，自动调用 \`useOrgDirectory()\`，支持单选 / \`multiple\` 多选、按 \`department\` 含子部门过滤、\`filterMember\` 自定义筛选、当前用户 \`(我)\` 标记与历史 ID 回显）、\`ModelPicker\`（与客户端同源的模型与思考等级选择器，自动调用 \`useModels()\`，支持搜索、组织分组、视觉/深度思考徽标、思考等级滑块与 \`requireVision\` 视觉模型筛选，配合 \`useWorkbenchAI()\` 使用）、\`AssetPreview\`（统一内嵌附件预览容器，Props：\`source\` / \`title\` / \`subtitle\` / \`badges\` / \`metadata\` / \`allowDownload\` / \`watermark\` / \`initialPage\` / \`initialSheet\` / \`actions\` / \`onAction\` / \`showExpandButton\` / \`height\`；原生支持 PDF / Word \`.docx\` / Excel & CSV / 图片 / 音视频 / Markdown / JSON / 文本，自带缩放、翻页、Sheet 切换、分表面自适应水印、窄栏 \`< 840px\` 自动双行工具栏、友好格式提示及一键全屏放大进 \`previewAsset\`；严禁再用 \`<iframe src={blobUrl} />\` 预览 PDF）、\`CopilotQuoteButton\`（行级/卡片级业务助手一键引用按钮，传入 \`reference\` 后自动调用 \`quoteToCopilot\` 唤起宿主业务助手并挂入统一引用托盘）、\`WorkbenchPage\`、\`Section\`、\`StatGrid\`、\`FilterBar\`、\`FormField\`、\`Alert\`、\`KeyValueList\`
- **工具栏与控件一致性**：同一工具栏内的 \`SearchInput\`、\`SelectTrigger\`、\`FilterChipGroup\`、\`TabsList\`、\`Button\` 必须使用相同 \`size\`（表格工具栏统一推荐 \`size="sm"\`，与 32px 控件齐平），禁止额外覆写 \`rounded-*\` 或 \`h-*\`；搜索栏统一用 \`SearchInput\`（不要用裸 \`Input\`）；单选/多选筛选统一用 \`FilterChipGroup\` 或 \`Tabs\`（不要手写零散 \`<button>\`），且选项 \`label\` 必须渲染人类可读文案（禁止暴露原始枚举 key）。`;

export function formatDataCatalogMarkdown(catalog: DataCatalog | null): string {
  if (!catalog || !catalog.datasets.length) {
    return `# 业务数据目录（Data Catalog）\n\n当前尚未接入工厂业务内网数据集。可使用本地 SQLite（\`schema.ts\` + \`useTableQuery\`/\`useTableMutation\`）存储个人数据。\n`;
  }
  const header = [
    '# 业务数据目录（Data Catalog）',
    '',
    catalog.factory_name ? `- 工厂/组织：${catalog.factory_name}` : '',
    `- 更新时间：${catalog.generated_at}`,
    '',
  ]
    .filter(Boolean)
    .join('\n');

  const sections = catalog.datasets.map((dataset) => {
    const cacheText =
      dataset.cache_policy.kind === 'no_store'
        ? '`no_store`（严禁落盘，仅允许 `useDatasetQuery` 实时内存读取）'
        : dataset.cache_policy.kind === 'ttl'
          ? `\`ttl\`（受控临时缓存 ${dataset.cache_policy.ttl_seconds}s）`
          : '`allow_local`（允许按需物化到本地 SQLite）';
    const fields = dataset.fields
      .map((field) => {
        const allowedMimes = field.asset?.allowed_mime_types;
        const mimeLabel =
          !allowedMimes || allowedMimes.length === 0 || allowedMimes.includes('*/*')
            ? '全部文件类型'
            : allowedMimes.join(', ');
        const assetText = field.asset
          ? `，附件资产（允许 ${mimeLabel}，请通过 useDatasetAsset('${dataset.dataset_id}', row.${dataset.primary_key || 'id'}, '${field.name}') 获取受控预览/下载 Blob URL）`
          : '';
        return `  - \`${field.name}\`（${field.label}，\`${field.type}\`${field.enum_values?.length ? `，枚举: ${field.enum_values.join('/')}` : ''}${field.filterable ? '，可筛选' : ''}${field.masked ? '，已脱敏' : ''}${assetText}）`;
      })
      .join('\n');
    return [
      `## ${dataset.display_name} (\`${dataset.dataset_id}\`)`,
      dataset.description ? `${dataset.description}` : '',
      dataset.primary_key ? `- 主键字段：\`${dataset.primary_key}\`` : '',
      `- 允许操作：${dataset.operations.join(', ')}`,
      `- 留存策略（cache_policy）：${cacheText}`,
      `- 字段清单：\n${fields}`,
    ]
      .filter(Boolean)
      .join('\n');
  });

  const relations = catalog.relations ?? [];
  if (relations.length === 0) {
    return `${header}\n${sections.join('\n\n')}\n`;
  }

  const cardinalityText = (cardinality: string) =>
    cardinality === 'one_to_many' ? '1:N' : cardinality === 'one_to_one' ? '1:1' : 'N:1';

  const relationLines = relations.map((rel) => {
    const meta = [cardinalityText(rel.cardinality), rel.label?.trim()].filter(Boolean).join(' · ');
    const note = rel.description?.trim() ? ` — ${rel.description.trim()}` : '';
    return `- \`${rel.from_dataset_id}.${rel.from_field}\` -> \`${rel.to_dataset_id}.${rel.to_field}\`${meta ? `（${meta}）` : ''}${note}`;
  });

  const relationSection = [
    '## 数据集关联关系（Entity Relations）',
    '> 同源 SQL 数据集多表联动或聚合时，优先在 `workbench_query_dataset`（或 `ctx.datasets.query`）中使用 `joins` 直接关联（按下列关联键构造 `on`，可选 `inner`/`left` 并以 `alias.field` 引用关联列）；仅在跨异构数据源无法 SQL JOIN 时，才按主键/关联字段分别使用 `in` 筛选或内存 Map 拼装。遇到 `1:N` / `N:1` 主从明细关系时，汇总主表金额/数量严禁按明细行重复累加。',
    '',
    ...relationLines,
  ].join('\n');

  return `${header}\n${sections.join('\n\n')}\n\n${relationSection}\n`;
}

export type RuntimeSymbolLookupResult = {
  requested: string[];
  matched: Array<{
    file: string;
    module?: string;
    symbols: string[];
    declarations: string;
  }>;
  notFound: string[];
  suggestions?: Record<string, string[]>;
  truncated?: boolean;
  notice?: string;
};

type ParsedRuntimeDecl = {
  id: number;
  file: string;
  module?: string;
  name: string;
  kind: 'type' | 'interface' | 'function' | 'const';
  text: string;
  order: number;
};

const COMPOUND_SUBCOMPONENT_SUFFIXES =
  '(?:Header|Footer|Title|Description|Content|Trigger|Item|List|Root|Group|Value|Label|Separator|Action|Close|Body|Row|Head|Cell|Sidebar|Main)';
const MAX_RUNTIME_LOOKUP_SYMBOLS = 20;

function parseRuntimeDtsFile(file: string, content: string, nextIdStart: number): ParsedRuntimeDecl[] {
  const decls: ParsedRuntimeDecl[] = [];
  const lines = content.split('\n');
  let currentModule: string | undefined;
  let currentDecl: {
    id: number;
    file: string;
    module?: string;
    name: string;
    kind: 'type' | 'interface' | 'function' | 'const';
    lines: string[];
    order: number;
  } | null = null;
  let nextId = nextIdStart;
  let order = 0;

  const flushDecl = () => {
    if (!currentDecl) return;
    while (currentDecl.lines.length > 0 && currentDecl.lines[currentDecl.lines.length - 1]!.trim() === '') {
      currentDecl.lines.pop();
    }
    if (currentDecl.lines.length > 0) {
      decls.push({
        id: currentDecl.id,
        file: currentDecl.file,
        ...(currentDecl.module ? { module: currentDecl.module } : {}),
        name: currentDecl.name,
        kind: currentDecl.kind,
        text: currentDecl.lines.join('\n'),
        order: currentDecl.order,
      });
    }
    currentDecl = null;
  };

  for (const line of lines) {
    const moduleMatch = line.match(/^declare\s+module\s+['"]([^'"]+)['"]\s*\{/);
    if (moduleMatch) {
      flushDecl();
      currentModule = moduleMatch[1];
      continue;
    }

    if (/^\}\s*$/.test(line) && currentModule) {
      flushDecl();
      currentModule = undefined;
      continue;
    }

    const exportMatch = line.match(/^(?:  )?export\s+(type|interface|function|const)\s+([A-Za-z_][A-Za-z0-9_]*)\b/);
    if (exportMatch) {
      flushDecl();
      currentDecl = {
        id: nextId++,
        file,
        ...(currentModule ? { module: currentModule } : {}),
        kind: exportMatch[1] as ParsedRuntimeDecl['kind'],
        name: exportMatch[2]!,
        lines: [line],
        order: order++,
      };
      continue;
    }

    if (currentDecl) {
      if (/^(?:  )?\/\/\s*/.test(line) || /^(?:  )?export\s+(?:\{|default\b|\*)/.test(line)) {
        flushDecl();
        continue;
      }
      currentDecl.lines.push(line);
    }
  }

  flushDecl();
  return decls;
}

/**
 * Extracts exact TypeScript declarations from `_runtime/*.d.ts` files for requested symbol names,
 * including compound subcomponents (e.g. `Select` -> `SelectTrigger`/`SelectItem`) and up to 3 hops
 * of transitive same-module `type`/`interface` references, bounded safely without silent drops.
 */
export function extractRuntimeSymbolDeclarations(
  dtsFiles: Record<string, string>,
  rawSymbols: string[],
  maxTotalChars = 12_000,
): RuntimeSymbolLookupResult {
  const requested: string[] = [];
  const seenReq = new Set<string>();
  for (const raw of rawSymbols) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seenReq.has(key)) continue;
    seenReq.add(key);
    requested.push(trimmed);
    if (requested.length >= MAX_RUNTIME_LOOKUP_SYMBOLS) break;
  }

  if (requested.length === 0) {
    return { requested: [], matched: [], notFound: [] };
  }

  const allDecls: ParsedRuntimeDecl[] = [];
  let nextId = 1;
  for (const [file, content] of Object.entries(dtsFiles)) {
    if (typeof content !== 'string' || !content.trim()) continue;
    const parsed = parseRuntimeDtsFile(file, content, nextId);
    allDecls.push(...parsed);
    nextId += parsed.length;
  }

  const byLowerName = new Map<string, ParsedRuntimeDecl[]>();
  const scopeKey = (decl: ParsedRuntimeDecl) => `${decl.file}::${decl.module ?? ''}`;
  const typesByScope = new Map<string, Map<string, ParsedRuntimeDecl[]>>();
  const declsByScope = new Map<string, ParsedRuntimeDecl[]>();
  const allSymbolNames: string[] = [];
  const seenAllSymbolNames = new Set<string>();

  for (const decl of allDecls) {
    const lower = decl.name.toLowerCase();
    const list = byLowerName.get(lower) ?? [];
    list.push(decl);
    byLowerName.set(lower, list);

    const sKey = scopeKey(decl);
    const sList = declsByScope.get(sKey) ?? [];
    sList.push(decl);
    declsByScope.set(sKey, sList);

    if (decl.kind === 'type' || decl.kind === 'interface') {
      let typeMap = typesByScope.get(sKey);
      if (!typeMap) {
        typeMap = new Map<string, ParsedRuntimeDecl[]>();
        typesByScope.set(sKey, typeMap);
      }
      const tList = typeMap.get(decl.name) ?? [];
      tList.push(decl);
      typeMap.set(decl.name, tList);
    }

    if (!seenAllSymbolNames.has(decl.name)) {
      seenAllSymbolNames.add(decl.name);
      allSymbolNames.push(decl.name);
    }
  }

  const selectedIds = new Set<number>();
  const frontier: ParsedRuntimeDecl[] = [];
  const notFound: string[] = [];

  const addDecl = (decl: ParsedRuntimeDecl) => {
    if (selectedIds.has(decl.id)) return;
    selectedIds.add(decl.id);
    frontier.push(decl);
  };

  for (const symbol of requested) {
    const hits = byLowerName.get(symbol.toLowerCase());
    if (!hits || hits.length === 0) {
      notFound.push(symbol);
      continue;
    }
    for (const hit of hits) {
      addDecl(hit);
      if (hit.kind === 'function' && /^[A-Z]/.test(hit.name)) {
        const subRe = new RegExp(`^${hit.name}${COMPOUND_SUBCOMPONENT_SUFFIXES}$`);
        const scopeDecls = declsByScope.get(scopeKey(hit)) ?? [];
        for (const candidate of scopeDecls) {
          if (candidate.kind === 'function' && subRe.test(candidate.name)) {
            addDecl(candidate);
          }
        }
      }
    }
  }

  // Resolve transitive same-module type/interface dependencies up to 3 hops.
  let currentWave = frontier.slice();
  for (let hop = 0; hop < 3 && currentWave.length > 0; hop++) {
    const nextWave: ParsedRuntimeDecl[] = [];
    for (const decl of currentWave) {
      const typeMap = typesByScope.get(scopeKey(decl));
      if (!typeMap) continue;
      const tokens = decl.text.match(/[A-Za-z_][A-Za-z0-9_]*/g);
      if (!tokens) continue;
      for (const token of tokens) {
        if (token === decl.name) continue;
        const typeHits = typeMap.get(token);
        if (!typeHits) continue;
        for (const typeDecl of typeHits) {
          if (!selectedIds.has(typeDecl.id)) {
            selectedIds.add(typeDecl.id);
            nextWave.push(typeDecl);
          }
        }
      }
    }
    currentWave = nextWave;
  }

  const suggestions: Record<string, string[]> = {};
  for (const missing of notFound) {
    const qLower = missing.toLowerCase();
    const prefixMatches = allSymbolNames.filter((name) => name.toLowerCase().startsWith(qLower));
    const substringMatches = allSymbolNames.filter(
      (name) => !name.toLowerCase().startsWith(qLower) && name.toLowerCase().includes(qLower),
    );
    const reverseMatches =
      qLower.length >= 3
        ? allSymbolNames.filter(
            (name) =>
              name.length >= 3 &&
              !prefixMatches.includes(name) &&
              !substringMatches.includes(name) &&
              qLower.includes(name.toLowerCase()),
          )
        : [];
    const combined = [...prefixMatches, ...substringMatches, ...reverseMatches].slice(0, 6);
    if (combined.length > 0) {
      suggestions[missing] = combined;
    }
  }

  const grouped = new Map<string, { file: string; module?: string; decls: ParsedRuntimeDecl[] }>();
  for (const decl of allDecls) {
    if (!selectedIds.has(decl.id)) continue;
    const key = scopeKey(decl);
    let group = grouped.get(key);
    if (!group) {
      group = {
        file: decl.file,
        ...(decl.module ? { module: decl.module } : {}),
        decls: [],
      };
      grouped.set(key, group);
    }
    group.decls.push(decl);
  }

  const matched: RuntimeSymbolLookupResult['matched'] = [];
  let totalChars = 0;
  let truncated = false;
  let droppedDeclCount = 0;

  for (const group of grouped.values()) {
    group.decls.sort((a, b) => a.order - b.order);
    const wrapperHeader = group.module ? `declare module '${group.module}' {\n` : '';
    const wrapperFooter = group.module ? '\n}' : '';
    const wrapperOverhead = wrapperHeader.length + wrapperFooter.length;
    const keptDecls: ParsedRuntimeDecl[] = [];
    let bodyChars = 0;

    for (let i = 0; i < group.decls.length; i++) {
      const decl = group.decls[i]!;
      if (truncated) {
        droppedDeclCount++;
        continue;
      }
      const nextBodyChars = bodyChars + (keptDecls.length > 0 ? 1 : 0) + decl.text.length;
      const projectedTotal = totalChars + wrapperOverhead + nextBodyChars;
      if (projectedTotal > maxTotalChars && (matched.length > 0 || keptDecls.length > 0)) {
        truncated = true;
        droppedDeclCount++;
        continue;
      }
      keptDecls.push(decl);
      bodyChars = nextBodyChars;
    }

    if (keptDecls.length === 0) continue;

    const bodyText = keptDecls.map((d) => d.text).join('\n');
    const declarations = group.module ? `${wrapperHeader}${bodyText}${wrapperFooter}` : bodyText;
    totalChars += declarations.length;
    matched.push({
      file: group.file,
      ...(group.module ? { module: group.module } : {}),
      symbols: keptDecls.map((d) => d.name),
      declarations,
    });
  }

  return {
    requested,
    matched,
    notFound,
    ...(Object.keys(suggestions).length > 0 ? { suggestions } : {}),
    ...(truncated
      ? {
          truncated: true,
          notice: `类型声明输出已达到 ${maxTotalChars} 字符上限，省略了后续 ${droppedDeclCount} 条声明；请减少单次 runtimeSymbols 数量并分批调用 workbench_inspect。`,
        }
      : {}),
  };
}
