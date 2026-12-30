# Virent User Guide

**English** | [简体中文](./USER_GUIDE.zh-CN.md)

Welcome to **Virent v1.6** — a **local-first, privacy-preserving** portfolio ledger built for CS2 skin rental landlords and collectors. Every record lives inside SQLite on your phone with zero centralized servers.

> **Suggested Reading Path**: Complete sections **1 → 2/3 → 5 → 9** (~3 minutes) to run the full loop: import orders → view `1D` & multi-year K-line NAV → create an encrypted backup or Excel export.  
> For security guarantees and network allowlists, see [SECURITY.md](../SECURITY.md).

---

## 1. First Launch & Demo Portfolio

1. On first launch, Virent loads a **showcase demo portfolio** (1-year historical K-lines, today's `1D` intraday curve, Rental & Hold pools, stacked positions, attached stickers, C5 sublease rewards, and withdrawals) so you can explore every screen offline.
2. When ready to record your own data, open **Settings (⚙) → Health & Recycle Bin** and tap **Clear Local Ledger**.
3. **Good to know**: Clearing the local ledger wipes only SQLite orders, holdings, and caches. It **does not** log you out of your signed-in marketplace WebView sessions. You can also reload the demo portfolio anytime under **Settings → Backup & Export**.

---

## 2. Safe Built-in WebView Sync (BUFF / UUYP / C5 / ECO)

Virent treats every account on a marketplace as an equal peer: new users start with zero preset accounts, and each account you add creates its own isolated card and sync entry point.

### Step-by-Step

1. Open the **Sync** tab and tap **Add Account** under Marketplace Web Sync (supports multiple main and alt accounts on BUFF163, Youpin898/UUYP, C5GAME, and ECOSteam; Android isolates sessions via dedicated WebView Profiles).
2. Tap **Web Sync** on an account card to open the built-in browser and sign in on the official website (credentials and cookies never leave your WebView sandbox).
3. Choose between two capture modes in the bottom dock:
   - **One-Tap Sync All (Recommended)**: Waits for each target page to settle and visits buy orders, sell orders, rental orders, and wallet pages automatically in read-only mode.
   - **Single Category ▾**: Expands a drawer to capture just Buy, Sell, Rental, or Wallet on demand — handy for quick balance refreshes or missing recent orders.
4. Once records are captured, the primary button switches to **Save to Ledger (N)**. Tapping it writes all orders idempotently inside a single database transaction (re-syncing never creates duplicates).
5. The **⋯** overflow menu offers quick shortcuts to return home, manually capture the current page, import JSON, or inspect local diagnostic logs.

### Pending Match Queue & Recycle Bin

- **Pending Match Queue**: If a sell or rental order lacks sufficient float/pattern traits to identify a unique item, Virent holds it in the confirmation queue rather than guessing. You can manually assign the matching asset or ignore it.
- **Ignored List / Recycle Bin**: Ignored or deleted entries are kept under **Settings → Health & Recycle Bin** with single and batch restore. Stickers attached to weapon skins and removed from the main holdings list remain isolated so they are never double counted alongside the skin.

---

## 3. Order Screenshot Import (Offline OCR & AI Vision)

Prefer not to sign into marketplaces in a browser, or need to backfill orders from mobile app screenshots? Open **Sync → Import Orders from Screenshots**.

### Two Recognition Engines

- **On-device OCR (Default, Free & 100% Offline)**: Powered by a bundled Google ML Kit Chinese + Latin native module (`modules/virent-ocr`). Works on all Android devices (no internet and no Google Play Services required), automatically tiles tall scrolling screenshots, deduplicates overlapping rows, and parses **BUFF / UUYP / C5 / ECO** Buy, Sell, and Rental screenshots with **Order Type = Auto** and **Marketplace = Auto** by default.
- **AI Vision (Optional Advanced Mode)**: Switch to **AI Vision** if you want to use your own generic **Cloud API** (any OpenAI-compatible vision endpoint + API key) or **Local PC** (e.g., Ollama / self-hosted endpoint on your LAN). Also defaults to Auto order type & marketplace detection, with built-in **Test Connection** verification.

### Review & Deduplicated Commit

- Every parsed order appears in an interactive draft review list where you can edit item names, prices, dates, lease days, or delete unwanted rows before committing.
- Deterministic order IDs prevent duplicate imports when screenshots overlap or are re-imported.

---

## 4. Steam Multi-Account Public Inventory Sync

Steam inventory sync automatically reconciles **in-inventory status, 7–8 day trade-lock expiry dates, Steam AssetIDs, and skin thumbnails**.

1. In Steam privacy settings, set **Inventory** to **Public**.
2. Go to **Settings → Accounts & APIs** and add an account label plus its **17-digit SteamID64** (e.g., `76561198...`).
3. Return to the **Sync** tab and run **Steam Inventory Scan**.
4. **Anti-Clutter Default**: By default, Steam sync **only updates existing ledger holdings** and ignores unrelated drops, medals, or personal items. Toggle "Import newly discovered unlinked items" in Settings only if you explicitly want them imported. Note that Valve's public inventory API hides newly acquired CS2 items for ~10 days before making them visible unauthenticated.

---

## 5. Live Quotes, `1D` Intraday, K-Line Curves & Dual Currency

Virent **never fabricates historical curves** without real price data, and **strictly excludes Steam Official Market prices** to avoid distorted valuations.

### Configuring Market API Keys & Auto Sync

1. Open **Settings → Accounts & APIs** and enter your personal **SteamDT API Key** and/or **CSQAQ Token** (stored strictly in hardware-backed storage).
2. If using **CSQAQ**, tap **Bind Current IP** after saving your token (CSQAQ requires IP whitelisting; re-bind after switching Wi-Fi, mobile data, or VPNs).
3. Virent prioritizes **SteamDT** (~120 req/min, including weekly long-history K-lines + daily K-lines) and automatically falls back to **CSQAQ** (~1 req/sec) for missing items.
4. **Silent Auto Sync**: Once API keys are saved, Virent automatically refreshes live quotes (15-min TTL), intraday `1D` snapshots, and missing historical K-lines quietly in the background when the app opens or resumes (Steam inventory scans remain manual).

### Overview Curves, Scrubbing & Movers

- Plot `1D / 1W / 1M / 3M / YTD / 1Y / MAX` portfolio NAV curves from real intraday & daily item prices plus wallet cash, using the primary valuation platform's lowest-ask **Floor** price (`BUFF / UUYP / C5`).
- **Press & drag across the curve** to summon the vertical white crosshair and inspect historical NAV, period change, and open P&L.
- Swipe the metric strip beneath the curve to browse Platform Cash, Cumulative Net Rent, and Account XIRR.
- **Holdings Performance (Movers)** displays mini sparklines, current value, and real period gain/loss per skin (strictly clamped to your holding period so pre-purchase market swings never distort personal P&L).
- **Appearance Theme (Follow System / Light / Dark)**: Defaults to **Follow System**; switch anytime under **Settings → Appearance** (`System / Light / Dark`) with instant updates across all screens, charts, system dialogs, and both Android desktop widgets.
- **CNY / USD Display Currency**: Toggle between **CNY (`¥`)** and **USD (`$`)** in **Settings** (with editable & refreshable reference FX rate). Display conversion never alters your underlying CNY ledger records.

---

## 6. Holdings, Asset Detail K-Lines, Stickers & Orders

### Holdings Tab

- **Positions / Lots & Grid / List Views**: Group identical skins like stock positions (`×N` cards with average cost, merged P&L, mixed status chips, and a Stock-style lot drilldown sheet) or inspect every individual float lot.
- **Sort By**: Sort by **Market Value (default)**, **ROI**, **Total APR**, **Rental APR**, or **Rent Payback**.
- **Smooth Drag Multi-Select**: Long-press any card and drag across rows (with smooth edge auto-scroll) to batch update **Purpose**, **Status**, **Write-off (¥0)**, or **Remove**. Swiping back exits multi-select first.
- **Holding Purpose Pools**:
  - **Hold (Default)**: Appreciation / collector holdings (skips rental idle & low-rent alerts);
  - **Rental**: Cashflow-focused skins tracked for occupancy & rental APR;
  - **Personal**: Play skins moved cleanly out of investment analytics into the Recycle Bin.

### Stock Events-Style Asset Detail Page

- Tap any holding to view its interactive `1D / 1W / 1M / 3M / YTD / 1Y / MAX` K-line chart with a dashed **purchase cost reference line**, **`1W Range` & `1Y Range`** price range bars, position summary, attached stickers, and complete trade/rental timeline.
- **Sticker / Charm Cost Migration**: Bind purchased stickers directly onto a weapon skin to roll their cost into the skin's cost basis while isolating them from standalone holdings.

### Orders Tab

- **Unified Create & Edit Form**: Creating manual buy/sell/rental orders and editing an existing order's platform, linked skin, dates, or fees share one unified form.
- **Gross-First Rental Entry**: Defaults to **pre-fee daily rent × lease days** (`8d / 10d / 30d` presets) and derives net rent via **Settings → Platform Fees**.
- **Separated Base Fee & Sublease Reward (C5)**: Toggle **Subleased after rental ended** so platform fees and sublease rewards stay cleanly separated, with batch recalculation available in **Settings → Platform Fees**.

---

## 7. Core Financial Metrics Explained

| Metric | Plain-Language Meaning | Calculation Basis |
| :--- | :--- | :--- |
| **Market Value (incl. Cash)** | Total value of held skins at lowest-ask Floor plus wallet cash | Held skins (primary platform Floor) + marketplace wallet balances |
| **Cumulative Net Rent** | Total rental income actually kept | Gross rent − base fee + sublease reward + compensation (less withdrawal fee if enabled) |
| **ROI (Total Return)** | Total percentage gain/loss on cost basis | (Cumulative net rent + price P&L) ÷ purchase cost |
| **Realized Rental APR** | Dividend-style annualized yield from rent alone | Cumulative net rent ÷ cost basis × (365 ÷ total held days), **including cooldown & idle days** |
| **Total APR** | Annualized total return combining rent and price movement | (Cumulative net rent + price P&L) ÷ cost basis × (365 ÷ total held days) |
| **Account XIRR** | Money-weighted annualized return across deposits & withdrawals | Internal rate of return solved across `cashflow_ledger` (including withdrawal fees) and current NAV |
| **Payback Progress** | Share of purchase cost already recovered through rent | Cumulative net rent ÷ purchase cost (≥100% means fully paid off) |

---

## 8. Android Home Widgets

Long-press your home screen → Widgets → **Virent** to add either minimalist widget:

1. **Virent · NAV** (`CSNavWidget`): Edge-to-edge curve synced automatically with your selected Overview timeframe (`1D / 1W / 1M / 3M / YTD / 1Y / MAX`), total NAV, and period change — automatically themed for Light and Dark modes.
2. **Virent · Holdings** (`virent-holdings-widget`): Native Android scrollable list (no scrollbar) showing holdings, market values, and real period changes right on the home screen — also supporting Light / Dark / Follow System appearance.

> **Tip**: Widgets refresh automatically on ledger updates and periodically (~30 min). If an aggressive Android OEM power saver pauses background updates, open Virent once to refresh snapshots immediately.

---

## 9. Encrypted Backup, Excel (`.xlsx`), CSV & Integrity Audit

Back up your ledger locally before major syncs or phone upgrades under **Settings → Backup & Export**.

### Encrypted Backup & Restore (`.cszbackup.json`)

1. Open **Settings → Backup & Export → Export Encrypted Backup**.
2. Set a passphrase (minimum 4 characters; strong passphrase recommended). A live progress bar tracks offline PBKDF2 key derivation and encryption.
3. Share immediately via the OS share sheet or tap **Save to Folder**.
4. To restore, open **Restore Encrypted Backup**, pick the `.cszbackup.json` file, and enter the original passphrase.
5. **Security Boundary**: API keys and WebView logins are intentionally excluded — re-enter keys and sign in again on a new device.

### Excel (`.xlsx`), CSV & Integrity Audit

- **Export to Excel (`.xlsx`)**: Generates a native, multi-sheet `.xlsx` workbook locally (**Holdings / Cashflows / Summary** with frozen headers, styled columns, and native numbers, localized to your current language).
- **Export to CSV (`.csv`)**: Generates a UTF-8 BOM `.csv` file with Holdings and Cashflows sections.
- **Withdrawals (Settings → Withdrawals)**: Log platform withdrawals and fees so realized withdrawal fees are accurately deducted from net profit and XIRR.
- **Ledger Integrity Audit (Settings → Health & Recycle Bin)**: Checks 6 core invariants (missing cost, unquoted holdings, pending orders, timeline anomalies, duplicate pairs, and `cashflow_ledger` drift vs. source orders). Tap **Rebuild Cashflow Ledger** anytime to deterministically recompute derived entries.

---

## 10. FAQ

**Q1: Does On-device OCR work on phones without Google Play Services?**  
Yes. Virent bundles the offline ML Kit Chinese + Latin model directly inside the APK (`modules/virent-ocr`). It requires zero internet access and zero GMS.

**Q2: Why is the portfolio NAV curve empty right after clearing demo data?**  
Virent refuses to fake backward-extrapolated curves. Add a `SteamDT` or `CSQAQ` key in **Settings → Accounts & APIs** — Virent will automatically sync real daily/weekly K-lines and `1D` intraday points.

**Q3: Why didn't newly bought stickers appear in Steam Inventory Sync?**  
Valve's unauthenticated public inventory API hides newly acquired CS2 items for roughly 10 days. Sync them via **Web Sync** or **Screenshot Import** instead; once Steam exposes them, inventory sync will link their AssetIDs automatically.

**Q4: Why didn't syncing a rental order automatically create a holding?**  
By design, **rentals never auto-create asset records**. Items must enter via a buy order, screenshot import, or manual entry first so missing buy orders never produce duplicate "ghost" holdings.

**Q5: Why did CSQAQ say my IP is not whitelisted?**  
CSQAQ binds API tokens to your current public IP. After switching between Wi-Fi, 5G, or VPNs, open **Settings → Accounts & APIs** and tap **Bind Current IP** again.

**Q6: How do I update Virent?**  
For pure JS/TS OTA updates, production builds automatically check on launch and show an **Update** icon next to the top-right Settings button whenever a new update is ready. When a new native module ships (e.g., `v1.4.9`), download and install the latest Release APK from GitHub Releases directly over your existing app — all local ledger data is preserved.
