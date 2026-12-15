// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ComponentProvider,
  ModelPicker,
  buildAgentPickerModels as buildSdkAgentPickerModels,
  isPointInSafeTriangle,
  resolvePreferredThinkingLevel,
  type PickerModel,
} from '@motus-ai/seed-sdk/react';
import { createInstance } from 'i18next';
import { buildAgentCapabilityLabels, buildAgentPickerModels } from './agent-model-picker';
import { seedI18nResources } from '../i18n/resources';

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

const SAMPLE_MODELS: PickerModel[] = [
  {
    id: '__default__',
    name: '默认模型',
    description: '跟随全局默认 · Claude Sonnet 4',
  },
  {
    id: 'claude-sonnet-4',
    name: 'Claude Sonnet 4',
    provider: 'Anthropic',
    description: '支持视觉理解 · 支持深度思考',
  },
  {
    id: 'deepseek-r1',
    name: 'DeepSeek R1',
    provider: 'DeepSeek',
    description: '纯文本对话 · 支持深度思考',
  },
];

describe('ModelPicker global component', () => {
  afterEach(() => {
    cleanup();
  });

  it('opens a portal listbox in document.body, filters by search, and emits onChange', () => {
    const onChange = vi.fn();
    render(
      <ModelPicker
        models={SAMPLE_MODELS}
        value="__default__"
        onChange={onChange}
        ariaLabelPrefix="默认模型"
      />,
    );

    const trigger = screen.getByRole('button', { name: '默认模型: 默认模型' });
    expect(trigger).toBeTruthy();

    fireEvent.click(trigger);

    const listbox = screen.getByRole('listbox', { name: '默认模型' });
    expect(document.body.contains(listbox)).toBe(true);
    expect(screen.getByRole('option', { name: /Claude Sonnet 4/ })).toBeTruthy();
    expect(screen.getByRole('option', { name: /DeepSeek R1/ })).toBeTruthy();

    const searchInput = screen.getByPlaceholderText('搜索模型…');
    fireEvent.change(searchInput, { target: { value: 'deepseek' } });
    expect(screen.queryByRole('option', { name: /Claude Sonnet 4/ })).toBeNull();
    const deepseekOption = screen.getByRole('option', { name: /DeepSeek R1/ });

    fireEvent.click(deepseekOption);
    expect(onChange).toHaveBeenCalledWith('deepseek-r1');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('supports keyboard ArrowDown, Enter, and Escape navigation', () => {
    const onChange = vi.fn();
    render(<ModelPicker models={SAMPLE_MODELS} defaultValue="__default__" onChange={onChange} />);

    const trigger = screen.getByRole('button', { name: /模型: 默认模型/ });
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });

    const searchInput = screen.getByPlaceholderText('搜索模型…');
    fireEvent.keyDown(searchInput, { key: 'ArrowDown' });
    fireEvent.keyDown(searchInput, { key: 'Enter' });

    expect(onChange).toHaveBeenCalledWith('claude-sonnet-4');
    expect(screen.queryByRole('listbox')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /模型: Claude Sonnet 4/ }));
    const reopenedInput = screen.getByPlaceholderText('搜索模型…');
    fireEvent.keyDown(reopenedInput, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('prevents opening when disabled', () => {
    render(<ModelPicker models={SAMPLE_MODELS} value="__default__" disabled />);
    const trigger = screen.getByRole('button', { name: /模型: 默认模型/ }) as HTMLButtonElement;
    expect(trigger.disabled).toBe(true);
    fireEvent.click(trigger);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('applies Liquid Glass backdrop surface styling when surfaceVariant is glass', () => {
    render(
      <ModelPicker
        models={SAMPLE_MODELS}
        value="__default__"
        surfaceVariant="glass"
        appearance="light"
        searchable={false}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /模型: 默认模型/ }));
    const surface = document.body.querySelector('[data-surface="glass"]') as HTMLDivElement | null;
    expect(surface).toBeTruthy();
    expect(String(surface?.style.backdropFilter)).toContain('blur(24px)');
    expect(screen.queryByPlaceholderText('搜索模型…')).toBeNull();
  });

  it('resolves preferred thinking level to medium first, then defaultEffort, then middle non-off level', () => {
    expect(resolvePreferredThinkingLevel(['off', 'low', 'medium', 'high'])).toBe('medium');
    expect(resolvePreferredThinkingLevel(['off', 'low', 'medium', 'high'], 'high')).toBe('high');
    expect(resolvePreferredThinkingLevel(['low', 'high', 'max'], '', 'high')).toBe('high');
    expect(resolvePreferredThinkingLevel(['low', 'high', 'max'])).toBe('high');
    expect(resolvePreferredThinkingLevel(['none', 'low', 'high'])).toBe('low');
    expect(resolvePreferredThinkingLevel(['off'])).toBe('');
  });

  it('closes immediately when selecting any model, while exposing DiscreteSlider inside hover side detail card', () => {
    const THINKING_MODELS: PickerModel[] = [
      {
        id: 'claude-sonnet-4',
        name: 'Claude Sonnet 4',
        provider: 'Anthropic',
        thinkingLevels: ['off', 'low', 'medium', 'high'],
        capabilities: [
          { id: 'vision', label: '视觉' },
          { id: 'thinking', label: '深度思考' },
        ],
      },
      {
        id: 'deepseek-chat',
        name: 'DeepSeek Chat',
        provider: 'DeepSeek',
        thinkingLevels: ['off'],
        capabilities: [{ id: 'text', label: '仅文本' }],
      },
    ];
    const onChange = vi.fn();
    const onThinkingChange = vi.fn();
    render(
      <ModelPicker
        models={THINKING_MODELS}
        value="claude-sonnet-4"
        onChange={onChange}
        thinkingValue=""
        onThinkingChange={onThinkingChange}
        ariaLabelPrefix="默认模型"
      />,
    );

    const trigger = screen.getByRole('button', { name: '默认模型: Claude Sonnet 4' });
    fireEvent.click(trigger);

    // Side detail card is hidden when initially opened (revealed only on hover or keyboard navigation)
    expect(document.querySelector('[data-slot="model-picker-detail-card"]')).toBeNull();

    fireEvent.pointerMove(screen.getByRole('option', { name: /Claude Sonnet 4/ }));
    const card = document.querySelector('[data-slot="model-picker-detail-card"]') as HTMLElement;
    expect(card).toBeTruthy();

    const slider = screen.getByRole('slider', { name: '思考等级' }) as HTMLInputElement;
    expect(slider).toBeTruthy();

    // Pressing ArrowRight on the slider itself must not close or move the listbox highlight
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(screen.getByRole('listbox')).toBeTruthy();

    // Selecting a thinking level emits onThinkingChange without closing
    fireEvent.change(slider, { target: { value: '3' } });
    expect(onThinkingChange).toHaveBeenCalledWith('high');
    expect(screen.getByRole('listbox')).toBeTruthy();

    // Clicking a model row selects it and immediately closes both the panel and detail card
    fireEvent.click(screen.getByRole('option', { name: /DeepSeek Chat/ }));
    expect(onChange).toHaveBeenCalledWith('deepseek-chat');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(document.querySelector('[data-slot="model-picker-detail-card"]')).toBeNull();
  });

  it('hides detail card and snaps highlight back to selected option when pointer leaves list and card', () => {
    vi.useFakeTimers();
    try {
      render(
        <ModelPicker
          models={[
            {
              id: 'gpt-6-luna',
              name: 'GPT-6 Luna',
              thinkingLevels: ['off', 'medium', 'high'],
              capabilities: [{ id: 'vision', label: '视觉' }],
            },
            {
              id: 'deepseek-r1',
              name: 'DeepSeek R1',
              thinkingLevels: ['low', 'high'],
              capabilities: [{ id: 'text', label: '仅文本' }],
            },
          ]}
          value="gpt-6-luna"
          thinkingValue="medium"
          onThinkingChange={vi.fn()}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: /模型: GPT-6 Luna/ }));
      const searchInput = screen.getByPlaceholderText('搜索模型…');
      const listbox = screen.getByRole('listbox');
      expect(document.querySelector('[data-slot="model-picker-detail-card"]')).toBeNull();

      // Hovering DeepSeek R1 shows detail card and moves active highlight to DeepSeek R1
      const deepseekOption = screen.getByRole('option', { name: /DeepSeek R1/ });
      const gptOption = screen.getByRole('option', { name: /GPT-6 Luna/ });
      fireEvent.pointerMove(deepseekOption);
      expect(searchInput.getAttribute('aria-activedescendant')).toBe(deepseekOption.id);
      const card = document.querySelector('[data-slot="model-picker-detail-card"]') as HTMLElement;
      expect(card).toBeTruthy();

      // Moving from listbox into detail card keeps detail card visible past grace delay
      fireEvent.pointerLeave(listbox);
      fireEvent.pointerEnter(card);
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(document.querySelector('[data-slot="model-picker-detail-card"]')).toBeTruthy();
      expect(searchInput.getAttribute('aria-activedescendant')).toBe(deepseekOption.id);

      // Leaving detail card hides it after grace delay and snaps highlight back to selected GPT-6 Luna
      fireEvent.pointerLeave(card);
      act(() => {
        vi.advanceTimersByTime(160);
      });
      expect(document.querySelector('[data-slot="model-picker-detail-card"]')).toBeNull();
      expect(searchInput.getAttribute('aria-activedescendant')).toBe(gptOption.id);
    } finally {
      vi.useRealTimers();
    }
  });

  it('switches to hovered model automatically when dragging or changing slider in hover side card', () => {
    const onChange = vi.fn();
    const onThinkingChange = vi.fn();
    render(
      <ModelPicker
        models={[
          {
            id: 'gpt-6-luna',
            name: 'GPT-6 Luna',
            thinkingLevels: ['off', 'low', 'medium', 'high'],
            capabilities: [{ id: 'vision', label: '视觉' }],
          },
          {
            id: 'deepseek-r1',
            name: 'DeepSeek R1',
            thinkingLevels: ['low', 'high', 'max'],
            defaultThinkingLevel: 'high',
            capabilities: [
              { id: 'text', label: '仅文本' },
              { id: 'thinking', label: '深度思考' },
            ],
          },
        ]}
        value="gpt-6-luna"
        onChange={onChange}
        thinkingValue="medium"
        onThinkingChange={onThinkingChange}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /模型: GPT-6 Luna/ }));
    fireEvent.pointerMove(screen.getByRole('option', { name: /DeepSeek R1/ }));

    const card = document.querySelector('[data-slot="model-picker-detail-card"]') as HTMLElement;
    const tagTexts = Array.from(card.querySelectorAll('[data-slot="model-picker-capability-tag"]')).map(
      (el) => el.textContent,
    );
    expect(tagTexts).toEqual(['仅文本', '深度思考']);

    const slider = screen.getByRole('slider', { name: '思考等级' }) as HTMLInputElement;
    fireEvent.change(slider, { target: { value: '2' } });
    expect(onChange).toHaveBeenCalledWith('deepseek-r1');
    expect(onThinkingChange).toHaveBeenCalledWith('max');
  });

  it('renders selected thinking level badge inside trigger button (defaulting to medium)', () => {
    render(
      <ModelPicker
        models={[
          {
            id: 'claude-sonnet-4',
            name: 'Claude Sonnet 4',
            thinkingLevels: ['off', 'medium', 'high'],
          },
        ]}
        value="claude-sonnet-4"
        thinkingValue=""
        onThinkingChange={vi.fn()}
      />,
    );

    const badge = document.querySelector('[data-slot="model-picker-thinking-badge"]');
    expect(badge?.textContent).toBe('中');
  });

  it('places promo badge inline and right-aligned multiplier in trailingMeta via buildAgentPickerModels', () => {
    const pickerModels = buildAgentPickerModels(
      [
        {
          id: 'hosted-promo',
          name: 'DeepSeek V4.1 Flash',
          provider: 'seed',
          is_default: true,
          thinking_levels: ['off', 'medium', 'high'],
          input_modalities: ['text', 'image'],
          badge: '限时优惠',
          display_original_multiplier_basis_points: 10_000,
          display_discounted_multiplier_basis_points: 100,
        },
        {
          id: 'hosted-discount',
          name: 'Claude Sonnet',
          provider: 'seed',
          is_default: false,
          thinking_levels: ['off', 'high'],
          input_modalities: ['text', 'image'],
          display_original_multiplier_basis_points: 10_000,
          display_discounted_multiplier_basis_points: 3_000,
        },
        {
          id: 'hosted-standard',
          name: 'GLM 5.3',
          provider: 'seed',
          is_default: false,
          thinking_levels: ['off'],
          input_modalities: ['text'],
          display_original_multiplier_basis_points: 6_500,
          display_discounted_multiplier_basis_points: 6_500,
        },
        {
          id: 'custom-ds',
          name: 'Custom DeepSeek',
          provider: 'deepseek',
          is_default: false,
          thinking_levels: ['off'],
          input_modalities: ['text'],
        },
      ],
      {
        resolvedTheme: 'light',
        visionTagLabel: '视觉',
        textOnlyTagLabel: '仅文本',
        thinkingTagLabel: '深度思考',
      },
    );

    render(<ModelPicker models={pickerModels} value="hosted-promo" onThinkingChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /模型: DeepSeek V4.1 Flash/ }));

    expect(screen.queryByRole('option', { name: /默认模型/ })).toBeNull();

    const promoBadge = (optionName: RegExp) =>
      screen.getByRole('option', { name: optionName }).querySelector('[data-slot="model-picker-inline-badge"]')
        ?.textContent ?? null;
    const trailingMeta = (optionName: RegExp) =>
      screen.getByRole('option', { name: optionName }).querySelector('[data-slot="model-picker-trailing-meta"]')
        ?.textContent ?? null;

    expect(promoBadge(/DeepSeek V4.1 Flash/)).toBe('限时优惠');
    expect(trailingMeta(/DeepSeek V4.1 Flash/)).toBe('0.01x');
    expect(promoBadge(/Claude Sonnet/)).toBeNull();
    expect(trailingMeta(/Claude Sonnet/)).toBe('0.3x');
    expect(promoBadge(/GLM 5.3/)).toBeNull();
    expect(trailingMeta(/GLM 5.3/)).toBe('0.65x');
    expect(promoBadge(/Custom DeepSeek/)).toBeNull();
    expect(trailingMeta(/Custom DeepSeek/)).toBeNull();
  });

  it('emits and renders high-signal capability tags inside hover detail card and restores multiplier summary in header', () => {
    const pickerModels = buildAgentPickerModels(
      [
        {
          id: 'hosted-omni',
          name: 'Omni Pro',
          provider: 'seed',
          is_default: true,
          thinking_levels: ['off', 'low', 'high'],
          input_modalities: ['text', 'image', 'file', 'audio', 'video'],
          output_modalities: ['text', 'image'],
          supported_parameters: ['tools', 'response_format', 'reasoning_effort', 'web_search'],
          context_window: 1_000_000,
          max_output_tokens: 64_000,
          display_original_multiplier_basis_points: 10_000,
          display_discounted_multiplier_basis_points: 1_100,
        },
      ],
      {
        resolvedTheme: 'light',
      },
    );

    render(<ModelPicker models={pickerModels} value="hosted-omni" onThinkingChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /模型: Omni Pro/ }));

    const panel = document.querySelector('[data-slot="model-picker-panel"]') as HTMLElement;
    expect(panel.querySelector('[data-slot="model-picker-capabilities"]')).toBeNull();

    fireEvent.pointerMove(screen.getByRole('option', { name: /Omni Pro/ }));
    const card = document.querySelector('[data-slot="model-picker-detail-card"]') as HTMLElement;
    expect(card.querySelector('[data-slot="model-picker-specs"]')).toBeNull();
    expect(card.textContent).toContain('1x0.11x 倍率');

    const tagTexts = Array.from(card.querySelectorAll('[data-slot="model-picker-capability-tag"]')).map(
      (el) => el.textContent,
    );
    expect(tagTexts).toEqual(['视觉', '文件', '生图', '深度思考', '联网搜索']);
  });

  it('groups organization BYOK models under organization_name and hides credit multiplier metadata', () => {
    const pickerModels = buildAgentPickerModels(
      [
        {
          id: 'seed/org:11111111-1111-4111-8111-111111111111:gpt-4o',
          name: 'Enterprise GPT-4o',
          provider: 'seed',
          is_default: false,
          thinking_levels: ['off'],
          input_modalities: ['text', 'image'],
          source: 'organization',
          organization_id: '11111111-1111-4111-8111-111111111111',
          organization_name: 'Acme Bio',
          billing_type: 'org_byok',
        },
        {
          id: 'seed/claude-4.5',
          name: 'Claude 4.5',
          provider: 'seed',
          is_default: true,
          thinking_levels: ['off'],
          input_modalities: ['text'],
          source: 'platform',
          billing_type: 'credits',
          display_original_multiplier_basis_points: 10_000,
          display_discounted_multiplier_basis_points: 10_000,
        },
      ],
      { resolvedTheme: 'light' },
    );

    expect(pickerModels.map((item) => item.provider)).toEqual(['Acme Bio', '内置模型']);
    render(
      <ModelPicker
        models={pickerModels}
        value="seed/org:11111111-1111-4111-8111-111111111111:gpt-4o"
        onThinkingChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /模型: Enterprise GPT-4o/ }));
    const panel = document.querySelector('[data-slot="model-picker-panel"]') as HTMLElement;
    expect(panel.textContent).toContain('Acme Bio');
    expect(panel.textContent).toContain('内置模型');

    const orgOption = screen.getByRole('option', { name: /Enterprise GPT-4o/ });
    expect(orgOption.querySelector('[data-slot="model-picker-option-meta"]')).toBeNull();
    fireEvent.pointerMove(orgOption);
    const card = document.querySelector('[data-slot="model-picker-detail-card"]') as HTMLElement;
    expect(card.textContent).toContain('组织模型 · 不限量');
    expect(card.textContent).not.toContain('倍率');
  });

  it.each([
    ['zh-CN', '内置模型', '自定义模型', '组织模型 · 不限量'],
    ['en-US', 'Built-in models', 'Custom models', 'Organization model · Unlimited'],
  ])('localizes model source groups in %s and combines custom providers', async (locale, builtinLabel, customLabel, orgLabel) => {
    const i18n = createInstance();
    await i18n.init({ lng: locale, defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    const base = { is_default: false, thinking_levels: ['off'] };
    const pickerModels = buildAgentPickerModels(
      [
        { ...base, id: 'org-model', name: 'Enterprise model', provider: 'seed', source: 'organization', organization_name: ' Agimx ', billing_type: 'org_byok' },
        { ...base, id: 'platform-model', name: 'Platform model', provider: 'seed', source: 'platform' },
        { ...base, id: 'custom-deepseek', name: 'My DeepSeek', provider: 'deepseek' },
        { ...base, id: 'legacy-platform-model', name: 'Legacy platform model', provider: 'seed' },
        { ...base, id: 'custom-openai', name: 'My OpenAI', provider: 'openai' },
      ],
      { resolvedTheme: 'light', capabilityLabels: buildAgentCapabilityLabels(i18n.t.bind(i18n)) },
    );
    expect(pickerModels.map(({ id, provider }) => [id, provider])).toEqual([
      ['org-model', 'Agimx'],
      ['platform-model', builtinLabel],
      ['legacy-platform-model', builtinLabel],
      ['custom-deepseek', customLabel],
      ['custom-openai', customLabel],
    ]);
    expect(pickerModels.find(({ id }) => id === 'custom-deepseek')?.pricingSummary).toBe('DeepSeek');

    render(<ModelPicker models={pickerModels} value="org-model" />);
    fireEvent.click(screen.getByRole('button', { name: /Enterprise model/ }));
    expect(screen.getByRole('group', { name: 'Agimx' })).toBeTruthy();
    expect(screen.getByRole('group', { name: builtinLabel }).querySelectorAll('[role="option"]')).toHaveLength(2);
    expect(screen.getByRole('group', { name: customLabel }).querySelectorAll('[role="option"]')).toHaveLength(2);
    fireEvent.pointerMove(screen.getByRole('option', { name: /Enterprise model/ }));
    expect(document.querySelector('[data-slot="model-picker-detail-card"]')?.textContent).toContain(orgLabel);
  });

  it('computes geometric safe triangle cones for both right and left side cards', () => {
    const rightCard = { left: 300, right: 564, top: 80, bottom: 260, width: 264, height: 180 };
    const leftCard = { left: 20, right: 284, top: 80, bottom: 260, width: 264, height: 180 };

    // Diagonal sweep toward right card stays inside cone
    expect(isPointInSafeTriangle({ x: 250, y: 150 }, { x: 200, y: 100 }, rightCard, 'right')).toBe(true);
    // Purely vertical move (dx === 0) or moving left away from right card is outside cone
    expect(isPointInSafeTriangle({ x: 200, y: 150 }, { x: 200, y: 100 }, rightCard, 'right')).toBe(false);
    expect(isPointInSafeTriangle({ x: 170, y: 150 }, { x: 200, y: 100 }, rightCard, 'right')).toBe(false);
    // Far below cone is outside
    expect(isPointInSafeTriangle({ x: 220, y: 320 }, { x: 200, y: 100 }, rightCard, 'right')).toBe(false);

    // Flipped left card direction
    expect(isPointInSafeTriangle({ x: 320, y: 150 }, { x: 380, y: 100 }, leftCard, 'left')).toBe(true);
    expect(isPointInSafeTriangle({ x: 380, y: 150 }, { x: 380, y: 100 }, leftCard, 'left')).toBe(false);

    // Unmeasured / zero rect returns false
    expect(
      isPointInSafeTriangle({ x: 250, y: 150 }, { x: 200, y: 100 }, { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }, 'right'),
    ).toBe(false);
  });

  it('keeps active model stable during diagonal sweeps inside aim cone, but switches immediately on vertical moves or after linger', () => {
    vi.useFakeTimers();
    try {
      render(
        <ModelPicker
          models={[
            { id: 'gpt-6-luna', name: 'GPT-6 Luna', thinkingLevels: ['off', 'medium', 'high'] },
            { id: 'deepseek-r1', name: 'DeepSeek R1', thinkingLevels: ['off', 'high'] },
            { id: 'glm-5', name: 'GLM 5', thinkingLevels: ['off'] },
          ]}
          value="gpt-6-luna"
          thinkingValue="medium"
          onThinkingChange={vi.fn()}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: /模型: GPT-6 Luna/ }));
      const searchInput = screen.getByPlaceholderText('搜索模型…');
      const gptOption = screen.getByRole('option', { name: /GPT-6 Luna/ });
      const deepseekOption = screen.getByRole('option', { name: /DeepSeek R1/ });
      const glmOption = screen.getByRole('option', { name: /GLM 5/ });

      // Step 1: hover GPT-6 Luna at (200, 100) to open side detail card
      fireEvent.pointerMove(gptOption, { clientX: 200, clientY: 100 });
      const card = document.querySelector('[data-slot="model-picker-detail-card"]') as HTMLElement;
      expect(card).toBeTruthy();
      vi.spyOn(card, 'getBoundingClientRect').mockReturnValue({
        left: 300,
        right: 564,
        top: 80,
        bottom: 260,
        width: 264,
        height: 180,
        x: 300,
        y: 80,
        toJSON: () => ({}),
      });

      // Step 2: sweep diagonally toward right detail card over DeepSeek R1 -> stays locked on GPT-6 Luna
      fireEvent.pointerMove(deepseekOption, { clientX: 260, clientY: 150 });
      expect(searchInput.getAttribute('aria-activedescendant')).toBe(gptOption.id);
      expect(card.textContent).toContain('GPT-6 Luna');

      // Entering the card cancels pending aim-switch linger timer -> stays GPT-6 Luna
      fireEvent.pointerEnter(card);
      act(() => {
        vi.advanceTimersByTime(250);
      });
      expect(searchInput.getAttribute('aria-activedescendant')).toBe(gptOption.id);

      // Step 3: return to GPT-6 Luna, then move straight down vertically -> switches immediately (0ms)
      fireEvent.pointerLeave(card);
      fireEvent.pointerMove(gptOption, { clientX: 200, clientY: 100 });
      fireEvent.pointerMove(deepseekOption, { clientX: 200, clientY: 150 });
      expect(searchInput.getAttribute('aria-activedescendant')).toBe(deepseekOption.id);
      expect(card.textContent).toContain('DeepSeek R1');

      // Step 4: sweep diagonally into GLM 5 and linger 220ms without entering card -> switches after linger
      fireEvent.pointerMove(glmOption, { clientX: 260, clientY: 190 });
      expect(searchInput.getAttribute('aria-activedescendant')).toBe(deepseekOption.id);
      act(() => {
        vi.advanceTimersByTime(220);
      });
      expect(searchInput.getAttribute('aria-activedescendant')).toBe(glmOption.id);
    } finally {
      vi.useRealTimers();
    }
  });

  it('aligns side detail card vertically beside hovered row instead of bottom-aligning', () => {
    const models: PickerModel[] = [
      { id: 'gpt-6-luna', name: 'GPT-6 Luna', provider: 'MotusAI Seed', thinkingLevels: ['off', 'medium', 'high'] },
      { id: 'glm-5', name: 'GLM 5', provider: 'MotusAI Seed', thinkingLevels: ['off', 'high'] },
    ];
    render(
      <ModelPicker
        models={models}
        value="gpt-6-luna"
        thinkingValue="medium"
        onThinkingChange={vi.fn()}
        onChange={vi.fn()}
      />,
    );

    const trigger = screen.getByRole('button', { name: /模型: GPT-6 Luna/ });
    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({
      x: 16,
      y: 520,
      top: 520,
      bottom: 552,
      left: 16,
      right: 160,
      width: 144,
      height: 32,
      toJSON: () => ({}),
    });

    fireEvent.click(trigger);
    const options = screen.getAllByRole('option');
    vi.spyOn(options[0], 'getBoundingClientRect').mockReturnValue({
      x: 16,
      y: 140,
      top: 140,
      bottom: 176,
      left: 16,
      right: 300,
      width: 284,
      height: 36,
      toJSON: () => ({}),
    });

    fireEvent.pointerMove(options[0], { clientX: 200, clientY: 155 });

    const sideCard = document.body.querySelector<HTMLElement>('[data-slot="model-picker-detail-card"]');
    expect(sideCard).not.toBeNull();
    expect(sideCard?.style.top).toBe('130px');
  });

  it('supports loading, empty placeholder, and unavailable value states', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <ModelPicker
        models={[]}
        value=""
        loading
        loadingText="正在加载列表…"
        placeholder="选择模型"
        unavailableText="模型不可用"
        onChange={onChange}
      />,
    );

    const loadingTrigger = screen.getByRole('button', { name: '模型: 正在加载列表…' }) as HTMLButtonElement;
    expect(loadingTrigger.disabled).toBe(true);
    expect(loadingTrigger.getAttribute('aria-busy')).toBe('true');
    expect(loadingTrigger.textContent).toContain('正在加载列表…');

    rerender(
      <ModelPicker
        models={[]}
        value=""
        loading={false}
        loadingText="正在加载列表…"
        placeholder="选择模型"
        unavailableText="模型不可用"
        onChange={onChange}
      />,
    );
    const emptyTrigger = screen.getByRole('button', { name: '模型: 选择模型' }) as HTMLButtonElement;
    expect(emptyTrigger.disabled).toBe(true);
    expect(emptyTrigger.getAttribute('aria-busy')).toBeNull();

    rerender(
      <ModelPicker
        models={SAMPLE_MODELS}
        value="missing-model"
        placeholder="选择模型"
        unavailableText="模型不可用"
        onChange={onChange}
      />,
    );
    const unavailableTrigger = screen.getByRole('button', { name: '模型: 模型不可用' }) as HTMLButtonElement;
    expect(unavailableTrigger.disabled).toBe(false);
    expect(unavailableTrigger.textContent).toContain('模型不可用');
  });

  it('applies form trigger styling when size is form', () => {
    render(
      <ModelPicker
        models={SAMPLE_MODELS}
        value="claude-sonnet-4"
        size="form"
        onChange={vi.fn()}
      />,
    );
    const trigger = screen.getByRole('button', { name: /模型: Claude Sonnet 4/ });
    expect(trigger.className).toContain('border-input');
    expect(trigger.className).toContain('bg-card');
  });

  it('fires onSelectionChange atomically once on model click and once on hovered slider change', () => {
    const onSelectionChange = vi.fn();
    render(
      <ModelPicker
        models={[
          { id: 'gpt-6-luna', name: 'GPT-6 Luna', thinkingLevels: ['off', 'medium', 'high'] },
          { id: 'deepseek-r1', name: 'DeepSeek R1', thinkingLevels: ['low', 'high'] },
        ]}
        value="gpt-6-luna"
        thinkingValue="medium"
        onSelectionChange={onSelectionChange}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /模型: GPT-6 Luna/ }));
    fireEvent.pointerMove(screen.getByRole('option', { name: /DeepSeek R1/ }), { clientX: 200, clientY: 120 });

    const slider = document.body.querySelector<HTMLInputElement>('input[type="range"]');
    expect(slider).toBeTruthy();
    fireEvent.input(slider!, { target: { value: '1' } });
    fireEvent.change(slider!, { target: { value: '1' } });

    expect(onSelectionChange).toHaveBeenCalledTimes(1);
    expect(onSelectionChange).toHaveBeenLastCalledWith('deepseek-r1', 'high');

    onSelectionChange.mockClear();
    fireEvent.click(screen.getByRole('option', { name: /DeepSeek R1/ }));

    expect(onSelectionChange).toHaveBeenCalledTimes(1);
    expect(onSelectionChange).toHaveBeenLastCalledWith('deepseek-r1', 'low');
  });

  it('tags main and detail-card portals with ComponentProvider pluginId', () => {
    render(
      <ComponentProvider pluginId="com.example.plugin">
        <ModelPicker
          models={[
            { id: 'gpt-6-luna', name: 'GPT-6 Luna', thinkingLevels: ['off', 'medium', 'high'] },
          ]}
          value="gpt-6-luna"
          thinkingValue="medium"
          onSelectionChange={vi.fn()}
        />
      </ComponentProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: /模型: GPT-6 Luna/ }));
    const frame = document.body.querySelector<HTMLElement>('[data-slot="model-picker-frame"]');
    expect(frame?.getAttribute('data-plugin-view-portal')).toBe('com.example.plugin');

    fireEvent.pointerMove(screen.getByRole('option', { name: /GPT-6 Luna/ }), { clientX: 200, clientY: 120 });
    const sideCard = document.body.querySelector<HTMLElement>('[data-slot="model-picker-detail-card"]');
    expect(sideCard?.getAttribute('data-plugin-view-portal')).toBe('com.example.plugin');
  });

  it('renders a compact icon-only trigger when iconOnly is true while preserving aria-label and selection flow', () => {
    const onChange = vi.fn();
    const { container } = render(
      <ModelPicker
        models={[
          { id: 'gpt-6-luna', name: 'GPT-6 Luna', thinkingLevels: ['off', 'medium', 'high'] },
          { id: 'deepseek-r1', name: 'DeepSeek R1', thinkingLevels: ['low', 'high'] },
        ]}
        value="gpt-6-luna"
        thinkingValue="medium"
        onThinkingChange={vi.fn()}
        onChange={onChange}
        size="sm"
        iconOnly
      />,
    );

    const trigger = screen.getByRole('button', { name: '模型: GPT-6 Luna' });
    expect(trigger.getAttribute('data-icon-only')).toBe('true');
    expect(container.querySelector('[data-slot="model-picker-label"]')).toBeNull();
    expect(container.querySelector('[data-slot="model-picker-thinking-badge"]')).toBeNull();

    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('option', { name: /DeepSeek R1/ }));
    expect(onChange).toHaveBeenCalledWith('deepseek-r1');
  });

  it('builds organization groups, promo badges, multipliers, capabilities, and icon data URLs directly from SDK buildAgentPickerModels', () => {
    const models = [
      {
        id: 'seed/org:1:ds-flash',
        name: 'DeepSeek Flash',
        provider: 'seed',
        is_default: false,
        thinking_levels: ['off', 'medium'],
        source: 'organization' as const,
        organization_name: 'AGIMX',
        billing_type: 'org_byok' as const,
        icon_data_url: 'data:image/svg+xml;base64,PHN2Zy8+',
        icon_dark_data_url: 'data:image/png;base64,iVBORw0KGgo=',
        input_modalities: ['text'],
      },
      {
        id: 'seed/gpt-6-luna',
        name: 'GPT-6 Luna',
        provider: 'seed',
        is_default: true,
        thinking_levels: ['off', 'medium', 'high'],
        source: 'platform' as const,
        billing_type: 'credits' as const,
        badge: '折扣',
        display_original_multiplier_basis_points: 10_000,
        display_discounted_multiplier_basis_points: 2_500,
        input_modalities: ['text', 'image'],
      },
    ];

    const zhPicker = buildSdkAgentPickerModels(models, { locale: 'zh-CN' });
    expect(zhPicker.map((item) => [item.id, item.provider])).toEqual([
      ['seed/org:1:ds-flash', 'AGIMX'],
      ['seed/gpt-6-luna', '内置模型'],
    ]);
    expect(zhPicker[0]?.iconDataUrl).toBe('data:image/svg+xml;base64,PHN2Zy8+');
    expect(zhPicker[0]?.iconDarkDataUrl).toBe('data:image/png;base64,iVBORw0KGgo=');

    render(<ModelPicker models={zhPicker} value="seed/gpt-6-luna" onThinkingChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /模型: GPT-6 Luna/ }));
    expect(screen.getByRole('group', { name: 'AGIMX' })).toBeTruthy();
    expect(screen.getByRole('group', { name: '内置模型' })).toBeTruthy();

    const lunaOption = screen.getByRole('option', { name: /GPT-6 Luna/ });
    expect(lunaOption.querySelector('[data-slot="model-picker-inline-badge"]')?.textContent).toBe('折扣');
    expect(lunaOption.querySelector('[data-slot="model-picker-trailing-meta"]')?.textContent).toBe('0.25x');

    fireEvent.pointerMove(lunaOption);
    const card = document.querySelector('[data-slot="model-picker-detail-card"]') as HTMLElement;
    expect(card.textContent).toContain('1x0.25x 倍率');
    expect(Array.from(card.querySelectorAll('[data-slot="model-picker-capability-tag"]')).map((el) => el.textContent)).toEqual([
      '视觉',
      '深度思考',
    ]);

    const enPicker = buildSdkAgentPickerModels(models, { locale: 'en-US' });
    expect(enPicker.map((item) => item.provider)).toEqual(['AGIMX', 'Built-in models']);
  });
});
