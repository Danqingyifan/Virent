import { and, eq } from 'drizzle-orm';
import { ensureDatabaseInitialized, getDb, getSqliteDb } from '@/db/client';
import {
  appSettings,
  assets,
  cashflowLedger,
  rentalOrders,
  tradeOrders,
} from '@/db/schema';
import { deriveExpectedCashflows } from '@/engine/ledgerAudit';
import type {
  AssetRecord,
  RentalOrderRecord,
  TradeOrderRecord,
  WithdrawalRecord,
} from '@/types/domain';
import { genId, parseSettingJson, runInSyncTransaction } from '@/db/repositories/repoShared';

export function syncTradeCashflowInTx(params: {
  orderId: string;
  assetId: string | null;
  direction: string;
  matchConfidence: string;
  netAmountCents: number;
  flowTime: number;
  notes: string;
  nowSec: number;
}): void {
  const db = getDb();
  const sqliteDb = getSqliteDb();
  const net = Math.round(params.netAmountCents);
  const committed =
    Boolean(params.assetId) &&
    params.matchConfidence !== 'IGNORED' &&
    params.matchConfidence !== 'PENDING_CONFIRM' &&
    net > 0;

  if (!committed) {
    sqliteDb.runSync(
      `DELETE FROM cashflow_ledger WHERE ref_order_type = 'TRADE' AND ref_order_id = ?`,
      [params.orderId],
    );
    return;
  }

  const flowType =
    params.direction === 'BUY'
      ? 'PURCHASE_OUT'
      : params.direction === 'BUYOUT'
        ? 'BUYOUT_IN'
        : 'SELL_IN';
  const amountCents = params.direction === 'BUY' ? -net : net;
  const existingRows = db
    .select({ id: cashflowLedger.id })
    .from(cashflowLedger)
    .where(
      and(
        eq(cashflowLedger.refOrderType, 'TRADE'),
        eq(cashflowLedger.refOrderId, params.orderId),
      ),
    )
    .all();
  if (existingRows.length > 0) {
    sqliteDb.runSync(
      `UPDATE cashflow_ledger
       SET flow_time = ?, flow_type = ?, amount_cents = ?, asset_id = ?
       WHERE id = ?`,
      [params.flowTime, flowType, amountCents, params.assetId, existingRows[0].id],
    );
    for (let i = 1; i < existingRows.length; i++) {
      sqliteDb.runSync(`DELETE FROM cashflow_ledger WHERE id = ?`, [existingRows[i].id]);
    }
  } else {
    db.insert(cashflowLedger)
      .values({
        id: genId('cf'),
        flowTime: params.flowTime,
        flowType,
        amountCents,
        assetId: params.assetId,
        refOrderType: 'TRADE',
        refOrderId: params.orderId,
        notes: params.notes,
        createdAt: params.nowSec,
      })
      .run();
  }
}

export function syncRentalCashflowInTx(params: {
  rentalId: string;
  assetId: string | null;
  matchConfidence: string;
  netRentCents: number;
  compensationCents: number;
  flowTime: number;
  compFlowTime?: number;
  rentNotes: string;
  compNotes?: string;
  nowSec: number;
}): void {
  const db = getDb();
  const sqliteDb = getSqliteDb();
  const upsertTyped = (
    flowType: 'RENT_IN' | 'COMPENSATION_IN',
    amountRaw: number,
    ts: number,
    notes: string,
  ) => {
    const amount = Math.round(amountRaw);
    const committed =
      Boolean(params.assetId) &&
      params.matchConfidence !== 'IGNORED' &&
      params.matchConfidence !== 'PENDING_CONFIRM' &&
      amount > 0;
    if (!committed) {
      sqliteDb.runSync(
        `DELETE FROM cashflow_ledger WHERE ref_order_type = 'RENTAL' AND ref_order_id = ? AND flow_type = ?`,
        [params.rentalId, flowType],
      );
      return;
    }
    const existingRows = db
      .select({ id: cashflowLedger.id })
      .from(cashflowLedger)
      .where(
        and(
          eq(cashflowLedger.refOrderType, 'RENTAL'),
          eq(cashflowLedger.refOrderId, params.rentalId),
          eq(cashflowLedger.flowType, flowType),
        ),
      )
      .all();
    if (existingRows.length > 0) {
      sqliteDb.runSync(
        `UPDATE cashflow_ledger
         SET flow_time = ?, amount_cents = ?, asset_id = ?
         WHERE id = ?`,
        [ts, amount, params.assetId, existingRows[0].id],
      );
      for (let i = 1; i < existingRows.length; i++) {
        sqliteDb.runSync(`DELETE FROM cashflow_ledger WHERE id = ?`, [existingRows[i].id]);
      }
    } else {
      db.insert(cashflowLedger)
        .values({
          id: genId('cf'),
          flowTime: ts,
          flowType,
          amountCents: amount,
          assetId: params.assetId,
          refOrderType: 'RENTAL',
          refOrderId: params.rentalId,
          notes,
          createdAt: params.nowSec,
        })
        .run();
    }
  };

  upsertTyped('RENT_IN', params.netRentCents, params.flowTime, params.rentNotes);
  upsertTyped(
    'COMPENSATION_IN',
    params.compensationCents,
    params.compFlowTime ?? params.flowTime,
    params.compNotes ?? `${params.rentNotes} · 赔付`,
  );
}

export interface CashflowRebuildResult {
  previousCount: number;
  rebuiltCount: number;
  previousNetCents: number;
  nextNetCents: number;
  diffCents: number;
}

/**
 * Reconstructs `cashflow_ledger` deterministically from the single sources of
 * truth (`assets`, `trade_orders`, `rental_orders`, and `withdrawals`).
 */
export function rebuildCashflowLedgerFromOrders(
  nowSec = Math.floor(Date.now() / 1000),
): CashflowRebuildResult {
  ensureDatabaseInitialized();
  let result: CashflowRebuildResult = {
    previousCount: 0,
    rebuiltCount: 0,
    previousNetCents: 0,
    nextNetCents: 0,
    diffCents: 0,
  };

  runInSyncTransaction(() => {
    const db = getDb();
    const assetRows = db.select().from(assets).all() as AssetRecord[];
    const tradeRows = db.select().from(tradeOrders).all() as TradeOrderRecord[];
    const rentalRows: RentalOrderRecord[] = db
      .select()
      .from(rentalOrders)
      .all()
      .map((r) => ({
        ...r,
        platform: r.platform as RentalOrderRecord['platform'],
        matchConfidence: r.matchConfidence as RentalOrderRecord['matchConfidence'],
        status: r.status as RentalOrderRecord['status'],
        isSubleased: r.isSubleased === 1,
        subleaseRewardCents: r.subleaseRewardCents ?? 0,
      }));
    const existingCashflows = db.select().from(cashflowLedger).all();
    const wdRow = db
      .select()
      .from(appSettings)
      .where(eq(appSettings.key, 'withdrawal_records_json'))
      .get();
    const withdrawals = parseSettingJson<WithdrawalRecord[]>(wdRow?.value, []);

    const expected = deriveExpectedCashflows({
      assets: assetRows,
      tradeOrders: tradeRows,
      rentalOrders: rentalRows,
      withdrawals,
      nowSec,
    });

    const previousCount = existingCashflows.length;
    const previousNetCents = existingCashflows.reduce(
      (sum, cf) => sum + cf.amountCents,
      0,
    );
    const nextNetCents = expected.reduce((sum, cf) => sum + cf.amountCents, 0);

    db.delete(cashflowLedger).run();
    for (const entry of expected) {
      db.insert(cashflowLedger)
        .values({
          id: genId('cf'),
          flowTime: entry.flowTime,
          flowType: entry.flowType,
          amountCents: entry.amountCents,
          assetId: entry.assetId,
          refOrderType: entry.refOrderType,
          refOrderId: entry.refOrderId,
          notes: entry.notes,
          createdAt: nowSec,
        })
        .run();
    }

    result = {
      previousCount,
      rebuiltCount: expected.length,
      previousNetCents,
      nextNetCents,
      diffCents: nextNetCents - previousNetCents,
    };
  });

  return result;
}
