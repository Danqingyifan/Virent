# Virent

[English](./README.md) | **简体中文**

面向 CS2 饰品租赁与持仓玩家的 **Local-First（端侧隐私优先）** 移动端资产账本与真实收益分析应用。

所有交易与租赁记录、SQLite 数据库与凭据均严格保存在你的手机本地 —— 零业务后端服务器、零凭证上传、严格只读 WebView 同步，并内置完全离线的端侧订单截图 OCR。采用 **AGPL-3.0-only** 协议开源。

- **新手快速上手**：[用户使用手册（docs/USER_GUIDE.zh-CN.md）](./docs/USER_GUIDE.zh-CN.md)
- **安全承诺与代码自审**：[安全与隐私白皮书（SECURITY.zh-CN.md）](./SECURITY.zh-CN.md)
- **开发者架构指南**：[架构文档（docs/ARCHITECTURE.zh-CN.md）](./docs/ARCHITECTURE.zh-CN.md)

---

## 界面预览

<table>
  <tr>
    <td align="center"><img src="./docs/screenshots/01-overview.jpg" width="170" alt="总览与净值走势曲线" /><br /><sub><b>总览与净值曲线</b></sub></td>
    <td align="center"><img src="./docs/screenshots/02-holdings.jpg" width="170" alt="持仓网格与同款堆叠" /><br /><sub><b>持仓网格与双池</b></sub></td>
    <td align="center"><img src="./docs/screenshots/03-asset-detail.jpg" width="170" alt="单品 K 线与买入成本线" /><br /><sub><b>单品 K 线与成本线</b></sub></td>
    <td align="center"><img src="./docs/screenshots/04-ocr-import.jpg" width="170" alt="端侧离线 OCR 截图导入" /><br /><sub><b>离线 OCR 识图导入</b></sub></td>
    <td align="center"><img src="./docs/screenshots/05-widgets.jpg" width="170" alt="Android 原生桌面小组件" /><br /><sub><b>桌面原生小组件</b></sub></td>
  </tr>
</table>

---

## 3 分钟快速开始（普通用户）

1. **安装应用**：前往 [GitHub Releases](https://github.com/Danqingyifan/Virent/releases) 下载并安装最新的正式版 Android APK（`Virent v1.6.0`）。
2. **体验并清空演示数据**：首次打开即可体验内置全功能演示账本（含 1 年历史 K 线、今日 `1D` 分时曲线、租赁/增值双池、同款堆叠下钻、贴纸成本、C5 转租与提现记录）。准备记账时前往 **设置 → 账本健康与回收站（Health & Recycle Bin）** 清空本地账本（不会退出已登录的平台网页账号）。
3. **同步订单（网页同步 / 离线截图识图）**：
   - **网页端只读同步**：在 **同步（Sync）** 页添加 **网易 BUFF / 悠悠有品 / C5GAME / ECOSteam** 账户，内置浏览器登录后点击 **一键同步全部** 幂等入库。
   - **订单截图识别导入**：在 **同步 → 识图导入订单** 直接选取单张或滚动长截图，内置离线 ML Kit OCR 自动识别四大平台买/卖/租单（无需联网、无需 Google 服务），也可按需切换自备 **AI Vision（云端 API / 本地电脑）**。
4. **（可选）接入行情与库存**：在 **设置 → 账号与接口（Accounts & APIs）** 填入自备 `SteamDT` / `CSQAQ` API Key，即可自动静默更新实时底价、`1D` 分时点与真实日/周历史 K 线；填入 17 位 `SteamID64` 校准 7~8 天交易冷却期。
5. **做好备份与导出**：前往 **设置 → 备份与导出（Backup & Export）** 导出端侧加密备份 `.cszbackup.json`、原生多工作表 **Excel（`.xlsx`）** 或 UTF-8 BOM **CSV（`.csv`）**。

完整操作说明与常见问题见 [docs/USER_GUIDE.zh-CN.md](./docs/USER_GUIDE.zh-CN.md)。

---

## 安全与隐私承诺

我们理解 CS2 饰品玩家的账号与资产高度敏感。Virent v1.x 在架构层面直接消除了“交出密码 / 上传账本”的风险：

| 承诺 | 具体实现 | 可审计源码 |
| :--- | :--- | :--- |
| **零业务后端** | 纯端侧 Local-First SQLite 架构，账本与持仓绝不离开你的设备 | [schema.ts](./src/db/schema.ts) |
| **凭证硬件加密** | `SteamDT`、`CSQAQ` 及可选 AI Vision Key 仅存入 Android Keystore / iOS Keychain，绝不进 SQLite 或备份 | [vault.ts](./src/infra/security/vault.ts) |
| **官方域名白名单 + 只读采集** | 声明式 `PLATFORM_REGISTRY` 强制官方域名校验与被动只读 JSON 捕获，严禁任何自动交易、改价或提现 | [registry.ts](./src/adapters/platforms/registry.ts)、[webviewBridge.ts](./src/adapters/platforms/webviewBridge.ts) |
| **端侧离线 OCR** | 默认识图引擎调用内置 `com.google.mlkit:text-recognition-chinese`，100% 本地运行、零联网、不依赖 GMS | [VirentOcrModule.kt](./modules/virent-ocr/android/src/main/java/com/virent/ocr/VirentOcrModule.kt) |
| **备份离线强加密 + 强制脱敏** | `PBKDF2-HMAC-SHA256` + `SHA256-CTR` + `HMAC-SHA256`（Encrypt-then-MAC），强制置空 `secureCredKey` | [backupCrypto.ts](./src/engine/backupCrypto.ts)、[backupService.ts](./src/engine/backupService.ts) |
| **生产环境零日志外传** | 诊断日志自动脱敏敏感键，且远程调试通道与 `console.*` 严格限定在 `__DEV__` 构建 | [diagLogger.ts](./src/utils/diagLogger.ts) |

完整出站网络域名表、数据存储边界与五分钟代码自审清单见 [SECURITY.zh-CN.md](./SECURITY.zh-CN.md)。

---

## 核心特性（v1.6 Local-First）

- **跨平台只读网页同步（零 OpenAPI 密钥）**：内置安全 WebView 一键同步 **网易 BUFF / 悠悠有品 / C5GAME / ECOSteam** 买单、卖单、租单与钱包余额；所有平台规则统一收口在声明式 `PLATFORM_REGISTRY`，Android 端通过独立 WebView Profile 隔离同平台多账号登录态。
- **端侧离线 OCR + 可选通用 AI Vision 识图导入**：内置 `modules/virent-ocr`（Google ML Kit 中英文离线模型），支持长截屏自动分段与去重，自动识别四大平台及买/卖/租订单类型；同时支持切换无厂商锁定的通用 **AI Vision**（自定义 Cloud API 或局域网 Local PC）。
- **Stock Events 风格单品详情页与 K 线**：简洁重构的单品档案页，提供 `1D / 1W / 1M / 3M / YTD / 1Y / MAX` 交互走势图、**买入成本虚线标注**、`1W Range` / `1Y Range` 价格区间条、印花成本拆分与完整租售流水。
- **`1D` 单日分时走势与全自动静默同步**：新增 `item_intraday_prices` 表绘制今日 `00:00 → 当前` 走势，联动 SteamDT 日 K + 周 K 长期历史与 CSQAQ 降级备源，前台按 TTL 自动静默刷新，并严格隔离「市场行情视角」与「个人持仓视角」。
- **CNY / USD 双币种展示与全量双语界面**：支持一键切换人民币（`¥`）与美元（`$`）汇率折算展示（底层账本仍保持精确人民币整数分）；UI、错误提示与饰品名全量覆盖中英双语。
- **Steam 多账号公开库存与冷却核对**：扫描公开库存并自动提取 7~8 天交易冷却期；默认仅校准账本已有持仓，避免无关掉落物污染账本。
- **租赁 / 增值双池管理、印花迁移与丝滑拖拽多选**：按「租赁 / 增值 / 自用」分类管理持仓；支持将印花/挂件绑定至枪皮并迁移成本；支持股票式同款持仓合并（`×N` 卡片 + 逐件明细下钻）、按 **当前市值 / 总收益率（ROI）/ 综合年化 / 租赁年化 / 回本进度** 排序，以及无回弹平滑拖拽多选。
- **金融级财务指标与账本一致性体检**：
  - 统一采用主估值平台最低在售**底价（Floor）**估值，严格排除 Steam 官方市场失真价格；
  - 完整计入冷却与空置期的 **ROI**、**纯租金真实年化（Realized APR）**、**综合年化** 与回本进度；
  - 基于 `cashflow_ledger` 的账户级 **XIRR**、提现记录与费率扣减，以及 6 项不变量一致性体检。
- **加密备份、原生 Excel（`.xlsx`）与 CSV 导出**：带进度条的 `.cszbackup.json` 加密备份/恢复、零依赖原生三表 **Excel（`.xlsx`）**（持仓明细 / 现金流台账 / 资产总览）及 UTF-8 BOM CSV 导出。
- **浅色 / 深色 / 跟随系统外观主题**：全站页面、弹窗、K 线走势图与设置页全面支持双语义色板（默认 **跟随系统**，可在 **设置 → 外观主题** 随时切换），接入 `expo-system-ui`（`"userInterfaceStyle": "automatic"`）实现冷启动无闪烁、系统弹窗与状态栏同步变色。
- **Android 原生桌面小组件**：曲线贴边对齐且与 App 所选时间周期（`1D`~`MAX`）联动的 `Virent · NAV` 小组件，以及原生可上下滑动的 `Virent · Holdings` 小组件，均已支持跟随 App 切换浅色 / 深色外观。

---

## 项目目录结构

```text
Virent/
├── src/
│   ├── app/              Expo Router 页面与路由（总览/持仓/订单/同步/设置/WebView/识图导入/单品档案）
│   ├── components/       业务 UI 组件（settings/ dashboard/ charts/ asset/ assets/ ocr/ orders/ manual-order/ sync/）
│   ├── stores/           Zustand 状态层与派生视图（slices/ 分片管理）
│   ├── engine/           纯函数核心引擎（匹配、状态机、财务、XIRR、历史与单日曲线、加密备份、体检）
│   ├── adapters/         业务数据源适配器（platforms/ steam/ market/ ocr/）
│   ├── db/               SQLite Schema（11 张表）、迁移、全功能演示账本与领域无环仓储
│   ├── infra/            无业务语义基础设施（硬件安全 vault/、通用 sha256/、通用 vlmClient/）
│   ├── widgets/          Android 桌面小组件数据快照与 React Native NAV 小组件
│   ├── i18n/             中英文全量国际化词条、饰品名与错误本地化
│   ├── hooks/            拖拽多选、返回键与 WebView 同步辅助 Hooks
│   ├── theme/            浅色 / 深色 / 跟随系统 ThemeProvider、偏好持久化与双语义色板 Token
│   ├── types/            领域模型与共享类型
│   └── utils/            零依赖 OOXML .xlsx 导出、文件分享、本地提醒、版本与脱敏日志工具
├── modules/
│   ├── virent-ocr/               内置离线 Google ML Kit 中英文 OCR 原生 Android 模块
│   ├── virent-holdings-widget/   Android 原生可滚动持仓桌面小组件模块
│   └── virent-webview-profile/   Android 多 WebView Profile 隔离原生模块
├── plugins/              Expo Config Plugins（原生小组件与多 Profile 补丁）
├── assets/               应用图标、自适应图标与内置离线 Valve 饰品目录
├── docs/                 中英双语使用手册、架构文档、Valve 目录说明与技术设计归档
├── scripts/              开发与目录构建辅助脚本
├── SECURITY.md           安全与隐私白皮书（英文主版）
├── SECURITY.zh-CN.md     安全与隐私白皮书（简体中文）
├── app.json              通用应用元数据与原生配置
├── app.config.js         动态注入环境变量（OWNER / EAS_PROJECT_ID / OTA URL / APP_VARIANT）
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
# Android 真机 USB 调试（含离线 OCR / 桌面小组件需使用 Development Build）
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
npm run build:apk     # preview 调试包
npm run build:prod    # production 正式 Release APK
npm run ota:preview   # preview 通道热更新（纯 JS/TS 变更）
npm run ota:prod      # production 通道热更新（纯 JS/TS 变更）
```

> **标识说明**：为保持既有 EAS 项目绑定与 Android APK 覆盖升级签名连续性，[`app.json`](./app.json) 暂保留 `"slug": "cs-investment"` 与 `"android.package": "com.csinvestment.app"`；[`package.json`](./package.json) 包名使用 `"virent"`。

---

## 文档索引

### 简体中文
- [docs/USER_GUIDE.zh-CN.md](./docs/USER_GUIDE.zh-CN.md)：普通用户完整操作手册与常见问题
- [SECURITY.zh-CN.md](./SECURITY.zh-CN.md)：安全承诺、出站域名白名单、加密边界与五分钟代码自审指南
- [docs/ARCHITECTURE.zh-CN.md](./docs/ARCHITECTURE.zh-CN.md)：按数据流分层的架构说明（`infra`、`adapters`、`engine`、`db`、`stores`、`components`、`modules`）
- [docs/valve-catalog.zh-CN.md](./docs/valve-catalog.zh-CN.md)：Valve 内置饰品目录与本地构建说明
- [docs/TECHNICAL_DESIGN.md](./docs/TECHNICAL_DESIGN.md)：原始领域模型、数据库表结构与财务公式设计归档

### English
- [README.md](./README.md) · [docs/USER_GUIDE.md](./docs/USER_GUIDE.md) · [SECURITY.md](./SECURITY.md) · [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) · [docs/valve-catalog.md](./docs/valve-catalog.md)

---

## 路线图

| 阶段 | 定位 | 授权 |
| :--- | :--- | :--- |
| **v1.x（当前：v1.6.1）** | 端侧闭环账本：浅色/深色/跟随系统主题 + 双主题桌面小组件、只读 Web Sync、离线 OCR + 可选 AI Vision 识图、1D 分时与长期 K 线、CNY/USD 双币种、ROI/APR/XIRR、加密备份、Excel/CSV 导出、社区反馈与版本热更新 | `AGPL-3.0-only` 开源 |
| **v2.0（规划中）** | 可选云端扩展（端到端加密多设备同步、全市场租金榜、流动性洞察） | 规划中 |

---

## 社区反馈与支持作者

- **Virent 内测讨论群（QQ 群）**：群号 `170153667` · [点击一键加入群聊](https://qm.qq.com/q/ClBITubdf2)

<details>
<summary>📱 展开 QQ 群二维码</summary>
<br />
<p align="left">
  <img src="./docs/assets/qq-group-qr.jpg" width="240" alt="Virent 内测讨论群二维码（170153667）" />
</p>
</details>

<details>
<summary>☕ 请作者喝杯咖啡（支持持续维护 · 微信 / 支付宝）</summary>
<br />
<p>Virent 核心记账与分析功能永久免费开源。如果它对你的 CS2 饰品管理有帮助，欢迎随心请作者喝杯咖啡，感谢你的支持！</p>
<table>
  <tr>
    <td align="center"><b>微信支付</b><br /><br /><img src="./docs/assets/sponsor-wechat.jpg" width="240" alt="微信赞赏码" /></td>
    <td align="center"><b>支付宝</b><br /><br /><img src="./docs/assets/sponsor-alipay.jpg" width="240" alt="支付宝收款码" /></td>
  </tr>
</table>
</details>

---

## License

Copyright (c) 2026 Virent Contributors.

Licensed under the **GNU Affero General Public License v3.0 only (`AGPL-3.0-only`)**. See [LICENSE](./LICENSE) for the full text.
