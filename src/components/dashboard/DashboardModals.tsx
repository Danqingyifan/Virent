import React from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  DASHBOARD_WIDGET_CATALOG,
  type DashboardWidgetConfigItem,
  type DashboardWidgetId,
} from '@/engine/dashboardWidgets';
import { dashboardMessages as copy } from '@/i18n/messages/dashboard';
import { useTranslation } from '@/i18n/useTranslation';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { RADIUS, SPACING, type ThemeColors } from '@/theme/tokens';

const WIDGET_ICONS: Record<
  DashboardWidgetId,
  React.ComponentProps<typeof Ionicons>['name']
> = {
  HERO_NAV: 'trending-up-outline',
  HOLDINGS_MOVERS: 'layers-outline',
  FINANCE_RATES: 'stats-chart-outline',
  ASSET_STRUCTURE: 'pie-chart-outline',
  PLATFORM_CASH: 'wallet-outline',
  TODO_ALERTS: 'notifications-outline',
  MONTHLY_RENT: 'bar-chart-outline',
  NAV_TREND: 'pulse-outline',
  TOP_EARNERS: 'trophy-outline',
  LOW_EFFICIENCY: 'alert-circle-outline',
  LEDGER_AUDIT: 'shield-checkmark-outline',
};

interface WidgetStoreModalProps {
  visible: boolean;
  onClose: () => void;
  widgetLayout: DashboardWidgetConfigItem[];
  onAddWidget: (id: DashboardWidgetId) => void;
}

export function WidgetStoreModal({
  visible,
  onClose,
  widgetLayout,
  onAddWidget,
}: WidgetStoreModalProps) {
  const { t } = useTranslation();
  const { colors: COLORS } = useTheme();
  const styles = useThemedStyles(createStyles);

  const availableWidgets = DASHBOARD_WIDGET_CATALOG.filter((meta) => {
    const current = widgetLayout.find((w) => w.id === meta.id);
    return !(current?.enabled ?? false);
  });

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.modalBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={styles.sheetCard}>
          <View style={styles.grabHandle} />
          <Text style={styles.sheetTitle}>{t(copy.moduleStore)}</Text>

          <ScrollView
            style={{ maxHeight: 420 }}
            showsVerticalScrollIndicator={false}
          >
            {availableWidgets.length === 0 ? (
              <Text style={styles.emptyText}>{t(copy.allWidgetsAdded)}</Text>
            ) : (
              availableWidgets.map((meta, idx) => (
                <Pressable
                  key={meta.id}
                  style={({ pressed }) => [
                    styles.widgetRow,
                    idx > 0 && styles.widgetRowDivider,
                    pressed && styles.widgetRowPressed,
                  ]}
                  onPress={() => {
                    onAddWidget(meta.id);
                    if (availableWidgets.length <= 1) {
                      onClose();
                    }
                  }}
                >
                  <Ionicons
                    name={WIDGET_ICONS[meta.id]}
                    size={19}
                    color={COLORS.textSecondary}
                  />
                  <Text style={styles.widgetRowTitle} numberOfLines={1}>
                    {t(meta.title)}
                  </Text>
                </Pressable>
              ))
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

interface FormulaMethodologyModalProps {
  visible: boolean;
  onClose: () => void;
}

export function FormulaMethodologyModal({
  visible,
  onClose,
}: FormulaMethodologyModalProps) {
  const { t } = useTranslation();
  const styles = useThemedStyles(createStyles);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.centerModalBackdrop}>
        <View style={styles.formulaModalCard}>
          <Text style={styles.modalTitle}>{t(copy.methodologyTitle)}</Text>
          <Text style={styles.formulaPara}>{t(copy.xirrMethod)}</Text>
          <Text style={styles.formulaPara}>{t(copy.rentalAprMethod)}</Text>
          <Text style={styles.formulaPara}>{t(copy.totalAprMethod)}</Text>
          <Pressable style={styles.modalDoneBtn} onPress={onClose}>
            <Text style={styles.modalDoneBtnText}>{t(copy.gotIt)}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const createStyles = (COLORS: ThemeColors) =>
  StyleSheet.create({
    modalBackdrop: {
      flex: 1,
      backgroundColor: COLORS.overlay,
      justifyContent: 'flex-end',
    },
    sheetCard: {
      backgroundColor: COLORS.surface,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      borderWidth: 1,
      borderBottomWidth: 0,
      borderColor: COLORS.border,
      paddingHorizontal: SPACING.xl,
      paddingTop: 10,
      paddingBottom: 24,
    },
    grabHandle: {
      width: 36,
      height: 4,
      borderRadius: 2,
      backgroundColor: COLORS.borderActive,
      alignSelf: 'center',
      marginBottom: 14,
    },
    sheetTitle: {
      color: COLORS.textPrimary,
      fontSize: 15,
      fontWeight: '700',
      marginBottom: 6,
    },
    emptyText: {
      color: COLORS.textMuted,
      fontSize: 13,
      textAlign: 'center',
      paddingVertical: 28,
    },
    widgetRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      paddingVertical: 15,
      paddingHorizontal: 4,
      borderRadius: RADIUS.sm,
    },
    widgetRowDivider: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: COLORS.border,
    },
    widgetRowPressed: {
      backgroundColor: COLORS.surfaceElevated,
    },
    widgetRowTitle: {
      flex: 1,
      color: COLORS.textPrimary,
      fontSize: 14.5,
      fontWeight: '500',
    },
    modalTitle: { color: COLORS.textPrimary, fontSize: 16, fontWeight: '700' },
    modalDoneBtn: {
      backgroundColor: COLORS.accent,
      borderRadius: RADIUS.md,
      paddingVertical: 12,
      alignItems: 'center',
      marginTop: 4,
    },
    modalDoneBtnText: {
      color: COLORS.accentText,
      fontSize: 14,
      fontWeight: '700',
    },
    centerModalBackdrop: {
      flex: 1,
      backgroundColor: COLORS.overlay,
      justifyContent: 'center',
      padding: SPACING.xl,
    },
    formulaModalCard: {
      backgroundColor: COLORS.surface,
      borderRadius: RADIUS.lg,
      borderWidth: 1,
      borderColor: COLORS.border,
      padding: SPACING.xl,
      gap: SPACING.md,
    },
    formulaPara: {
      color: COLORS.textSecondary,
      fontSize: 13,
      lineHeight: 20,
    },
  });
