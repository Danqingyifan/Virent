import React, { createContext, useContext, useEffect, useMemo } from 'react';
import { Appearance, Platform, useColorScheme } from 'react-native';
import * as SystemUI from 'expo-system-ui';
import { usePortfolioStore } from '@/stores/usePortfolioStore';
import {
  resolveTheme,
  type ResolvedTheme,
  type ThemePreference,
} from '@/theme/themePreference';
import {
  buildHoldingPurposeMeta,
  buildStatusMeta,
  DARK_COLORS,
  getColorsForTheme,
  LIGHT_COLORS,
  type HoldingPurposeMetaMap,
  type StatusMetaMap,
  type ThemeColors,
} from '@/theme/tokens';

export interface ThemeContextValue {
  themePreference: ThemePreference;
  resolvedTheme: ResolvedTheme;
  isDark: boolean;
  colors: ThemeColors;
  statusMeta: StatusMetaMap;
  holdingPurposeMeta: HoldingPurposeMetaMap;
}

const DARK_STATUS_META = buildStatusMeta(DARK_COLORS);
const LIGHT_STATUS_META = buildStatusMeta(LIGHT_COLORS);
const DARK_PURPOSE_META = buildHoldingPurposeMeta(DARK_COLORS);
const LIGHT_PURPOSE_META = buildHoldingPurposeMeta(LIGHT_COLORS);

const DEFAULT_THEME_VALUE: ThemeContextValue = {
  themePreference: 'system',
  resolvedTheme: 'dark',
  isDark: true,
  colors: DARK_COLORS,
  statusMeta: DARK_STATUS_META,
  holdingPurposeMeta: DARK_PURPOSE_META,
};

const ThemeContext = createContext<ThemeContextValue>(DEFAULT_THEME_VALUE);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const themePreference = usePortfolioStore((s) => s.themePreference);
  const systemColorScheme = useColorScheme();
  const resolvedTheme = resolveTheme(themePreference, systemColorScheme);
  const isDark = resolvedTheme === 'dark';
  const colors = getColorsForTheme(resolvedTheme);

  useEffect(() => {
    if (Platform.OS === 'android' || Platform.OS === 'ios') {
      try {
        if (typeof Appearance.setColorScheme === 'function') {
          Appearance.setColorScheme(
            themePreference === 'system' ? 'auto' : themePreference,
          );
        }
      } catch {
        // Ignore in unsupported runtimes.
      }
      void SystemUI.setBackgroundColorAsync(colors.bg).catch(() => {});
    } else if (typeof document !== 'undefined') {
      try {
        document.documentElement.style.colorScheme = resolvedTheme;
        if (document.body) {
          document.body.style.backgroundColor = colors.bg;
        }
      } catch {
        // Ignore DOM errors in non-browser environments.
      }
    }
  }, [themePreference, resolvedTheme, colors.bg]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      themePreference,
      resolvedTheme,
      isDark,
      colors,
      statusMeta: isDark ? DARK_STATUS_META : LIGHT_STATUS_META,
      holdingPurposeMeta: isDark ? DARK_PURPOSE_META : LIGHT_PURPOSE_META,
    }),
    [themePreference, resolvedTheme, isDark, colors],
  );

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}

type StyleFactory<T> = (colors: ThemeColors, isDark: boolean) => T;

const styleSheetCache = new WeakMap<
  StyleFactory<unknown>,
  { light?: unknown; dark?: unknown }
>();

/**
 * Returns a memoized StyleSheet for the active theme.
 * Caches once per (factory, resolvedTheme) globally so repeated list items
 * (such as AssetCard rows/tiles) share the exact same StyleSheet instance.
 */
export function useThemedStyles<T>(factory: StyleFactory<T>): T {
  const { colors, isDark, resolvedTheme } = useTheme();
  return useMemo(() => {
    let entry = styleSheetCache.get(factory as StyleFactory<unknown>);
    if (!entry) {
      entry = {};
      styleSheetCache.set(factory as StyleFactory<unknown>, entry);
    }
    const existing = entry[resolvedTheme];
    if (existing !== undefined) {
      return existing as T;
    }
    const created = factory(colors, isDark);
    entry[resolvedTheme] = created;
    return created;
  }, [factory, colors, isDark, resolvedTheme]);
}
