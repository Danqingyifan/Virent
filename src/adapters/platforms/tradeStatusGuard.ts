const STATUS_PREFIX_RE =
  /^(?:订单|交易|购买|出售|买入|卖出|租赁|出租|报价|(?:buy|sell|sale|purchase|trade|order|lease|rent|offer)[\s_-]+)/i;

const REJECTED_STATUS_RE =
  /^(?:已?(?:取消|关闭|撤回|撤销|回滚|退回|退款|作废|退单|失败)|(?:撤回|撤销|回滚|退款)成功|被?(?:卖家|买家)已?(?:撤回|撤销)|被(?:撤回|撤销)|对方已?撤回|对方已?撤销|售后退款|撤回退款|cancelled|canceled|failed|failure|refunded|reversed|revoked|rolled[\s_-]*back|trade[\s_-]*reversed|rejected|closed)$/i;

const REVERSAL_FLAG_KEYS = new Set([
  'reversedside',
  'reverseside',
  'reversestatus',
  'tradereversestatus',
  'revokestatus',
  'traderevokestatus',
  'rollbackstatus',
  'traderollbackstatus',
  'refundstatus',
  'refundstate',
  'reversetype',
  'revoketype',
  'rollbacktype',
  'isreversed',
  'isrevoked',
  'isrollback',
  'tradereversed',
  'istradereversed',
  'isrefunded',
]);

const REJECTION_REASON_KEYS = new Set([
  'cancelreason',
  'reversereason',
  'revokereason',
  'rollbackreason',
  'failreason',
]);

const EMPTY_REASON_RE = /^(?:无|未|none|null|n\/a|0|false|-)$/i;
const DISCLAIMER_REASON_RE =
  /无交易撤回|不可撤回|未撤回|无撤回|超过撤回有效期/i;

/**
 * Checks whether a normalized platform status text represents a cancelled,
 * failed, refunded, or Steam trade-reversed order.
 */
export function isRejectedStatusText(raw: string): boolean {
  let cleaned = raw.trim();
  if (!cleaned) return false;
  for (let i = 0; i < 2; i++) {
    const next = cleaned.replace(STATUS_PREFIX_RE, '').trim();
    if (next === cleaned) break;
    cleaned = next;
  }
  return REJECTED_STATUS_RE.test(cleaned);
}

/**
 * Checks explicit reversal/rollback/refund status flags and rejection reason
 * fields on a raw platform order or item record.
 */
export function hasExplicitTradeReversalFlag(
  rec: Record<string, unknown>,
): boolean {
  for (const [rawKey, value] of Object.entries(rec)) {
    if (value === null || value === undefined) continue;
    const key = rawKey.toLowerCase().replace(/_/g, '');

    if (REVERSAL_FLAG_KEYS.has(key)) {
      if (typeof value === 'boolean') {
        if (value) return true;
      } else if (typeof value === 'number') {
        if (Number.isFinite(value) && value > 0) return true;
      } else if (typeof value === 'string') {
        const s = value.trim().toLowerCase();
        if (
          !s ||
          s === '0' ||
          s === 'false' ||
          s === 'no' ||
          s === 'none' ||
          s === 'null' ||
          s === 'normal' ||
          s === 'n/a' ||
          s === '-'
        ) {
          continue;
        }
        const n = Number(s);
        if (Number.isFinite(n)) {
          if (n > 0) return true;
        } else if (s === 'true' || s === 'yes') {
          return true;
        }
      }
      continue;
    }

    if (REJECTION_REASON_KEYS.has(key) && typeof value === 'string') {
      const reason = value.trim();
      if (
        reason &&
        !EMPTY_REASON_RE.test(reason) &&
        !DISCLAIMER_REASON_RE.test(reason)
      ) {
        return true;
      }
    }
  }
  return false;
}
