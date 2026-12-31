import type { CapabilityDefinition, SeedInvocation, TranslationMessages } from '@motus-ai/seed-sdk';
import { BUILTIN_BROWSER_PLUGIN_ID } from '../../shared/builtin-capabilities';

export type BuiltinBrowserBridge = {
  handleCapabilityInvoke(
    method: string,
    args: Record<string, unknown>,
    callerPluginId?: string,
  ): Promise<unknown>;
};

export const builtinBrowserCapability: CapabilityDefinition = {
  id: 'browser',
  version: 1,
  exposure: 'plugin',
  descriptionKey: 'capabilities.browser.description',
  methods: [
    {
      name: 'open',
      annotations: { 'agent.tool': true, 'browser.only': true },
      displayNameKey: 'capabilities.browser.methods.open.display_name',
      descriptionKey: 'capabilities.browser.methods.open.description',
      platforms: ['darwin', 'win32', 'linux'],
      risk: 'read',
      inputSchema: {
        type: 'object',
        properties: {
          tab_id: {
            type: 'string',
            description:
              'Optional existing Delegate tab ID to activate (promotes hidden background tabs into the visible tab bar).',
          },
          url: {
            type: 'string',
            description: 'Optional http/https URL to open or navigate to inside Delegate.',
          },
          new_tab: {
            type: 'boolean',
            description: 'When url is provided without tab_id, force opening a new tab instead of reusing a recent tab.',
          },
          focus_window: {
            type: 'boolean',
            description: 'Restore and focus the main Seed window when switching to Delegate (defaults to true).',
          },
        },
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          tab_id: { type: 'string' },
          url: { type: 'string' },
          title: { type: 'string' },
          opened_view: { type: 'boolean' },
        },
        additionalProperties: true,
      },
    },
    {
      name: 'tabs',
      annotations: { 'agent.tool': true, 'browser.only': true },
      displayNameKey: 'capabilities.browser.methods.tabs.display_name',
      descriptionKey: 'capabilities.browser.methods.tabs.description',
      platforms: ['darwin', 'win32', 'linux'],
      risk: 'read',
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'new', 'switch', 'close'] },
          tab_id: { type: 'string' },
          url: { type: 'string' },
          background: { type: 'boolean' },
        },
        required: ['action'],
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: {
          active_tab_id: { type: ['string', 'null'] },
          created_tab_id: { type: 'string' },
          tabs: { type: 'array', items: { type: 'object', additionalProperties: true } },
        },
        additionalProperties: true,
      },
    },
    {
      name: 'navigate',
      annotations: { 'agent.tool': true, 'browser.only': true },
      displayNameKey: 'capabilities.browser.methods.navigate.display_name',
      descriptionKey: 'capabilities.browser.methods.navigate.description',
      platforms: ['darwin', 'win32', 'linux'],
      risk: 'read',
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['goto', 'back', 'forward', 'reload', 'wait'] },
          tab_id: { type: 'string' },
          url: { type: 'string' },
          wait_for_text: { type: 'string' },
          wait_for_selector: { type: 'string' },
          timeout_ms: { type: 'integer', minimum: 500, maximum: 60000 },
          required: { type: 'boolean' },
        },
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: {
          tab_id: { type: 'string' },
          url: { type: 'string' },
          title: { type: 'string' },
          loaded: { type: 'boolean' },
        },
        additionalProperties: true,
      },
    },
    {
      name: 'snapshot',
      annotations: { 'agent.tool': true, 'browser.only': true },
      displayNameKey: 'capabilities.browser.methods.snapshot.display_name',
      descriptionKey: 'capabilities.browser.methods.snapshot.description',
      platforms: ['darwin', 'win32', 'linux'],
      risk: 'read',
      inputSchema: {
        type: 'object',
        properties: {
          tab_id: { type: 'string' },
          include_offscreen: { type: 'boolean' },
          max_elements: { type: 'integer', minimum: 10, maximum: 300 },
        },
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: {
          tab_id: { type: 'string' },
          url: { type: 'string' },
          title: { type: 'string' },
          is_login_page: { type: 'boolean' },
          available_credentials: { type: 'array', items: { type: 'object', additionalProperties: true } },
          element_count: { type: 'integer' },
          elements: { type: 'array', items: { type: 'object', additionalProperties: true } },
          text_excerpt: { type: 'string' },
        },
        additionalProperties: true,
      },
    },
    {
      name: 'act',
      annotations: { 'agent.tool': true, 'browser.only': true },
      displayNameKey: 'capabilities.browser.methods.act.display_name',
      descriptionKey: 'capabilities.browser.methods.act.description',
      platforms: ['darwin', 'win32', 'linux'],
      risk: 'write',
      inputSchema: {
        type: 'object',
        properties: {
          tab_id: { type: 'string' },
          action: {
            type: 'string',
            enum: ['click', 'double_click', 'fill', 'type', 'select', 'hover', 'scroll', 'press_key', 'upload'],
          },
          ref: { type: 'string' },
          selector: { type: 'string' },
          x: { type: 'number' },
          y: { type: 'number' },
          text: { type: 'string' },
          value: { type: 'string' },
          key: { type: 'string' },
          delta_x: { type: 'number' },
          delta_y: { type: 'number' },
          file_paths: { type: 'array', items: { type: 'string' } },
          clear_first: { type: 'boolean' },
        },
        required: ['action'],
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          tab_id: { type: 'string' },
          url: { type: 'string' },
          title: { type: 'string' },
          navigated: { type: 'boolean' },
        },
        additionalProperties: true,
      },
    },
    {
      name: 'screenshot',
      annotations: { 'agent.tool': true, 'browser.only': true },
      displayNameKey: 'capabilities.browser.methods.screenshot.display_name',
      descriptionKey: 'capabilities.browser.methods.screenshot.description',
      platforms: ['darwin', 'win32', 'linux'],
      risk: 'read',
      inputSchema: {
        type: 'object',
        properties: {
          tab_id: { type: 'string' },
          ref: { type: 'string' },
          selector: { type: 'string' },
          annotate_refs: { type: 'boolean' },
          format: { type: 'string', enum: ['jpeg', 'png'] },
          quality: { type: 'integer', minimum: 40, maximum: 100 },
          timeout_ms: { type: 'integer', minimum: 1500, maximum: 30000 },
        },
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        additionalProperties: true,
      },
    },
    {
      name: 'capture_long_screenshot',
      annotations: { 'agent.tool': true, 'browser.only': true },
      displayNameKey: 'capabilities.browser.methods.capture_long_screenshot.display_name',
      descriptionKey: 'capabilities.browser.methods.capture_long_screenshot.description',
      platforms: ['darwin', 'win32', 'linux'],
      risk: 'read',
      inputSchema: {
        type: 'object',
        properties: {
          tab_id: { type: 'string' },
          target: { type: 'string' },
          scroll_container: { type: 'string' },
          max_frames: { type: 'integer', minimum: 1, maximum: 60 },
          max_height: { type: 'integer', minimum: 400, maximum: 40000 },
          step_px: { type: 'integer', minimum: 40, maximum: 2400 },
          wait_ms: { type: 'integer', minimum: 0, maximum: 5000 },
          timeout_ms: { type: 'integer', minimum: 3000, maximum: 180000 },
          frame_timeout_ms: { type: 'integer', minimum: 2000, maximum: 30000 },
          end_marker_text: { type: 'string' },
          end_marker_selector: { type: 'string' },
          format: { type: 'string', enum: ['jpeg', 'png'] },
          quality: { type: 'integer', minimum: 40, maximum: 100 },
          include_base64: { type: 'boolean' },
        },
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          tab_id: { type: 'string' },
          save_path: { type: 'string' },
          mime_type: { type: 'string' },
          width: { type: 'integer' },
          height: { type: 'integer' },
          frames_captured: { type: 'integer' },
          reached_end: { type: 'boolean' },
          stop_reason: { type: 'string' },
          displacements: { type: 'array', items: { type: 'object', additionalProperties: true } },
        },
        additionalProperties: true,
      },
    },
    {
      name: 'diagnostics',
      annotations: { 'browser.only': true },
      displayNameKey: 'capabilities.browser.methods.diagnostics.display_name',
      descriptionKey: 'capabilities.browser.methods.diagnostics.description',
      platforms: ['darwin', 'win32', 'linux'],
      risk: 'read',
      inputSchema: {
        type: 'object',
        properties: {
          domain: { type: 'string' },
          tab_id: { type: 'string' },
          kind: {
            type: 'string',
            enum: [
              'cookie_change',
              'navigation',
              'redirect',
              'storage_cleared',
              'handover',
              'tab_closed',
              'render_process_gone',
              'screenshot_error',
            ],
          },
          limit: { type: 'integer', minimum: 1, maximum: 200 },
        },
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: {
          count: { type: 'integer' },
          events: { type: 'array', items: { type: 'object', additionalProperties: true } },
        },
        additionalProperties: true,
      },
    },
    {
      name: 'read',
      annotations: { 'agent.tool': true, 'browser.only': true },
      displayNameKey: 'capabilities.browser.methods.read.display_name',
      descriptionKey: 'capabilities.browser.methods.read.description',
      platforms: ['darwin', 'win32', 'linux'],
      risk: 'read',
      inputSchema: {
        type: 'object',
        properties: {
          tab_id: { type: 'string' },
          mode: { type: 'string', enum: ['markdown', 'text', 'console', 'network', 'media'] },
          selector: { type: 'string' },
          max_chars: { type: 'integer', minimum: 200, maximum: 40000 },
          inspect_manifests: {
            type: 'boolean',
            description:
              'When mode is "media", parse observed non-DRM HLS (.m3u8) / DASH (.mpd) manifests for standard quality variants and audio tracks (defaults to true).',
          },
        },
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: {
          tab_id: { type: 'string' },
          url: { type: 'string' },
          title: { type: 'string' },
          content: { type: 'string' },
          entries: { type: 'array', items: { type: 'object', additionalProperties: true } },
          media: { type: 'object', additionalProperties: true },
        },
        additionalProperties: true,
      },
    },
    {
      name: 'save_media',
      annotations: { 'browser.only': true },
      displayNameKey: 'capabilities.browser.methods.save_media.display_name',
      descriptionKey: 'capabilities.browser.methods.save_media.description',
      platforms: ['darwin', 'win32', 'linux'],
      risk: 'write',
      inputSchema: {
        type: 'object',
        properties: {
          tab_id: { type: 'string' },
          resource_id: {
            type: 'string',
            description: 'Opaque resource_id returned by browser.read({ mode: "media" }).',
          },
          url: {
            type: 'string',
            description: 'Media URL previously observed on the target tab (arbitrary un-observed URLs are rejected).',
          },
          filename: { type: 'string' },
          max_bytes: { type: 'integer', minimum: 1024, maximum: 524288000 },
          timeout_ms: { type: 'integer', minimum: 3000, maximum: 180000 },
        },
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          tab_id: { type: 'string' },
          resource_id: { type: 'string' },
          url: { type: 'string' },
          save_path: { type: 'string' },
          filename: { type: 'string' },
          mime_type: { type: 'string' },
          bytes: { type: 'integer' },
          duration_ms: { type: 'integer' },
          assembled_segments: { type: 'integer' },
        },
        additionalProperties: true,
      },
    },
    {
      name: 'autofill',
      annotations: { 'agent.tool': true, 'browser.only': true },
      displayNameKey: 'capabilities.browser.methods.autofill.display_name',
      descriptionKey: 'capabilities.browser.methods.autofill.description',
      platforms: ['darwin', 'win32', 'linux'],
      risk: 'control',
      inputSchema: {
        type: 'object',
        properties: {
          tab_id: { type: 'string' },
          credential_id: { type: 'string' },
          submit: { type: 'boolean' },
        },
        required: ['credential_id'],
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          filled_username: { type: 'boolean' },
          filled_password: { type: 'boolean' },
          submitted: { type: 'boolean' },
        },
        additionalProperties: true,
      },
    },
    {
      name: 'handover',
      annotations: { 'agent.tool': true, 'browser.only': true },
      displayNameKey: 'capabilities.browser.methods.handover.display_name',
      descriptionKey: 'capabilities.browser.methods.handover.description',
      platforms: ['darwin', 'win32', 'linux'],
      risk: 'read',
      inputSchema: {
        type: 'object',
        properties: {
          tab_id: { type: 'string' },
          reason: { type: 'string', enum: ['login', 'captcha', 'payment', 'two_factor', 'manual'] },
          message: { type: 'string' },
          wait_for_url_change: { type: 'boolean' },
          open_view: {
            type: 'boolean',
            description:
              'Immediately switch the main Seed window to the Delegate view and focus this tab so the user can sign in right away (defaults to false so silent background runs stay non-intrusive).',
          },
          timeout_ms: { type: 'integer', minimum: 5000, maximum: 600000 },
        },
        required: ['reason', 'message'],
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: {
          resumed: { type: 'boolean' },
          reason: { type: 'string' },
          url: { type: 'string' },
          title: { type: 'string' },
        },
        additionalProperties: true,
      },
    },
    {
      name: 'list_playbooks',
      annotations: { 'agent.tool': true, 'browser.only': true },
      displayNameKey: 'capabilities.browser.methods.list_playbooks.display_name',
      descriptionKey: 'capabilities.browser.methods.list_playbooks.description',
      platforms: ['darwin', 'win32', 'linux'],
      risk: 'read',
      inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: {
          playbooks: { type: 'array', items: { type: 'object', additionalProperties: true } },
        },
        additionalProperties: true,
      },
    },
    {
      name: 'run_playbook',
      annotations: { 'agent.tool': true, 'browser.only': true },
      displayNameKey: 'capabilities.browser.methods.run_playbook.display_name',
      descriptionKey: 'capabilities.browser.methods.run_playbook.description',
      platforms: ['darwin', 'win32', 'linux'],
      risk: 'write',
      inputSchema: {
        type: 'object',
        properties: {
          playbook_id: {
            type: 'string',
            description: 'Saved local Delegate playbook ID (from list_playbooks). Omit when passing inline yaml.',
          },
          yaml: {
            type: 'string',
            description:
              'Inline validated Delegate Playbook YAML (for plugins or bundled workbench playbooks to drive background web collection safely without bundling Chromium/Playwright).',
          },
          params: { type: 'object', additionalProperties: true },
          tab_id: { type: 'string' },
          background: {
            type: 'boolean',
            description:
              'Run inside a dedicated silent background tab without stealing focus or hijacking the user active tab.',
          },
          silent_background: {
            type: 'boolean',
            description: 'Alias for background.',
          },
          on_login_required: {
            type: 'string',
            enum: ['handover', 'fail'],
            description:
              'Policy when a login page is encountered in background mode (defaults to handover for interactive calls).',
          },
          keep_tab_open: {
            type: 'boolean',
            description:
              'Keep the dedicated background tab open under a bounded lease after the playbook finishes and return tab_id so the caller can continue operating on it.',
          },
          tab_ttl_ms: {
            type: 'integer',
            minimum: 10000,
            maximum: 1800000,
            description: 'Lease duration in milliseconds when keep_tab_open is true (default 600000, max 1800000).',
          },
        },
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          playbook_id: { type: 'string' },
          playbook_name: { type: 'string' },
          run_mode: { type: 'string' },
          steps_total: { type: 'integer' },
          steps_executed: { type: 'integer' },
          outputs: { type: 'object', additionalProperties: true },
          downloads: { type: 'array', items: { type: 'object', additionalProperties: true } },
          tab_id: { type: 'string' },
          final_url: { type: 'string' },
          final_title: { type: 'string' },
          error: { type: 'string' },
        },
        additionalProperties: true,
      },
    },
    {
      name: 'save_playbook',
      annotations: { 'agent.tool': true, 'browser.only': true },
      displayNameKey: 'capabilities.browser.methods.save_playbook.display_name',
      descriptionKey: 'capabilities.browser.methods.save_playbook.description',
      platforms: ['darwin', 'win32', 'linux'],
      risk: 'write',
      inputSchema: {
        type: 'object',
        properties: {
          yaml: {
            type: 'string',
            description:
              'Validated Delegate Playbook YAML content (no plaintext passwords or cookies; HTTP/HTTPS URLs only) to persist in the user personal playbook library.',
          },
          id: {
            type: 'string',
            description: 'Optional existing playbook ID to update in place.',
          },
        },
        required: ['yaml'],
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          playbook: { type: 'object', additionalProperties: true },
          yaml: { type: 'string' },
        },
        additionalProperties: true,
      },
    },
    {
      name: 'propose_playbook_heal',
      annotations: { 'browser.only': true },
      displayNameKey: 'capabilities.browser.methods.propose_playbook_heal.display_name',
      descriptionKey: 'capabilities.browser.methods.propose_playbook_heal.description',
      platforms: ['darwin', 'win32', 'linux'],
      risk: 'read',
      inputSchema: {
        type: 'object',
        properties: {
          playbook_id: { type: 'string' },
          changes: { type: 'array', items: { type: 'object', additionalProperties: true } },
        },
        required: ['playbook_id', 'changes'],
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: {
          proposed: { type: 'boolean' },
          proposal: { type: ['object', 'null'], additionalProperties: true },
        },
        additionalProperties: true,
      },
    },
  ],
};

export const builtinBrowserTranslations: Record<string, TranslationMessages> = {
  'en-US': {
    capabilities: {
      browser: {
        description: 'Inspect and operate the built-in Delegate browser via in-process CDP.',
        methods: {
          open: {
            display_name: 'Open Delegate browser view',
            description:
              'Switch the Seed main window to the Delegate browser view and optionally open or focus a specific tab or URL (for example when inviting the user to sign in).',
          },
          tabs: {
            display_name: 'Manage browser tabs',
            description: 'List, open, switch, or close tabs in the built-in Delegate browser.',
          },
          navigate: {
            display_name: 'Navigate browser page',
            description: 'Open a URL, go back/forward, reload, or wait for page text/selector.',
          },
          snapshot: {
            display_name: 'Inspect page structure',
            description: 'Extract compact interactive accessibility elements (@e1, @e2...) and login metadata.',
          },
          act: {
            display_name: 'Operate page element',
            description: 'Click, fill, type, select, hover, scroll, press key, or upload file via trusted CDP events.',
          },
          screenshot: {
            display_name: 'Capture browser screenshot',
            description: 'Capture viewport or element screenshot when visual verification is needed.',
          },
          capture_long_screenshot: {
            display_name: 'Capture full scrolling screenshot',
            description:
              'Scroll and stitch a full page, inner scroll container, or Canvas-redrawn viewport into a single high-integrity image.',
          },
          diagnostics: {
            display_name: 'Read sanitized session diagnostics',
            description:
              'Query redacted navigation, redirect, storage-clear, and auth-cookie cause events (never exposes cookie values or page secrets).',
          },
          read: {
            display_name: 'Read page content, diagnostics, or media',
            description:
              'Extract readable page text/markdown, console errors, failed network requests, or observed media resources/manifests.',
          },
          save_media: {
            display_name: 'Save observed page media',
            description:
              'Download a non-DRM video/audio stream previously observed on the target tab using the active Delegate session without exposing cookies to plugins.',
          },
          autofill: {
            display_name: 'Securely autofill saved credentials',
            description: 'Fill an exact-origin saved credential into the login form without exposing plaintext passwords to the model.',
          },
          handover: {
            display_name: 'Pause for user takeover',
            description: 'Pause execution and invite the user to complete login, QR scan, CAPTCHA, or payment in the embedded browser.',
          },
          list_playbooks: {
            display_name: 'List browser playbooks',
            description: 'List saved Teach-Me YAML browser automation playbooks with their inputs and output definitions.',
          },
          run_playbook: {
            display_name: 'Run browser playbook',
            description:
              'Run a saved local YAML playbook (playbook_id) or an inline plugin/workbench YAML playbook (yaml) deterministically along the fast CDP lane and return structured outputs or downloads.',
          },
          save_playbook: {
            display_name: 'Save browser playbook',
            description:
              'Validate and persist a sanitized YAML browser automation playbook into the user personal Delegate playbook library.',
          },
          propose_playbook_heal: {
            display_name: 'Propose playbook locator update',
            description: 'Surface a one-click prompt to save healed element locators back into a saved YAML playbook.',
          },
        },
      },
    },
  },
  'zh-CN': {
    capabilities: {
      browser: {
        description: '通过进程内 CDP 查看并操作「代劳」内置浏览器。',
        methods: {
          open: {
            display_name: '打开并跳转到代劳浏览器',
            description:
              '将客户端主界面切换到「代劳」视图并聚焦指定标签页或打开目标网址（适用于引导用户扫码或登录等交互场景）。',
          },
          tabs: {
            display_name: '管理浏览器标签页',
            description: '列出、新建、切换或关闭内置浏览器中的标签页。',
          },
          navigate: {
            display_name: '浏览与跳转网页',
            description: '打开网址、前进/后退、刷新或等待页面元素/文本出现。',
          },
          snapshot: {
            display_name: '读取页面可交互结构',
            description: '抽取紧凑无障碍树与 @eN 短引用，并识别登录态及可用凭据摘要。',
          },
          act: {
            display_name: '操作网页元素',
            description: '通过浏览器级可信 CDP 事件执行点击、填写、选择、滚动、按键或上传文件。',
          },
          screenshot: {
            display_name: '截取网页画面',
            description: '按需截取当前视口或指定元素画面用于视觉核验。',
          },
          capture_long_screenshot: {
            display_name: '截取滚动完整长图',
            description: '对整页、内嵌滚动容器或随滚动重绘的 Canvas 逐帧滚动并自动拼接完整长图，返回文件路径与位移完整性结果。',
          },
          diagnostics: {
            display_name: '查询脱敏登录态诊断日志',
            description: '查询脱敏后的导航、重定向、存储清理与认证 Cookie 变化原因事件（绝不暴露 Cookie 内容、请求头或页面正文）。',
          },
          read: {
            display_name: '读取网页正文、日志或媒体资源',
            description: '抽取网页正文摘要、控制台报错、失败网络请求，或当前标签页已观察到的音视频与流媒体清单。',
          },
          save_media: {
            display_name: '受控保存网页媒体资源',
            description: '利用当前代劳登录会话将目标标签页已捕获的非 DRM 音视频流下载到本地受控目录，绝不向插件暴露 Cookie 或鉴权凭据。',
          },
          autofill: {
            display_name: '零明文自动填充密码',
            description: '经用户确认后由宿主按同源凭据 ID 直接填充登录表单，大模型不接触明文密码。',
          },
          handover: {
            display_name: '暂停等待人工接管',
            description: '遇到登录、扫码、验证码或支付时暂停并提示用户在内嵌网页中完成，完成后自动续跑。',
          },
          list_playbooks: {
            display_name: '列出代劳剧本',
            description: '列出已保存的「带我做一遍」YAML 自动化剧本及其入参和产出物定义。',
          },
          run_playbook: {
            display_name: '运行代劳剧本',
            description:
              '按确定性快车道高速回放已保存的 YAML 代劳剧本（playbook_id），或直接执行插件/工作台自带的标准 YAML 剧本（yaml），并返回采集的表格、文件或执行结果。',
          },
          save_playbook: {
            display_name: '保存代劳剧本',
            description:
              '校验并保存脱敏后的标准 YAML 自动化剧本到用户本机个人「代劳」剧本库，供随时零 Token 复用。',
          },
          propose_playbook_heal: {
            display_name: '建议更新剧本定位',
            description: '当 AI 语义自愈找到改版后的新元素定位时，向用户轻提示是否一键写回原代劳剧本。',
          },
        },
      },
    },
  },
};

export class BuiltinBrowserService {
  private bridge: BuiltinBrowserBridge | null = null;
  private isEnabled: (() => boolean) | null = null;

  setBridge(bridge: BuiltinBrowserBridge | null, isEnabled?: () => boolean): void {
    this.bridge = bridge;
    this.isEnabled = isEnabled ?? null;
  }

  async invoke(method: string, invocation: SeedInvocation): Promise<unknown> {
    if (this.isEnabled && !this.isEnabled()) {
      throw Object.assign(new Error('当前账号暂未开放「代劳」灰度功能。'), {
        code: 'feature_disabled',
      });
    }
    if (!this.bridge) {
      throw Object.assign(new Error('内置浏览器尚未就绪，请先打开「代劳」页面。'), {
        code: 'browser_unavailable',
      });
    }
    const args =
      invocation.arguments && typeof invocation.arguments === 'object' && !Array.isArray(invocation.arguments)
        ? (invocation.arguments as Record<string, unknown>)
        : {};
    const caller =
      invocation.principal?.kind === 'plugin'
        ? invocation.principal.plugin_id
        : invocation.principal?.kind === 'local_client'
          ? invocation.principal.client_id
          : BUILTIN_BROWSER_PLUGIN_ID;
    return await this.bridge.handleCapabilityInvoke(method, args, caller);
  }
}
