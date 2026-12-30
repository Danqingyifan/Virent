# Virent Architecture Guide

**English** | [简体中文](./ARCHITECTURE.zh-CN.md)

> This guide documents Virent's **data-flow-oriented** Local-First architecture (as of **v1.6.0**) so contributors can quickly understand layer boundaries and extension points.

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

| Layer | Directory | Responsibility | CS2 Semantics |
| :--- | :--- | :--- | :--- |
| **Infrastructure** | `src/infra/security/vault.ts` | Hardware keystore access (Android Keystore / iOS Keychain; memory fallback on Web/Node). Sensitive keys never touch SQLite or backups | No |
| **Infrastructure** | `src/infra/ai/vlmClient.ts` | Generic, preset-free OpenAI-compatible multimodal HTTP client (`OPENAI_COMPAT` Cloud API or `LOCAL_PC`), reachability probe, `think: false`, and timeouts | No |
| **Infrastructure** | `src/infra/crypto/sha256.ts` | Pure-TS FIPS 180-4 SHA-256 & UTF-8 codec shared by fingerprinting, backup crypto, and deterministic IDs | No |
| **Adapters** | `src/adapters/platforms/` | Declarative `PLATFORM_REGISTRY`, read-only WebView capture, pagination helpers, and JSON → DTO parsers for BUFF / UUYP / C5GAME / ECOSteam | Yes |
| **Adapters** | `src/adapters/steam/` | Multi-account public Steam inventory scanning and bundled offline Valve catalog / thumbnail mapping | Yes |
| **Adapters** | `src/adapters/market/` | SteamDT / CSQAQ dual-source live floor quotes (15-min cache) and incremental daily + weekly historical K-line sync | Yes |
| **Adapters** | `src/adapters/ocr/` | Dual-engine screenshot parsers: `localPlatformOrderParser.ts` (4-platform coordinate parser over `modules/virent-ocr`) and `screenshotOrderParser.ts` (Auto-detect AI Vision parser over `vlmClient.ts`) | Yes |

### 1.2 Unified DTO Contracts

Downstream ingestion (`src/engine/syncIngestor.ts`) and SQLite repositories remain agnostic of data origin (WebView Sync, Offline OCR, AI Vision, or Manual Entry) because `src/adapters/` emits three unified DTOs (`src/adapters/platforms/types.ts`):

- `UnifiedTradeOrderDTO`: Buy / sell / buyout orders (platform, external ID, direction, EN/CN name, float, seed, gross/fee/net cents, timestamp, raw JSON).
- `UnifiedRentalOrderDTO`: Rental orders (days, daily/gross/net rent, deposit, compensation, status, start/end/return/cooldown timestamps, source update time, raw JSON).
- `WalletBalanceDTO`: Available balance, frozen balance, and pending settlement rent.

### 1.3 Declarative `PLATFORM_REGISTRY` (`src/adapters/platforms/`)

As of **v1.4.7**, all platform-specific Web Sync quirks (whitelist domains, shortcuts, sync step URLs, empty-order endpoint whitelists, pagination config, active pull builders, and parsers) are consolidated declaratively inside `PLATFORM_REGISTRY` (`src/adapters/platforms/registry.ts`). `webviewBridge.ts`, `autoPagination.ts`, and `src/app/sync-webview/[platform].tsx` contain **zero hardcoded `platform ===` branches**.

```text
src/adapters/platforms/
├── types.ts                  Unified DTOs, WebViewShortcut & sync step contracts
├── registry.ts               Single-source declarative PLATFORM_REGISTRY
├── shared/
│   └── parsePrimitives.ts    Shared parsers (toCents / toCentsFromFenOrYuan / toUnixSec / extractRecordList / readSteamAssetId)
├── tradeStatusGuard.ts       Cross-platform cancellation / Steam trade-reversal guards
├── rejectedTradePayload.ts   Registry-driven rejected trade detector
├── orderPagination.ts        Generic pagination probing (hasOrderList / orderPageHasMore)
├── autoPagination.ts         Registry-driven WebView auto-pagination script builders
├── webviewBridge.ts          Read-only fetch/XHR ring buffer, domain allowlist, target URL matching & empty-endpoint verification
├── webviewProfile.ts         Android multi-WebView Profile isolation (multi-account logins)
├── buff.ts                   BUFF163 parser & read-only active pull helper
├── uuyp.ts                   Youpin898 parser (fen/yuan auto-detection, CST +08:00)
├── c5.ts / c5Sublease.ts     C5GAME parser (truncated batch expansion, sublease reward & reversal detection)
└── eco.ts                    ECOSteam parser (PreviewAssets float/seed trait join)
```

### 1.4 Adding a New Marketplace (2 Steps)

1. Implement `src/adapters/platforms/<platform>.ts` exporting whitelist domains, shortcuts, parsers (`parseBuyOrders` / `parseSellOrders` / optional `parseLeaseOrders` / `parseWallet`), `isRejected<Platform>TradePayload`, and `build<Platform>ActivePullScript`.
2. Register the declarative spec (including `syncSteps`, `emptyOrderUrlPatterns`, and `pagination`) in `PLATFORM_REGISTRY` (`src/adapters/platforms/registry.ts`) and add sanitized fixture tests under `src/adapters/platforms/__tests__/`.

---

## Stage 2: Ingestion & Idempotent Reconciliation

| Module | Path | Responsibility |
| :--- | :--- | :--- |
| **Fingerprint Normalization** | `src/engine/fingerprint.ts` | Sentinel cleaning (`[0,1]` float, `paintSeed`), 10-decimal truncation without rounding, `fingerprintHash` |
| **Item Taxonomy** | `src/engine/itemTaxonomy.ts` | `inferExterior` / `inferWeaponType` / `slugifyCanonicalId` |
| **Identity & Fungibles** | `src/engine/itemIdentity.ts` | Exact EN/CN equivalence (distinguishing vanilla vs. finishes) and stackable fungible detection |
| **Stored Payload Parsers** | `src/engine/storedSale.ts` / `storedRental.ts` | Registry-driven historical JSON decoding and Steam AssetID linking |
| **Idempotency & Merging** | `src/engine/orderSyncIdentity.ts` / `rentalSync.ts` | `[platform, accountId, category, externalId]` keys and monotonic rental status lattice |
| **3-Tier Matcher** | `src/engine/matcher.ts` | Four-step `matchIncomingItemToAsset` funnel |
| **6-Step Sync Pipeline** | `src/engine/syncIngestor.ts` + `src/engine/sync/` | `syncContext.ts` / `ingestBuys.ts` / `ingestRentals.ts` / `ingestSells.ts` |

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

### 3.1 Eleven Tables: Source vs. Derived/Cache (`src/db/schema.ts`)

- **Source of Truth (6)**: `item_dictionary`, `assets`, `trade_orders`, `rental_orders`, `platform_accounts`, `app_settings` (non-sensitive preferences only; secrets live in `src/infra/security/vault.ts`).
- **Derived & Cache (5)**:
  - `cashflow_ledger` (unique `(ref_order_type, ref_order_id, flow_type)`, deterministically rebuildable)
  - `price_snapshots` (15-min live quote cache)
  - `portfolio_daily_nav` (daily NAV snapshots)
  - `item_price_history` (persistent daily/weekly K-line cache, unique `(canonical_id, price_date)`)
  - `item_intraday_prices` (rolling 72-hour intraday snapshots for `1D` curves, unique `(canonical_id, timestamp_sec)`)
- **Integer Cents & Unique Indexes**: All monetary amounts are integer CNY cents; `(platform, COALESCE(sync_account_id, ''), ..., external_id)` enforces DB-level idempotency.

### 3.2 Acyclic Domain Repositories (`src/db/repositories/`)

```mermaid
flowchart TD
  SH["repoShared (Transactions / IDs / settings / locked IDs)"]
  CF["cashflowRepo (UPSERT / single-source rebuild)"]
  RB["recycleBinRepo (Ignore list / recycle bin)"]
  SW["settingsAndWalletRepo (Snapshots / dictionary / quotes / wallets / withdrawals)"]
  PH["priceHistoryRepo (item_price_history & item_intraday_prices caches)"]
  AS["assetRepo (CRUD / cost / settle / stickers / merge)"]
  OM["orderMutationsRepo (Manual / edit / delete / fee recalc)"]
  SU["syncUpsertRepo (Idempotent sync upserts)"]
  PQ["pendingQueueRepo (Confirmation queue / manual bind)"]
  RC["reconcileRepo (Fixed-point reconcileLedger / boot heal)"]
  BR["portfolioRepo (Thin facade barrel)"]

  CF --> SH
  RB --> SH
  SW --> SH
  SW --> PH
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

## Stage 4: Pure Finance, Charts, Export & Audit Engines

| Module | Path | Responsibility |
| :--- | :--- | :--- |
| **Shared Platform Fees** | `src/engine/platformFees.ts` | Default sell/withdrawal/rental rates, C5 sublease reward stacking & effective rate helpers |
| **Todo Alert Rules** | `src/engine/portfolioAlerts.ts` | Missing cost, <24h cooldown ending, and <24h lease expiry alerts |
| **Formatters & Display FX** | `src/engine/finance/formatters.ts` | `formatCents`, `formatPercent`, `yuanToCents`, CNY / USD display currency conversion |
| **Asset Metrics** | `src/engine/finance/assetMetrics.ts` | Interval merging, active/cooldown/idle day splits, unified lowest-ask Floor valuation |
| **Portfolio Summary** | `src/engine/finance/portfolioSummary.ts` | Net-of-withdrawal-fee P&L, NAV rollups, net out-of-pocket capital & monthly rent series |
| **Position Grouping** | `src/engine/finance/positionGrouping.ts` | Stock-style average cost, merged P&L, ROI / APR sorting & closed lifetime P&L |
| **XIRR Solver** | `src/engine/xirr.ts` | Newton-Raphson with `[-99%, +1000%]` bisection fallback |
| **Ledger Integrity Audit** | `src/engine/ledgerAudit.ts` | Shared `deriveExpectedCashflows` formula & 6-invariant checker |
| **Real Historical & 1D NAV** | `src/engine/navHistory.ts` | `1D / 1W / 1M / 3M / YTD / 1Y / MAX` NAV series from `item_intraday_prices` & `item_price_history` + wallet cash |
| **Single-Asset K-Line Series** | `src/engine/assetPriceSeries.ts` | Per-item `1D`–`MAX` price curve, dashed purchase cost reference line, `1W Range` & `1Y Range` stats |
| **Holdings Movers** | `src/engine/holdingsMovers.ts` | Real period delta strictly clamped to holding period & extremum-preserving sparkline downsampling |
| **K-Line Sync Providers** | `src/adapters/market/historyProviders.ts` / `historySyncService.ts` | SteamDT primary (daily + weekly long history) with CSQAQ fallback persisted to `item_price_history` |
| **Backup & Export** | `src/engine/backupCrypto.ts` / `backupService.ts` / `src/utils/xlsxWriter.ts` | Encrypt-then-MAC `.cszbackup.json`, zero-dependency OOXML `.xlsx` (CRC-32 + ZIP STORE + SpreadsheetML), and UTF-8 BOM CSV |

### Core Formulas

- **ROI (Total Return)** = `(cumulativeNetRent + pricePnl) / purchaseCost`.
- **Realized Rental APR** = net rent (after configured withdrawal fee) ÷ purchase cost × (365 ÷ total held days), including 7–8 day cooldowns and idle days.
- **Total Comprehensive P&L** = net rent + open Floor P&L + realized trade spread − realized withdrawal fees.
- **Account XIRR**: solves $\sum CF_i / (1+r)^{(t_i-t_0)/365} = 0$ over `cashflow_ledger` plus current NAV and pending rent.

---

## Stage 5: Zustand Slices, UI Layer & Native Modules

### 1. State Slices (Unidirectional Flow: Write SQLite → `refresh()` → `buildDerivedState`)

- `src/stores/usePortfolioStore.ts`: Composition root, boot initialization, silent TTL background auto-sync (`runBackgroundAutoSync`), and `refresh()`.
- `src/stores/portfolioDerived.ts`: Derived `summary`, `rentalsByAsset`, `dictionaryMap`, and `pendingConfirmOrders`.
- `src/stores/slices/{syncSlice,pendingAndRecycleSlice,ledgerMutationSlice,settingsSlice}.ts`: Domain action slices (including `.xlsx` / `.csv` exports, encrypted backups, currency settings, and silent K-line sync).
- All UI pages under `src/app/` have zero direct SQLite or Drizzle imports.

### 2. Modular UI & Shared Interaction Hooks

- **Dynamic Theme Engine (`src/theme/`)**: `ThemeProvider` + `useTheme` + `WeakMap`-cached `useThemedStyles` drive semantic `DARK_COLORS` / `LIGHT_COLORS` tokens (`src/theme/tokens.ts`) with synchronous boot preference reads (`themePreference.ts`, default `system`), `Appearance.setColorScheme`, and `expo-system-ui` (`userInterfaceStyle: "automatic"`).
- **Settings (`src/components/settings/`)**: Dedicated sub-pages for `SettingsAccountsPage`, `SettingsFeesPage`, `SettingsWithdrawalsPage`, `SettingsRemindersPage`, `SettingsBackupPage`, `SettingsMaintenancePage`, `SettingsAboutPage` (community, open-source repo, and collapsed sponsor QR sheet), and `SettingsSystemPage` (visible only in Preview/Dev builds; both channels expose a unified **Check for Updates** row, and Production also surfaces an auto-checked header Update button).
- **Drag Multi-Select (`src/hooks/useDragMultiSelect.ts` & `dragMultiSelectMath.ts`)**: Shared across Holdings, Orders, Sync pending queue, and Recycle Bin; JS owns `scrollOffset` authoritatively during active drag auto-scroll to eliminate async native `onScroll` snap-back.
- **Screenshot Import (`src/app/import-screenshot.tsx` & `src/components/ocr/`)**: Dual-engine On-device OCR / AI Vision review screen with Auto-detect platform & order type and `VlmConfigPanel`.

### 3. Android Native Modules & Config Plugins

- `modules/virent-ocr/`: Bundled offline Google ML Kit Chinese + Latin OCR module (`com.google.mlkit:text-recognition-chinese:16.0.1`) with automatic overlapping vertical bitmap tiling for scrolling screenshots.
- `modules/virent-holdings-widget/` + `plugins/withNativeHoldingsWidget.js`: Native scrollable `Virent · Holdings` home widget (`android:exported="false"`) with native Light & Dark layouts (`virent_holdings_widget_light.xml` / `virent_holdings_widget.xml`) resolving `system` / `light` / `dark` preferences dynamically.
- `modules/virent-webview-profile/` + `plugins/withWebViewMultiProfile.js`: Injects `ProfileStore` multi-profile isolation into `react-native-webview` for persistent multi-account logins.
- **Build & Release Separation**: `app.json` contains no personal EAS `owner`, `projectId`, or `updates.url`. `app.config.js` dynamically injects `EXPO_OWNER`, `EAS_PROJECT_ID`, `EXPO_UPDATES_URL`, and `APP_VARIANT` (`production` / `preview` / `development`), with `runtimeVersion.policy = "fingerprint"`.
- **License**: `AGPL-3.0-only` across `LICENSE` and `package.json`.
