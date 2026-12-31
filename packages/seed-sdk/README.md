# @motus-ai/seed-sdk

MotusAI Seed 官方开发套件 —— 同时支持 **Seed 插件（`.seedpkg`）** 与 **Seed 工作台微应用（`.seedapp`）** 的运行时、共享 UI 组件、规范校验与构建打包工具。

## ✨ 特性

- 🧩 **插件生命周期** — 支持异步初始化，卸载时自动清理监听器、定时器和子组件
- 🎨 **DOM / React 界面** — 提供设置页、输入框、选择器、按钮、弹窗和消息提示
- 🔗 **前后端通信** — 从页面调用插件后端方法，支持异步返回和取消
- 🔐 **数据存储** — 按插件保存加密数据、后端配置和凭据
- 🔌 **公开能力** — 注册公开方法，支持参数、结果校验和跨插件调用
- 📡 **事件订阅** — 支持前后端通知，以及跨插件后台事件
- 🔔 **系统通知** — 发送桌面通知，监听显示、点击和关闭事件
- 🧭 **控件引导** — 创建单步提示或多步导览，支持中英文按钮和异步步骤
- 🔄 **开发热更新** — 监听源码变化，自动构建并同步到已开启插件开发模式的 Seed 客户端
- 📦 **插件打包** — 生成 `.seedpkg` 安装包及 SHA-256 摘要
- 🛠️ **工作台微应用工具链** — 提供 `seed-workbench` CLI（初始化工作区、生成模板、同步数据集目录、静态+类型校验与 `.seedapp` 打包），供开发者与外部 AI Agent（如 Codex、WorkBuddy）按统一规范构建工作台应用

## 📦 安装

```bash
npm install --save-dev @motus-ai/seed-sdk
# 或
yarn add --dev @motus-ai/seed-sdk
```

使用 React 组件时：

```bash
npm install react@^19 react-dom@^19 react-i18next@^17 lucide-react@^0.468 streamdown@^2.6
npm install --save-dev typescript @types/react@^19 @types/react-dom@^19
```

## 🚀 快速开始

完整工程可直接使用 [seed-sample-plugin 官方示例](https://github.com/agimx-ai/seed-sample-plugin)：点击 **Use this template** 创建自己的仓库，安装依赖后即可构建和测试。以下代码展示最小前后端示例。

`src/service.ts`：

```ts
import { PluginService } from '@motus-ai/seed-sdk';

export default class ClockService extends PluginService {
  onload() {
    // 1. 注册后端方法
    this.registerMethod('now', (_args, signal) => {
      signal.throwIfAborted();
      return { iso: new Date().toISOString() };
    });
  }
}
```

`src/main.ts`：

```ts
import { Plugin, PluginSettingTab, Setting } from '@motus-ai/seed-sdk';

class ClockSettings extends PluginSettingTab {
  display() {
    // 2. 添加设置项和按钮
    const row = this.addChild(
      new Setting(this.containerEl)
        .setName('当前时间')
        .setDesc('点击按钮，从插件后端读取时间。'),
    );

    row.addButton((button) => {
      button.setButtonText('读取时间').onClick(async () => {
        button.setDisabled(true);
        try {
          // 3. 调用后端方法并显示结果
          const result = await this.app.service.call<{ iso: string }>(
            'now',
            {},
            row.signal,
          );
          row.setDesc(result.iso);
        } finally {
          button.setDisabled(false);
        }
      });
    });
  }
}

export default class ClockPlugin extends Plugin {
  onload() {
    // 4. 注册设置页
    this.addSettingTab(new ClockSettings(this.app, this));
  }
}
```

`build.mjs`：

```js
import { buildPlugin } from '@motus-ai/seed-sdk/tools';

// 5. 构建插件
await buildPlugin({
  root: import.meta.dirname,
  service: 'src/service.ts',
});
```

---

## 📖 API 文档

### `Plugin`

前端插件类，继承自 `Component`，提供设置页、命令、视图和数据读写等功能。

#### 方法一览

| 方法 | 说明 | 返回值 |
| --- | --- | --- |
| `addSettingTab(tab)` | 添加设置页 | `void` |
| `registerView(type, creator, options?)` | 注册视图类型和创建函数；`{ toolbar: false }` 用于仅由侧栏打开的页面 | `void` |
| `addNavigationItem(item)` | 注册当前插件的导航节点，卸载时自动撤销 | `PluginSidebarHandle` |
| `addBrowserAction(action)` | 注册「代劳」浏览器地址栏右侧扩展动作（支持固定与 Liquid Glass 浮层），卸载时自动撤销 | `PluginBrowserActionHandle` |
| `addCommand(command)` | 注册命令 | `Command` |
| `removeCommand(id)` | 按插件内 ID 移除命令 | `void` |
| `addRibbonIcon(icon, title, callback)` | 添加工具栏按钮，使用 Lucide 图标名 | `HTMLElement` |
| `addStatusBarItem()` | 添加当前插件的状态元素 | `HTMLElement` |
| `loadData<T>()` | 读取普通数据；不存在时返回 `null` | `Promise<T \| null>` |
| `saveData(data)` | 保存可序列化的数据 | `Promise<void>` |

#### 属性

| 属性 | 说明 | 类型 |
| --- | --- | --- |
| `app` | 前端接口 | `App` |
| `manifest` | 插件信息 | `PluginManifest` |

### `App`

| 属性 / 方法 | 类型或返回值 | 说明 |
| --- | --- | --- |
| `locale` | `string` | 当前语言 |
| `installationId` | `string \| undefined` | 当前插件的安装标识；更新与重启保持不变，卸载重装后改变。本地开发源没有安装记录，值为 `undefined`；插件可据此预览最新引导，不记录已看状态。 |
| `theme` | `'light' \| 'dark'` | 当前主题 |
| `i18n` | i18next 实例 | 读取当前语言的文案 |
| `events` | `Events` | 当前插件前端事件 |
| `service.call<T>(method, args?, signal?)` | `Promise<T>` | 调用插件后端方法 |
| `reloadService?.()` | `Promise<void>` | 重新加载插件后端 |
| `resources?.url(path)` | `string` | 包内资源 URL |
| `files?.pick(options?)` | `Promise<string[]>` | 选择文件，取消返回 `[]` |
| `files?.pickDirectory?.(options?, signal?)` | `Promise<string \| null>` | 打开系统目录选择器。可传 `{ defaultPath }` 指定现有的绝对起始目录。确认后返回所选目录的绝对路径，取消返回 `null`。 |
| `files?.path(file)` | `string` | 获取 `File` 的本地路径 |
| `clipboard?.writeText(text)` | `Promise<void>` | 写入剪贴板 |
| `navigation?.create(options)` | `PluginNavigationHandle` | 为当前显示页面创建头部多级面包屑和返回句柄 |
| `navigation?.openSettings?.(params)` | `boolean` | 跳转到当前插件在「插件」中的设置页，可传入简短的非敏感标识 |
| `sidebar?.register(item)` | `PluginSidebarHandle` | 注册顶级、内置分组下或插件自身分组下的导航节点 |
| `sidebar?.open(id)` | `Promise<boolean>` | 打开当前插件已注册的页面；没有可用目标时返回 `false` |
| `browserExtensions` | `PluginBrowserExtensions \| undefined` | 「代劳」浏览器工具栏扩展注册、活动标签页只读上下文订阅与浮层控制（兼容旧客户端时先特性检测） |

### `PluginService`

后端插件类，继承自 `Component`，提供方法注册、能力注册、事件发布和配置读写等功能。

#### 方法一览

| 方法 | 说明 | 返回值 |
| --- | --- | --- |
| `registerMethod(name, handler)` | 注册私有方法；`handler(args, signal)` 返回结果或 Promise | `void` |
| `publish(name, data)` | 将通知发送给当前插件前端的 `app.events` | `Promise<void>` |
| `addCapability(definition, handler?)` | 注册公开能力；有方法时必须传处理器 | `void` |
| `registerLocalApi(registration)` | 注册本地 HTTP 路由和请求处理器 | `void` |
| `registerConnection(descriptor)` | 注册连接状态、重连与关闭回调 | `SeedConnectionHandle` |
| `resourceUrl(path)` | 获取已声明资源的 URL | `string` |
| `loadData<T>()` / `saveData(data)` | 与前端共用的普通数据 | `Promise<T \| null>` / `Promise<void>` |

#### 属性

| 属性 | 说明 | 类型 |
| --- | --- | --- |
| `app` | 后端接口 | `ServiceApp` |
| `manifest` | 插件信息 | `PluginManifest` |
| `i18n` | 读取翻译文案 | i18next 实例 |

### `ServiceApp`

通过 `app.user.getProfile(signal?)` 读取当前 Seed 账号的公开展示资料（不含邮箱或凭据）：

```ts
const profile = await this.app.user.getProfile(this.signal);
// { id?: string, display_name: string, username?: string | null, avatar_url: string | null, organization?: { id: string, name: string } | null }
```

| 属性 | 常用接口 / 返回值 | 用途 |
| --- | --- | --- |
| `user` | `getProfile(signal?): Promise<SeedUserProfile \| null>` | 读取当前用户的 `id`、昵称、`username`、公开头像地址及当前组织（只读投影，不含邮箱和令牌） |
| `package` | `package_id`、`version`、`data_path` | 当前插件身份与数据目录 |
| `settings` | `PluginSettingsStore` | 后端配置记录 |
| `secrets` | `get(key): Promise<string \| undefined>`、`set(key, value)`、`delete(key)` | 凭据存储；写入 / 删除返回 `Promise<void>` |
| `capabilities` | `list()`、`invoke(input)`、可选 `stream(input)` | 调用已声明消费的公开能力 |
| `events` | `list()`、`publish(input)`、`subscribe(options, handler)` | 跨插件后台事件 |
| `notifications` | `show(options, handlers?): Promise<SystemNotification>` | 发送系统通知 |
| `tasks` | `start(input)`、`run(input, work)` | 后台任务的状态与取消 |
| `connections` | `register(descriptor)` | 插件连接的生命周期与状态 |
| `authorization` | `authorize(request, signal?)` | 浏览器 OAuth / OIDC 授权 |
| `audit` | `record(entry): Promise<void>` | 记录审计信息 |
| `diagnostics` | `report(entry)`、`error(event, error, context?)` | 记录诊断信息 |
| `invokeHost(service, args)` | `Promise<unknown>` | 调用受控宿主服务，如音频采集 |

---

### `service.call` 详细说明

调用当前插件的后端方法，支持异步返回和取消。

```ts
import type { App } from '@motus-ai/seed-sdk';

export async function greet(app: App, name: string, signal?: AbortSignal) {
  return await app.service.call<{ message: string }>(
    'greet',  // 后端方法名
    { name }, // 方法参数
    signal,   // 取消信号
  );
}
```

返回值：`Promise<T>`。

### `registerMethod` 详细说明

注册供插件页面调用的方法，回调接收方法参数和取消信号。

```ts
import { PluginService } from '@motus-ai/seed-sdk';

export default class GreetingService extends PluginService {
  onload() {
    this.registerMethod('greet', ({ name }, signal) => {
      signal.throwIfAborted();
      return { message: 'Hello, ' + String(name ?? 'World') };
    });
  }
}
```

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| `name` | `string` | 方法名 |
| `handler` | `(args: Record<string, unknown>, signal: AbortSignal) => unknown \| Promise<unknown>` | 方法实现 |

返回值：`void`。

---

### `Component`

生命周期管理类，提供事件注册、定时器和资源清理等功能。

| 方法 | 说明 | 返回值 |
| --- | --- | --- |
| `onload()` | 初始化钩子，由宿主调用，可异步 | `void \| Promise<void>` |
| `onunload()` | 同步卸载 | `void` |
| `register(disposer)` | 注册清理函数，卸载时按逆序执行并等待完成 | `void` |
| `registerEvent(ref)` | 注册 `Events.on()` 返回的监听引用，卸载时取消 | `void` |
| `registerDomEvent(target, type, callback, options?)` | 监听 DOM 事件，卸载时移除 | `void` |
| `registerInterval(id)` | 接收 `setInterval()` 的返回值，卸载时清除 | 原定时器 ID |
| `addChild(child)` | 接管一个子组件的生命周期 | 传入的子组件 |
| `removeChild(child)` | 卸载并移除子组件 | `Promise<T>` |
| `load()` | 加载新组件实例 | `Promise<void>` |
| `unload()` | 取消工作并等待资源清理 | `Promise<void>` |

#### 属性

| 属性 | 说明 | 类型 |
| --- | --- | --- |
| `signal` | 组件卸载时触发取消 | `AbortSignal` |
| `loaded` | 是否已完成加载 | `boolean` |

---

### `PluginSettingTab` / `Setting`

创建设置页并添加文本、开关、下拉框、滑块和按钮。

设置页子类可从 `this.pageParams` 读取跳转时传入的参数。

| 接口 | 参数 / 用途 | 返回值 |
| --- | --- | --- |
| `new PluginSettingTab(app, plugin)` | 前端 `App` 与所属 `Plugin` | 设置页实例 |
| `display()` | 渲染页面，可异步 | `void \| Promise<void>` |
| `update()` | 重新渲染当前设置页 | `Promise<void>` |
| `new Setting(containerEl)` | 在指定元素中创建一行设置 | `Setting` |
| `setName(text)` / `setDesc(text)` | 设置名称 / 说明 | `this` |
| `setHeading()` / `setDisabled(value)` | 标题行 / 禁用整行 | `this` |
| `addText(callback)` / `addTextArea(callback)` | 创建文本输入框 | `this` |
| `addToggle(callback)` / `addDropdown(callback)` | 创建开关 / 下拉框 | `this` |
| `addSlider(callback)` / `addButton(callback)` | 创建滑块 / 按钮 | `this` |

#### 控件方法

| 控件 | 常用方法 | 返回值 |
| --- | --- | --- |
| `TextComponent` / `TextAreaComponent` | `setValue(string)`、`setPlaceholder(string)`、`onChange(callback)` | `this`；`getValue()` 返回 `string` |
| `ToggleComponent` | `setValue(boolean)`、`onChange(callback)` | `this`；`getValue()` 返回 `boolean` |
| `DropdownComponent` | `addOption(value, label)`、`addOptions(record)`、`setValue(string)` | `this`；`getValue()` 返回 `string` |
| `SliderComponent` | `setLimits(min, max, step)`、`setValue(number)`、`onChange(callback)` | `this`；`getValue()` 返回 `number` |
| `ButtonComponent` | `setButtonText(text)`、`setTooltip(text)`、`setCta()`、`setWarning()`、`onClick(callback)` | `this` |

---

### `sidebar`

用 `this.addNavigationItem()` 把插件入口放到 Seed 侧栏。可以放在侧栏顶层、挂到内置栏目下，或在插件自己的分组中组织多个入口。

- 打开页面时，先用 `this.registerView()` 注册页面，再在入口上指定对应的 `view`。需要区分多条记录时，通过 `params` 传入记录 ID。
- 分栏视图可以在注册时传入 `{ layout: 'edge-to-edge' }`，让独立打开的页面铺满内容区，贴齐页头分隔线、窗口底部与内容区左右边缘。页面内部的留白由插件设置。想保留内容原有的留白，可用 CSS 变量 `--seed-view-inset-block-start`、`--seed-view-inset-block-end` 和 `--seed-view-inset-inline`，并把回退值设为 `0px`。旧客户端使用默认布局。
- 打开弹窗等操作用 `onSelect`，点击后用户留在当前页面。
- 要把操作放到通知铃铛旁的「+」菜单，先用 `this.app.sidebar?.supportsHost?.('quick-actions')` 检查支持，再为操作指定 `parent: { host: 'quick-actions' }`。例如用 `onSelect` 打开插件自己的新建弹窗。
- 标题、顺序或未读数变化时，用注册返回的句柄更新入口。要从插件内打开一个已注册的入口，可调用 `this.app.sidebar.open(id)`。
- 默认用 `icon` 指定 Lucide 图标名。也可以用 `iconAsset: { light, dark? }` 指定插件已声明的 SVG 资源路径。省略 `dark` 时，两种主题共用 `light`。旧版 Seed 会使用 `icon`。

在 `onload()` 注册入口。已启用的官方插件会在用户进入 Seed 后提供入口，社区插件会在用户首次打开插件时注册入口。发布插件时，将 `minAppVersion` 设为首个支持该接口的客户端版本。

### `navigation`

用 `this.app.navigation` 给插件页面添加头部面包屑，让用户能从详情返回上一级。打开页面时调用 `create()`，提供页面的取消信号和负责切换页面的 `onNavigate` 回调。用 `setPath()` 更新层级，插件首页使用空路径。

面包屑需要 Seed 和 Seed SDK 0.3.10 或更新版本。插件侧栏页面可在支持的客户端通过 `setActions()` 添加头部操作，例如打开页面设置。兼容旧客户端时，先检查所用接口是否可用。见 [头部面包屑与返回示例](#头部面包屑与返回)。

### `browserExtensions`（代劳工具栏扩展）

用 `this.addBrowserAction()` 把插件入口注册到「代劳」浏览器地址栏右侧的「扩展程序」中心，支持用户固定（Pin）到地址栏旁、实时更新数字角标，以及在代劳原生 Liquid Glass 浮层中挂载插件视图。该能力复用现有 `kind: "plugin"` 架构，**无需新增插件类型或改写 Manifest 菜单声明**。

- 先用 `this.registerView('my-popover', (host) => new MyPopoverView(this.app, host), { toolbar: false })` 注册浮层视图，再调用 `this.addBrowserAction({ id, title, icon, popoverView: 'my-popover', defaultPinned: true })`；若只需一键执行无界面的动作，可改传 `onClick(context)`（与 `popoverView` 二选一）。
- 通过 `this.app.browserExtensions.getActiveTab()` 和 `onContextChange(listener)` 订阅当前代劳活动标签页的只读元数据，结合句柄 `handle.update({ badge })` 实时刷新工具栏角标；该接口**绝不暴露 Cookie、请求头或页面敏感正文**。
- 浮层运行在独立的 `popover` 承载上下文中：仍可直接调用同一隔离后端 `this.app.service.call(...)`、`this.app.data` 及 `this.app.browserExtensions.closePopover()` / `revealDownload(savePath)` / `clearObservedMedia(tabId?)`。
- 浮层内操作按钮应优先使用 `@motus-ai/seed-sdk/react` 的 `<Button>` 与全局主题令牌（`var(--primary)` / `var(--primary-foreground)` / `var(--destructive)`），避免硬编码品牌色；由于浮层窗口独立挂载且不含主窗口 `<Toaster />`，建议同时在浮层内提供简洁的内联错误提示条。
- 配合 `builtin.browser` 消费权限（`read` 的 `mode: 'media'`、`save_media`、`capture_long_screenshot`、`run_playbook` 等），即可在不改动客户端的前提下构建完整的人机同权代劳扩展。使用前先通过 `if (this.app.browserExtensions)` 做特性检测以兼容旧版客户端。完整代码见 [代劳工具栏扩展示例](#代劳工具栏扩展addbrowseraction--浮层视图)。

#### `PluginBrowserAction`

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `string` | 是 | 插件内稳定的动作标识 |
| `title` | `string` | 是 | 展示在扩展菜单与工具栏提示中的名称 |
| `description` | `string` | 否 | 扩展菜单内的简短副标题 |
| `icon` | `string` | 否 | Lucide 图标名（未提供 `iconAsset` 时生效） |
| `iconAsset` | `{ light: string; dark?: string }` | 否 | 已声明的包内 SVG 图标相对路径；省略 `dark` 时浅暗共用 `light` |
| `popoverView` | `string` | 否 | 通过 `registerView()` 注册的浮层视图类型（与 `onClick` 二选一） |
| `onClick` | `(context: PluginBrowserTabContext) => void \| Promise<void>` | 否 | 点击图标直接执行的无界面回调（与 `popoverView` 二选一） |
| `popoverWidth` | `number` | 否 | 期望浮层宽度（px，宿主限制在 `300..520`，默认 `380`） |
| `badge` | `number \| string` | 否 | 固定按钮右上角显示的实时角标（最多 4 字符） |
| `defaultPinned` | `boolean` | 否 | 用户未自定义固定状态前是否默认固定到地址栏旁 |
| `order` | `number` | 否 | 扩展菜单内的排序权重提示 |

#### `PluginBrowserTabContext` & `PluginBrowserExtensions`

| 接口 / 字段 | 类型 / 返回值 | 说明 |
| --- | --- | --- |
| `PluginBrowserTabContext` | `{ tabId, url, title, isBlank, isLoading, mediaCount }` | 当前代劳活动标签页只读元数据快照 |
| `browserExtensions.register(action)` | `PluginBrowserActionHandle` | 注册工具栏动作；返回 `{ update(change), dispose() }`（推荐使用 `this.addBrowserAction()` 自动托管卸载） |
| `browserExtensions.getActiveTab()` | `PluginBrowserTabContext` | 获取当前活动标签页只读快照 |
| `browserExtensions.onContextChange(fn)` | `() => void` | 订阅标签页切换、导航或 `mediaCount` 变化，返回取消订阅函数 |
| `browserExtensions.closePopover()` | `void` | 关闭当前属于本插件的浮层 |
| `browserExtensions.revealDownload?.(savePath)` | `Promise<boolean>` | 在系统文件管理器中定位代劳下载目录内的已保存文件 |
| `browserExtensions.clearObservedMedia?.(tabId?)` | `Promise<void>` | 清空指定（或当前）标签页已被动捕获的媒体条目 |

---

### `PluginSettingsStore`

读取和更新后端配置，通过 `this.app.settings` 使用。

| 方法 | 参数 | 返回值 |
| --- | --- | --- |
| `snapshot<T>(id)` | 配置 ID | `Promise<PluginSettingsSnapshot<T>>` |
| `get<T>(id)` | 配置 ID | `Promise<T \| null>` |
| `save<T>(id, value, revision)` | 配置 ID、新值、读取时的修订号 | `Promise<PluginSettingsSnapshot<T>>` |
| `saveMany<T>(updates)` | `{ id, value, revision }[]`；整批校验并保存 | `Promise<Record<string, PluginSettingsSnapshot<T>>>` |
| `update<T>(id, mutate)` | `mutate(value: T \| null)` 返回新值或 Promise | `Promise<PluginSettingsSnapshot<T>>` |
| `transaction<T>(ids, mutate)` | 多个 ID；回调返回要更新的 ID 与值 | `Promise<Record<string, PluginSettingsSnapshot<T>>>` |

返回结构为 `PluginSettingsSnapshot<T>`；保存冲突时返回 `plugin_settings_conflict`。

### `notifications`

发送系统通知，通过 `this.app.notifications` 使用。需在 `manifest.json` 中声明 `system.notifications` 权限。

需要 Seed SDK 0.3.2 和 MotusAI Seed 0.3.6 或更新版本；使用该接口时，`minAppVersion` 不得低于 `0.3.6`。

| 方法 | 说明 | 返回值 |
| --- | --- | --- |
| `isSupported()` | 检查当前系统是否支持通知 | `Promise<boolean>` |
| `create(options)` | `SystemNotificationOptions`，创建通知，暂不发送 | `SystemNotification` |
| `show(options, handlers?)` | `SystemNotificationOptions`、可选 `SystemNotificationHandlers`，创建并发送通知 | `Promise<SystemNotification>` |

#### `SystemNotificationOptions`

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `title` | `string` | 否 | 通知标题，最多 16,384 字符 |
| `body` | `string` | 否 | 通知正文，最多 65,536 字符；系统可能截断展示 |
| `silent` | `boolean` | 否 | 是否静音 |
| `icon` | `string` | 否 | PNG / JPEG 图片，使用已声明的包内资源相对路径或 Base64 data URL；最多 2 MiB、2048 × 2048 像素 |
| `clickTarget` | `SeedNavigationTarget` | 否 | 点击后打开的客户端目标；省略时不自动跳转 |

#### `SystemNotification`

| 属性 / 方法 | 说明 | 类型或返回值 |
| --- | --- | --- |
| `id` | 通知句柄 ID | `string` |
| `result` | 最近一次发送结果；未发送时为 `undefined` | `SystemNotificationResult \| undefined` |
| `on(event, listener)` | 监听事件，返回取消监听函数 | `() => void` |
| `show(options?)` | 发送通知；传参替换全部配置，省略时沿用上次配置 | `Promise<SystemNotificationResult>` |
| `close()` | 关闭通知并释放句柄 | `Promise<void>` |
| `closed` | 句柄释放时完成；事件接收失败时拒绝 | `Promise<void>` |

每个插件最多同时保留 64 个已发送通知句柄。不再使用时调用 `close()`，插件卸载时自动清理。

#### `SystemNotificationResult`

| 返回值 | 说明 |
| --- | --- |
| `sent` | 系统报告已发送，不代表用户已阅读 |
| `disabled` | 用户关闭客户端通知开关，或客户端正在退出 |
| `unsupported` | 当前系统不支持通知 |
| `failed` | 发送失败或超时 |

非 `sent` 结果会关闭句柄，重试时需重新创建通知。参数或权限错误会拒绝调用。

### `secrets`

保存、读取和删除 Token 等凭据，通过 `this.app.secrets` 使用。

| 方法 | 参数 | 返回值 |
| --- | --- | --- |
| `get(key)` | `key: string` | `Promise<string \| undefined>` |
| `set(key, value)` | `key: string`、`value: string` | `Promise<void>` |
| `delete(key)` | `key: string` | `Promise<void>` |

---

### `ReactSettingTab`

使用 React 编写设置页，实现 `render(params?)` 返回 JSX。

| 接口 | 参数 | 返回值 |
| --- | --- | --- |
| `new Settings(app, plugin)` | 前端 `App` 与所属 `Plugin` | 设置页实例 |
| `render(params?)` | 可选的设置页跳转参数 | `ReactNode` |

#### 组件一览

| 组件 | 主要参数 | 用途 |
| --- | --- | --- |
| `Select` | `value`、`onValueChange`、子项 | 基于 Radix 的标准下拉选择 |
| `SegmentedControl` | `label`、`value`、`options`、`onValueChange` | 分段切换 |
| `ModelPicker` | `models`、`value`、`onChange`、`onSelectionChange`、`thinkingLabels` | 选择模型和思考等级 |
| `AsyncCombobox` | `value`、`options`、`onChange` | 可输入、可搜索的选择框 |
| `TextInputControl` | 原生 input 属性，如 `value`、`onChange` | 文本输入 |
| `ActionButton` | 原生 button 属性、`tone`、`busy`、`icon` | 操作按钮 |
| `IconButton` | `icon`、`label`、`onClick`、`tone`、`busy` | 图标按钮；`label` 同时用作可访问名称和提示 |
| `Tooltip` | `children`、`content`、`delayMs`、`placement` | 悬停 / 聚焦提示 |
| `FieldLabel` | `children`、`description`、`helpUrl` | 字段名称、帮助提示与链接 |
| `DisclosureControl` | `open`、`label`、`onToggle`、`children`、`actions` | 显示折叠标题栏与操作按钮 |
| `FileInputControl` | `value`、`multiple`、`accept`、`onChange`、`getPathForFile` 及标签 / 错误文案 | 本地文件选择与拖放 |
| `StatusLine` | `children`、`tone`、`pending`、`actions` | 状态行 |
| `StatusBadge` | `children`、`tone`、可选 `onClick` | 状态胶囊 |
| `Dialog` | `open`、`title`、`closeLabel`、`onClose`、`children`、`busy` | 带焦点管理的对话框 |
| `ImagePreview` | `src`、`alt` 或 `images`、`initialIndex?`，以及 `title`、`labels: { close, loadFailed, previous?, next? }`、`onClose`、`download?: { label, onClick }` | 条件挂载的全屏图片预览，支持按顺序切换图片，关闭后将焦点交还给触发元素。 |
| `MediaPlayer` | `MediaPlayerVideo`（支持 `lazy` / `lazyRootMargin` 视口懒加载） / `MediaPlayerAudio`、`MediaPlayerLoading`、`MediaPlayerError`、`MediaPlayerVolumeIndicator`、`MediaPlayerControlsOverlay`、`MediaPlayerControls`、`MediaPlayerPlay`、`MediaPlayerSeekBackward`、`MediaPlayerSeekForward`、`MediaPlayerSeek`、`MediaPlayerTime`、`MediaPlayerVolume`、`MediaPlayerPlaybackSpeed`、`MediaPlayerLoop`、`MediaPlayerPiP`、`MediaPlayerFullscreen`、`mediaPlayerStyles` | 基于 `media-chrome/react/media-store` 无头状态机与 Dice UI 命名规范的统一音视频播放器，兼容 Shadow DOM、视口懒加载、全屏、画中画、倍速菜单与键盘快捷键。 |
| `Flow` / `FlowStep` | `children`；步骤还需 `icon`、`title`，可选 `muted` | 步骤布局 |
| `MarkdownContent` | `children: string`、`streaming`、`renderImage?: (image: MarkdownImage) => ReactNode`、`imageProtocols?: readonly string[]`、`renderLink?: (link: MarkdownLink) => ReactNode`、`linkProtocols?: readonly string[]` | 静态和流式 Markdown。长表格滚动时保留表头。资源解析由调用方提供；图片与链接的额外协议独立生效，只传给对应回调。未提供链接回调或回调返回空值时链接保持不可点击。 |
| `Collection` / `CollectionCard` | `children`；卡片使用 `icon`、`title`、`description`、`onOpen`、`actions` | 集合与可打开的卡片 |

#### `MarkdownContent` 表格背景

在外层容器设置 CSS 变量 `--seed-markdown-table-surface`，可统一调整表格和吸顶表头的背景。请使用不透明颜色，让滚动经过表头的内容保持清晰。省略时使用当前主题的默认表格底色。

```css
.example-content {
  --seed-markdown-table-surface: var(--card);
}
```

#### `ModelPicker` 参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `models` | `PickerModel[]` | 是 | 模型选项（推荐通过 `@motus-ai/seed-sdk/react` 的 `buildAgentPickerModels` 由 `SeedAgentModel[]` 映射生成） |
| `value` / `defaultValue` | `string` | 否 | 当前选中或默认选中的模型 ID |
| `onChange` | `(id: string) => void` | 否 | 选中模型变化 |
| `onSelectionChange` | `(modelId: string, thinkingLevel: string) => void` | 否 | 同时提交模型与思考等级变化 |
| `thinkingValue` / `onThinkingChange` | `string` / `(level: string) => void` | 否 | 当前思考等级与变更回调 |
| `thinkingLabels` | `ModelPickerThinkingLabels` | 否 | 思考等级与状态文案 |
| `placeholder` / `unavailableText` / `loadingText` | `string` | 否 | 空选、不可用与加载文案 |
| `searchPlaceholder` / `emptyText` | `string` | 否 | 搜索占位符与空搜索提示 |
| `disabled` / `loading` / `searchable` | `boolean` | 否 | 禁用、加载态与是否显示搜索 |
| `size` | `'sm' \| 'md' \| 'form'` | 否 | 控件尺寸，默认 `'md'` |

可用 `@motus-ai/seed-sdk` 的 `normalizeSeedAgentModel` / `normalizeSeedAgentModels` 校验并保留 `agent.models.list()` 返回的完整模型元数据（包含 `source`、`organization_name`、`billing_type`、`badge`、`display_*_multiplier_basis_points`、模态与能力参数、`default_thinking_level` 等），再通过 `buildAgentPickerModels(models, { locale })` 生成包含组织分组、标签、倍率与能力悬浮卡的 `PickerModel[]`。

---

### 动画偏好

需要 Seed SDK 和客户端 `0.3.17` 或更新版本。

自定义动画应跟随客户端的「减少动态效果」选择；客户端选择跟随系统时使用系统偏好。返回 `true` 表示应减少动态效果，可使用静态状态代替循环、位移或抛物线动画。

| 接口 | 导入入口 | 返回值 | 用途 |
| --- | --- | --- | --- |
| `prefersReducedMotion()` | `@motus-ai/seed-sdk` | `boolean` | 读取当前偏好，适合在触发动画前判断 |
| `useReducedMotion()` | `@motus-ai/seed-sdk/react` | `boolean` | React Hook，随客户端选择和系统偏好变化自动更新 |

```ts
import { prefersReducedMotion } from '@motus-ai/seed-sdk';

function showResult() {
  if (prefersReducedMotion()) showStaticResult();
  else playResultAnimation();
}
```

```tsx
import { useReducedMotion } from '@motus-ai/seed-sdk/react';

function ProgressIndicator() {
  const reducedMotion = useReducedMotion();
  return <span className={reducedMotion ? '' : 'animate-pulse'}>处理中</span>;
}
```

`prefersReducedMotion()` 不订阅后续变化，需要时重新调用。持续播放的 React 动画使用 `useReducedMotion()`，并在偏好变化时停止或恢复自己的动画；Hook 的监听在组件卸载时自动释放。非浏览器环境中调用 `prefersReducedMotion()` 返回 `false`。

### 阅读与伙伴组件

| 导入入口 | 用途 |
| --- | --- |
| `@motus-ai/seed-sdk/reader` | Markdown 正文、文章主题和代码高亮 |
| `@motus-ai/seed-sdk/companion` | React 伙伴组件 `Companion`，支持状态、表情、配色和减弱动态效果 |

#### 文章阅读

从 `@motus-ai/seed-sdk/reader` 导入以下接口。

| 接口 | 说明 |
| --- | --- |
| `MarkdownRenderer` | React 组件，接收 `markdown: string` 和 `plugins: BytemdPlugin[]` |
| `markdownPlugins(plugin, dark)` | 创建包含 GFM、frontmatter、代码高亮和调用方插件的渲染插件列表 |
| `articleStyles(theme, dark)` | 返回文章主题和代码高亮 CSS，适用于独立阅读页面 |
| `embeddedArticleStyles(theme, dark)` | 返回适用于嵌入页面的 CSS，深色模式跟随宿主颜色变量，适合放入 Shadow DOM |
| `markdownThemeIds` / `defaultMarkdownTheme` | 可用主题 ID 列表 / 默认主题 ID |
| `isTheme(value)` / `Theme` | 检查主题 ID / 主题类型 |
| `markdownSurface(dark)` | 返回深色或浅色阅读背景与前景颜色 `{ paper, ink }` |
| `restrictedMarkdownMedia(images, videos?)` | 创建媒体限制插件，将受控图片/视频标识映射到允许的 URL（视频渲染为 `<video controls preload="metadata">`），移除未授权媒体及链接地址 |
| `remarkRehype` | Markdown 转 HTML 时使用的选项，关闭原始 HTML |

两个样式函数接收主题 ID 和深色模式布尔值，返回 CSS 字符串。无效主题 ID 会抛出错误。嵌入页面时可通过 Shadow DOM 隔离文章主题：

```tsx
import { useCallback, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  defaultMarkdownTheme,
  embeddedArticleStyles,
  MarkdownRenderer,
  markdownPlugins,
  restrictedMarkdownMedia,
} from '@motus-ai/seed-sdk/reader';

function Article({ markdown, dark }: { markdown: string; dark: boolean }) {
  const [root, setRoot] = useState<ShadowRoot>();
  const attachRoot = useCallback((host: HTMLDivElement | null) => {
    if (host) setRoot(host.shadowRoot ?? host.attachShadow({ mode: 'open' }));
  }, []);
  const images = new Map<string, string>();
  const plugins = markdownPlugins(restrictedMarkdownMedia(images), dark);

  return <div ref={attachRoot}>
    {root && createPortal(<>
      <style>{embeddedArticleStyles(defaultMarkdownTheme, dark)}</style>
      <MarkdownRenderer markdown={markdown} plugins={plugins} />
    </>, root)}
  </div>;
}
```

示例的图片映射为空，因此不显示图片。需要显示图片时，将 Markdown 中的图片地址映射到允许加载的 URL，例如 `new Map([['image:cover', coverUrl]])`。

#### 伙伴组件

从 `@motus-ai/seed-sdk/companion` 导入 `Companion`。

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ink` / `paper` | `string` | 是 | 伙伴的前景色和背景色，使用十六进制颜色 |
| `state` | `StateId` | 否 | 动画状态，默认为 `idle` |
| `expression` | `ExpressionId` | 否 | 面部表情 |
| `look` | `Look \| null` | 否 | 视线参数，包含 `yaw`、`pitch`、`mix`、`spin` 和 `wander` |
| `immediateLookReset` | `boolean` | 否 | 清除视线时立即恢复，默认为 `false` |
| `reducedMotion` | `boolean` | 否 | 减少动态效果，省略时跟随系统偏好 |
| `className` | `string` | 否 | 应用于 SVG 的样式类，可用于设置尺寸 |

```tsx
import { Companion } from '@motus-ai/seed-sdk/companion';
import { useReducedMotion } from '@motus-ai/seed-sdk/react';

function Assistant() {
  const reducedMotion = useReducedMotion();
  return <Companion className="size-20" state="thinking" ink="#222222" paper="#ffffff" reducedMotion={reducedMotion} />;
}
```

SDK 同时导出 `CompanionProps`、`StateId`、`ExpressionId`、`Look`、`BotEngine` 和 `BotFrame`，供自定义状态和动画使用。

### 通用样式

可直接用于 DOM 和 React 视图。

| 样式类 | 用途 |
| --- | --- |
| `seed-selectable-text` | 允许选中容器内的文字，适用于消息、报告等正文；按钮、选择控件和图片保持不可选中 |

DOM：

```html
<div class="seed-selectable-text">报告正文</div>
```

React：

```tsx
<div className="seed-selectable-text">报告正文</div>
```

---

### `toast` 使用示例

```ts
import { toast } from '@motus-ai/seed-sdk';

toast.success('保存成功');
toast.error('保存失败', { description: '请检查连接后重试。' });
```

| 方法 | 参数 | 返回值 |
| --- | --- | --- |
| `toast(message, options?)` | 消息、提示选项 | `string \| number` |
| `toast.success/info/warning/error(message, options?)` | 消息、提示选项 | `string \| number` |
| `toast.loading(message, options?)` | 加载提示 | `string \| number` |
| `toast.promise(promise, options)` | Promise 与状态文案 | 带 `unwrap(): Promise<T>` 的提示结果 |
| `toast.dismiss(id?)` | 提示 ID，省略时关闭全部 | `string \| number` |

---

### `createTour`

在前端创建单步提示或多步控件引导。

| 方法 | 参数 | 返回值 |
| --- | --- | --- |
| `createTour(options)` | `TourOptions` | `Tour` |

#### `TourOptions`

| 参数 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `root` | `HTMLElement` | 是 | — | 引导所在页面的根元素 |
| `steps` | `readonly TourStep[]` | 是 | — | 引导步骤，至少一项 |
| `owner` | `Pick<Component, 'register' \| 'signal'>` | 否 | — | 所属组件，释放时结束引导；设置页中传 `this` |
| `signal` | `AbortSignal` | 否 | — | 取消引导的信号 |
| `locale` | `string` | 否 | 页面语言 | 按钮语言，内置中英文 |
| `labels` | `Partial<TourLabels>` | 否 | 内置文案 | 覆盖 `previous`、`next`、`done`、`skip`、`progress`；进度文案支持 `{{current}}` 和 `{{total}}` |
| `closeOnOverlayClick` | `boolean` | 否 | `false` | 点击空白遮罩是否跳过引导；默认保持当前步骤 |
| `waitForTarget` | `number` | 否 | `3000` | 等待目标显示的时长，单位为毫秒，不小于 0 |

#### `TourStep`

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `target` | `string \| HTMLElement \| (() => HTMLElement \| null \| undefined)` | 是 | 当前根元素及所属弹层中的目标，支持 CSS 选择器、元素或返回元素的函数 |
| `description` | `string` | 是 | 提示正文，按纯文本显示 |
| `title` | `string` | 否 | 提示标题，按纯文本显示 |
| `side` | `'top' \| 'right' \| 'bottom' \| 'left'` | 否 | 提示相对目标的位置 |
| `align` | `'start' \| 'center' \| 'end'` | 否 | 提示的对齐方式 |
| `allowInteraction` | `boolean` | 否 | 是否允许操作高亮控件，默认 `false` |
| `waitForTarget` | `number` | 否 | 当前步骤的目标等待时长，覆盖 `TourOptions.waitForTarget` |
| `beforeEnter` | `(context: { signal: AbortSignal; index: number }) => void \| Promise<void>` | 否 | 进入步骤前执行，`index` 从 0 开始 |

#### `Tour`

| 属性 / 方法 | 说明 | 类型或返回值 |
| --- | --- | --- |
| `active` | 是否正在等待目标或显示引导 | `boolean` |
| `start()` | 开始引导，结束后可再次调用 | `Promise<TourResult>` |
| `next()` | 进入下一步；最后一步时完成引导 | `Promise<void>` |
| `previous()` | 返回上一步 | `Promise<void>` |
| `cancel()` | 取消当前引导 | `void` |

运行中重复调用 `start()` 返回同一个 Promise。同一窗口启动新引导时，会结束正在运行的旧引导。

#### `TourResult`

| 属性 | 类型 | 说明 |
| --- | --- | --- |
| `status` | `'completed' \| 'skipped' \| 'cancelled'` | 完成、用户跳过或取消 |
| `reason` | `'done' \| 'skip' \| 'escape' \| 'overlay' \| 'cancelled' \| 'disposed' \| 'aborted' \| 'unmounted' \| 'replaced' \| 'target-missing' \| 'error'` | 结束原因 |
| `stepIndex` | `number` | 结束时的步骤索引，从 0 开始 |
| `error` | `unknown`，可选 | `reason` 为 `error` 时的错误信息 |

等待目标超时时，返回 `status: 'cancelled'`、`reason: 'target-missing'`。

### `addCapability` 详细说明

注册公开能力和调用处理器。处理器接收方法名和 `SeedInvocation`，返回 `Promise<unknown>`。

#### `CapabilityDefinition`

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `string` | 是 | 能力标识 |
| `version` | `number` | 是 | 能力版本号 |
| `exposure` | `'terminal' \| 'plugin' \| 'local'` | 否 | 能力公开范围 |
| `methods` | `CapabilityMethod[]` | 是 | 公开方法；只发布事件时填 `[]` |
| `events` | `CapabilityEvent[]` | 否 | 后台事件定义 |
| `descriptionKey` | `string` | 否 | 能力描述的翻译键 |
| `annotations` | `Record<string, unknown>` | 否 | 能力注解 |

#### `CapabilityMethod`

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `name` | `string` | 是 | 方法名 |
| `risk` | `'read' \| 'write' \| 'control'` | 是 | 读取、写入或控制风险 |
| `inputSchema` / `outputSchema` | JSON Schema 对象 | 否 | 校验方法参数 / 返回结果 |
| `displayNameKey` / `descriptionKey` | `string` | 否 | 展示名称 / 描述的翻译键 |
| `platforms` | `('darwin' \| 'linux' \| 'win32')[]` | 否 | 支持的平台 |
| `annotations` | `Record<string, unknown>` | 否 | 方法注解 |

### `capabilities` 详细说明

查找其他插件提供的能力，并调用指定方法。

| 方法 | 参数 | 返回值 |
| --- | --- | --- |
| `list()` | 无 | `Promise<SeedAvailableCapability[]>` |
| `invoke(input)` | 下表 | `Promise<unknown>` |
| `stream?(input)` | 相同调用参数，方法注解需包含 `seed.stream: true` | `AsyncIterable<unknown>` |

`invoke()` 参数：

| 参数 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `capability` | `string` | 是 | — | 能力 ID |
| `method` | `string` | 是 | — | 方法名 |
| `arguments` | `Record<string, unknown>` | 是 | — | 方法参数 |
| `provider_plugin_id` | `string` | 多提供方时 | — | 提供方插件 ID |
| `request_id` | `string` | 否 | — | 请求编号 |
| `signal` | `AbortSignal` | 否 | — | 取消信号 |
| `include_billing` | `boolean` | 否 | `false` | 返回 `{ result, billing }` |
| `activity` | `'foreground' \| 'background'` | 否 | `'foreground'` | 活动记录方式 |

---

### `invokeHost` 详细说明

插件后台可使用 `app.cloud.request({ resource, path, method, body })` 请求 Cloud 插件资源，并通过
`app.cloud.watch(resource, listener)` 接收该资源的变更提示。Manifest 须为每个资源精确声明
`cloud.resources.<resource>`，例如 `cloud.resources.inventory`。客户端以活动插件及其已校验
Manifest 为准，在发送请求、交付结果、建立订阅和分发提示时校验资源权限。Cloud 继续校验账号
的数据访问权限，登录凭据留在客户端。订阅只交付变更提示，插件据此重新读取数据。
该接口和权限格式需要配套的客户端与 SDK。

调用 Seed 系统服务，例如音频采集。

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `service` | `string` | 是 | 服务标识，例如 `seed.audio` |
| `args` | `Record<string, unknown>` | 是 | 服务参数 |

返回值：`Promise<unknown>`。

`seed.shell.open-url` 使用系统默认浏览器打开网页，要求插件声明 `shell.open-url` 权限。参数为 `{ url: string }`，成功返回 `{ opened: true }`。支持 HTTP（含内网站点）和 HTTPS，拒绝包含用户名／密码、控制字符及非网页协议的地址。

`seed.shell.open-path` 要求 `shell.open-path` 权限，且路径必须在当前插件私有数据目录内。参数 `{ path: string, operation?: 'open' | 'open_with' | 'reveal' }`；默认用系统关联应用打开，`open_with` 显示原生应用选择框再用所选应用打开文件，`reveal` 在系统文件管理器中定位并选中目标文件或目录。取消返回 `{ opened: false }`。下载缓存和文档资源由插件管理；宿主不解析文件业务或群聊信息。

### `mountPluginService` 详细说明

加载插件后端，用于测试方法调用、配置读写和能力注册。

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `entry` | `PluginTestEntry` | 是 | 后端服务类或初始化函数 |
| `options.project` | `URL` | 是 | 包含 `manifest.json` 的工程目录 |
| `options.settings` | `Record<string, unknown>` | 否 | 初始配置 |
| `options.invokeHost` | `PluginServices['invokeHost']` | 否 | 宿主服务替身 |
| `options.invokeCapability` | `SeedPluginCapabilityService['invoke']` | 否 | 能力调用替身 |

返回的测试上下文：

| 属性 / 方法 | 返回值 / 说明 |
| --- | --- |
| `service` | 已加载的 `PluginService` |
| `definitions` | `Map<string, CapabilityDefinition>` |
| `invoke(id, method, invocation)` | `Promise<unknown>`，调用注册的能力 |
| `dispose()` | `Promise<void>`，卸载服务 |
| `reconnectConnection(id)` | `Promise<void>`，触发连接重连 |
| `activeTaskCount()` | `number`，当前任务数 |

---

## ⚙️ 配置选项

### `manifest.json`

| 方法 | 参数说明 | 返回值 |
| --- | --- | --- |
| `addSettingTab(tab)` | 设置页实例，如 `new Settings(this.app, this)` | `void` |
| `registerView(type, creator)` | 视图类型及 `(host: ViewHost) => View` 创建函数 | `void` |
| `addCommand(command)` | 命令对象，字段见下表 | 带命名空间 ID 的 `Command` |
| `removeCommand(id)` | 插件内的原始命令 ID | `void` |
| `addRibbonIcon(icon, title, callback)` | Lucide 图标名、提示文案、点击回调 | `HTMLElement` |
| `addStatusBarItem()` | 添加当前插件的状态元素 | `HTMLElement` |
| `loadData<T>()` | 读取普通数据；不存在时返回 `null` | `Promise<T \| null>` |
| `saveData(data)` | 保存可序列化的数据 | `Promise<void>` |

### `buildPlugin`

| 参数 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `root` | `string` | 当前工作目录 | 插件工程目录 |
| `view` | `string` | `src/main.ts` | 前端入口；React 通常使用 `src/main.tsx` |
| `service` | `string` | 不构建后端 | 后端入口 |
| `runtime` | `'sandboxed-web' \| 'native-host'` | `'sandboxed-web'` | 后端运行环境；`native-host` 必须提供 `service` |
| `styles` | `string` | — | 自定义 CSS 文件 |
| `outdir` | `string` | `dist` | 工程目录内的输出子目录 |
| `resources` | `{ path: string; source: string }[]` | `[]` | 包内路径与工程源文件 |
| `capabilities` | `string` | `src/capabilities.ts`（若存在） | 导出 `capabilities` 数组的文件 |
| `serviceOptions` | esbuild `BuildOptions` | — | 后端构建选项 |

返回值：`Promise<{ output: string; manifest: BuiltPluginManifest }>`。

### `packPlugin`

| 参数 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `root` | `string` | 当前工作目录 | 工程目录 |
| `outdir` | `string` | `'dist'` | 已构建产物目录 |
| `packages` | `string` | `'artifacts'` | 安装包输出目录 |
| `variant` | `PluginPackageVariant` | — | 平台目标与附加资源 |

返回值：`Promise<{ packagePath: string; sha256: string; size: number }>`，`size` 单位为字节。

---

## 📡 事件列表

### 系统通知事件

通过 `notification.on(event, listener)` 监听，或在 `app.notifications.show(options, handlers)` 中传入回调。

| 事件 | 回调参数 | 说明 |
| --- | --- | --- |
| `show` | `notification: SystemNotification` | 系统报告通知已显示 |
| `click` | `notification: SystemNotification` | 用户点击通知 |
| `close` | `notification: SystemNotification` | 系统报告通知已关闭，不代表句柄已释放 |

回调返回 `void` 或 `Promise<void>`。使用 `create()` 时，先注册监听，再调用通知的 `show()`。

事件是否触发取决于系统通知服务和用户设置。

### 前端事件

通过 `app.events.on(name, listener)` 监听后端 `publish(name, data)` 发送的通知。

| 方法 | 参数 | 返回值 |
| --- | --- | --- |
| `events.on(name, listener, context?)` | 事件名、回调及可选 this 上下文 | `EventRef` |
| `events.off(name, listener)` | 移除指定监听 | `void` |
| `events.offref(ref)` | 移除监听引用 | `void` |
| `events.trigger(name, ...args)` | 触发当前事件对象的监听 | `void` |

### 后台事件

通过 `app.events.subscribe(options, handler)` 订阅其他插件发布的事件。

| 方法 | 参数 | 返回值 |
| --- | --- | --- |
| `list()` | 无 | `Promise<AvailablePluginEvent[]>` |
| `publish(input)` | `{ capability, event, version, data }` | `Promise<PluginEvent>` |
| `subscribe<T>(options, handler)` | 订阅参数，及 `(event: PluginEvent<T>, signal) => void \| Promise<void>` | `Promise<PluginEventSubscription>` |

订阅参数：

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `provider_plugin_id` | `string` | 是 | 精确指定提供方插件 |
| `capability` | `string` | 是 | 能力 ID |
| `event` | `string` | 是 | 事件名 |
| `version` | `number` | 是 | 事件版本 |
| `signal` | `AbortSignal` | 否 | 主动取消订阅 |

订阅结果：

| 属性 / 方法 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `string` | 订阅 ID |
| `signal` | `AbortSignal` | 订阅取消信号 |
| `closed` | `Promise<void>` | 投递结束；提供方停止、撤权、传输异常或溢出时拒绝 |
| `unsubscribe()` | `Promise<void>` | 停止投递 |

---

## 📋 数据类型

### `SeedInvocation`

```ts
import type { SeedInvocationPrincipal } from '@motus-ai/seed-sdk';

export type SeedInvocation = {
  request_id: string;                 // 请求 ID
  arguments: Record<string, unknown>; // 方法参数
  signal?: AbortSignal;              // 取消信号
  provider_plugin_id?: string;        // 提供方插件 ID
  capability?: string;               // 能力 ID
  session_id?: string;               // 会话 ID
  principal?: SeedInvocationPrincipal;
  billing?: { call_id: string; amount: number; price_revision: number };
  approval?: unknown;
  context?: unknown;
  input?: unknown;
};
```

### `PluginSettingsSnapshot<T>`

```ts
export type PluginSettingsSnapshot<T = unknown> = {
  revision: string; // 保存时使用的修订号
  value: T | null;  // 配置内容
};
```

### `PluginEvent<T>`

```ts
export type PluginEvent<T = unknown> = {
  id: string;                  // 事件 ID
  provider_plugin_id: string;   // 发布事件的插件 ID
  capability: string;          // 所属能力
  capability_version: number;  // 能力版本
  event: string;               // 事件名称
  event_version: number;       // 事件版本
  published_at: string;        // 发布时间
  data: T;                    // 事件数据
};
```

### `PluginBreadcrumb`

```ts
export type PluginBreadcrumb = {
  readonly id: string;    // 层级 ID，非空且在当前路径中唯一
  readonly label: string; // 显示名称，不能为空
};
```

### `PickerModel`

```ts
export type PickerModel = {
  id: string;
  name: string;
  provider?: string;
  icon?: React.ReactNode;
  iconDataUrl?: string;
  iconDarkDataUrl?: string;
  badge?: React.ReactNode;
  trailingMeta?: React.ReactNode;
  pricingSummary?: React.ReactNode;
  description?: string;
  capabilities?: readonly PickerModelCapability[];
  thinkingLevels?: readonly string[];
  defaultThinkingLevel?: string;
};
```

### `ModelPickerThinkingLabels`

```ts
export type ModelPickerThinkingLabels = {
  label: string;
  default: string;
  unselected: string;
  unsupported: string;
  levels: Record<string, string>;
};
```

---

## 📂 项目结构

```text
clock-plugin/
├── src/
│   ├── main.ts             # 插件页面
│   ├── service.ts          # 插件后端
│   └── capabilities.ts     # 公开能力（可选）
├── locales/                # 翻译文件（可选）
├── manifest.json           # 插件信息
├── package.json
└── build.mjs               # 构建脚本
```

`package.json`：

```json
{
  "name": "example-clock-plugin",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "keywords": ["productivity"],
  "scripts": {
    "build": "node build.mjs",
    "dev": "seed-plugin dev",
    "pack": "npm run build && seed-plugin pack"
  }
}
```

`manifest.json`：

```json
{
  "id": "com.example.clock",
  "name": "Clock",
  "version": "1.0.0",
  "minAppVersion": "0.3.6",
  "description": "Read the current time from a plugin service.",
  "author": "Your Name"
}
```

---

## 🧩 完整使用示例

### 读取和保存数据

```ts
import { PluginService } from '@motus-ai/seed-sdk';

type Counter = { count: number };

export default class CounterService extends PluginService {
  onload() {
    this.registerMethod('read', async () => {
      return (await this.loadData<Counter>()) ?? { count: 0 };
    });

    this.registerMethod('increment', async (_args, signal) => {
      signal.throwIfAborted();
      const current = (await this.loadData<Counter>()) ?? { count: 0 };
      const next = { count: current.count + 1 };
      await this.saveData(next);
      return next;
    });
  }
}
```

### 校验和保存配置

```ts
import { PluginService, SeedPluginError } from '@motus-ai/seed-sdk';

type Preferences = { title: string };

export default class PreferencesService extends PluginService {
  onload() {
    this.registerMethod('getPreferences', async () => {
      return (await this.app.settings.get<Preferences>('preferences'))
        ?? { title: 'My plugin' };
    });

    this.registerMethod('savePreferences', async ({ title }, signal) => {
      signal.throwIfAborted();
      if (typeof title !== 'string' || !title.trim() || title.length > 100) {
        throw new SeedPluginError('invalid_title', '标题必须为 1–100 个字符。');
      }
      const saved = await this.app.settings.update<Preferences>(
        'preferences',
        () => ({ title: title.trim() }),
      );
      return saved.value;
    });
  }
}
```

### 保存和删除凭据

```ts
import { PluginService, SeedPluginError } from '@motus-ai/seed-sdk';

export default class CredentialService extends PluginService {
  onload() {
    this.registerMethod('setToken', async ({ token }) => {
      if (typeof token !== 'string' || !token.trim()) {
        throw new SeedPluginError('token_required', '请输入 Token。');
      }
      await this.app.secrets.set('api-token', token);
      return { configured: true };
    });

    this.registerMethod('tokenStatus', async () => ({
      configured: Boolean(await this.app.secrets.get('api-token')),
    }));

    this.registerMethod('deleteToken', async () => {
      await this.app.secrets.delete('api-token');
      return { configured: false };
    });
  }
}
```

### 发送和关闭系统通知

`manifest.json`：

```json
{ "permissions": ["system.notifications"] }
```

`src/service.ts`：

```ts
import { PluginService, type SystemNotification } from '@motus-ai/seed-sdk';

export default class NotificationService extends PluginService {
  private notification?: SystemNotification;

  onload() {
    this.registerMethod('notify', async () => {
      await this.notification?.close();
      this.notification = await this.app.notifications.show({
        title: '任务完成',
        body: '结果已准备好，点击查看。',
        silent: true,
        clickTarget: { destination: 'plugins', pluginId: this.manifest.id },
      }, {
        click: async (notification) => {
          await notification.close();
        },
      });
      return { result: this.notification.result };
    });

    this.registerMethod('closeNotification', async () => {
      await this.notification?.close();
    });
  }
}
```

### 控件引导

`src/main.ts`：

```ts
import { Plugin, PluginSettingTab, Setting, createTour } from '@motus-ai/seed-sdk';

class TourSettings extends PluginSettingTab {
  display() {
    const name = this.addChild(
      new Setting(this.containerEl).setName('显示名称'),
    );
    name.addText((input) => input.setPlaceholder('输入名称'));

    const guide = this.addChild(
      new Setting(this.containerEl)
        .setName('功能引导')
        .setDesc('了解页面上的控件。'),
    );

    const tour = createTour({
      root: this.containerEl,
      owner: this,
      locale: this.app.locale,
      steps: [
        {
          target: name.settingEl,
          title: '显示名称',
          description: '在这里填写要显示的名称。',
        },
        {
          target: guide.settingEl,
          title: '功能引导',
          description: '随时从这里重新查看引导。',
        },
      ],
    });

    guide.addButton((button) => {
      button.setButtonText('查看引导').onClick(async () => {
        const result = await tour.start();
        if (result.status === 'completed') {
          guide.setDesc('已完成引导，可随时重新查看。');
        }
      });
    });
  }
}

export default class TourPlugin extends Plugin {
  onload() {
    this.addSettingTab(new TourSettings(this.app, this));
  }
}
```

### 头部面包屑与返回

```ts
import { Plugin, PluginSettingTab, Setting } from '@motus-ai/seed-sdk';

class NavigationSettings extends PluginSettingTab {
  display() {
    const output = document.createElement('p');
    output.textContent = '条目详情';
    this.containerEl.append(output);

    const navigation = this.app.navigation?.create({
      signal: this.signal,
      onNavigate: (id, signal) => {
        signal.throwIfAborted();
        output.textContent = id === null ? '插件首页' : '条目列表';
      },
    });
    if (navigation) this.register(navigation.dispose);

    navigation?.setPath([
      { id: 'items', label: '条目列表' },
      { id: 'detail', label: '条目详情' },
    ]);

    this.addChild(new Setting(this.containerEl).setName('页面导航'))
      .addButton((button) => {
        button.setButtonText('返回上一级').setDisabled(!navigation).onClick(async () => {
          await navigation?.back();
        });
      });
  }
}

export default class NavigationPlugin extends Plugin {
  onload() {
    this.addSettingTab(new NavigationSettings(this.app, this));
  }
}
```

### 代劳工具栏扩展（`addBrowserAction` + 浮层视图）

展示如何在 `onload()` 中向「代劳」地址栏右侧注册固定图标与 Liquid Glass 浮层视图、根据当前标签页实时更新角标，并由隔离后端消费 `builtin.browser` 的受控媒体读取与同会话下载能力（完整官方实现可参考 `com.motusai.seed.media-catcher`）。

`src/main.ts`：

```ts
import { Plugin } from '@motus-ai/seed-sdk';
import { MediaPopoverView } from './popover';

export default class MediaCatcherPlugin extends Plugin {
  onload() {
    this.registerView('media-popover', (host) => new MediaPopoverView(this.app, host), {
      toolbar: false,
    });

    if (!this.app.browserExtensions) return;

    const initial = this.app.browserExtensions.getActiveTab();
    const action = this.addBrowserAction({
      id: 'catcher',
      title: '媒体捕手',
      description: '查看并保存代劳页面中捕获到的音视频资源',
      icon: 'clapperboard',
      iconAsset: { light: 'assets/icon.svg', dark: 'assets/icon-dark.svg' },
      popoverView: 'media-popover',
      popoverWidth: 404,
      defaultPinned: true,
      ...(initial.mediaCount > 0 ? { badge: initial.mediaCount } : {}),
    });

    const stop = this.app.browserExtensions.onContextChange((ctx) => {
      action.update({ badge: ctx.mediaCount > 0 ? ctx.mediaCount : undefined });
    });
    this.register(stop);
  }
}
```

`src/popover.tsx`（关键片段：继承 `View`、使用 SDK `<Button>` 与主题令牌）：

```tsx
import { useEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { View, type App, type ViewHost } from '@motus-ai/seed-sdk';
import { Button } from '@motus-ai/seed-sdk/react';

function PopoverBody({ app }: { app: App }) {
  const [items, setItems] = useState<Array<{ resource_id: string; filename_hint?: string; url: string }>>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const load = async () => {
      try {
        setError(null);
        const tab = app.browserExtensions?.getActiveTab();
        const res = await app.service.call<{ resources: typeof items }>('inspect_media', {
          ...(tab?.tabId ? { tab_id: tab.tabId } : {}),
        });
        setItems(res.resources ?? []);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    };
    void load();
    return app.browserExtensions?.onContextChange(() => void load());
  }, [app]);

  return (
    <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
      {error && <div role="alert" style={{ color: 'var(--destructive)' }}>{error}</div>}
      {items.map((item) => (
        <div key={item.resource_id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
          <span>{item.filename_hint || item.url}</span>
          <Button
            size="xs"
            onClick={() => void app.service.call('save_media', { resource_id: item.resource_id })}
          >
            下载
          </Button>
        </div>
      ))}
    </div>
  );
}

export class MediaPopoverView extends View {
  private root?: Root;

  constructor(app: App, host: ViewHost) {
    super(app, host);
  }

  getViewType() {
    return 'media-popover';
  }

  getDisplayText() {
    return '媒体捕手';
  }

  async onOpen() {
    this.root = createRoot(this.containerEl);
    this.root.render(<PopoverBody app={this.app} />);
  }

  async onClose() {
    this.root?.unmount();
    this.root = undefined;
  }
}
```

### React 设置页

`src/main.tsx`：

```tsx
import { useState } from 'react';
import { Plugin, toast, type App } from '@motus-ai/seed-sdk';
import {
  ActionButton,
  ReactSettingTab,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@motus-ai/seed-sdk/react';

function ClockPage({ app }: { app: App }) {
  const [format, setFormat] = useState<'local' | 'iso'>('local');
  const [time, setTime] = useState('');
  const [busy, setBusy] = useState(false);

  async function refresh() {
    setBusy(true);
    try {
      const result = await app.service.call<{ iso: string }>('now');
      setTime(format === 'iso'
        ? result.iso
        : new Date(result.iso).toLocaleString(app.locale));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '读取失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <Select
        value={format}
        onValueChange={(next) => setFormat(next as 'local' | 'iso')}
        disabled={busy}
      >
        <SelectTrigger aria-label="时间格式">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="local">本地时间</SelectItem>
          <SelectItem value="iso">ISO 8601</SelectItem>
        </SelectContent>
      </Select>
      <ActionButton busy={busy} onClick={() => void refresh()}>
        读取时间
      </ActionButton>
      <output aria-live="polite">{time}</output>
    </div>
  );
}

class ClockSettings extends ReactSettingTab {
  render() {
    return <ClockPage app={this.app} />;
  }
}

export default class ClockPlugin extends Plugin {
  onload() {
    this.addSettingTab(new ClockSettings(this.app, this));
  }
}
```

`build.mjs`：

```js
import { buildPlugin } from '@motus-ai/seed-sdk/tools';

await buildPlugin({
  root: import.meta.dirname,
  view: 'src/main.tsx',
  service: 'src/service.ts',
});
```

### 保存结果提示

```ts
import { toast } from '@motus-ai/seed-sdk';

export async function saveWithNotice(save: () => Promise<void>) {
  const id = toast.loading('正在保存…');
  try {
    await save();
    toast.success('保存成功', { id });
  } catch (error) {
    toast.error('保存失败', {
      id,
      description: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}
```

### 注册公开能力 + 跨插件调用

提供方 `src/capabilities.ts`：

```ts
import type { CapabilityDefinition } from '@motus-ai/seed-sdk';

export const clockCapability: CapabilityDefinition = {
  id: 'example_clock',
  version: 1,
  exposure: 'plugin',
  methods: [{
    name: 'now',
    risk: 'read',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: { iso: { type: 'string' } },
      required: ['iso'],
      additionalProperties: false,
    },
  }],
};

export const capabilities = [clockCapability];
```

提供方 `src/service.ts`：

```ts
import { PluginService, SeedPluginError } from '@motus-ai/seed-sdk';
import { clockCapability } from './capabilities.js';

export default class ClockService extends PluginService {
  onload() {
    const now = () => ({ iso: new Date().toISOString() });
    this.registerMethod('now', now);

    this.addCapability(clockCapability, {
      async invoke(method, invocation) {
        invocation.signal?.throwIfAborted();
        if (method !== 'now') {
          throw new SeedPluginError('unknown_method', '不支持的方法。');
        }
        return now();
      },
    });
  }
}
```

消费方 `manifest.json`：

```json
{
  "consumes": [
    { "capability": "example_clock", "methods": ["now"] }
  ]
}
```

消费方 `src/service.ts`：

```ts
import { PluginService, SeedPluginError } from '@motus-ai/seed-sdk';

export default class ClockConsumer extends PluginService {
  onload() {
    this.registerMethod('readProviderClock', async ({ providerPluginId }, signal) => {
      if (typeof providerPluginId !== 'string' || !providerPluginId) {
        throw new SeedPluginError('provider_required', '请选择提供时钟的插件。');
      }
      return await this.app.capabilities.invoke({
        provider_plugin_id: providerPluginId,
        capability: 'example_clock',
        method: 'now',
        arguments: {},
        signal,
      });
    });

    this.registerMethod('clockProviders', async () => {
      const available = await this.app.capabilities.list();
      return available.filter((item) => item.id === 'example_clock');
    });
  }
}
```

### 前后端事件通知

`src/main.ts`：

```ts
import { Plugin, PluginSettingTab, Setting } from '@motus-ai/seed-sdk';

class UpdateSettings extends PluginSettingTab {
  display() {
    const output = document.createElement('output');
    output.textContent = '等待后台更新';
    this.containerEl.append(output);
    this.addChild(new Setting(this.containerEl).setName('后台通知'))
      .addButton((button) => button.setButtonText('发送更新')
        .onClick(() => this.app.service.call('notify')));

    this.registerEvent(this.app.events.on('updated', (data: { iso: string }) => {
      output.textContent = data.iso;
    }));
  }
}

export default class UpdatePlugin extends Plugin {
  onload() {
    this.addSettingTab(new UpdateSettings(this.app, this));
  }
}
```

`src/service.ts`：

```ts
import { PluginService } from '@motus-ai/seed-sdk';

export default class UpdateService extends PluginService {
  onload() {
    this.registerMethod('notify', async () => {
      const data = { iso: new Date().toISOString() };
      await this.publish('updated', data);
      return data;
    });
  }
}
```

### 跨插件后台事件

提供方 `src/capabilities.ts`：

```ts
import type { CapabilityDefinition } from '@motus-ai/seed-sdk';

export const updates: CapabilityDefinition = {
  id: 'example_updates',
  version: 1,
  exposure: 'plugin',
  methods: [],
  events: [{
    name: 'changed',
    version: 1,
    dataSchema: {
      type: 'object',
      properties: { revision: { type: 'integer' } },
      required: ['revision'],
      additionalProperties: false,
    },
  }],
};

export const capabilities = [updates];
```

提供方 `src/service.ts`：

```ts
import { PluginService } from '@motus-ai/seed-sdk';
import { updates } from './capabilities.js';

export default class UpdatePublisher extends PluginService {
  onload() {
    this.addCapability(updates);
    this.registerMethod('notify', async ({ revision }) => {
      return await this.app.events.publish({
        capability: 'example_updates',
        event: 'changed',
        version: 1,
        data: { revision },
      });
    });
  }
}
```

消费方 `manifest.json`：

```json
{
  "consumes": [
    { "capability": "example_updates", "events": ["changed"] }
  ]
}
```

消费方 `src/service.ts`：

```ts
import { PluginService, SeedPluginError } from '@motus-ai/seed-sdk';

export default class UpdateSubscriber extends PluginService {
  async onload() {
    const offered = await this.app.events.list();
    const providers = offered.filter((item) =>
      item.capability === 'example_updates'
      && item.name === 'changed'
      && item.version === 1,
    );
    if (providers.length !== 1) {
      throw new SeedPluginError('provider_required', '请先配置唯一的更新事件提供方。');
    }

    const subscription = await this.app.events.subscribe<{ revision: number }>({
      provider_plugin_id: providers[0].provider_plugin_id,
      capability: 'example_updates',
      event: 'changed',
      version: 1,
      signal: this.signal,
    }, async (event, signal) => {
      signal.throwIfAborted();
      await this.app.settings.update<{ revision: number }>(
        'last-update',
        () => ({ revision: event.data.revision }),
      );
    });

    this.register(async () => {
      await subscription.unsubscribe();
      await subscription.closed;
    });
  }
}
```

### 中英文翻译

`manifest.json`：

```json
{
  "id": "com.example.clock",
  "name": { "$t": "plugin.name" },
  "version": "1.0.0",
  "minAppVersion": "0.3.6",
  "description": { "$t": "plugin.description" },
  "author": "Your Name",
  "i18n": {
    "defaultLocale": "en-US",
    "resources": {
      "en-US": "locales/en-US.json",
      "zh-CN": "locales/zh-CN.json"
    }
  }
}
```

`locales/en-US.json`：

```json
{
  "plugin": {
    "name": "Clock",
    "description": "Read the current time."
  },
  "settings": { "title": "Current time" }
}
```

`locales/zh-CN.json`：

```json
{
  "plugin": {
    "name": "时钟",
    "description": "读取当前时间。"
  },
  "settings": { "title": "当前时间" }
}
```

前端通过 `this.app.i18n.t('settings.title')` 读取文案，后端通过 `this.i18n.t('settings.title')` 读取。

### 音频采集

`manifest.json`：

```json
{ "permissions": ["device.audio.capture"] }
```

#### 文件录制与实时取帧

插件可以通过 `app.audio.startRecording()` 把完整采集写到插件自己的文件，同时按需读取最新采集帧。

```ts
const recording = await this.app.audio.startRecording({
  source: 'mixed',
  output: { microphone: 'recordings/mic.wav', system: 'recordings/system.wav' },
  signal: this.signal,
});
const frame = await recording.nextFrame();
const result = await recording.stop();
```

- `output` 为所选音源分别指定插件私有数据目录内的相对 WAV 路径。插件负责创建父目录以及管理文件命名、保留和删除。已存在的文件不会被覆盖。采集格式变化或达到 WAV 文件大小上限时，续写到以 `-2` 等后缀命名的同级文件。
- 支持 `microphone`、`system` 和 `mixed`。`mixed` 分开保存两路原音，实时帧通过 `frame.source` 区分音源。系统音频平台要求与分段录音相同。
- `nextFrame()` 只交付调用后新采到的帧，同时最多挂起一个取帧请求。没有请求时只写文件。取消单次读取使用传给 `nextFrame()` 的信号，录音继续。采集结束时读取返回 `null`。
- 帧的 `data` 是 `Uint8Array`，`format` 描述实际的编码、采样率、声道数、位深和布局。对于 `planar`，各声道按顺序连续存放，每个声道含 `frames` 个样本。用 `sample_offset` 检查同一音源的采样位置，用 `sequence` 查看跨音源的采集顺序。
- 用 `pause()` 和 `resume()` 控制采集。正常停止后 `stop()` 返回原音文件的绝对路径 `audio_files` 和 `duration_ms`。持续写入失败时，`audio_save_failed` 标记文件输出不完整，已写入且成功收尾的文件仍会返回，实时取帧可继续。宿主在录音信号取消或插件卸载时收尾文件。

#### 兼容分段录音

`capture.segment` 和 `capture.consume` 已弃用。新插件采用上面的文件录制与实时取帧接口。下面的旧调用继续支持已安装插件和已有的持久片段。

`src/service.ts`：

```ts
import { PluginService } from '@motus-ai/seed-sdk';

export default class AudioService extends PluginService {
  onload() {
    this.registerMethod('startRecording', async () => {
      return await this.app.invokeHost('seed.audio', {
        operation: 'capture.start',
        source: 'microphone',
      });
    });
    this.registerMethod('pauseRecording', async () => {
      return await this.app.invokeHost('seed.audio', {
        operation: 'capture.pause',
      });
    });
    this.registerMethod('stopRecording', async () => {
      return await this.app.invokeHost('seed.audio', {
        operation: 'capture.stop',
      });
    });
  }
}
```

| 参数 / 操作 | 说明 |
| --- | --- |
| `capture.start` 的 `source` | `microphone`（默认）、`system`、`mixed`；一次采集期间不更换音源 |
| `capture.pause` / `capture.resume` | 暂停 / 继续当前录音 |
| `capture.status` | 读取当前录音状态，包含音源 |
| `capture.segment` / `capture.stop` | 取得当前分段 / 停止录音 |
| `capture.consume` 的 `audio_session_id` | 读取分段音频，返回 `pcm_base64`、`duration_ms`、`sample_rate`、`channels` |
| `capture.sessions` | 返回当前插件的持久录音会话 |
| `capture.read` / `capture.ack` 的 `session_id`、`segment_id` | 读取 / 确认持久分段；读取结果还包含 `segment_id` |

- 音频格式为 PCM16、单声道、16 kHz
- `microphone` 支持 macOS、Windows 和 Linux
- `system` / `mixed` 支持 macOS 14.2+ 和 Windows
- 系统休眠会同步暂停采集，`capture.status` 返回 `state: paused`、`suspension_reason: system_sleep`；唤醒重建输入期间另有 `recovering: true`。此前正在录音的会话自动继续，用户主动暂停的会话保持暂停，停止或取消后不会恢复。
- 休眠恢复沿用同一 `session_id`、持久分段及已收到的采样，`duration_ms` 排除睡眠和重建输入的时间；`resumed_at` 是最近一次恢复成功的 Unix 毫秒时间，可用于客户端心跳宽限。
- 消费方应通过心跳／定时状态查询同步采集状态；`capture.status` 为原插件保留最近一次采集失败及原始 `error`，直到新会话开始或取消，不应把失败当成仍在录音。

### 测试后端方法

```ts
import assert from 'node:assert/strict';
import { mountPluginService } from '@motus-ai/seed-sdk/testing';
import ClockService from './src/service.js';

const context = await mountPluginService(ClockService, {
  project: new URL('./', import.meta.url),
});

try {
  const result = await context.service.call('now', {}) as { iso: string };
  assert.ok(Number.isFinite(Date.parse(result.iso)));
} finally {
  await context.dispose();
}
```

```bash
npm install --save-dev tsx
npx tsx clock.test.ts
```

### 构建和打包

```js
import { buildPlugin, packPlugin } from '@motus-ai/seed-sdk/tools';

await buildPlugin({
  root: import.meta.dirname,
  service: 'src/service.ts',
});

const { packagePath, sha256, size } = await packPlugin({
  root: import.meta.dirname,
});
console.log({ packagePath, sha256, bytes: size });
```

### 自定义样式和资源

```js
import { buildPlugin } from '@motus-ai/seed-sdk/tools';

const result = await buildPlugin({
  root: import.meta.dirname,
  view: 'src/main.tsx',
  service: 'src/service.ts',
  styles: 'src/styles.css',
  resources: [
    { path: 'assets/logo.png', source: 'assets/logo.png' },
  ],
});

console.log(result.output);
console.log(result.manifest.id);
```

---

## 🔧 开发

需要 Node.js 24 或更新版本。SDK npm 包包含已经编译的开发工具，插件开发者不需要检出客户端源码或编译 SDK。在提供此功能的 Seed 客户端「插件设置」中开启「插件开发模式」后，安装版同样可以加载开发插件；开关默认关闭，关闭后恢复仍获授权的正式版本并保留数据。

CLI 会分别提示已同步、等待客户端、开发模式关闭、正在加载、加载成功或加载失败。加载成功只确认当前构建摘要对应的后端已就绪，仍需打开真实页面验证界面。旧版客户端没有此开关或状态回报时，不能把同步日志当作加载证据。支持该流程的客户端与更新 CLI 需要一起发布；本地源码实现不代表已经发布。

```bash
# 安装依赖
npm install

# 开发模式（监听文件变化）
npm run dev

# 构建
npm run build

# 打包
npm run pack
```

工具函数：

| 方法 | 参数 / 默认值 | 返回值 |
| --- | --- | --- |
| `readPluginCapabilities({ root?, entry? })` | `entry` 默认 `src/capabilities.ts` | `Promise<CapabilityDefinition[]>` |
| `collectPluginFiles({ root?, outdir?, variant? })` | `outdir` 默认 `dist` | `Promise<{ manifest: BuiltPluginManifest; entries: Map<string, Buffer>; targeted: boolean }>` |
| `packPlugin({ root?, outdir?, packages?, variant? })` | `outdir='dist'`，`packages='artifacts'` | `Promise<{ packagePath: string; sha256: string; size: number }>` |
| `publishDevelopmentPlugin({ root?, directory? })` | 同步已有 `dist`；`directory` 默认开发目录 | `Promise<{ id: string; directory: string; manifestDigest: string; ownership: { dev: number; ino: number } }>` |
| `developmentPluginDirectory()` | 根据当前系统和用户计算路径 | `string` |
| `developPlugin({ root?, directory?, log?, signal? })` | 构建、同步并持续监听；`log` 接收字符串 | `Promise<{ rebuild(): Promise<void>; stop(): Promise<void> }>` |

---

## 🎨 主题包开发（`kind: "theme"`）

Seed 支持与功能插件共用的 `.seedpkg` 分发机制来发布客户端主题包。主题包不包含 `main.js`、后台服务或系统权限，一个包可声明 **1–12 套款式**，每套款式支持 `modes: ["light"]`、`["dark"]` 或 `["light", "dark"]`，客户端、共享组件与工作台微应用会联动切换配色。

### `manifest.json` 示例

```json
{
  "id": "com.example.theme.studio",
  "version": "1.0.0",
  "minAppVersion": "0.3.30",
  "kind": "theme",
  "name": { "$t": "manifest.name" },
  "description": { "$t": "manifest.description" },
  "author": "Example",
  "icon": "assets/icon.svg",
  "i18n": {
    "defaultLocale": "en-US",
    "resources": {
      "en-US": "locales/en-US.json",
      "zh-CN": "locales/zh-CN.json"
    }
  },
  "themes": [
    {
      "id": "warm-paper",
      "name": { "$t": "themes.warmPaper" },
      "modes": ["light", "dark"],
      "style": "themes/warm-paper.css",
      "preview": {
        "light": ["#f8f5ef", "#ffffff", "#c26d3a"],
        "dark": ["#1c1917", "#262220", "#e39464"]
      }
    }
  ]
}
```

### 构建与打包（`buildTheme` / `buildPlugin`）

```js
import { buildTheme } from '@motus-ai/seed-sdk/tools';

await buildTheme({
  root: import.meta.dirname,
  resources: [
    { path: 'assets/icon.svg', source: 'assets/icon.svg' },
    { path: 'README.md', source: 'README.md' },
    { path: 'README.zh-CN.md', source: 'README.zh-CN.md' },
  ],
});
```

- 主题源码中的本地相对 `@import` 会在构建期自动内联到对应的款式 CSS 中；打包后禁止残留 `@import`、`http(s)://` 外链 `url(...)`、`expression()` 等不安全语法。
- 若主题 CSS 引用本地字体或背景图片，请将资产文件纳入 `resources` 并使用相对路径引用（`url("../assets/...")`）。
- 单份 CSS 限制 `1 MB`，包内全部 CSS 总计限制 `4 MB`；开发实时热重载同样使用 `npx seed-plugin dev`。
- 每套主题款式可通过可选字段 `scope` 指定作用范围：`app`（默认，全局客户端外壳 + 工作台默认继承色板）或 `workbench`（仅注入工作台微应用沙盒，并可附带结构化 `workbench` 外观字段：`surface` / `density` / `radius` / `accentStyle` / `typography` / `chartColors`）。
- 工作台选用的插件主题（`{ kind: "plugin", pluginId, themeId }`）会自动记录在工作台 `meta.json` 的可选 `theme` 字段中，随 `.seedapp` 导入导出与云端分享/Fork 流转；不会把主题插件或 CSS 打包进工作台，接收方已安装对应主题插件时自动生效，未安装时自动回退跟随客户端默认主题。

### 公开稳定 Theme Token

请在 `:root`（或 `:root[data-theme='light']`）与 `:root[data-theme='dark']` 下覆盖以下公开变量（并同步设置 `color-scheme: light` / `dark`）：

- **外壳与表面**：`--seed-shell-bg`、`--seed-canvas-bg`、`--seed-canvas-border`、`--seed-canvas-shadow`、`--background`、`--foreground`、`--card`、`--card-foreground`、`--popover`、`--popover-foreground`、`--sidebar`、`--sidebar-foreground`、`--sidebar-item-active`、`--main-surface-primary`、`--main-surface-secondary`、`--main-surface-tertiary`、`--main-surface-hover`
- **交互与语义色**：`--primary`、`--primary-foreground`、`--secondary`、`--secondary-foreground`、`--muted`、`--muted-foreground`、`--accent`、`--accent-foreground`、`--border`、`--input`、`--ring`、`--seed-accent`、`--seed-accent-strong`、`--seed-accent-hover`、`--seed-accent-foreground`、`--seed-accent-soft`、`--seed-info`、`--seed-success`、`--seed-warning`、`--seed-danger`、`--destructive`
- **字体、圆角与细节**：`--app-font-sans`、`--app-font-display`、`--radius`、`--overlay-border`、`--overlay-shadow`、`--color-scrollbar-idle`、`--color-scrollbar`、`--color-scrollbar-hover`、`--surface-highlight`

---

## 🖥️ 工作台微应用开发（`.seedapp`）

通过 `@motus-ai/seed-sdk` 自带的 `seed-workbench` CLI 与 `@motus-ai/seed-sdk/workbench/tools`，开发者或外部 AI Agent（如 Codex、WorkBuddy 等）可以在本地按统一规范创建、校验并打包可导入 Seed 客户端的 `.seedapp` 工作台微应用。

### `seed-workbench` CLI 快速上手

```bash
# 1. 在当前目录初始化工作台工作区（生成 AGENTS.md 与 _runtime/ 只读契约）
npx seed-workbench init

# 2. 从模板创建微应用
#    可用模板: data-dashboard | crud-table | split-workspace | blank（默认 data-dashboard）
npx seed-workbench create my-app "设备巡检看板" data-dashboard

# 3. （可选）导入企业数据集目录清单，同步到 _runtime/data-catalog.md
npx seed-workbench pull-catalog ./data-catalog.json

# 4. 校验微应用（Schema、允许的导入边界、TypeScript 类型检查与前后端编译隔离；含 apps/<appId>/functions/**/*.ts）
npx seed-workbench verify my-app

# 5. 校验并打包为可导入 Seed 客户端的 .seedapp 文件（客户端导出会自动携带 functions/<slug>/、私有业务表 collections/<slug>.json 与预编译 .seedapp-bundle.json）
npx seed-workbench pack my-app ./dist/my-app.seedapp
```

> 也可以在安装 `@motus-ai/seed-sdk` 后直接在工程 `package.json` 的 `scripts` 中使用 `seed-workbench ...`。

### 面向 Codex / WorkBuddy 等外部 AI Agent 的标准开发规范

1. 在目标目录先运行 `npx seed-workbench init`（或 `create <appId>`）；若在连接本机 Seed 客户端时通过内置 MCP 开发，先调用 `seed_workbench_open_workspace` 自动水合 `.staging/<appId>`（含云端缺失的 `functions/<slug>/`）并生成 `_runtime/tsconfig.workbench.json`。
2. 初始化后会自动生成工作区根文档 `AGENTS.md` 与 `_runtime/` 目录（包含 `workbench-react.d.ts`、`workbench-sdk.d.ts`、`workbench-ui.d.ts`、`ui-catalog.md`、`data-catalog.md`）。**请先完整阅读 `AGENTS.md` 和 `_runtime/` 契约再修改代码**。
3. **沙箱导入约束**：
   - 前端微应用代码（`apps/<appId>/*.tsx`、`components/*.tsx`）运行在受控浏览器沙箱中，应从预置模块导入：
     - 统一数据与运行能力：`@workbench/sdk`（`useItems`、`useItemMutation`、`useFunction`、`useFileUpload`、`useAsset`、`previewAsset`、`useCurrentUser`、`getCurrentUser`、`useOrgDirectory`、`getOrgDirectory`、`useModels`、`listModels`、`useWorkbenchAI`、`useVoiceInput`、`useAudioTranscription`、`useBrowserPlaybook`、`useSeedCapability`、`useLocalPref`、`edge`、`useWorkbenchCopilot`、`useWorkbenchContext`、`useWorkbenchAction`、`quoteToCopilot`、`clearCopilotQuotes`、`openWorkbenchCopilot`、`navigateApp`、`openAssistant`、`useWorkbenchBadge`、`setWorkbenchBadge`、`clearWorkbenchBadge`、`toast`、`getLocale`、`onLocaleChange`、`useLocale`）
     - 界面组件与图表：`@workbench/ui`（`WorkbenchPage`、`PageHeader`、`Button`、`Input`、`Select`、`Checkbox`、`Combobox`、`ModelPicker`、`MemberPicker`、`DatePicker`、`DataTable`、`Pagination`、`Dialog`、`AlertDialog`、`BarChart`、`LineChart`、`PieChart`、`StatusBadge`、`AssetPreview`、`CopilotQuoteButton` 等）
     - 其他预置库：`react`、`react-dom`、`lucide-react`、`zod`、`i18next`、`react-i18next`
     - **禁止**在前端使用已废弃的旧钩子（`useTableQuery`、`useTableMutation`、`useDatasetQuery`、`useCloudCollection`、`useKvState`），也禁止直接 `import` `functions/` 下文件、导入 `@motus-ai/seed-sdk`、`node:*` 或 Node 原生包。
   - **服务端云函数（按需存在）**：`apps/<appId>/functions/<slug>/`（含 `index.ts`、子模块与可选 `function.json`）使用 `defineEdgeExtension`（导入自 `@motus-ai/edge-function-sdk`，在 Edge Worker+VM 隔离沙箱内执行 `endpoints` / `hooks` / `schedules`）；会被 `verifyWorkbenchApp` 统一做 TypeScript 严格检查，但**排除出**浏览器前端 Bundle 与 Tailwind CSS 扫描，前端统一通过 `useFunction(functionKey, action?)` 或 `edge.functions.invoke(...)` 调用。平台默认授予弹性算力（`300s` 超时 / `512 MB` 堆内存 / `10,000` 次数据调用）与默认开放的企业通知（`ctx.notify`）、组织通讯录（`ctx.directory`）、侧边栏角标推送（`ctx.badge`）；在 Edge 管理台为云函数开启「允许调用组织 AI（`ctx.ai`）」权限后，还可直接调用 `ctx.ai.embed` / `ctx.ai.rerank` / `ctx.ai.generateText` / `ctx.ai.generateObject`（无需配置模型 API Key 或出网白名单，按调用人统一记入组织 AI 用量）；外部 HTTP 请求（`ctx.http.fetch`）统一受 Edge 管理台「云函数 → 出网白名单」企业全局域名白名单管控（支持精确域名、`host:port` 与 `*.domain.com`，自动拦截云元数据地址）。
4. 每次改动后运行 `npx seed-workbench verify <appId>`，确认退出码为 `0` 后再运行 `npx seed-workbench pack <appId>`（`packWorkbenchApp` 支持通过 `extraFiles` 合并云端水合的 `functions/<slug>/` 云函数及 `collections/<slug>.json` 私有表结构且本地文件优先，支持通过 `overrideFiles` 在不改写磁盘的情况下覆盖归档文件例如导出时同步 `meta.json` 中的 `theme` 主题绑定，并支持通过 `prebuiltBundle` 附带绑定 `sourceTreeHash` 的 `.seedapp-bundle.json` 供离线零外网复用）。生成 `.seedapp` 后直接在 Seed 客户端「工作台 → 导入 `.seedapp`」或拖入侧边栏即可加载：`inspectSeedAppArchive` 支持透传系统代理 `fetchImpl` 并提取 `bundledCollections`，客户端导入弹窗会自动预检企业数据集可用性（`datasetStatuses`）与同组织冲突（默认另存为新副本，支持覆盖更新自有工作台，禁止覆盖他人分享的只读工作台），并在联网时自动建表/增量同步私有表结构、将硬编码的源工作台 `wb_<short8>.<slug>` 重写为可移植短名、清洗跨组织失效的 `datasetProviders`、还原 `meta.json.theme`（未安装对应主题插件时静默回退跟随客户端默认主题）以及同步 `functions/<slug>/` 到 Edge；云端发布/分享与 Fork 同样通过 `meta.json.theme` 同步主题绑定。

### 工作台侧边栏图标角标（前端 `@workbench/sdk` + 服务端 `ctx.badge`）

工作台可通过前端 `@workbench/sdk`（打开或后台保活时实时更新）或 Edge 云函数 `ctx.badge`（**无需打开工作台或开启后台运行**，通过服务端定时任务 / 数据钩子直推）在 Seed 客户端侧边栏图标右上角展示持久未读提示，避免用户切换工作台、关闭页签或离开电脑时错过瞬时 `toast`：

```tsx
import { useWorkbenchBadge, setWorkbenchBadge, clearWorkbenchBadge } from '@workbench/sdk';

// 1. 声明式绑定 React 状态（前端主动传 0/null 或 clearWorkbenchBadge 才会清除）
useWorkbenchBadge(unreadCount, { autoClearOnFocus: true });

// 2. 命令式设置数字 / 纯圆点 / 警示色
setWorkbenchBadge(12); // 显示 "9+"（默认蓝色）
setWorkbenchBadge({ dot: true, tone: 'warning' });
setWorkbenchBadge({ count: 3, tone: 'danger', autoClearOnFocus: true });
clearWorkbenchBadge();
```

若工作台平时关闭且未开启「后台运行」，推荐在 Edge 云函数的 `schedules` 或 `hooks` 中调用 `ctx.badge.set` / `ctx.badge.clear`，服务端会持久化角标并通过 `/api/v1/realtime/ws` 实时推送给有权限的在线客户端（离线期间的变更也会在下次上线时全量同步）：

```ts
import { defineEdgeExtension } from '@motus-ai/edge-function-sdk';

export default defineEdgeExtension({
  schedules: {
    check_overdue_approvals: {
      cron: '*/15 * * * *',
      description: '每 15 分钟统计超时未审批单据并推送侧边栏角标',
      handler: async (ctx) => {
        const pending = await ctx.items.queryAll('approvals', {
          filters: [{ field: 'status', op: 'eq', value: 'pending' }],
        });
        if (pending.length > 0) {
          // 省略 userIds 时广播给全部有权限查看该工作台的成员；工作台级云函数自动绑定所属 workbenchId
          await ctx.badge.set({
            count: pending.length,
            tone: 'danger',
            autoClearOnFocus: true,
          });
        } else {
          await ctx.badge.clear();
        }
        return { pending: pending.length };
      },
    },
  },
  hooks: [
    {
      name: 'notify_assignee_badge',
      collection: 'approvals',
      events: ['afterCreate'],
      handler: async (ctx) => {
        const assigneeId = String(ctx.trigger.item?.assignee_user_id ?? '');
        if (assigneeId) {
          // 定向仅推给指定 Edge 用户 ID，其余成员不受影响
          await ctx.badge.set({ dot: true, tone: 'warning', autoClearOnFocus: true, userIds: [assigneeId] });
        }
      },
    },
  ],
});
```

- **数字与圆点**：支持 `0..999`（服务端最高支持 `9999`），超过 `9` 在客户端展示为 `9+`；传入 `0`、负数、`null` 或 `undefined`（未设 `dot: true`）即清除角标。同时传入大于 `0` 的 `count` 与 `dot: true` 时优先显示数字。
- **色调（`tone`）**：支持 `'info'`（蓝色，默认）、`'warning'`（琥珀色）与 `'danger'`（红色）。
- **持久化与清除语义**：客户端会按当前组织维度持久化最后一次角标状态——**切换工作台或卸载微应用（即使未开启后台运行）都会保留现有角标**，仅在删除工作台、主动调用 `clearWorkbenchBadge()` / `ctx.badge.clear()` 或传 `0` 时清除；设 `autoClearOnFocus: true` 时，用户点开/聚焦该工作台后会自动清零（云端来源的角标还会同步写回服务端，仅清除当前用户已读状态而不影响其他成员）。
- **作用域隔离**：工作台级（`scope: 'workbench'`）云函数默认作用于所属工作台且禁止指定其他 `workbenchId`；组织级（`scope: 'org'`）云函数可通过 `workbenchId` 指定目标工作台。
- **文件夹折叠与 Web 端降级**：工作台所在文件夹折叠时，客户端自动汇总子项角标数量（上限 `9+`）并按 `danger > warning > info` 取最高优先级色调；在 Edge Web 播放器（无侧边栏）中自动映射为浏览器标签页标题提示（`(N) 标题` / `● 标题`）。

### 自定义工作台专属业务助手（`useWorkbenchCopilot` 与 `presentation` 结构化卡片）

工作台**禁止自行渲染右栏或悬浮聊天气泡**。通过 `@workbench/sdk` 的 `useWorkbenchCopilot`、`useWorkbenchContext` 与 `useWorkbenchAction`，可直接把宿主原生业务助手（悬浮球 / 右侧停靠栏）升级为当前工作台的专属领域助理，并在工具执行后内嵌渲染指标变化芯片与零延迟快捷操作按钮：

```tsx
import { useWorkbenchAction, useWorkbenchContext, useWorkbenchCopilot } from '@workbench/sdk';

// 1. 声明专属 Copilot 身份、领域规则（上限 8,000 字）与常用业务指令芯片
useWorkbenchCopilot({
  name: '排产策略助理',
  icon: 'sparkles', // 支持常用 Lucide kebab-case 图标名
  badge: '约束联审',
  placeholder: '输入排产调整要求，如“先消设备冲突，重点客户不动”…',
  instructions: [
    rulesMarkdown,
    '回复必须使用通俗中文业务语言；严禁在回复中输出内部动作名、英文策略枚举或参数字段名。',
  ].join('\n\n'),
  // starterPrompts.prompt 必须写真实业务用户口语，不要写动作名或技术参数
  starterPrompts: [
    { label: '优先消硬冲突', prompt: '先把当前的设备与模具硬冲突消掉，急单尽量不动。' },
    { label: '缺料单顺延重排', prompt: '把缺料订单顺延到预计到料日，重点客户保持原排期。' },
  ],
});

// 2. 暴露当前实时画面状态（供助手判断与引用）
useWorkbenchContext('schedule_state', {
  totalOrders: audit.totalOrders,
  hardConflicts: audit.hardConflicts,
  changedCount: audit.changedCount,
});

// 3. 注册动作，并通过可选 presentation 返回内嵌 Delta 卡片与直连按钮
useWorkbenchAction<{ protectCustomers?: string[] }>({
  name: 'schedule.resolve_conflicts',
  description: '自动消除当前排产中的设备与模具硬冲突并返回指标对比',
  parameters: {
    type: 'object',
    properties: { protectCustomers: { type: 'array', items: { type: 'string' } } },
  },
  handler: (args) => {
    const result = runConflictSolver(args.protectCustomers);
    return {
      ok: true,
      summary: `已消除设备与模具硬冲突，调整 ${result.changed} 条排程。`,
      presentation: {
        title: '设备与模具硬冲突消除', // 使用面向用户的业务中文标题
        summary: `累计变更 ${result.changed} 条排程 · 硬门禁已通过`,
        metrics: [
          { label: '设备硬冲突', before: result.beforeEquip, after: result.afterEquip, polarity: 'lower-is-better' },
          { label: '换线次数', before: result.beforeSwap, after: result.afterSwap, polarity: 'lower-is-better' },
        ],
        actions: [
          { label: '高亮查看变更', action: 'schedule.filter_changed', variant: 'secondary' },
          { label: '撤回本轮', action: 'schedule.undo', variant: 'secondary' },
          { label: '去审核提交', action: 'schedule.open_review', variant: 'primary' },
        ],
      },
    };
  },
});
```

- **设计准则**：
  - `starterPrompts` 芯片的 `prompt` 与 `presentation.title` 应使用终端用户可读的纯业务语言，避免包含内部动作 ID、函数名或英文枚举值。
  - `metrics` 的 `polarity` 支持 `'lower-is-better'`（下降变绿、上升变红）、`'higher-is-better'` 与 `'neutral'`。
  - `actions` 点击后不经过 LLM 往返，直接零延迟触发对应已注册的 `useWorkbenchAction`（支持 `'primary' | 'secondary' | 'destructive'` 样式）。

#### 向业务助手一键引用业务对象（`quoteToCopilot` 与 `<CopilotQuoteButton />`）

宿主将构建态画布圈选与运行态业务对象绑定统一为一套「引用」机制。工作台无需自行弹窗或复制文本，可在表格行、异常卡片或图表节点直接调用 `@workbench/sdk` 的 `quoteToCopilot`（或直接使用 `@workbench/ui` 的 `<CopilotQuoteButton />`）将精准结构化业务对象推入宿主原生业务助手的引用托盘，自动展开右下角业务助手并聚焦输入框：

```tsx
import { quoteToCopilot, clearCopilotQuotes, openWorkbenchCopilot } from '@workbench/sdk';
import { CopilotQuoteButton } from '@workbench/ui';

// 1. 声明式行级引用按钮（自带 Sparkles 图标、Tooltip 与 stopPropagation）
<CopilotQuoteButton
  reference={{
    id: `sku:${row.skuCode}`,
    kind: 'SKU',
    label: row.productName,
    summary: `现货 ${row.stock} 件 · 周转 ${row.turnoverDays} 天`,
    data: row,
  }}
/>

// 2. 命令式引用单条或多条对象（同 id 自动去重更新，默认累加最多 12 条，支持预填 prompt 或 autoSend）
await quoteToCopilot(
  {
    id: `po:${order.id}`,
    kind: '采购单',
    label: `${order.code} · ${order.supplierName}`,
    summary: `金额 ¥${order.amount} · 状态：${order.statusLabel}`,
    data: order,
  },
  {
    prompt: '帮我核对这张采购单的交期风险与替代供应商',
    autoSend: false, // 设为 true 时直接发送
    replace: false,  // 设为 true 时替换已有引用
  },
);

// 3. 清理全部或指定引用，或仅展开业务助手
await clearCopilotQuotes();
await openWorkbenchCopilot({ prompt: '汇总今日待处理异常' });
```

- **统一引用体验**：通过 `quoteToCopilot` 推送的业务对象与用户在业务助手输入框点击「圈选页面内容引用」手动圈选的图表/区域共享同一套引用托盘（`N 条引用 ×` 胶囊、悬停预览卡、逐条移除）和聊天气泡回显，允许混合引用多条对象与画布区块后一次提问。
- **安全与大小边界**：单条 `data` 经宿主安全 JSON 序列化并在超出 16,000 字符时自动截断保护；同 `id` 重复点击自动覆盖更新，总引用数上限 12 条。

### 工作台统一附件预览（`previewAsset` 与 `<AssetPreview />`）

工作台微应用运行在无 `allow-same-origin` 的隔离沙箱内，浏览器内置 PDF 插件会拦截 `<iframe src="blob:null/..." />` 导致白屏；同时微应用也不应各自打包 `pdfjs-dist`、`xlsx` 或 `docx-preview` 等重型解析库。平台为此提供**离线内置、引擎按需分块加载、Seed 桌面端与 Edge Web 播放器同构一致**的统一附件预览体系：

- **命令式全屏画廊弹窗**：`@workbench/sdk` 的 `previewAsset(input, options?)`（由宿主原生窗体承载，支持多附件切换、详情抽屉、禁止下载与审批回调）。
- **页面内嵌容器组件**：`@workbench/ui` 的 `<AssetPreview source={...} />`（支持双栏/表单常驻预览、窄栏自动双行工具栏与一键全屏放大进 `previewAsset`）。
- **禁止模式**：严禁再使用 `<iframe src={blobUrl} />` 预览 PDF，也不要为纯预览目的自行安装 `pdfjs-dist` / `xlsx` / `docx-preview`。

#### 支持格式与核心能力

| 格式类别 | 识别后缀 / MIME 示例 | 内置渲染能力 |
| --- | --- | --- |
| PDF 文档 | `.pdf` / `application/pdf` | HiDPI Canvas 懒渲染、页码跳转、缩放、适宽自适应（零横向溢出）、90° 旋转、内置 CJK CMap |
| Word 文档 | `.docx`（旧 `.doc` 降级下载卡片） | `docx-preview` 分页还原、容器窄化自动缩放居中、零横向滚动条与尾端留白 |
| 电子表格 | `.xlsx` / `.xls` / `.xlsm` / `.xlsb` / `.ods` / `.csv` / `.tsv` | 多工作表 Tab 切换、合并单元格、单元格关键字过滤、400 行渐进加载、UTF-8 / GB18030 智能解码 |
| 图片 | `.png` / `.jpg` / `.jpeg` / `.webp` / `.gif` / `.svg` / `.bmp` / `.avif` | 滚轮缩放、抓手拖拽平移、`1:1` / 适应画布、90° 旋转、棋盘格底纹 |
| 音视频 | `.mp3` / `.wav` / `.m4a` / `.mp4` / `.webm` / `.mov` | 原生播放器；设 `allowDownload: false` 时自动启用 `nodownload` 与右键禁令 |
| 文档与代码 | `.md` / `.json` / 代码后缀 / `.txt` / `.log` | 安全纯 React Markdown 渲染（无 `dangerouslySetInnerHTML`）、JSON 自动格式化、行号与自动换行切换、受控复制 |
| 水印与详情抽屉 | 全格式通用 | 分表面自适应水印（PDF/DOCX 白纸固定深色墨迹在暗黑模式清晰可见；图片带浅色描边；表格/文本跟随前景色），详情抽屉展示双语友好格式名及原始 MIME 悬停提示 |

#### 示例 1：宿主全屏弹窗 + 多附件画廊 + 审批动作回写（`previewAsset`）

支持同时传入三种来源（Edge 托管文件 `{ kind: 'file', fileId }`、只读企业数据集附件 `{ kind: 'dataset', datasetId, recordId, field }`、内存二进制 `{ kind: 'blob', blob, filename, mimeType }`）：

```tsx
import { previewAsset, toast } from '@workbench/sdk';

async function openApprovalGallery(
  fileId: string,
  datasetRowId: string,
  generatedXlsxBytes: Uint8Array,
  onApprove: (itemId: string) => Promise<void>,
  onReject: (itemId: string) => Promise<void>,
) {
  const handle = await previewAsset(
    [
      {
        kind: 'file',
        fileId,
        id: 'att-1',
        filename: '保密协议.pdf',
        title: '保密协议.pdf',
        subtitle: 'AGR-2026-0418 · 法务部',
        badges: [{ label: '待审批', tone: 'warning' }],
        metadata: [
          { label: '单号', value: 'AGR-2026-0418' },
          { label: '提交人', value: '林予安' },
        ],
        initialPage: 1,
      },
      {
        kind: 'dataset',
        datasetId: 'supplier_certificates',
        recordId: datasetRowId,
        field: 'license_attachment',
        filename: '供应商准入说明.docx',
        badges: [{ label: '企业数据集', tone: 'info' }],
      },
      {
        kind: 'blob',
        blob: generatedXlsxBytes,
        filename: '项目报价单.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        initialSheet: '报价总览',
      },
    ],
    {
      initialIndex: 0,
      allowDownload: false, // 隐藏下载/复制按钮，仅允许在线审阅
      watermark: '内部审阅 · 严禁外传',
      actions: [
        { id: 'approve', label: '审批通过', variant: 'primary' },
        { id: 'reject', label: '退回修改', variant: 'secondary' },
      ],
      onAction: async (actionId, ctx) => {
        const targetId = String(ctx.item.id ?? ctx.index);
        if (actionId === 'approve') {
          await onApprove(targetId);
          toast.success(`${ctx.item.filename ?? '当前附件'} 已通过`);
          await ctx.close(); // 主动关闭不会触发错误提示
          return;
        }
        if (actionId === 'reject') {
          await onReject(targetId);
          if (ctx.index < 2) {
            await ctx.setIndex(ctx.index + 1); // 跳转到下一份继续审阅
          } else {
            await ctx.close();
          }
        }
      },
      onIndexChange: (nextIndex) => {
        console.log('switched to attachment index:', nextIndex);
      },
    },
  );

  // 可通过 handle.setIndex(1) / handle.close() 从外部控制，或等待弹窗关闭
  await handle.closed;
}
```

#### 示例 2：分栏常驻内嵌预览 + 一键全屏放大（`<AssetPreview />`）

当容器宽度低于 `840px`（如双栏右侧或编辑态分栏）时，`<AssetPreview />` 顶部自动切换为双行紧凑工具栏；点击右上角放大按钮可无缝在 `previewAsset` 全屏窗中打开同一份附件与操作按钮：

```tsx
import { useState } from 'react';
import {
  AssetPreview,
  SplitExplorer,
  SplitExplorerItem,
  SplitExplorerMain,
  SplitExplorerSidebar,
  StatusBadge,
} from '@workbench/ui';
import { toast, type PreviewAssetInput } from '@workbench/sdk';

type DocRow = {
  id: string;
  filename: string;
  code: string;
  owner: string;
  status: 'pending' | 'approved';
  source: PreviewAssetInput;
};

export function AttachmentSplitReviewer({ initialRows }: { initialRows: DocRow[] }) {
  const [rows, setRows] = useState(initialRows);
  const [selectedId, setSelectedId] = useState(rows[0]?.id ?? '');
  const active = rows.find((r) => r.id === selectedId) ?? rows[0];

  const markApproved = async (id: string) => {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, status: 'approved' } : r)));
    toast.success('已完成审阅确认');
  };

  return (
    <SplitExplorer sidebarWidth="296px">
      <SplitExplorerSidebar>
        {rows.map((row) => (
          <SplitExplorerItem
            key={row.id}
            active={row.id === active?.id}
            onClick={() => setSelectedId(row.id)}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="truncate font-medium">{row.filename}</span>
              <StatusBadge status={row.status === 'approved' ? 'success' : 'pending'} />
            </div>
            <div className="text-xs text-muted-foreground">
              {row.code} · {row.owner}
            </div>
          </SplitExplorerItem>
        ))}
      </SplitExplorerSidebar>

      <SplitExplorerMain>
        {active && (
          <AssetPreview
            source={active.source}
            title={active.filename}
            subtitle={`${active.code} · ${active.owner}`}
            badges={[
              {
                label: active.status === 'approved' ? '已通过' : '待审批',
                tone: active.status === 'approved' ? 'success' : 'warning',
              },
            ]}
            metadata={[
              { label: '单号', value: active.code },
              { label: '提交人', value: active.owner },
            ]}
            allowDownload={false}
            watermark="内部审阅"
            actions={[
              {
                id: 'approve',
                label: '审批通过',
                variant: 'primary',
                disabled: active.status === 'approved',
              },
            ]}
            onAction={async (actionId) => {
              if (actionId === 'approve') await markApproved(active.id);
            }}
            showExpandButton
            height={520}
          />
        )}
      </SplitExplorerMain>
    </SplitExplorer>
  );
}
```

#### 示例 3：文件上传后即时预览与 `useAsset` 使用边界

- **`useFileUpload` 上传后直接预览**：上传返回的 `{ fileId, filename, mimeType }` 可直接构造成 `{ kind: 'file', fileId, filename, mimeType }` 传给 `previewAsset` 或 `<AssetPreview />`；若上传前需要先预览本地选中的 `File`，可直接传 `{ kind: 'blob', blob: file, filename: file.name, mimeType: file.type }`。
- **`useAsset` 的定位**：仅用于小图缩略图（`<img src={url} />`）、下载按钮或需要自行解析二进制内容的特殊场景；文档/表格/音视频阅读一律优先使用 `previewAsset` 与 `<AssetPreview />`。
- **限制与规范**：单次画廊最多 `100` 个条目（`PREVIEW_ASSET_MAX_ITEMS`），单个内存 `blob` 最大 `50 MB`（`PREVIEW_ASSET_MAX_BLOB_BYTES`）；每个条目最多 `12` 个徽章、`40` 条详情字段与 `8` 个动作按钮；重复调用 `previewAsset` 会平滑替换为最新会话。

### 工作台获取当前登录用户（`useCurrentUser` 与 `getCurrentUser`）

工作台微应用在 **Seed 桌面客户端**与 **Edge Web Player** 中可使用同一套 API 读取当前登录用户的公开身份信息（绝不包含邮箱、令牌或会话凭据）：

- **企业 Edge 模式 / Edge Web Player**：返回 `source: 'edge'`，`id` 为权威 Edge 员工 ID（可直接与业务表 `user_ref` 字段匹配过滤），并携带 `username`、`role`、`department` 与 `organization`。
- **个人模式**：返回 `source: 'seed'`，携带 Seed 账号 `id`、`displayName`、`username`、`avatarUrl` 及当前 `organization`（若已切换组织）。
- **匿名公开分享链接 / 未登录态**：返回 `null`。

```tsx
import { useCurrentUser, useItemMutation, useItems } from '@workbench/sdk';

type TaskRow = { id: string; title: string; assignee_id: string; requester_name: string };

export function MyTasksView() {
  const { user, loading, refresh } = useCurrentUser();
  const { rows } = useItems<TaskRow>(
    'tasks',
    user ? { filters: [{ field: 'assignee_id', op: 'eq', value: user.id }] } : undefined,
  );
  const { create } = useItemMutation<TaskRow>('tasks');

  if (loading) return <div>加载中…</div>;

  async function submitTask(title: string) {
    await create({
      title,
      assignee_id: user?.id ?? '',
      requester_name: user?.displayName ?? '匿名访客',
    });
  }

  return (
    <div>
      <div>{user ? `${user.displayName}${user.department ? ` · ${user.department}` : ''}` : '访客只读视图'}</div>
      <button onClick={() => void refresh()}>刷新身份</button>
      <button onClick={() => void submitTask('巡检工单')}>新建我的任务（{rows.length}）</button>
    </div>
  );
}
```

> 安全边界：前端返回的 `user` 仅用于界面展示、默认筛选与表单预填；写入数据库或执行敏感操作时，真实操作者与权限校验必须由 Edge 权限策略或云函数从服务端令牌权威解析，禁止信任前端提交的 `user.id`。

### 组织通讯录与成员选择（`useOrgDirectory` / `<MemberPicker />` / `ctx.directory`）

面向企业任务指派、审批流、抄送与部门定时通知场景，SDK 提供前端数据钩子、统一选人组件与云函数服务端查询三层完整闭环（均只返回 `{ id, username, displayName, department, role }` 等公开字段，不含邮箱、手机号或凭据；个人模式与匿名公开链接返回 `null`）：

#### 前端：`<MemberPicker />` 与 `useOrgDirectory()`

```tsx
import { useState } from 'react';
import { useOrgDirectory } from '@workbench/sdk';
import { MemberPicker } from '@workbench/ui';

export function AssignForm() {
  const { members } = useOrgDirectory();
  const [assigneeId, setAssigneeId] = useState('');
  const [ccIds, setCcIds] = useState<string[]>([]);

  const assigneeName = members.find((m) => m.id === assigneeId)?.displayName ?? assigneeId;

  return (
    <div className="space-y-3">
      <MemberPicker value={assigneeId} onValueChange={(id) => setAssigneeId(id)} />
      <MemberPicker multiple department="制造中心" value={ccIds} onValueChange={(ids) => setCcIds(ids)} />
      <div>当前负责人：{assigneeName || '未指派'}</div>
    </div>
  );
}
```

#### 服务端云函数：`ctx.directory`

```ts
import { defineEdgeExtension } from '@motus-ai/edge-function-sdk';

export default defineEdgeExtension({
  endpoints: {
    async assign_to_dept(ctx, input: { department: string; title: string }) {
      const members = await ctx.directory.listByDepartment(input.department);
      if (members.length === 0) return { ok: false, notified: 0 };
      const userIds = members.map((m) => m.id);
      await ctx.badge.set({ count: 1, tone: 'info', autoClearOnFocus: true, userIds });
      return { ok: true, notified: userIds.length };
    },
  },
});
```

### 模型列表、多模态推理与向量化/重排（`useModels` / `<ModelPicker />` / `useWorkbenchAI`）

工作台微应用无需保存任何大模型 API Key 或配置外网出网白名单，即可复用当前账号（个人空间走 Seed Cloud 积分）或企业组织（企业空间走 Seed Edge 组织模型并按人民币计费，且绝不静默回退到公有云积分）统一授权的模型目录。

#### 1. 模型选择器与文本 / 看图推理（`<ModelPicker />` + `generateText` / `generateObject`）

```tsx
import { useState } from 'react';
import { useWorkbenchAI, type WorkbenchAIThinkingLevel } from '@workbench/sdk';
import { ModelPicker } from '@workbench/ui';

export function VisionExtractor({ file }: { file: File | null }) {
  const [modelId, setModelId] = useState('');
  const [thinking, setThinking] = useState('');
  const { generateText, generateObject, busy } = useWorkbenchAI();

  async function analyze() {
    if (!file) return;
    // 图片必须通过 images 数组传入（支持 File/Blob、Data URL 或 { mimeType, data }），严禁把 Base64 拼进 prompt
    const textRes = await generateText({
      prompt: '检查这张产品照片是否存在划痕或标签歪斜',
      images: [file],
      model: modelId || undefined,
      thinking: (thinking as WorkbenchAIThinkingLevel | '') || undefined,
    });
    const objRes = await generateObject<{ passed: boolean; defect: string }>({
      prompt: '按 Schema 输出外观质检结论',
      images: [file],
      jsonSchema: {
        type: 'object',
        required: ['passed', 'defect'],
        properties: { passed: { type: 'boolean' }, defect: { type: 'string' } },
      },
      model: modelId || undefined,
    });
    return { text: textRes.text, structured: objRes.object };
  }

  return (
    <ModelPicker
      requireVision
      value={modelId}
      thinkingValue={thinking}
      onSelectionChange={(id, level) => {
        setModelId(id);
        setThinking(level);
      }}
    />
  );
}
```

#### 2. 多模态向量化、以图搜图与跨模态重排（`listRetrievalModels` / `embed` / `rerank`）

`useWorkbenchAI()` 原生提供平台级向量化与重排原语，同时支持纯文本语义检索（如 `text-embedding-v4`、`BAAI/bge-m3`）与视觉/图文融合检索（如阿里云百炼 `qwen3-vl-embedding`、`qwen3-vl-rerank`）：

- **`listRetrievalModels()`**：返回 `{ embedding: { enabled, configured, default_model_id, supports_multimodal, models }, rerank: { ... } }`，可用于展示可用检索模型下拉或判断当前是否具备多模态能力；
- **`embed({ inputs, model?, dimensions?, instruct? })`**：单次支持最多 `32` 条输入；每条输入可为纯字符串，或 `{ text?, image?, fileId? }` 对象，其中 `image` 原生支持 `File` / `Blob`、`data:image/...;base64,...` Data URL 或公网 `https://` 图片地址，`fileId` 在企业 Edge 模式下直接由服务端按当前工作台权限读取托管图片（免 Base64 往返；个人模式禁止传 `fileId`）；省略 `model` 时自动根据是否含图路由到默认多模态或纯文本向量模型；
- **`rerank({ query, documents, model?, topN?, instruct? })`**：单次支持最多 `100` 条候选文档（`query` 与 `documents[]` 均支持纯文本或 `{ text?, image?, fileId? }`），返回按 `relevance_score` 降序排列的 `{ results: Array<{ index, relevance_score }>, model_id, usage }`。

```tsx
import { useWorkbenchAI } from '@workbench/sdk';

export function useVisualCatalogSearch() {
  const { listRetrievalModels, embed, rerank, busy } = useWorkbenchAI();

  async function searchByPhoto(queryPhoto: File, candidates: Array<{ id: string; desc: string; fileId: string }>) {
    // 1. 可选：查看当前账号/组织已配置的向量化与重排模型目录
    const catalog = await listRetrievalModels();
    if (!catalog.embedding.enabled) {
      throw new Error('当前空间尚未配置向量化模型');
    }

    // 2. 对待查照片做纯图向量化（省略 model 自动路由至默认多模态模型）
    const qVec = await embed({
      inputs: [{ image: queryPhoto }],
      dimensions: 1024,
    });

    // 3. 对召回的 Top-K 候选做跨模态精细重排（企业 Edge 模式可直接传 fileId）
    const ranked = await rerank({
      query: { image: queryPhoto, text: '匹配外观与口径最接近的同款型号' },
      documents: candidates.map((item) => ({ text: item.desc, fileId: item.fileId })),
      topN: 5,
    });

    return {
      queryEmbedding: qVec.embeddings[0]?.values ?? [],
      topMatches: ranked.results.map((hit) => ({
        ...candidates[hit.index]!,
        score: hit.relevance_score,
      })),
    };
  }

  return { searchByPhoto, busy };
}
```

> 批量建库建议：几十条以内的实时比对可在前端直接调用 `useWorkbenchAI().embed()` / `rerank()`；涉及数百上千条历史样本的后台定时索引、入库自动向量化或复杂多步检索流水线，推荐放入 Edge 云函数调用 `ctx.ai.embed` / `ctx.ai.rerank`（见下方服务端云函数示例）。

### 录音与语音转写（`useVoiceInput` / `useAudioTranscription` / `recording` 能力）

Seed 已将录音转写内置为 `builtin.recording`（能力 ID：`recording`），不再依赖独立的录音转写插件。个人账号自动走 Cloud 积分，企业账号自动走 Edge 并按人民币计费。

#### 实时麦克风听写：`useVoiceInput`

录音过程中会自动通过流式事件实时更新 `voice.transcript`（完整实时文本）、`voice.confirmedText`（已定稿句子）与 `voice.interimText`（识别中的半句），输入框无需隐藏或切换模态，可直接实时流式出字：

```tsx
import { useRef, useState } from 'react';
import { useVoiceInput } from '@workbench/sdk';

export function VoiceField() {
  const [value, setValue] = useState('');
  const baseDraftRef = useRef('');
  const voice = useVoiceInput();

  const displayValue =
    voice.isRecording || voice.isTranscribing
      ? [baseDraftRef.current, voice.transcript].filter(Boolean).join(baseDraftRef.current ? ' ' : '')
      : value;

  const toggle = async () => {
    if (voice.isRecording) {
      const res = await voice.stop();
      const merged = [baseDraftRef.current, res?.text?.trim() ?? voice.transcript]
        .filter(Boolean)
        .join(baseDraftRef.current ? ' ' : '');
      setValue(merged);
      baseDraftRef.current = merged;
    } else {
      baseDraftRef.current = value.trimEnd();
      await voice.start();
    }
  };

  return (
    <div className="space-y-2">
      <textarea
        value={displayValue}
        onChange={(e) => {
          setValue(e.target.value);
          baseDraftRef.current = e.target.value;
        }}
        placeholder="直接输入或点击右侧麦克风实时语音听写…"
      />
      <button onClick={() => void toggle()} disabled={voice.isTranscribing}>
        {voice.isRecording ? '停止语音输入' : voice.isTranscribing ? '正在收尾…' : '语音输入'}
      </button>
    </div>
  );
}
```

#### 音频文件 / Base64 转写：`useAudioTranscription`

```tsx
import { useAudioTranscription } from '@workbench/sdk';

const { transcribeFile, busy, error } = useAudioTranscription();
const result = await transcribeFile(file, { language: 'auto', saveToMeeting: true });
// result: { text, duration_ms, language, segments, meeting_id? }
```

#### 面聊录音控制：`recording` 能力

通过 `useSeedCapability().invoke('recording', method, args)` 或插件 `consumes` 声明可调用以下 10 个方法（均标记 `agent.tool: true`）：`status`、`start`、`pause`、`resume`、`stop`、`cancel`、`switch_source`、`list`、`get`、`transcribe_audio`。

### 内置代劳浏览器与 YAML 剧本采集（`browser` 能力与 `playbooks/<slug>.yaml`）

Seed 客户端内置 `builtin.browser`（能力 ID：`browser`，版本 `1`，`exposure: 'plugin'`），让**官方/社区插件**和**工作台微应用**都能直接复用宿主「代劳」内置浏览器进行后台网页采集，无需自行打包几百 MB 的 Chromium / Playwright 内核，天然共享用户在代劳中持久化的网站登录态与人机接管体验。

#### 1. 插件自带 YAML 剧本驱动「代劳」采数示例

1. 在插件 `manifest.json` 中声明消费 `browser` 能力（可同时组合 `enterprise_storage` 将采回的数据落表给工作台使用）：

```json
{
  "consumes": [
    {
      "capability": "browser",
      "methods": ["list_playbooks", "run_playbook"]
    }
  ]
}
```

2. 在插件包内附带标准 YAML 剧本（例如 `assets/erp-orders.yaml`，仅含操作步骤与参数占位符，**绝不包含账号密码或 Cookie**）：

```yaml
version: 1
name: ERP 待发货订单采集
description: 按月份筛选 ERP 后台并提取待发货订单明细表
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
    locator:
      role: textbox
      name: 查询月份
    value: "{{month}}"
    intent: 填写查询月份
  - id: s3
    action: click
    locator:
      role: button
      name: 查询订单
    intent: 点击查询订单按钮
  - id: s4
    action: wait_for
    wait_for_selector: "#ordersTable tbody tr"
    timeout_ms: 10000
    intent: 等待异步订单明细表格渲染完成
  - id: s5
    action: extract
    locator:
      fallback_css: "#ordersTable"
    extract_key: orders_table
    extract_mode: table
    intent: 采集订单明细表格
```

3. 在插件后端 `src/service.ts` 读取包内 YAML 并调用 `browser.run_playbook`：

```ts
import { readFile } from 'node:fs/promises';
import { PluginService, SeedPluginError } from '@motus-ai/seed-sdk';
import type { SeedBrowserPlaybookRunResult, SeedBrowserTableOutput } from '@motus-ai/seed-sdk/workbench/contracts';

export default class ErpCollectorService extends PluginService {
  async fetchOrdersByMonth(month: string, signal: AbortSignal) {
    const provider = (await this.app.capabilities.list()).find((item) => item.id === 'browser');
    if (!provider) {
      throw new SeedPluginError('provider_required', '当前客户端未启用内置代劳浏览器能力。');
    }

    const yaml = await readFile(this.app.resources.path('assets/erp-orders.yaml'), 'utf8');
    const result = (await this.app.capabilities.invoke({
      provider_plugin_id: provider.provider_plugin_id,
      capability: 'browser',
      method: 'run_playbook',
      arguments: {
        yaml,
        params: { month },
      },
      signal,
    })) as SeedBrowserPlaybookRunResult;

    if (!result.ok) {
      throw new SeedPluginError('collect_failed', result.error || '代劳采集未完成。');
    }
    const table = result.outputs.orders_table as SeedBrowserTableOutput | undefined;
    return table?.rows ?? [];
  }
}
```

> 安全边界与执行特性：宿主执行外部传入的 `yaml` 前会强制执行严格白名单校验——单文件上限 `128 KB`、最多 `60` 步、仅允许白名单动作（`navigate` / `click` / `fill` / `select` / `press_key` / `scroll` / `wait_for` / `extract` / `capture_long_screenshot` / `save_media` / `wait_download` / `handover_login`）、导航地址与插值结果仅允许 `http://` 或 `https://`，并禁止向密码字段硬编码填值（必须使用 `handover_login` 由用户在代劳界面安全登录）。回放引擎原生支持同源及跨域 `<iframe>` 自动穿透、SPA 异步表格轮询等待（`wait_for` 与 `extract` 自动短轮询），以及同 URL 重复导航安全刷新。
>
> 后台采集与稳定性增强：
> - **受控后台静默模式与显式跳转登录**：`browser.run_playbook` 支持传 `background: true`（在任务专属后台标签中静默执行，不抢焦点、不切换用户活动标签）、`on_login_required: 'handover' | 'fail'`（默认遇登录/验证走客户端统一接管通知并复用原会话续跑）以及 `keep_tab_open: true` + `tab_ttl_ms`（结束后返回 `tab_id` 供插件继续在同标签操作，到期自动回收）；当用户在工作台或插件界面主动点击「去登录」按钮时，可显式调用 `browser.open({ tab_id?, url?, new_tab?, focus_window? })` 或 `browser.handover({ tab_id?, reason: 'login', message, open_view: true })` 直接将客户端切换到「代劳」对应标签页并开放人工输入；
> - **单标签 AI 驾驶输入锁与显式接管**：AI 或剧本驱动某一标签页期间，该标签页默认启用透明输入保护层以防用户误触点击/滚动/键盘打断执行（同时不影响用户切到其他空闲标签或工作台操作）；用户点击底部或页面提示中的「接管操作」即可暂停任务并立即解锁网页，操作完成后点击「交还继续」重新上锁续跑；触发 `handover` 时会自动解锁目标标签页；
> - **严格标签绑定与下载归属**：显式传入 `tab_id` 若已关闭或不存在将直接报错（`TARGET_TAB_CLOSED`），禁止静默回退到用户正在看的标签；`wait_download` / `expect_download` 按来源 `tab_id` 严格归属，并发下载不串档，超时显式失败（`DOWNLOAD_TIMEOUT`）；
> - **后台持续出帧与通用长截图**：宿主通过独立隐藏渲染宿主保障后台切走工作台甚至主窗口最小化时仍可持续出帧，同时开放 `browser.capture_long_screenshot`（及剧本步骤 `action: capture_long_screenshot`），支持整页、内嵌滚动容器与 Canvas 重绘长图拼接，返回受控 `save_path`、实际位移与完整性字段；
> - **受控媒体嗅探与同会话下载**：开放 `browser.read({ mode: 'media', inspect_manifests?: boolean })` 与 `browser.save_media({ tab_id?, resource_id?, url?, filename?, max_bytes?, timeout_ms? })`，以及线性剧本动作 `action: save_media`（`media_kind?: 'video' | 'audio' | 'any'`、`prefer?: 'largest' | 'highest_resolution' | 'latest'`、`wait_ms?`、`max_bytes?`、`output_key?`）。宿主自动合并 HTTP 206 分段请求、解析 DOM `<video>/<audio>` 与 JSON-LD/OG 元数据及非 DRM 的 RFC 8216 HLS（`.m3u8`）/ ISO DASH（`.mpd`）清单；下载在宿主 `guestSession.fetch` 内完成（跨源严格遵循 `strict-origin-when-cross-origin` Referer 策略），**绝不向插件暴露 Cookie 或鉴权请求头**，严禁下载未在当前页观察到的任意 URL、`blob:` 地址或受 DRM/加密保护的流。剧本 `save_media` 默认优先选择音画合一的完整封装容器（`mp4` / `webm` / `mov`），再回退至 `.m4s` 或非加密 HLS 分片拼装；
> - **脱敏登录态诊断**：开放 `browser.diagnostics` 查询按域名/标签过滤的脱敏导航、重定向、存储清理与认证 Cookie 变化原因日志（绝不保存 Cookie 值、请求头、查询参数或页面正文）。

#### 1.5 受控媒体读取与同会话下载示例（插件后端 / 剧本）

插件在 `manifest.json` 的 `consumes` 中声明消费 `browser` 的 `read` 与 `save_media` 后，可零凭据泄漏地嗅探并下载当前已登录页面中的音视频：

```ts
// 1) 读取当前标签页捕获的媒体资源（含网络层 206 合并、DOM 与非 DRM 清单）
const inspected = await this.app.capabilities.invoke({
  provider_plugin_id: 'builtin.browser',
  capability: 'browser',
  method: 'read',
  arguments: { tab_id: tabId, mode: 'media', inspect_manifests: true },
  signal,
});

// 2) 由宿主复用原浏览器会话下载到本地受控下载目录，返回 save_path 供后续转写/提炼
const saved = await this.app.capabilities.invoke({
  provider_plugin_id: 'builtin.browser',
  capability: 'browser',
  method: 'save_media',
  arguments: { tab_id: tabId, resource_id: targetResourceId },
  signal,
});
// saved => { ok: true, save_path, filename, mime_type, bytes, duration_ms, assembled_segments? }
```

YAML 剧本中可直接使用 `action: save_media`（配合 `background: true` 后台静默采集）：

```yaml
steps:
  - id: s1
    action: navigate
    url: "{{note_url}}"
    intent: 打开目标视频页面
  - id: s2
    action: save_media
    media_kind: video
    prefer: largest
    wait_ms: 5000
    output_key: downloaded_video
    intent: 自动下载页面完整视频到本地
```

#### 2. 工作台随包代劳剧本（`playbooks/<slug>.yaml`）

当工作台微应用依赖外部网页自动化采数时，可将脱敏后的标准 YAML 剧本直接放入工作台源码目录的 **`playbooks/<slug>.yaml`**（与 `functions/<slug>/` 同级）：

- **不参与前端打包**：`verifyWorkbenchApp` 静态校验 YAML 安全性并禁止前端 TSX 直接 `import` `playbooks/` 目录；
- **完整便携流转**：随工作台 Git 提交、`.seedapp` 导出/导入（`inspectSeedAppArchive` 自动输出 `bundledPlaybooks` 摘要）、云端分享与 Fork 自动流转，绝不携带原作者 Cookie 或密码；
- **统一调用方式**：工作台业务助手与构建助手均可通过 `browser_run_playbook({ playbook_id: "workbench:<slug>", params })` 直接执行随包剧本（同时仍支持用户本机「代劳」库中通过 `@代劳剧本` 引用的个人剧本）。

#### 3. 工作台前端调用内置 `browser` 能力（首选 `useBrowserPlaybook` 与强类型 `useSeedCapability`）

工作台前端如需提供显式「立即同步」按钮或在 `useWorkbenchAction` 中触发代劳剧本，需先在 `meta.json` 的 `capabilities` 中声明 `"browser"`。

- **首选官方 Hook `useBrowserPlaybook(playbookId, options)`（3 行完成 0-Token RPA 取数 + 表头映射 + Edge 落库，自动防吞错）**：
  - 严格按 `browser.run_playbook` Schema 构造入参（不附带任何未声明字段）；
  - 当 `res.ok !== true` 或桥接报错时自动写入 `error` 并向上抛出异常（防止弱模型吞错后误报成功）；
  - 自动定位 `res.outputs[outputKey]`（或首个表格输出），按 `columnMap` / `mapRow` 映射字段；
  - 配置 `syncToCollection` 与 `upsertOn` 后自动调用 `upsertMany` 写入 Edge 托管表并刷新关联 `useItems`。

```tsx
import { useBrowserPlaybook, toast } from '@workbench/sdk';

export function SyncOrdersButton({ month }: { month: string }) {
  const syncOrders = useBrowserPlaybook('workbench:sync-erp-orders', {
    columnMap: { 订单号: 'order_no', 客户名称: 'customer', 数量: 'qty' },
    syncToCollection: 'orders',
    upsertOn: ['order_no'],
  });

  const handleSync = async () => {
    try {
      const res = await syncOrders.run({ month });
      toast.success(`已同步 ${res.syncedCount} 条订单`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '代劳剧本执行失败');
    }
  };

  return (
    <button onClick={() => void handleSync()} disabled={syncOrders.running}>
      {syncOrders.running ? '正在采集…' : '立即同步 ERP 订单'}
    </button>
  );
}
```

- **底层强类型调用 `useSeedCapability().invoke('browser', method, args)`**：`@workbench/sdk` 与 `@motus-ai/seed-sdk/workbench` 对 `browser` 的方法（`open`、`tabs`、`navigate`、`snapshot`、`screenshot`、`capture_long_screenshot`、`diagnostics`、`read`、`save_media`、`handover`、`list_playbooks`、`run_playbook`、`save_playbook`）均提供**严格强类型重载**，编译期即可拦截未声明字段（例如 `trigger_source`）或错误返回路径（表格数据在 `res.outputs[outputKey]?.rows`，而非 `res.rows`）：

```tsx
import { useItemMutation, useSeedCapability, toast, type SeedBrowserTableOutput } from '@workbench/sdk';

export function SyncOrdersLowLevel({ month }: { month: string }) {
  const { invoke, busy } = useSeedCapability();
  const ordersMut = useItemMutation<Record<string, unknown>>('orders');

  const handleSync = async () => {
    const res = await invoke('browser', 'run_playbook', {
      playbook_id: 'workbench:sync-erp-orders',
      params: { month },
    });
    if (!res.ok) {
      toast.error(res.error || '代劳剧本执行未完成');
      return;
    }
    const table = res.outputs.orders_table as SeedBrowserTableOutput | undefined;
    const rows = table?.rows ?? [];
    if (rows.length > 0) {
      await ordersMut.upsertMany(rows, { upsertOn: ['order_no'] });
    }
    toast.success(`已同步 ${rows.length} 条订单`);
  };

  return (
    <button onClick={() => void handleSync()} disabled={busy}>
      {busy ? '正在采集…' : '立即同步 ERP 订单'}
    </button>
  );
}
```

> 静态校验护栏：`verifyWorkbenchApp` 在启用 `enforceAuthoringGuardrails: true`（桌面端 `workbench_verify` / `workbench_publish` 暂存区构建默认开启）时会额外拦截 4 类常见缺陷：① 前端 TSX 手写裸 `<select>` 或 `<table>`；② 未显式引用他人工作台却硬编码他人 `wb_*.*` 集合键；③ 从 `useItems` 解构 `total` 却漏传 `include_total: true`；④ `useWorkbenchAction` 使用非法 `parameters` Schema 或把同步/抓取类动作写成仅切换页签的空壳实现。

### Node.js 编程接口（`@motus-ai/seed-sdk/workbench/tools`）

```ts
import {
  bootstrapWorkbench,
  generateWorkbenchAppFiles,
  verifyWorkbenchApp,
  packWorkbenchApp,
  inspectSeedAppArchive,
} from '@motus-ai/seed-sdk/workbench/tools';
```

> 说明：`workbench.json` 清单中的工作台与文件夹数量上限**按组织独立计数**（单组织最多 `WORKBENCH_MAX_APPS_PER_ORG = 64` 个工作台、`WORKBENCH_MAX_FOLDERS_PER_ORG = 128` 个文件夹；未归属组织的个人空间单独计数），可通过 `@motus-ai/seed-sdk/workbench/contracts` 导出的 `countWorkbenchAppsInOrg`、`countWorkbenchFoldersInOrg`、`assertWorkbenchOrgAppQuota` 与 `assertWorkbenchOrgFolderQuota` 执行前置校验。`bootstrapWorkbench` 仅在 `workbench.json` 不存在时初始化空清单，不再因校验或解析失败静默覆盖已有清单。

---

## 🌐 Edge 统一数据与云函数客户端（`@motus-ai/seed-sdk/edge`）

`@motus-ai/seed-sdk/edge` 提供可插拔传输层的 Edge 数据平面、附件文件、云函数与 Schema 客户端，在浏览器网页端、外部渠道页面、沙箱微应用桥接和插件后端 Service 中保持同一套调用风格：

- **可组合客户端**：`createEdgeClient()` 搭配 `itemsModule`、`filesModule`、`functionsModule`、`schemaModule`、`realtimeModule` 按需组合；或直接使用内置全模块的 `createUnifiedEdgeClient(transport)`；同时导出 `defineEdgeExtension` / `defineEdgeFunction` 用于 Edge 云函数扩展包类型推导。
- **可切换传输层**：`createHttpTransport`（直连 Edge HTTP API）、`createBridgeTransport`（微应用沙箱桥接）、`createCapabilityTransport`（通过 Seed Capability Host 转发）。

```ts
import {
  createUnifiedEdgeClient,
  createHttpTransport,
} from '@motus-ai/seed-sdk/edge';

const edge = createUnifiedEdgeClient(
  createHttpTransport({
    baseUrl: 'https://edge.internal.local',
    getAccessToken: () => token,
    workbenchId,
  }),
);

// 查询 / 创建托管业务表记录
const { rows } = await edge.readItems('orders', { limit: 20 });
const created = await edge.collection('orders').create({ title: '采购单 A' });

// 调用 Edge 云函数并接收同步或异步执行结果
const run = await edge.functions.invoke<{ approved_amount: number }>('calc_quote', {
  action: 'default',
  input: { qty: 10 },
});

// 上传附件文件
const uploaded = await edge.files.upload({
  filename: 'quote.pdf',
  mimeType: 'application/pdf',
  dataBase64,
  collection: 'orders',
  itemId: String(created.id ?? ''),
});
```

#### 插件后端持久化与跨工作台复用（`enterprise_storage`）

Seed 插件可在 `manifest.json` 中声明消费 `enterprise_storage`（`version: 1`）能力，通过 `createPluginEdgeClient(this.app.capabilities)` 在 Edge 为本插件创建独立命名空间托管表（`plg_<slug>_<hash6>.<table>`）。Edge 工作台微应用随后可在数据目录中看到这些插件表，并通过完整 key 直接复用读写，无需重建重复表。

1. 插件 `manifest.json` 声明消费能力：

```json
{
  "consumes": [
    {
      "capability": "enterprise_storage",
      "methods": ["get_catalog", "list_collections", "sync_collection", "delete_collection", "edge_command"]
    }
  ]
}
```

2. 插件后端 `src/service.ts` 建表并写入数据：

```ts
import { PluginService } from '@motus-ai/seed-sdk';
import { createPluginEdgeClient } from '@motus-ai/seed-sdk/edge';

export default class HrPluginService extends PluginService {
  async ensureSchemaAndCreateCandidate(name: string) {
    const edge = createPluginEdgeClient(this.app.capabilities);
    await edge.collections.sync({
      name: 'candidates',
      display_name: '候选人台账',
      default_access: 'org_read_owner_write',
      fields: [
        { name: 'name', label: '姓名', type: 'string' },
        { name: 'stage', label: '阶段', type: 'string' },
      ],
    });
    return await edge.collection('candidates').create({ name, stage: '初筛' });
  }
}
```

> 说明：`default_access` 支持 `'org_rw'`（默认，组织全员可读写）、`'org_read_owner_write'`（全员可读、仅创建人或管理员可改删）与 `'owner_only'`（仅创建人或管理员可读写）。一旦 Edge 管理员在管理后台为该表配置正式 RLS 策略，将以管理员策略为准。工作台微应用中可使用完整 key（例如 `useItems('plg_com_acme_hr_a1b2c3.candidates')`）直接跨场景复用该表数据。

#### 服务端云函数写法示例（`apps/<appId>/functions/<slug>/index.ts`）

```ts
import { defineEdgeExtension } from '@motus-ai/edge-function-sdk';

export default defineEdgeExtension({
  endpoints: {
    // 异步长任务（同步/异步与并发模式由代码自主声明，默认享有平台 300s / 512 MB 弹性上限）
    sync_erp: {
      executionMode: 'async',
      handler: async (ctx, input: { batchNo: string }) => {
        ctx.progress(20, '拉取 ERP 订单...');
        // ctx.http.fetch 统一校验 Edge「云函数 → 出网白名单」全局域名白名单
        const erpRes = await ctx.http.fetch('https://api.erp.internal/orders', {
          method: 'POST',
          body: { batchNo: input.batchNo },
        });
        const rows = Array.isArray((erpRes.data as { items?: unknown[] })?.items)
          ? ((erpRes.data as { items: Array<Record<string, unknown>> }).items)
          : [];
        await ctx.items.transaction((tx) => tx.upsertMany('orders', rows, ['order_no']));
        // ctx.notify 默认开放，只要 Edge 已启用企微/钉钉通道即可直接按 Edge userIds 或 touser 发送（必填接收人，支持附带文件）
        await ctx.notify.wecom({
          userIds: [ctx.user.id],
          message: `批次 ${input.batchNo} 已同步 ${rows.length} 条订单`,
        });
        ctx.progress(100, '同步完成');
        return { synced: rows.length };
      },
    },
    // 服务端组织 AI 能力（需管理员在 Edge 管理台为该函数开启「允许调用组织 AI（ctx.ai）」开关，免 API Key 与出网白名单）
    index_and_match: {
      executionMode: 'sync',
      handler: async (ctx, input: { queryFileId: string; candidates: Array<{ id: string; desc: string; fileId: string }> }) => {
        const emb = await ctx.ai.embed({
          inputs: [{ fileId: input.queryFileId }],
          dimensions: 1024,
        });
        const ranked = await ctx.ai.rerank({
          query: { fileId: input.queryFileId },
          documents: input.candidates.map((c) => ({ text: c.desc, fileId: c.fileId })),
          topN: 5,
        });
        const summary = await ctx.ai.generateObject<{ caliber_mm: number; material: string }>({
          prompt: `从描述中提取口径与材质：${input.candidates[ranked.results[0]?.index ?? 0]?.desc ?? ''}`,
          jsonSchema: {
            type: 'object',
            required: ['caliber_mm', 'material'],
            properties: { caliber_mm: { type: 'number' }, material: { type: 'string' } },
          },
        });
        return { dims: emb.dimensions, top: ranked.results, parsed: summary.object };
      },
    },
  },
});
```

---

## 🔗 导出说明

```ts
// 插件类和函数
import { Plugin, PluginSettingTab, Setting, toast } from '@motus-ai/seed-sdk';

// 插件类型
import type { App, PluginManifest, CapabilityDefinition } from '@motus-ai/seed-sdk';

// 工作台契约与打包工具（Node.js）
import type { WorkbenchAppMeta, DataCatalog } from '@motus-ai/seed-sdk/workbench/contracts';
import { verifyWorkbenchApp, packWorkbenchApp } from '@motus-ai/seed-sdk/workbench/tools';

// Edge 统一数据、附件、云函数与 Schema 客户端
import { createUnifiedEdgeClient, createHttpTransport } from '@motus-ai/seed-sdk/edge';
import type { EdgeCommand } from '@motus-ai/seed-sdk/edge';
```

| 入口 / CLI | 主要内容 | 使用位置 |
| --- | --- | --- |
| `@motus-ai/seed-sdk` | `Plugin`、`PluginService`、`Component`、`Events`、`prefersReducedMotion`、能力 / 数据 / 事件类型；前端还可使用 DOM 控件和 `toast` | 插件运行代码 |
| `@motus-ai/seed-sdk/react` | `ReactSettingTab`、共享组件、`ComponentProvider`、`usePluginStyleScope`、`useReducedMotion` | React 插件前端 |
| `@motus-ai/seed-sdk/testing` | 服务挂载、翻译与能力测试辅助 | Node.js 测试 |
| `@motus-ai/seed-sdk/tools` | 插件构建、开发同步、打包与工具类型 | 插件构建脚本 |
| `@motus-ai/seed-sdk/theme.css` / `styles.css` | 主题变量 / 组件样式 | 独立页面预览 |
| `@motus-ai/seed-sdk/workbench` | 工作台前端 SDK、桥接协议契约、UI 组件与文档常量 | 宿主 / 沙箱运行时 |
| `@motus-ai/seed-sdk/workbench/contracts` | `WorkbenchAppMetaSchema`、`WorkbenchManifestSchema`、`DataCatalogSchema`、`WorkbenchBridgeRequest`、`WORKBENCH_MAX_APPS_PER_ORG`、`WORKBENCH_MAX_FOLDERS_PER_ORG`、`assertWorkbenchOrgAppQuota`、`assertWorkbenchOrgFolderQuota`、`normalizeWorkbenchBadgePayload` 等契约、按组织配额校验器与公共归一化函数 | 桌面端与 Web 端宿主 / 构建校验 |
| `@motus-ai/seed-sdk/workbench/ui` | 面向工作台微应用的复合 UI 与图表组件集 | 宿主 / 沙箱运行时 |
| `@motus-ai/seed-sdk/workbench-sandbox/*` | 预构建的浏览器 ESM 工作台沙箱运行时（`workbench-sdk.js`、`workbench-ui.js`、`base.css`、`runtime-manifest.json` 等） | 桌面端与 Web 端宿主静态托管 |
| `@motus-ai/seed-sdk/workbench/runtime-docs` | `WORKBENCH_AGENTS_MD`、`WORKBENCH_SDK_DTS`、`WORKBENCH_UI_DTS`、`WORKBENCH_UI_CATALOG_MD` 等只读契约生成常量 | 工作区初始化与校验 |
| `@motus-ai/seed-sdk/workbench/tools` | `bootstrapWorkbench`、`generateWorkbenchAppFiles`、`verifyWorkbenchApp`、`packWorkbenchApp`、`inspectSeedAppArchive`、`installWorkbenchPackages` | Node.js 工作台工具脚本 |
| `@motus-ai/seed-sdk/edge` | `createEdgeClient`、`createUnifiedEdgeClient`、`createPluginEdgeClient`、`itemsModule` / `filesModule` / `functionsModule` / `schemaModule` / `realtimeModule`、`defineEdgeExtension` / `defineEdgeFunction`、`createHttpTransport` / `createBridgeTransport` / `createCapabilityTransport` 与 `EdgeCommand` 等类型 | 插件后端 / 宿主 / 网页客户端 |
| `seed-plugin` | 插件开发热同步与 `.seedpkg` 打包 CLI | 命令行 |
| `seed-workbench` | 工作台初始化、模板生成、目录同步、校验与 `.seedapp` 打包 CLI | 命令行 |

---

## 📄 License

UNLICENSED
