import React from 'react';
import { Pressable } from 'react-native';
import { router, Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/theme/ThemeProvider';
import { navigationMessages as copy } from '@/i18n/messages/navigation';
import { useTranslation } from '@/i18n/useTranslation';

export default function TabsLayout() {
  const { t } = useTranslation();
  const { colors, isDark } = useTheme();
  const chromeBg = isDark ? colors.bg : colors.surface;

  return (
    <Tabs
      screenOptions={{
        freezeOnBlur: true,
        headerStyle: {
          backgroundColor: chromeBg,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
        },
        headerTitleStyle: {
          color: colors.textPrimary,
          fontSize: 17,
          fontWeight: '700',
        },
        headerShadowVisible: false,
        headerRight: () => (
          <Pressable
            onPress={() => router.push('/settings')}
            hitSlop={10}
            style={{ marginRight: 16, padding: 4 }}
            accessibilityLabel={t(copy.openSettings)}
          >
            <Ionicons
              name="settings-outline"
              size={20}
              color={colors.textSecondary}
            />
          </Pressable>
        ),
        tabBarStyle: {
          backgroundColor: chromeBg,
          borderTopColor: colors.border,
          borderTopWidth: 1,
          height: 60,
          paddingBottom: 6,
          paddingTop: 6,
        },
        tabBarActiveTintColor: colors.textPrimary,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: '600',
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: t(copy.overview),
          tabBarLabel: t(copy.overview),
          tabBarIcon: ({ color, size }) => (
            <Ionicons
              name="grid-outline"
              size={size - 2}
              color={typeof color === 'string' ? color : colors.textMuted}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="assets"
        options={{
          title: t(copy.holdings),
          tabBarLabel: t(copy.holdings),
          tabBarIcon: ({ color, size }) => (
            <Ionicons
              name="layers-outline"
              size={size - 2}
              color={typeof color === 'string' ? color : colors.textMuted}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="orders"
        options={{
          title: t(copy.orders),
          tabBarIcon: ({ color, size }) => (
            <Ionicons
              name="receipt-outline"
              size={size - 2}
              color={typeof color === 'string' ? color : colors.textMuted}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="sync"
        options={{
          title: t(copy.dataSync),
          tabBarLabel: t(copy.sync),
          tabBarIcon: ({ color, size }) => (
            <Ionicons
              name="sync-outline"
              size={size - 1}
              color={typeof color === 'string' ? color : colors.textMuted}
            />
          ),
        }}
      />
    </Tabs>
  );
}
