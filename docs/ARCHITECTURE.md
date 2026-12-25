# Virent Architecture Guide

**English** | [简体中文](./ARCHITECTURE.zh-CN.md)

> This guide documents Virent's **data-flow-oriented** Local-First architecture so contributors can quickly understand layer boundaries and extension points.

## Dependency Pyramid

Virent enforces a strict unidirectional layered architecture: upper layers may call lower layers, while domain-agnostic infrastructure never imports CS2 business logic.

```mermaid
flowchart TD
  APP["src/app/ (Expo Router screens & UI)"]
  STORES["src/stores/ (Zustand state & derived selectors)"]
  ENGINE["src/engine/ (Reconciliation, state machine, finance, XIRR, audit)"]
  ADAPTERS["src/adapters/ (Domain data-source adapters)"]
  DB["src/db/ (SQLite source of truth & repositories)"]
  INFRA["src/infra/ (Generic device & AI infrastructure)"]

  APP --> STORES
  APP --> ADAPTERS
  APP --> INFRA
  STORES --> ENGINE
  STORES --> ADAPTERS
  STORES --> DB
  ADAPTERS --> INFRA
  ENGINE --> DB
```

---

## Stage 1: `src/infra/` & `src/adapters/`

### 1.1 Separating Infrastructure from Domain Adapters

Earlier iterations mixed hardware secret storage (`vault.ts`) and VLM HTTP clients inside `src/adapters/` alongside marketplace parsers. Splitting them clarified boundaries:

| Layer | Directory | Responsibility | CS2 Semantics |
| :--- | :--- | :--- | :--- |
| **Infrastructure** | `src/infra/security/vault.ts` | Hardware keystore access (Android Keystore / iOS Keychain; memory fallback on Web/Node). Sensitive keys never touch SQLite or backups | No |
| **Infrastructure** | `src/infra/ai/vlmClient.ts` | Generic OpenAI-compatible multimodal HTTP client (Gemini / Qwen-VL / local Ollama / custom), reachability probe, `think: false`, and timeouts | No |
| **Adapters** | `src/adapters/platforms/` | Read-only WebView capture, pagination helpers, and JSON → DTO parsers for BUFF / UUYP / C5GAME / ECOSteam | Yes |
| **Adapters** | `src/adapters/steam/` | Multi-account public Steam inventory scanning and bundled Valve catalog / icon mapping | Yes |
| **Adapters** | `src/adapters/market/` | SteamDT / CSQAQ dual-source live quotes (15-min cache) and incremental historical K-line sync | Yes |
| **Adapters** | `src/adapters/ocr/` | Screenshot order parser calling `src/infra/ai/vlmClient.ts` (hidden in v1.0.0 UI) | Yes |

> **Simplification Note**: Stage 1 removed rarely used, high-maintenance C5/ECO OpenAPI clients (including the pure-TS RSA-SHA256 ASN.1/DER signer). `IPlatformReadAdapter` remains in `src/adapters/platforms/types.ts` for future extensions.

### 1.2 Unified DTO Contracts

Downstream ingestion (`src/engine/syncIngestor.ts`) and SQLite repositories remain agnostic of data origin because `src/adapters/` emits three unified DTOs (`src/adapters/platforms/types.ts`):

- `UnifiedTradeOrderDTO`: Buy / sell / buyout orders (platform, external ID, direction, EN/CN name, float, seed, gross/fee/net cents, timestamp, raw JSON).
- `UnifiedRentalOrderDTO`: Rental orders (days, daily/gross/net rent, deposit, compensation, status, start/end/return/cooldown timestamps, source update time, raw JSON).
- `WalletBalanceDTO`: Available balance, frozen balance, and pending settlement rent.

### 1.3 `src/adapters/platforms/` Layout

```text
src/adapters/platforms/
├── types.ts                  Unified DTOs, WebViewShortcut & read adapter contracts
├── registry.ts               Single-source PLATFORM_REGISTRY lookup table
├── shared/
│   └── parsePrimitives.ts    Shared parsers (toCents / toCentsFromFenOrYuan / toUnixSec / extractRecordList / readSteamAssetId)
├── tradeStatusGuard.ts       Cross-platform cancellation / Steam trade-reversal guards
├── rejectedTradePayload.ts   Registry-driven rejected trade detector
├── orderPagination.ts        Generic pagination probing (hasOrderList / orderPageHasMore)
├── autoPagination.ts         WebView auto-pagination & date-window script builders
├── webviewBridge.ts          Read-only fetch/XHR ring buffer, domain allowlist & routing
├── webviewProfile.ts         Android multi-WebView Profile isolation (multi-account logins)
├── buff.ts                   BUFF163 parser & read-only active pull helper
├── uuyp.ts                   Youpin898 parser (fen/yuan auto-detection, CST +08:00)
├── c5.ts                     C5GAME parser (truncated batch expansion & reversal detection)
└── eco.ts                    ECOSteam parser (PreviewAssets float/seed trait join)
```

**Read-Only WebView Workflow**:
1. **Allowlist Gate**: `isAllowedSyncUrl(platform, url)` validates hostnames against `PLATFORM_REGISTRY[platform].whitelistDomains` before any script injection.
2. **Passive Observation**: `buildPassiveInterceptorScript` records up to 30 JSON API responses into `window.__CS_RECENT_RESPONSES__` without mutating outbound requests.
3. **Explicit Category Collection**: `collectFromCapturedResponses` runs only the parser matching the active step (`BUY` / `SELL` / `LEASE` / `WALLET`) newest-first, deduplicating by `externalOrderId` / `externalLeaseId`.

### 1.4 Adding a New Marketplace (3 Steps)

1. Implement `src/adapters/platforms/<platform>.ts` exporting whitelist domains, shortcuts, `parseBuyOrders` / `parseSellOrders` / optional `parseLeaseOrders` / `parseWallet`, `isRejected<Platform>TradePayload`, and `build<Platform>ActivePullScript`.
2. Register the spec in `PLATFORM_REGISTRY` (`src/adapters/platforms/registry.ts`).
3. Add default URL steps in `PLATFORM_SYNC_STEPS` (`src/adapters/platforms/webviewBridge.ts`) and sanitized fixture tests under `src/adapters/platforms/__tests__/`.

---

## Stage 2: Ingestion & Idempotent Reconciliation

| Module | Path | Responsibility |
| :--- | :--- | :--- |
| **Pure SHA-256 / UTF-8** | `src/infra/crypto/sha256.ts` | FIPS 180-4 SHA-256 & UTF-8 codec shared by `fingerprint.ts`, `backupCrypto.ts`, and `portfolioRepo.ts` |
| **Fingerprint Normalization** | `src/engine/fingerprint.ts` | Sentinel cleaning (`[0,1]` float, `paintSeed`), 10-decimal truncation without rounding, `fingerprintHash` |
| **Item Taxonomy** | `src/engine/itemTaxonomy.ts` | `inferExterior` / `inferWeaponType` / `slugifyCanonicalId` (decoupled from Steam adapter) |
| **Identity & Fungibles** | `src/engine/itemIdentity.ts` | Exact EN/CN equivalence (distinguishing vanilla vs. finishes) and stackable fungible detection |
| **Stored Payload Parsers** | `src/engine/storedSale.ts` / `storedRental.ts` | Registry-driven historical JSON decoding and Steam AssetID linking |
| **Idempotency & Merging** | `src/engine/orderSyncIdentity.ts` / `rentalSync.ts` | `[platform, accountId, category, externalId]` keys and monotonic rental status lattice |
| **3-Tier Matcher** | `src/engine/matcher.ts` | Four-step `matchIncomingItemToAsset` funnel |
| **6-Step Sync Pipeline** | `src/engine/syncIngestor.ts` + `src/engine/sync/` | `syncContext.ts` / `ingestBuys.ts` / `ingestRentals.ts` / `ingestSells.ts` |

### Four-Step Matching Funnel (`matchIncomingItemToAsset`)

1. **Sanitize & Fingerprint**: Nulls out sentinel values; generates `SHA-256(canonicalId:seed:wear10)` when wear has ≥10 decimals and `0 ≤ seed ≤ 1000`.
2. **Hard Filters**: Exact canonical/alias match; settlement cutoff `eventTime <= settledTime + 12h`; buy causality `eventTime >= purchaseTime - 12h` (`±12h` absorbs UTC/+8 timezone drift and date truncation); float tolerance `<= 0.0001`; matching `paintSeed` when both exist.
3. **Tier 1 Exact Identity**: `fingerprintHash` → unique Steam `assetid` → unique high-precision rental float.
4. **Tier 2 Fuzzy + FIFO / Tier 3 Create**: Non-overlapping lease intervals (60s slack); physical evidence gate on sales; FIFO for fungible stackables; ambiguous matches enter `PENDING_CONFIRM`; rentals never auto-create holdings in v1.0.

### Single-Transaction Pipeline (`ingestPlatformSyncBatch`)

```mermaid
flowchart LR
  C["1. syncContext (Load snapshot / claim legacy)"]
  B["2. ingestBuys (Insert buys / backfill ¥0 orphans)"]
  R["3. ingestRentals (Monotonic merge / recompute status)"]
  S["4. ingestSells (Close sales / retry pending)"]
  F["5. reconcileLedger (Fixed-point convergence)"]
  P["6. Update wallet balances & account cursors"]

  C --> B --> R --> S --> F --> P
```

---

## Stage 3: SQLite Source of Truth & Repositories

### 3.1 Ten Tables: Source vs. Derived/Cache

- **Source of Truth (6)**: `item_dictionary`, `assets`, `trade_orders`, `rental_orders`, `platform_accounts`, `app_settings` (non-sensitive preferences only; secrets live in `src/infra/security/vault.ts`).
- **Derived & Cache (4)**: `cashflow_ledger` (unique `(ref_order_type, ref_order_id, flow_type)`, fully rebuildable), `price_snapshots` (15-min quote cache), `portfolio_daily_nav` (daily NAV snapshots), `item_price_history` (persistent daily K-line cache, unique `(canonical_id, price_date)`).
- **Integer Cents & Unique Indexes**: All monetary amounts are integer cents; `(platform, COALESCE(sync_account_id, ''), ..., external_id)` enforces DB-level idempotency.

### 3.2 Acyclic Domain Repositories (`src/db/repositories/`)

The former 6,105-line monolithic `portfolioRepo.ts` is split into strictly acyclic domain modules behind a thin compatibility barrel:

- `priceHistoryRepo.ts`: Batch upserts, coverage queries, and reset-safe in-memory index for `item_price_history`.

```mermaid
flowchart TD
  SH["repoShared (Transactions / IDs / settings / locked IDs)"]
  CF["cashflowRepo (UPSERT / single-source rebuild)"]
  RB["recycleBinRepo (Ignore list / recycle bin)"]
  SW["settingsAndWalletRepo (Snapshots / dictionary / quotes / wallets)"]
  AS["assetRepo (CRUD / cost / settle / stickers / merge)"]
  OM["orderMutationsRepo (Manual / edit / delete / fee recalc)"]
  SU["syncUpsertRepo (Idempotent sync upserts)"]
  PQ["pendingQueueRepo (Confirmation queue / manual bind)"]
  RC["reconcileRepo (Fixed-point reconcileLedger / boot heal)"]
  BR["portfolioRepo (Thin facade barrel)"]

  CF --> SH
  RB --> SH
  SW --> SH
  AS --> SH
  AS --> CF
  AS --> RB
  AS --> SW
  OM --> SH
  OM --> CF
  OM --> SW
  OM --> AS
  SU --> SH
  SU --> AS
  PQ --> SH
  PQ --> RB
  PQ --> SW
  PQ --> AS
  RC --> SH
  RC --> RB
  RC --> SW
  RC --> AS
  RC --> PQ
  BR --> RC
  BR --> OM
  BR --> SU
```

---

## Stage 4: Pure Finance, Fee Policies, XIRR & Audit Engines

| Module | Path | Responsibility |
| :--- | :--- | :--- |
| **C5 Sublease Semantics** | `src/adapters/platforms/c5Sublease.ts` | Parses C5 `status=21 / subleaseStatus=4` and multi-item suffixes |
| **Shared Platform Fees** | `src/engine/platformFees.ts` | Default sell/withdrawal/rental rates, C5 sublease reward stacking & effective rate helpers |
| **Todo Alert Rules** | `src/engine/portfolioAlerts.ts` | Missing cost, <24h cooldown ending, and <24h lease expiry alerts |
| **Formatters** | `src/engine/finance/formatters.ts` | `formatCents`, `formatPercent`, `yuanToCents` |
| **Asset Metrics** | `src/engine/finance/assetMetrics.ts` | Interval merging, active/cooldown/idle day splits, FLOOR/LIQUIDATION valuation |
| **Portfolio Summary** | `src/engine/finance/portfolioSummary.ts` | Net-of-withdrawal-fee P&L, dual NAV rollups, net out-of-pocket capital & monthly rent series |
| **Position Grouping** | `src/engine/finance/positionGrouping.ts` | Stock-style average cost, merged P&L, capital-time weighted APR & closed lifetime P&L |
| **Finance Barrel** | `src/engine/finance.ts` | 45-line backward-compatible barrel |
| **XIRR Solver** | `src/engine/xirr.ts` | Newton-Raphson with `[-99%, +1000%]` bisection fallback |
| **Ledger Integrity Audit** | `src/engine/ledgerAudit.ts` | Shared `deriveExpectedCashflows` formula & 6-invariant checker |
| **Buy-Bid Filter** | `src/engine/valuationBid.ts` | `isSaneBuyBid` rejects abnormal bids exceeding floor ask; RMB fallback, never Steam Market |
| **Real Historical NAV** | `src/engine/navHistory.ts` | `1W / 1M / 3M / YTD / 1Y / MAX` NAV series from `item_price_history` + wallet cash (no fabricated backfill) |
| **Holdings Movers** | `src/engine/holdingsMovers.ts` | Real period delta & extremum-preserving sparkline downsampling with sorting |
| **K-Line Sync Providers** | `src/adapters/market/historyProviders.ts` / `historySyncService.ts` | SteamDT primary (~120 req/min) with CSQAQ fallback (~1 req/sec) persisted to `item_price_history` |

### Core Formulas

- **Realized Rental APR** = net rent (after configured withdrawal fee) ÷ purchase cost × (365 ÷ total held days), including 7–8 day cooldowns and idle days.
- **Quick-Sale Value (`LIQUIDATION`)** = `buyBidCents × (1 − sellFeeRate) × (1 − withdrawFeeRate)`.
- **Total Comprehensive P&L** = net rent + open P&L (linked to FLOOR/LIQUIDATION) + realized trade spread − realized withdrawal fees.
- **Account XIRR**: solves $\sum CF_i / (1+r)^{(t_i-t_0)/365} = 0$ over `cashflow_ledger` plus current NAV and pending rent.

---

## Stage 5: Zustand Slices & Modular UI Layer

### 1. State Slices (Unidirectional Flow: Write SQLite → `refresh()` → `buildDerivedState`)

| Module | Lines | Responsibility |
| :--- | :---: | :--- |
| `src/stores/usePortfolioStore.ts` | 132 | Store composition root, boot init & `refresh()` |
| `src/stores/portfolioStoreTypes.ts` | 264 | Shared state & action contracts |
| `src/stores/portfolioDerived.ts` | 175 | Derived `summary`, `rentalsByAsset`, `dictionaryMap`, `pendingConfirmOrders` |
| `src/stores/slices/syncSlice.ts` | 339 | Market quotes, K-line sync, Steam scans & order ingestion |
| `src/stores/slices/pendingAndRecycleSlice.ts` | 124 | Pending confirmation queue & recycle bin actions |
| `src/stores/slices/ledgerMutationSlice.ts` | 223 | Asset/order CRUD, fees, stickers & merges |
| `src/stores/slices/settingsSlice.ts` | 200 | Valuation mode, fees, language, accounts, withdrawals & backups |

All UI pages under `src/app/` have zero direct SQLite or Drizzle imports. Date parsing is centralized in `src/utils/dateInput.ts`.

### 2. Screen & Modal Decomposition

| Screen / Component | Before | After | Extracted Modules |
| :--- | :---: | :---: | :--- |
| `src/app/settings.tsx` | 2,462 | 472 | `src/components/settings/{settingsShared,SettingsAccountsPage,SettingsFeesPage,SettingsWithdrawalsRemindersPage,SettingsBackupPage,SettingsMaintenancePage,SettingsSystemPage,LedgerIntegritySection,BackupModals,WithdrawalModal,EditSteamAccountModal}.tsx` |
| `src/app/asset/[id].tsx` | 2,113 | 1,625 | `src/components/asset/{AttachStickerModal,SettlementModals,AssetAuxModals}.tsx` |
| `src/app/(tabs)/orders.tsx` | 2,111 | 1,517 | `src/components/orders/{OrderBatchModals,EditOrderModals}.tsx` |
| `src/app/(tabs)/index.tsx` | 1,492 | 1,328 | `src/components/dashboard/DashboardModals.tsx` |
| `src/app/(tabs)/assets.tsx` | 1,376 | 893 | `src/components/assets/{PositionDrilldownModal,BatchStatusModal}.tsx` |
| `src/app/(tabs)/sync.tsx` | 1,391 | 1,171 | `src/components/sync/SyncModals.tsx` |
| `src/app/import-screenshot.tsx` | 1,372 | 1,135 | `src/components/ocr/{OcrAssetPickerModal,VlmConfigPanel}.tsx` *(hidden in v1.0.0 UI)* |
| `src/app/sync-webview/[platform].tsx` | 1,547 | 1,384 | `src/hooks/webviewSyncHelpers.ts` |
| `src/components/ManualRentalModal.tsx` | 1,497 | 658 | `src/components/manual-order/{ManualBuyForm,ManualSellForm,ManualRentalForm,manualOrderStyles}.tsx` |

### 3. v1.0.0 Core Dashboard & Native Modules

- **Two-Widget v1.0.0 Scope (`src/engine/dashboardWidgets.ts`)**: Exposes only `HERO_NAV` and `HOLDINGS_MOVERS`; other `DashboardWidgetId` variants remain typed and deferred, and legacy saved layouts prune them automatically.
- **Android Native Extensions & Config Plugins**:
  - `modules/virent-holdings-widget/` + `plugins/withNativeHoldingsWidget.js`: Native scrollable `Virent · Holdings` home widget (`android:exported="false"`, real 30-day changes).
  - `modules/virent-webview-profile/` + `plugins/withWebViewMultiProfile.js`: Injects `ProfileStore` multi-profile isolation into `react-native-webview` for persistent multi-account logins.
- **Security Policy**: Outbound allowlists, backup crypto (`PBKDF2-HMAC-SHA256` + `SHA256-CTR` + `HMAC-SHA256`), and audit checklist live in [`SECURITY.md`](../SECURITY.md).

---

## Stage 6: Open Source & v2.0 Open Core Boundary

- **Plugin Interface (`src/services/cloud/`)**: `types.ts` defines `CloudCapability` (`MARKET_RENTAL_RANKING`, `SKIN_LIQUIDITY_INSIGHT`, `ENCRYPTED_CLOUD_SYNC`); `noopCloudService.ts` ships as the zero-network v1.0 default; `index.ts` exposes `registerCloudService()` for optional v2.0 extensions.
- **Public/Private Build Separation**: `app.json` contains no personal EAS `owner`, `projectId`, or `updates.url`. `app.config.js` dynamically loads `EXPO_OWNER`, `EAS_PROJECT_ID`, and `EXPO_UPDATES_URL` from `process.env` or gitignored `.env.local` (template: `.env.example`).
- **License**: `AGPL-3.0-only` across `LICENSE` and `package.json`.
