# Virent User Guide

**English** | [简体中文](./USER_GUIDE.zh-CN.md)

Welcome to **Virent v1.0** — a **local-first, privacy-preserving** portfolio ledger built for CS2 skin rental landlords and collectors. Every record lives inside SQLite on your phone with zero centralized servers.

> **Suggested Reading Path**: Complete sections **1 → 2 → 4 → 8** (~3 minutes) to run the full loop: sync orders → view real K-line NAV → create an encrypted backup.  
> For security guarantees and network allowlists, see [SECURITY.md](../SECURITY.md).

---

## 1. First Launch & Clearing Demo Data

1. On first launch, Virent loads a **demo portfolio** so you can explore the NAV curve, position grouping, period movers, and order workflows immediately.
2. When ready to record your own data, open **Settings (⚙) → Maintenance** and tap **Clear Local Ledger**.
3. **Good to know**: Clearing the local ledger wipes only SQLite orders, holdings, and caches. It **does not** log you out of your signed-in marketplace WebView sessions.

---

## 2. Safe Built-in WebView Sync (BUFF / UUYP / C5 / ECO)

Virent treats every account on a marketplace as an equal peer: new users start with zero preset accounts, and each account you add creates its own isolated card and sync entry point.

### Step-by-Step

1. Open the **Sync** tab and tap **Add Account** under Marketplace Web Sync (supports multiple main and alt accounts on BUFF163, Youpin898/UUYP, C5GAME, and ECOSteam; Android isolates sessions via dedicated WebView Profiles).
2. Tap **Web Sync** on an account card to open the built-in browser and sign in on the official website (credentials and cookies never leave your WebView sandbox).
3. Choose between two capture modes in the bottom dock:
   - **One-Tap Sync All (Recommended)**: Visits buy orders, sell orders, rental orders, and wallet pages automatically in read-only mode.
   - **Single Category ▾**: Expands a drawer to capture just Buy, Sell, Rental, or Wallet on demand — handy for quick balance refreshes or missing recent orders.
4. Once records are captured, the primary button switches to **Save to Ledger (N)**. Tapping it writes all orders idempotently inside a single database transaction (re-syncing never creates duplicates).
5. The **⋯** overflow menu offers quick shortcuts to return home, manually capture the current page, import JSON, or inspect local diagnostic logs.

### Pending Match Queue & Recycle Bin

- **Pending Match Queue**: If a sell or rental order lacks sufficient float/pattern traits to identify a unique item, Virent holds it in the confirmation queue rather than guessing. You can manually assign the matching asset or ignore it.
- **Ignored List / Recycle Bin**: Ignored or deleted entries are kept under **Settings → Maintenance → Recycle Bin** with single and batch restore. Stickers attached to weapon skins and removed from the main holdings list remain isolated so they are never double counted alongside the skin.

---

## 3. Steam Multi-Account Public Inventory Sync

Steam inventory sync automatically reconciles **in-inventory status, 7–8 day trade-lock expiry dates, Steam AssetIDs, and skin thumbnails**.

1. In Steam privacy settings, set **Inventory** to **Public**.
2. Go to **Settings → Accounts & Market** and add an account label plus its **17-digit SteamID64** (e.g., `76561198...`).
3. Return to the **Sync** tab and run Steam Inventory Scan.
4. **Anti-Clutter Default**: By default, Steam sync **only updates existing ledger holdings** and ignores unrelated drops, medals, or personal items. Toggle "Import newly discovered unlinked items" in Settings only if you explicitly want them imported.
5. **Network Tip**: On networks where `steamcommunity.com` times out, enable an accelerator/proxy before scanning.

---

## 4. Live Quotes, Real K-Line Curves & Period Movers

Virent **never fabricates historical curves** without real price data, and **strictly excludes Steam Official Market prices** to avoid distorted valuations.

### Configuring Market API Keys

1. Open **Settings → Accounts & Market** and enter your personal **SteamDT API Key** and/or **CSQAQ Token** (stored strictly in hardware-backed storage).
2. If using **CSQAQ**, tap **Bind Current IP** after saving your token (CSQAQ requires IP whitelisting; re-bind after switching Wi-Fi, mobile data, or VPNs).
3. Virent prioritizes **SteamDT** (~120 req/min) and automatically falls back to **CSQAQ** (~1 req/sec) for missing items. Live quotes cache locally for **15 minutes** to conserve API quota.

### Floor vs. Quick-Sale Valuation

- **Floor**: Uses the lowest listing ask on your primary valuation platform (`BUFF / UUYP / C5`).
- **Quick Sale**: Uses a valid buy bid while automatically rejecting **abnormal custom bids higher than the same platform's lowest ask**. If the primary platform lacks a valid bid, Virent falls back across the other RMB platforms (`BUFF / UUYP / C5`). When no eligible bid exists anywhere, it honestly displays `--` (valued at `0`), then deducts configured sell and withdrawal fees.

### Historical Curves, Scrubbing & Movers

- Trigger historical K-line sync from **Overview** or **Sync** to plot `1W / 1M / 3M / YTD / 1Y / MAX` portfolio NAV curves from real daily item prices plus wallet cash.
- **Press & drag across the curve** to summon the vertical white crosshair and inspect the historical date's NAV, period change, and open P&L.
- Swipe the horizontal metric strip beneath the curve to browse Active Cost, Platform Cash, Cumulative Net Rent, and XIRR.
- **Holdings Performance (Movers)** displays mini sparklines, current value, and real period gain/loss per skin with sorting by value, percentage, delta, or name.
- **Customize Overview**: Tap the edit (pencil) icon in the top-right corner of Overview to remove, reorder, or re-add either peer-level v1.0.0 widget (**Total Net Asset Value** and **Holdings Performance**).

---

## 5. Holdings, Stickers & Orders Management

### Holdings Tab

- **Grouped / Single Views**: Group identical skins like stock shares to see average cost, combined P&L, and weighted APR, or drill into each individual float record.
- **Multi-Select & Back Gesture**: Enter multi-select to update statuses or holding purposes in bulk; swiping back or pressing the system Back button exits multi-select first instead of jumping back to Overview.
- **Holding Purpose Classification**:
  - **Rental**: Cashflow-focused skins held to earn rent;
  - **Appreciation**: Collector or swing-trade holdings;
  - **Personal**: Play skins cleanly moved out of investment analytics.
- **Asset Detail Sheet**: Inspect float/seed, multi-platform floor & bid quotes, attached stickers, and full trade/rental history.
- **Sticker / Charm Cost Migration**: Bind purchased stickers directly onto a weapon skin to roll their cost into the skin's cost basis while isolating the sticker from standalone holdings.

### Orders Tab

- **Unified Create & Edit Form**: Creating manual buy/sell/rental orders and editing an existing order's platform, linked skin, dates, or fees share one unified form — fixing a wrong platform or skin never requires deleting and re-entering.
- **Gross-First Rental Entry**: Defaults to **pre-fee daily rent × lease days** (quick presets: `8d / 10d / 30d`) to compute total gross rent automatically, then derives net rent using platform fee settings. Date pickers avoid mobile keyboard overlap.
- **Separated Base Fee & Sublease Reward (C5)**: Toggle **Subleased after rental ended** when editing rentals so platform base fees and sublease rewards stay cleanly separated (rewards apply only when subleased), with batch recalculation available in Settings.

---

## 6. Core Financial Metrics Explained

| Metric | Plain-Language Meaning | Calculation Basis |
| :--- | :--- | :--- |
| **Market Value (incl. Cash)** | Total value of held skins at the selected mode plus wallet cash | Held skins (Floor or net Quick Sale) + marketplace wallet balances |
| **Active Cost Basis** | Total cash spent acquiring currently unsold holdings | Net buy order amounts (including migrated sticker costs) |
| **Cumulative Net Rent** | Total rental income actually kept | Gross rent − base fee + sublease reward + compensation (less withdrawal fee if enabled) |
| **Realized Rental APR** | Dividend-style yield from rent alone | Cumulative net rent ÷ cost basis × (365 ÷ total held days), **including cooldown & idle days** |
| **Comprehensive APR** | Total-return yield combining rent and price movement | (Cumulative net rent + price P&L) ÷ cost basis × (365 ÷ total held days) |
| **Account XIRR** | Money-weighted annualized return across deposits & timing | Internal rate of return solved across `cashflow_ledger` and current NAV |
| **Payback Progress** | Share of purchase cost already recovered through rent | Cumulative net rent ÷ purchase cost (≥100% means fully paid off) |

---

## 7. Android Home Widgets

Long-press your home screen → Widgets → **Virent** to add either minimalist widget:

1. **Virent · NAV** (`CSNavWidget`): Displays total NAV (including wallet cash), 30-day change, and curve.
2. **Virent · Holdings** (`virent-holdings-widget`): Native Android scrollable list (no scrollbar) showing holdings, market values, and real 30-day changes right on the home screen.

> **Tip**: Widgets refresh automatically on ledger updates and periodically (~30 min). If an aggressive Android OEM power saver pauses background updates, open Virent once to refresh snapshots immediately.

---

## 8. Encrypted Backup, Restore, CSV Export & Integrity Audit

Back up your ledger locally before major syncs or phone upgrades.

### Encrypted Backup & Restore (`.cszbackup.json`)

1. Open **Settings → Data & Backup → Export Encrypted Backup**.
2. Set a passphrase (minimum 4 characters; strong passphrase recommended). A live progress bar tracks offline PBKDF2 key derivation and encryption.
3. Share immediately via the OS share sheet (cloud drive, messenger, PC) or tap **Save to Folder**; if skipped, the app reminds you where the file was saved.
4. To restore, open **Restore Encrypted Backup**, pick the `.cszbackup.json` file, and enter the original passphrase. Legacy `CS_RENT_LEDGER_BACKUP` v1 backups remain supported.
5. **Security Boundary**: API keys and WebView logins are intentionally excluded — re-enter keys and sign in again on a new device.

### CSV Export & Integrity Audit

- **CSV Export**: Generates a UTF-8 BOM `.csv` file with Holdings and Cashflows sheets ready for Excel.
- **Ledger Integrity Audit (Settings → Maintenance)**: Checks 6 core invariants (missing cost, unquoted holdings, pending orders, timeline anomalies, duplicate pairs, and `cashflow_ledger` drift vs. source orders). Tap **Rebuild Cashflow Ledger** anytime to deterministically recompute derived entries.

---

## 9. FAQ

**Q1: Why do some skins show `--` for Quick-Sale price?**  
No valid buy bid was found on `BUFF / UUYP / C5` (or an abnormal bid exceeding the same platform's lowest ask was filtered out). Virent honestly values Quick Sale at `0` rather than inflating it.

**Q2: Why is the portfolio NAV curve empty at first?**  
Virent refuses to fake backward-extrapolated curves. Add a `SteamDT` or `CSQAQ` key in **Settings → Accounts & Market** and run a historical K-line sync to populate real daily history.

**Q3: Why does the C5 wallet balance differ from "available balance" on the website?**  
Virent reads C5 **total assets** (`totalAmount` / `totalAssets` / `totalBalance` / `allAmount`, or sums available, instant-withdraw, frozen/deposit, and pending-settlement fields if no total field is returned) so cash stays consistent with your C5 account overview.

**Q4: Why didn't syncing a rental order automatically create a holding?**  
By design, **rentals never auto-create asset records** in v1.0. Items must enter via a buy order or manual entry first so missing buy orders never produce duplicate "ghost knives".

**Q5: Why did CSQAQ say my IP is not whitelisted?**  
CSQAQ binds API tokens to your current public IP. After switching between Wi-Fi, 5G, or VPNs, open **Settings → Accounts & Market** and tap **Bind Current IP** again.

**Q6: How do I check my version or upgrade safely?**  
Check **Settings → System** for your current version (e.g., `v1.0.0`) and OTA status. Release APKs downloaded from GitHub keep the same package name, so installing over an existing build preserves all local ledger data.
