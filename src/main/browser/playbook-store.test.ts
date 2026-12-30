import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BrowserPlaybookStore,
  distillRecordedPlaybook,
  distillRecordedPlaybookWithSnapshots,
  parsePlaybookYaml,
  serializePlaybookYaml,
} from './playbook-store';
import { runBrowserPlaybook, type PlaybookExecutionDriver } from './playbook-runner';

describe('BrowserPlaybookStore & PlaybookRunner', () => {
  const dirs: string[] = [];

  afterEach(() => {
    while (dirs.length > 0) {
      const dir = dirs.pop()!;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('distills raw recordings by denoising clicks, coalescing typing, extracting parameters, and roundtripping YAML', () => {
    const draft = distillRecordedPlaybook({
      startUrl: 'https://oa.company.com/reports',
      pageTitle: '月度审批后台 - 企业OA',
      rawSteps: [
        {
          id: 'r1',
          action: 'click',
          intent: '点击查询月份输入框',
          locator: { role: 'textbox', name: '查询月份', fallback_css: 'input[name="month"]' },
        },
        {
          id: 'r2',
          action: 'fill',
          intent: '输入查询月份',
          locator: { role: 'textbox', name: '查询月份', fallback_css: 'input[name="month"]' },
          value: '2026-1',
        },
        {
          id: 'r3',
          action: 'fill',
          intent: '输入查询月份',
          locator: { role: 'textbox', name: '查询月份', fallback_css: 'input[name="month"]' },
          value: '2026-12',
        },
        {
          id: 'r4',
          action: 'click',
          intent: '点击导出报表',
          locator: { role: 'button', name: '导出报表', fallback_css: 'button.export' },
        },
        {
          id: 'r5',
          action: 'wait_download',
          intent: '等待导出文件下载完成',
          expect_download: 'report_file',
        },
      ],
    });

    // Prepended navigate + merged fill (click dropped, typing coalesced) + click with expect_download
    expect(draft.steps).toHaveLength(3);
    expect(draft.steps[0]?.action).toBe('navigate');
    expect(draft.steps[1]?.action).toBe('fill');
    expect(draft.steps[1]?.value).toBe('{{month}}');
    expect(draft.steps[2]?.action).toBe('click');
    expect(draft.steps[2]?.expect_download).toBe('report_file');

    expect(draft.inputs).toEqual([
      {
        key: 'month',
        label: '查询月份',
        type: 'date',
        default: '2026-12',
        example: '2026-12',
      },
    ]);
    expect(draft.outputs[0]).toMatchObject({ key: 'report_file', kind: 'file' });

    const root = mkdtempSync(join(tmpdir(), 'seed-pb-'));
    dirs.push(root);
    const store = new BrowserPlaybookStore(root);
    const saved = store.save(draft);
    const reloaded = store.get(saved.playbook.id);
    expect(reloaded?.playbook.name).toBe(draft.name);
    expect(reloaded?.playbook.steps).toHaveLength(3);
    expect(parsePlaybookYaml(serializePlaybookYaml(draft), draft.id).inputs[0]?.key).toBe('month');
  });

  it('executes deterministic fast lane with 0 LLM tokens and heals seamlessly on a broken locator', async () => {
    const playbook = distillRecordedPlaybook({
      startUrl: 'https://oa.company.com/reports',
      pageTitle: '报表中心',
      rawSteps: [
        {
          id: 'r1',
          action: 'fill',
          intent: '输入月份',
          locator: { role: 'textbox', name: '月份' },
          value: '2026-12',
        },
        {
          id: 'r2',
          action: 'click',
          intent: '点击查询按钮',
          locator: { role: 'button', name: '查询' },
        },
        {
          id: 'r3',
          action: 'extract',
          intent: '采集明细表',
          locator: { fallback_css: 'table.report' },
          extract_mode: 'table',
          extract_key: 'rows',
        },
      ],
    });

    const invokeBrowserTool = vi.fn(async (method: string, args: Record<string, unknown>) => {
      if (method === 'navigate') {
        return { tab_id: 'tab-9', url: args.url, title: '报表中心', loaded: true };
      }
      if (method === 'snapshot') {
        return {
          tab_id: 'tab-9',
          url: 'https://oa.company.com/reports',
          title: '报表中心',
          is_login_page: false,
          elements: [
            { ref: '@e1', role: 'textbox', name: '月份' },
            // Simulate button renamed so deterministic act fails and triggers self-healing
          ],
        };
      }
      if (method === 'act') {
        if (args.action === 'click' && !args.ref && !args.selector) {
          throw new Error('找不到「查询」按钮');
        }
        return { ok: true, tab_id: 'tab-9', url: 'https://oa.company.com/reports', title: '报表中心' };
      }
      return {};
    });

    const healStep = vi.fn(async () => ({ healed: true, tabId: 'tab-9' }));
    const driver: PlaybookExecutionDriver = {
      invokeBrowserTool,
      extractStructuredData: vi.fn(async () => ({
        columns: ['部门', '金额'],
        rows: [{ 部门: '华东', 金额: '12800' }],
      })),
      listCompletedDownloadsSince: () => [],
      healStep,
    };

    const result = await runBrowserPlaybook(playbook, { month: '2027-01' }, driver);
    expect(result.ok).toBe(true);
    expect(result.run_mode).toBe('healed');
    expect(result.healed_steps).toHaveLength(1);
    expect(result.healed_steps[0]?.intent).toBe('点击查询按钮');
    expect(healStep).toHaveBeenCalledTimes(1);
    expect(invokeBrowserTool).toHaveBeenCalledWith(
      'act',
      expect.objectContaining({ action: 'fill', ref: '@e1', text: '2027-01' }),
    );
    expect(result.outputs.rows).toEqual({
      columns: ['部门', '金额'],
      rows: [{ 部门: '华东', 金额: '12800' }],
    });
  });

  it('never writes plaintext passwords to YAML and isolates corrupted YAML files on disk', () => {
    const draft = distillRecordedPlaybook({
      startUrl: 'https://erp.company.com/login',
      pageTitle: 'ERP 登录',
      rawSteps: [
        {
          id: 'r1',
          action: 'handover_login',
          intent: '请完成密码登录，完成后将继续自动执行',
        },
        {
          id: 'r2',
          action: 'click',
          intent: '点击订单报表',
          locator: { role: 'link', name: '订单报表' },
        },
      ],
    });
    const yamlText = serializePlaybookYaml(draft);
    expect(yamlText).toContain('handover_login');
    expect(draft.steps.some((s) => s.action === 'handover_login')).toBe(true);

    const root = mkdtempSync(join(tmpdir(), 'seed-pb-corrupt-'));
    dirs.push(root);
    const store = new BrowserPlaybookStore(root);
    const saved = store.save(draft);
    // Inject a corrupted YAML file in the same playbooks directory
    writeFileSync(join(root, 'playbooks', 'broken.yaml'), ':::invalid_yaml:::\n\t[unclosed', 'utf8');

    const list = store.listSummaries();
    expect(list.map((item) => item.id)).toEqual([saved.playbook.id]);
  });

  it('enforces strict YAML security allowlists for plugin and workbench-bundled playbooks', async () => {
    // 1. Rejects unknown/unsupported action
    expect(() =>
      parsePlaybookYaml(`version: 1\nname: bad\nsteps:\n  - id: s1\n    action: eval_js\n    intent: run`),
    ).toThrow(/不支持的动作/);

    // 2. Rejects dangerous URI schemes in start_url or navigate step
    expect(() =>
      parsePlaybookYaml(
        `version: 1\nname: xss\nstart_url: javascript:alert(1)\nsteps:\n  - id: s1\n    action: navigate\n    url: javascript:alert(1)\n    intent: open`,
      ),
    ).toThrow(/不允许的协议/);

    // 3. Rejects hardcoded fill into a password field
    expect(() =>
      parsePlaybookYaml(
        `version: 1\nname: pwd\nstart_url: https://oa.company.com\nsteps:\n  - id: s1\n    action: fill\n    locator:\n      role: textbox\n      name: 登录密码\n    value: secret123\n    intent: 填写密码`,
      ),
    ).toThrow(/密码字段/);

    // 4. Rejects runtime parameter injection of forbidden URI scheme during replay
    const paramPlaybook = parsePlaybookYaml(
      `version: 1\nname: dynamic\nsteps:\n  - id: s1\n    action: navigate\n    url: "{{target_url}}"\n    intent: 打开目标页`,
    );
    const driver: PlaybookExecutionDriver = {
      invokeBrowserTool: vi.fn(async () => ({})),
      extractStructuredData: vi.fn(async () => null),
      listCompletedDownloadsSince: () => [],
    };
    const res = await runBrowserPlaybook(paramPlaybook, { target_url: 'file:///etc/passwd' }, driver);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/不安全/);
  });

  it('persists healed locator updates back to YAML while preserving all other step fields', () => {
    const draft = distillRecordedPlaybook({
      startUrl: 'https://oa.company.com/reports',
      pageTitle: '报表中心',
      rawSteps: [
        {
          id: 'r1',
          action: 'click',
          intent: '点击查询按钮',
          locator: { role: 'button', name: '查询', fallback_css: '#oldQueryBtn' },
        },
      ],
    });
    const root = mkdtempSync(join(tmpdir(), 'seed-pb-heal-'));
    dirs.push(root);
    const store = new BrowserPlaybookStore(root);
    const saved = store.save(draft);
    const clickStep = saved.playbook.steps.find((s) => s.action === 'click')!;

    const updated = store.applyLocatorUpdates(saved.playbook.id, [
      {
        step_id: clickStep.id,
        updated_locator: { role: 'button', name: '立即查询', fallback_css: '#newQueryBtnV2' },
      },
    ]);
    expect(updated).not.toBeNull();
    expect(updated!.yaml).toContain('立即查询');
    expect(updated!.yaml).toContain('#newQueryBtnV2');
    expect(updated!.yaml).not.toContain('#oldQueryBtn');

    const reloaded = store.get(saved.playbook.id)!;
    const reloadedStep = reloaded.playbook.steps.find((s) => s.id === clickStep.id)!;
    expect(reloadedStep.locator).toEqual({
      role: 'button',
      name: '立即查询',
      fallback_css: '#newQueryBtnV2',
    });
    expect(reloadedStep.intent).toBe(clickStep.intent);
  });

  it('stores visual snapshots in a sidecar .snapshots.json file, remaps distilled IDs, redacts password frames, and supports one-click clear', () => {
    const fakeJpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgc=';
    const { playbook, snapshots } = distillRecordedPlaybookWithSnapshots({
      startUrl: 'https://oa.company.com/orders',
      pageTitle: '订单后台',
      rawSteps: [
        { id: 'r1', action: 'handover_login', intent: '等待密码登录' },
        {
          id: 'r2',
          action: 'click',
          intent: '点击月份框',
          locator: { role: 'textbox', name: '月份', fallback_css: '#month' },
        },
        {
          id: 'r3',
          action: 'fill',
          intent: '在「月份」输入内容',
          locator: { role: 'textbox', name: '月份', fallback_css: '#month' },
          value: '2026-12',
        },
        {
          id: 'r4',
          action: 'click',
          intent: '点击「导出明细」',
          locator: { role: 'button', name: '导出明细', fallback_css: '#export' },
        },
        {
          id: 'r5',
          action: 'wait_download',
          intent: '等待下载文件「orders.csv」',
          expect_download: 'downloaded_file',
        },
      ],
      rawSnapshots: {
        __start__: {
          step_id: '__start__',
          data_url: fakeJpeg,
          captured_at: '2026-12-25T06:00:00Z',
        },
        // Even if rawSnapshots erroneously had a data_url on password step, distillation must redact it!
        r1: {
          step_id: 'r1',
          data_url: fakeJpeg,
          redacted_reason: 'password',
          captured_at: '2026-12-25T06:00:01Z',
        },
        r3: {
          step_id: 'r3',
          data_url: fakeJpeg,
          rect: { x: 120, y: 80, width: 180, height: 34 },
          viewport: { width: 1000, height: 700 },
          captured_at: '2026-12-25T06:00:02Z',
        },
        r4: {
          step_id: 'r4',
          data_url: fakeJpeg,
          rect: { x: 340, y: 80, width: 96, height: 34 },
          viewport: { width: 1000, height: 700 },
          captured_at: '2026-12-25T06:00:03Z',
        },
      },
    });

    // s1=navigate(__start__), s2=handover_login(redacted), s3=fill(r3), s4=click+download(r4)
    expect(playbook.steps.map((s) => s.id)).toEqual(['s1', 's2', 's3', 's4']);
    expect(snapshots.s1?.data_url).toBe(fakeJpeg);
    expect(snapshots.s2).toMatchObject({ step_id: 's2', redacted_reason: 'password' });
    expect(snapshots.s2?.data_url).toBeUndefined();
    expect(snapshots.s3?.rect?.x).toBe(120);
    expect(snapshots.s4?.rect?.x).toBe(340);

    const root = mkdtempSync(join(tmpdir(), 'seed-pb-snap-'));
    dirs.push(root);
    const store = new BrowserPlaybookStore(root);
    const saved = store.save(playbook, snapshots);

    // YAML remains 100% pure text with zero base64 embedded
    const yamlDisk = readFileSync(join(root, 'playbooks', `${saved.playbook.id}.yaml`), 'utf8');
    expect(yamlDisk).not.toContain('data:image/');
    expect(existsSync(join(root, 'playbooks', `${saved.playbook.id}.snapshots.json`))).toBe(true);

    // Summary reports snapshot_count and get() returns both YAML + sidecar snapshots
    const summaries = store.listSummaries();
    expect(summaries[0]?.snapshot_count).toBe(4);
    const loaded = store.get(saved.playbook.id)!;
    expect(loaded.snapshots.s4?.rect?.x).toBe(340);

    // Clearing snapshots removes sidecar file while leaving YAML intact
    expect(store.clearSnapshots(saved.playbook.id)).toBe(true);
    expect(existsSync(join(root, 'playbooks', `${saved.playbook.id}.snapshots.json`))).toBe(false);
    expect(store.get(saved.playbook.id)?.playbook.steps).toHaveLength(4);
    expect(store.listSummaries()[0]?.snapshot_count).toBeUndefined();

    // Deleting playbook cleans up both YAML and sidecar if present
    store.saveSnapshots(saved.playbook.id, snapshots);
    expect(existsSync(join(root, 'playbooks', `${saved.playbook.id}.snapshots.json`))).toBe(true);
    expect(store.delete(saved.playbook.id)).toBe(true);
    expect(existsSync(join(root, 'playbooks', `${saved.playbook.id}.snapshots.json`))).toBe(false);
  });

  it('automatically extracts final-page primary table and text with 0 tokens when no explicit extract step was recorded', async () => {
    const playbook = distillRecordedPlaybook({
      startUrl: 'https://oa.company.com/orders',
      pageTitle: '订单报表',
      rawSteps: [
        {
          id: 'r1',
          action: 'fill',
          intent: '在「查询月份」输入内容',
          locator: { role: 'textbox', name: '查询月份' },
          value: '2026-12',
        },
        {
          id: 'r2',
          action: 'click',
          intent: '点击「查询订单」',
          locator: { role: 'button', name: '查询订单' },
        },
      ],
    });

    const extractStructuredData = vi.fn(async () => ({
      primary_table: {
        title: '待发货订单表',
        columns: ['单号', '月份'],
        row_count: 1,
        rows: [{ 单号: 'SO-001', 月份: '2027-02' }],
      },
      tables: [
        {
          title: '待发货订单表',
          columns: ['单号', '月份'],
          row_count: 1,
          rows: [{ 单号: 'SO-001', 月份: '2027-02' }],
        },
      ],
      text: '待发货订单表 SO-001 2027-02',
    }));

    const driver: PlaybookExecutionDriver = {
      invokeBrowserTool: vi.fn(async (method: string, args: Record<string, unknown>) => {
        if (method === 'navigate') return { tab_id: 'tab-7', url: args.url, title: '订单报表' };
        if (method === 'snapshot') {
          return {
            tab_id: 'tab-7',
            url: 'https://oa.company.com/orders',
            title: '订单报表',
            is_login_page: false,
            elements: [
              { ref: '@e1', role: 'textbox', name: '查询月份' },
              { ref: '@e2', role: 'button', name: '查询订单' },
            ],
          };
        }
        return { ok: true, tab_id: 'tab-7', url: 'https://oa.company.com/orders', title: '订单报表' };
      }),
      extractStructuredData,
      listCompletedDownloadsSince: () => [],
    };

    const result = await runBrowserPlaybook(playbook, { month: '2027-02' }, driver);
    expect(result.ok).toBe(true);
    expect(extractStructuredData).toHaveBeenCalledWith({ tabId: 'tab-7', mode: 'auto' });
    expect(result.outputs.page_table).toMatchObject({
      title: '待发货订单表',
      row_count: 1,
      rows: [{ 单号: 'SO-001', 月份: '2027-02' }],
    });
    expect(result.outputs.result).toMatchObject({
      status: 'completed',
      text: '待发货订单表 SO-001 2027-02',
    });
  });

  it('parses wait_for steps, retries delayed SPA extract and semantic locator matching', async () => {
    const yaml = [
      'version: 1',
      'name: AFU SPA 异步取数',
      'description: 等待 SPA 表格出现并抓取',
      'site_origin: http://192.168.2.58:18292',
      'start_url: http://192.168.2.58:18292/workbench',
      'risk_level: read',
      'steps:',
      '  - id: s1',
      '    action: navigate',
      '    url: http://192.168.2.58:18292/workbench',
      '    intent: 打开工作台',
      '  - id: s2',
      '    action: wait_for',
      '    wait_for_selector: table',
      '    timeout_ms: 3000',
      '    intent: 等待异步表格加载',
      '  - id: s3',
      '    action: click',
      '    locator:',
      '      role: button',
      '      name: 工厂成品库存',
      '    timeout_ms: 2000',
      '    intent: 点击延迟渲染的左侧菜单',
      '  - id: s4',
      '    action: extract',
      '    extract_key: inventory',
      '    extract_mode: table',
      '    timeout_ms: 2000',
      '    intent: 采集库存明细表',
    ].join('\n');

    const playbook = parsePlaybookYaml(yaml);
    expect(playbook.steps[1]).toMatchObject({
      action: 'wait_for',
      wait_for_selector: 'table',
      timeout_ms: 3000,
    });

    let snapCalls = 0;
    let extractCalls = 0;
    const invokeBrowserTool = vi.fn(async (method: string, args: Record<string, unknown>) => {
      if (method === 'navigate') {
        return { tab_id: 'tab-spa', url: args.url ?? 'http://192.168.2.58:18292/workbench', title: 'AFU' };
      }
      if (method === 'snapshot') {
        snapCalls += 1;
        return {
          tab_id: 'tab-spa',
          url: 'http://192.168.2.58:18292/workbench',
          title: 'AFU',
          is_login_page: false,
          elements: snapCalls >= 2 ? [{ ref: '@e5', role: 'button', name: '工厂成品库存' }] : [],
        };
      }
      return { ok: true, tab_id: 'tab-spa', url: 'http://192.168.2.58:18292/workbench', title: 'AFU' };
    });
    const extractStructuredData = vi.fn(async () => {
      extractCalls += 1;
      if (extractCalls < 2) return { text: '' };
      return {
        columns: ['SKU', '库存'],
        row_count: 1,
        rows: [{ SKU: 'AFU-001', 库存: '120' }],
      };
    });

    const result = await runBrowserPlaybook(playbook, {}, {
      invokeBrowserTool,
      extractStructuredData,
      listCompletedDownloadsSince: () => [],
    });

    expect(result.ok).toBe(true);
    expect(snapCalls).toBe(2);
    expect(extractCalls).toBe(2);
    expect(invokeBrowserTool).toHaveBeenCalledWith(
      'navigate',
      expect.objectContaining({ action: 'wait', wait_for_selector: 'table', required: true }),
    );
    expect(result.outputs.inventory).toMatchObject({
      row_count: 1,
      rows: [{ SKU: 'AFU-001', 库存: '120' }],
    });
  });

  it('parses and runs linear scroll and capture_long_screenshot steps and enforces strict tab download timeouts', async () => {
    const yaml = [
      'version: 1',
      'name: 简历长截图采集',
      'site_origin: https://hr.example.com',
      'start_url: https://hr.example.com/resume/101',
      'risk_level: read',
      'steps:',
      '  - id: s1',
      '    action: navigate',
      '    url: https://hr.example.com/resume/101',
      '    on_login_required: handover',
      '    intent: 打开候选人简历页',
      '  - id: s2',
      '    action: scroll',
      '    scroll_container: ".resume-scroll"',
      '    delta_y: 320',
      '    wait_ms: 10',
      '    intent: 预热滚动容器',
      '  - id: s3',
      '    action: capture_long_screenshot',
      '    target: ".resume-detail"',
      '    scroll_container: ".resume-scroll"',
      '    max_frames: 25',
      '    max_height: 20000',
      '    wait_ms: 200',
      '    output_key: resume_image',
      '    intent: 截取完整简历长图',
    ].join('\n');

    const playbook = parsePlaybookYaml(yaml);
    expect(playbook.steps[1]).toMatchObject({
      action: 'scroll',
      scroll_container: '.resume-scroll',
      delta_y: 320,
    });
    expect(playbook.steps[2]).toMatchObject({
      action: 'capture_long_screenshot',
      target: '.resume-detail',
      scroll_container: '.resume-scroll',
      max_frames: 25,
      max_height: 20000,
      output_key: 'resume_image',
    });

    const invokeBrowserTool = vi.fn(async (method: string, args: Record<string, unknown>) => {
      if (method === 'navigate') {
        return { tab_id: 'tab_bg_1', url: args.url, title: '简历详情' };
      }
      if (method === 'snapshot') {
        return { tab_id: 'tab_bg_1', url: 'https://hr.example.com/login', title: '登录', is_login_page: true, elements: [] };
      }
      if (method === 'handover') {
        return { resumed: true, reason: 'user_confirmed', url: 'https://hr.example.com/resume/101', title: '简历详情' };
      }
      if (method === 'act') {
        return { ok: true, tab_id: 'tab_bg_1', url: 'https://hr.example.com/resume/101', title: '简历详情' };
      }
      if (method === 'capture_long_screenshot') {
        return {
          ok: true,
          tab_id: 'tab_bg_1',
          save_path: '/tmp/resume-long.jpg',
          mime_type: 'image/jpeg',
          frames_captured: 4,
          reached_end: true,
          stop_reason: 'reached_bottom',
        };
      }
      return { ok: true };
    });

    // Background mode with onLoginRequired: 'handover' pauses for login takeover and continues on the same tab!
    const res = await runBrowserPlaybook(
      playbook,
      {},
      {
        invokeBrowserTool,
        extractStructuredData: vi.fn(async () => ({})),
        listCompletedDownloadsSince: () => [],
      },
      { tabId: 'tab_bg_1', silentBackground: true, onLoginRequired: 'handover' },
    );

    expect(res.ok).toBe(true);
    expect(res.tab_id).toBe('tab_bg_1');
    expect(invokeBrowserTool).toHaveBeenCalledWith(
      'handover',
      expect.objectContaining({ tab_id: 'tab_bg_1', reason: 'login' }),
    );
    expect(invokeBrowserTool).toHaveBeenCalledWith(
      'capture_long_screenshot',
      expect.objectContaining({
        tab_id: 'tab_bg_1',
        target: '.resume-detail',
        scroll_container: '.resume-scroll',
        max_frames: 25,
      }),
    );
    expect(res.outputs.resume_image).toMatchObject({
      save_path: '/tmp/resume-long.jpg',
      frames_captured: 4,
      reached_end: true,
    });

    // wait_download must explicitly fail with DOWNLOAD_TIMEOUT when no download arrives on the target tab
    const dlPlaybook = parsePlaybookYaml(
      [
        'version: 1',
        'name: 等待下载超时测试',
        'site_origin: https://hr.example.com',
        'start_url: https://hr.example.com/resume/101',
        'steps:',
        '  - id: d1',
        '    action: wait_download',
        '    timeout_ms: 1000',
        '    expect_download: resume_pdf',
        '    intent: 等待简历 PDF 下载',
      ].join('\n'),
    );
    const listDownloads = vi.fn(() => []);
    const dlRes = await runBrowserPlaybook(
      dlPlaybook,
      {},
      {
        invokeBrowserTool: vi.fn(async () => ({ ok: true })),
        extractStructuredData: vi.fn(async () => ({})),
        listCompletedDownloadsSince: listDownloads,
      },
      { tabId: 'tab_bg_1' },
    );
    expect(dlRes.ok).toBe(false);
    expect(dlRes.error).toContain('DOWNLOAD_TIMEOUT');
    expect(listDownloads).toHaveBeenCalledWith(expect.any(Number), { tabId: 'tab_bg_1' });
  });

  it('prefers complete progressive MP4 over larger video-only M4S segments in save_media', async () => {
    const pb = parsePlaybookYaml(
      [
        'version: 1',
        'name: 保存页面完整视频',
        'steps:',
        '  - id: m1',
        '    action: save_media',
        '    media_kind: video',
        '    prefer: largest',
        '    output_key: saved_video',
      ].join('\n'),
    );
    const invokeBrowserTool = vi.fn(async (method: string, args: Record<string, unknown>) => {
      if (method === 'read') {
        return {
          tab_id: 'tab_xhs',
          media: {
            drm_detected: false,
            resources: [
              {
                resource_id: 'media_m4s',
                url: 'https://cdn.example.com/stream_3081.m4s',
                kind: 'video',
                format: 'm4s',
                content_length: 14_386_428,
                drm_protected: false,
              },
              {
                resource_id: 'media_mp4',
                url: 'https://cdn.example.com/full_259.mp4',
                kind: 'video',
                format: 'mp4',
                drm_protected: false,
              },
              {
                resource_id: 'media_m4a',
                url: 'https://cdn.example.com/audio_103.m4a',
                kind: 'audio',
                format: 'm4a',
                content_length: 4_100_000,
                drm_protected: false,
              },
            ],
          },
        };
      }
      if (method === 'save_media') {
        return {
          ok: true,
          tab_id: 'tab_xhs',
          resource_id: args.resource_id,
          filename: 'note.mp4',
          save_path: '/tmp/note.mp4',
          mime_type: 'video/mp4',
          bytes: 15_785_938,
        };
      }
      return { ok: true };
    });

    const res = await runBrowserPlaybook(
      pb,
      {},
      {
        invokeBrowserTool,
        extractStructuredData: vi.fn(async () => ({})),
        listCompletedDownloadsSince: () => [],
      },
      { tabId: 'tab_xhs', silentBackground: true },
    );

    expect(res.ok).toBe(true);
    expect(invokeBrowserTool).toHaveBeenCalledWith(
      'save_media',
      expect.objectContaining({ tab_id: 'tab_xhs', resource_id: 'media_mp4' }),
    );
    expect(res.outputs.saved_video).toMatchObject({
      resource_id: 'media_mp4',
      save_path: '/tmp/note.mp4',
      bytes: 15_785_938,
    });
  });
});
