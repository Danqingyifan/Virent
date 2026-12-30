import React, { useMemo, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import {
  Keyboard,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  type StyleProp,
  Text,
  View,
  type ViewStyle,
} from 'react-native';
import { useTranslation } from '@/i18n/useTranslation';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { RADIUS, SPACING, type ThemeColors } from '@/theme/tokens';
import {
  buildCalendarMonthCells,
  formatDateYmd,
  parseYmdParts,
} from '@/utils/dateInput';

const WEEKDAYS_ZH = ['一', '二', '三', '四', '五', '六', '日'] as const;
const WEEKDAYS_EN = ['M', 'T', 'W', 'T', 'F', 'S', 'S'] as const;
const MONTHS_EN = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export interface DatePickerFieldProps {
  value: string;
  onChange: (nextDateStr: string) => void;
  placeholder?: string;
  title?: string;
  allowClear?: boolean;
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
}

export function DatePickerField({
  value,
  onChange,
  placeholder,
  title,
  allowClear = false,
  compact = false,
  style,
}: DatePickerFieldProps) {
  const { colors: COLORS } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { language } = useTranslation();
  const isEn = language === 'en';
  const now = useMemo(() => new Date(), []);
  const nowYear = now.getFullYear();
  const todayStr = formatDateYmd(nowYear, now.getMonth() + 1, now.getDate());

  const [open, setOpen] = useState(false);
  const [viewYear, setViewYear] = useState(nowYear);
  const [viewMonth, setViewMonth] = useState(now.getMonth() + 1);
  const [yearGridOpen, setYearGridOpen] = useState(false);

  const selectedParts = parseYmdParts(value);
  const cells = useMemo(
    () => buildCalendarMonthCells(viewYear, viewMonth),
    [viewYear, viewMonth],
  );
  const yearOptions = useMemo(() => {
    const start = Math.min(nowYear - 5, selectedParts?.year ?? nowYear);
    const end = Math.max(nowYear + 1, selectedParts?.year ?? nowYear);
    const list: number[] = [];
    for (let y = end; y >= start; y--) list.push(y);
    return list;
  }, [nowYear, selectedParts?.year]);

  const openPicker = () => {
    Keyboard.dismiss();
    const parts = parseYmdParts(value);
    const refDate = new Date();
    setViewYear(parts?.year ?? refDate.getFullYear());
    setViewMonth(parts?.month ?? refDate.getMonth() + 1);
    setYearGridOpen(false);
    setOpen(true);
  };

  const shiftMonth = (delta: number) => {
    let nextMonth = viewMonth + delta;
    let nextYear = viewYear;
    if (nextMonth < 1) {
      nextMonth = 12;
      nextYear -= 1;
    } else if (nextMonth > 12) {
      nextMonth = 1;
      nextYear += 1;
    }
    setViewYear(nextYear);
    setViewMonth(nextMonth);
  };

  const handleSelectToday = () => {
    const refDate = new Date();
    onChange(
      formatDateYmd(
        refDate.getFullYear(),
        refDate.getMonth() + 1,
        refDate.getDate(),
      ),
    );
    setOpen(false);
  };

  const displayLabel = value.trim() || placeholder || (isEn ? 'Select date' : '选择日期');
  const monthLabel = isEn
    ? `${MONTHS_EN[viewMonth - 1]} ${viewYear}`
    : `${viewYear}年 ${viewMonth}月`;
  const weekdays = isEn ? WEEKDAYS_EN : WEEKDAYS_ZH;

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title ?? (isEn ? 'Select date' : '选择日期')}
        onPress={openPicker}
        style={({ pressed }) => [
          styles.trigger,
          compact && styles.triggerCompact,
          pressed && styles.triggerPressed,
          style,
        ]}
      >
        <Ionicons
          name="calendar-outline"
          size={compact ? 14 : 16}
          color={value.trim() ? COLORS.textSecondary : COLORS.textMuted}
        />
        <Text
          style={[
            styles.triggerText,
            compact && styles.triggerTextCompact,
            !value.trim() && styles.triggerPlaceholder,
          ]}
          numberOfLines={1}
        >
          {displayLabel}
        </Text>
        {allowClear && value.trim() ? (
          <Pressable
            hitSlop={8}
            onPress={(e) => {
              e.stopPropagation();
              onChange('');
            }}
          >
            <Ionicons name="close-circle" size={16} color={COLORS.textMuted} />
          </Pressable>
        ) : null}
      </Pressable>

      <Modal
        visible={open}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (yearGridOpen) {
            setYearGridOpen(false);
          } else {
            setOpen(false);
          }
        }}
      >
        <View style={styles.backdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setOpen(false)}
          />
          <View style={styles.card}>
            {/* Header */}
            <View style={styles.header}>
              <Text style={styles.title} numberOfLines={1}>
                {title ?? (isEn ? 'Select date' : '选择日期')}
              </Text>
              <View style={styles.headerRight}>
                <Pressable style={styles.todayBtn} onPress={handleSelectToday}>
                  <Text style={styles.todayBtnText}>
                    {isEn ? 'Today' : '今天'}
                  </Text>
                </Pressable>
                <Pressable hitSlop={8} onPress={() => setOpen(false)}>
                  <Ionicons name="close" size={20} color={COLORS.textSecondary} />
                </Pressable>
              </View>
            </View>

            {/* Month Navigation / Quick Year-Month Switcher */}
            <View style={styles.navRow}>
              <Pressable
                hitSlop={10}
                style={styles.navArrow}
                onPress={() => shiftMonth(-1)}
              >
                <Ionicons
                  name="chevron-back"
                  size={18}
                  color={COLORS.textPrimary}
                />
              </Pressable>

              <Pressable
                style={styles.monthToggle}
                onPress={() => setYearGridOpen((prev) => !prev)}
              >
                <Text style={styles.monthLabel}>{monthLabel}</Text>
                <Ionicons
                  name={yearGridOpen ? 'chevron-up' : 'chevron-down'}
                  size={15}
                  color={COLORS.textSecondary}
                />
              </Pressable>

              <Pressable
                hitSlop={10}
                style={styles.navArrow}
                onPress={() => shiftMonth(1)}
              >
                <Ionicons
                  name="chevron-forward"
                  size={18}
                  color={COLORS.textPrimary}
                />
              </Pressable>
            </View>

            {yearGridOpen ? (
              <View style={styles.ymPanel}>
                <ScrollView
                  horizontal
                  style={{ flexGrow: 0 }}
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.yearRow}
                >
                  {yearOptions.map((y) => {
                    const active = y === viewYear;
                    return (
                      <Pressable
                        key={y}
                        style={[styles.ymChip, active && styles.ymChipActive]}
                        onPress={() => setViewYear(y)}
                      >
                        <Text
                          style={[
                            styles.ymChipText,
                            active && styles.ymChipTextActive,
                          ]}
                        >
                          {isEn ? y : `${y}年`}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
                <View style={styles.monthGrid}>
                  {Array.from({ length: 12 }, (_, idx) => idx + 1).map((m) => {
                    const active = m === viewMonth;
                    return (
                      <Pressable
                        key={m}
                        style={[styles.monthCell, active && styles.ymChipActive]}
                        onPress={() => {
                          setViewMonth(m);
                          setYearGridOpen(false);
                        }}
                      >
                        <Text
                          style={[
                            styles.ymChipText,
                            active && styles.ymChipTextActive,
                          ]}
                        >
                          {isEn ? MONTHS_EN[m - 1] : `${m}月`}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : (
              <>
                <View style={styles.weekRow}>
                  {weekdays.map((wd, idx) => (
                    <Text key={`${wd}-${idx}`} style={styles.weekCell}>
                      {wd}
                    </Text>
                  ))}
                </View>

                <View style={styles.daysGrid}>
                  {cells.map((day, idx) => {
                    if (day === null) {
                      return <View key={`empty-${idx}`} style={styles.dayCellWrap} />;
                    }
                    const ymd = formatDateYmd(viewYear, viewMonth, day);
                    const isSelected = ymd === value.trim();
                    const isToday = ymd === todayStr;
                    return (
                      <View key={ymd} style={styles.dayCellWrap}>
                        <Pressable
                          style={[
                            styles.dayCell,
                            isToday && !isSelected && styles.dayCellToday,
                            isSelected && styles.dayCellSelected,
                          ]}
                          onPress={() => {
                            onChange(ymd);
                            setOpen(false);
                          }}
                        >
                          <Text
                            style={[
                              styles.dayText,
                              isToday && !isSelected && styles.dayTextToday,
                              isSelected && styles.dayTextSelected,
                            ]}
                          >
                            {day}
                          </Text>
                        </Pressable>
                      </View>
                    );
                  })}
                </View>
              </>
            )}

            {allowClear && value.trim() ? (
              <Pressable
                style={styles.clearBtn}
                onPress={() => {
                  onChange('');
                  setOpen(false);
                }}
              >
                <Text style={styles.clearBtnText}>
                  {isEn ? 'Clear date' : '清除日期'}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      </Modal>
    </>
  );
}

const createStyles = (COLORS: ThemeColors) =>
  StyleSheet.create({
    trigger: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: COLORS.surfaceSoft,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: RADIUS.sm,
      paddingHorizontal: 12,
      paddingVertical: 10,
      minHeight: 40,
    },
    triggerCompact: {
      gap: 5,
      paddingHorizontal: 8,
      paddingVertical: 6,
      minHeight: 32,
      borderRadius: 6,
      backgroundColor: COLORS.surface,
    },
    triggerPressed: {
      opacity: 0.78,
    },
    triggerText: {
      flex: 1,
      color: COLORS.textPrimary,
      fontSize: 13.5,
      fontVariant: ['tabular-nums'],
    },
    triggerTextCompact: {
      fontSize: 12,
    },
    triggerPlaceholder: {
      color: COLORS.textMuted,
    },
    backdrop: {
      flex: 1,
      backgroundColor: COLORS.overlay,
      justifyContent: 'center',
      padding: SPACING.lg,
    },
    card: {
      backgroundColor: COLORS.surface,
      borderRadius: RADIUS.lg,
      borderWidth: 1,
      borderColor: COLORS.border,
      padding: SPACING.lg,
      gap: 12,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    headerRight: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    title: {
      flex: 1,
      color: COLORS.textPrimary,
      fontSize: 16,
      fontWeight: '700',
    },
    todayBtn: {
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: RADIUS.pill,
      backgroundColor: COLORS.accentSoft,
      borderWidth: 1,
      borderColor: COLORS.accent,
    },
    todayBtnText: {
      color: COLORS.accent,
      fontSize: 12,
      fontWeight: '600',
    },
    navRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    navArrow: {
      width: 34,
      height: 34,
      borderRadius: RADIUS.sm,
      backgroundColor: COLORS.surfaceSoft,
      borderWidth: 1,
      borderColor: COLORS.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    monthToggle: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: RADIUS.sm,
      backgroundColor: COLORS.surfaceSoft,
    },
    monthLabel: {
      color: COLORS.textPrimary,
      fontSize: 15,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
    },
    ymPanel: {
      gap: 10,
      paddingVertical: 4,
    },
    yearRow: {
      gap: 6,
      paddingHorizontal: 2,
    },
    ymChip: {
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: RADIUS.sm,
      backgroundColor: COLORS.surfaceSoft,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    ymChipActive: {
      backgroundColor: COLORS.accent,
      borderColor: COLORS.accent,
    },
    ymChipText: {
      color: COLORS.textSecondary,
      fontSize: 13,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
    },
    ymChipTextActive: {
      color: COLORS.accentText,
      fontWeight: '700',
    },
    monthGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
    },
    monthCell: {
      width: '23%',
      flexGrow: 1,
      paddingVertical: 10,
      borderRadius: RADIUS.sm,
      backgroundColor: COLORS.surfaceSoft,
      borderWidth: 1,
      borderColor: COLORS.border,
      alignItems: 'center',
    },
    weekRow: {
      flexDirection: 'row',
    },
    weekCell: {
      width: '14.285%',
      textAlign: 'center',
      color: COLORS.textMuted,
      fontSize: 12,
      fontWeight: '600',
      paddingVertical: 4,
    },
    daysGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
    },
    dayCellWrap: {
      width: '14.285%',
      aspectRatio: 1.05,
      padding: 2,
    },
    dayCell: {
      flex: 1,
      borderRadius: RADIUS.sm,
      alignItems: 'center',
      justifyContent: 'center',
    },
    dayCellToday: {
      borderWidth: 1,
      borderColor: COLORS.accent,
    },
    dayCellSelected: {
      backgroundColor: COLORS.accent,
    },
    dayText: {
      color: COLORS.textPrimary,
      fontSize: 14,
      fontWeight: '500',
      fontVariant: ['tabular-nums'],
    },
    dayTextToday: {
      color: COLORS.accent,
      fontWeight: '700',
    },
    dayTextSelected: {
      color: COLORS.accentText,
      fontWeight: '700',
    },
    clearBtn: {
      paddingVertical: 9,
      borderRadius: RADIUS.sm,
      backgroundColor: COLORS.surfaceSoft,
      borderWidth: 1,
      borderColor: COLORS.border,
      alignItems: 'center',
    },
    clearBtnText: {
      color: COLORS.textSecondary,
      fontSize: 13,
      fontWeight: '600',
    },
  });
