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
      'plugin-channel',
      'workbench-build',
      'workbench-copilot',
      'workbench-run',
    ]);
  });
});
