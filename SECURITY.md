# Virent Security & Privacy Policy

**English** | [简体中文](./SECURITY.zh-CN.md)

---

## 1. Core Security Commitments

1. **Zero Centralized Business Backend (Local-First)**
   - Virent v1.4 is 100% local-first with no first-party business backend. No server receives your holdings, orders, cost basis, yields, account names, or phone numbers.
2. **Credentials Never Leave Your Device**
   - Personal `SteamDT`, `CSQAQ`, and optional user-configured AI Vision API keys are stored strictly in hardware-backed storage (Android Keystore / iOS Keychain via `expo-secure-store` with `WHEN_UNLOCKED_THIS_DEVICE_ONLY`). They never touch plain SQLite tables, encrypted backups, Excel workbooks, or CSV exports.
   - Marketplace login sessions (cookies / tokens) stay strictly inside the Android system WebView sandbox, isolated per account via dedicated profiles. Virent never extracts or uploads them.
3. **Strictly Read-Only Sync — Zero Automated Trading**
   - The WebView bridge [`webviewBridge.ts`](src/adapters/platforms/webviewBridge.ts) and declarative [`registry.ts`](src/adapters/platforms/registry.ts) passively observe only the page's own `fetch` / `XMLHttpRequest` JSON responses (up to 30 entries in an in-memory ring buffer) and read-only order-history endpoints inside official domain allowlists. Virent **never** buys, lists, delists, sends trade offers, reprices items, or initiates withdrawals.
4. **Offline-First Screenshot OCR**
   - The default **On-device OCR** engine uses the bundled native module [`VirentOcrModule.kt`](modules/virent-ocr/android/src/main/java/com/virent/ocr/VirentOcrModule.kt) (`com.google.mlkit:text-recognition-chinese:16.0.1`), which executes **100% locally on your phone** with zero network requests and no Google Play Services requirement.
   - The optional **AI Vision** engine is completely inactive unless you manually switch to it and enter your own Cloud API endpoint/key or local PC LAN URL.
5. **Zero Production Telemetry or Remote Log Upload**
   - The diagnostic logger [`diagLogger.ts`](src/utils/diagLogger.ts) automatically redacts `token`, `cookie`, `authorization`, `password`, `phone`, `idcard`, and related fields. Both the dev diagnostic HTTP sink and `console.*` outputs are gated behind `__DEV__` builds; production Release APKs never transmit logs externally.
6. **100% Open Source & Auditable**
   - Licensed under `AGPL-3.0-only`. Anyone can audit the source, reproduce tests, or compile APKs via self-hosted EAS builds.

---

## 2. Outbound Network Allowlist

Virent v1.4 only communicates with the following **official or user-configured** hosts:

| Target Service | Allowed Domains / Endpoints | Purpose | User-Triggered |
| :--- | :--- | :--- | :--- |
| **BUFF163 (WebView)** | `buff.163.com`, `163.com`, `126.net` | Official web login; read-only buy, sell, and wallet sync | Yes (opening sync & signing in) |
| **Youpin898 / UUYP (WebView)** | `youpin898.com`, `uu898.com` | Official web login; read-only buy, sell, rental, and wallet sync | Yes (opening sync & signing in) |
| **C5GAME (WebView)** | `c5game.com`, `open.c5game.com`, `openapi.c5game.com` | Official web login; read-only buy, sell, rental, and total-asset wallet sync | Yes (opening sync & signing in) |
| **ECOSteam (WebView)** | `ecosteam.cn`, `api.ecosteam.cn` | Official web login; read-only buy, sell, rental, and wallet sync | Yes (opening sync & signing in) |
| **Steam Public Inventory** | `steamcommunity.com/inventory/{steamId64}/730/2` | Read-only fetch of public inventory and trade-lock expiry for user-provided 17-digit SteamID64 | Yes (after adding SteamID64) |
| **Steam Static Images** | `community.fastly.steamstatic.com/economy/image/` | Loading skin thumbnails (common items already exist in the bundled offline Valve catalog) | On demand |
| **SteamDT Open API** | `open.steamdt.com/open/cs2/v1/price/batch`, `.../item/v1/kline` | Live floor quotes and daily/weekly historical K-lines using user-supplied key | Only after entering key |
| **CSQAQ Open API** | `api.csqaq.com/api/v1/goods/getPriceByMarketHashName`, `/info/get_good_id`, `/info/chart`, `/sys/bind_local_ip` | Live floor quotes, historical K-lines, and optional IP-whitelist binding using user-supplied token | Only after entering token |
| **USD/CNY Reference FX (Optional)** | `open.er-api.com/v6/latest/USD`, `api.frankfurter.dev/v1/latest?base=USD&symbols=CNY` | Keyless lookup of public USD→CNY display conversion rate | Only when refreshing FX rate |
| **Optional AI Vision Endpoint** | User-specified Cloud OpenAI-compatible URL or LAN Local PC URL | Optional VLM screenshot parsing when user explicitly switches from On-device OCR to AI Vision | Only after user configures & runs AI Vision |
| **Expo OTA Updates (Optional)** | `u.expo.dev/<EAS_PROJECT_ID>` | Checks OTA updates only when `EAS_PROJECT_ID` / `EXPO_UPDATES_URL` is injected at build time | Optional / self-hostable |

> **Notes**:
> - Default **On-device OCR** (`modules/virent-ocr`) makes **zero network requests**.
> - Live valuation uses lowest-ask **Floor** quotes across RMB platforms (`BUFF / UUYP / C5`) and **strictly excludes Steam Official Community Market prices**; see [`src/adapters/market/steamdt.ts`](src/adapters/market/steamdt.ts) and [`src/adapters/market/csqaq.ts`](src/adapters/market/csqaq.ts).
> - `open.c5game.com` / `openapi.c5game.com` and `api.ecosteam.cn` remain in the navigation allowlist solely to avoid blocking legitimate redirects; Virent never asks for marketplace OpenAPI keys or private keys.

---

## 3. Data Storage & Encryption Boundaries

| Data Category | Storage Location | Encryption & Isolation | Included in Backups |
| :--- | :--- | :--- | :--- |
| Item dictionary, holdings, trade/rental orders, cashflows, price caches, daily NAV, K-line history, intraday `1D` prices, non-sensitive preferences | Local SQLite ([`src/db/schema.ts`](src/db/schema.ts), 11 tables) | App-private sandbox isolated by OS UID | Yes (encrypted) |
| `SteamDT` API key, `CSQAQ` token, optional AI Vision API key | [`src/infra/security/vault.ts`](src/infra/security/vault.ts) (`expo-secure-store`) | Android Keystore / iOS Keychain, `WHEN_UNLOCKED_THIS_DEVICE_ONLY` | **No** (always excluded) |
| `platform_accounts.secure_cred_key` | SQLite metadata column | Reference key only; forcibly reset to `null` in [`backupService.ts`](src/engine/backupService.ts) on both export and restore | **No** (stripped to `null`) |
| Marketplace web sessions (cookies / localStorage) | Android WebView sandbox | Primary account uses Default profile; extra accounts use isolated `virent_<accountId>` profiles ([`webviewProfile.ts`](src/adapters/platforms/webviewProfile.ts)) | **No** (clearing ledger keeps web logins) |
| Encrypted backup file (`.cszbackup.json`) | User-chosen folder or OS share sheet | **Encrypt-then-MAC**: `PBKDF2-HMAC-SHA256` (default 20,000 iterations, 16-byte random salt) deriving 64 bytes (32B encryption / 32B MAC) + `SHA256-CTR` (16-byte random nonce) + `HMAC-SHA256` (constant-time verify) | Is the backup artifact |
| Excel (`.xlsx`) & CSV (`.csv`) exports | User-initiated share sheet | Plain OOXML / UTF-8 BOM generated locally ([`xlsxWriter.ts`](src/utils/xlsxWriter.ts)), zero credentials | Managed by user |

> **Passphrase Notice**: Backup decryption executes strictly offline with no recovery backdoor. Keep your encryption passphrase safe (minimum 4 characters; strong random passphrases recommended).

---

## 4. Five-Minute Code Audit Checklist

Developers and security-minded users can verify every claim above by reviewing these six files:

1. **Hardware Secret Storage**: [`src/infra/security/vault.ts`](src/infra/security/vault.ts) — confirms keys go solely into `expo-secure-store` with `WHEN_UNLOCKED_THIS_DEVICE_ONLY`.
2. **Official Domain Allowlists**: [`src/adapters/platforms/registry.ts`](src/adapters/platforms/registry.ts) — inspects `PLATFORM_REGISTRY` `whitelistDomains` and declarative sync rules.
3. **Read-Only WebView Interceptor**: [`src/adapters/platforms/webviewBridge.ts`](src/adapters/platforms/webviewBridge.ts) — checks `isAllowedSyncUrl()` suffix validation and confirms `buildPassiveInterceptorScript()` only copies JSON responses without mutating requests.
4. **Offline On-Device OCR**: [`modules/virent-ocr/android/src/main/java/com/virent/ocr/VirentOcrModule.kt`](modules/virent-ocr/android/src/main/java/com/virent/ocr/VirentOcrModule.kt) — confirms local bitmap tiling and bundled ML Kit recognition with zero outbound HTTP calls.
5. **Backup Cryptography**: [`src/engine/backupCrypto.ts`](src/engine/backupCrypto.ts) — reviews `PBKDF2-HMAC-SHA256`, `SHA256-CTR`, `HMAC-SHA256`, and `constantTimeEqual()`.
6. **Backup Sanitization**: [`src/engine/backupService.ts`](src/engine/backupService.ts) — search for `secureCredKey: null` to verify stripping on both export and restore paths.

Additional quick checks:

- `app.json` & [`plugins/withNativeHoldingsWidget.js`](plugins/withNativeHoldingsWidget.js): the native home widget receiver declares `android:exported="false"` so third-party apps cannot read ledger snapshots.
- [`src/utils/diagLogger.ts`](src/utils/diagLogger.ts): confirms the `__DEV__ !== false` gate disables remote diagnostic logging in production builds.

---

## 5. Responsible Disclosure

If you discover a vulnerability during use or code review, please submit a private report via **GitHub Security Advisories** (or the maintainer's private contact channel). **Do not** post exploitable details or user credentials in public issues.

Please report:
- WebView allowlist bypasses or cross-site injection risks;
- Privacy leaks in backup encryption, sanitization, OCR, or file export;
- Logic bugs risking data corruption or severe accounting distortion.

Include reproduction steps, app version (e.g., `v1.4.10`), and relevant source line numbers where possible. Thank you for helping keep Virent safe and transparent.
