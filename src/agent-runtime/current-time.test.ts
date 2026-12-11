import { describe, expect, it } from 'vitest';
import { createCurrentTimeTool, currentTimeToolName } from './current-time.mjs';

describe('builtin agent current time tool', () => {
  it('returns the current time with the host IANA timezone and UTC offset', async () => {
    const tool = createCurrentTimeTool({
      now: () => new Date('2026-09-06T04:05:06.000Z'),
      timeZone: () => 'Asia/Shanghai',
    });

    const result = await tool.execute('call-time', {}, undefined, undefined, undefined as never);

    expect(tool.name).toBe(currentTimeToolName);
    expect(result).toMatchObject({
      details: {
        current_time: '2026-09-06T12:05:06+08:00',
        day_of_week: {
          iso_number: 7,
          en_US: 'Sunday',
          zh_Hans: '星期日',
        },
        time_zone: 'Asia/Shanghai',
        utc_offset: '+08:00',
        utc_time: '2026-09-06T04:05:06.000Z',
      },
    });
  });

  it('uses the offset in effect at the requested instant', async () => {
    const winter = createCurrentTimeTool({
      now: () => new Date('2026-01-15T12:00:00.000Z'),
      timeZone: () => 'America/New_York',
    });
    const summer = createCurrentTimeTool({
      now: () => new Date('2026-07-15T12:00:00.000Z'),
      timeZone: () => 'America/New_York',
    });

    await expect(winter.execute('call-winter', {}, undefined, undefined, undefined as never)).resolves.toMatchObject({
      details: { utc_offset: '-05:00' },
    });
    await expect(summer.execute('call-summer', {}, undefined, undefined, undefined as never)).resolves.toMatchObject({
      details: { utc_offset: '-04:00' },
    });
  });
});
