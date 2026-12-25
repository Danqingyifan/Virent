# Virent

**English** | [简体中文](./README.zh-CN.md)

A **local-first, privacy-preserving** mobile portfolio ledger and true-yield analytics app for CS2 skin rental landlords and collectors.

All trade and rental histories, SQLite records, and platform credentials stay strictly on your device — zero business backend servers, zero credential uploads, strictly read-only WebView sync. Licensed under **AGPL-3.0-only**, with an Open Core boundary (`src/services/cloud/`) reserved for optional v2.0 cloud features.

- **End-User Handbook**: [docs/USER_GUIDE.md](./docs/USER_GUIDE.md)
- **Security & Audit Policy**: [SECURITY.md](./SECURITY.md)
- **Architecture Guide**: [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)

---

## 3-Minute Quick Start (Users)

1. **Install the APK**: Download and install the latest `Virent v1.0.0` Android APK from GitHub Releases.
2. **Explore & Clear Demo Data**: Browse the built-in sample portfolio on first launch; when ready for real data, go to **Settings → Maintenance** and clear the local ledger (your logged-in platform WebView sessions remain untouched).
3. **Sync Marketplaces**: Open the **Sync** tab, tap **Add Account** for **BUFF163 / Youpin898 (UUYP) / C5GAME / ECOSteam**, sign in inside the read-only WebView, and tap **One-Tap Sync All** to commit orders locally.
4. **(Optional) Market Quotes & Steam Inventory**: Enter your own `SteamDT` / `CSQAQ` API keys in **Settings → Accounts & Market** for live Floor/Quick-Sale quotes and real daily K-line history; add 17-digit `SteamID64` accounts to track 7–8 day trade locks.
5. **Create an Encrypted Backup**: Export an encrypted `.cszbackup.json` file under **Settings → Data & Backup** and store your passphrase safely.

See [docs/USER_GUIDE.md](./docs/USER_GUIDE.md) for the complete walkthrough and FAQ.

---

## Security & Privacy Pledge

CS2 inventories and marketplace sessions are high-value targets. Virent v1.0 eliminates password sharing and ledger uploads at the architecture level:

| Pledge | Implementation | Auditable Source |
| :--- | :--- | :--- |
| **Zero Business Backend** | Open-source v1.0 ships with `NoopCloudService`; ledgers never leave local SQLite | [noopCloudService.ts](./src/services/cloud/noopCloudService.ts) |
| **Hardware-Backed Secrets** | `SteamDT` / `CSQAQ` keys live strictly in Android Keystore / iOS Keychain, never SQLite or backups | [vault.ts](./src/infra/security/vault.ts) |
| **Official Allowlist & Read-Only Sync** | WebView observes JSON responses only on official platform domains; zero auto-trading, repricing, or withdrawals | [registry.ts](./src/adapters/platforms/registry.ts), [webviewBridge.ts](./src/adapters/platforms/webviewBridge.ts) |
| **Offline Encrypted Backups** | `PBKDF2-HMAC-SHA256` + `SHA256-CTR` + `HMAC-SHA256` (Encrypt-then-MAC), always stripping `secureCredKey` | [backupCrypto.ts](./src/engine/backupCrypto.ts), [backupService.ts](./src/engine/backupService.ts) |
| **Zero Production Telemetry** | Diagnostic logs redact sensitive keys and restrict console/dev sinks strictly to `__DEV__` builds | [diagLogger.ts](./src/utils/diagLogger.ts) |

See [SECURITY.md](./SECURITY.md) for the full outbound network allowlist, storage boundaries, and 5-minute code audit checklist.

---

## Core Features (v1.0.0 Local-First)

- **Cross-Platform Read-Only Sync (No OpenAPI Keys Required)**: Built-in WebView sync for **BUFF163 / Youpin898 (UUYP) / C5GAME / ECOSteam** buy, sell, and rental orders plus wallet total assets, with isolated Android WebView Profiles for multi-account logins.
- **Steam Multi-Account Inventory & Cooldown Tracking**: Scans public inventories and extracts 7–8 day trade-lock expiration times; calibrates existing holdings by default so unrelated drops stay out of the ledger.
- **Dual Market Feeds & Real K-Line Curves**: Integrates **SteamDT / CSQAQ** with automatic fallback, abnormal buy-bid filtering, and strict exclusion of Steam Official Market prices; builds `1W / 1M / 3M / YTD / 1Y / MAX` portfolio NAV curves (with long-press crosshair scrubbing) and period movers from real daily history.
- **Minimalist Overview**: Seamless full-bleed dark design featuring two peer-level core widgets in v1.0.0 (`Total Net Asset Value` and `Holdings Performance`), freely removable, reorderable, and re-addable.
- **Holding Purpose & Sticker Cost Migration**: Classify items as **Rental / Appreciation / Personal** (personal items move cleanly out of investment tracking); attach stickers/charms to weapon skins and migrate their cost basis without double counting.
- **One-Way Idempotent Reconciliation & Recycle Bin**: Three-tier physical fingerprint matching + five-state lifecycle machine (`IN_INVENTORY` / `LISTED` / `RENTING` / `COOLDOWN` / `SETTLED`). Rentals never auto-create asset records. Includes a pending confirmation queue, recycle bin, and separated C5 base fee vs. sublease reward tracking.
- **Institutional-Grade Portfolio Metrics**:
  - Dual valuation modes: `FLOOR` (lowest ask) and `LIQUIDATION` (quick-sale net of sell & withdrawal fees);
  - **Realized Rental APR**, **Comprehensive APR**, payback progress, and stock-style position grouping that account for cooldown and idle days;
  - Cashflow-weighted **XIRR** derived from `cashflow_ledger` plus a 6-invariant ledger integrity audit;
  - Full **English & Simplified Chinese** localization (UI, business errors, and item names).
- **Encrypted Backup & Export**: Progress-tracked `.cszbackup.json` export/restore (backward compatible with legacy v1 backups) and UTF-8 BOM CSV export.
- **Native Android Home Widgets**: Includes `Virent · NAV` (portfolio value & 30-day curve) and native scrollable `Virent · Holdings` (real 30-day item changes).

---

## Repository Structure

```text
Virent/
├── src/
│   ├── app/              Expo Router screens (Overview / Holdings / Orders / Sync / Settings / WebView / Asset Detail)
│   ├── components/       Modular UI components (settings/, dashboard/, charts/, manual-order/, etc.)
│   ├── stores/           Zustand state slices and derived view selectors (slices/)
│   ├── engine/           Pure core engines (matching, state machine, finance, XIRR, K-line NAV, crypto, audit)
│   ├── adapters/         Domain adapters (platforms/, steam/, market/, ocr/)
│   ├── db/               SQLite schema (10 tables), migrations, and acyclic domain repositories
│   ├── infra/            Domain-agnostic infrastructure (hardware vault/, sha256/, vlmClient/)
│   ├── services/cloud/   Open Core v2.0 cloud boundary (defaults to NoopCloudService)
│   ├── widgets/          Android widget snapshot builder and React Native NAV widget
│   ├── i18n/             Full English & Simplified Chinese strings and error localization
│   ├── hooks/            Shared and WebView helper hooks
│   ├── theme/            Minimalist dark theme design tokens
│   ├── types/            Domain models and shared TypeScript contracts
│   └── utils/            Date parsing, file export, reminders, versioning, and redacted logger
├── modules/
│   ├── virent-holdings-widget/   Native Android scrollable holdings home widget
│   └── virent-webview-profile/   Native Android WebView multi-profile isolation module
├── plugins/              Expo Config Plugins (native widget & multi-profile patches)
├── assets/               App icons, adaptive icons, and bundled Valve catalog assets
├── docs/                 Bilingual user guide, architecture guide, Valve catalog & design archive
├── scripts/              Development and catalog build scripts
├── SECURITY.md           Security & privacy policy (English canonical)
├── SECURITY.zh-CN.md     Security & privacy policy (Simplified Chinese)
├── app.json              Public app metadata and native plugin configuration
├── app.config.js         Dynamic env injection (EXPO_OWNER / EAS_PROJECT_ID / OTA URL)
└── LICENSE               AGPL-3.0-only license
```

---

## Developer Quick Start

### 1. Typecheck, Lint & Unit Tests

```bash
npm install
npm run typecheck
npm run lint
npm test
```

### 2. Run Locally

```bash
npx expo start
# Android USB device
npm run android
# Web preview
npm run web
```

### 3. Self-Hosted EAS Builds & OTA Updates (Optional)

Personal EAS `owner`, `projectId`, and `updates.url` are omitted from `app.json` and injected dynamically by [`app.config.js`](./app.config.js) from environment variables or local `.env.local`:

```bash
cp .env.example .env.local
# Edit .env.local with your own EXPO_OWNER and EAS_PROJECT_ID
npx eas-cli@latest login
npm run build:apk   # preview build
npm run build:prod  # production Release APK
```

> **Identifier Note**: To preserve existing EAS project binding and Android APK upgrade signing continuity, [`app.json`](./app.json) keeps `"slug": "cs-investment"` and `"android.package": "com.csinvestment.app"`, while [`package.json`](./package.json) uses `"name": "virent"`.

---

## Documentation Index

### English
- [docs/USER_GUIDE.md](./docs/USER_GUIDE.md): Complete end-user handbook and FAQ
- [SECURITY.md](./SECURITY.md): Security commitments, outbound domain allowlist, encryption specs & audit checklist
- [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md): Data-flow architecture across `infra`, `adapters`, `engine`, `db`, `stores`, `components`, `modules`, and `services/cloud`
- [docs/valve-catalog.md](./docs/valve-catalog.md): Bundled Valve item catalog and local build instructions

### 简体中文
- [README.zh-CN.md](./README.zh-CN.md) · [docs/USER_GUIDE.zh-CN.md](./docs/USER_GUIDE.zh-CN.md) · [SECURITY.zh-CN.md](./SECURITY.zh-CN.md) · [docs/ARCHITECTURE.zh-CN.md](./docs/ARCHITECTURE.zh-CN.md) · [docs/valve-catalog.zh-CN.md](./docs/valve-catalog.zh-CN.md) · [docs/TECHNICAL_DESIGN.md](./docs/TECHNICAL_DESIGN.md)（原始设计归档）

---

## Open Core Roadmap

| Version | Scope | License | Boundary |
| :--- | :--- | :--- | :--- |
| **v1.0** | Local-first ledger (holdings, reconciliation, real K-lines, APR, XIRR, encrypted backup, native widgets) | `AGPL-3.0-only` | Everything in this repository using `NoopCloudService` |
| **v2.0** | Optional cloud features (market rental rankings, liquidity insights, encrypted cloud sync) | Commercial / SaaS | Injected via `registerCloudService()` in [src/services/cloud/](./src/services/cloud/) |

---

## License

Copyright (c) 2026 Virent Contributors.

Licensed under the **GNU Affero General Public License v3.0 only (`AGPL-3.0-only`)**. See [LICENSE](./LICENSE) for the full text.
