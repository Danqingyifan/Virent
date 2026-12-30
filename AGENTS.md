This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint and typecheck before declaring any task done.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building with EAS

Use EAS to build, sign, and submit the app in the cloud (`eas build`, `eas submit`) and to ship over-the-air updates (`eas update`) — no local Xcode or Android Studio required. Run EAS CLI as `bunx eas-cli <command>` in Bun projects, or `npx eas-cli@latest <command>` otherwise; substitute that for bare `eas` in docs examples.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md

## Versioning & Release Policy (SemVer 2.0.0)

All releases follow **SemVer 2.0.0 (`MAJOR.MINOR.PATCH`)**:

- **`MAJOR` (`X.0.0`)**: Reserved for major product milestones / generational leaps after multiple iterations (e.g., V2.0 cloud sync or breaking architecture/data transitions). Resets `MINOR` and `PATCH` to `0`.
- **`MINOR` (`X.Y.0`)**: Incremented whenever new backwards-compatible user-facing features are shipped. Resets `PATCH` to `0` (e.g., `1.0.1` → `1.1.0`).
- **`PATCH` (`X.Y.Z`)**: Maintenance only — bug fixes, data-integrity/stability hardening, performance optimizations, and dead-code cleanup, with **no new user-facing features** (e.g., `1.0.0` → `1.0.1`).
- **Immutability & Sync**: Never reuse or overwrite an already-published version/tag. When bumping `version`, keep `app.json` (`expo.version`), `package.json` (`version`), `package-lock.json` (`version` & `packages[""].version`), and the fallback in `src/utils/appVersionInfo.ts` in sync.
- **OTA vs. APK Build (`runtimeVersion.policy = "fingerprint"`)**:
  - Pure JS/TS `PATCH` or `MINOR` releases do **not** change the native fingerprint and may ship directly via EAS OTA (`npm run ota:prod`).
  - Any native change (`modules/`, `plugins/`, new native dependencies, icons, permissions, or Expo SDK upgrades) or major milestone APK release **must** increment `android.versionCode` in `app.json`, build a new APK (`npm run build:prod`), and publish it to GitHub Releases.
- **Branching & GitHub Sync (`preview` + `main`) — STRICT Preview-First & Docs Sync**:
  - `main` strictly tracks **Production** releases (`production` EAS channel + annotated `vX.Y.Z` tags).
  - `preview` tracks **Preview** test iterations (`preview` EAS channel, `APP_VARIANT=preview`, Pre-release APKs tagged `vX.Y.Z-preview`).
  - **ALWAYS ship to Preview first**: whether a release is pure JS/TS OTA or a native APK build, ALWAYS publish to `preview` first (and commit + push `origin/preview`) so the user can test on device. NEVER merge to `main`, push Production OTA, or publish a Production Release APK until the user explicitly confirms verification on Preview.
  - **ALWAYS review & sync docs on every release**: before shipping any feature or version bump, audit `README.md`, `README.zh-CN.md`, `docs/USER_GUIDE.md`, `docs/USER_GUIDE.zh-CN.md`, `docs/ARCHITECTURE.md`, `docs/ARCHITECTURE.zh-CN.md`, `SECURITY.md`, and `SECURITY.zh-CN.md` and update outdated version labels, feature lists, screenshots, or architecture notes in the same release.
  - Once verified and approved for production, merge `preview` into `main`, tag `vX.Y.Z`, push `main` + tag to `origin`, and publish the `production` EAS OTA / Production Release APK.
