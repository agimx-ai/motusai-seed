import { describe, expect, it } from 'vitest';
import { getProfilePolicy, listBuiltinAgentProfiles, resolveEffectiveToolPolicy } from './profiles.mjs';

describe('builtin agent profiles', () => {
  it('enables local tools for workbench-build and workbench-copilot while keeping workbench-run isolated', () => {
    const build = getProfilePolicy('workbench-build');
    const copilot = getProfilePolicy('workbench-copilot');
    const run = getProfilePolicy('workbench-run');

    expect(build.allowPluginTools).toBe(true);
    expect(build.allowMemoryWrite).toBe(false);
    expect(build.allowMemoryRead).toBe(true);
    expect(resolveEffectiveToolPolicy('workbench-build', 'default')).toBe('default');

    expect(copilot.allowPluginTools).toBe(true);
    expect(copilot.allowMemoryWrite).toBe(false);
    expect(copilot.allowMemoryRead).toBe(true);
    expect(copilot.allowInteractiveQuestions).toBe(true);
    expect(resolveEffectiveToolPolicy('workbench-copilot', 'default')).toBe('default');

    expect(run.allowPluginTools).toBe(false);
    expect(run.allowMemoryRead).toBe(false);
    expect(run.allowMemoryWrite).toBe(false);
    expect(run.allowInteractiveQuestions).toBe(false);
    expect(resolveEffectiveToolPolicy('workbench-run', 'default')).toBe('none');
  });

  it('allows requested tool policies on general and plugin-channel profiles', () => {
    expect(resolveEffectiveToolPolicy('general')).toBe('default');
    expect(resolveEffectiveToolPolicy('general', 'read_only')).toBe('read_only');
    expect(resolveEffectiveToolPolicy('plugin-channel', 'attachments_only')).toBe('attachments_only');
    expect(listBuiltinAgentProfiles().map((item) => item.id)).toEqual([
      'general',
      'personal',
      'plugin-channel',
      'workbench-build',
      'workbench-copilot',
      'workbench-run',
      'browser-work',
    ]);
    const browserWork = getProfilePolicy('browser-work');
    expect(browserWork.allowPluginTools).toBe(true);
    expect(browserWork.allowMemoryRead).toBe(true);
    expect(browserWork.allowMemoryWrite).toBe(true);
    expect(browserWork.allowInteractiveQuestions).toBe(true);
    const personal = getProfilePolicy('personal');
    expect(personal.allowPluginTools).toBe(true);
    expect(personal.allowMemoryRead).toBe(true);
    expect(personal.allowMemoryWrite).toBe(true);
    expect(personal.allowInteractiveQuestions).toBe(true);
    expect(personal.allowSessionControl).toBe(false);
  });

  it('guides workbench-build and workbench-copilot to use Authorized Data Catalog even without @dataset mentions', () => {
    const build = getProfilePolicy('workbench-build');
    const copilot = getProfilePolicy('workbench-copilot');

    expect(build.systemPromptPrefix).toContain('Authorized Data Catalog');
    expect(build.systemPromptPrefix).toContain('did NOT explicitly `@dataset`');
    expect(build.systemPromptPrefix).toContain('seed_edge_catalog');
    expect(build.systemPromptPrefix).toContain('workbench_preview_dataset');

    expect(copilot.systemPromptPrefix).toContain('Authorized Data Catalog');
    expect(copilot.systemPromptPrefix).toContain('mentioned via `@dataset`');
    expect(copilot.systemPromptPrefix).toContain('pass `joins`');
    expect(copilot.systemPromptPrefix).toContain('Composite Text Columns vs Normalized Tables');
    expect(copilot.systemPromptPrefix).toContain('type: "left"');
    expect(copilot.systemPromptPrefix).toContain('NEVER search for `workbench_*` tool names via `tool_search`');
    expect(copilot.systemPromptPrefix).toContain('NEVER call `workbench_export_file` during normal data Q&A');
    expect(copilot.systemPromptPrefix).toContain('Do NOT load or invoke local Bash/terminal tools to export or post-process enterprise dataset rows');
  });

  it('includes cross-workbench fusion data-ownership guardrails in workbench-build and cross-workbench call rules in workbench-copilot', () => {
    const build = getProfilePolicy('workbench-build');
    const copilot = getProfilePolicy('workbench-copilot');

    expect(build.systemPromptPrefix).toContain('@workbench');
    expect(build.systemPromptPrefix).toContain('full_source');
    expect(build.systemPromptPrefix).toContain('data_and_api_only');
    expect(build.systemPromptPrefix).toContain('MANDATORY Data-Ownership Guardrail');
    expect(build.systemPromptPrefix).toContain('ask_user');

    expect(copilot.systemPromptPrefix).toContain('9. Cross-Workbench Calls');
    expect(copilot.systemPromptPrefix).toContain('workbench_query_dataset');
    expect(copilot.systemPromptPrefix).toContain('wb_xxxx.<table>');
    expect(copilot.systemPromptPrefix).toContain('seed_edge_invoke_function');
  });
});
