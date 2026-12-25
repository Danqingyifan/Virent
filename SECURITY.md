# Virent 安全与隐私白皮书（Security & Privacy Policy）

> **English Summary**: Virent v1.0 is strictly **Local-First** with zero business backend servers. All SQLite ledger data stays on your device. Platform login sessions and third-party market API keys never leave your device's hardware-backed keystore or WebView sandbox. The read-only WebView sync enforces official domain allowlists, performs zero automated trading or withdrawals, and every security boundary can be audited directly in this **AGPL-3.0-only** open-source repository.

---

## 1. 核心安全承诺

1. **零中心化业务后端（Local-First）**
   - 开源 v1.0 默认启用 [`NoopCloudService`](src/services/cloud/noopCloudService.ts)（`enabled: false`、`providerName: 'local-only'`），没有任何自建服务器接收你的持仓、订单、成本、收益率、账户名或手机号。
2. **凭证绝不上传**
   - 你的 `SteamDT` / `CSQAQ` API Key 等敏感凭据仅写入设备硬件安全存储（Android Keystore / iOS Keychain，访问策略 `WHEN_UNLOCKED_THIS_DEVICE_ONLY`），不会写入 SQLite 明文表，也不会被打包进加密备份或 CSV。
   - 平台登录态（Cookie / Token）仅驻留在 Android 系统 WebView 沙盒内，按账号通过独立 Profile 隔离，Virent 不会提取上传至任何第三方。
3. **只读采集，严禁自动交易**
   - 内置 WebView 拦截器 [`webviewBridge.ts`](src/adapters/platforms/webviewBridge.ts) 仅在官方域名白名单内被动监听页面自身的 `fetch` / `XMLHttpRequest` 响应（最多保留 30 条内存环形缓冲）及只读历史订单接口，**绝不发起**购买、上架、下架、发报价、改价或提现请求。
4. **生产环境零遥测 / 零日志外传**
   - 诊断日志模块 [`diagLogger.ts`](src/utils/diagLogger.ts) 对 `token` / `cookie` / `authorization` / `password` / `phone` / `idcard` 等字段自动脱敏；且远程开发调试日志接收器与 `console.*` 输出均被限制在 `__DEV__` 本地开发构建中，生产 Release APK 不会向外部发送任何日志。
5. **100% 开源可审计**
   - 本仓库采用 `AGPL-3.0-only` 协议，任何人都可以自行核查源码、复现测试或通过自托管 EAS 自行编译 APK。

---

## 2. 出站网络白名单（Outbound Network Allowlist）

Virent v1.0 只会向以下**官方或用户显式配置的域名**发起网络请求：

| 目标服务 | 允许域名 / 接口 | 用途 | 是否由用户触发 |
| :--- | :--- | :--- | :--- |
| **网易 BUFF（WebView）** | `buff.163.com`、`163.com`、`126.net` | 官方网页登录，只读同步买单、卖单与钱包余额 | 是（用户打开同步页并登录） |
| **悠悠有品（WebView）** | `youpin898.com`、`uu898.com` | 官方网页登录，只读同步买单、卖单、租单与钱包余额 | 是（用户打开同步页并登录） |
| **C5GAME（WebView）** | `c5game.com`、`open.c5game.com`、`openapi.c5game.com` | 官方网页登录，只读同步买单、卖单、租单与钱包总资产 | 是（用户打开同步页并登录） |
| **ECOSteam（WebView）** | `ecosteam.cn`、`api.ecosteam.cn` | 官方网页登录，只读同步买单、卖单、租单与钱包余额 | 是（用户打开同步页并登录） |
| **Steam 公开库存** | `steamcommunity.com/inventory/{steamId64}/730/2` | 只读拉取用户填写的 17 位 SteamID64 公开库存及交易冷却时间 | 是（需用户添加 SteamID64） |
| **Steam 静态资源** | `community.fastly.steamstatic.com/economy/image/` | 显示饰品缩略图（本地内置目录已覆盖常见饰品） | 按需加载 |
| **SteamDT 开放平台** | `open.steamdt.com/open/cs2/v1/price/batch`、`.../item/v1/kline` | 使用用户自备 Key 拉取实时底价/求购价与历史日 K 线 | 是（仅在用户填写 Key 后） |
| **CSQAQ 开放平台** | `api.csqaq.com/api/v1/goods/getPriceByMarketHashName`、`/info/get_good_id`、`/info/chart`、`/sys/bind_local_ip` | 使用用户自备 Token 拉取实时行情、历史日 K 线与可选绑定当前公网 IP | 是（仅在用户填写 Token 后） |
| **Expo OTA 更新（可选）** | `u.expo.dev/<EAS_PROJECT_ID>` | 仅当构建时注入 `EAS_PROJECT_ID` / `EXPO_UPDATES_URL` 时检查热更新 | 按需 / 可自托管关闭 |

> **说明**：
> - 仓库中保留的截图 OCR 代码（`src/app/import-screenshot.tsx`）在 **v1.0.0 界面中已隐藏且无入口**，不会产生任何网络请求。
> - 实时估值逻辑**严格不使用 Steam 官方社区市场售价**（避免虚拟汇率与非真实成交价污染净值），详情见 [`src/engine/valuationBid.ts`](src/engine/valuationBid.ts) 与 [`src/adapters/market/steamdt.ts`](src/adapters/market/steamdt.ts)。
> - 上述 C5 `open.c5game.com` / `openapi.c5game.com` 与 ECO `api.ecosteam.cn` 仅保留在官方网页白名单中，用于防止跳转误拦截；v1.0 不要求用户输入任何交易平台 OpenAPI 密钥或私钥。

---

## 3. 数据存储与加密边界

| 数据类型 | 存储位置 | 加密与隔离方式 | 是否进入备份文件 |
| :--- | :--- | :--- | :--- |
| 饰品字典、持仓、买/卖/租单、现金流、行情缓存、日净值、历史 K 线、非敏感偏好 | 设备本地 SQLite（[`src/db/schema.ts`](src/db/schema.ts)，10 张表） | 位于应用私有沙盒目录，操作系统按 UID 隔离 | 是（加密后导出） |
| `SteamDT` API Key、`CSQAQ` Token 等密钥 | [`src/infra/security/vault.ts`](src/infra/security/vault.ts)（`expo-secure-store`） | Android Keystore / iOS Keychain，`WHEN_UNLOCKED_THIS_DEVICE_ONLY` | **否**（强制剥离） |
| `platform_accounts.secure_cred_key` | SQLite 元数据字段 | 仅作引用键，导出/恢复时在 [`backupService.ts`](src/engine/backupService.ts) 中强制置为 `null` | **否**（强制置空） |
| 四大平台网页登录态（Cookie / localStorage） | Android WebView 沙盒 | 主账号使用默认 Profile；新增多账号使用 `virent_<accountId>` 独立 Profile 隔离（[`webviewProfile.ts`](src/adapters/platforms/webviewProfile.ts)） | **否**（清空账本也不会登出已登录网页账号） |
| 加密备份文件（`.cszbackup.json`） | 用户选定文件夹或系统分享导出 | **Encrypt-then-MAC**：`PBKDF2-HMAC-SHA256`（默认 20,000 次迭代，16 字节随机盐）派生 64 字节密钥（前 32 字节加密 / 后 32 字节鉴权）+ `SHA256-CTR`（16 字节随机 Nonce）+ `HMAC-SHA256`（常量时间比对防篡改） | 本身即备份载体 |
| CSV 对账表格（`.csv`） | 用户主动分享导出 | UTF-8 BOM 明文，不含任何凭证字段，仅用于 Excel 自行复核 | 由用户自行保管 |

> **密码提示**：备份解密完全在本地离线执行，Virent 没有“找回密码”后门。请务必妥善保存你的备份加密密码（至少 4 位，建议高强度随机密码）。

---

## 4. 五分钟代码自审指南（Audit Checklist）

如果你是开发者或安全敏感用户，只需依次查看以下 6 个文件即可核实上述全部承诺：

1. **硬件安全存储**：[`src/infra/security/vault.ts`](src/infra/security/vault.ts) — 确认密钥只写入 `expo-secure-store` 且设为仅本机解锁可读。
2. **官方域名白名单**：[`src/adapters/platforms/registry.ts`](src/adapters/platforms/registry.ts) — 查看四大平台 `PLATFORM_REGISTRY` 指向的 `whitelistDomains`（以及 `buff.ts` / `uuyp.ts` / `c5.ts` / `eco.ts` 顶部常量）。
3. **只读 WebView 拦截器**：[`src/adapters/platforms/webviewBridge.ts`](src/adapters/platforms/webviewBridge.ts) — 检查 `isAllowedSyncUrl()` 域名后缀校验、`buildPassiveInterceptorScript()` 仅被动拷贝 JSON 响应、无写操作请求注入。
4. **备份加密算法**：[`src/engine/backupCrypto.ts`](src/engine/backupCrypto.ts) — 核查 `PBKDF2-HMAC-SHA256`、`SHA256-CTR`、`HMAC-SHA256` 与 `constantTimeEqual()`。
5. **导出脱敏边界**：[`src/engine/backupService.ts`](src/engine/backupService.ts) — 搜索 `secureCredKey: null`，确认敏感引用在导出与恢复两条路径均被强制剥离。
6. **零云端实现**：[`src/services/cloud/noopCloudService.ts`](src/services/cloud/noopCloudService.ts) — 确认开源版默认无任何后端调用。

额外检查建议（在项目根目录运行）：

- 检查 `app.json` 与 `plugins/withNativeHoldingsWidget.js`：原生桌面小组件 Receiver 显式配置了 `android:exported="false"`，不向第三方应用暴露账本数据。
- 检查 `src/utils/diagLogger.ts`：确认 `__DEV__ !== false` 门禁阻止生产环境向外发送诊断日志。

---

## 5. 漏洞披露（Responsible Disclosure）

如果你在使用或审计过程中发现以下问题，请通过 **GitHub Security Advisory**（私有报告）或仓库维护者公布的私有联系方式提交，**请勿在公开 Issue 中直接贴出可利用的敏感细节或他人凭证**：

- WebView 域名白名单绕过或跨站脚本注入风险；
- 备份加密、脱敏或本地文件导出的隐私泄露风险；
- 可能导致数据损坏或资金统计严重失真的逻辑漏洞。

提交时请尽量附带复现步骤、Virent 版本号（如 `v1.0.0`）以及相关源码行号。感谢所有帮助提升 Virent 安全性与透明度的社区成员。
