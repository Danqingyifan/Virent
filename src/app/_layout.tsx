import React, { useEffect } from 'react';
import { StatusBar } from 'expo-status-bar';
import { Stack } from 'expo-router';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { usePortfolioStore } from '@/stores/usePortfolioStore';
import { COLORS } from '@/theme/tokens';
import { navigationMessages as copy } from '@/i18n/messages/navigation';
import { useTranslation } from '@/i18n/useTranslation';

export default function RootLayout() {
  const { t } = useTranslation();
  const initialize = usePortfolioStore((s) => s.initialize);

  useEffect(() => {
    void initialize();
  }, [initialize]);

  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: COLORS.bg },
          headerTintColor: COLORS.textPrimary,
          contentStyle: { backgroundColor: COLORS.bg },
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
    </SafeAreaProvider>
  );
}
