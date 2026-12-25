# Virent

[English](./README.md) | **简体中文**

面向 CS2 饰品租赁与持仓玩家的 **Local-First（端侧隐私优先）** 移动端资产账本与真实年化分析应用。

- **新手快速上手**：[用户使用手册（docs/USER_GUIDE.zh-CN.md）](./docs/USER_GUIDE.zh-CN.md)
- **安全承诺与代码自审**：[安全与隐私白皮书（SECURITY.zh-CN.md）](./SECURITY.zh-CN.md)
- **开发者架构指南**：[架构文档（docs/ARCHITECTURE.zh-CN.md）](./docs/ARCHITECTURE.zh-CN.md)

---

## 3 分钟快速开始（普通用户）

1. **安装应用**：前往 GitHub Releases 下载并安装最新的 `Virent v1.0.0` Android APK。
2. **体验并清空演示数据**：首次打开可浏览内置演示账本，准备记账时在 **设置 → 数据维护** 中清空本地账本（不会退出已登录的平台网页账号）。
3. **同步四大平台订单**：在 **同步** 页点击 **添加账户**，通过内置只读 WebView 登录 **网易 BUFF / 悠悠有品 / C5GAME / ECOSteam**，点击 **一键同步全部** 写入本地账本。
4. **（可选）接入行情与库存**：在 **设置 → 账号与行情源** 填入自备 `SteamDT` / `CSQAQ` API Key 拉取实时底价、秒出价与真实历史 K 线；填入 17 位 `SteamID64` 校准交易冷却期。
5. **做好加密备份**：前往 **设置 → 数据与备份** 导出 `.cszbackup.json` 加密备份文件并妥善保存密码。

完整操作说明与常见问题见 [docs/USER_GUIDE.zh-CN.md](./docs/USER_GUIDE.zh-CN.md)。

---

## 安全与隐私承诺

我们理解 CS2 饰品玩家的账号与资产高度敏感。Virent v1.0 在架构层面直接消除了“交出密码 / 上传账本”的风险：

| 承诺 | 具体实现 | 可审计源码 |
| :--- | :--- | :--- |
| **零业务后端** | 开源 v1.0 默认启用 `NoopCloudService`，账本与持仓绝不离开本机 SQLite | [noopCloudService.ts](./src/services/cloud/noopCloudService.ts) |
| **凭证硬件加密** | `SteamDT` / `CSQAQ` Key 仅存入 Android Keystore / iOS Keychain，绝不进 SQLite 或备份 | [vault.ts](./src/infra/security/vault.ts) |
| **官方域名白名单 + 只读采集** | WebView 仅在四大平台官方域名下被动监听 JSON 响应，严禁任何自动交易、改价或提现 | [registry.ts](./src/adapters/platforms/registry.ts)、[webviewBridge.ts](./src/adapters/platforms/webviewBridge.ts) |
| **备份离线强加密 + 强制脱敏** | `PBKDF2-HMAC-SHA256` + `SHA256-CTR` + `HMAC-SHA256`（Encrypt-then-MAC），强制置空 `secureCredKey` | [backupCrypto.ts](./src/engine/backupCrypto.ts)、[backupService.ts](./src/engine/backupService.ts) |
| **生产环境零日志外传** | 诊断日志自动脱敏敏感键，且远程调试通道与 `console.*` 严格限定在 `__DEV__` 构建 | [diagLogger.ts](./src/utils/diagLogger.ts) |

完整出站网络域名表、数据存储边界与五分钟代码自审清单见 [SECURITY.zh-CN.md](./SECURITY.zh-CN.md)。

---

## 核心特性（v1.0.0 Local-First）

- **跨平台只读同步（零 OpenAPI 密钥）**：内置安全 WebView 一键同步 **网易 BUFF / 悠悠有品 / C5GAME / ECOSteam** 买单、卖单、租单与钱包总资产，同平台多账号通过独立 WebView Profile 隔离登录态。
- **Steam 多账号库存与冷却核对**：扫描公开库存并自动识别 7~8 天交易冷却期；默认仅校准已购入持仓，避免无关掉落物污染账本。
- **双行情源报价与真实历史 K 线**：接入 **SteamDT / CSQAQ**（主备降级、自动过滤高于在售价的异常求购、严格排除 Steam 官方市场报价），拉取真实日 K 线构建 `1W / 1M / 3M / YTD / 1Y / MAX` 账户总净值曲线（含长按十字准星查点）与持仓周期涨跌榜。
- **极简总览与可自定义模块**：采用贴合背景的无缝视觉设计，v1.0 提供「账户总净值」与「持仓周期涨跌」两个平级核心模块，支持自由删减、排序与重新添加。
- **资产性质分类与印花成本**：支持按「租赁 / 增值 / 自用」分类管理持仓（自用可移出账本）；支持将印花/挂件绑定至枪皮并迁移成本，自动隔离防双计。
- **单向幂等对账与回收站**：三级指纹匹配引擎 + 五态防双计状态机（`IN_INVENTORY` / `LISTED` / `RENTING` / `COOLDOWN` / `SETTLED`），租单永不自动新建持仓档案，配合待确认队列、回收站与 C5 平台抽成/转租奖励分离。
- **金融级真实财务指标**：
  - `FLOOR`（底价市值）与 `LIQUIDATION`（扣卖出与提现费秒出净值）双口径总净值；
  - 完整计入冷却与空置期的**纯租金真实年化（Realized APR）**、**综合年化**、回本进度与**股票式同款持仓合并**；
  - 基于 `cashflow_ledger` 的账户级 **XIRR** 内部收益率与 6 项不变量账本一致性体检；
  - **中英文全量双语界面**（系统文案、业务错误与饰品名本地化）。
- **加密备份与导出**：带实时进度条的端侧加密备份（`.cszbackup.json`，向后兼容旧格式）与恢复、UTF-8 BOM CSV 账单导出。
- **Android 原生桌面小组件**：内置 `Virent · NAV`（总净值与走势）与纯原生可上下滑动的 `Virent · Holdings`（近 30 天真实涨跌）。

---

## 项目目录结构

```text
Virent/
├── src/
│   ├── app/              Expo Router 页面与路由（总览/持仓/订单/同步/设置/WebView/单品档案）
│   ├── components/       业务 UI 组件（含 settings/ dashboard/ charts/ manual-order/ 等拆分目录）
│   ├── stores/           Zustand 状态层与派生视图（slices/ 分片管理）
│   ├── engine/           纯函数核心引擎（匹配、状态机、财务、XIRR、历史曲线、加密备份、体检）
│   ├── adapters/         业务数据源适配器（platforms/ steam/ market/ ocr/）
│   ├── db/               SQLite Schema（10 张表）、迁移与 9+1 个领域仓储
│   ├── infra/            无业务语义基础设施（硬件安全 vault/、通用 sha256/、vlmClient/）
│   ├── services/cloud/   Open Core v2.0 云端插件边界（默认 NoopCloudService）
│   ├── widgets/          Android 桌面小组件数据快照与 React Native 小组件
│   ├── i18n/             中英文全量国际化词条与错误本地化
│   ├── hooks/            通用与 WebView 辅助 Hooks
│   ├── theme/            极简深色主题设计 Token
│   ├── types/            领域模型与共享类型
│   └── utils/            日期、导出、提醒、版本与脱敏诊断日志工具
├── modules/
│   ├── virent-holdings-widget/   Android 原生可滚动持仓桌面小组件模块
│   └── virent-webview-profile/   Android 多 WebView Profile 隔离原生模块
├── plugins/              Expo Config Plugins（原生小组件与多 Profile 补丁）
├── assets/               应用图标与自适应图标资源
├── docs/                 中英双语使用手册、架构文档、Valve 目录说明与技术设计文档
├── scripts/              开发与构建辅助脚本
├── SECURITY.md           安全与隐私白皮书（英文主版）
├── SECURITY.zh-CN.md     安全与隐私白皮书（简体中文）
├── app.json              通用应用元数据与原生配置
├── app.config.js         动态注入环境变量（OWNER / EAS_PROJECT_ID / OTA URL）
└── LICENSE               AGPL-3.0-only 开源协议
```

---

## 开发者快速开始

### 1. 环境校验与单元测试

```bash
npm install
npm run typecheck
npm run lint
npm test
```

### 2. 本地启动开发

```bash
npx expo start
# Android 真机 USB 调试
npm run android
# Web 预览
npm run web
```

### 3. 自托管 EAS 构建与 OTA 热更新（可选）

公开仓库中的 `app.json` 已移除个人 EAS `owner`、`projectId` 与 `updates.url`，由 [`app.config.js`](./app.config.js) 从环境变量或本地 `.env.local` 动态读取：

```bash
cp .env.example .env.local
# 编辑 .env.local 填入你自己的 EXPO_OWNER 与 EAS_PROJECT_ID
npx eas-cli@latest login
npm run build:apk   # preview 调试包
npm run build:prod  # production 正式 Release APK
```

> **标识说明**：为保持既有 EAS 项目绑定与 Android APK 覆盖升级签名连续性，[`app.json`](./app.json) 暂保留 `"slug": "cs-investment"` 与 `"android.package": "com.csinvestment.app"`；[`package.json`](./package.json) 包名已更新为 `"virent"`。

---

## 文档索引

### 简体中文
- [docs/USER_GUIDE.zh-CN.md](./docs/USER_GUIDE.zh-CN.md)：普通用户完整操作手册与常见问题
- [SECURITY.zh-CN.md](./SECURITY.zh-CN.md)：安全承诺、出站域名白名单、加密边界与五分钟代码自审指南
- [docs/ARCHITECTURE.zh-CN.md](./docs/ARCHITECTURE.zh-CN.md)：按数据流分层的架构演进说明（`infra`、`adapters`、`engine`、`db`、`stores`、`components`、`modules`、`services/cloud`）
- [docs/valve-catalog.zh-CN.md](./docs/valve-catalog.zh-CN.md)：Valve 内置饰品目录与本地构建说明
- [docs/TECHNICAL_DESIGN.md](./docs/TECHNICAL_DESIGN.md)：原始领域模型、数据库表结构与财务公式设计归档

### English
- [README.md](./README.md) · [docs/USER_GUIDE.md](./docs/USER_GUIDE.md) · [SECURITY.md](./SECURITY.md) · [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) · [docs/valve-catalog.md](./docs/valve-catalog.md)

---

## Open Core 路线图

| 版本 | 定位 | 授权 | 实现边界 |
| :--- | :--- | :--- | :--- |
| **v1.0** | 端侧闭环账本（持仓、对账、真实 K 线、年化、XIRR、加密备份、原生小组件） | `AGPL-3.0-only` 开源 | 本仓库全部代码，默认使用 `NoopCloudService` |
| **v2.0** | 可选云端能力（全市场租金榜、流动性洞察、加密云同步） | 商业插件 / SaaS | 通过 [src/services/cloud/](./src/services/cloud/) 的 `registerCloudService()` 注入 |

---

## License

Copyright (c) 2026 Virent Contributors.

Licensed under the **GNU Affero General Public License v3.0 only (`AGPL-3.0-only`)**. See [LICENSE](./LICENSE) for the full text.
