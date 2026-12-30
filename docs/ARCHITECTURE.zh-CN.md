# Virent 架构文档（Architecture Guide）

[English](./ARCHITECTURE.md) | **简体中文**

> 本文档按**数据流方向**说明 Virent（截至 **v1.6.0**）的 Local-First 分层边界与扩展方式，帮助开发者快速上手。

## 整体依赖金字塔

Virent 采用严格单向分层的 Local-First 架构：上层可以调用下层，底层基础设施绝不依赖 CS2 业务域逻辑。

```mermaid
flowchart TD
  APP["src/app/ (Expo Router 页面与交互)"]
  STORES["src/stores/ (Zustand 全局状态与派生视图)"]
  ENGINE["src/engine/ (对账、状态机、财务、XIRR、曲线、体检)"]
  ADAPTERS["src/adapters/ (纯业务数据源适配器)"]
  DB["src/db/ (SQLite 事实源与无环领域仓储)"]
  INFRA["src/infra/ (通用设备与 AI 基础设施)"]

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

## 第一章：`src/infra/` 与 `src/adapters/`

### 1.1 基础设施层与业务适配层职责边界

| 分层 | 目录 | 职责边界 | 是否包含 CS2 业务语义 |
| :--- | :--- | :--- | :--- |
| **基础设施层** | `src/infra/security/vault.ts` | 硬件安全区凭据存取（Android Keystore / iOS Keychain；Web/Node 自动内存回退）。敏感 Key 绝不进入 SQLite 或备份文件 | 否 |
| **基础设施层** | `src/infra/ai/vlmClient.ts` | 无预设通用的 OpenAI 兼容多模态 HTTP 客户端（`OPENAI_COMPAT` 云端 API / `LOCAL_PC` 局域网电脑）、连通性测试、`think: false` 与超时控制 | 否 |
| **基础设施层** | `src/infra/crypto/sha256.ts` | 纯 TS FIPS 180-4 SHA-256 与 UTF-8 编解码，被物理指纹、加密备份与确定性单号共享 | 否 |
| **业务适配层** | `src/adapters/platforms/` | 声明式 `PLATFORM_REGISTRY`、只读 WebView 抓包、自动翻页与四大平台 JSON → 标准 DTO 解析 | 是 |
| **业务适配层** | `src/adapters/steam/` | Steam 多账号公开库存扫描与内置离线 Valve 饰品目录 / 缩略图映射 | 是 |
| **业务适配层** | `src/adapters/market/` | SteamDT / CSQAQ 双源实时底价（15 分钟缓存）及日 K + 周 K 历史同步 | 是 |
| **业务适配层** | `src/adapters/ocr/` | 双引擎截图解析：`localPlatformOrderParser.ts`（基于 `modules/virent-ocr` 坐标解析四大平台）与 `screenshotOrderParser.ts`（自动识别类型/平台的 AI Vision 解析器） | 是 |

### 1.2 统一出口契约（DTO）

无论数据来自 WebView 同步、端侧离线 OCR、AI Vision 还是手动录入，下游对账引擎（`src/engine/syncIngestor.ts`）与仓储均只消费三种统一 DTO（定义于 `src/adapters/platforms/types.ts`）：

- `UnifiedTradeOrderDTO`：买入 / 卖出 / 买断订单（平台、外部单号、方向、饰品中英文名、磨损、模板、毛额/手续费/净额、成交时间戳、原始 JSON）。
- `UnifiedRentalOrderDTO`：出租订单（租期、日租、毛/净租金、押金、赔付、转租奖励、状态、起止/归还/冷却时间戳、来源更新时间、原始 JSON）。
- `WalletBalanceDTO`：可用余额、冻结余额、在途待结算租金。

### 1.3 声明式 `PLATFORM_REGISTRY`（`src/adapters/platforms/`）

自 **v1.4.7** 起，四大交易平台的所有 Web Sync 差异（域名白名单、快捷入口、同步步骤 URL、空订单接口白名单、分页探测配置、主动拉取脚本与解析器）均已统一收口到声明式 `PLATFORM_REGISTRY`（`src/adapters/platforms/registry.ts`）。`webviewBridge.ts`、`autoPagination.ts` 与 `src/app/sync-webview/[platform].tsx` 中**零 `platform ===` 硬编码分支**。

```text
src/adapters/platforms/
├── types.ts                  统一 DTO、WebViewShortcut 与同步步骤契约
├── registry.ts               单点声明式 PLATFORM_REGISTRY 注册表
├── shared/
│   └── parsePrimitives.ts    公共解析原语（toCents / toCentsFromFenOrYuan / toUnixSec / extractRecordList / readSteamAssetId）
├── tradeStatusGuard.ts       跨平台取消单 / Steam 交易撤回文本与标记识别
├── rejectedTradePayload.ts   基于 PLATFORM_REGISTRY 的统一撤回单拦截入口
├── orderPagination.ts        通用分页字段探测（hasOrderList / orderPageHasMore）
├── autoPagination.ts         声明式驱动的 WebView 自动翻页脚本生成器
├── webviewBridge.ts          只读 fetch/XHR 环形缓冲、域名白名单、目标页匹配与空单接口校验
├── webviewProfile.ts         Android 多 WebView Profile 隔离（同平台多账号常驻登录）
├── buff.ts                   网易 BUFF 解析与只读主动拉取脚本
├── uuyp.ts                   悠悠有品解析与只读脚本（支持分/元自适应、CST +08:00）
├── c5.ts / c5Sublease.ts     C5GAME 解析（含截断批量无磨损单展开、转租激励与交易撤回识别）
└── eco.ts                    ECOSteam 解析（含 PreviewAssets 磨损/模板映射）
```

### 1.4 贡献者指南：如何新增一个交易平台？

只需 2 步，无需改动 `webviewBridge.ts`、`autoPagination.ts` 或 WebView 页面逻辑：

1. 在 `src/adapters/platforms/<platform>.ts` 实现域名白名单、快捷入口、买/卖/租/钱包解析器、撤回单判定与只读主动拉取脚本。
2. 在 `src/adapters/platforms/registry.ts` 的 `PLATFORM_REGISTRY` 中声明式注册该平台（含 `syncSteps`、`emptyOrderUrlPatterns`、`pagination`），并在 `src/adapters/platforms/__tests__/` 补充脱敏样本单测。

---

## 第二章：接入与幂等对账层

| 模块 | 路径 | 职责 |
| :--- | :--- | :--- |
| **物理指纹归一化** | `src/engine/fingerprint.ts` | 脏值清洗（`[0,1]` 磨损、`paintSeed`）、10 位截断不四舍五入、`fingerprintHash` 计算 |
| **饰品分类与 slug** | `src/engine/itemTaxonomy.ts` | `inferExterior` / `inferWeaponType` / `slugifyCanonicalId` |
| **别名与同质品判定** | `src/engine/itemIdentity.ts` | 中英文全串等价（隔离原皮与皮肤后缀）、可堆叠同质品识别（箱子/印花/胶囊） |
| **已存报文统一解析** | `src/engine/storedSale.ts` / `storedRental.ts` | 经 `PLATFORM_REGISTRY` 反解析历史 JSON 与关联 Steam AssetID |
| **同步幂等键与租单合并** | `src/engine/orderSyncIdentity.ts` / `rentalSync.ts` | `[platform, accountId, category, externalId]` 多账号隔离键 + 租单状态单调偏序合并 |
| **三层匹配引擎** | `src/engine/matcher.ts` | `matchIncomingItemToAsset` 四步决策漏斗（租单永不自动新建持仓档案） |
| **六步同步管线** | `src/engine/syncIngestor.ts` + `src/engine/sync/` | `syncContext.ts` / `ingestBuys.ts` / `ingestRentals.ts` / `ingestSells.ts` |

### 单事务六步管线（`ingestPlatformSyncBatch`）

```mermaid
flowchart LR
  C["1. syncContext (加载快照 / 认领旧单 / 证据缓存)"]
  B["2. ingestBuys (买单入库 / 回填 ¥0 孤儿)"]
  R["3. ingestRentals (单调合并 / 纠偏孤儿 / 状态重算)"]
  S["4. ingestSells (卖单与买断平仓 / 重试待确认卖单)"]
  F["5. reconcileLedger (不动点收敛循环)"]
  P["6. 更新钱包余额与多账号游标"]

  C --> B --> R --> S --> F --> P
```

---

## 第三章：SQLite 事实源与领域无环仓储

### 3.1 十一张表的事实源与派生边界（`src/db/schema.ts`）

- **事实源（6 张）**：`item_dictionary`（SKU 款式）、`assets`（一物一档实例）、`trade_orders`、`rental_orders`、`platform_accounts`、`app_settings`（非敏感配置；密钥走 `src/infra/security/vault.ts`）。
- **派生与缓存（5 张）**：
  - `cashflow_ledger`（纯派生，唯一索引 `(ref_order_type, ref_order_id, flow_type)`，随时可全量重建）
  - `price_snapshots`（15 分钟实时底价缓存）
  - `portfolio_daily_nav`（每日总净值快照）
  - `item_price_history`（单品历史日/周 K 线本地永久缓存，唯一索引 `(canonical_id, price_date)`）
  - `item_intraday_prices`（保留近 72 小时分时行情点，支撑 `1D` 单日曲线，唯一索引 `(canonical_id, timestamp_sec)`）
- **金额与幂等铁律**：所有金额均以人民币整数「分（cents）」存储；`trade_orders` 与 `rental_orders` 通过 `(platform, COALESCE(sync_account_id, ''), ..., external_id)` 唯一索引提供数据库级幂等防重。

### 3.2 `src/db/repositories/` 领域无环子仓储

```mermaid
flowchart TD
  SH["repoShared (事务 / ID / 配置 / 锁单ID)"]
  CF["cashflowRepo (UPSERT / 单源重建)"]
  RB["recycleBinRepo (忽略黑名单 / 回收站)"]
  SW["settingsAndWalletRepo (全量快照 / 字典 / 行情 / 钱包 / 提现)"]
  PH["priceHistoryRepo (item_price_history 与 item_intraday_prices 缓存)"]
  AS["assetRepo (建档 / 成本 / 平仓 / 撤销 / 贴纸 / 合并 / 删档)"]
  OM["orderMutationsRepo (手录 / 改单 / 删单 / 费率重算)"]
  SU["syncUpsertRepo (同步买/卖/租幂等落库 / 旧单认领)"]
  PQ["pendingQueueRepo (待确认队列 / 人工绑定 / 批量忽略)"]
  RC["reconcileRepo (reconcileLedger 不动点收敛 / 启动自愈)"]
  BR["portfolioRepo (薄聚合出口 barrel)"]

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

## 第四章：纯函数财务、走势曲线、导出与体检引擎

| 模块 | 路径 | 职责边界 |
| :--- | :--- | :--- |
| **共享平台费率策略** | `src/engine/platformFees.ts` | 四平台卖出/提现/租赁默认费率、C5 转租奖励叠加与有效费率计算 |
| **运营待办预警规则** | `src/engine/portfolioAlerts.ts` | 缺成本 / 24h 内冷却结束 / 24h 内租单到期预警 |
| **格式化与展示汇率** | `src/engine/finance/formatters.ts` | `formatCents` / `formatPercent` / `yuanToCents` 及 CNY/USD 展示折算 |
| **单品周期与底价估值** | `src/engine/finance/assetMetrics.ts` | 区间合并、生息/冷却/空置三段持有期与主平台底价（Floor）估值 |
| **组合汇总与净本金** | `src/engine/finance/portfolioSummary.ts` | 扣提现费综合盈亏、总净值汇总、净自掏本金与月度租金序列 |
| **股票式持仓合并** | `src/engine/finance/positionGrouping.ts` | 同款均价、合并盈亏、ROI / 年化排序与已平仓历史终身盈亏 |
| **账户 XIRR 求解器** | `src/engine/xirr.ts` | 牛顿迭代 + `[-99%, +1000%]` 二分法兜底求解资金加权年化收益率 |
| **账本一致性体检** | `src/engine/ledgerAudit.ts` | `deriveExpectedCashflows` 单源派生公式与 6 项不变量实时校验 |
| **总览历史与 1D 曲线** | `src/engine/navHistory.ts` | 基于 `item_intraday_prices` 与 `item_price_history` + 钱包现金生成 `1D`~`MAX` 曲线 |
| **单品 K 线与区间条** | `src/engine/assetPriceSeries.ts` | 单品 `1D`~`MAX` 走势、买入成本虚线坐标及 `1W Range` / `1Y Range` 统计 |
| **持仓周期涨跌榜** | `src/engine/holdingsMovers.ts` | 严格按个人持有期截断的周期涨跌计算与极值保留迷你走势降采样 |
| **K 线拉取器** | `src/adapters/market/historyProviders.ts` / `historySyncService.ts` | SteamDT 主源（日 K + 周 K 合并）与 CSQAQ 备源增量同步 |
| **加密备份与多格式导出** | `src/engine/backupCrypto.ts` / `backupService.ts` / `src/utils/xlsxWriter.ts` | Encrypt-then-MAC `.cszbackup.json`、零依赖纯 TS OOXML `.xlsx`（CRC-32 + ZIP STORE）与 UTF-8 BOM CSV |

### 核心财务公式速查

- **总收益率（ROI）** = `(累计净租金 + 本金浮盈亏) ÷ 购入成本`。
- **纯租金真实年化（Rental APR）** = 扣提现费后累计净租金 ÷ 购入成本 × (365 ÷ 总持有天数)，完整计入 7~8 天 Steam 冷却期与空置期。
- **综合总盈亏** = 累计净租金 + 在持底价浮盈亏 + 已平仓差价 − 已实现提现费。
- **账户 XIRR**：以 `cashflow_ledger` 全部历史流水加上当日未平仓饰品底价估值与在途待结算租金，求解 $\sum CF_i / (1+r)^{(t_i-t_0)/365} = 0$。

---

## 第五章：状态切片、UI 分层与 Android 原生模块

### 1. Zustand 切片与单向数据流

所有 UI 写操作严格遵循：**写 SQLite 仓储 → 调用 `refresh()` → `buildDerivedState` 派生视图模型**，`src/app/` 全目录零直接 DB 导入：

- `src/stores/usePortfolioStore.ts`：Store 组合入口、启动初始化、前台 TTL 静默自动同步（`runBackgroundAutoSync`）与 `refresh()` 调度。
- `src/stores/portfolioDerived.ts`：集中派生 `summary`、`rentalsByAsset`、`dictionaryMap`、`pendingConfirmOrders`。
- `src/stores/slices/{syncSlice,pendingAndRecycleSlice,ledgerMutationSlice,settingsSlice}.ts`：各领域操作切片（含 `.xlsx` / `.csv` 导出、加密备份、币种与汇率、静默 K 线同步）。

### 2. UI 模块与交互基础设施

- **动态主题引擎（`src/theme/`）**：`ThemeProvider` + `useTheme` + `WeakMap` 全局缓存的 `useThemedStyles` 驱动语义化双色板 `DARK_COLORS` / `LIGHT_COLORS`（`src/theme/tokens.ts`），冷启动同步读取 `themePreference.ts`（默认 `system`），并联动 `Appearance.setColorScheme` 与 `expo-system-ui`（`"userInterfaceStyle": "automatic"`）。
- **设置分屏（`src/components/settings/`）**：独立拆分为 `SettingsAccountsPage`、`SettingsFeesPage`、`SettingsWithdrawalsPage`、`SettingsRemindersPage`、`SettingsBackupPage`、`SettingsMaintenancePage`、`SettingsAboutPage`（社区交流群、开源仓库与折叠赞赏码）及 `SettingsSystemPage`（仅 Preview/Dev 展示；全渠道均提供统一「检查更新」行，正式版另在首页顶部提供自动检查的 Update 图标）。
- **拖拽多选 Hook（`src/hooks/useDragMultiSelect.ts` & `dragMultiSelectMath.ts`）**：Holdings / Orders / Sync / Recycle Bin 四处共享；拖拽自动滚动期间由 JS 侧独占 `scrollOffset` 权威值，杜绝延迟异步 `onScroll` 造成的画面回弹。
- **截图识图页（`src/app/import-screenshot.tsx` & `src/components/ocr/`）**：支持 On-device OCR / AI Vision 双引擎、自动识别订单类型与平台，以及 `VlmConfigPanel`。

### 3. Android 原生扩展模块与构建治理

- `modules/virent-ocr/`：内置离线 Google ML Kit 中英文 OCR 原生模块（`com.google.mlkit:text-recognition-chinese:16.0.1`），支持长截屏自动重叠纵向切片。
- `modules/virent-holdings-widget/` + `plugins/withNativeHoldingsWidget.js`：纯原生可滚动桌面小组件 `Virent · Holdings`（`android:exported="false"`），内置浅色 / 深色双套布局资源并原生解析 `system` / `light` / `dark` 主题偏好。
- `modules/virent-webview-profile/` + `plugins/withWebViewMultiProfile.js`：为 `react-native-webview` 注入 `ProfileStore` 多 Profile 隔离，实现同平台多账号常驻登录。
- **公开 / 私有构建配置分离**：`app.json` 不含个人 `owner`、`projectId` 或 `updates.url`，由 `app.config.js` 动态读取环境变量或 `.env.local` 并结合 `APP_VARIANT`（`production` / `preview` / `development`）切换包名与通道，配合 `runtimeVersion.policy = "fingerprint"` 实现精准 OTA 路由。
- **开源协议**：根目录 `LICENSE` 与 `package.json` 统一采用 **GNU AGPL-3.0-only**。
