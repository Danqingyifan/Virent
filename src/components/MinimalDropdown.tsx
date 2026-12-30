import React, { useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { RADIUS, SPACING, type ThemeColors } from '@/theme/tokens';

export interface MinimalDropdownOption<T extends string> {
  value: T;
  label: string;
  subtitle?: string;
  badge?: string;
}

export interface MinimalDropdownProps<T extends string> {
  title: string;
  value: T;
  options: readonly MinimalDropdownOption<T>[];
  onChange: (value: T) => void;
  /** Optional compact label override shown on the trigger button (defaults to selected option label) */
  displayLabel?: string;
  /** Subtle active highlight when a non-default filter is selected */
  active?: boolean;
  /** Optional flex override (default 1) */
  flex?: number;
  /** Tighter spacing for 4-column rows on narrow phones */
  compact?: boolean;
}

export function MinimalDropdown<T extends string>({
  title,
  value,
  options,
  onChange,
  displayLabel,
  active = false,
  flex = 1,
  compact = false,
}: MinimalDropdownProps<T>) {
  const { colors: COLORS } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [open, setOpen] = useState(false);
  const selectedOption = options.find((opt) => opt.value === value);
  const triggerText = displayLabel ?? selectedOption?.label ?? title;

  const isAutoWidth = flex === 0;

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}: ${triggerText}`}
        style={({ pressed }) => [
          styles.trigger,
          compact && styles.triggerCompact,
          isAutoWidth ? styles.triggerAuto : { flex },
          active && styles.triggerActive,
          pressed && styles.triggerPressed,
        ]}
        onPress={() => setOpen(true)}
      >
        <Text
          style={[
            styles.triggerText,
            !isAutoWidth && styles.triggerTextFlex,
            compact && styles.triggerTextCompact,
            active && styles.triggerTextActive,
          ]}
          numberOfLines={1}
        >
          {triggerText}
        </Text>
        <Ionicons
          name="chevron-down"
          size={compact ? 12 : 13}
          color={active ? COLORS.textPrimary : COLORS.textMuted}
        />
      </Pressable>

      <Modal
        visible={open}
        transparent
        animationType="fade"
        onRequestClose={() => setOpen(false)}
      >
        <View style={styles.backdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setOpen(false)}
            accessibilityLabel={title}
          />
          <View style={styles.sheet}>
            <View style={styles.grabber} />
            <Text style={styles.sheetTitle}>{title}</Text>
            <ScrollView style={styles.optionScroll}>
              {options.map((opt, idx) => {
                const selected = opt.value === value;
                return (
                  <Pressable
                    key={opt.value}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    style={({ pressed }) => [
                      styles.optionRow,
                      idx > 0 && styles.optionDivider,
                      pressed && styles.optionPressed,
                    ]}
                    onPress={() => {
                      onChange(opt.value);
                      setOpen(false);
                    }}
                  >
                    <View style={styles.optionTextCol}>
                      <Text
                        style={[
                          styles.optionLabel,
                          selected && styles.optionLabelSelected,
                        ]}
                        numberOfLines={1}
                      >
                        {opt.label}
                      </Text>
                      {opt.subtitle ? (
                        <Text style={styles.optionSubtitle} numberOfLines={1}>
                          {opt.subtitle}
                        </Text>
                      ) : null}
                    </View>
                    {opt.badge ? (
                      <Text style={styles.optionBadge}>{opt.badge}</Text>
                    ) : null}
                    {selected ? (
                      <Ionicons
                        name="checkmark"
                        size={17}
                        color={COLORS.textPrimary}
                      />
                    ) : (
                      <View style={styles.checkPlaceholder} />
                    )}
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </>
  );
}

const createStyles = (COLORS: ThemeColors) =>
  StyleSheet.create({
    trigger: {
      height: 34,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 4,
      paddingHorizontal: 10,
      borderRadius: RADIUS.sm,
      backgroundColor: COLORS.surface,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    triggerCompact: {
      gap: 3,
      paddingHorizontal: 8,
    },
    triggerAuto: {
      flexGrow: 0,
      flexShrink: 0,
    },
    triggerActive: {
      borderColor: COLORS.borderActive,
      backgroundColor: COLORS.surfaceElevated,
    },
    triggerPressed: {
      opacity: 0.78,
    },
    triggerText: {
      color: COLORS.textSecondary,
      fontSize: 12,
      fontWeight: '600',
    },
    triggerTextFlex: {
      flex: 1,
      minWidth: 0,
    },
    triggerTextCompact: {
      fontSize: 11.5,
    },
    triggerTextActive: {
      color: COLORS.textPrimary,
    },
    backdrop: {
      flex: 1,
      backgroundColor: COLORS.overlay,
      justifyContent: 'flex-end',
    },
    sheet: {
      backgroundColor: COLORS.surface,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      borderTopWidth: 1,
      borderColor: COLORS.border,
      paddingHorizontal: SPACING.lg,
      paddingTop: 10,
      paddingBottom: 24,
    },
    grabber: {
      alignSelf: 'center',
      width: 36,
      height: 4,
      borderRadius: 2,
      backgroundColor: COLORS.borderActive,
      marginBottom: 14,
    },
    sheetTitle: {
      color: COLORS.textPrimary,
      fontSize: 15,
      fontWeight: '700',
      marginBottom: 8,
    },
    optionScroll: {
      maxHeight: 360,
    },
    optionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingVertical: 13,
    },
    optionDivider: {
      borderTopWidth: 1,
      borderTopColor: COLORS.border,
    },
    optionPressed: {
      opacity: 0.7,
    },
    optionTextCol: {
      flex: 1,
      gap: 2,
    },
    optionLabel: {
      color: COLORS.textSecondary,
      fontSize: 14,
      fontWeight: '500',
    },
    optionLabelSelected: {
      color: COLORS.textPrimary,
      fontWeight: '700',
    },
    optionSubtitle: {
      color: COLORS.textMuted,
      fontSize: 11,
    },
    optionBadge: {
      color: COLORS.textMuted,
      fontSize: 12,
      fontVariant: ['tabular-nums'],
    },
    checkPlaceholder: {
      width: 17,
    },
  });
