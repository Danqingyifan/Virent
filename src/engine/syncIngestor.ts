import {
  UnifiedRentalOrderDTO,
  UnifiedTradeOrderDTO,
  WalletBalanceDTO,
} from '@/adapters/platforms/types';
import { recordOrderSyncProgress } from '@/db/repositories/orderSyncProgress';
import {
  reconcileLedger,
  runInSyncTransaction,
  updatePlatformSyncCursor,
} from '@/db/repositories/portfolioRepo';
import {
  primarySyncAccountId,
  type OrderSyncCategory,
  type OrderSyncSource,
} from '@/engine/orderSyncIdentity';
import { ingestBuyOrders } from '@/engine/sync/ingestBuys';
import { ingestRentalOrders } from '@/engine/sync/ingestRentals';
import { ingestSellOrders } from '@/engine/sync/ingestSells';
import { createSyncIngestionContext } from '@/engine/sync/syncContext';
import { TradingPlatformCode } from '@/types/domain';

export interface PlatformSyncBatch {
  platform: TradingPlatformCode;
  buyOrders: UnifiedTradeOrderDTO[];
  sellOrders: UnifiedTradeOrderDTO[];
  rentalOrders: UnifiedRentalOrderDTO[];
  wallet: WalletBalanceDTO | null;
  progress?: { source: OrderSyncSource; completed: readonly OrderSyncCategory[] };
}

export interface PlatformSyncReport {
  platform: TradingPlatformCode;
  buysImported: number;
  sellsImported: number;
  positionsClosed: number;
  rentalsImported: number;
  rentalsUpdated: number;
  orphansBackfilled: number;
  orphansCreated: number;
  pendingConfirmCount: number;
  walletUpdated: boolean;
  syncedAt: number;
}

/**
 * Unified Cross-Platform Sync Ingestion Orchestrator.
 * Executes a 6-step causal, idempotent pipeline inside one SQLite transaction:
 *   1. Build in-memory context & legacy claim index
 *   2. Ingest BUY orders (and backfill ¥0 orphans)
 *   3. Ingest RENTAL orders (monotonic merge + status recalc)
 *   4. Ingest SELL / BUYOUT orders (close positions)
 *   5. Fixed-point ledger convergence (`reconcileLedger`)
 *   6. Advance wallet snapshot & sync progress cursors
 */
export function ingestPlatformSyncBatch(
  batch: PlatformSyncBatch,
  nowSec: number = Math.floor(Date.now() / 1000),
  options: { subAccountId?: string; updateSubAccount?: () => void } = {},
): PlatformSyncReport {
  const batchAccount = options.subAccountId ?? primarySyncAccountId(batch.platform);
  let report: PlatformSyncReport | null = null;

  runInSyncTransaction(() => {
    // 1. Initialize in-memory batch context
    const ctx = createSyncIngestionContext(batch, nowSec, batchAccount);

    // 2. Causal ingestion: BUY -> RENTAL -> SELL
    ingestBuyOrders(ctx, batch.buyOrders, batch.sellOrders);
    ingestRentalOrders(ctx, batch.rentalOrders);
    ingestSellOrders(ctx, batch.sellOrders, ctx.initialTradeOrders);

    // 5. Fixed-point convergence across newly resolved orphans & pending orders
    const converged = reconcileLedger(nowSec, { skipTransaction: true });
    const c = ctx.counters;
    c.orphansBackfilled += converged.buysBound;
    c.positionsClosed += converged.sellsSettled;
    c.pendingConfirmCount = Math.max(
      0,
      c.pendingConfirmCount -
        converged.buysBound -
        converged.rentalsBound -
        converged.sellsSettled,
    );

    // 6. Update wallet, cursor, and per-account sync progress
    const walletUpdated = batch.wallet !== null;
    if (
      walletUpdated ||
      c.buysImported > 0 ||
      c.sellsImported > 0 ||
      c.positionsClosed > 0 ||
      c.rentalsImported > 0 ||
      c.rentalsUpdated > 0
    ) {
      updatePlatformSyncCursor({
        platform: batch.platform,
        wallet: batch.wallet,
        latestOrderTime: ctx.getLatestOrderTime(),
        syncedAt: nowSec,
      });
    }
    if (batch.progress) {
      recordOrderSyncProgress({
        platform: batch.platform,
        accountId: batchAccount,
        source: batch.progress.source,
        completed: batch.progress.completed,
        seen: ctx.seen,
        nowSec,
      });
    }
    options.updateSubAccount?.();

    report = {
      platform: batch.platform,
      ...c,
      walletUpdated,
      syncedAt: nowSec,
    };
  });

  return report!;
}
