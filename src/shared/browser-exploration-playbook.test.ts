import { describe, expect, it } from 'vitest';
import { distillExplorationToPlaybook } from './browser-exploration-playbook';

describe('distillExplorationToPlaybook', () => {
  it('distills an AI exploration click + read sequence into a 0-Token YAML playbook with SPA wait_for', () => {
    const draft = distillExplorationToPlaybook({
      goal: '请帮我打开工厂成品库存并提取前 5 条库存表格',
      startUrl: 'http://192.168.2.58:18292/workbench',
      pageTitle: 'AFU Agent OS',
      idFactory: () => 'pb_exp_test01',
      steps: [
        {
          action: 'click',
          locator: { role: 'menuitem', name: '工厂成品库存' },
          intent: '点击「工厂成品库存」',
        },
        {
          action: 'extract',
          extract_mode: 'table',
          extract_key: 'inventory_table',
        },
      ],
    });

    expect(draft).not.toBeNull();
    expect(draft!.playbook.id).toBe('pb_exp_test01');
    expect(draft!.playbook.site_origin).toBe('http://192.168.2.58:18292');
    expect(draft!.playbook.risk_level).toBe('read');
    expect(draft!.playbook.steps.map((s) => s.action)).toEqual([
      'navigate',
      'click',
      'wait_for',
      'extract',
    ]);
    expect(draft!.playbook.steps[2]?.wait_for_selector).toBe('table');
    expect(draft!.playbook.outputs).toEqual([
      expect.objectContaining({ key: 'inventory_table', kind: 'table' }),
    ]);
    expect(draft!.yaml).toContain('wait_for_selector: table');
    expect(draft!.yaml).toContain('工厂成品库存');
    expect(draft!.playbook.name).toBe('AFU Agent OS · 工厂成品库存');
  });

  it('collapses repeated consecutive extracts on the same page into one best table extract and strips verbose coordinator framing', () => {
    const draft = distillExplorationToPlaybook({
      goal: '在已打开的「Wave3 企业发货协同门户」(http://127.0.0.1:9999/portal) 页面中点击成品发货看板并读取表格',
      startUrl: 'http://127.0.0.1:9999/portal',
      pageTitle: 'Wave3 企业发货协同门户',
      steps: [
        { action: 'click', locator: { role: 'menuitem', name: '成品发货看板' } },
        { action: 'wait_for', wait_for_selector: '#shipmentsTable tbody tr' },
        { action: 'extract', extract_mode: 'table', extract_key: 'extracted_table' },
        { action: 'extract', extract_mode: 'text', extract_key: 'page_content' },
        { action: 'extract', extract_mode: 'table', extract_key: 'extracted_table' },
        { action: 'extract', extract_mode: 'text', extract_key: 'page_content' },
      ],
    });
    expect(draft).not.toBeNull();
    expect(draft!.playbook.steps.map((s) => s.action)).toEqual(['navigate', 'click', 'wait_for', 'extract']);
    expect(draft!.playbook.outputs).toHaveLength(1);
    expect(draft!.playbook.outputs[0]?.kind).toBe('table');
    expect(draft!.playbook.name).toBe('Wave3 企业发货协同门户 · 成品发货看板');
  });

  it('drops redundant retry click + wait_for + extract tail loops on the same menu target', () => {
    const draft = distillExplorationToPlaybook({
      goal: '点击成品发货看板读取全部单据',
      startUrl: 'http://127.0.0.1:9999/portal',
      pageTitle: 'Wave3 企业发货协同门户',
      steps: [
        { action: 'click', locator: { role: 'menuitem', name: '成品发货看板' } },
        { action: 'wait_for', wait_for_selector: '#shipmentsTable' },
        { action: 'extract', extract_mode: 'table', extract_key: 'extracted_table' },
        { action: 'wait_for', wait_for_text: 'SHP-2026' },
        { action: 'extract', extract_mode: 'text', extract_key: 'page_content' },
        { action: 'click', locator: { role: 'menuitem', name: '成品发货看板' } },
        { action: 'wait_for', wait_for_text: 'SHP-2026' },
        { action: 'extract', extract_mode: 'text', extract_key: 'page_content' },
      ],
    });
    expect(draft).not.toBeNull();
    expect(draft!.playbook.steps.map((s) => s.action)).toEqual(['navigate', 'click', 'wait_for', 'extract']);
    expect(draft!.playbook.outputs).toHaveLength(1);
    expect(draft!.yaml).not.toContain('SHP-2026');
  });

  it('redacts password fills into handover_login and parameterizes business inputs', () => {
    const draft = distillExplorationToPlaybook({
      goal: '登录并按月份查询 2026-11 订单',
      startUrl: 'https://erp.example.com/orders',
      steps: [
        {
          action: 'fill',
          locator: { role: 'textbox', name: '登录密码' },
          value: 'SuperSecret123!',
          is_password: true,
        },
        {
          action: 'click',
          locator: { role: 'textbox', name: '需求月份' },
        },
        {
          action: 'fill',
          locator: { role: 'textbox', name: '需求月份' },
          value: '2026-11',
        },
        {
          action: 'click',
          locator: { role: 'button', name: '查询' },
        },
        {
          action: 'extract',
          extract_mode: 'table',
        },
      ],
    });

    expect(draft).not.toBeNull();
    expect(draft!.yaml).not.toContain('SuperSecret123!');
    expect(draft!.playbook.steps.some((s) => s.action === 'handover_login')).toBe(true);
    expect(draft!.playbook.inputs).toEqual([
      expect.objectContaining({ key: 'month', type: 'date', default: '2026-11' }),
    ]);
    // Focus click right before fill on the same field should be collapsed
    expect(draft!.playbook.steps.filter((s) => s.action === 'click')).toHaveLength(1);
    expect(draft!.playbook.steps.find((s) => s.action === 'fill')?.value).toBe('{{month}}');
  });

  it('returns null when only a bare navigation occurred without interaction or extraction', () => {
    const draft = distillExplorationToPlaybook({
      goal: '随便打开一个网页',
      startUrl: 'https://example.com',
      steps: [{ action: 'navigate', url: 'https://example.com' }],
    });
    expect(draft).toBeNull();
  });
});
