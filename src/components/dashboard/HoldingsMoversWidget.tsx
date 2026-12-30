import React, { useCallback, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Line, Polyline } from 'react-native-svg';
import { ItemThumbnail } from '@/components/ItemThumbnail';
import {
  MinimalDropdown,
  type MinimalDropdownOption,
} from '@/components/MinimalDropdown';
import { formatCents } from '@/engine/finance';
import {
  type HoldingMoverRow,
  type HoldingMoverSortKey,
  sortHoldingMovers,
} from '@/engine/holdingsMovers';
import type { NavRangeKey } from '@/engine/navHistory';
import { itemDisplayName } from '@/i18n/itemName';
import { dashboardMessages as copy } from '@/i18n/messages/dashboard';
import { useTranslation } from '@/i18n/useTranslation';
import type { ItemDictionaryRecord } from '@/types/domain';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import type { ThemeColors } from '@/theme/tokens';

interface HoldingsMoversWidgetProps {
  rows: readonly HoldingMoverRow[];
  dictionaryMap: Record<string, ItemDictionaryRecord>;
  navRange: NavRangeKey;
}

const DEFAULT_VISIBLE_COUNT = 10;
const SPARK_W = 46;
const SPARK_H = 26;
const SPARK_PAD = 2;

function shortMoverName(name: string): string {
  return name.replace(/\s*[（(][^）)]+[）)]\s*$/, '').trim();
}

const MiniSparkline = React.memo(function MiniSparkline({
  values,
  xFractions,
  baseline,
  color,
}: {
  values: readonly number[];
  xFractions?: readonly number[];
  baseline: number | null;
  color: string;
}) {
  const { colors: COLORS, isDark } = useTheme();
  const geom = useMemo(() => {
    if (values.length < 2) return null;
    const all = baseline !== null ? [...values, baseline] : values;
    const rawMin = Math.min(...all);
    const rawMax = Math.max(...all);
    const span = Math.max(rawMax - rawMin, 1);
    const minV = rawMin - span * 0.08;
    const maxV = rawMax + span * 0.08;
    const usableH = SPARK_H - SPARK_PAD * 2;
    const toY = (v: number) =>
      SPARK_PAD + (1 - (v - minV) / (maxV - minV)) * usableH;
    const useFractions =
      Array.isArray(xFractions) && xFractions.length === values.length;

    const polyPoints = values
      .map((v, i) => {
        const frac = useFractions
          ? Math.max(0, Math.min(1, xFractions[i]))
          : i / (values.length - 1);
        return `${(frac * SPARK_W).toFixed(1)},${toY(v).toFixed(1)}`;
      })
      .join(' ');
    const baseY = baseline !== null ? toY(baseline) : SPARK_H / 2;
    return { polyPoints, baseY };
  }, [baseline, values, xFractions]);

  if (!geom) {
    return (
      <Svg width={SPARK_W} height={SPARK_H}>
        <Line
          x1={0}
          y1={SPARK_H / 2}
          x2={SPARK_W}
          y2={SPARK_H / 2}
          stroke={COLORS.borderActive}
          strokeDasharray="2 3"
          strokeWidth={1}
        />
      </Svg>
    );
  }

  return (
    <Svg width={SPARK_W} height={SPARK_H}>
      <Line
        x1={0}
        y1={geom.baseY}
        x2={SPARK_W}
        y2={geom.baseY}
        stroke={COLORS.textMuted}
        strokeOpacity={isDark ? 0.45 : 0.35}
        strokeDasharray="2 3"
        strokeWidth={1}
      />
      <Polyline
        points={geom.polyPoints}
        fill="none"
        stroke={color}
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
});

interface MoverRowProps {
  row: HoldingMoverRow;
  dict?: ItemDictionaryRecord;
  displayName: string;
  showDivider: boolean;
  onPress: (assetId: string) => void;
}

const MoverRow = React.memo(function MoverRow({
  row,
  dict,
  displayName,
  showDivider,
  onPress,
}: MoverRowProps) {
  const { colors: COLORS } = useTheme();
  const styles = useThemedStyles(createStyles);
  const hasDelta = row.deltaCents !== null;
  const isPositive = (row.deltaCents ?? 0) >= 0;
  const accentColor = !hasDelta
    ? COLORS.textMuted
    : isPositive
      ? COLORS.green
      : COLORS.red;
  const pctStr =
    row.deltaPct !== null
      ? ` ${row.deltaPct >= 0 ? '+' : ''}${row.deltaPct.toFixed(1)}%`
      : '';

  return (
    <Pressable
      style={({ pressed }) => [
        styles.row,
        showDivider && styles.rowDivider,
        pressed && styles.rowPressed,
      ]}
      onPress={() => onPress(row.representativeAssetId)}
    >
      <ItemThumbnail dict={dict} size={36} />
      <View style={styles.nameCol}>
        <Text style={styles.itemName} numberOfLines={1}>
          {displayName}
        </Text>
        <Text style={styles.itemSub} numberOfLines={1}>
          {`${row.count} · ${formatCents(row.unitValueCents)}`}
        </Text>
      </View>
      <View style={styles.sparkCol}>
        <MiniSparkline
          values={row.sparklineValues}
          xFractions={row.sparklineXFractions}
          baseline={row.baselineValue}
          color={accentColor}
        />
      </View>
      <View style={styles.valueCol}>
        <Text style={styles.totalVal} numberOfLines={1}>
          {formatCents(row.totalValueCents)}
        </Text>
        <Text
          style={[styles.deltaText, { color: accentColor }]}
          numberOfLines={1}
        >
          {hasDelta
            ? `${formatCents(row.deltaCents ?? 0, { showSign: true })}${pctStr}`
            : '--'}
        </Text>
      </View>
    </Pressable>
  );
});

export const HoldingsMoversWidget = React.memo(function HoldingsMoversWidget({
  rows,
  dictionaryMap,
  navRange,
}: HoldingsMoversWidgetProps) {
  const { language, t } = useTranslation();
  const { colors: COLORS } = useTheme();
  const styles = useThemedStyles(createStyles);
  const router = useRouter();
  const [sortKey, setSortKey] = useState<HoldingMoverSortKey>('VALUE_DESC');
  const [expanded, setExpanded] = useState(false);

  const sortOptions = useMemo<MinimalDropdownOption<HoldingMoverSortKey>[]>(
    () => [
      { value: 'VALUE_DESC', label: t(copy.sortValueDesc) },
      { value: 'PCT_DESC', label: t(copy.sortPctDesc) },
      { value: 'PCT_ASC', label: t(copy.sortPctAsc) },
      { value: 'DELTA_DESC', label: t(copy.sortDeltaDesc) },
      { value: 'DELTA_ASC', label: t(copy.sortDeltaAsc) },
      { value: 'NAME_ASC', label: t(copy.sortNameAsc) },
    ],
    [t],
  );

  const sortedRows = useMemo(
    () =>
      sortHoldingMovers(rows, sortKey, (canonicalId) =>
        shortMoverName(
          itemDisplayName(language, dictionaryMap[canonicalId], canonicalId),
        ),
      ),
    [dictionaryMap, language, rows, sortKey],
  );

  const visibleRows = expanded
    ? sortedRows
    : sortedRows.slice(0, DEFAULT_VISIBLE_COUNT);
  const canExpand = sortedRows.length > DEFAULT_VISIBLE_COUNT;

  const handleOpenAsset = useCallback(
    (assetId: string) => {
      router.push(`/asset/${assetId}`);
    },
    [router],
  );

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View style={styles.titleWrap}>
          <Text style={styles.title}>{t(copy.holdingsMoversTitle)}</Text>
          <Text style={styles.rangeTag}>{navRange}</Text>
        </View>
        <View style={styles.sortWrap}>
          <MinimalDropdown
            compact
            title={t(copy.moversSortTitle)}
            value={sortKey}
            options={sortOptions}
            onChange={setSortKey}
            active={sortKey !== 'VALUE_DESC'}
            flex={0}
          />
        </View>
      </View>

      {sortedRows.length === 0 ? (
        <Text style={styles.emptyText}>{t(copy.moversEmpty)}</Text>
      ) : (
        <>
          <View>
            {visibleRows.map((row, idx) => (
              <MoverRow
                key={row.canonicalId}
                row={row}
                dict={dictionaryMap[row.canonicalId]}
                displayName={shortMoverName(
                  itemDisplayName(
                    language,
                    dictionaryMap[row.canonicalId],
                    row.canonicalId,
                  ),
                )}
                showDivider={idx > 0}
                onPress={handleOpenAsset}
              />
            ))}
          </View>

          {canExpand ? (
            <Pressable
              style={styles.expandBtn}
              onPress={() => setExpanded((prev) => !prev)}
            >
              <Text style={styles.expandText}>
                {expanded
                  ? t(copy.moversCollapse)
                  : t(copy.moversShowAll, sortedRows.length)}
              </Text>
              <Ionicons
                name={expanded ? 'chevron-up' : 'chevron-down'}
                size={14}
                color={COLORS.textSecondary}
              />
            </Pressable>
          ) : null}
        </>
      )}
    </View>
  );
});

const createStyles = (COLORS: ThemeColors) =>
  StyleSheet.create({
    card: {
      backgroundColor: 'transparent',
      gap: 8,
    },
    header: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      justifyContent: 'space-between',
      columnGap: 8,
      rowGap: 6,
      marginBottom: 2,
    },
    titleWrap: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    title: {
      color: COLORS.textPrimary,
      fontSize: 17,
      fontWeight: '700',
      letterSpacing: -0.2,
      flexShrink: 1,
    },
    rangeTag: {
      color: COLORS.textMuted,
      fontSize: 11,
      fontWeight: '600',
      backgroundColor: COLORS.surface,
      borderWidth: 1,
      borderColor: COLORS.border,
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 6,
      overflow: 'hidden',
      fontVariant: ['tabular-nums'],
      flexShrink: 0,
    },
    sortWrap: {
      flexShrink: 0,
    },
    emptyText: {
      color: COLORS.textSecondary,
      fontSize: 12,
      paddingVertical: 8,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingVertical: 9,
    },
    rowDivider: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: COLORS.border,
    },
    rowPressed: {
      opacity: 0.72,
    },
    nameCol: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    itemName: {
      color: COLORS.textPrimary,
      fontSize: 13,
      fontWeight: '600',
    },
    itemSub: {
      color: COLORS.textMuted,
      fontSize: 11,
      fontVariant: ['tabular-nums'],
    },
    sparkCol: {
      width: SPARK_W,
      alignItems: 'center',
      justifyContent: 'center',
    },
    valueCol: {
      flexShrink: 0,
      alignItems: 'flex-end',
      gap: 2,
    },
    totalVal: {
      color: COLORS.textPrimary,
      fontSize: 13,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
    },
    deltaText: {
      fontSize: 10.5,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
    },
    expandBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 4,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: COLORS.border,
      paddingTop: 10,
      marginTop: 2,
    },
    expandText: {
      color: COLORS.textSecondary,
      fontSize: 12,
      fontWeight: '600',
    },
  });
