export const zhCN = {
  pagination: {
    summary: '共 {{total}} 条 · 第 {{page}} / {{totalPages}} 页',
    pageSizeAria: '每页条数',
    perPage: '{{size}} 条/页',
    navAria: '分页导航',
    prevPage: '上一页',
    nextPage: '下一页',
    pageAria: '第 {{page}} 页',
    jumpPrefix: '跳至',
    jumpSuffix: '页',
    jumpAria: '跳转页码',
  },
  datePicker: {
    placeholder: '选择日期',
    clearAria: '清空日期',
    prevMonthAria: '上个月',
    nextMonthAria: '下个月',
    monthHeader: '{{year}}年{{month}}月',
    weekdays: ['一', '二', '三', '四', '五', '六', '日'],
    today: '今天',
    clear: '清除',
  },
  monthPicker: {
    placeholder: '选择月份',
    clearAria: '清空月份',
    prevYearAria: '上一年',
    nextYearAria: '下一年',
    yearLabel: '{{year}}年',
    selectedLabel: '{{year}}年{{monthPadded}}月',
    months: ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'],
    thisMonth: '本月',
    clear: '清除',
  },
  timePicker: {
    placeholder: '选择时间',
    hourLabel: '时',
    minuteLabel: '分',
    now: '此刻',
    done: '完成',
  },
  combobox: {
    placeholder: '请选择...',
    searchPlaceholder: '搜索选项...',
    emptyText: '无匹配项',
    clearSelectionAria: '清空选择',
    clearSearchAria: '清除搜索',
    selectedCount: '已选 {{count}} 项',
    clear: '清空',
  },
  dialog: {
    closeAria: '关闭',
  },
  alertDialog: {
    confirm: '确认',
    cancel: '取消',
  },
  dataTable: {
    emptyText: '暂无数据',
  },
  searchInput: {
    placeholder: '搜索…',
    clearAria: '清空搜索',
  },
  chart: {
    emptyBar: '暂无图表数据',
    emptyLine: '暂无趋势数据',
    emptyPie: '暂无分布数据',
    barAria: '柱状图',
    lineAria: '折线图',
    pieAria: '饼图',
    total: '合计',
    sliceLabel: '{{label}} ({{percent}}%)',
  },
  statusBadge: {
    connected: '已连通',
    failed: '连接失败',
    untested: '未测试',
    readonly: '只读保护',
    ok: '通过',
    denied: '已拦截',
    error: '异常',
    active: '启用',
    disabled: '已停用',
    published: '已发布',
    available: '可用',
    planned: '规划中',
    pending: '处理中',
    info: '进行中',
    success: '正常',
    warning: '注意',
    danger: '异常',
    neutral: '未配置',
  },
  healthBar: {
    title: '健康度：{{value}}',
    unknownValue: '暂无探测数据',
    samples: '成功 {{ok}} / {{total}}',
    avgLatency: ' · 均值 {{ms}}ms',
    ariaUnknown: '健康度未知',
    ariaScore: '健康度 {{score}}%',
  },
  modelCapabilities: {
    textOnly: '仅文本',
    vision: '视觉',
    file: '文件',
    audio: '音频',
    video: '视频',
    imageOutput: '生图',
    audioOutput: '语音输出',
    videoOutput: '视频输出',
    outputSuffix: '{{modality}} 输出',
    thinking: '深度思考',
    tools: '工具调用',
    structuredOutput: '结构化输出',
    webSearch: '联网搜索',
    contextWindow: '{{size}} 上下文',
    maxOutput: '{{size}} 输出',
    customProvider: '自定义接口',
    otherProvider: '其他',
    builtinModels: '内置模型',
    customModels: '自定义模型',
    multiplier: '{{value}} 倍率',
    orgModelIncluded: '组织模型 · 不限量',
    dualModelShortName: '自动分模型',
  },
} as const;

export type SeedUiTranslationMessages = {
  pagination: { [K in keyof typeof zhCN.pagination]: string };
  datePicker: {
    placeholder: string;
    clearAria: string;
    prevMonthAria: string;
    nextMonthAria: string;
    monthHeader: string;
    weekdays: readonly string[];
    today: string;
    clear: string;
  };
  monthPicker: {
    placeholder: string;
    clearAria: string;
    prevYearAria: string;
    nextYearAria: string;
    yearLabel: string;
    selectedLabel: string;
    months: readonly string[];
    thisMonth: string;
    clear: string;
  };
  timePicker: { [K in keyof typeof zhCN.timePicker]: string };
  combobox: { [K in keyof typeof zhCN.combobox]: string };
  dialog: { [K in keyof typeof zhCN.dialog]: string };
  alertDialog: { [K in keyof typeof zhCN.alertDialog]: string };
  dataTable: { [K in keyof typeof zhCN.dataTable]: string };
  searchInput: { [K in keyof typeof zhCN.searchInput]: string };
  chart: { [K in keyof typeof zhCN.chart]: string };
  statusBadge: { [K in keyof typeof zhCN.statusBadge]: string };
  healthBar: { [K in keyof typeof zhCN.healthBar]: string };
  modelCapabilities: { [K in keyof typeof zhCN.modelCapabilities]: string };
};
