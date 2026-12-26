# Virent Security & Privacy Policy

**English** | [简体中文](./SECURITY.zh-CN.md)

---

## 1. Core Security Commitments

1. **Zero Centralized Business Backend (Local-First)**
   - Open-source v1.0 defaults to [`NoopCloudService`](src/services/cloud/noopCloudService.ts) (`enabled: false`, `providerName: 'local-only'`). No first-party server receives your holdings, orders, cost basis, yields, account names, or phone numbers.
2. **Credentials Never Leave Your Device**
   - Personal `SteamDT` and `CSQAQ` API keys are stored strictly in hardware-backed storage (Android Keystore / iOS Keychain via `expo-secure-store` with `WHEN_UNLOCKED_THIS_DEVICE_ONLY`). They never touch plain SQLite tables, encrypted backups, or CSV exports.
   - Marketplace login sessions (cookies / tokens) stay strictly inside the Android system WebView sandbox, isolated per account via dedicated profiles. Virent never extracts or uploads them.
3. **Strictly Read-Only Sync — Zero Automated Trading**
   - The WebView bridge [`webviewBridge.ts`](src/adapters/platforms/webviewBridge.ts) passively observes only the page's own `fetch` / `XMLHttpRequest` JSON responses (up to 30 entries in an in-memory ring buffer) and read-only order-history endpoints inside official domain allowlists. It **never** buys, lists, delists, sends trade offers, reprices items, or initiates withdrawals.
4. **Zero Production Telemetry or Remote Log Upload**
   - The diagnostic logger [`diagLogger.ts`](src/utils/diagLogger.ts) automatically redacts `token`, `cookie`, `authorization`, `password`, `phone`, `idcard`, and related fields. Both the dev diagnostic HTTP sink and `console.*` outputs are gated behind `__DEV__` builds; production Release APKs never transmit logs externally.
5. **100% Open Source & Auditable**
   - Licensed under `AGPL-3.0-only`. Anyone can audit the source, reproduce tests, or compile APKs via self-hosted EAS builds.

---

## 2. Outbound Network Allowlist

Virent v1.0 only communicates with the following **official or user-configured** hosts:

| Target Service | Allowed Domains / Endpoints | Purpose | User-Triggered |
| :--- | :--- | :--- | :--- |
| **BUFF163 (WebView)** | `buff.163.com`, `163.com`, `126.net` | Official web login; read-only buy, sell, and wallet sync | Yes (opening sync & signing in) |
| **Youpin898 / UUYP (WebView)** | `youpin898.com`, `uu898.com` | Official web login; read-only buy, sell, rental, and wallet sync | Yes (opening sync & signing in) |
| **C5GAME (WebView)** | `c5game.com`, `open.c5game.com`, `openapi.c5game.com` | Official web login; read-only buy, sell, rental, and total-asset wallet sync | Yes (opening sync & signing in) |
| **ECOSteam (WebView)** | `ecosteam.cn`, `api.ecosteam.cn` | Official web login; read-only buy, sell, rental, and wallet sync | Yes (opening sync & signing in) |
| **Steam Public Inventory** | `steamcommunity.com/inventory/{steamId64}/730/2` | Read-only fetch of public inventory and trade-lock expiry for user-provided 17-digit SteamID64 | Yes (after adding SteamID64) |
| **Steam Static Images** | `community.fastly.steamstatic.com/economy/image/` | Loading skin thumbnails (common items already exist in the bundled Valve catalog) | On demand |
| **SteamDT Open API** | `open.steamdt.com/open/cs2/v1/price/batch`, `.../item/v1/kline` | Live floor/bid quotes and daily historical K-lines using user-supplied key | Yes (only after entering key) |
| **CSQAQ Open API** | `api.csqaq.com/api/v1/goods/getPriceByMarketHashName`, `/info/get_good_id`, `/info/chart`, `/sys/bind_local_ip` | Live quotes, daily historical K-lines, and optional IP-whitelist binding using user-supplied token | Yes (only after entering token) |
| **USD/CNY Reference FX (Optional)** | `open.er-api.com/v6/latest/USD`, `api.frankfurter.dev/v1/latest?base=USD&symbols=CNY` | Optional keyless lookup of public USD→CNY display conversion rate | Yes (only when tapping Refresh rate) |
| **Expo OTA Updates (Optional)** | `u.expo.dev/<EAS_PROJECT_ID>` | Checks OTA updates only when `EAS_PROJECT_ID` / `EXPO_UPDATES_URL` is injected at build time | Optional / self-hostable |

> **Notes**:
> - The screenshot OCR screen (`src/app/import-screenshot.tsx`) retained in the repo is **hidden with no UI entry point in v1.0.0** and makes zero network requests.
> - Live valuation **strictly excludes Steam Official Community Market prices** (preventing distorted wallet-currency figures from polluting NAV); see [`src/engine/valuationBid.ts`](src/engine/valuationBid.ts) and [`src/adapters/market/steamdt.ts`](src/adapters/market/steamdt.ts).
> - `open.c5game.com` / `openapi.c5game.com` and `api.ecosteam.cn` remain in the navigation allowlist solely to avoid blocking legitimate redirects; v1.0 never asks for marketplace OpenAPI keys or private keys.

---

## 3. Data Storage & Encryption Boundaries

| Data Category | Storage Location | Encryption & Isolation | Included in Backups |
| :--- | :--- | :--- | :--- |
| Item dictionary, holdings, trade/rental orders, cashflows, price caches, daily NAV, K-line history, non-sensitive preferences | Local SQLite ([`src/db/schema.ts`](src/db/schema.ts), 10 tables) | App-private sandbox isolated by OS UID | Yes (encrypted) |
| `SteamDT` API key, `CSQAQ` token & other secrets | [`src/infra/security/vault.ts`](src/infra/security/vault.ts) (`expo-secure-store`) | Android Keystore / iOS Keychain, `WHEN_UNLOCKED_THIS_DEVICE_ONLY` | **No** (always excluded) |
| `platform_accounts.secure_cred_key` | SQLite metadata column | Reference key only; forcibly reset to `null` in [`backupService.ts`](src/engine/backupService.ts) on both export and restore | **No** (stripped to `null`) |
| Marketplace web sessions (cookies / localStorage) | Android WebView sandbox | Primary account uses Default profile; extra accounts use isolated `virent_<accountId>` profiles ([`webviewProfile.ts`](src/adapters/platforms/webviewProfile.ts)) | **No** (clearing ledger keeps web logins) |
| Encrypted backup file (`.cszbackup.json`) | User-chosen folder or OS share sheet | **Encrypt-then-MAC**: `PBKDF2-HMAC-SHA256` (default 20,000 iterations, 16-byte random salt) deriving 64 bytes (32B encryption / 32B MAC) + `SHA256-CTR` (16-byte random nonce) + `HMAC-SHA256` (constant-time verify) | Is the backup artifact |
| CSV export (`.csv`) | User-initiated share sheet | Plain UTF-8 BOM, zero credentials, intended for spreadsheet review | Managed by user |

> **Passphrase Notice**: Backup decryption executes strictly offline with no recovery backdoor. Keep your encryption passphrase safe (minimum 4 characters; strong random passphrases recommended).

---

## 4. Five-Minute Code Audit Checklist

Developers and security-minded users can verify every claim above by reviewing these six files:

1. **Hardware Secret Storage**: [`src/infra/security/vault.ts`](src/infra/security/vault.ts) — confirms keys go solely into `expo-secure-store` with `WHEN_UNLOCKED_THIS_DEVICE_ONLY`.
2. **Official Domain Allowlists**: [`src/adapters/platforms/registry.ts`](src/adapters/platforms/registry.ts) — inspects `PLATFORM_REGISTRY` `whitelistDomains` (plus constants at the top of `buff.ts`, `uuyp.ts`, `c5.ts`, `eco.ts`).
3. **Read-Only WebView Interceptor**: [`src/adapters/platforms/webviewBridge.ts`](src/adapters/platforms/webviewBridge.ts) — checks `isAllowedSyncUrl()` suffix validation and confirms `buildPassiveInterceptorScript()` only copies JSON responses without mutating requests.
4. **Backup Cryptography**: [`src/engine/backupCrypto.ts`](src/engine/backupCrypto.ts) — reviews `PBKDF2-HMAC-SHA256`, `SHA256-CTR`, `HMAC-SHA256`, and `constantTimeEqual()`.
5. **Backup Sanitization**: [`src/engine/backupService.ts`](src/engine/backupService.ts) — search for `secureCredKey: null` to verify stripping on both export and restore paths.
6. **Zero-Cloud Default**: [`src/services/cloud/noopCloudService.ts`](src/services/cloud/noopCloudService.ts) — confirms the open-source edition performs zero backend calls.

Additional quick checks:

- `app.json` & `plugins/withNativeHoldingsWidget.js`: the native home widget receiver declares `android:exported="false"` so third-party apps cannot read ledger snapshots.
- `src/utils/diagLogger.ts`: confirms the `__DEV__ !== false` gate disables remote diagnostic logging in production builds.

---

## 5. Responsible Disclosure

If you discover a vulnerability during use or code review, please submit a private report via **GitHub Security Advisories** (or the maintainer's private contact channel). **Do not** post exploitable details or user credentials in public issues.

Please report:
- WebView allowlist bypasses or cross-site injection risks;
- Privacy leaks in backup encryption, sanitization, or file export;
- Logic bugs risking data corruption or severe accounting distortion.

Include reproduction steps, app version (e.g., `v1.0.0`), and relevant source line numbers where possible. Thank you for helping keep Virent safe and transparent.
