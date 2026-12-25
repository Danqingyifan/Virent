import {
  canMergeDuplicateHoldings,
  createItemIdentityGroupResolver,
} from '@/engine/itemIdentity';
import type {
  AssetRecord,
  CashflowRecord,
  CashflowType,
  ItemDictionaryRecord,
  PriceSnapshotRecord,
  RentalOrderRecord,
  TradeOrderRecord,
  WithdrawalRecord,
} from '@/types/domain';

const TWELVE_HOURS_SEC = 12 * 3600;

export const CASHFLOW_TYPES: readonly CashflowType[] = [
  'PURCHASE_OUT',
  'SELL_IN',
  'BUYOUT_IN',
  'RENT_IN',
  'COMPENSATION_IN',
  'WITHDRAW_FEE_OUT',
] as const;

export interface DerivedCashflowEntry {
  flowTime: number;
  flowType: CashflowType;
  amountCents: number;
  assetId: string | null;
  refOrderType: 'TRADE' | 'RENTAL' | 'MANUAL' | null;
  refOrderId: string | null;
  notes: string;
}

export interface TemporalAnomaly {
  kind: 'SELL_BEFORE_BUY' | 'RENTAL_BEFORE_BUY' | 'SETTLED_WITHOUT_SALE';
  assetId: string;
  canonicalId: string;
  orderId?: string;
  primaryTime: number;
  secondaryTime?: number;
}

export interface DuplicateAssetPair {
  assetAId: string;
  assetBId: string;
  canonicalId: string;
}

export interface CashflowTypeDrift {
  flowType: CashflowType;
  actualCents: number;
  expectedCents: number;
  diffCents: number;
}

export interface CashflowDriftSummary {
  isConsistent: boolean;
  actualCount: number;
  expectedCount: number;
  actualNetCents: number;
  expectedNetCents: number;
  driftCents: number;
  perTypeMismatchCount: number;
  perType: CashflowTypeDrift[];
}

export interface LedgerIntegrityReport {
  healthStatus: 'HEALTHY' | 'ATTENTION' | 'DRIFT';
  totalIssueCount: number;
  missingCostAssets: AssetRecord[];
  unquotedAssets: AssetRecord[];
  pendingConfirmCount: number;
  temporalAnomalies: TemporalAnomaly[];
  duplicateAssetPairs: DuplicateAssetPair[];
  cashflowDrift: CashflowDriftSummary;
}

function isCommittedOrder(matchConfidence: string): boolean {
  return (
    matchConfidence !== 'IGNORED' && matchConfidence !== 'PENDING_CONFIRM'
  );
}

/**
 * Deterministically derives the complete cashflow_ledger from the sole
 * sources of truth: assets, trade_orders, rental_orders, and withdrawals.
 * Shared identically by both `auditLedgerIntegrity` and
 * `rebuildCashflowLedgerFromOrders`.
 */
export function deriveExpectedCashflows(params: {
  assets: AssetRecord[];
  tradeOrders: TradeOrderRecord[];
  rentalOrders: RentalOrderRecord[];
  withdrawals: WithdrawalRecord[];
  nowSec: number;
}): DerivedCashflowEntry[] {
  const { assets, tradeOrders, rentalOrders, withdrawals, nowSec } = params;
  const assetById = new Map(assets.map((a) => [a.id, a]));
  const buyOrderSumByAsset = new Map<string, number>();
  const entries: DerivedCashflowEntry[] = [];

  // 1. Committed BUY trade orders -> PURCHASE_OUT
  for (const o of tradeOrders) {
    if (
      o.direction !== 'BUY' ||
      !o.assetId ||
      !assetById.has(o.assetId) ||
      !isCommittedOrder(o.matchConfidence) ||
      o.netAmountCents <= 0
    ) {
      continue;
    }
    const net = Math.round(o.netAmountCents);
    entries.push({
      flowTime: o.tradeTime,
      flowType: 'PURCHASE_OUT',
      amountCents: -net,
      assetId: o.assetId,
      refOrderType: 'TRADE',
      refOrderId: o.id,
      notes: `${o.platform} 买入 (${o.externalOrderId || o.id})`,
    });
    buyOrderSumByAsset.set(
      o.assetId,
      (buyOrderSumByAsset.get(o.assetId) ?? 0) + net,
    );
  }

  // 2. Reconcile assets whose purchaseCostCents exceeds committed BUY orders
  // (covers manual assets without BUY trade orders and bound stickers without BUY rows)
  for (const a of assets) {
    const cost = Math.round(a.purchaseCostCents);
    if (cost <= 0) continue;
    const covered = buyOrderSumByAsset.get(a.id) ?? 0;
    if (cost > covered) {
      entries.push({
        flowTime: a.purchaseTime,
        flowType: 'PURCHASE_OUT',
        amountCents: -(cost - covered),
        assetId: a.id,
        refOrderType: 'MANUAL',
        refOrderId: a.id,
        notes: '资产购入成本差额对齐',
      });
    }
  }

  // 3. Committed SELL / BUYOUT trade orders -> SELL_IN / BUYOUT_IN
  // (¥0 write-offs with netAmountCents === 0 intentionally emit no inflow row)
  for (const o of tradeOrders) {
    if (
      (o.direction !== 'SELL' && o.direction !== 'BUYOUT') ||
      !o.assetId ||
      !assetById.has(o.assetId) ||
      !isCommittedOrder(o.matchConfidence) ||
      o.netAmountCents <= 0
    ) {
      continue;
    }
    const net = Math.round(o.netAmountCents);
    entries.push({
      flowTime: o.tradeTime,
      flowType: o.direction === 'BUYOUT' ? 'BUYOUT_IN' : 'SELL_IN',
      amountCents: net,
      assetId: o.assetId,
      refOrderType: 'TRADE',
      refOrderId: o.id,
      notes: `${o.platform} 平仓 (${o.externalOrderId || o.id})`,
    });
  }

  // 4. Committed RENTAL orders -> RENT_IN / COMPENSATION_IN
  for (const r of rentalOrders) {
    if (
      !r.assetId ||
      !assetById.has(r.assetId) ||
      !isCommittedOrder(r.matchConfidence)
    ) {
      continue;
    }
    const netRent = Math.round(r.netRentCents);
    if (netRent > 0) {
      entries.push({
        flowTime: Math.min(r.actualReturnTime ?? r.startTime, nowSec),
        flowType: 'RENT_IN',
        amountCents: netRent,
        assetId: r.assetId,
        refOrderType: 'RENTAL',
        refOrderId: r.id,
        notes: `${r.platform} 租金 (${r.leaseDays}天)`,
      });
    }
    const comp = Math.round(r.compensationCents);
    if (comp > 0) {
      entries.push({
        flowTime: Math.min(r.actualReturnTime ?? r.expectedEndTime, nowSec),
        flowType: 'COMPENSATION_IN',
        amountCents: comp,
        assetId: r.assetId,
        refOrderType: 'RENTAL',
        refOrderId: r.id,
        notes: `${r.platform} 赔付 (${r.externalLeaseId || r.id})`,
      });
    }
  }

  // 5. Realized withdrawal fees -> WITHDRAW_FEE_OUT
  for (const w of withdrawals) {
    const fee = Math.round(w.feeCents);
    if (fee <= 0) continue;
    entries.push({
      flowTime: w.withdrawTime,
      flowType: 'WITHDRAW_FEE_OUT',
      amountCents: -fee,
      assetId: null,
      refOrderType: 'MANUAL',
      refOrderId: w.id,
      notes: `${w.platform} 提现手续费 (${w.channel})`,
    });
  }

  entries.sort((a, b) => {
    if (a.flowTime !== b.flowTime) return a.flowTime - b.flowTime;
    if (a.flowType !== b.flowType) return a.flowType.localeCompare(b.flowType);
    return (a.refOrderId ?? '').localeCompare(b.refOrderId ?? '');
  });

  return entries;
}

/**
 * Pure consistency audit checking 6 portfolio invariants across holdings,
 * quotes, pending queue, temporal causality, duplicate candidates, and
 * derived cashflow_ledger conservation.
 */
export function auditLedgerIntegrity(params: {
  assets: AssetRecord[];
  tradeOrders: TradeOrderRecord[];
  rentalOrders: RentalOrderRecord[];
  cashflows: CashflowRecord[];
  prices: Record<string, PriceSnapshotRecord>;
  withdrawals: WithdrawalRecord[];
  dictionaryMap: Record<string, ItemDictionaryRecord>;
  pendingConfirmCount: number;
  nowSec: number;
}): LedgerIntegrityReport {
  const {
    assets,
    tradeOrders,
    rentalOrders,
    cashflows,
    prices,
    withdrawals,
    dictionaryMap,
    pendingConfirmCount,
    nowSec,
  } = params;

  const activeAssets = assets.filter((a) => a.status !== 'SETTLED');

  // 1. Active holdings missing purchase cost (all categories, including wearless)
  const missingCostAssets = activeAssets.filter(
    (a) => a.purchaseCostCents <= 0,
  );

  // 2. Active holdings missing live market quotes
  const unquotedAssets = activeAssets.filter((a) => !prices[a.canonicalId]);

  // 4. Temporal & settlement causality anomalies (12h clock/timezone tolerance)
  const committedSalesByAsset = new Set<string>();
  for (const o of tradeOrders) {
    if (
      o.assetId &&
      (o.direction === 'SELL' || o.direction === 'BUYOUT') &&
      isCommittedOrder(o.matchConfidence)
    ) {
      committedSalesByAsset.add(o.assetId);
    }
  }

  const terminalRentalsByAsset = new Set<string>();
  const earliestRentalByAsset = new Map<string, RentalOrderRecord>();
  for (const r of rentalOrders) {
    if (!r.assetId || !isCommittedOrder(r.matchConfidence)) continue;
    if (r.status === 'BOUGHT_OUT' || r.status === 'COMPENSATED') {
      terminalRentalsByAsset.add(r.assetId);
    }
    const prev = earliestRentalByAsset.get(r.assetId);
    if (!prev || r.startTime < prev.startTime) {
      earliestRentalByAsset.set(r.assetId, r);
    }
  }

  const temporalAnomalies: TemporalAnomaly[] = [];
  for (const a of assets) {
    if (
      a.status === 'SETTLED' &&
      !committedSalesByAsset.has(a.id) &&
      !terminalRentalsByAsset.has(a.id)
    ) {
      temporalAnomalies.push({
        kind: 'SETTLED_WITHOUT_SALE',
        assetId: a.id,
        canonicalId: a.canonicalId,
        primaryTime: a.settledTime ?? a.updatedAt,
      });
    }

    if (
      a.purchaseCostCents > 0 &&
      a.status === 'SETTLED' &&
      a.settledTime !== null &&
      a.settledTime < a.purchaseTime - TWELVE_HOURS_SEC
    ) {
      temporalAnomalies.push({
        kind: 'SELL_BEFORE_BUY',
        assetId: a.id,
        canonicalId: a.canonicalId,
        primaryTime: a.settledTime,
        secondaryTime: a.purchaseTime,
      });
    }

    if (a.purchaseCostCents > 0) {
      const earliest = earliestRentalByAsset.get(a.id);
      if (earliest && earliest.startTime < a.purchaseTime - TWELVE_HOURS_SEC) {
        temporalAnomalies.push({
          kind: 'RENTAL_BEFORE_BUY',
          assetId: a.id,
          canonicalId: a.canonicalId,
          orderId: earliest.id,
          primaryTime: earliest.startTime,
          secondaryTime: a.purchaseTime,
        });
      }
    }
  }

  // 5. Suspected duplicate active holdings (O(N) group bucketing + greedy 1-to-1 pairing)
  const duplicateAssetPairs: DuplicateAssetPair[] = [];
  const resolveGroup = createItemIdentityGroupResolver(dictionaryMap);
  const activeByGroup = new Map<string, AssetRecord[]>();
  for (const a of activeAssets) {
    const g = resolveGroup(a.canonicalId);
    let list = activeByGroup.get(g);
    if (!list) {
      list = [];
      activeByGroup.set(g, list);
    }
    list.push(a);
  }
  const pairedIds = new Set<string>();
  for (const group of activeByGroup.values()) {
    if (group.length < 2) continue;
    for (let i = 0; i < group.length; i++) {
      const a = group[i];
      if (pairedIds.has(a.id)) continue;
      for (let j = i + 1; j < group.length; j++) {
        const b = group[j];
        if (pairedIds.has(b.id)) continue;
        if (canMergeDuplicateHoldings(a, b, dictionaryMap)) {
          duplicateAssetPairs.push({
            assetAId: a.id,
            assetBId: b.id,
            canonicalId: a.canonicalId,
          });
          pairedIds.add(a.id);
          pairedIds.add(b.id);
          break;
        }
      }
    }
  }

  // 6. cashflow_ledger vs deterministically derived expected cashflows
  const expected = deriveExpectedCashflows({
    assets,
    tradeOrders,
    rentalOrders,
    withdrawals,
    nowSec,
  });

  const actualByType = new Map<CashflowType, number>();
  let actualNetCents = 0;
  for (const cf of cashflows) {
    actualNetCents += cf.amountCents;
    actualByType.set(
      cf.flowType,
      (actualByType.get(cf.flowType) ?? 0) + cf.amountCents,
    );
  }

  const expectedByType = new Map<CashflowType, number>();
  let expectedNetCents = 0;
  for (const cf of expected) {
    expectedNetCents += cf.amountCents;
    expectedByType.set(
      cf.flowType,
      (expectedByType.get(cf.flowType) ?? 0) + cf.amountCents,
    );
  }

  const perType: CashflowTypeDrift[] = CASHFLOW_TYPES.map((flowType) => {
    const actualCents = actualByType.get(flowType) ?? 0;
    const expectedCents = expectedByType.get(flowType) ?? 0;
    return {
      flowType,
      actualCents,
      expectedCents,
      diffCents: actualCents - expectedCents,
    };
  });

  const perTypeMismatchCount = perType.filter((t) => t.diffCents !== 0).length;
  const driftCents = actualNetCents - expectedNetCents;
  const cashflowDrift: CashflowDriftSummary = {
    isConsistent:
      driftCents === 0 &&
      cashflows.length === expected.length &&
      perTypeMismatchCount === 0,
    actualCount: cashflows.length,
    expectedCount: expected.length,
    actualNetCents,
    expectedNetCents,
    driftCents,
    perTypeMismatchCount,
    perType,
  };

  const totalIssueCount =
    missingCostAssets.length +
    unquotedAssets.length +
    pendingConfirmCount +
    temporalAnomalies.length +
    duplicateAssetPairs.length +
    (cashflowDrift.isConsistent ? 0 : 1);

  const healthStatus =
    !cashflowDrift.isConsistent || temporalAnomalies.length > 0
      ? 'DRIFT'
      : totalIssueCount > 0
        ? 'ATTENTION'
        : 'HEALTHY';

  return {
    healthStatus,
    totalIssueCount,
    missingCostAssets,
    unquotedAssets,
    pendingConfirmCount,
    temporalAnomalies,
    duplicateAssetPairs,
    cashflowDrift,
  };
}
