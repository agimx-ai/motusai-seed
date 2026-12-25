import type { WebContents } from 'electron';
import type { CachedRefTarget } from './ax-snapshot';

export type BrowserConsoleLogEntry = {
  level: string;
  text: string;
  at: string;
};

export type BrowserNetworkFailureEntry = {
  url: string;
  method: string;
  status?: number;
  errorText?: string;
  at: string;
};

type AttachedState = {
  attached: boolean;
  listenersBound: boolean;
  consoleLogs: BrowserConsoleLogEntry[];
  networkFailures: BrowserNetworkFailureEntry[];
  pendingRequests: Map<string, { url: string; method: string }>;
  bindingHandlers: Map<string, (payload: string) => void>;
};

const MAX_LOG_ENTRIES = 80;

const SPECIAL_KEY_MAP: Record<string, { key: string; code: string; windowsVirtualKeyCode: number }> = {
  enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 },
  return: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 },
  tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
  escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
  esc: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
  backspace: { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 },
  delete: { key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 },
  space: { key: ' ', code: 'Space', windowsVirtualKeyCode: 32 },
  arrowup: { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 },
  arrowdown: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 },
  arrowleft: { key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 },
  arrowright: { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 },
  home: { key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 },
  end: { key: 'End', code: 'End', windowsVirtualKeyCode: 35 },
  pageup: { key: 'PageUp', code: 'PageUp', windowsVirtualKeyCode: 33 },
  pagedown: { key: 'PageDown', code: 'PageDown', windowsVirtualKeyCode: 34 },
};

export type BrowserActInput = {
  action: 'click' | 'double_click' | 'fill' | 'type' | 'select' | 'hover' | 'scroll' | 'press_key' | 'upload';
  ref?: string;
  selector?: string;
  x?: number;
  y?: number;
  text?: string;
  value?: string;
  key?: string;
  delta_x?: number;
  delta_y?: number;
  file_paths?: string[];
  clear_first?: boolean;
};

/**
 * In-process Chrome DevTools Protocol engine bound directly to Electron WebContents.
 * Zero exposed localhost debugging ports; dispatches trusted browser input events.
 */
export class CdpEngine {
  private readonly states = new WeakMap<WebContents, AttachedState>();

  private getOrInitState(webContents: WebContents): AttachedState {
    let state = this.states.get(webContents);
    if (!state) {
      state = {
        attached: false,
        listenersBound: false,
        consoleLogs: [],
        networkFailures: [],
        pendingRequests: new Map(),
        bindingHandlers: new Map(),
      };
      this.states.set(webContents, state);
    }
    return state;
  }

  isAttached(webContents: WebContents | null | undefined): boolean {
    if (!webContents || webContents.isDestroyed()) return false;
    return Boolean(this.states.get(webContents)?.attached && webContents.debugger.isAttached());
  }

  detach(webContents: WebContents | null | undefined): void {
    if (!webContents) return;
    const state = this.states.get(webContents);
    if (state) {
      state.attached = false;
      state.bindingHandlers.clear();
      state.pendingRequests.clear();
    }
    if (!webContents.isDestroyed() && webContents.debugger.isAttached()) {
      try {
        webContents.debugger.detach();
      } catch {
        // Ignore if debugger was already detached or destroyed.
      }
    }
  }

  async ensureAttached(webContents: WebContents): Promise<void> {
    if (!webContents || webContents.isDestroyed()) {
      throw new Error('目标浏览器标签页已关闭。');
    }
    const state = this.getOrInitState(webContents);
    if (state.attached && webContents.debugger.isAttached()) return;

    if (!webContents.debugger.isAttached()) {
      webContents.debugger.attach('1.3');
    }

    state.attached = true;
    if (!state.listenersBound) {
      state.listenersBound = true;
      webContents.debugger.on('detach', () => {
        state.attached = false;
      });
      webContents.debugger.on('message', (_event, method, params) => {
        this.handleDebuggerMessage(state, method, params as Record<string, unknown>);
      });
      webContents.on('console-message', (event) => {
        const level = typeof event?.level === 'string' ? event.level : '';
        if (level !== 'error' && level !== 'warning') return;
        const text = typeof event?.message === 'string' ? event.message.slice(0, 600) : '';
        if (!text) return;
        state.consoleLogs.push({ level, text, at: new Date().toISOString() });
        if (state.consoleLogs.length > MAX_LOG_ENTRIES) state.consoleLogs.shift();
      });
      webContents.once('destroyed', () => {
        state.attached = false;
        state.bindingHandlers.clear();
        state.pendingRequests.clear();
      });
    }

    // Intentionally omit `Runtime.enable`: all CDP operations we use (`Runtime.evaluate`,
    // `Runtime.callFunctionOn`, `Runtime.addBinding` / `Runtime.bindingCalled`,
    // `Page.createIsolatedWorld`, `DOM.*`, `Accessibility.*`, `Input.*`) work without
    // enabling the DevTools Console object-preview pipeline, while avoiding eager console
    // argument serialization overhead and sites misidentifying a live DevTools Console.
    await Promise.allSettled([
      webContents.debugger.sendCommand('Page.enable'),
      webContents.debugger.sendCommand('DOM.enable'),
      webContents.debugger.sendCommand('Accessibility.enable'),
      webContents.debugger.sendCommand('Network.enable'),
    ]);
  }

  private handleDebuggerMessage(state: AttachedState, method: string, params: Record<string, unknown>): void {
    const now = new Date().toISOString();
    if (method === 'Runtime.bindingCalled') {
      const name = typeof params.name === 'string' ? params.name : '';
      const payload = typeof params.payload === 'string' ? params.payload : '';
      const handler = state.bindingHandlers.get(name);
      if (handler) handler(payload);
      return;
    }

    if (method === 'Runtime.consoleAPICalled') {
      const level = typeof params.type === 'string' ? params.type : 'log';
      if (level !== 'error' && level !== 'warning' && level !== 'assert') return;
      const args = Array.isArray(params.args) ? params.args : [];
      const text = args
        .map((arg) => {
          const item = arg as { value?: unknown; description?: string };
          if (typeof item.value === 'string') return item.value;
          if (item.value !== undefined) return String(item.value);
          return item.description || '';
        })
        .filter(Boolean)
        .join(' ')
        .slice(0, 600);
      if (text) {
        state.consoleLogs.push({ level, text, at: now });
        if (state.consoleLogs.length > MAX_LOG_ENTRIES) state.consoleLogs.shift();
      }
      return;
    }

    if (method === 'Runtime.exceptionThrown') {
      const details = params.exceptionDetails as { text?: string; exception?: { description?: string } } | undefined;
      const text = (details?.exception?.description || details?.text || 'Uncaught exception').slice(0, 600);
      state.consoleLogs.push({ level: 'exception', text, at: now });
      if (state.consoleLogs.length > MAX_LOG_ENTRIES) state.consoleLogs.shift();
      return;
    }

    if (method === 'Network.requestWillBeSent') {
      const requestId = typeof params.requestId === 'string' ? params.requestId : '';
      const req = params.request as { url?: string; method?: string } | undefined;
      if (requestId && req?.url) {
        state.pendingRequests.set(requestId, { url: req.url, method: req.method || 'GET' });
        if (state.pendingRequests.size > 300) {
          const firstKey = state.pendingRequests.keys().next().value;
          if (firstKey) state.pendingRequests.delete(firstKey);
        }
      }
      return;
    }

    if (method === 'Network.responseReceived') {
      const requestId = typeof params.requestId === 'string' ? params.requestId : '';
      const response = params.response as { url?: string; status?: number; statusText?: string } | undefined;
      const meta = state.pendingRequests.get(requestId);
      if (response && typeof response.status === 'number' && response.status >= 400) {
        state.networkFailures.push({
          url: response.url || meta?.url || '',
          method: meta?.method || 'GET',
          status: response.status,
          ...(response.statusText ? { errorText: response.statusText } : {}),
          at: now,
        });
        if (state.networkFailures.length > MAX_LOG_ENTRIES) state.networkFailures.shift();
      }
      return;
    }

    if (method === 'Network.loadingFailed') {
      const requestId = typeof params.requestId === 'string' ? params.requestId : '';
      const meta = state.pendingRequests.get(requestId);
      const errorText = typeof params.errorText === 'string' ? params.errorText : 'Network failure';
      if (params.canceled !== true) {
        state.networkFailures.push({
          url: meta?.url || '',
          method: meta?.method || 'GET',
          errorText,
          at: now,
        });
        if (state.networkFailures.length > MAX_LOG_ENTRIES) state.networkFailures.shift();
      }
      state.pendingRequests.delete(requestId);
    }
  }

  registerBindingHandler(webContents: WebContents, bindingName: string, handler: (payload: string) => void): void {
    const state = this.getOrInitState(webContents);
    state.bindingHandlers.set(bindingName, handler);
  }

  getConsoleLogs(webContents: WebContents): BrowserConsoleLogEntry[] {
    return [...this.getOrInitState(webContents).consoleLogs];
  }

  getNetworkFailures(webContents: WebContents): BrowserNetworkFailureEntry[] {
    return [...this.getOrInitState(webContents).networkFailures];
  }

  clearDiagnostics(webContents: WebContents): void {
    const state = this.getOrInitState(webContents);
    state.consoleLogs = [];
    state.networkFailures = [];
  }

  async sendCommand<T = Record<string, unknown>>(
    webContents: WebContents,
    method: string,
    params?: Record<string, unknown>,
  ): Promise<T> {
    await this.ensureAttached(webContents);
    return (await webContents.debugger.sendCommand(method, params)) as T;
  }

  async evaluateJson<T>(webContents: WebContents, expression: string, contextId?: number): Promise<T> {
    const res = await this.sendCommand<{
      result?: { value?: T };
      exceptionDetails?: { text?: string; exception?: { description?: string } };
    }>(webContents, 'Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
      ...(contextId !== undefined ? { contextId } : {}),
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || '页面脚本执行失败。');
    }
    return res.result?.value as T;
  }

  async createIsolatedWorld(webContents: WebContents, worldName: string): Promise<number> {
    const frameTree = await this.sendCommand<{ frameTree?: { frame?: { id?: string } } }>(
      webContents,
      'Page.getFrameTree',
    );
    const frameId = frameTree?.frameTree?.frame?.id;
    if (!frameId) throw new Error('无法获取当前页面主 Frame。');
    const created = await this.sendCommand<{ executionContextId: number }>(webContents, 'Page.createIsolatedWorld', {
      frameId,
      worldName,
      grantUniveralAccess: false,
    });
    return created.executionContextId;
  }

  private async resolveTargetPoint(
    webContents: WebContents,
    input: BrowserActInput,
    refMap: ReadonlyMap<string, CachedRefTarget>,
  ): Promise<{ x: number; y: number; backendNodeId?: number; objectId?: string }> {
    if (typeof input.x === 'number' && typeof input.y === 'number') {
      return { x: input.x, y: input.y };
    }

    let backendNodeId: number | undefined;
    if (input.ref) {
      const target = refMap.get(input.ref.trim());
      if (!target) {
        throw new Error(`未找到引用 ${input.ref}，请先调用 browser_snapshot 获取最新页面元素引用。`);
      }
      backendNodeId = target.backendDOMNodeId;
    } else if (input.selector) {
      const doc = await this.sendCommand<{ root?: { nodeId?: number } }>(webContents, 'DOM.getDocument', { depth: 0 });
      if (!doc.root?.nodeId) throw new Error('无法获取页面 DOM 根节点。');
      const queried = await this.sendCommand<{ nodeId?: number }>(webContents, 'DOM.querySelector', {
        nodeId: doc.root.nodeId,
        selector: input.selector,
      });
      if (!queried.nodeId) {
        throw new Error(`未找到选择器对应的元素：${input.selector}`);
      }
      const described = await this.sendCommand<{ node?: { backendNodeId?: number } }>(
        webContents,
        'DOM.describeNode',
        { nodeId: queried.nodeId },
      );
      backendNodeId = described.node?.backendNodeId;
    }

    if (!backendNodeId) {
      throw new Error('操作元素需要提供 ref、selector 或坐标 (x, y)。');
    }

    await this.sendCommand(webContents, 'DOM.scrollIntoViewIfNeeded', { backendNodeId }).catch(() => undefined);
    const resolved = await this.sendCommand<{ object?: { objectId?: string } }>(webContents, 'DOM.resolveNode', {
      backendNodeId,
    });
    const objectId = resolved.object?.objectId;

    const box = await this.sendCommand<{ model?: { content?: number[]; border?: number[] } }>(
      webContents,
      'DOM.getBoxModel',
      { backendNodeId },
    );
    const quad = box?.model?.content || box?.model?.border;
    if (!Array.isArray(quad) || quad.length < 8) {
      throw new Error('目标元素当前不可见或没有有效尺寸，无法定位点击坐标。');
    }
    const x = (quad[0]! + quad[2]! + quad[4]! + quad[6]!) / 4;
    const y = (quad[1]! + quad[3]! + quad[5]! + quad[7]!) / 4;
    return { x, y, backendNodeId, ...(objectId ? { objectId } : {}) };
  }

  private async dispatchClickAt(webContents: WebContents, x: number, y: number, clickCount = 1): Promise<void> {
    await this.sendCommand(webContents, 'Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x,
      y,
      button: 'none',
      clickCount: 0,
    });
    for (let i = 1; i <= clickCount; i += 1) {
      await this.sendCommand(webContents, 'Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x,
        y,
        button: 'left',
        clickCount: i,
      });
      await this.sendCommand(webContents, 'Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x,
        y,
        button: 'left',
        clickCount: i,
      });
    }
  }

  private async dispatchPressKey(webContents: WebContents, rawKey: string): Promise<void> {
    const normalized = rawKey.trim().toLowerCase();
    const mapped = SPECIAL_KEY_MAP[normalized];
    if (mapped) {
      await this.sendCommand(webContents, 'Input.dispatchKeyEvent', {
        type: 'rawKeyDown',
        key: mapped.key,
        code: mapped.code,
        windowsVirtualKeyCode: mapped.windowsVirtualKeyCode,
        nativeVirtualKeyCode: mapped.windowsVirtualKeyCode,
      });
      if (mapped.key === 'Enter' || mapped.key === ' ') {
        await this.sendCommand(webContents, 'Input.dispatchKeyEvent', {
          type: 'char',
          text: mapped.key === 'Enter' ? '\r' : ' ',
        });
      }
      await this.sendCommand(webContents, 'Input.dispatchKeyEvent', {
        type: 'keyUp',
        key: mapped.key,
        code: mapped.code,
        windowsVirtualKeyCode: mapped.windowsVirtualKeyCode,
        nativeVirtualKeyCode: mapped.windowsVirtualKeyCode,
      });
      return;
    }

    const ch = rawKey.slice(0, 1);
    if (!ch) return;
    await this.sendCommand(webContents, 'Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch });
    await this.sendCommand(webContents, 'Input.dispatchKeyEvent', { type: 'keyUp', key: ch });
  }

  async ensureLogicalViewport(webContents: WebContents, width = 1280, height = 800): Promise<boolean> {
    if (!webContents || webContents.isDestroyed()) return false;
    await this.ensureAttached(webContents);
    const dims = await this.evaluateJson<{ w: number; h: number }>(
      webContents,
      `({ w: window.innerWidth || 0, h: window.innerHeight || 0 })`,
    ).catch(() => ({ w: 0, h: 0 }));
    if (dims && dims.w >= 200 && dims.h >= 150) {
      return false;
    }
    await this.sendCommand(webContents, 'Emulation.setDeviceMetricsOverride', {
      width: Math.max(320, Math.round(width)),
      height: Math.max(240, Math.round(height)),
      deviceScaleFactor: 1,
      mobile: false,
    }).catch(() => undefined);
    await this.evaluateJson<boolean>(
      webContents,
      `new Promise((r) => { const t = setTimeout(() => r(true), 80); requestAnimationFrame(() => { clearTimeout(t); r(true); }); })`,
    ).catch(() => undefined);
    return true;
  }

  async clearLogicalViewport(webContents: WebContents): Promise<void> {
    if (!webContents || webContents.isDestroyed() || !this.isAttached(webContents)) return;
    await this.sendCommand(webContents, 'Emulation.clearDeviceMetricsOverride').catch(() => undefined);
  }

  private async extractResolvedLocator(
    webContents: WebContents,
    input: BrowserActInput,
    refMap: ReadonlyMap<string, CachedRefTarget>,
    objectId?: string,
  ): Promise<{ role?: string; name?: string; text?: string; fallback_css?: string } | undefined> {
    const refTarget = input.ref ? refMap.get(input.ref.trim()) : undefined;
    let role = refTarget?.role?.trim() || '';
    let name = refTarget?.name?.trim() || '';
    let text = '';
    let fallbackCss = typeof input.selector === 'string' && input.selector.trim() ? input.selector.trim() : '';

    if (objectId && !webContents.isDestroyed()) {
      const domMeta = await this.sendCommand<{ result?: { value?: Record<string, string> } }>(
        webContents,
        'Runtime.callFunctionOn',
        {
          objectId,
          returnByValue: true,
          functionDeclaration: `function() {
            const el = this;
            if (!el || el.nodeType !== 1) return {};
            const tag = (el.tagName || '').toLowerCase();
            const clean = (s) => String(s || '').replace(/\\s+/g, ' ').trim();
            const roleAttr = clean(el.getAttribute && el.getAttribute('role'));
            const inferredRole = roleAttr || (
              tag === 'button' ? 'button' :
              tag === 'a' ? 'link' :
              tag === 'select' ? 'combobox' :
              tag === 'textarea' ? 'textbox' :
              tag === 'input' ? (el.type === 'checkbox' ? 'checkbox' : el.type === 'radio' ? 'radio' : el.type === 'submit' || el.type === 'button' ? 'button' : 'textbox') :
              ''
            );
            const label = clean(
              (el.getAttribute && el.getAttribute('aria-label')) ||
              el.placeholder ||
              el.title ||
              el.innerText ||
              el.textContent
            ).slice(0, 80);
            let css = '';
            if (el.id && /^[a-zA-Z][\\w-]*$/.test(el.id)) {
              css = '#' + el.id;
            } else {
              const dtid = el.getAttribute && el.getAttribute('data-testid');
              if (dtid) {
                css = '[data-testid=' + JSON.stringify(dtid) + ']';
              } else if (el.getAttribute && el.getAttribute('name')) {
                css = tag + '[name=' + JSON.stringify(el.getAttribute('name')) + ']';
              } else if (typeof el.className === 'string' && el.className.trim()) {
                const classes = el.className.trim().split(/\\s+/).filter((c) => /^[a-zA-Z_-][\\w-]*$/.test(c)).slice(0, 2);
                if (classes.length) css = tag + '.' + classes.join('.');
              }
            }
            return { role: inferredRole, name: label, text: label, css };
          }`,
        },
      ).catch(() => undefined);
      const val = domMeta?.result?.value;
      if (val) {
        if (!role && val.role) role = val.role;
        if (!name && val.name) name = val.name;
        if (val.text) text = val.text;
        if (!fallbackCss && val.css) fallbackCss = val.css;
      }
    }

    if (!role && !name && !fallbackCss) return undefined;
    return {
      ...(role ? { role } : {}),
      ...(name ? { name } : {}),
      ...(text && text !== name ? { text } : {}),
      ...(fallbackCss ? { fallback_css: fallbackCss } : {}),
    };
  }

  async performAction(
    webContents: WebContents,
    input: BrowserActInput,
    refMap: ReadonlyMap<string, CachedRefTarget>,
    onCursorAction?: (event: { x: number; y: number; action: 'move' | 'click' | 'type' | 'scroll' }) => Promise<void> | void,
  ): Promise<{
    ok: boolean;
    navigated: boolean;
    url: string;
    title: string;
    resolved_locator?: { role?: string; name?: string; text?: string; fallback_css?: string };
  }> {
    await this.ensureAttached(webContents);
    const beforeUrl = webContents.getURL();
    let resolvedLocator: { role?: string; name?: string; text?: string; fallback_css?: string } | undefined;
    const waitCursorGlide = async (
      x: number,
      y: number,
      action: 'move' | 'click' | 'type' | 'scroll',
    ): Promise<void> => {
      if (!onCursorAction) return;
      await onCursorAction({ x: Math.round(x), y: Math.round(y), action });
      await new Promise((resolve) => setTimeout(resolve, 140));
    };

    if (input.action === 'scroll') {
      const dx = typeof input.delta_x === 'number' ? input.delta_x : 0;
      const dy = typeof input.delta_y === 'number' ? input.delta_y : 480;
      if (input.ref || input.selector) {
        const pt = await this.resolveTargetPoint(webContents, input, refMap);
        await waitCursorGlide(pt.x, pt.y, 'scroll');
        await this.sendCommand(webContents, 'Input.dispatchMouseEvent', {
          type: 'mouseWheel',
          x: pt.x,
          y: pt.y,
          deltaX: dx,
          deltaY: dy,
        });
      } else {
        const vp = await this.evaluateJson<{ w: number; h: number }>(
          webContents,
          `({ w: window.innerWidth || 1000, h: window.innerHeight || 700 })`,
        ).catch(() => ({ w: 1000, h: 700 }));
        await waitCursorGlide(vp.w * 0.56, vp.h * 0.52, 'scroll');
        await this.evaluateJson(webContents, `window.scrollBy(${JSON.stringify(dx)}, ${JSON.stringify(dy)})`);
      }
    } else if (input.action === 'press_key') {
      const key = input.key?.trim();
      if (!key) throw new Error('press_key 操作需要提供 key 参数。');
      if (input.ref || input.selector) {
        const pt = await this.resolveTargetPoint(webContents, input, refMap);
        await waitCursorGlide(pt.x, pt.y, 'type');
        if (pt.backendNodeId) {
          await this.sendCommand(webContents, 'DOM.focus', { backendNodeId: pt.backendNodeId }).catch(() => undefined);
        }
      }
      await this.dispatchPressKey(webContents, key);
    } else if (input.action === 'hover') {
      const pt = await this.resolveTargetPoint(webContents, input, refMap);
      await waitCursorGlide(pt.x, pt.y, 'move');
      await this.sendCommand(webContents, 'Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: pt.x,
        y: pt.y,
        button: 'none',
        clickCount: 0,
      });
    } else if (input.action === 'click' || input.action === 'double_click') {
      const pt = await this.resolveTargetPoint(webContents, input, refMap);
      resolvedLocator = await this.extractResolvedLocator(webContents, input, refMap, pt.objectId);
      await waitCursorGlide(pt.x, pt.y, 'click');
      await this.dispatchClickAt(webContents, pt.x, pt.y, input.action === 'double_click' ? 2 : 1);
    } else if (input.action === 'fill' || input.action === 'type') {
      const text = input.text ?? input.value ?? '';
      const pt = await this.resolveTargetPoint(webContents, input, refMap);
      resolvedLocator = await this.extractResolvedLocator(webContents, input, refMap, pt.objectId);
      await waitCursorGlide(pt.x, pt.y, 'type');
      await this.dispatchClickAt(webContents, pt.x, pt.y, 1);
      if (pt.backendNodeId) {
        await this.sendCommand(webContents, 'DOM.focus', { backendNodeId: pt.backendNodeId }).catch(() => undefined);
      }
      const shouldClear = input.action === 'fill' ? input.clear_first !== false : input.clear_first === true;
      if (shouldClear && pt.objectId) {
        await this.sendCommand(webContents, 'Runtime.callFunctionOn', {
          objectId: pt.objectId,
          functionDeclaration: `function() {
            if ('value' in this) {
              const proto = this.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
              const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
              if (setter) setter.call(this, '');
              else this.value = '';
              this.dispatchEvent(new Event('input', { bubbles: true }));
            } else if (this.isContentEditable) {
              this.textContent = '';
              this.dispatchEvent(new Event('input', { bubbles: true }));
            }
          }`,
        }).catch(() => undefined);
      }
      if (text) {
        await this.sendCommand(webContents, 'Input.insertText', { text }).catch(() => undefined);
        // In hidden background WebContentsViews (never focused by OS), Chromium may silently drop
        // Input.insertText. Verify the DOM value and fall back to native prototype setter + InputEvent
        // (compatible with React/Vue controlled inputs and contenteditable).
        if (pt.objectId) {
          await this.sendCommand(webContents, 'Runtime.callFunctionOn', {
            objectId: pt.objectId,
            arguments: [{ value: text }, { value: shouldClear }],
            functionDeclaration: `function(val, cleared) {
              if ('value' in this) {
                const current = String(this.value ?? '');
                if (cleared ? current === val : current.endsWith(val)) return;
                const next = cleared ? val : current + val;
                const proto = this.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
                const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
                if (setter) setter.call(this, next);
                else this.value = next;
                this.dispatchEvent(new InputEvent('input', { bubbles: true, data: val, inputType: 'insertText' }));
                this.dispatchEvent(new Event('change', { bubbles: true }));
              } else if (this.isContentEditable) {
                const current = String(this.textContent ?? '');
                if (cleared ? current === val : current.endsWith(val)) return;
                this.textContent = cleared ? val : current + val;
                this.dispatchEvent(new InputEvent('input', { bubbles: true, data: val, inputType: 'insertText' }));
              }
            }`,
          }).catch(() => undefined);
        }
      }
    } else if (input.action === 'select') {
      const targetVal = input.value ?? input.text ?? '';
      const pt = await this.resolveTargetPoint(webContents, input, refMap);
      resolvedLocator = await this.extractResolvedLocator(webContents, input, refMap, pt.objectId);
      await waitCursorGlide(pt.x, pt.y, 'click');
      if (!pt.objectId) throw new Error('无法定位下拉选择框节点。');
      const ok = await this.sendCommand<{ result?: { value?: boolean } }>(webContents, 'Runtime.callFunctionOn', {
        objectId: pt.objectId,
        arguments: [{ value: targetVal }],
        returnByValue: true,
        functionDeclaration: `function(val) {
          if (this.tagName !== 'SELECT') return false;
          const opts = Array.from(this.options || []);
          const matched = opts.find((o) => o.value === val || o.text.trim() === val || o.text.trim().includes(val));
          if (!matched) return false;
          this.value = matched.value;
          this.dispatchEvent(new Event('input', { bubbles: true }));
          this.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        }`,
      });
      if (!ok.result?.value) {
        throw new Error(`下拉框中未找到匹配选项：${targetVal}`);
      }
    } else if (input.action === 'upload') {
      const files = Array.isArray(input.file_paths) ? input.file_paths.filter((p) => typeof p === 'string' && p.trim()) : [];
      if (files.length === 0) throw new Error('upload 操作需要提供至少一个本地文件路径。');
      const pt = await this.resolveTargetPoint(webContents, input, refMap);
      if (!pt.backendNodeId) throw new Error('无法定位文件上传控件。');
      await this.sendCommand(webContents, 'DOM.setFileInputFiles', {
        backendNodeId: pt.backendNodeId,
        files,
      });
    }

    await new Promise((resolve) => setTimeout(resolve, 140));
    const afterUrl = webContents.isDestroyed() ? beforeUrl : webContents.getURL();
    const title = webContents.isDestroyed() ? '' : webContents.getTitle();
    return {
      ok: true,
      navigated: afterUrl !== beforeUrl,
      url: afterUrl,
      title,
      ...(resolvedLocator ? { resolved_locator: resolvedLocator } : {}),
    };
  }

  /**
   * Injects saved credentials directly into the current page's login inputs inside Electron Main.
   * Plaintext password never leaves main process and is never logged.
   */
  async autofillCredentials(
    webContents: WebContents,
    input: { username: string; password: string; submit?: boolean },
  ): Promise<{ ok: boolean; filled_username: boolean; filled_password: boolean; submitted: boolean }> {
    await this.ensureAttached(webContents);
    const contextId = await this.createIsolatedWorld(webContents, 'motusai-seed-autofill');
    const result = await this.evaluateJson<{
      filled_username: boolean;
      filled_password: boolean;
      submitted: boolean;
    }>(
      webContents,
      `((creds) => {
        const isVisible = (el) => {
          if (!el) return false;
          const rect = el.getBoundingClientRect();
          const style = window.getComputedStyle(el);
          return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
        };
        const setNativeValue = (el, val) => {
          const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
          el.focus();
          if (setter) setter.call(el, val);
          else el.value = val;
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        };

        const passwordInputs = Array.from(document.querySelectorAll('input[type="password"]')).filter(isVisible);
        const passwordEl = passwordInputs[0] || null;
        const scope = passwordEl?.form || document;
        const userCandidates = Array.from(
          scope.querySelectorAll('input[type="email"], input[type="tel"], input[type="text"], input:not([type])')
        ).filter((el) => isVisible(el) && !el.disabled && !el.readOnly && el !== passwordEl);
        const usernameEl =
          userCandidates.find((el) => /user|email|account|login|phone|mobile|账号|手机|邮箱/i.test(
            (el.name || '') + ' ' + (el.id || '') + ' ' + (el.placeholder || '') + ' ' + (el.getAttribute('autocomplete') || '')
          )) || userCandidates[0] || null;

        let filled_username = false;
        let filled_password = false;
        if (usernameEl && creds.username) {
          setNativeValue(usernameEl, creds.username);
          filled_username = true;
        }
        if (passwordEl && creds.password) {
          setNativeValue(passwordEl, creds.password);
          filled_password = true;
        }

        let submitted = false;
        if (creds.submit && (filled_username || filled_password)) {
          const form = passwordEl?.form || usernameEl?.form;
          const submitBtn = (form || document).querySelector(
            'button[type="submit"], input[type="submit"], button:not([type])'
          );
          if (submitBtn && isVisible(submitBtn)) {
            submitBtn.click();
            submitted = true;
          } else if (form) {
            form.requestSubmit ? form.requestSubmit() : form.submit();
            submitted = true;
          }
        }
        return { filled_username, filled_password, submitted };
      })(${JSON.stringify({ username: input.username, password: input.password, submit: Boolean(input.submit) })})`,
      contextId,
    );
    return { ok: result.filled_username || result.filled_password, ...result };
  }

  async captureScreenshot(
    webContents: WebContents,
    options?: { clip?: { x: number; y: number; width: number; height: number } },
  ): Promise<{ data: string; mimeType: 'image/jpeg' }> {
    await this.ensureAttached(webContents);
    const params: Record<string, unknown> = {
      format: 'jpeg',
      quality: 82,
    };
    if (options?.clip && options.clip.width > 0 && options.clip.height > 0) {
      params.clip = {
        x: Math.max(0, options.clip.x),
        y: Math.max(0, options.clip.y),
        width: Math.max(1, options.clip.width),
        height: Math.max(1, options.clip.height),
        scale: 1,
      };
    }
    const res = await this.sendCommand<{ data: string }>(webContents, 'Page.captureScreenshot', params);
    return { data: res.data, mimeType: 'image/jpeg' };
  }

  async readPageContent(
    webContents: WebContents,
    options?: { mode?: 'markdown' | 'text' | 'console' | 'network'; selector?: string; maxChars?: number },
  ): Promise<{ url: string; title: string; content: string; entries?: unknown[] }> {
    const mode = options?.mode ?? 'markdown';
    const maxChars = Math.max(200, Math.min(40_000, options?.maxChars ?? 12_000));
    const url = webContents.getURL();
    const title = webContents.getTitle();

    if (mode === 'console') {
      const entries = this.getConsoleLogs(webContents);
      return {
        url,
        title,
        content: entries.map((e) => `[${e.level}] ${e.text}`).join('\n').slice(0, maxChars),
        entries,
      };
    }
    if (mode === 'network') {
      const entries = this.getNetworkFailures(webContents);
      return {
        url,
        title,
        content: entries
          .map((e) => `${e.method} ${e.url} -> ${e.status ?? ''} ${e.errorText ?? ''}`.trim())
          .join('\n')
          .slice(0, maxChars),
        entries,
      };
    }

    const selectorJson = JSON.stringify(options?.selector?.trim() || '');
    const text = await this.evaluateJson<string>(
      webContents,
      `(() => {
        const root = ${selectorJson} ? document.querySelector(${selectorJson}) : (document.querySelector('main, article, [role="main"]') || document.body);
        if (!root) return '';
        if (${JSON.stringify(mode)} === 'text') {
          return (root.innerText || '').replace(/\\n{3,}/g, '\\n\\n').trim();
        }
        const lines = [];
        const walk = (el) => {
          if (!el || el.nodeType !== 1) return;
          const tag = el.tagName;
          if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'SVG') return;
          const style = window.getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden') return;
          if (/^H[1-6]$/.test(tag)) {
            const txt = (el.innerText || '').trim();
            if (txt) lines.push('#'.repeat(Number(tag[1])) + ' ' + txt);
            return;
          }
          if (tag === 'LI') {
            const txt = (el.innerText || '').replace(/\\s+/g, ' ').trim();
            if (txt) lines.push('- ' + txt);
            return;
          }
          if (tag === 'P' || tag === 'BLOCKQUOTE' || tag === 'PRE') {
            const txt = (el.innerText || '').trim();
            if (txt) lines.push(txt);
            return;
          }
          if (tag === 'TABLE') {
            const rows = Array.from(el.querySelectorAll('tr')).slice(0, 40);
            for (const row of rows) {
              const cells = Array.from(row.querySelectorAll('th, td')).map((c) => (c.innerText || '').replace(/\\s+/g, ' ').trim());
              if (cells.some(Boolean)) lines.push('| ' + cells.join(' | ') + ' |');
            }
            return;
          }
          for (const child of el.children) walk(child);
        };
        walk(root);
        const joined = lines.join('\\n\\n').trim();
        return joined || (root.innerText || '').replace(/\\n{3,}/g, '\\n\\n').trim();
      })()`,
    );

    return {
      url,
      title,
      content: (text || '').slice(0, maxChars),
    };
  }
}
