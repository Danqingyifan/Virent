# Valve 饰品目录

[English](./valve-catalog.md) | **简体中文**

Android 和 iOS 的饰品目录随 App 版本分发。App 启动时校验并自动安装当版目录，然后从本地读取名称和通用缩略图。「设置 → Valve 饰品目录」显示已安装的目录版本。目录独立于账本，清空或恢复账本无需重新安装目录。

Expo Update 按内容识别已下载的资源。目录内容相同时，随后的代码更新可以复用手机上的目录资源。目录有变化时，发布包含新资源的 App 版本即可更新目录。

App 用完整款式名称匹配，允许名称含磨损等级或 StatTrak™ 等前缀。只有中文刀具型号、无法区分原版和涂装时，保留账本名称，有 Steam 库存原图时继续显示。通用图不包含单件饰品的实际磨损、模板编号和贴纸。

## 从本机 CS2 生成目录

准备 Node.js 22.13 或更新的版本，以及 [Source 2 Viewer CLI](https://github.com/ValveResourceFormat/ValveResourceFormat/releases/tag/21.2)。在本项目之外准备一个工具目录，并把 Sharp 安装到该目录。App 构建无需安装这两个工具。

```powershell
$toolDir = 'D:\Tools\valve-catalog'
$gameVpk = 'D:\SteamLibrary\steamapps\common\Counter-Strike Global Offensive\game\csgo\pak01_dir.vpk'
npm install --prefix $toolDir sharp@0.34.5
node scripts/build-valve-catalog.mjs $gameVpk "$toolDir/Source2Viewer-CLI.exe" "D:\Exports\CS2-Valve.sqlite" $toolDir
node scripts/bundle-valve-catalog.mjs "D:\Exports\CS2-Valve.sqlite"
```

第一个命令从 Steam 安装包读取饰品定义、中英文文本和图标，生成 SQLite 目录。第二个命令把目录分成 Metro 能识别的资源文件，并更新引用、游戏构建号和校验值。生成后，发布 Android preview 使用项目原有的 `npm run ota:preview` 流程。只更新 App 功能时可以直接复用已有资源。
