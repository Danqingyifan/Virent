export const logsMessages = {
  filterTitle: ['日志分类', 'Log category'],
  countBadge: ['{0} 条', '{0} entries'],
  all: ['全部', 'All'],
  webview: ['WebView报文', 'WebView'],
  marketApi: ['行情/API', 'Prices / API'],
  errors: ['仅错误/警告', 'Errors / warnings'],
  exported: [
    "已导出诊断日志文件（已自动脱敏 Cookie/Token/手机号，可安全发给开发者适配接口）",
    "Diagnostic log file exported. Cookies, tokens, and phone numbers are redacted.",
  ],
  shared: [
    "已调起系统分享（已自动脱敏敏感凭据，可直接发到微信/文件传输助手）",
    "The share sheet opened. Sensitive credentials are redacted.",
  ],
  desktopSink: [
    "已自动连接电脑日志文件 logs/device-diag.log（已实时写入 {0} 条，已自动脱敏敏感凭据），无需手动复制，操作完直接让我读文件即可。",
    "Connected to logs/device-diag.log. Entries written: {0}. Sensitive credentials are redacted.",
  ],
  logsHint: [
    "所有 WebView 抓包报文与报错均已缓存在此（已自动脱敏），可点下方一键分享导出。",
    "Captured WebView responses and errors are cached here. Use Export / share to save a redacted copy.",
  ],
  noLogs: ["暂无诊断日志", "No diagnostic logs"],
  noLogsHint: [
    "进入任意平台的「网页同步」点击「采集当前页」，或触发 Steam / 行情同步后，原始报文与报错详情会自动记录在这里。",
    "Web sync, Steam scans, and market price refreshes record responses and errors here.",
  ],
  cleared: ["已清空当前会话诊断日志", "Session logs cleared"],
  clear: ["清空 ({0})", "Clear ({0})"],
  export: ["导出 / 分享全部日志", "Export / share all logs"],
} as const;
