import { defineTool } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import type { SystemLocationResult } from '../shared/location.js';

export const currentLocationToolName = 'get_current_location';

export const currentLocationPrompt =
  '用户询问自己当前所在位置，或查询天气、出行出发地、附近/本地服务等依赖当前所在城市的任务且未指定具体城市时，如果提供 get_current_location，必须优先直接调用获取设备当前所在城市（省/市/区），不要先回答无法获取位置，也不要直接反问用户。若工具返回 permission_denied、service_disabled、timeout 或 unavailable，不要中断或生硬报错：先结合已有记忆判断是否记录了常驻城市；若仍未知，再简短说明原因并向用户确认所在城市一次。工具返回城市/区域级大致位置，不得臆造精确街道地址或经纬度。';

export type CurrentLocationResolver = () => Promise<SystemLocationResult>;

type CurrentLocationToolOptions = {
  resolveLocation?: CurrentLocationResolver;
  timeZone?: () => string;
};

function fallbackUnavailableLocation(timeZone: string, message: string): SystemLocationResult {
  return {
    status: 'unavailable',
    source: 'none',
    time_zone: timeZone,
    accuracy_level: 'unknown',
    retrieved_at: new Date().toISOString(),
    message,
  };
}

export function createCurrentLocationTool(options: CurrentLocationToolOptions = {}) {
  return defineTool({
    name: currentLocationToolName,
    label: 'Read current location',
    description:
      '通过操作系统原生定位服务获取设备当前所在的大致位置（国家、省/州、城市、区/县及本地时区，不包含精确经纬度）。当用户查询天气、出行、本地信息且未提供城市时优先调用此工具，不要自行猜测城市或使用终端命令。',
    promptSnippet:
      '需要知道用户当前所在城市（如查天气、本地服务、默认出发地）且用户未明确指定城市时，先调用 get_current_location 获取大致位置。',
    parameters: Type.Object({}, { additionalProperties: false }),
    executionMode: 'sequential',
    execute: async () => {
      const tz = (options.timeZone || (() => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'))();
      let result: SystemLocationResult;
      if (!options.resolveLocation) {
        result = fallbackUnavailableLocation(
          tz,
          '当前环境未接入系统定位服务，请结合已有记忆或直接向用户确认所在城市。',
        );
      } else {
        try {
          const resolved = await options.resolveLocation();
          result = resolved && typeof resolved === 'object' && typeof resolved.status === 'string'
            ? resolved
            : fallbackUnavailableLocation(tz, '系统定位返回格式异常，请向用户确认所在城市。');
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          result = fallbackUnavailableLocation(tz, `无法获取当前位置（${detail}），请向用户确认所在城市。`);
        }
      }
      return {
        content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        details: result,
      };
    },
  });
}
