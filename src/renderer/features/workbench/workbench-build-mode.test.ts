import { describe, expect, it } from 'vitest';
import { matchWorkbenchSlashQuery, parseWorkbenchSlashCommand } from './workbench-build-mode';

describe('parseWorkbenchSlashCommand', () => {
  it('detects /plan prefix and strips it cleanly', () => {
    expect(parseWorkbenchSlashCommand('/plan 帮我做一个供应商看板')).toEqual({
      modeOverride: 'plan',
      cleanText: '帮我做一个供应商看板',
    });
    expect(parseWorkbenchSlashCommand('  /PLAN\n多行描述  ')).toEqual({
      modeOverride: 'plan',
      cleanText: '多行描述',
    });
    expect(parseWorkbenchSlashCommand('/plan')).toEqual({
      modeOverride: 'plan',
      cleanText: '',
    });
  });

  it('leaves normal text and unknown slash commands untouched', () => {
    expect(parseWorkbenchSlashCommand('做一个待办清单')).toEqual({
      cleanText: '做一个待办清单',
    });
    expect(parseWorkbenchSlashCommand('/help 说明')).toEqual({
      cleanText: '/help 说明',
    });
  });
});

describe('matchWorkbenchSlashQuery', () => {
  it('matches /plan command on bare / and filters by prefix or keyword', () => {
    expect(matchWorkbenchSlashQuery('/')?.items.map((i) => i.command)).toEqual(['/plan']);
    expect(matchWorkbenchSlashQuery('/p')?.items.map((i) => i.command)).toEqual(['/plan']);
    expect(matchWorkbenchSlashQuery('/方案')?.items.map((i) => i.command)).toEqual(['/plan']);
    expect(matchWorkbenchSlashQuery('/规划')?.items.map((i) => i.command)).toEqual(['/plan']);
  });

  it('closes once whitespace follows the command or when text does not start with /', () => {
    expect(matchWorkbenchSlashQuery('/plan 做一个库存看板')).toBeNull();
    expect(matchWorkbenchSlashQuery('hello /plan')).toBeNull();
    expect(matchWorkbenchSlashQuery('/unknown')?.items).toEqual([]);
  });
});
