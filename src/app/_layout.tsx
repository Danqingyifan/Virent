import React, { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Stack } from 'expo-router';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { usePortfolioStore } from '@/stores/usePortfolioStore';
import { ThemeProvider, useTheme } from '@/theme/ThemeProvider';
import { navigationMessages as copy } from '@/i18n/messages/navigation';
import { useTranslation } from '@/i18n/useTranslation';
import { syncAndroidHomeWidgets } from '@/widgets/syncAndroidWidgets';

function RootNavigation() {
  const { t } = useTranslation();
  const { colors, isDark, resolvedTheme } = useTheme();
  const isReady = usePortfolioStore((s) => s.isReady);
  const prevResolvedRef = useRef(resolvedTheme);

  useEffect(() => {
    if (prevResolvedRef.current !== resolvedTheme) {
      prevResolvedRef.current = resolvedTheme;
      if (isReady) {
        syncAndroidHomeWidgets();
      }
    }
  }, [resolvedTheme, isReady]);

  const headerBg = isDark ? colors.bg : colors.surface;

  return (
    <>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: headerBg },
          headerTintColor: colors.textPrimary,
          contentStyle: { backgroundColor: colors.bg },
          headerShadowVisible: false,
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen
          name="asset/[id]"
          options={{
            title: t(copy.assetDetails),
            headerBackTitle: t(copy.back),
          }}
        />
        <Stack.Screen
          name="sync-webview/[platform]"
          options={{
            title: t(copy.webSync),
            presentation: 'modal',
            headerBackTitle: t(copy.close),
          }}
        />
        <Stack.Screen
          name="logs"
          options={{
            title: t(copy.logs),
            headerBackTitle: t(copy.back),
          }}
        />
        <Stack.Screen
          name="import-screenshot"
          options={{
            title: t(copy.screenshotImport),
            headerBackTitle: t(copy.back),
          }}
        />
        <Stack.Screen
          name="settings"
          options={{
            title: t(copy.settings),
            headerBackTitle: t(copy.back),
          }}
        />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  const initialize = usePortfolioStore((s) => s.initialize);
  const appStateRef = useRef<string>(AppState.currentState ?? 'active');

  useEffect(() => {
    void initialize();
  }, [initialize]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      const prevState = appStateRef.current;
      appStateRef.current = nextState;
      if (
        (prevState === 'background' || prevState === 'inactive') &&
        nextState === 'active'
      ) {
        void usePortfolioStore
          .getState()
          .runBackgroundAutoSync({ reason: 'FOREGROUND' })
          .catch(() => {});
      }
    });
    return () => {
      sub.remove();
    };
  }, []);

  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <RootNavigation />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
