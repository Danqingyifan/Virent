# CS2 饰品租赁资产管理 APP 技术架构与设计文档

> **Language Note**: This archived design specification is maintained in Simplified Chinese. For the up-to-date English architecture guide, see [`ARCHITECTURE.md`](./ARCHITECTURE.md) ([简体中文](./ARCHITECTURE.zh-CN.md)).

> **文档版本**：v1.0  
> **目标形态**：Phase 1 Android 个人自用 MVP → Phase 2 Android / iOS 大众商业化产品  
> **目标画像**：持有 10~50 件百元至千元级独立磨损单品（刀、手套、主战枪皮）的 CS2 租赁玩家（“包租公”），总持仓规模约 ¥5,000 ~ ¥100,000  
> **覆盖平台**：网易 BUFF、悠悠有品（UUYP）、C5GAME、ECOsteam、Steam 官方库存、SteamDT / CSQAQ 双行情源

---

## 1. 项目背景、定位与核心设计原则

### 1.1 三大核心痛点拆解

1. **多平台历史账单割裂**：玩家常在 BUFF、C5、ECO 或悠悠有品等多个平台分散买入饰品，再集中放到悠悠有品或 C5 出租。各平台互不打通，人工维护 Excel 极易遗漏购入时间、实付手续费与单品对应关系。
2. **传统估值工具漏算“在租资产”与“平台现金”**：普通 Steam 库存估值工具只能读取当前在库饰品，而饰品租出期间位于租客 Steam 库存中，导致总资产严重失真；同时各平台钱包中的可用余额、冻结资金与待结算租金分散在多个 App 中，缺乏实时合并净值视图。
3. **平台标称年化失真，缺少金融级真实财务指标**：平台通常以“日租金 × 365 ÷ 价格”展示名义年化，忽略了 **Steam 7~8 天交易冷却保护期**、待租空置期、平台抽成与提现手续费。缺乏按真实持有天数折算的**实际到手年化（Realized APR）**、**回本进度**、**租金+涨跌综合回报**以及多笔资金分批投入后的 **XIRR 内部收益率**。

### 1.2 两阶段平滑演进策略（自用 → 商业化零重构）

| 演进维度 | Phase 1：个人自用 MVP（Android 优先） | Phase 2：大众商业化（Android + iOS 双端） |
| :--- | :--- | :--- |
| **运行与部署成本** | 零后端服务器，纯手机本地运行与存储 | 轻量云端服务（仅行情缓存、加密云备份、会员鉴权） |
| **账单与余额同步** | 手机端内置安全 WebView + 个人开放 API 直连 | **客户端同步代码零修改**，继续端侧执行，主打“凭证永不上传服务器”安全卖点 |
| **实时行情获取** | 直连个人免费申请的 `SteamDT` / `CSQAQ` API Key | 切换行情适配器指向自建云端行情缓存网关（保护商业 Key，万人共享缓存省 99% 额度） |
| **数据持久化** | 本地 `SQLite`（Drizzle ORM 版本化迁移）+ JSON/CSV 手动导出 | 本地优先 + Pro 会员可选端到端加密云同步（防换机丢账） |
| **安装包形态** | Android APK（Expo Dev Client / EAS Build） | Android APK/应用商店 + iOS App Store（同一套 React Native 代码编译） |

### 1.3 三大架构铁律

1. **端侧隐私优先（Local-First & Zero-Trust Credential）**  
   用户的 BUFF Cookie、悠悠 Bearer Token、C5 App Key、ECO RSA 私钥仅保存在用户本机硬件安全存储（Android Keystore / iOS Keychain）中，**绝不上传至任何第三方服务器**。一方面彻底消除玩家对饰品账号安全的信任壁垒；另一方面由用户自有手机网络低频发起自身几十条订单的读取，从根本上避免商业化后中心化爬虫 IP 被封禁的死穴。
2. **一物一档（Single-Item Asset Card）**  
   针对百元至千元级独立磨损刀枪皮，建立跨越 Steam `assetid` 变更的单品全生命周期档案，将买入成本、历次出租流水、冷却锁定期、实时估值与最终平仓全部归集到同一张物理资产卡上。
3. **金融级精度（Integer Cents & High-Precision Float String）**  
   - **金额字段**：数据库与计算层严禁使用 JS 浮点 `number` 直接累加金额，所有人民币金额统一以**整数“分（`cent`）”**存储（例如 `128.50` 元存储为 `12850`），仅在 UI 展示层格式化为元。
   - **磨损字段**：饰品磨损值（Float）同时存储**原始高精度字符串** `paint_wear_raw TEXT`（完整保留 14~18 位小数，防止精度截断导致跨平台指纹不匹配）以及数值索引列 `paint_wear REAL`（用于区间筛选与排序）。

---

## 2. 系统整体架构与技术栈选型

### 2.1 系统架构拓扑图

```mermaid
flowchart TB
    subgraph Client["移动端 APP (React Native + Expo + TypeScript)"]
        UI["UI 视图层 (Dashboard / 一物一档 / 财务分析 / 同步中心)"]
        State["状态与查询层 (Zustand + TanStack Query)"]

        subgraph Engine["核心领域引擎层"]
            Matcher["三级指纹匹配引擎 (Fingerprint Matcher)"]
            SM["五态生命周期状态机 (State Machine)"]
            Finance["财务与 XIRR 计算引擎 (APR / NAV / XIRR)"]
        end

        subgraph Storage["本地持久化层 (Local-First)"]
            SQLite["本地账本库 (expo-sqlite + Drizzle ORM)"]
            Secure["硬件安全存储 (expo-secure-store)"]
        end

        subgraph Adapters["端侧同步与行情适配层"]
            WV["端侧安全 WebView 同步桥 (只读拦截 / 同源拉取)"]
            OAPI["开放 API 直连器 (ECO RSA / C5 OpenAPI / Steam)"]
            PriceProxy["行情接口抽象层 (IMarketPriceProvider)"]
        end

        UI --> State
        State --> Engine
        Engine --> SQLite
        WV --> Matcher
        OAPI --> Matcher
        WV -. "读取/写入本地会话" .-> Secure
        OAPI -. "读取 Key/私钥" .-> Secure
        PriceProxy --> SQLite
        Engine --> PriceProxy
    end

    subgraph External["外部平台与数据源"]
        BUFF["网易 BUFF (Web Cookie)"]
        UUYP["悠悠有品 (Bearer Token)"]
        C5["C5GAME (OpenAPI / Web)"]
        ECO["ECOsteam (PartnerId+RSA / Web)"]
        Steam["Steam 官方公开库存"]
        MarketAPI["SteamDT / CSQAQ 开放行情 API"]
    end

    subgraph CloudP2["Phase 2 商业化轻量云端 (可选扩展)"]
        PriceCache["云端行情聚合缓存网关"]
        SyncBackup["端到端加密云备份与 Pro 订阅服务"]
    end

    WV --> BUFF
    WV --> UUYP
    WV -. "兜底" .-> C5
    WV -. "兜底" .-> ECO
    OAPI --> C5
    OAPI --> ECO
    OAPI --> Steam
    PriceProxy -- "Phase 1 直连" --> MarketAPI
    PriceProxy -. "Phase 2 零侵入切换" .-> PriceCache
    PriceCache -. "定时集中刷新" .-> MarketAPI
    SQLite -. "Phase 2 加密备份" .-> SyncBackup
```

### 2.2 技术栈选型明细

| 层次 | 技术选型 | 选型理由 |
| :--- | :--- | :--- |
| **跨平台移动框架** | `React Native` + `Expo (Prebuild / Dev Client)` + `TypeScript` | 依托现有 Node.js 环境快速起步；Phase 1 产出 Android APK，Phase 2 零重写发布 iOS；TypeScript 与端侧 WebView 注入脚本语言同构，降低维护成本。 |
| **路由与状态管理** | `Expo Router` + `Zustand` + `TanStack Query` | 文件式导航结构清晰；Zustand 管理全局估值模式、同步状态；TanStack Query 负责行情 15 分钟缓存、后台静默刷新与重试控制。 |
| **本地数据库与 ORM** | `expo-sqlite` + `Drizzle ORM` | 同步/异步高性能本地 SQLite；Drizzle 提供强类型 Schema 定义与版本化 SQL Migration，确保未来商业化版本迭代升级时老用户本地账本零丢失。 |
| **敏感凭证安全** | `expo-secure-store` | 底层调用 Android Keystore 与 iOS Keychain 硬件加密存储，API Key、RSA 私钥、会话 Token 绝不以明文落盘 SQLite 普通表。 |
| **端侧网页同步** | `react-native-webview` | 支持隔离 Cookie 容器、`injectedJavaScript` 只读桥接与 `postMessage` 通信，实现用户在官方网页自主登录后本地无感拉取账单。 |
| **加解密与金融数学** | `react-native-fast-rsa` / WebCrypto + 自研 `XIRR` 模块 | 用于 ECOsteam 的 SHA256WithRSA 签名认证；XIRR 求解器采用纯 TypeScript 实现（Newton-Raphson + 二分法兜底），零原生依赖且易于单元测试覆盖。 |
| **UI 与图表可视化** | `NativeWind (Tailwind CSS)` + `Victory Native` | 快速构建高信息密度的金融级深色/浅色资产卡片；Victory Native 渲染总净值折线图、月度净租金柱状图与收益分布环图。 |

### 2.3 推荐工程目录结构

```text
Virent/
├── docs/
│   └── TECHNICAL_DESIGN.md              # 本技术架构与设计文档
├── assets/
│   └── seed/
│       └── marketplace-ids.json         # 基于 ModestSerhat/cs2-marketplace-ids 裁剪的饰品字典种子
└── src/
    ├── app/                             # Expo Router 页面路由
    │   ├── (tabs)/
    │   │   ├── index.tsx                # Tab 1: 资产总览 (Dashboard)
    │   │   ├── assets.tsx               # Tab 2: 饰品持仓 (一物一档列表)
    │   │   ├── analytics.tsx            # Tab 3: 收益分析 (APR / XIRR / 红黑榜)
    │   │   └── sync.tsx                 # Tab 4: 同步与设置中心
    │   ├── asset/[id].tsx               # 二级页: 单品全生命周期详情页
    │   └── sync-webview/[platform].tsx  # 模态页: 端侧安全 WebView 同步容器
    ├── db/
    │   ├── client.ts                    # expo-sqlite 初始化与事务封装
    │   ├── schema.ts                    # Drizzle ORM 8 张表强类型 Schema
    │   ├── migrations/                  # 版本化 SQL 迁移脚本
    │   └── repositories/                # 资产、订单、现金流、行情数据仓库
    ├── adapters/
    │   ├── platforms/
    │   │   ├── types.ts                 # 统一平台 DTO (UnifiedBuyOrder / UnifiedLeaseOrder / WalletSnapshot)
    │   │   ├── buff.ts                  # 网易 BUFF WebView 同步适配器
    │   │   ├── uuyp.ts                  # 悠悠有品 WebView 同步适配器 (+ 预留商户 API)
    │   │   ├── c5.ts                    # C5GAME OpenAPI + WebView 双轨适配器
    │   │   └── eco.ts                   # ECOsteam PartnerId+RSA + WebView 双轨适配器
    │   ├── steam/
    │   │   └── inventory.ts             # Steam 公开库存与 7 天冷却解析器
    │   └── market/
    │       ├── provider.ts              # IMarketPriceProvider 统一接口抽象
    │       ├── steamdt.ts               # SteamDT 开放行情适配器
    │       ├── csqaq.ts                 # CSQAQ 开放行情适配器
    │       └── cloudCached.ts           # Phase 2 云端行情缓存网关适配器 (预留)
    ├── engine/
    │   ├── fingerprint.ts               # 磨损归一化与 SHA-256 物理特征指纹生成
    │   ├── matcher.ts                   # 三级递进跨平台溯源匹配引擎
    │   ├── stateMachine.ts              # 单品五态生命周期状态机与防双计聚合器
    │   ├── finance.ts                   # 双估值 NAV / Realized APR / 回本进度计算
    │   └── xirr.ts                      # Newton-Raphson + 二分法兜底 XIRR 求解器
    ├── components/                      # 复用 UI 组件 (AssetCard, NavChart, ConfirmMatchModal 等)
    └── stores/                          # Zustand 全局状态 (估值模式、费率配置、同步队列)
```

---

## 3. 核心业务难点一：单品唯一指纹与跨平台溯源匹配引擎

### 3.1 Steam `assetid` 失效机理

在 Steam 经济系统中，饰品每发生一次交易报价流转（买入入库、出租发给租客、租客到期归还、跨号转移），Valve 服务器都会**销毁旧的 `assetid` 并分配全新的 `assetid`**；一旦饰品发生贴/刮印花或使用改名标签，`instanceid` 与 `classid` 也会改变。因此，用户在 BUFF 买入的一把刀被放到悠悠有品出租 10 次后，前后已产生二十余个不同的 `assetid`，无法直接靠 Steam ID 串联成本与租金，必须脱离 `assetid` 建立基于饰品固有物理属性的唯一指纹。

### 3.2 跨平台商品字典对齐

引入 GitHub 开源社区维护的 `ModestSerhat/cs2-marketplace-ids` 数据集作为本地静态种子字典（打包于 `assets/seed/marketplace-ids.json` 并在首次启动导入 `item_dictionary` 表）：
- 以 Steam 官方英文标准名 `market_hash_name`（如 `AK-47 | Vulcan (Minimal Wear)`）为主键生成内部统一商品 ID `canonical_id`；
- 同时映射并缓存各平台独有商品标识：BUFF `goods_id`、悠悠有品 `template_id`、C5 `item_id`、ECO `item_id` 以及中文显示名，支持不同平台订单秒级归一到同一饰品类别。

### 3.3 三级递进匹配算法

为了在“全字段精准接口”与“列表截断磨损接口”下均能达到接近 100% 的自动关联准确率，匹配引擎采用三级递进流水线：

```mermaid
flowchart TD
    In["同步到新订单 (买入 / 租赁 / Steam 库存项)"] --> Dict["步骤 0: 通过 item_dictionary 对齐 canonical_id"]
    Dict --> HasFull{"是否同时具备 paint_seed 与 >=10 位磨损?"}

    HasFull -- "是" --> T1["Tier 1: 计算强指纹 SHA256(canonical_id + seed + wear_10)"]
    T1 --> T1Hit{"assets 表是否存在相同 fingerprint_hash?"}
    T1Hit -- "命中" --> BindExact["直接绑定至目标 asset_id (置信度: EXACT)"]
    T1Hit -- "未命中" --> IsBuy1{"当前记录是否为买单?"}
    IsBuy1 -- "是" --> CreateNew["创建新资产卡 (cost_source = SYNCED)"]
    IsBuy1 -- "否" --> T2

    HasFull -- "否" --> T2["Tier 2: 按 canonical_id + 磨损差 < 0.0001 + 时间因果筛选候选集"]
    T2 --> CandCount{"符合条件的活跃资产卡数量"}
    CandCount -- "恰好 1 张" --> BindFuzzy["高置信度自动关联 (置信度: FUZZY_AUTO)"]
    CandCount -- ">= 2 张 (存在多件同款相近磨损)" --> Queue["写入 PENDING_CONFIRM 队列，弹窗让用户一键点选并固化映射"]
    CandCount -- "0 张" --> T3["Tier 3: 孤儿单自动建卡兜底 (cost_source = UNLINKED)"]
    T3 --> Remind["正常计入当前市值与已收租金，卡片提示 10 秒补录初始成本"]
```

#### 关键算法规则说明

1. **Tier 1 — 强指纹精确匹配（命中率 > 90%）**
   - **磨损归一化函数 `normalizeWear(raw: string, digits = 10)`**：不同平台底层对 32 位/64 位浮点序列化存在尾数差异（例如 Steam 返回 `0.15234891023487`，而某交易平台返回 `0.1523489102`）。取小数点后前 10 位有效数字进行字符串截断（不四舍五入），避免边界进位错位。
   - **指纹公式**：`fingerprint_hash = SHA256(canonical_id + ":" + paint_seed + ":" + normalizeWear(paint_wear_raw, 10))`。
   - 对多普勒、渐变大理石等特殊款式，额外记录 `phase_tag`（如 `Phase 2`、`Ruby`、`Fade 98%`）用于行情精细估值。
2. **Tier 2 — 模糊特征与唯一持仓推断**
   - 当某平台列表页仅返回 4~6 位截断磨损且缺 `paint_seed` 时，按以下三重约束过滤候选活跃 `assets`：
     - `asset.canonical_id === order.canonical_id`；
     - $|\text{asset.paint\_wear} - \text{order.paint\_wear}| < 10^{-4}$；
     - 时间因果校验：`rental.start_time >= asset.purchase_time - 300`（允许 5 分钟跨平台时钟偏差）且该租期与该资产其他已确认租期无时间重叠。
   - 针对用户 10~20 件持仓结构，绝大多数款式仅持有 1 件，候选集大小为 1 时直接高置信度自动关联；若用户确实囤了 2 把以上磨损极接近的同款枪皮，则交由用户在同步完成页一键点选，并持久化 `external_item_ref -> asset_id` 映射避免下次重复询问。
3. **Tier 3 — 孤儿租单自动建卡兜底**
   - 若某件饰品是在两年前线下收的，或早期买单因平台清理不可查，同步到悠悠/C5 租单时不会丢弃数据，而是自动创建 `cost_source = 'UNLINKED'` 卡片，立即纳入“在租市值”与“累计净租金”统计，并在 UI 显著位置引导用户手动补录购入价与购入时间，补录完成后即刻解锁该单品的回本进度与真实年化。

---

## 4. 核心业务难点二：单品五态生命周期状态机与防双计机制

### 4.1 五态定义与状态流转图

借鉴并升级 `allureking/cs2-inventory-manager` 的物品状态流转理念，将 CS2 饰品独有的 **7~8 天 Steam 交易冷却保护期** 独立为一级状态，用于精确区分“不可抗力冷却锁定”与“真实待租空置”：

```mermaid
stateDiagram-v2
    [*] --> COOLDOWN : 平台买入入库 (触发 Steam 7~8 天交易冷却)
    [*] --> IN_INVENTORY : 历史无冷却库存 / 手动补录在库
    [*] --> RENTING : 孤儿在租单首次同步建卡

    COOLDOWN --> IN_INVENTORY : cooldown_until 到期自动解锁
    IN_INVENTORY --> LISTED : 在平台挂单招租 / 出售
    LISTED --> IN_INVENTORY : 主动下架回库
    LISTED --> RENTING : 租客下单并完成报价发货
    IN_INVENTORY --> RENTING : 同步到新生效租赁订单

    RENTING --> COOLDOWN : 租客到期归还入库 (开启新一轮 7~8 天冷却)
    RENTING --> SETTLED : 租客买断过户 (BOUGHT_OUT) / 违约全额赔付 (COMPENSATED)

    IN_INVENTORY --> SETTLED : 主动出售完成 (SOLD)
    LISTED --> SETTLED : 在架被直接买走 (SOLD)
    COOLDOWN --> SETTLED : 特殊人工核销平仓
    SETTLED --> [*]
```

| 状态枚举值 | 中文含义 | 物理位置 | 计入当前总市值？ | 持有时长归属桶 |
| :--- | :--- | :--- | :---: | :--- |
| `IN_INVENTORY` | 在库闲置 | 本人 Steam 库存（可交易） | ✅ 计入“在库市值” | 空置待租天数 $D_{\text{idle}}$ |
| `LISTED` | 上架待租 | 本人 Steam 库存（平台在架） | ✅ 计入“在库市值” | 空置待租天数 $D_{\text{idle}}$ |
| `RENTING` | 租赁生息中 | **租客 Steam 库存** | ✅ 计入“在租市值” | 生息天数 $D_{\text{renting}}$ |
| `COOLDOWN` | 归还冷却保护期 | 本人 Steam 库存（不可交易） | ✅ 计入“冷却市值” | 冷却锁定天数 $D_{\text{cooldown}}$ |
| `SETTLED` | 已平仓完结 | 已过户给买家/买断方 | ❌ 退出当前持仓，转入已实现盈亏 | 冻结持有天数计算 |

### 4.2 交接瞬间“防资产双计”机制

在租赁归还交接窗口期（通常持续数分钟至半小时），租客已将饰品发回本人 Steam 库存，此时拉取 Steam 公开库存已能看到该饰品，而租赁平台订单列表可能因异步延迟仍显示“归还中 / 在租中”。如果采用粗暴的 `Steam 库存总价 + 平台在租列表总价` 求和公式，会导致该把刀在交接期被**重复计算两次市值**。

**防双计铁律**：
1. 总资产估值**严禁跨数据源直接叠加**，而是唯一以本地 `assets` 主表中 `status != 'SETTLED'` 的活跃单品集合进行聚合；
2. 每次同步只负责根据优先级更新单张 `assets` 卡片的状态与特征字段，确保任何一件物理饰品在同一时刻只属于五态之一、**永远只计一次市值**；
3. **冲突仲裁优先级**：`SETTLED（已确认平仓） > RENTING（平台明确在租且未归还） > COOLDOWN（Steam 库存出现且 tradable=false） > LISTED > IN_INVENTORY`。当 Steam 库存扫描到某在租资产已回归本人库存且带有新冷却期时间戳（`cooldown_until > rental.start_time`）时，自动将该资产切换为 `COOLDOWN`，即刻纠正平台订单状态延迟。

---

## 5. 四大交易平台 + Steam + 双行情源接入详细设计

### 5.1 平台凭证与同步能力矩阵

| 平台 / 数据源 | 接入主通道 | 凭证形式 | 凭证存储 | 兜底通道 | 可拉取核心数据 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **网易 BUFF** | 端侧安全 WebView | 网页登录态 `Cookie` | WebView 沙盒 + `SecureStore` | CSV 导入 / 手动录入 | 历史购买订单、出售订单、钱包可用余额 |
| **悠悠有品（UUYP）** | 端侧安全 WebView | `Authorization: Bearer Token` | `SecureStore` | 预留商户 `AppKey` / 手动录入 | 在租与历史租赁流水、买断记录、买卖订单、可用余额 + 待结算租金 + 冻结押金 |
| **C5GAME** | 伙伴平台 OpenAPI | `app-key` / OAuth2 `access_token` | `SecureStore` | 端侧安全 WebView 同步 | 账户资产余额（`/api/user/v1/asset`）、买卖订单（`/api/order/v1/buyer`）、租赁订单 |
| **ECOsteam** | 官方开放能力 API | `partnerId` + `RSA 私钥 (PEM)` | `SecureStore` | 端侧安全 WebView 同步 | 账户余额与在途资金、交易与发货订单 |
| **Steam 官方库存** | 公开库存 JSON / Web API | `SteamID64`（可选个人 API Key） | `platform_accounts` / `SecureStore` | 手动核对 | 当前在库饰品清单、精确 `assetid`、交易冷却解锁时间 `tradable_after` |
| **SteamDT（行情主源）** | 官方 OpenAPI | 个人开发者 `API_KEY`（Header） | `SecureStore` | 自动降级切换 CSQAQ | 全网饰品在 BUFF / 悠悠 / C5 / Steam 的实时在售底价、最高求购价 |
| **CSQAQ（行情备源）** | 官方开放平台 API | 个人开发者 `ApiToken` | `SecureStore` | 自动降级切换 SteamDT | 多平台实时在售底价、求购价、大盘指数与历史 K 线参考 |

### 5.2 端侧安全 WebView 同步桥（WebView Sync Bridge）工作流

```mermaid
sequenceDiagram
    actor User as 用户
    participant App as APP 同步控制器
    participant WV as 内置安全 WebView (官方域名)
    participant Platform as 交易平台服务端 (BUFF / 悠悠)
    participant Engine as 本地匹配与入库引擎 (SQLite)

    User->>App: 点击“同步悠悠有品 / BUFF”
    App->>WV: 打开官方登录页 (严格域名白名单校验)
    alt 本地会话有效
        WV-->>App: 检测到已登录态，展示“开始同步”按钮
    else 未登录或会话过期
        User->>WV: 用户自主完成手机号验证码 / 滑块登录 (APP 不截获密码)
        WV-->>App: 登录成功，就绪通知
    end
    User->>App: 主动点击“一键同步账单”
    App->>WV: 注入只读同步脚本 (传入上次增量游标 last_sync_time)
    loop 分页低频增量拉取 (间隔 800~1500ms 随机抖动)
        WV->>Platform: 同源携带自身登录态请求第 N 页订单 / 钱包余额 JSON
        Platform-->>WV: 返回原始 JSON 列表
        WV-->>App: postMessage 回传当前页脱敏业务 JSON
        App->>Engine: 清洗为统一 DTO -> 指纹匹配 -> UPSERT 幂等入库
    end
    App->>Engine: 更新 platform_accounts 钱包余额快照与同步游标
    Engine-->>User: 展示同步报告 (新增买单 / 租单 / 待确认模糊匹配项)
```

**关键防风控与幂等约束**：
- **增量游标截断**：首次初始化全量拉取历史订单；后续日常同步一旦遇到 `order_time <= last_sync_order_time` 且状态已终结的订单即立刻终止翻页。对于 10~20 件饰品规模，日常刷新往往仅发起 **1~2 次请求**，几乎零风控风险。
- **随机抖动节流**：多页翻页时强制串联执行，页间插入 `800ms ~ 1500ms` 随机延迟，严禁多线程并发轰炸接口。
- **幂等写入**：所有交易与租赁订单均以 `(platform, external_order_id)` 建唯一约束，重复同步仅刷新未终结订单的状态（如从 `ACTIVE` 更新为 `COMPLETED`），绝不产生重复记账。

### 5.3 行情接口抽象层（`IMarketPriceProvider`）设计

为确保 Phase 1 自用直连与 Phase 2 商业化云端缓存网关之间零重构切换，所有行情获取均通过统一接口解耦：

```typescript
export type ValuationPlatform = 'BUFF' | 'UUYP' | 'C5' | 'STEAM';

export interface PlatformPriceQuote {
  platform: ValuationPlatform;
  sellFloorCents: number | null; // 在售最低底价（分）
  buyBidCents: number | null;    // 最高求购价（分）
  updatedAt: number;             // Unix 秒级时间戳
}

export interface ItemMarketPrice {
  canonicalId: string;
  marketHashName: string;
  quotes: Record<ValuationPlatform, PlatformPriceQuote | undefined>;
  fetchedAt: number;
}

export interface IMarketPriceProvider {
  readonly providerName: 'STEAMDT' | 'CSQAQ' | 'CLOUD_GATEWAY';
  fetchBatchPrices(marketHashNames: string[]): Promise<ItemMarketPrice[]>;
  healthCheck(): Promise<boolean>;
}
```

- **本地 15 分钟缓存策略**：10~20 件持仓每次刷新只需按去重后的 `market_hash_name` 列表调用 **1 次批量查询**；结果写入 SQLite `price_snapshots` 表，15 分钟内重复打开首页直接命中本地缓存，用户下拉列表时触发强制实时刷新。
- **主备降级**：优先调用用户配置的主行情源（默认 `SteamDT`），若返回限流或超时则自动降级调用备用源（`CSQAQ`），并保留上一次有效价格快照并在 UI 上标注报价更新时间。

---

## 6. 本地 SQLite 数据库详细表结构设计（完整 DDL）

所有金额字段均采用 `INTEGER`（单位：**分 / cents**），所有时间戳均采用 `INTEGER`（**Unix 秒级时间戳 UTC**）。以下 8 张表（含行情快照与每日净值快照）可直接用于 Drizzle ORM Schema 定义与 SQLite 建表迁移：

```sql
-- 1. 饰品标准字典与跨平台 ID 映射表
CREATE TABLE IF NOT EXISTS item_dictionary (
    canonical_id      TEXT PRIMARY KEY,              -- 内部标准 ID (如 market_hash_name 的规范哈希或 slug)
    market_hash_name  TEXT NOT NULL UNIQUE,          -- Steam 英文标准名 (如 "AK-47 | Vulcan (Minimal Wear)")
    cn_name           TEXT NOT NULL,                 -- 中文全称 (如 "AK-47 | 火神 (略有磨损)")
    weapon_type       TEXT NOT NULL,                 -- 分类: KNIFE / GLOVES / RIFLE / PISTOL / OTHER
    exterior          TEXT,                          -- 外观: FN / MW / FT / WW / BS / NONE
    buff_goods_id     TEXT,                          -- 网易 BUFF goods_id
    uuyp_template_id  TEXT,                          -- 悠悠有品 template_id
    c5_item_id        TEXT,                          -- C5GAME item_id
    eco_item_id       TEXT,                          -- ECOsteam item_id
    icon_url          TEXT,                          -- 饰品缩略图 URL
    updated_at        INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_dict_buff_id ON item_dictionary(buff_goods_id);
CREATE INDEX IF NOT EXISTS idx_dict_uuyp_id ON item_dictionary(uuyp_template_id);

-- 2. 平台账号连接元数据与钱包现金快照表 (敏感凭据实体存 SecureStore)
CREATE TABLE IF NOT EXISTS platform_accounts (
    id                      TEXT PRIMARY KEY,        -- 如 'BUFF', 'UUYP', 'C5', 'ECO', 'STEAM'
    platform                TEXT NOT NULL UNIQUE,    -- 平台枚举
    auth_mode               TEXT NOT NULL,           -- 'WEBVIEW' | 'OPENAPI' | 'PUBLIC_ID'
    secure_cred_key         TEXT,                    -- 对应 expo-secure-store 的键名 (绝不存明文)
    display_account_name    TEXT,                    -- 展示用昵称 / SteamID64
    is_connected            INTEGER NOT NULL DEFAULT 0,
    available_balance_cents INTEGER NOT NULL DEFAULT 0, -- 可用现金余额 (分)
    frozen_balance_cents    INTEGER NOT NULL DEFAULT 0, -- 冻结资金 / 押金占用 (分)
    pending_rent_cents      INTEGER NOT NULL DEFAULT 0, -- 待结算在途租金 (分)
    last_sync_order_time    INTEGER NOT NULL DEFAULT 0, -- 增量同步游标 (Unix 秒)
    last_synced_at          INTEGER,
    updated_at              INTEGER NOT NULL
);

-- 3. "一物一档" 核心饰品持仓主表
CREATE TABLE IF NOT EXISTS assets (
    id                      TEXT PRIMARY KEY,        -- UUID v4
    canonical_id            TEXT NOT NULL REFERENCES item_dictionary(canonical_id),
    fingerprint_hash        TEXT,                    -- Tier 1 强指纹 SHA256 (无 seed 时可为空)
    paint_wear_raw          TEXT,                    -- 原始高精度磨损字符串 (保留 14~18 位小数)
    paint_wear              REAL,                    -- 磨损浮点索引值
    paint_seed              INTEGER,                 -- 图案模板编号 (0~1000)
    phase_tag               TEXT,                    -- 特殊款式标签 (如 "Phase 2", "Ruby", "Fade 99%")
    stickers_json           TEXT,                    -- 印花与挂件 JSON 数组
    current_steam_asset_id  TEXT,                    -- 最近一次在 Steam 库存捕获的 assetid (仅参考)
    status                  TEXT NOT NULL,           -- 'IN_INVENTORY' | 'LISTED' | 'RENTING' | 'COOLDOWN' | 'SETTLED'
    cost_source             TEXT NOT NULL,           -- 'SYNCED' | 'MANUAL' | 'UNLINKED'
    purchase_platform       TEXT,                    -- 'BUFF' | 'UUYP' | 'C5' | 'ECO' | 'STEAM' | 'OFFLINE'
    purchase_order_id       TEXT,                    -- 关联 trade_orders.id
    purchase_time           INTEGER NOT NULL,        -- 购入时间戳 (Unix 秒)
    purchase_cost_cents     INTEGER NOT NULL DEFAULT 0, -- 购入总实付成本 (含买入手续费，分)
    target_daily_rent_cents INTEGER,                 -- 目标日租金参考 (分)
    cooldown_until          INTEGER,                 -- 交易冷却保护结束时间戳 (Unix 秒)
    settled_type            TEXT,                    -- 'SOLD' | 'BOUGHT_OUT' | 'COMPENSATED' | NULL
    settled_time            INTEGER,                 -- 平仓完结时间戳 (Unix 秒)
    settled_net_cents       INTEGER,                 -- 平仓净回款金额 (扣除卖出手续费，分)
    notes                   TEXT,                    -- 用户自定义备注
    created_at              INTEGER NOT NULL,
    updated_at              INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_assets_fingerprint ON assets(fingerprint_hash) WHERE fingerprint_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_assets_canonical_status ON assets(canonical_id, status);

-- 4. 原始买卖与买断平仓订单流水表
CREATE TABLE IF NOT EXISTS trade_orders (
    id                  TEXT PRIMARY KEY,            -- UUID v4
    platform            TEXT NOT NULL,               -- 'BUFF' | 'UUYP' | 'C5' | 'ECO' | 'MANUAL'
    external_order_id   TEXT NOT NULL,               -- 平台原始订单号
    direction           TEXT NOT NULL,               -- 'BUY' | 'SELL' | 'BUYOUT'
    asset_id            TEXT REFERENCES assets(id),  -- 匹配绑定的资产卡 ID
    canonical_id        TEXT NOT NULL REFERENCES item_dictionary(canonical_id),
    match_confidence    TEXT NOT NULL DEFAULT 'EXACT', -- 'EXACT' | 'FUZZY_AUTO' | 'MANUAL' | 'PENDING_CONFIRM'
    gross_amount_cents  INTEGER NOT NULL,            -- 订单成交原价 (分)
    fee_cents           INTEGER NOT NULL DEFAULT 0,  -- 平台交易手续费 (分)
    net_amount_cents    INTEGER NOT NULL,            -- 实际支付或净回款金额 (分)
    trade_time          INTEGER NOT NULL,            -- 成交时间戳 (Unix 秒)
    raw_payload_json    TEXT,                        -- 原始脱敏报文，便于排查与重算
    created_at          INTEGER NOT NULL,
    UNIQUE(platform, external_order_id)
);

CREATE INDEX IF NOT EXISTS idx_trade_asset ON trade_orders(asset_id);
CREATE INDEX IF NOT EXISTS idx_trade_time ON trade_orders(trade_time);

-- 5. 租赁订单明细流水表
CREATE TABLE IF NOT EXISTS rental_orders (
    id                  TEXT PRIMARY KEY,            -- UUID v4
    platform            TEXT NOT NULL,               -- 'UUYP' | 'C5' | 'BUFF' | 'MANUAL'
    external_lease_id   TEXT NOT NULL,               -- 平台原始租单号
    asset_id            TEXT REFERENCES assets(id),  -- 绑定的资产卡 ID
    canonical_id        TEXT NOT NULL REFERENCES item_dictionary(canonical_id),
    match_confidence    TEXT NOT NULL DEFAULT 'EXACT', -- 'EXACT' | 'FUZZY_AUTO' | 'MANUAL' | 'PENDING_CONFIRM'
    status              TEXT NOT NULL,               -- 'ACTIVE' | 'RETURNING' | 'COMPLETED' | 'BOUGHT_OUT' | 'COMPENSATED'
    lease_days          INTEGER NOT NULL,            -- 实际计费租期天数 (含续租总天数)
    daily_rent_cents    INTEGER NOT NULL,            -- 日租金单价 (分)
    gross_rent_cents    INTEGER NOT NULL,            -- 累计毛租金 (分)
    platform_fee_cents  INTEGER NOT NULL DEFAULT 0,  -- 平台租赁服务费/抽成 (分)
    net_rent_cents      INTEGER NOT NULL,            -- 扣除服务费后到手净租金 (分)
    deposit_cents       INTEGER NOT NULL DEFAULT 0,  -- 租客押金 (分，用于买断/赔付核对)
    compensation_cents  INTEGER NOT NULL DEFAULT 0,  -- 额外赔偿收入 (如刮贴纸/逾期扣款，分)
    start_time          INTEGER NOT NULL,            -- 起租发货时间 (Unix 秒)
    expected_end_time   INTEGER NOT NULL,            -- 预计到期时间 (Unix 秒)
    actual_return_time  INTEGER,                     -- 实际归还/买断完结时间 (Unix 秒)
    cooldown_end_time   INTEGER,                     -- 该次归还后的冷却解锁时间 (Unix 秒)
    raw_payload_json    TEXT,
    created_at          INTEGER NOT NULL,
    updated_at          INTEGER NOT NULL,
    UNIQUE(platform, external_lease_id)
);

CREATE INDEX IF NOT EXISTS idx_rental_asset ON rental_orders(asset_id);
CREATE INDEX IF NOT EXISTS idx_rental_status ON rental_orders(status);
CREATE INDEX IF NOT EXISTS idx_rental_start_time ON rental_orders(start_time);

-- 6. 标准化现金流台账表 (驱动 XIRR 与月度现金流分析)
CREATE TABLE IF NOT EXISTS cashflow_ledger (
    id              TEXT PRIMARY KEY,                -- UUID v4
    flow_time       INTEGER NOT NULL,                -- 现金流实际发生时间戳 (Unix 秒)
    flow_type       TEXT NOT NULL,                   -- 'PURCHASE_OUT' | 'RENT_IN' | 'COMPENSATION_IN' | 'SELL_IN' | 'BUYOUT_IN' | 'WITHDRAW_FEE_OUT'
    amount_cents    INTEGER NOT NULL,                -- 带正负号金额 (分): 资金投入/流出为负，回笼/净收益为正
    asset_id        TEXT REFERENCES assets(id),
    ref_order_type  TEXT,                            -- 'TRADE' | 'RENTAL' | 'MANUAL'
    ref_order_id    TEXT,                            -- 来源订单 ID，确保幂等更新
    notes           TEXT,
    created_at      INTEGER NOT NULL,
    UNIQUE(ref_order_type, ref_order_id, flow_type)
);

CREATE INDEX IF NOT EXISTS idx_cashflow_time ON cashflow_ledger(flow_time);
CREATE INDEX IF NOT EXISTS idx_cashflow_asset ON cashflow_ledger(asset_id);

-- 7. 饰品实时行情缓存表
CREATE TABLE IF NOT EXISTS price_snapshots (
    canonical_id          TEXT PRIMARY KEY REFERENCES item_dictionary(canonical_id),
    primary_platform      TEXT NOT NULL DEFAULT 'BUFF', -- 当前选用的主估值基准平台
    sell_floor_cents      INTEGER NOT NULL DEFAULT 0,   -- 主平台在售最低底价 (分)
    buy_bid_cents         INTEGER NOT NULL DEFAULT 0,   -- 主平台最高求购价 (分)
    platform_prices_json  TEXT NOT NULL,                -- 各平台完整报价 JSON (BUFF/UUYP/C5/STEAM)
    provider_source       TEXT NOT NULL,                -- 'STEAMDT' | 'CSQAQ' | 'CLOUD_GATEWAY'
    fetched_at            INTEGER NOT NULL              -- 拉取时间戳 (Unix 秒，15 分钟缓存判定)
);

-- 8. 每日账户总净值历史快照表 (驱动首页净值走势折线图)
CREATE TABLE IF NOT EXISTS portfolio_daily_nav (
    snapshot_date           TEXT PRIMARY KEY,        -- YYYY-MM-DD (本地日期)
    cash_total_cents        INTEGER NOT NULL,        -- 四大平台现金总和 (可用 + 待结算，分)
    in_inventory_val_cents  INTEGER NOT NULL,        -- 在库与上架饰品底价总值 (分)
    renting_val_cents       INTEGER NOT NULL,        -- 在租饰品底价总值 (分)
    cooldown_val_cents      INTEGER NOT NULL,        -- 冷却期饰品底价总值 (分)
    total_cost_cents        INTEGER NOT NULL,        -- 当前活跃持仓累计投入本金 (分)
    cum_net_rent_cents      INTEGER NOT NULL,        -- 截至当日累计到手净租金 (分)
    nav_floor_cents         INTEGER NOT NULL,        -- 账面底价总净值 (分)
    nav_liquidation_cents   INTEGER NOT NULL,        -- 保守秒出清算净值 (分)
    created_at              INTEGER NOT NULL
);
```

---

## 7. 租赁财务与年化收益率指标计算引擎规范

### 7.1 费率参数与边界约定

- **可配置费率参数**（存本地配置表，支持用户按自身平台 VIP 等级自定义）：
  - 卖出交易手续费率 $f_{\text{sell}}$（默认 `2.5%`，如 BUFF / 悠悠常规出售费率）；
  - 提现手续费率 $f_{\text{withdraw}}$（默认 `1.0%`）；
  - 租赁服务费优先读取同步账单中真实的 `platform_fee_cents`，仅在手动估算时回退默认租赁抽成率。
- **样本期保护规则**：单品持有总天数 $D_{\text{hold}} < 7$ 天时，短期波动折算年化会产生极端放大失真，计算引擎返回 `isShortSample = true`，UI 仍可展示原始收益额，但对年化百分比标注“持有不足 7 天，仅供参考”。

### 7.2 双估值模式账户总净值（NAV）

设活跃未平仓饰品集合为 $\mathcal{A}_{\text{active}} = \{ a \in \text{assets} \mid a.\text{status} \neq \text{'SETTLED'} \}$，四大平台钱包合计现金为 $B_{\text{cash}} = \sum (\text{available\_balance} + \text{pending\_rent})$：

1. **账面在售底价总净值（Market Floor NAV）**：

$$
\text{NAV}_{\text{floor}} = B_{\text{cash}} + \sum_{a \in \mathcal{A}_{\text{active}}} P_{\text{floor}}(a)
$$

2. **保守求购秒出清算净值（Liquidation Net Value）**（衡量此刻立刻全部清仓变现并提现到银行卡的实际到手金额）：

$$
\text{NAV}_{\text{liq}} = B_{\text{cash}} \cdot (1 - f_{\text{withdraw}}) + \sum_{a \in \mathcal{A}_{\text{active}}} P_{\text{bid}}(a) \cdot (1 - f_{\text{sell}}) \cdot (1 - f_{\text{withdraw}})
$$

### 7.3 单品持有周期三段式拆解与真实出租率

对任意单品 $a$，其总持有天数 $D_{\text{hold}}$（活跃单品按 `now - purchase_time` 计算，已平仓单品按 `settled_time - purchase_time` 计算，精确到小数日）严格拆解为三个互斥区间：

$$
D_{\text{hold}} = D_{\text{renting}} + D_{\text{cooldown}} + D_{\text{idle}}
$$

- $D_{\text{renting}}$：历次租赁订单实际生息天数之和（进行中的租单计至当前时刻）；
- $D_{\text{cooldown}}$：购入首轮冷却期 + 历次归还触发的 7~8 天冷却保护期总天数（按实际冷却区间与持有期交集累加）；
- $D_{\text{idle}} = \max(0, D_{\text{hold}} - D_{\text{renting}} - D_{\text{cooldown}})$：可交易但尚未租出的真实空置等待天数。

由此得出直观反映周转效率的**真实生息出租率（Effective Occupancy Rate）**：

$$
\text{Occupancy Rate} = \frac{D_{\text{renting}}}{\max(D_{\text{hold}}, 1)} \times 100\%
$$

### 7.4 单品回本进度与预计回本剩余天数

设该单品累计到手净租金（含净补偿）为 $R_{\text{net}} = \sum (\text{net\_rent\_cents} + \text{compensation\_cents})$，购入成本为 $C_{\text{buy}}$：

$$
\text{Payback Ratio} = \frac{R_{\text{net}}}{C_{\text{buy}}} \times 100\%
$$

若 $R_{\text{net}} < C_{\text{buy}}$ 且日均净租金产出 $\bar{r}_{\text{day}} = R_{\text{net}} / \max(D_{\text{hold}}, 1) > 0$，则按真实周转效率（已隐含冷却期与空置率）推算距离“纯租金回本”还需天数：

$$
D_{\text{to\_payback}} = \left\lceil \frac{C_{\text{buy}} - R_{\text{net}}}{\bar{r}_{\text{day}}} \right\rceil
$$

### 7.5 纯租金真实到手年化（Realized Rental APR）

扣除平台抽成并可选计提提现损耗后，按包含冷却期与空置期在内的完整持有天数折算年化：

$$
\text{Realized Rental APR} = \frac{R_{\text{net}} \cdot (1 - f_{\text{withdraw\_opt}})}{C_{\text{buy}}} \times \frac{365}{\max(D_{\text{hold}}, 1)}
$$

> 注：参数 $f_{\text{withdraw\_opt}}$ 默认可由用户开关控制（开启“计提提现费”时取 $f_{\text{withdraw}}$，关闭时取 $0$）。

### 7.6 含本金涨跌综合总回报与综合年化（Comprehensive APR）

设单品当前市值（或已平仓净回款）为 $V_{\text{cur}}$，综合总盈亏为累计净租金加上本金浮盈/已实现差价：

$$
\text{Total PnL} = R_{\text{net}} + (V_{\text{cur}} - C_{\text{buy}})
$$

$$
\text{Comprehensive APR} = \frac{\text{Total PnL}}{C_{\text{buy}}} \times \frac{365}{\max(D_{\text{hold}}, 1)}
$$

### 7.7 账户整体资金池 XIRR（内部收益率）算法规范

由于玩家在不同日期分批买入不同价位的饰品、陆续收到租金并可能复投或提现，简单的加权平均年化无法反映资金的时间价值。系统基于 `cashflow_ledger` 计算账户整体金融标准 **XIRR**：

1. **现金流序列构建** $\{(C_i, t_i)\}_{i=0}^{N}$：
   - 历次购入饰品支出（`PURCHASE_OUT`）记为负现金流 $C_i < 0$；
   - 历次已结算到手净租金（`RENT_IN`）、赔偿（`COMPENSATION_IN`）、出售或买断回款（`SELL_IN` / `BUYOUT_IN`）记为正现金流 $C_i > 0$；
   - 在当前时刻 $t_{\text{now}}$ 追加一笔虚拟终端清算现金流 $C_N = +\text{TerminalValue}$（等于所有未平仓饰品当前估值 + 在途待结算租金，不含尚未投入买皮的闲置沉淀现金，或提供“含闲置现金总池 / 纯饰品投资组合”双口径切换）。
2. **目标方程**：求解年化收益率 $r$ 使净现值 $\text{NPV}(r) = 0$：

$$
f(r) = \sum_{i=0}^{N} \frac{C_i}{(1 + r)^{\frac{t_i - t_0}{365}}} = 0
$$

3. **稳健数值求解实现（`src/engine/xirr.ts`）**：
   - 校验现金流序列必须同时包含正、负现金流且时间跨度 $(t_N - t_0) \ge 1$ 天，否则返回 `null`；
   - **主算法**：Newton-Raphson 牛顿迭代法，初值 $r_0 = 0.15$，利用解析导数 $f'(r) = -\sum_{i=0}^{N} \frac{\Delta_i C_i}{(1+r)^{\Delta_i + 1}}$（其中 $\Delta_i = \frac{t_i - t_0}{365}$）迭代更新，最大迭代 `100` 次，收敛容差 $|f(r)| < 10^{-7}$ 且 $|\Delta r| < 10^{-7}$；
   - **安全兜底**：当牛顿迭代出现 $1 + r \le 0$ 越界、导数接近零退化或 100 步未收敛时，自动回退至区间 `[-0.99, 10.0]`（即年化 `-99%` 到 `+1000%`）的分段扫描 + **二分法（Bisection Fallback）**，确保客户端在任何极端暴涨暴跌现金流下 100% 稳定收敛、绝不返回 `NaN` 或死循环。

### 7.8 特殊业务场景财务处理规则

| 业务事件 | 状态变更 | 现金流台账与收益归属处理 |
| :--- | :--- | :--- |
| **租客买断（过户）** | `RENTING` → `SETTLED` (`BOUGHT_OUT`) | 买断前已产生的净租金计入 `RENT_IN`；买断结算到手款记入 `settled_net_cents` 与 `BUYOUT_IN`，与原始 `purchase_cost_cents` 相减得出已实现本金差价盈亏。 |
| **刮贴纸 / 逾期局部赔付** | 保持原流转状态（饰品已归还） | 平台赔付款记入 `rental_orders.compensation_cents` 及 `cashflow_ledger (COMPENSATION_IN)`，直接增厚该单品累计收益、加速回本进度，不改变持仓所有权。 |
| **租客违约丢件全额赔付** | `RENTING` → `SETTLED` (`COMPENSATED`) | 全额押金赔付到账款记入 `settled_net_cents` 与 `BUYOUT_IN`，该资产卡平仓归档，退出当前活跃总市值统计。 |

---

## 8. APP 页面信息架构与核心交互规划

APP 采用简洁高密度的金融看板风格（支持深色模式默认开启，契合游戏与行情软件直觉），包含 **4 个底部一级 Tab** 与 **2 个核心二级/模态页**：

### 8.1 一级页面规划

1. **Tab 1 — 资产总览（Dashboard）**
   - **顶部净值大卡**：醒目展示总资产净值，右上角提供 `底价估值` / `秒出净值` 一键切换胶囊；下方并排展示“累计投入本金”、“本金浮盈亏”、“累计已收净租金”与“总综合盈亏”。
   - **四维资产结构分布条**：横向堆叠比例条 + 精确金额，直观拆解 `平台现金（可用+待结算）` / `在库及上架市值` / `在租中市值` / `冷却期市值`。
   - **总净值走势曲线**：基于 `portfolio_daily_nav` 绘制 7日 / 30日 / 全部 周期净值与累计成本双折线对比图。
   - **今日待办提醒卡**：自动汇总“今天冷却解锁可重新上架的饰品”、“24 小时内租期到期的饰品”以及“尚未补录成本的孤儿卡片”。

2. **Tab 2 — 饰品持仓（Assets / 一物一档）**
   - **状态筛选胶囊**：`全部活跃` / `在租中` / `冷却中` / `在库待租` / `已平仓`。
   - **多维排序器**：支持按 `真实年化降序`、`回本进度降序`、`本金浮盈亏`、`当前市值` 一键排序。
   - **单品资产卡片（AssetCard）**：左侧展示饰品缩略图 + 磨损值/款式徽章（如 `0.1523 · P2`）；右上角显示实时状态徽章与倒计时（如 `在租 · 剩 3 天` 或 `冷却 · 剩 18h`）；主体展示购入价 → 现价（红涨绿跌/绿涨红跌可切换）、**真实年化百分比**、累计净租金以及底部直观的**回本进度条**。

3. **Tab 3 — 收益分析（Analytics）**
   - **账户核心三率大卡**：并列呈现 `账户整体 XIRR`、`纯租金真实到手年化`、`含涨跌综合年化`（点击问号浮层可查看直观公式与当前样本周期说明）。
   - **月度净租金柱状图 & 收益日历**：按月统计实际到手净租金趋势、月均出租率与租单笔数。
   - **持仓红黑榜（调仓换皮决策助手）**：
     - **高息神品榜 Top 3**：筛选真实年化最高、出租率最高的明星单品；
     - **低效预警榜 Top 3**：高亮连续空置超 10 天、或本金跌幅远超租金收益的拖油瓶单品，辅助“包租公”及时调价或换仓。

4. **Tab 4 — 同步与设置（Sync & Settings）**
   - **四大平台连接状态卡片（BUFF / 悠悠有品 / C5 / ECO）**：展示连接状态指示灯、上次同步时间、当前平台钱包余额快照、一键“去同步”按钮；若存在 Tier 2 模糊匹配项，顶部弹出红点入口引导一键点选确认。
   - **Steam 与行情源配置**：填写 `SteamID64`、配置 `SteamDT` / `CSQAQ` 个人 API Key 与主估值基准平台（BUFF 或悠悠）。
   - **费率与数据管理**：自定义卖出手续费率、提现费率；提供 **本地数据库一键导出/导入备份**（全量 JSON 备份 + 标准 Excel/CSV 账单导出）。

### 8.2 核心二级与模态页

- **单品全生命周期详情页（`/asset/[id]`）**：
  - 顶部饰品完整档案（全平台最新比价：BUFF / 悠悠 / C5 一目了然）；
  - 持有周期三段式分布条（直观呈现生息天数 vs 冷却天数 vs 空置天数占比）；
  - 垂直时间轴（Timeline）：按时间倒序串联“购入记录 → 历次出租与归还记录（含单笔租期、到手租金、抽成） → 当前状态”；
  - 支持 10 秒快捷编辑购入成本、购入日期与备注。
- **端侧安全 WebView 同步模态窗（`/sync-webview/[platform]`）**：
  - 顶部状态栏明确显示当前官方域名与“本地只读同步，凭证不离本机”安全提示；
  - 底部悬浮“开始增量同步 / 全量历史同步”操作条与实时进度提示（例如 `正在读取第 2 页历史租单... 已解析 24 条`）。

---

## 9. 安全合规设计与 Phase 2 商业化演进清单

### 9.1 端侧安全与合规红线

1. **严格只读，绝不代操作交易**：WebView 注入脚本仅允许调用**查询类只读接口**（历史订单、在租列表、钱包余额），严禁包含任何上架、改价、确认报价、发起购买或提现的写操作逻辑——从根源杜绝因代码 Bug 导致的资产损失及平台反自动化交易封号风控。
2. **域名白名单隔离**：每个平台同步 WebView 严格锁定在对应的官方域名白名单内（如 `buff.163.com`、`youpin898.com`、`c5game.com`、`ecosteam.cn`），拦截非白名单跨域脚本注入与外部跳转。
3. **凭据硬件级隔离**：API Key、Bearer Token 与 ECO RSA 私钥全部存入 `expo-secure-store`，严禁输出到控制台日志、崩溃上报或明文 JSON 导出备份中（导出备份默认自动剥离 `secure_cred_key` 与敏感凭据）。

### 9.2 Phase 1（自用）→ Phase 2（商业化）平滑改造对照表

| 模块 | Phase 1（个人自用 MVP） | Phase 2（面向大众商业化升级） | 改造代价评估 |
| :--- | :--- | :--- | :--- |
| **端侧账本、指纹匹配、状态机、财务/XIRR 引擎** | 本地运行 | **100% 原样复用** | 零改造 |
| **四平台同步器** | 端侧 WebView + 开放 API | **100% 原样复用**（主打“凭证不上传”卖点，可增加云端热下发页面解析规则 JSON 应对平台前端小改版） | 极低（可选加规则热更新） |
| **行情数据源** | 个人 Key 直连 SteamDT / CSQAQ | 部署轻量 Node.js 云端行情缓存服务（Redis 每 5~10 分钟刷新全网饰品底价），客户端切换 `CloudCachedPriceProvider` | 极低（替换 1 个 Provider 实现） |
| **用户系统与云备份** | 无需登录，本地手动导出备份 | 增加手机号/微信登录 + 端到端加密（用户本地派生密钥加密 SQLite 增量快照）云同步 | 中等（纯增量新模块） |
| **双端发布与推送** | Android 自用 APK | 同一套 Expo 代码编译 iOS App Store + Android；增加云端定时提醒推送（租期到期、7 天冷却结束自动通知） | 中等（配置签名与推送通道） |
| **商业变现模型** | 免费自用 | **免费引流 + Pro 订阅制（约 ¥9.9~15/月）**：免费版限管理 5 件饰品与基础总览；Pro 会员解锁无限单品、完整 XIRR 与红黑榜、跨平台租金比价、到期/冷却推送与加密云备份 | 清晰可持续 |

---

## 10. MVP 开发里程碑计划（Milestones M1 ~ M4）

按“先跑通核心账本与算准年化，再逐一打通外部数据源”的稳健节奏分 4 个里程碑推进：

- **Milestone 1（基础底座、本地账本与财务引擎）**
  - 初始化 `React Native + Expo + TypeScript + NativeWind` 工程骨架；
  - 完成 Drizzle ORM 8 张核心表 Schema、版本化 Migration 与本地种子字典导入；
  - 实现并编写完整单元测试覆盖：`fingerprint.ts`（磨损归一化与指纹）、`matcher.ts`（三级匹配逻辑）、`stateMachine.ts`（五态防双计）、`finance.ts`（双估值 NAV / APR / 回本）与 `xirr.ts`（含边界条件与二分兜底）；
  - 搭好 4 个一级 Tab 与单品详情页 UI，支持手动录入/模拟数据完整闭环体验。
- **Milestone 2（实时行情双引擎与 Steam 库存打通）**
  - 导入 `ModestSerhat/cs2-marketplace-ids` 跨平台映射字典；
  - 实现 `SteamDT` 与 `CSQAQ` 实时行情适配器及 15 分钟本地缓存、主备自动降级；
  - 打通 Steam 公开库存拉取，自动识别当前在库饰品与 7~8 天冷却保护截止时间 `cooldown_until`，每日自动记录 `portfolio_daily_nav` 净值快照。
- **Milestone 3（悠悠有品 + 网易 BUFF 端侧 WebView 同步闭环）**
  - 实现端侧安全 WebView 同步桥组件与只读节流拉取机制；
  - 完成 **网易 BUFF**（历史买单成本 + 钱包余额）与 **悠悠有品**（在租/历史租单 + 买断单 + 可用/待结算余额）适配器；
  - 跑通“BUFF 历史买单 + 悠悠历史租单”自动指纹跨平台关联与模糊匹配确认弹窗，真机验证用户 10~20 件真实持仓对账准确率。
- **Milestone 4（C5 + ECO 双轨接入、备份与 Android APK 打包）**
  - 实现 **ECOsteam**（`PartnerId + RSA 私钥` 签名直连 + WebView 兜底）与 **C5GAME**（`app-key` OpenAPI + WebView 兜底）适配器；
  - 实现本地全量 JSON 加密备份/恢复与 Excel/CSV 账单导出；
  - 完成 Android 真机打包（APK），交付首个完整可用的自用版本并开启真实日常记账验证。
