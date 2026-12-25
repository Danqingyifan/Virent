# Valve Item Catalog

**English** | [简体中文](./valve-catalog.zh-CN.md)

The CS2 item catalog ships inside both Android and iOS app versions. On launch, the app verifies and installs the bundled catalog, then reads localized names and generic thumbnails locally. **Settings → Valve Item Catalog** displays the installed catalog build ID. Because the catalog is independent from your ledger, clearing or restoring ledger backups never requires reinstalling it.

Expo Updates deduplicates assets by content hash. When the catalog content stays unchanged, subsequent code updates reuse the catalog already stored on the device. When the catalog changes, ship an app release containing the updated assets.

Items are matched by exact full model name (allowing wear grades and prefixes such as `StatTrak™`). If an entry only carries a generic Chinese knife name that cannot distinguish Vanilla from painted finishes, the ledger name is preserved and Steam inventory artwork is retained when available. Generic catalog thumbnails do not reflect per-item float values, pattern seeds, or stickers.

## Generating the Catalog from Local CS2 Files

Install Node.js 22.13 or newer and [Source 2 Viewer CLI](https://github.com/ValveResourceFormat/ValveResourceFormat/releases/tag/21.2). Create a separate tools folder outside this repository and install `sharp` there (neither tool is needed to build the app itself).

```powershell
$toolDir = 'D:\Tools\valve-catalog'
$gameVpk = 'D:\SteamLibrary\steamapps\common\Counter-Strike Global Offensive\game\csgo\pak01_dir.vpk'
npm install --prefix $toolDir sharp@0.34.5
node scripts/build-valve-catalog.mjs $gameVpk "$toolDir/Source2Viewer-CLI.exe" "D:\Exports\CS2-Valve.sqlite" $toolDir
node scripts/bundle-valve-catalog.mjs "D:\Exports\CS2-Valve.sqlite"
```

The first command extracts item definitions, English/Chinese strings, and icons from your local Steam installation into an SQLite catalog. The second splits the catalog into Metro-compatible asset chunks and updates references, build ID, and checksums. Once generated, publish Android preview updates with `npm run ota:preview`. Feature-only updates can reuse the existing bundled assets directly.
