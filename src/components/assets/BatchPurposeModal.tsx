import React from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { holdingsMessages as copy } from '@/i18n/messages/holdings';
import { useTranslation } from '@/i18n/useTranslation';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { RADIUS, SPACING, type ThemeColors } from '@/theme/tokens';
import type {
  AssetHoldingPurpose,
  AssetPurposeChoice,
} from '@/types/domain';

interface BatchPurposeModalProps {
  visible: boolean;
  onClose: () => void;
  selectedCount: number;
  currentPurpose?: AssetHoldingPurpose;
  title?: string;
  onSelect: (choice: AssetPurposeChoice) => void;
}

export function BatchPurposeModal({
  visible,
  onClose,
  selectedCount,
  currentPurpose,
  title,
  onSelect,
}: BatchPurposeModalProps) {
  const { colors: COLORS } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { t } = useTranslation();

  const modalTitle =
    title ??
    (selectedCount <= 1
      ? t(copy.singlePurposeModalTitle)
      : t(copy.batchPurposeModalTitle, selectedCount));

  const options: {
    choice: AssetPurposeChoice;
    icon: keyof typeof Ionicons.glyphMap;
    label: string;
    desc: string;
    accentColor: string;
    accentBg: string;
    danger?: boolean;
  }[] = [
    {
      choice: 'RENTAL',
      icon: 'repeat-outline',
      label: t(copy.purposeRental),
      desc: t(copy.purposeRentalDesc),
      accentColor: COLORS.textPrimary,
      accentBg: COLORS.accentSoft,
    },
    {
      choice: 'APPRECIATION',
      icon: 'trending-up-outline',
      label: t(copy.purposeAppreciation),
      desc: t(copy.purposeAppreciationDesc),
      accentColor: COLORS.amber,
      accentBg: COLORS.amberSoft,
    },
    {
      choice: 'PERSONAL',
      icon: 'trash-outline',
      label: t(copy.purposePersonal),
      desc: t(copy.purposePersonalDesc),
      accentColor: COLORS.red,
      accentBg: COLORS.redSoft,
      danger: true,
    },
  ];

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={styles.card}>
          <View style={styles.grabber} />
          <View style={styles.header}>
            <Text style={styles.title} numberOfLines={1}>
              {modalTitle}
            </Text>
            <Pressable style={styles.closeBtn} hitSlop={8} onPress={onClose}>
              <Ionicons name="close" size={18} color={COLORS.textSecondary} />
            </Pressable>
          </View>
          <View style={styles.body}>
            {options.map((opt) => {
              const isCurrent =
                currentPurpose !== undefined && opt.choice === currentPurpose;
              return (
                <Pressable
                  key={opt.choice}
                  style={({ pressed }) => [
                    styles.optionCard,
                    opt.danger && styles.optionCardDanger,
                    isCurrent && styles.optionCardActive,
                    isCurrent &&
                      opt.choice === 'APPRECIATION' &&
                      styles.optionCardAmberActive,
                    pressed && styles.optionCardPressed,
                  ]}
                  onPress={() => onSelect(opt.choice)}
                >
                  <View
                    style={[styles.iconWrap, { backgroundColor: opt.accentBg }]}
                  >
                    <Ionicons
                      name={opt.icon}
                      size={18}
                      color={opt.accentColor}
                    />
                  </View>
                  <View style={styles.textCol}>
                    <Text
                      style={[
                        styles.optionLabel,
                        opt.danger && { color: COLORS.red },
                        opt.choice === 'APPRECIATION' && {
                          color: COLORS.amber,
                        },
                      ]}
                    >
                      {opt.label}
                    </Text>
                    <Text style={styles.optionDesc}>{opt.desc}</Text>
                  </View>
                  {isCurrent ? (
                    <Ionicons
                      name="checkmark-circle"
                      size={18}
                      color={
                        opt.choice === 'APPRECIATION'
                          ? COLORS.amber
                          : COLORS.accent
                      }
                    />
                  ) : (
                    <Ionicons
                      name="chevron-forward"
                      size={16}
                      color={COLORS.textMuted}
                    />
                  )}
                </Pressable>
              );
            })}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const createStyles = (COLORS: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: COLORS.overlay,
      justifyContent: 'flex-end',
    },
    card: {
      backgroundColor: COLORS.surface,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      borderTopWidth: 1,
      borderColor: COLORS.border,
      paddingTop: 10,
    },
    grabber: {
      alignSelf: 'center',
      width: 36,
      height: 4,
      borderRadius: 2,
      backgroundColor: COLORS.borderActive,
      marginBottom: 8,
    },
    header: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingHorizontal: SPACING.lg,
      paddingBottom: SPACING.md,
      borderBottomWidth: 1,
      borderBottomColor: COLORS.border,
      gap: 10,
    },
    title: {
      flex: 1,
      color: COLORS.textPrimary,
      fontSize: 16,
      fontWeight: '700',
    },
    closeBtn: {
      width: 30,
      height: 30,
      borderRadius: RADIUS.pill,
      backgroundColor: COLORS.surfaceElevated,
      borderWidth: 1,
      borderColor: COLORS.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    body: {
      padding: SPACING.lg,
      paddingBottom: 28,
      gap: 10,
    },
    optionCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      padding: 13,
      borderRadius: RADIUS.md,
      backgroundColor: COLORS.bg,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    optionCardActive: {
      borderColor: COLORS.borderActive,
      backgroundColor: COLORS.surfaceElevated,
    },
    optionCardAmberActive: {
      borderColor: isDark
        ? 'rgba(245, 158, 11, 0.45)'
        : 'rgba(217, 119, 6, 0.40)',
      backgroundColor: isDark
        ? 'rgba(245, 158, 11, 0.08)'
        : 'rgba(217, 119, 6, 0.06)',
    },
    optionCardDanger: {
      borderColor: isDark
        ? 'rgba(239, 68, 68, 0.28)'
        : 'rgba(220, 38, 38, 0.25)',
      backgroundColor: isDark
        ? 'rgba(239, 68, 68, 0.05)'
        : 'rgba(220, 38, 38, 0.05)',
    },
    optionCardPressed: {
      opacity: 0.82,
    },
    iconWrap: {
      width: 36,
      height: 36,
      borderRadius: RADIUS.sm,
      alignItems: 'center',
      justifyContent: 'center',
    },
    textCol: {
      flex: 1,
      gap: 2,
    },
    optionLabel: {
      color: COLORS.textPrimary,
      fontSize: 14,
      fontWeight: '700',
    },
    optionDesc: {
      color: COLORS.textSecondary,
      fontSize: 11.5,
      lineHeight: 16,
    },
  });
