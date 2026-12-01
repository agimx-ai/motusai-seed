import enUS from './locales/en-US/voice.json';
import zhCN from './locales/zh-CN/voice.json';

export type WorkbenchVoiceMessages = typeof zhCN;

export function workbenchVoiceMessages(locale: string): WorkbenchVoiceMessages {
  return locale.toLowerCase().startsWith('zh') ? zhCN : enUS;
}

export function formatVoiceMessage(template: string, detail: string): string {
  return template.replaceAll('{{detail}}', detail);
}
