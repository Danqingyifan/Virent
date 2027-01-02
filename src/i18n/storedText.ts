import type { AppLanguage } from '@/i18n/language';

const EXACT_STORED_NOTES_EN: Record<string, string> = {
  移出账本: 'Removed from ledger',
  自用移出账本: 'Moved to personal use',
  手动忽略: 'Manually ignored',
  手动忽略待确认单: 'Manually ignored pending order',
  批量忽略待确认单: 'Batch ignored pending orders',
  批量忽略无主卖单: 'Batch ignored unmatched sales',
  撤回交易自动清理: 'Auto-cleaned after reversed trade',
  交易撤回自动清理: 'Auto-cleaned after reversed trade',
  '由 Steam 库存同步自动发现，点击补录真实购入价':
    'Discovered via Steam inventory sync; tap to enter real cost',
  历史已售出自动归档: 'Auto-archived historical sale',
  由历史卖单自动归档: 'Auto-archived historical sale',
  从饰品退回仓库: 'Detached back to inventory',
  印花退回仓库: 'Sticker detached back to inventory',
  印花成本并入饰品: 'Sticker cost merged into item',
  赔偿收入: 'Compensation income',
  补录历史卖单附带购入成本: 'Purchase cost from historical sale',
  手动补录历史卖单: 'Manual historical sale',
  手动新建归档: 'Manual archive',
  '更新/补录购入成本': 'Updated purchase cost',
  资产购入成本差额对齐: 'Purchase cost reconciliation adjustment',
  'ECO 自动修复误归类买入': 'ECO misclassified buy auto-fix',
  '由 Steam 公开库存自动扫描导入，待补录购入成本':
    'Imported via Steam public inventory scan; cost pending',
  // Demo seed notes
  '高光泽粉红 P2，悠悠长短租最稳主力刀':
    'High-gloss Pink Phase 2, steady flagship rental knife on Youpin',
  'C5 捡漏低磨损虎牙': 'Low-float Tiger Tooth sniped on C5',
  '刚归还进入最后 14 小时冷却': 'Returned recently, last 14h of trade hold',
  '火神高息王牌，基本无缝续租': 'High-yield Vulcan, nearly back-to-back rentals',
  '近期挂单偏贵空置较久，考虑降价或换仓':
    'Listed slightly high and sitting idle; consider repricing',
  '千元档高周转主战 AK': 'Mid-tier high-turnover main AK',
  '分批加仓同款高周转主战 AK': 'Added second lot of high-turnover AK',
  '刚结束冷却，待挂单续租': 'Trade hold cleared, ready to relist',
  '经典硬通货，待重新上架': 'Classic liquid skin, ready to relist',
  '百元档高年化手枪皮': 'Budget high-APR pistol skin',
  '早期线下交易购入，尚未补录买入成本':
    'Bought offline earlier; cost not recorded yet',
  '绝版收藏品低磨损蓝磷，纯长线增值持有':
    'Discontinued low-float Blue Phosphor held for long-term appreciation',
  '分批定投屯箱，长线博弈停产溢价':
    'Dollar-cost averaged cases held for rare-drop appreciation',
  '无边框冠军全息印花，长线增值仓位':
    'Borderless Major Holo stickers held for long-term upside',
  '租客长租后直接买断过户，租金+差价双吃':
    'Bought out by tenant after long lease; earned rent and spread',
  '两轮收租后逢高主动卖出止盈落袋':
    'Sold into strength after two rental cycles to lock in profit',
  购入饰品本金支出: 'Item purchase cost',
  租客买断平仓回款: 'Tenant buyout proceeds',
  主动卖出止盈回款: 'Take-profit sale proceeds',
  '租客轻微磨损/贴纸补偿': 'Minor wear/sticker compensation',
  租金收益分批提现: 'Periodic rental income withdrawal',
  止盈回款部分提现: 'Partial withdrawal of realized profit',
};

const SETTLED_TYPE_LABELS_EN: Record<string, string> = {
  SOLD: 'Sold',
  BOUGHT_OUT: 'Bought out',
  COMPENSATED: 'Compensated',
};

const WITHDRAW_CHANNEL_LABELS_EN: Record<string, string> = {
  支付宝: 'Alipay',
  '银行卡/支付宝': 'Bank / Alipay',
  银行卡: 'Bank card',
  微信: 'WeChat',
};

function translateSettledTypeEn(raw: string): string {
  return SETTLED_TYPE_LABELS_EN[raw.trim()] ?? raw;
}

function translateWithdrawChannelEn(raw: string): string {
  return WITHDRAW_CHANNEL_LABELS_EN[raw.trim()] ?? raw;
}

const PATTERN_STORED_NOTES_EN: readonly [RegExp, string | ((...args: string[]) => string)][] = [
  [/^由\s+(\S+)\s+买单自动建档$/, 'Auto-created from $1 buy order'],
  [
    /^由\s+(\S+)\s+租单自动创建，待同步买单或补录成本$/,
    'Auto-created from $1 rental; sync buy order or add cost',
  ],
  [
    /^由\s+Steam\s+\[(.+)\]\s+公开库存扫描导入，待补录购入成本$/,
    (_m, label) =>
      `Imported via Steam [${localizeAccountLabel('en', label)}] inventory scan; cost pending`,
  ],
  [/^手动建档买入\s*\((.+)\)$/, 'Manual buy ($1)'],
  [
    /^手动补录历史卖单\s*\((.+)\)$/,
    (_m, settledType) => `Manual historical sale (${translateSettledTypeEn(settledType)})`,
  ],
  [
    /^平仓结算\s*\((.+)\)$/,
    (_m, settledType) => `Settled (${translateSettledTypeEn(settledType)})`,
  ],
  [/^([A-Z0-9]+)\s+买入\s*\((.+)\)$/, '$1 buy ($2)'],
  [/^([A-Z0-9]+)\s+同步买入\s*\((.+)\)$/, '$1 synced buy ($2)'],
  [/^([A-Z0-9]+)\s+平仓\s*\((.+)\)$/, '$1 settled ($2)'],
  [/^([A-Z0-9]+)\s+同步平仓\s*\((.+)\)$/, '$1 synced settlement ($2)'],
  [/^([A-Z0-9]+)\s+同步租金\s*\((\d+)天\)$/, '$1 synced rent ($2d)'],
  [/^([A-Z0-9]+)\s+同步赔偿收入$/, '$1 synced compensation'],
  [/^([A-Z0-9]+)\s+租金\s*\((\d+)天\)$/, '$1 rent ($2d)'],
  [/^([A-Z0-9]+)\s+手动记录租金\s*\((\d+)天\)$/, '$1 manual rent ($2d)'],
  [/^([A-Z0-9]+)\s+租金净到账\s*\((\d+)天\)$/, '$1 net rent ($2d)'],
  [/^([A-Z0-9]+)\s+赔付\s*\((.+)\)$/, '$1 compensation ($2)'],
  [
    /^([A-Z0-9]+)\s+提现手续费\s*\((.+)\)$/,
    (_m, platform, channel) =>
      `${platform} withdrawal fee (${translateWithdrawChannelEn(channel)})`,
  ],
  [/^([A-Z0-9]+)\s+人工确认绑定租金$/, '$1 manually matched rent'],
  [/^([A-Z0-9]+)\s+人工确认赔偿收入$/, '$1 manually matched compensation'],
  [/^([A-Z0-9]+)\s+人工确认绑定买入$/, '$1 manually matched buy'],
  [/^([A-Z0-9]+)\s+人工确认绑定平仓$/, '$1 manually matched settlement'],
  [
    /^(.+?)\s*·\s*赔付$/,
    (_m, base) => `${localizeStoredNote('en', base)} · compensation`,
  ],
];

/**
 * Translates system-generated notes and Recycle Bin reasons into English when
 * English mode is active. Custom user-entered notes are returned unchanged.
 */
export function localizeStoredNote(
  language: AppLanguage,
  text: string | null | undefined,
): string {
  if (!text) return '';
  if (language !== 'en') return text;

  const trimmed = text.trim();
  const exact = EXACT_STORED_NOTES_EN[trimmed];
  if (exact) return exact;

  for (const [pattern, replacement] of PATTERN_STORED_NOTES_EN) {
    if (pattern.test(trimmed)) {
      return typeof replacement === 'string'
        ? trimmed.replace(pattern, replacement)
        : trimmed.replace(pattern, replacement);
    }
  }

  return text;
}

/**
 * Translates default auto-generated account labels (e.g. 账号 1, 主号) into
 * English when English mode is active while preserving custom user labels.
 */
export function localizeAccountLabel(
  language: AppLanguage,
  label: string,
): string {
  if (language !== 'en') return label;

  const trimmed = label.trim();
  if (trimmed === '主号') return 'Primary';
  const accountMatch = /^账号\s*(\d+)$/.exec(trimmed);
  if (accountMatch) return `Account ${accountMatch[1]}`;
  const demoMatch = /^演示账号\s*\((.+)\)$/.exec(trimmed);
  if (demoMatch) {
    const inner = demoMatch[1] === '悠悠' ? 'UUYP' : demoMatch[1];
    return `Demo (${inner})`;
  }

  return label;
}

const EXACT_ERRORS_EN: Record<string, string> = {
  '备份加密密码至少需要 4 位字符': 'Backup passphrase must be at least 4 characters.',
  '无效的备份文件格式': 'Invalid backup file format.',
  '密码错误或备份文件已损坏': 'Wrong passphrase or corrupted backup file.',
  '备份文件不是有效的 JSON 格式': 'Backup file is not valid JSON.',
  '解密后的账本数据结构损坏': 'Decrypted ledger data is corrupted.',
  '不支持的备份结构版本': 'Unsupported backup schema version.',
  '请输入账号备注名（如：尾号8812 / 账号 2）':
    'Enter an account label (e.g. Account 2 or Main).',
  '未找到对应的平台账号': 'Platform account not found.',
  'SteamDT 请求超时，请检查网络连接': 'SteamDT request timed out. Check your connection.',
  '尚未配置行情 API Key，请在设置页填入 SteamDT 或 CSQAQ 的个人密钥':
    'No market API key configured. Add a SteamDT or CSQAQ key in Settings.',
  '尚未配置 SteamDT API Key': 'SteamDT API key is not configured.',
  'SteamDT API Key 无效或已过期，请在设置页重新核对':
    'SteamDT API key is invalid or expired. Check it in Settings.',
  'SteamDT 接口触发频控（1次/分钟），请稍后再试':
    'SteamDT rate limit reached (1/min). Try again shortly.',
  'CSQAQ 请求超时，请检查网络连接': 'CSQAQ request timed out. Check your connection.',
  '尚未配置 CSQAQ ApiToken': 'CSQAQ API token is not configured.',
  'CSQAQ 接口触发频率限制，请稍后再试':
    'CSQAQ rate limit reached. Try again shortly.',
  'Steam 64 位 ID 格式无效（需为 17 位纯数字，如 76561198...）':
    'Invalid SteamID64 (must be 17 digits starting with 76561198...).',
  'Steam 库存未公开，请在 Steam 隐私设置中将“库存”设为公开':
    'Steam inventory is private. Set Inventory to Public in Steam Privacy Settings.',
  'Steam 接口请求过于频繁（429），请等待 1~2 分钟后再试':
    'Steam rate limited (429). Wait 1–2 minutes and try again.',
  'Steam 返回库存读取失败，请确认 SteamID64 正确且库存公开':
    'Failed to read Steam inventory. Verify SteamID64 and make sure inventory is public.',
  '已存在相同磨损与模板编号的单品档案，请勿重复建档':
    'An item with the same float and pattern seed already exists.',
  '此档案没有可撤销的平仓记录': 'This item has no settlement record to undo.',
  '目标饰品不存在': 'Target item not found.',
  '请先选择至少一件在库印花或挂件':
    'Select at least one in-inventory sticker or charm.',
  '未找到对应的已绑定印花记录': 'Attached sticker record not found.',
  '待合并的饰品档案不存在': 'Item to merge was not found.',
  '两条档案的购入或饰品信息冲突，无法合并':
    'Cannot merge because purchase or item details conflict.',
  '交易订单记录不存在': 'Trade order not found.',
  '目标饰品档案不存在': 'Target item not found.',
  '饰品档案不存在': 'Item record not found.',
  '租单记录不存在': 'Rental order not found.',
  '目标资产不存在': 'Target item not found.',
  '该订单已经取消或排除': 'This order has already been cancelled or ignored.',
  '目标饰品已有购入记录': 'Target item already has a purchase record.',
  '该订单无法用于平仓，请核对成交状态、回款和日期':
    'This order cannot settle the item. Check fill status, proceeds, and date.',
  '待确认租单不存在': 'Pending rental order not found.',
  '待确认买卖单不存在': 'Pending trade order not found.',
  '请先填写 17 位 Steam 64 位 ID': 'Enter a 17-digit SteamID64 first.',
  '请输入有效的 17 位 Steam 64 位 ID（以 7656119 开头）':
    'Enter a valid 17-digit SteamID64 starting with 7656119.',
  '该 Steam 账号已在列表中，请勿重复添加':
    'This Steam account is already in the list.',
  '该 Steam64 ID 已存在于列表中，请勿重复':
    'This SteamID64 is already in the list.',
  '请先添加至少 1 个 17 位 Steam 64 位 ID':
    'Add at least one 17-digit SteamID64 first.',
  '请先填写视觉大模型 API Key（如 Gemini 或通义千问）':
    'Enter a vision model API key first.',
  '请先填写视觉模型 API Key':
    'Enter your vision model API key first.',
  '请先填写 API Key':
    'Enter your API key first.',
  '请先填写接口地址与模型名称':
    'Enter the endpoint URL and model name first.',
  '请先配置视觉模型接口地址与模型名称':
    'Configure the vision model endpoint URL and model name first.',
  '连接超时（12 秒），请检查网络或电脑端防火墙/内网穿透':
    'Connection timed out (12s). Check your network, firewall, or LAN/Tailscale tunnel.',
  '模型未返回任何识别文本，请更换更清晰的截图重试':
    'The model returned no text. Retry with a clearer screenshot.',
  '视觉模型未返回合法的 JSON 数组，请重试或更换模型':
    'The vision model did not return a valid JSON array. Retry or switch models.',
  '已取消识别': 'Recognition cancelled.',
  '请选择饰品或输入饰品名称': 'Select an item or enter an item name.',
  '买入金额必须大于 0 元': 'Purchase amount must be greater than 0.',
  'CSQAQ 接口拒绝访问，请检查 ApiToken 或在 CSQAQ 官网绑定当前公网 IP 白名单':
    'CSQAQ access denied. Check your API token or bind your current public IP in CSQAQ.',
  '正在扫描 Steam 库存，请稍候完成后再试':
    'Steam inventory scan is already running. Please wait.',
  '备份文件过大（超过 50MB），请确认选择的是正确的加密备份文件':
    'Backup file exceeds 50 MB. Make sure you selected a valid encrypted backup file.',
  '当前运行环境缺少安全随机数生成器 (CSPRNG)，无法安全加密备份':
    'No secure random generator (CSPRNG) available to encrypt backup.',
  '请输入有效的 USD/CNY 汇率（1 ~ 50）':
    'Enter a valid USD/CNY exchange rate between 1 and 50.',
  '刷新汇率失败，请检查网络连接或手动输入参考汇率':
    'Failed to refresh exchange rate. Check your connection or enter a rate manually.',
};

const PATTERN_ERRORS_EN: readonly [RegExp, string][] = [
  [
    /^SteamDT 批量行情频控，请\s*(\d+)\s*秒后重试$/,
    'SteamDT batch rate limit reached. Retry in $1s.',
  ],
  [
    /^SteamDT 行情请求失败\s*\(HTTP\s*(\d+)\)$/,
    'SteamDT quote request failed (HTTP $1).',
  ],
  [
    /^SteamDT 批量行情失败\s*\(HTTP\s*(\d+)\)$/,
    'SteamDT batch quote failed (HTTP $1).',
  ],
  [/^SteamDT 返回异常:\s*(.+)$/, 'SteamDT error: $1'],
  [
    /^SteamDT 分时K线请求失败\s*\(HTTP\s*(\d+)\)$/,
    'SteamDT intraday K-line request failed (HTTP $1).',
  ],
  [/^SteamDT 分时K线异常:\s*(.+)$/, 'SteamDT intraday K-line error: $1'],
  [
    /^SteamDT K线请求失败\s*\(HTTP\s*(\d+)\)$/,
    'SteamDT history request failed (HTTP $1).',
  ],
  [/^SteamDT K线异常:\s*(.+)$/, 'SteamDT history error: $1'],
  [
    /^CSQAQ 行情请求失败\s*\(HTTP\s*(\d+)\)$/,
    'CSQAQ quote request failed (HTTP $1).',
  ],
  [
    /^CSQAQ IP 白名单受限（(.+)），请先在 CSQAQ 官网绑定当前公网 IP$/,
    'CSQAQ IP whitelist blocked ($1). Bind your current public IP first.',
  ],
  [
    /^CSQAQ 商品ID查询失败\s*\(HTTP\s*(\d+)\)$/,
    'CSQAQ item ID lookup failed (HTTP $1).',
  ],
  [
    /^CSQAQ 历史图表请求失败\s*\(HTTP\s*(\d+)\)$/,
    'CSQAQ history chart request failed (HTTP $1).',
  ],
  [/^CSQAQ 返回异常:\s*(.+)$/, 'CSQAQ error: $1'],
  [/^CSQAQ 鉴权或白名单失败[:：]\s*(.+)$/, 'CSQAQ auth or IP whitelist error: $1'],
  [
    /^读取 Steam 库存网络异常：(.+)（详情已记入诊断日志）$/,
    'Steam inventory network error: $1 (details saved in Diagnostics logs).',
  ],
  [
    /^连接 Steam 社区超时或被中断\s*\((\d+)s\)[\s\S]*$/,
    'Steam Community timed out or was interrupted ($1s). Check your proxy/network and retry.',
  ],
  [
    /^读取 Steam 库存失败\s*\(HTTP\s*(\d+)\)$/,
    'Failed to fetch Steam inventory (HTTP $1).',
  ],
  [
    /^视觉模型接口返回 HTTP\s*(\d+)：(.+)$/,
    'Vision API returned HTTP $1: $2',
  ],
  [
    /^视觉模型返回了非 JSON 响应：(.+)$/,
    'Vision API returned a non-JSON response: $1',
  ],
  [
    /^视觉模型识别超时（(\d+)\s*秒）[\s\S]*$/,
    'Vision recognition timed out ($1s). Check your network or split long screenshots.',
  ],
  [/^模型返回错误：(.+)$/, 'Model error: $1'],
  [
    /^连接成功（(\d+)\s*ms），模型「(.+)」已就绪$/,
    'Connected ($1 ms). Model "$2" is ready.',
  ],
  [
    /^鉴权失败（HTTP\s*(\d+)），请检查 API Key 是否正确$/,
    'Authentication failed (HTTP $1). Check your API key.',
  ],
  [
    /^接口地址或模型名不存在（HTTP\s*404）：(.*)$/,
    'Endpoint URL or model not found (HTTP 404): $1',
  ],
  [/^接口返回 HTTP\s*(\d+)：(.*)$/, 'Endpoint returned HTTP $1: $2'],
  [
    /^无法连接到该地址（(.+)）。[\s\S]*$/,
    'Could not connect ($1). For a local PC, verify both devices share Wi-Fi or a Tailscale tunnel.',
  ],
  [/^采集当前页失败:\s*(.+)$/, 'Failed to capture current page: $1'],
];

function translateSingleErrorSegmentEn(segment: string): string {
  const trimmed = segment.trim();
  if (!trimmed) return trimmed;
  const providerMatch = /^(STEAMDT|CSQAQ|CLOUD_GATEWAY):\s*(.+)$/.exec(trimmed);
  const prefix = providerMatch ? `${providerMatch[1]}: ` : '';
  const body = providerMatch ? providerMatch[2].trim() : trimmed;

  const exact = EXACT_ERRORS_EN[body];
  if (exact) return `${prefix}${exact}`;

  for (const [pattern, replacement] of PATTERN_ERRORS_EN) {
    if (pattern.test(body)) {
      return `${prefix}${body.replace(pattern, replacement)}`;
    }
  }
  return trimmed;
}

/**
 * Extracts a displayable error message and maps known Chinese backend/domain
 * errors into English when English mode is active.
 */
export function localizeErrorMessage(
  language: AppLanguage,
  err: unknown,
): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (language !== 'en') return raw;

  const trimmed = raw.trim();
  const exact = EXACT_ERRORS_EN[trimmed];
  if (exact) return exact;

  if (trimmed.includes(' · ')) {
    return trimmed
      .split(' · ')
      .map(translateSingleErrorSegmentEn)
      .join(' · ');
  }

  return translateSingleErrorSegmentEn(trimmed);
}
