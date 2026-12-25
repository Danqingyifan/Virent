# Virent 架构文档（Architecture Guide）

[English](./ARCHITECTURE.md) | **简体中文**

> 本文档随架构重构逐步沉淀，帮助开源贡献者从**数据流方向**快速理解 Virent（Local-First CS2 饰品租赁投资账本）的分层边界与扩展方式。

## 整体依赖金字塔

Virent 采用严格单向分层的 Local-First 架构：上层可以调用下层，底层基础设施绝不依赖业务域逻辑。

```mermaid
flowchart TD
  APP["src/app/ (Expo Router 页面与交互)"]
  STORES["src/stores/ (Zustand 全局状态与派生视图)"]
  ENGINE["src/engine/ (对账、状态机、财务、XIRR、体检)"]
  ADAPTERS["src/adapters/ (纯业务数据源适配器)"]
  DB["src/db/ (SQLite 事实源与派生现金流仓储)"]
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

## 第一章：`src/infra/` 与 `src/adapters/`（Stage 1）

### 1.1 为什么拆分 `src/infra/` 与 `src/adapters/`？

在早期的迭代中，安全密钥存储（`vault.ts`）和视觉模型 HTTP 调用曾与四大交易平台混放在 `src/adapters/` 下，造成同级互相依赖。重构后边界非常清晰：

| 分层 | 目录 | 职责边界 | 是否包含 CS2 业务语义 |
| :--- | :--- | :--- | :--- |
| **基础设施层** | `src/infra/security/vault.ts` | 硬件安全区凭据存取（Android Keystore / iOS Keychain；Web/Node 自动内存回退）。敏感 Key 绝不进入 SQLite 或备份文件 | 否 |
| **基础设施层** | `src/infra/ai/vlmClient.ts` | 通用 OpenAI 兼容多模态 HTTP 客户端（Gemini / Qwen-VL / 本地 Ollama / 自定义端点）、连通性探测、`think: false` 推理关闭与超时控制 | 否 |
| **业务适配层** | `src/adapters/platforms/` | BUFF / 悠悠有品 / C5GAME / ECOSteam 四大平台的只读 WebView 抓包、自动翻页与 JSON → 标准 DTO 解析 | 是 |
| **业务适配层** | `src/adapters/steam/` | Steam 多账号公开库存扫描与内置 Valve 饰品目录 / 图片映射 | 是 |
| **业务适配层** | `src/adapters/market/` | SteamDT / CSQAQ 双源实时行情拉取与 15 分钟 SQLite 快照缓存 | 是 |
| **业务适配层** | `src/adapters/ocr/` | 截图订单解析器：组织 CS2 租单/买卖单 Prompt，调用 `src/infra/ai/vlmClient.ts`，输出标准草稿与 `PlatformSyncBatch` | 是 |

> **做减法说明**：Stage 1 移除了使用率极低且维护成本高的 C5GAME / ECOSteam OpenAPI 直连客户端（含 pure-TS RSA-SHA256 ASN.1/DER 签名器）。`src/adapters/platforms/types.ts` 中仍保留 `IPlatformReadAdapter` 契约，未来需要时可按同样接口平滑接回。

### 1.2 统一出口契约（DTO）

下游对账引擎（`src/engine/syncIngestor.ts`）与 SQLite 仓储**完全不关心数据来源**，因为 `src/adapters/` 出口统一为三种 DTO（定义于 `src/adapters/platforms/types.ts`）：

- `UnifiedTradeOrderDTO`：买入 / 卖出 / 买断订单（平台、外部单号、方向、饰品英文名/中文名、磨损、模板、毛额/手续费/净额、成交时间戳、原始 JSON）。
- `UnifiedRentalOrderDTO`：出租订单（租期、日租、毛/净租金、押金、赔付、状态、起止/归还/冷却时间戳、来源更新时间、原始 JSON）。
- `WalletBalanceDTO`：可用余额、冻结余额、在途待结算租金。

### 1.3 `src/adapters/platforms/` 核心机制

```text
src/adapters/platforms/
├── types.ts                  统一 DTO、WebViewShortcut 与读写适配器契约
├── registry.ts               PLATFORM_REGISTRY 单点注册表（查表驱动）
├── shared/
│   └── parsePrimitives.ts    公共解析原语（toCents / toCentsFromFenOrYuan / toUnixSec / extractRecordList / readSteamAssetId）
├── tradeStatusGuard.ts       跨平台取消单 / Steam 交易撤回文本与标记识别
├── rejectedTradePayload.ts   基于 PLATFORM_REGISTRY 的统一撤回单拦截入口
├── orderPagination.ts        通用分页字段探测（hasOrderList / orderPageHasMore）
├── autoPagination.ts         WebView 自动翻页与日期窗口偏移脚本生成器
├── webviewBridge.ts          只读 fetch/XHR 环形缓冲拦截器、域名白名单与分类调度
├── webviewProfile.ts         Android 多 WebView Profile 隔离（同平台多账号常驻登录）
├── buff.ts                   网易 BUFF 解析与只读主动拉取脚本
├── uuyp.ts                   悠悠有品解析与只读脚本（支持分/元自适应、CST +08:00）
├── c5.ts                     C5GAME 解析（含截断批量无磨损单展开、交易撤回识别）
└── eco.ts                    ECOSteam 解析（含 PreviewAssets 磨损/模板映射）
```

**WebView 只读采集工作流**：
1. **域名白名单门禁**：`isAllowedSyncUrl(platform, url)` 读取 `PLATFORM_REGISTRY[platform].whitelistDomains`，阻止跳出官方域名后的脚本注入。
2. **被动只读拦截**：`buildPassiveInterceptorScript` 仅监听页面自身发出的 `fetch` / `XMLHttpRequest` 响应，写入最多 30 条的环形缓冲 `window.__CS_RECENT_RESPONSES__`，不篡改业务请求。
3. **显式分类采集**：`collectFromCapturedResponses` 按用户当前步骤（`BUY` / `SELL` / `LEASE` / `WALLET`）从最新响应倒序调用 `PLATFORM_REGISTRY[platform]` 中对应的解析器，并按 `externalOrderId` / `externalLeaseId` 去重合并（ECO 租单还会先合并 `querypreviewassets` 里的磨损/模板特征）。

### 1.4 贡献者指南：如何新增一个交易平台？

只需 3 步，无需改动 `rejectedTradePayload.ts` 或 `webviewBridge.ts` 的主分发框架：

1. 在 `src/adapters/platforms/<platform>.ts` 实现：
   - `<PLATFORM>_WHITELIST_DOMAINS` 与 `<PLATFORM>_SHORTCUTS`（复用 `types.ts` 的 `WebViewShortcut`）
   - 解析函数（复用 `shared/parsePrimitives.ts` 中的 `toCents`、`toUnixSec`、`extractRecordList`）：`parseBuyOrders`、`parseSellOrders`、`parseLeaseOrders`（若支持租赁）、`parseWallet`
   - `isRejected<Platform>TradePayload`（复用 `tradeStatusGuard.ts`）
   - `build<Platform>ActivePullScript`
2. 在 `src/adapters/platforms/registry.ts` 的 `PLATFORM_REGISTRY` 中新增一项注册。
3. 在 `src/adapters/platforms/webviewBridge.ts` 的 `PLATFORM_SYNC_STEPS` 中配置默认同步 URL 步骤，并在 `src/adapters/platforms/__tests__/` 补充脱敏样本单元测试。

---

## 第二章：接入与幂等对账层（Stage 2）

### 2.1 模块边界与依赖清理

Stage 2 将底层密码学算法和 CS2 领域分类从耦合处剥离，彻底消灭了 `engine/db → adapters/steam` 的反向依赖：

| 模块 | 路径 | 职责 |
| :--- | :--- | :--- |
| **纯 SHA-256 / UTF-8** | `src/infra/crypto/sha256.ts` | FIPS 180-4 SHA-256 与 UTF-8 编解码（被 `fingerprint.ts`、`backupCrypto.ts`、`portfolioRepo.ts` 共享） |
| **物理指纹归一化** | `src/engine/fingerprint.ts` | 脏值清洗（`[0,1]` 磨损、`paintSeed`）、10 位截断不四舍五入、`fingerprintHash` 计算 |
| **饰品分类与 slug** | `src/engine/itemTaxonomy.ts` | `inferExterior` / `inferWeaponType` / `slugifyCanonicalId`（独立于 Steam 适配器） |
| **别名与同质品判定** | `src/engine/itemIdentity.ts` | 中英文全串等价（隔离原皮与皮肤后缀）、可堆叠同质品识别（箱子/印花/胶囊） |
| **已存报文统一解析** | `src/engine/storedSale.ts` / `storedRental.ts` | 统一经 `PLATFORM_REGISTRY`（`getPlatformSpec`）反解析历史 JSON 与关联 Steam AssetID |
| **同步幂等键与租单合并** | `src/engine/orderSyncIdentity.ts` / `rentalSync.ts` | `[platform, accountId, category, externalId]` 多账号隔离键 + 租单状态单调偏序合并 |
| **三层匹配引擎** | `src/engine/matcher.ts` | `matchIncomingItemToAsset` 四步决策漏斗 |
| **六步同步管线** | `src/engine/syncIngestor.ts` + `src/engine/sync/` | `syncContext.ts` / `ingestBuys.ts` / `ingestRentals.ts` / `ingestSells.ts` |

### 2.2 `matchIncomingItemToAsset` 四步决策漏斗

1. **Step 0 · 清洗与指纹生成**：将平台哨兵值（如 `-1` 磨损、无磨损品 `seed=0`）置空；磨损小数位 ≥10 且 `0 ≤ seed ≤ 1000` 时生成 `SHA-256(canonicalId:seed:wear10)`。
2. **Step 1 · 硬过滤（`baseCandidates`）**：
   - 同款精确匹配（`canonicalId` 相同或 `compatibleItemNames` 全串等价）；
   - 平仓边界：`eventTime <= settledTime + 12h`（买/卖单默认排除已平仓资产，仅允许给 ¥0 已平仓孤儿补买单）；
   - 买入因果：非买单 `eventTime >= purchaseTime - 12h`（`±12h` 用于吸收跨平台 UTC/+8 时差与纯日期截断误差，而非放宽“先租后买”）；
   - 磨损容差 `|wearA - wearB| <= 0.0001`，模板号若双方均存在则必须相等。
3. **Step 2 · Tier 1 硬身份精确匹配（优先于租期估算）**：
   - `fingerprintHash` 命中 → 关联/当前 Steam `assetid` 唯一命中 → 租单唯一高精度磨损（无无磨损同类干扰）。
4. **Step 3 & 4 · Tier 2 模糊推断 + FIFO / Tier 3 新建**：
   - 租期不重叠过滤（60 秒宽容）；卖单强制物理证据门禁（双方有磨损或同质品）；同质无磨损卖单走 **FIFO（先进先出）**；歧义项进入 `PENDING_CONFIRM`；零候选时买单建正式持仓、租单/Steam 建 ¥0 孤儿。

### 2.3 租单单调偏序与六步同步管线

- **租单防倒退**：`ACTIVE (0) < RETURNING (1) < COMPLETED / BOUGHT_OUT / COMPENSATED (2)`，防止旧快照覆盖已归还状态，同时保护手动锁定的单笔手续费（`feeLocked`）。
- **单事务六步管线（`ingestPlatformSyncBatch`）**：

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

## 第三章：SQLite 事实源与仓储分层（Stage 3）

### 3.1 十张表的事实源与派生边界

- **事实源（6 张）**：`item_dictionary`（SKU 款式）、`assets`（一物一档实例）、`trade_orders`、`rental_orders`、`platform_accounts`、`app_settings`（非敏感配置；密钥走 `src/infra/security/vault.ts`）。
- **派生与缓存（4 张）**：`cashflow_ledger`（纯派生，唯一索引 `(ref_order_type, ref_order_id, flow_type)`，随时可全量重建）、`price_snapshots`（15 分钟实时行情缓存）、`portfolio_daily_nav`（每日净值快照）、`item_price_history`（单品历史日 K 线本地永久缓存，唯一索引 `(canonical_id, price_date)`）。
- **SKU vs 实例建模权衡**：`item_dictionary` 存储饰品款式级属性——共享图标 `icon_url` 与四大平台商品 ID（`buff_goods_id` / `uuyp_template_id` / `c5_item_id` / `eco_item_id`），避免在 `assets` 实例行中重复存储，也减少端侧 SQLite `JOIN` 开销；未来接入第 5+ 平台时可演进为独立的 `item_platform_mappings` 关联表。
- **金额与幂等铁律**：所有金额均以整数「分（cents）」存储；`trade_orders` 与 `rental_orders` 通过 `(platform, COALESCE(sync_account_id, ''), ..., external_id)` 唯一索引提供数据库级防重保障。

### 3.2 `src/db/repositories/` 领域无环子仓储

原 6,105 行的单体 `portfolioRepo.ts` 已拆解为严格单向无环的领域仓储（含历史 K 线仓储 `priceHistoryRepo.ts`），原文件收敛为统一聚合出口（barrel），确保外部调用与测试 100% 向后兼容：

- `priceHistoryRepo.ts`：负责 `item_price_history` 的批量写入、覆盖度统计与按 `canonical_id` 索引的内存缓存（随库重置自动失效）。

```mermaid
flowchart TD
  SH["repoShared (事务 / ID / 配置 / 锁单ID)"]
  CF["cashflowRepo (UPSERT / 单源重建)"]
  RB["recycleBinRepo (忽略黑名单 / 回收站)"]
  SW["settingsAndWalletRepo (全量快照 / 字典 / 行情 / 钱包 / 提现)"]
  AS["assetRepo (建档 / 成本 / 平仓 / 撤销 / 贴纸 / 合并 / 删档)"]
  OM["orderMutationsRepo (手录 / 改单 / 删单 / 费率重算)"]
  SU["syncUpsertRepo (同步买/卖/租幂等落库 / 旧单认领)"]
  PQ["pendingQueueRepo (待确认队列 / 人工绑定 / 批量忽略)"]
  RC["reconcileRepo (reconcileLedger 不动点收敛 / 启动自愈)"]
  BR["portfolioRepo (薄聚合出口 barrel)"]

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

## 第四章：纯函数财务、费率策略、XIRR 与体检引擎（Stage 4）

Stage 4 彻底分离了「平台报文语义」「共享费率策略」「运营待办规则」与「纯财务数学计算」，顺手消灭了 `adapters/platforms/c5.ts → engine/finance` 的跨层反向依赖：

| 模块 | 路径 | 职责边界 |
| :--- | :--- | :--- |
| **C5 转租报文语义** | `src/adapters/platforms/c5Sublease.ts` | 解析 C5 原始 JSON 中的 `status=21 / 已转交 / subleaseStatus=4` 及多件子单后缀 |
| **共享平台费率策略** | `src/engine/platformFees.ts` | 四平台卖出/提现/租赁默认费率、C5 转租奖励叠加与有效费率计算（供入库重算与未来估值共同依赖） |
| **运营待办预警规则** | `src/engine/portfolioAlerts.ts` | `buildPortfolioTodoAlerts`：缺成本 / 24h 内冷却结束 / 24h 内租单到期（独立于财务数学） |
| **格式化工具** | `src/engine/finance/formatters.ts` | `formatCents` / `formatPercent` / `yuanToCents` |
| **单品周期与双估值** | `src/engine/finance/assetMetrics.ts` | 区间合并 `mergeTimeIntervalsToDays`、三段持有期（生息/冷却/空置）与 FLOOR/LIQUIDATION 估值 |
| **组合汇总与净本金** | `src/engine/finance/portfolioSummary.ts` | 扣提现费综合盈亏、FLOOR/LIQUIDATION 双口径汇总、净自掏本金与月度租金序列 |
| **股票式持仓合并** | `src/engine/finance/positionGrouping.ts` | `buildAssetPositionGroups`：均价、合并盈亏、资金-时间加权年化与已平仓历史终身盈亏 |
| **财务聚合出口** | `src/engine/finance.ts` | 45 行薄 barrel，对外 100% 向后兼容 |
| **账户 XIRR 求解器** | `src/engine/xirr.ts` | 牛顿迭代 + `[-99%, +1000%]` 二分法兜底求解资金加权年化收益率 |
| **账本一致性体检** | `src/engine/ledgerAudit.ts` | `deriveExpectedCashflows` 单源派生公式与 6 项不变量实时校验（含分项现金流守恒） |
| **求购价过滤与优选** | `src/engine/valuationBid.ts` | `isSaneBuyBid` 过滤高于同平台底价的异常自定义求购，`BUFF/UUYP/C5` 顺延回退，严禁 Steam 官方市场兜底 |
| **真实历史净值曲线** | `src/engine/navHistory.ts` | 基于 `item_price_history` 真实日 K 线 + 钱包现金生成 `1W / 1M / 3M / YTD / 1Y / MAX` 净值曲线（无真实数据时不倒推伪造） |
| **持仓周期涨跌榜** | `src/engine/holdingsMovers.ts` | 按周期计算各款饰品迷你走势（保留首尾极值降采样）与多维排序，仅基于真实历史价格 |
| **历史 K 线拉取器** | `src/adapters/market/historyProviders.ts` / `historySyncService.ts` | SteamDT 主源（~120 req/min）与 CSQAQ 备源（~1 req/sec）增量同步至 `item_price_history` |

### 核心财务公式速查

- **纯租金真实年化** = 扣提现费后累计净租金 ÷ 购入成本 × (365 ÷ 总持有天数)，完整计入 7~8 天 Steam 冷却期与空置期。
- **秒出净值（LIQUIDATION）** = `buyBidCents × (1 − 卖出费率) × (1 − 提现费率)`。
- **综合总盈亏** = 累计净租金 + 在持本金浮盈亏（随 FLOOR / LIQUIDATION 联动）+ 已平仓差价 − 已实现提现费。
- **净自掏本金** = `−sum(cashflow_ledger.amountCents) + 平台钱包现金总计`。
- **账户 XIRR**：以 `cashflow_ledger` 全部历史流水加上当日未平仓饰品估值与在途待结算租金，求解 $\sum CF_i / (1+r)^{(t_i-t_0)/365} = 0$。

---

## 第五章：状态管理切片与 UI 组件分层（Stage 5）

Stage 5 按 **Wave 5A → 5B → 5C → 5D** 完成状态层切片化、日期解析收敛、页面弹窗与子表单解耦，并彻底清除了 UI 页面对 SQLite / Drizzle 的直接访问：

### 1. 统一状态流与 Zustand 切片（Wave 5A）

所有 UI 写操作严格遵循单向数据流：**写 SQLite 仓储 → 调用 `refresh()` → `buildDerivedState` 派生视图模型**：

| 模块 | 行数 | 职责边界 |
| :--- | :---: | :--- |
| `src/stores/usePortfolioStore.ts` | 132 | Store 组合入口、初始化与 `refresh()` 调度 |
| `src/stores/portfolioStoreTypes.ts` | 264 | 共享状态与 Action 类型契约 |
| `src/stores/portfolioDerived.ts` | 175 | 集中派生 `summary`、`rentalsByAsset`、`dictionaryMap`、`pendingConfirmOrders` 等 |
| `src/stores/slices/syncSlice.ts` | 339 | 行情同步、Steam 多账号同步、订单批次入库 |
| `src/stores/slices/pendingAndRecycleSlice.ts` | 124 | 待确认队列处理与回收站恢复/清空 |
| `src/stores/slices/ledgerMutationSlice.ts` | 223 | 持仓增删改、租单/卖单/手续费编辑、贴纸绑定与合并 |
| `src/stores/slices/settingsSlice.ts` | 200 | 估值口径、费率策略、语言、多账号、提现记录与加密备份 |

- **日期输入解析收敛**：新建 `src/utils/dateInput.ts`（72 行），统一提供 `parseDateInputToSec` / `parseDateBoundarySec` / `parseDateToSecCst` / `parseDateInputToCstSec`，消除 `orders.tsx`、`asset/[id].tsx`、`import-screenshot.tsx`、`ManualRentalModal.tsx` 中的 4 处重复实现。
- **零直连数据库**：`repoShared.ts` 新增 `loadAppSetting(key)` 并通过 `portfolioRepo.ts` 暴露，`import-screenshot.tsx` 移除 `getDb()` / `drizzle-orm` 直连；`src/app/` 全目录零直接 DB 导入。

### 2. 页面弹窗与子表单组件分层（Wave 5B–5D）

| 页面 / 组件 | 重构前 | 重构后 | 拆出模块 |
| :--- | :---: | :---: | :--- |
| `src/app/settings.tsx` | 2,462 | 472 | 已进一步拆为 `src/components/settings/` 下的 `settingsShared.tsx`、`SettingsAccountsPage.tsx`、`SettingsFeesPage.tsx`、`SettingsWithdrawalsRemindersPage.tsx`、`SettingsBackupPage.tsx`、`SettingsMaintenancePage.tsx`、`SettingsSystemPage.tsx`（及原 `LedgerIntegritySection`、`BackupModals`、`WithdrawalModal`、`EditSteamAccountModal`） |
| `src/app/asset/[id].tsx` | 2,113 | 1,625 | `src/components/asset/{AttachStickerModal,SettlementModals,AssetAuxModals}.tsx` |
| `src/app/(tabs)/orders.tsx` | 2,111 | 1,517 | `src/components/orders/{OrderBatchModals,EditOrderModals}.tsx` |
| `src/app/(tabs)/index.tsx` | 1,492 | 1,328 | `src/components/dashboard/DashboardModals.tsx` |
| `src/app/(tabs)/assets.tsx` | 1,376 | 893 | `src/components/assets/{PositionDrilldownModal,BatchStatusModal}.tsx` |
| `src/app/(tabs)/sync.tsx` | 1,391 | 1,171 | `src/components/sync/SyncModals.tsx` |
| `src/app/import-screenshot.tsx` | 1,372 | 1,135 | `src/components/ocr/{OcrAssetPickerModal,VlmConfigPanel}.tsx` |
| `src/app/sync-webview/[platform].tsx` | 1,547 | 1,384 | `src/hooks/webviewSyncHelpers.ts`（239 行纯缓冲合并与常量/懒加载） |
| `src/components/ManualRentalModal.tsx` | 1,497 | 658 | `src/components/manual-order/{ManualBuyForm,ManualSellForm,ManualRentalForm,manualOrderStyles}.tsx` |

> **关键交互不变量**：`VlmConfigPanel.tsx` 中切换模型预设（Gemini / Qwen / Local PC / Custom）不会自动折叠配置面板；全部 `StyleSheet`、i18n 文案与组件 props 保持 100% 兼容。此外，`src/app/import-screenshot.tsx` 在 v1.0.0 界面中已隐藏无入口。

### 3. v1.0.0 核心看板与原生扩展模块

- **双核心模块边界（`src/engine/dashboardWidgets.ts`）**：v1.0.0 仅向用户开放 `HERO_NAV`（账户总净值与可横滑指标）与 `HOLDINGS_MOVERS`（持仓周期涨跌）两个平级无缝模块，其余 `DashboardWidgetId` 类型保留待后续打磨上线；历史持久化布局会自动过滤未开放项。
- **Android 原生扩展模块与 Config Plugins**：
  - `modules/virent-holdings-widget/` + `plugins/withNativeHoldingsWidget.js`：纯原生可滚动桌面小组件 `Virent · Holdings`（`android:exported="false"`，展示近 30 天真实涨跌）。
  - `modules/virent-webview-profile/` + `plugins/withWebViewMultiProfile.js`：为 `react-native-webview` 注入 `ProfileStore` 多 Profile 隔离，实现同平台多账号常驻登录。
- **安全与隐私白皮书**：出站域名白名单、加密备份实现细节（`PBKDF2-HMAC-SHA256` + `SHA256-CTR` + `HMAC-SHA256`）与代码自审清单详见根目录 [`SECURITY.zh-CN.md`](../SECURITY.zh-CN.md)。

---

## 第六章：开源边界与 v2.0 Open Core 扩展点（Stage 6）

Stage 6 完成了开源发布前的仓库脱敏、配置隔离与 v2.0 商业能力插件边界设计：

### 1. v2.0 `CloudService` 插件边界（`src/services/cloud/`）

- `types.ts`：定义 `CloudCapability`（`MARKET_RENTAL_RANKING` / `SKIN_LIQUIDITY_INSIGHT` / `ENCRYPTED_CLOUD_SYNC`）、状态契约与 `CloudService` 接口。
- `noopCloudService.ts`：开源版默认零网络实现（`enabled: false`、`providerName: 'local-only'`），确保 v1.0 在完全无云端依赖下运行。
- `index.ts`：暴露 `getCloudService()`、`registerCloudService(service)`、`resetCloudService()` 供私有 v2.0 扩展包在应用启动阶段注册实现，核心账本层无需改动。

### 2. 公开 / 私有构建配置分离

- `app.json`：仅保存通用应用元数据、插件与原生包名，不再包含个人 `owner`、`extra.eas.projectId` 或 `updates.url`。
- `app.config.js`：在构建/打包时动态读取 `process.env`（优先级更高）或本地 `.env.local` 中的 `EXPO_OWNER`、`EAS_PROJECT_ID`、`EXPO_UPDATES_URL` 并注入 `ExpoConfig`。
- `.env.example`：提供自托管 EAS 构建与 OTA 的配置模板；`.env.local` 已被 `.gitignore` 忽略，保证本地打包能力不受影响。

### 3. Open Core 开源协议与仓库治理

- 根目录 `LICENSE` 与 `package.json`（`"license": "AGPL-3.0-only"`）统一采用 **GNU AGPL-3.0**，保障 v1.0 端侧账本可审计、可自托管，同时防止闭源竞品直接套壳；v2.0 云端市场分析与同步服务通过 `CloudService` 边界独立演进。
- `.gitignore` 与 `eslint.config.js` 已忽略 `dist-ota-*/`、`.expo-verify-*/`、`.tmp-android-verify*/` 与 `.eslintcache` 等本地临时产物；测试夹具中的个人隧道域名与局域网 IP 已替换为示例占位符。





