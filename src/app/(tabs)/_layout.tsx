import React from 'react';
import { Pressable } from 'react-native';
import { router, Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { COLORS } from '@/theme/tokens';
import { navigationMessages as copy } from '@/i18n/messages/navigation';
import { useTranslation } from '@/i18n/useTranslation';

export default function TabsLayout() {
  const { t } = useTranslation();
  return (
    <Tabs
      screenOptions={{
        freezeOnBlur: true,
        headerStyle: {
          backgroundColor: COLORS.bg,
          borderBottomWidth: 1,
          borderBottomColor: COLORS.border,
        },
        headerTitleStyle: {
          color: COLORS.textPrimary,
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
              color={COLORS.textSecondary}
            />
          </Pressable>
        ),
        tabBarStyle: {
          backgroundColor: COLORS.bg,
          borderTopColor: COLORS.border,
          borderTopWidth: 1,
          height: 60,
          paddingBottom: 6,
          paddingTop: 6,
        },
        tabBarActiveTintColor: COLORS.textPrimary,
        tabBarInactiveTintColor: COLORS.textMuted,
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
              color={typeof color === 'string' ? color : COLORS.textMuted}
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
              color={typeof color === 'string' ? color : COLORS.textMuted}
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
              color={typeof color === 'string' ? color : COLORS.textMuted}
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
              color={typeof color === 'string' ? color : COLORS.textMuted}
            />
          ),
        }}
      />
    </Tabs>
  );
}
