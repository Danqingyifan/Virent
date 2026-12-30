import React, { useMemo, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { ItemThumbnail } from '@/components/ItemThumbnail';
import { WearBar } from '@/components/WearBar';
import { formatCents } from '@/engine/finance';
import { itemDisplayName } from '@/i18n/itemName';
import { rentalMessages as copy } from '@/i18n/messages/rental';
import { useTranslation } from '@/i18n/useTranslation';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import {
  formatShortDate,
  PLATFORM_META,
  RADIUS,
  SPACING,
  type ThemeColors,
} from '@/theme/tokens';
import type { AssetRecord, ItemDictionaryRecord } from '@/types/domain';

interface ManualAssetPickerProps {
  label: string;
  assets: AssetRecord[];
  dictionaryMap: Record<string, ItemDictionaryRecord>;
  selectedAsset: AssetRecord | null | undefined;
  onSelectAsset: (assetId: string) => void;
  search: string;
  onChangeSearch: (value: string) => void;
  emptyText: string;
  showMissingCost?: boolean;
}

export function ManualAssetPicker({
  label,
  assets,
  dictionaryMap,
  selectedAsset,
  onSelectAsset,
  search,
  onChangeSearch,
  emptyText,
  showMissingCost = false,
}: ManualAssetPickerProps) {
  const { language, t } = useTranslation();
  const { colors, statusMeta } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [expanded, setExpanded] = useState(false);

  const displayAssets = useMemo(() => assets.slice(0, 40), [assets]);

  const renderAssetMeta = (a: AssetRecord) => {
    const parts: string[] = [];
    if (a.paintWear !== null) {
      parts.push(
        `${a.paintWear.toFixed(4)}${a.paintSeed !== null ? ` #${a.paintSeed}` : ''}`,
      );
    }
    if (showMissingCost && (a.costSource === 'UNLINKED' || a.purchaseCostCents <= 0)) {
      parts.push(t(copy.unlinkedHint));
    } else if (a.purchaseCostCents > 0) {
      parts.push(formatCents(a.purchaseCostCents));
    }
    parts.push(formatShortDate(a.purchaseTime));
    if (a.purchasePlatform) {
      parts.push(t(PLATFORM_META[a.purchasePlatform].short));
    }
    return parts.join(' · ');
  };

  if (assets.length === 0 && !selectedAsset) {
    return (
      <View style={styles.section}>
        <Text style={styles.label}>{label}</Text>
        <Text style={styles.emptyHint}>{emptyText}</Text>
      </View>
    );
  }

  return (
    <View style={styles.section}>
      <View style={styles.labelRow}>
        <Text style={styles.label}>{label}</Text>
        <Text style={styles.countText}>{assets.length}</Text>
      </View>

      <Pressable
        onPress={() => setExpanded((v) => !v)}
        style={({ pressed }) => [
          styles.selectedCard,
          expanded && styles.selectedCardOpen,
          pressed && styles.pressed,
        ]}
      >
        <ItemThumbnail
          dict={selectedAsset ? dictionaryMap[selectedAsset.canonicalId] : undefined}
          width={48}
          height={38}
          borderless
        />
        <View style={styles.selectedBody}>
          <View style={styles.selectedTitleRow}>
            <Text style={styles.selectedTitle} numberOfLines={1}>
              {selectedAsset
                ? itemDisplayName(
                    language,
                    dictionaryMap[selectedAsset.canonicalId],
                    selectedAsset.canonicalId,
                  )
                : t(copy.chooseItem)}
            </Text>
            {selectedAsset ? (
              <View
                style={[
                  styles.statusDot,
                  { backgroundColor: statusMeta[selectedAsset.status].color },
                ]}
              />
            ) : null}
          </View>
          {selectedAsset ? (
            <>
              <Text style={styles.selectedMeta} numberOfLines={1}>
                {renderAssetMeta(selectedAsset)}
              </Text>
              {selectedAsset.paintWear !== null ? (
                <View style={styles.wearWrap}>
                  <WearBar wear={selectedAsset.paintWear} height={2.5} />
                </View>
              ) : null}
            </>
          ) : null}
        </View>
        <View style={styles.changePill}>
          <Text style={styles.changeText}>
            {expanded ? t(copy.donePicking) : t(copy.changeHolding)}
          </Text>
          <Ionicons
            name={expanded ? 'chevron-up' : 'chevron-down'}
            size={13}
            color={colors.textSecondary}
          />
        </View>
      </Pressable>

      {expanded ? (
        <View style={styles.dropdownBox}>
          <View style={styles.searchRow}>
            <Ionicons name="search-outline" size={14} color={colors.textMuted} />
            <TextInput
              value={search}
              onChangeText={onChangeSearch}
              placeholder={t(copy.search)}
              placeholderTextColor={colors.textMuted}
              style={styles.searchInput}
              autoCapitalize="none"
              autoCorrect={false}
            />
            {search.length > 0 ? (
              <Pressable hitSlop={8} onPress={() => onChangeSearch('')}>
                <Ionicons name="close-circle" size={15} color={colors.textMuted} />
              </Pressable>
            ) : null}
          </View>
          <ScrollView
            style={styles.listScroll}
            nestedScrollEnabled
            keyboardShouldPersistTaps="handled"
          >
            {displayAssets.length === 0 ? (
              <Text style={styles.noMatchText}>{emptyText}</Text>
            ) : (
              displayAssets.map((a, idx) => {
                const active = a.id === selectedAsset?.id;
                const statusInfo = statusMeta[a.status];
                return (
                  <Pressable
                    key={a.id}
                    onPress={() => {
                      onSelectAsset(a.id);
                      setExpanded(false);
                    }}
                    style={({ pressed }) => [
                      styles.optionRow,
                      idx > 0 && styles.optionDivider,
                      active && styles.optionActive,
                      pressed && styles.pressed,
                    ]}
                  >
                    <ItemThumbnail
                      dict={dictionaryMap[a.canonicalId]}
                      width={44}
                      height={34}
                      borderless
                    />
                    <View style={styles.optionBody}>
                      <View style={styles.optionTitleRow}>
                        <Text
                          style={[
                            styles.optionTitle,
                            active && styles.optionTitleActive,
                          ]}
                          numberOfLines={1}
                        >
                          {itemDisplayName(
                            language,
                            dictionaryMap[a.canonicalId],
                            a.canonicalId,
                          )}
                        </Text>
                        <Text
                          style={[
                            styles.optionStatus,
                            { color: statusInfo.color },
                          ]}
                        >
                          {t(statusInfo.label)}
                        </Text>
                      </View>
                      <Text style={styles.optionMeta} numberOfLines={1}>
                        {renderAssetMeta(a)}
                      </Text>
                      {a.paintWear !== null ? (
                        <View style={styles.wearWrap}>
                          <WearBar wear={a.paintWear} height={2} />
                        </View>
                      ) : null}
                    </View>
                    {active ? (
                      <Ionicons
                        name="checkmark"
                        size={16}
                        color={colors.accent}
                      />
                    ) : null}
                  </Pressable>
                );
              })
            )}
          </ScrollView>
        </View>
      ) : null}
    </View>
  );
}

const createStyles = (COLORS: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
  section: {
    marginBottom: SPACING.xs,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: SPACING.sm,
    marginBottom: 6,
  },
  label: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textSecondary,
    marginTop: 0,
    marginBottom: 0,
  },
  countText: {
    fontSize: 11,
    color: COLORS.textMuted,
    fontVariant: ['tabular-nums'],
  },
  emptyHint: {
    fontSize: 12,
    color: COLORS.amber,
    paddingVertical: 8,
  },
  selectedCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  selectedCardOpen: {
    borderColor: COLORS.borderActive,
  },
  pressed: {
    opacity: 0.78,
  },
  selectedBody: {
    flex: 1,
    gap: 3,
  },
  selectedTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  selectedTitle: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '600',
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  selectedMeta: {
    color: COLORS.textMuted,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  wearWrap: {
    marginTop: 1,
    maxWidth: 180,
  },
  changePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: RADIUS.sm,
    backgroundColor: isDark ? COLORS.surfaceElevated : COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  changeText: {
    color: COLORS.textSecondary,
    fontSize: 11,
    fontWeight: '600',
  },
  dropdownBox: {
    marginTop: 6,
    backgroundColor: isDark ? COLORS.bg : COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderActive,
    borderRadius: RADIUS.md,
    overflow: 'hidden',
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    backgroundColor: isDark ? COLORS.surfaceSoft : COLORS.bg,
  },
  searchInput: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: 12.5,
    paddingVertical: 0,
  },
  listScroll: {
    maxHeight: 220,
  },
  noMatchText: {
    color: COLORS.textMuted,
    fontSize: 12,
    textAlign: 'center',
    paddingVertical: 16,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  optionDivider: {
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  optionActive: {
    backgroundColor: COLORS.accentSoft,
  },
  optionBody: {
    flex: 1,
    gap: 2,
  },
  optionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  optionTitle: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: 12.5,
    fontWeight: '500',
  },
  optionTitleActive: {
    fontWeight: '700',
  },
  optionStatus: {
    fontSize: 10,
    fontWeight: '600',
  },
  optionMeta: {
    color: COLORS.textMuted,
    fontSize: 10.5,
    fontVariant: ['tabular-nums'],
  },
});
