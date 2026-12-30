# Virent

**English** | [简体中文](./README.zh-CN.md)

A **local-first, privacy-preserving** mobile portfolio ledger and true-yield analytics app for CS2 skin rental landlords and collectors.

All trade and rental histories, SQLite records, and platform credentials stay strictly on your device — zero business backend servers, zero credential uploads, strictly read-only WebView sync, and bundled offline on-device OCR. Licensed under **AGPL-3.0-only**.

- **End-User Handbook**: [docs/USER_GUIDE.md](./docs/USER_GUIDE.md)
- **Security & Audit Policy**: [SECURITY.md](./SECURITY.md)
- **Architecture Guide**: [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)

---

## Screenshots

<table>
  <tr>
    <td align="center"><img src="./docs/screenshots/01-overview.jpg" width="170" alt="Portfolio Overview & 1Y NAV Curve" /><br /><sub><b>Overview & NAV Curve</b></sub></td>
    <td align="center"><img src="./docs/screenshots/02-holdings.jpg" width="170" alt="Holdings Grid & Stacked Positions" /><br /><sub><b>Holdings & Dual Pools</b></sub></td>
    <td align="center"><img src="./docs/screenshots/03-asset-detail.jpg" width="170" alt="Asset K-Line & Purchase Cost Line" /><br /><sub><b>Asset K-Line & Cost Line</b></sub></td>
    <td align="center"><img src="./docs/screenshots/04-ocr-import.jpg" width="170" alt="On-Device Offline OCR Import" /><br /><sub><b>Offline OCR Import</b></sub></td>
    <td align="center"><img src="./docs/screenshots/05-widgets.jpg" width="170" alt="Native Android Home Widgets" /><br /><sub><b>Android Home Widgets</b></sub></td>
  </tr>
</table>

---

## 3-Minute Quick Start (Users)

1. **Install the APK**: Download and install the latest Release APK (`Virent v1.6.0`) from [GitHub Releases](https://github.com/Danqingyifan/Virent/releases).
2. **Explore & Clear Demo Data**: Browse the built-in showcase portfolio on first launch (1-year K-lines, `1D` intraday curves, Rental + Hold pools, stacked positions, attached stickers, C5 sublease rewards, and withdrawals). When ready for your own ledger, open **Settings → Health & Recycle Bin** and clear the local ledger (your signed-in platform WebView sessions remain untouched).
3. **Sync Orders (Web Sync or Offline Screenshot OCR)**:
   - **Marketplace Web Sync**: Open the **Sync** tab, tap **Add Account** for **BUFF163 / Youpin898 (UUYP) / C5GAME / ECOSteam**, sign in inside the read-only WebView, and tap **One-Tap Sync All**.
   - **Screenshot Order Import**: Open **Sync → Import Orders from Screenshots** to scan single or scrolling order screenshots locally with bundled offline ML Kit OCR (no internet or Google Play Services required) or an optional user-configured AI Vision endpoint.
4. **(Optional) Market Quotes, K-Lines & Steam Inventory**: Enter your own `SteamDT` / `CSQAQ` API keys in **Settings → Accounts & APIs** for automatic background live quotes, `1D` intraday updates, and real daily/weekly K-line history; add 17-digit `SteamID64` accounts to track 7–8 day trade locks.
5. **Back Up or Export**: Export an encrypted `.cszbackup.json` backup, a multi-sheet **Excel (`.xlsx`)** workbook, or a UTF-8 BOM **CSV (`.csv`)** under **Settings → Backup & Export**.

See [docs/USER_GUIDE.md](./docs/USER_GUIDE.md) for the complete walkthrough and FAQ.

---

## Security & Privacy Pledge

CS2 inventories and marketplace sessions are high-value targets. Virent v1.x eliminates password sharing and ledger uploads at the architecture level:

| Pledge | Implementation | Auditable Source |
| :--- | :--- | :--- |
| **Zero Business Backend** | Pure local-first SQLite architecture; ledgers never leave your device | [schema.ts](./src/db/schema.ts) |
| **Hardware-Backed Secrets** | `SteamDT`, `CSQAQ`, and optional AI Vision keys live strictly in Android Keystore / iOS Keychain, never SQLite or backups | [vault.ts](./src/infra/security/vault.ts) |
| **Official Allowlist & Read-Only Sync** | Declarative `PLATFORM_REGISTRY` enforces official domains and passive read-only JSON observation — zero auto-trading, repricing, or withdrawals | [registry.ts](./src/adapters/platforms/registry.ts), [webviewBridge.ts](./src/adapters/platforms/webviewBridge.ts) |
| **Bundled Offline OCR** | Default screenshot import runs `com.google.mlkit:text-recognition-chinese` entirely on-device with zero network traffic or GMS dependency | [VirentOcrModule.kt](./modules/virent-ocr/android/src/main/java/com/virent/ocr/VirentOcrModule.kt) |
| **Offline Encrypted Backups** | `PBKDF2-HMAC-SHA256` + `SHA256-CTR` + `HMAC-SHA256` (Encrypt-then-MAC), always stripping `secureCredKey` | [backupCrypto.ts](./src/engine/backupCrypto.ts), [backupService.ts](./src/engine/backupService.ts) |
| **Zero Production Telemetry** | Diagnostic logs redact sensitive keys and restrict console/dev sinks strictly to `__DEV__` builds | [diagLogger.ts](./src/utils/diagLogger.ts) |

See [SECURITY.md](./SECURITY.md) for the full outbound network allowlist, storage boundaries, and 5-minute code audit checklist.

---

## Core Features (v1.6 Local-First)

- **Cross-Platform Read-Only Web Sync (No OpenAPI Keys Required)**: Built-in WebView sync for **BUFF163 / Youpin898 (UUYP) / C5GAME / ECOSteam** buy, sell, and rental orders plus wallet balances, driven by a unified declarative `PLATFORM_REGISTRY` with isolated Android WebView Profiles for multi-account logins.
- **On-Device Offline OCR + Optional AI Vision Screenshot Import**: Built-in `modules/virent-ocr` (bundled ML Kit Chinese + Latin) tiles scrolling screenshots automatically and parses BUFF / UUYP / C5 / ECO buy, sell, and rental orders with auto-detected marketplace & order type — plus an optional generic **AI Vision** engine (Cloud API or Local PC) with zero vendor lock-in.
- **Stock Events-Style Asset Detail & K-Line Charts**: Clean, focused single-item view with interactive `1D / 1W / 1M / 3M / YTD / 1Y / MAX` price charts, dashed **purchase cost reference line**, `1W Range` & `1Y Range` price sliders, attached sticker cost breakdown, and full trade/rental timeline.
- **Intraday `1D` Curves & Automatic Silent Sync**: Local `item_intraday_prices` snapshots plot today's `00:00 → now` curve alongside long-term daily/weekly SteamDT & CSQAQ K-lines, refreshed silently on TTL with strict separation between market history and personal position views.
- **CNY / USD Display Currency & Full Bilingual UI**: Switch effortlessly between **CNY (`¥`)** and **USD (`$`)** display conversion (with refreshable reference FX rate) while keeping the underlying ledger in exact integer CNY cents; complete **English & Simplified Chinese** localization across UI, errors, and item names.
- **Steam Multi-Account Inventory & Cooldown Tracking**: Scans public inventories and extracts 7–8 day trade-lock expiration times; calibrates existing holdings by default so unrelated drops stay out of the ledger.
- **Rental vs. Hold Dual Pools, Sticker Migration & Smooth Drag Multi-Select**: Classify items as **Rental / Hold / Personal**, attach stickers/charms to weapon skins and roll their cost basis in without double counting, group identical items like stock positions (`×N` cards + lot drilldown), sort by **Market Value / ROI / Total APR / Rental APR / Rent Payback**, and drag-select across rows with smooth edge auto-scroll.
- **Institutional-Grade Portfolio Metrics & Audit**:
  - Unified lowest-ask **Floor** valuation strictly excluding Steam Official Market prices;
  - **ROI**, **Realized Rental APR**, **Total APR**, and payback progress accounting for cooldown & idle days;
  - Cashflow-weighted **XIRR** derived from `cashflow_ledger`, withdrawal fee tracking, and a 6-invariant ledger integrity audit.
- **Encrypted Backup, Excel (`.xlsx`) & CSV Export**: Progress-tracked `.cszbackup.json` backup/restore, zero-dependency multi-sheet **Excel (`.xlsx`)** workbooks (Holdings / Cashflows / Summary), and UTF-8 BOM CSV export.
- **Light / Dark / Follow System Theme & Native System UI**: Full semantic dual-theme support across every screen, modal, K-line chart, and settings page (defaulting to **Follow System** under **Settings → Appearance**), backed by `expo-system-ui` (`userInterfaceStyle: "automatic"`) for zero-flash cold launches and synchronized status bars & system dialogs.
- **Native Android Home Widgets**: Edge-to-edge `Virent · NAV` widget synced with your selected chart timeframe (`1D` through `MAX`) and native scrollable `Virent · Holdings` widget — both automatically matching your Light / Dark / Follow System theme.

---

## Repository Structure

```text
Virent/
├── src/
│   ├── app/              Expo Router screens (Overview / Holdings / Orders / Sync / Settings / WebView / Screenshot Import / Asset Detail)
│   ├── components/       Modular UI components (settings/, dashboard/, charts/, asset/, assets/, ocr/, orders/, manual-order/, sync/)
│   ├── stores/           Zustand state slices and derived view selectors (slices/)
│   ├── engine/           Pure core engines (matching, state machine, finance, XIRR, K-line & 1D NAV, crypto, audit)
│   ├── adapters/         Domain adapters (platforms/, steam/, market/, ocr/)
│   ├── db/               SQLite schema (11 tables), migrations, demo showcase seed, and acyclic domain repositories
│   ├── infra/            Domain-agnostic infrastructure (hardware vault/, sha256/, generic vlmClient/)
│   ├── widgets/          Android widget snapshot builder and React Native NAV widget
│   ├── i18n/             Full English & Simplified Chinese strings, item names, and error localization
│   ├── hooks/            Drag multi-select, back handler, and WebView sync hooks
│   ├── theme/            Dynamic Light / Dark / Follow System ThemeProvider, preference store & semantic tokens
│   ├── types/            Domain models and shared TypeScript contracts
│   └── utils/            Pure-TS OOXML .xlsx writer, file export, reminders, versioning, and redacted logger
├── modules/
│   ├── virent-ocr/               Bundled offline Google ML Kit Chinese+Latin OCR native Android module
│   ├── virent-holdings-widget/   Native Android scrollable holdings home widget
│   └── virent-webview-profile/   Native Android WebView multi-profile isolation module
├── plugins/              Expo Config Plugins (native widget & multi-profile patches)
├── assets/               App icons, adaptive icons, and bundled Valve offline item catalog
├── docs/                 Bilingual user guide, architecture guide, Valve catalog & design archive
├── scripts/              Development and catalog build scripts
├── SECURITY.md           Security & privacy policy (English canonical)
├── SECURITY.zh-CN.md     Security & privacy policy (Simplified Chinese)
├── app.json              Public app metadata and native plugin configuration
├── app.config.js         Dynamic env injection (EXPO_OWNER / EAS_PROJECT_ID / OTA URL / APP_VARIANT)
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
# Android USB device (development build recommended for native OCR & widget modules)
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
npm run build:apk     # preview APK
npm run build:prod    # production Release APK
npm run ota:preview   # preview OTA update (pure JS/TS changes)
npm run ota:prod      # production OTA update (pure JS/TS changes)
```

> **Identifier Note**: To preserve existing EAS project binding and Android APK upgrade signing continuity, [`app.json`](./app.json) keeps `"slug": "cs-investment"` and `"android.package": "com.csinvestment.app"`, while [`package.json`](./package.json) uses `"name": "virent"`.

---

## Documentation Index

### English
- [docs/USER_GUIDE.md](./docs/USER_GUIDE.md): Complete end-user handbook and FAQ
- [SECURITY.md](./SECURITY.md): Security commitments, outbound domain allowlist, encryption specs & audit checklist
- [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md): Data-flow architecture across `infra`, `adapters`, `engine`, `db`, `stores`, `components`, and `modules`
- [docs/valve-catalog.md](./docs/valve-catalog.md): Bundled Valve item catalog and local build instructions

### 简体中文
- [README.zh-CN.md](./README.zh-CN.md) · [docs/USER_GUIDE.zh-CN.md](./docs/USER_GUIDE.zh-CN.md) · [SECURITY.zh-CN.md](./SECURITY.zh-CN.md) · [docs/ARCHITECTURE.zh-CN.md](./docs/ARCHITECTURE.zh-CN.md) · [docs/valve-catalog.zh-CN.md](./docs/valve-catalog.zh-CN.md) · [docs/TECHNICAL_DESIGN.md](./docs/TECHNICAL_DESIGN.md)（原始设计归档）

---

## Roadmap

| Generation | Scope | License |
| :--- | :--- | :--- |
| **v1.x (Current: v1.6.0)** | Local-first ledger: Light/Dark/Follow System theme + themed native Android widgets, read-only Web Sync, bundled offline OCR + optional AI Vision import, real 1D & multi-year K-line charts, CNY/USD display, ROI/APR/XIRR, encrypted backups, Excel/CSV export, community & in-app updates | `AGPL-3.0-only` |
| **v2.0 (Planned)** | Optional cloud capabilities (encrypted cross-device sync, market rental yield rankings, liquidity insights) | Planned |

---

## Community & Support

- **QQ Beta Group (`Virent内测讨论群`)**: Group ID `170153667` · [Join via QQ](https://qm.qq.com/q/ClBITubdf2)

<details>
<summary>📱 View QQ Group QR Code</summary>
<br />
<p align="left">
  <img src="./docs/assets/qq-group-qr.jpg" width="240" alt="Virent QQ Beta Group QR Code (170153667)" />
</p>
</details>

<details>
<summary>☕ Buy Me a Coffee (Support the Author — WeChat Pay / Alipay)</summary>
<br />
<p>Virent is free and open-source under AGPL-3.0. If it has been helpful to your CS2 portfolio tracking, thank you for supporting independent development!</p>
<table>
  <tr>
    <td align="center"><b>WeChat Pay</b><br /><br /><img src="./docs/assets/sponsor-wechat.jpg" width="240" alt="WeChat Pay QR Code" /></td>
    <td align="center"><b>Alipay</b><br /><br /><img src="./docs/assets/sponsor-alipay.jpg" width="240" alt="Alipay QR Code" /></td>
  </tr>
</table>
</details>

---

## License

Copyright (c) 2026 Virent Contributors.

Licensed under the **GNU Affero General Public License v3.0 only (`AGPL-3.0-only`)**. See [LICENSE](./LICENSE) for the full text.
