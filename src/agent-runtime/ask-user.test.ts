import { describe, expect, it } from 'vitest';
import { buildGeneralAskUserTool, normalizeGeneralAskUserParams } from './ask-user.mjs';

describe('general ask_user tool', () => {
  it('supports free-text questions without options and up to 8 choices', async () => {
    const tool = buildGeneralAskUserTool(async (request) => {
      expect(request.questions).toHaveLength(1);
      expect(request.questions[0]?.options).toEqual([]);
      expect(request.questions[0]?.allow_other).toBe(true);
      return {
        question_id: 'q1',
        answers: [{ question_id: 'q1', question: '文件名？', selected: [], other_text: 'daily-2026.md' }],
      };
    });

    const result = await tool.execute(
      'tc-1',
      { question: '请输入要保存的文件名' },
      undefined,
      undefined,
      undefined as never,
    );
    expect(result).toMatchObject({
      content: [{ type: 'text', text: 'User answered: daily-2026.md' }],
      details: {
        question: '请输入要保存的文件名',
        options: [],
        answer: 'daily-2026.md',
      },
    });

    const eight = normalizeGeneralAskUserParams({
      question: 'Pick one',
      options: [
        'Choice 1',
        ...Array.from({ length: 7 }, (_, idx) => ({
          label: `Choice ${idx + 2}`,
          description: `Extra explanation ${idx + 2}`,
        })),
      ],
      allow_custom: false,
    });
    expect(eight?.options).toHaveLength(8);
    expect(eight?.options[0]).toEqual({ label: 'Choice 1' });
    expect(eight?.options[1]).toEqual({ label: 'Choice 2' });
    expect(eight?.allow_custom).toBe(false);
  });
});
