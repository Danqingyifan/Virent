import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { IgnoredEntryRecord } from '@/db/repositories/portfolioRepo';
import { formatCents } from '@/engine/finance';
import { useDragMultiSelect } from '@/hooks/useDragMultiSelect';
import { itemDisplayName } from '@/i18n/itemName';
import { settingsMessages as copy } from '@/i18n/messages/settings';
import { localizeStoredNote } from '@/i18n/storedText';
import { useTranslation } from '@/i18n/useTranslation';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import {
  formatShortDate,
  PLATFORM_META,
  RADIUS,
  SPACING,
  type ThemeColors,
} from '@/theme/tokens';
import type { ItemDictionaryRecord } from '@/types/domain';

interface RecycleBinCardProps {
  ignoredEntries: IgnoredEntryRecord[];
  dictionaryMap: Record<string, ItemDictionaryRecord>;
  onRestoreEntry: (entry: IgnoredEntryRecord) => void;
  onBatchRestoreEntries: (entries: IgnoredEntryRecord[]) => number;
  onClearAll: () => void;
  onDraggingChange?: (dragging: boolean) => void;
  backHandlerRef?: React.MutableRefObject<(() => boolean) | null>;
}

export function RecycleBinCard({
  ignoredEntries,
  dictionaryMap,
  onRestoreEntry,
  onBatchRestoreEntries,
  onClearAll,
  onDraggingChange,
  backHandlerRef,
}: RecycleBinCardProps) {
  const { language, t } = useTranslation();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [recycleSearch, setRecycleSearch] = useState('');
  const [recycleSelectMode, setRecycleSelectMode] = useState(false);
  const [selectedRecycleKeys, setSelectedRecycleKeys] = useState<Set<string>>(
    () => new Set(),
  );

  const filteredRecycleEntries = useMemo(() => {
    const q = recycleSearch.trim().toLowerCase();
    return ignoredEntries.filter((item) => {
      if (!q) return true;
      const displayItemName =
        item.canonicalId && dictionaryMap[item.canonicalId]
          ? itemDisplayName(language, dictionaryMap[item.canonicalId], item.canonicalId)
          : item.itemName ?? '';
      const localizedReason = localizeStoredNote(language, item.reason);
      return (
        displayItemName.toLowerCase().includes(q) ||
        (item.itemName ?? '').toLowerCase().includes(q) ||
        (item.platform ?? '').toLowerCase().includes(q) ||
        item.externalId.toLowerCase().includes(q) ||
        localizedReason.toLowerCase().includes(q) ||
        (item.reason ?? '').toLowerCase().includes(q)
      );
    });
  }, [dictionaryMap, ignoredEntries, language, recycleSearch]);

  const orderedRecycleKeyGroups = useMemo(
    () => filteredRecycleEntries.map((item) => [`${item.kind}:${item.key}`]),
    [filteredRecycleEntries],
  );

  const {
    isDragging,
    bindContainer,
    bindScroller,
    containerResponderProps,
    handleScroll,
    handleContentSizeChange,
    registerRowLayout,
    pruneRowLayouts,
    setListOriginY,
    startDragAtIndex,
    endDrag,
  } = useDragMultiSelect({
    orderedKeyGroups: orderedRecycleKeyGroups,
    selectedKeys: selectedRecycleKeys,
    columns: 1,
    onEnterSelectionMode: () => setRecycleSelectMode(true),
    onSelectionChange: setSelectedRecycleKeys,
    topEdgeZone: 48,
    bottomEdgeZone: 56,
  });

  useEffect(() => {
    pruneRowLayouts(filteredRecycleEntries.length);
  }, [filteredRecycleEntries.length, pruneRowLayouts]);

  useEffect(() => {
    onDraggingChange?.(isDragging);
  }, [isDragging, onDraggingChange]);

  useEffect(() => {
    if (!backHandlerRef) return;
    backHandlerRef.current = () => {
      if (!recycleSelectMode) return false;
      endDrag();
      setRecycleSelectMode(false);
      setSelectedRecycleKeys(new Set());
      return true;
    };
    return () => {
      backHandlerRef.current = null;
    };
  }, [backHandlerRef, endDrag, recycleSelectMode]);

  const catLabel = (cat: 'ASSET' | 'BUY' | 'SELL' | 'RENTAL' | 'STEAM') =>
    cat === 'ASSET'
      ? t(copy.recycleCatAsset)
      : cat === 'BUY'
        ? t(copy.recycleCatBuy)
        : cat === 'SELL'
          ? t(copy.recycleCatSell)
          : cat === 'RENTAL'
            ? t(copy.recycleCatRental)
            : t(copy.recycleCatSteam);

  const keyOf = (item: IgnoredEntryRecord) => `${item.kind}:${item.key}`;
  const selectedFiltered = filteredRecycleEntries.filter((item) =>
    selectedRecycleKeys.has(keyOf(item)),
  );
  const allFilteredSelected =
    filteredRecycleEntries.length > 0 &&
    selectedFiltered.length === filteredRecycleEntries.length;

  const toggleRecycleKey = (k: string) => {
    setSelectedRecycleKeys((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  };

  return (
    <View style={styles.card}>
      <Text style={styles.hint}>{t(copy.recycleBinHint)}</Text>
      <TextInput
        value={recycleSearch}
        onChangeText={setRecycleSearch}
        placeholder={t(copy.recycleBinSearchPlaceholder)}
        placeholderTextColor={colors.textMuted}
        style={styles.searchInput}
        autoCapitalize="none"
        autoCorrect={false}
      />
      {filteredRecycleEntries.length === 0 ? (
        <Text style={styles.emptyText}>{t(copy.recycleBinEmpty)}</Text>
      ) : (
        <>
          <View style={styles.actionBar}>
            {recycleSelectMode ? (
              <>
                <Text style={styles.subMeta}>
                  {t(copy.recycleSelectedCount, selectedFiltered.length)}
                </Text>
                <View style={styles.inlineRow}>
                  <Pressable
                    hitSlop={6}
                    onPress={() => {
                      if (allFilteredSelected) {
                        setSelectedRecycleKeys(new Set());
                      } else {
                        setSelectedRecycleKeys(
                          new Set(filteredRecycleEntries.map(keyOf)),
                        );
                      }
                    }}
                  >
                    <Text style={styles.actionLink}>
                      {allFilteredSelected
                        ? t(copy.recycleClearCurrent)
                        : t(copy.recycleSelectAllCurrent)}
                    </Text>
                  </Pressable>
                  <Pressable
                    hitSlop={6}
                    onPress={() => {
                      endDrag();
                      setRecycleSelectMode(false);
                      setSelectedRecycleKeys(new Set());
                    }}
                  >
                    <Text style={styles.subMeta}>{t(copy.cancel)}</Text>
                  </Pressable>
                </View>
              </>
            ) : (
              <Pressable
                style={{ marginLeft: 'auto' }}
                hitSlop={6}
                onPress={() => {
                  setRecycleSelectMode(true);
                  setSelectedRecycleKeys(new Set());
                }}
              >
                <Text style={styles.actionLink}>{t(copy.recycleMultiSelect)}</Text>
              </Pressable>
            )}
          </View>
          <View
            ref={bindContainer}
            style={styles.scrollWrap}
            {...containerResponderProps}
          >
            <ScrollView
              ref={bindScroller}
              style={styles.scrollWrap}
              nestedScrollEnabled
              scrollEnabled={!isDragging}
              scrollEventThrottle={16}
              onScroll={handleScroll}
              onContentSizeChange={handleContentSizeChange}
            >
              <View
                onLayout={(e) => setListOriginY(e.nativeEvent.layout.y)}
              >
                {filteredRecycleEntries.map((item, idx) => {
                  const rk = keyOf(item);
                  const checked = selectedRecycleKeys.has(rk);
                  return (
                    <View
                      key={rk}
                      onLayout={(e) =>
                        registerRowLayout(
                          idx,
                          e.nativeEvent.layout.y,
                          e.nativeEvent.layout.height,
                        )
                      }
                    >
                      <Pressable
                        style={[
                          styles.row,
                          recycleSelectMode &&
                            checked && { backgroundColor: colors.accentSoft },
                        ]}
                        delayLongPress={260}
                        onLongPress={() =>
                          startDragAtIndex(idx, recycleSelectMode)
                        }
                        onPress={() => {
                          if (recycleSelectMode) toggleRecycleKey(rk);
                        }}
                      >
                        {recycleSelectMode ? (
                          <Ionicons
                            name={checked ? 'checkmark-circle' : 'ellipse-outline'}
                            size={18}
                            color={checked ? colors.accent : colors.textMuted}
                          />
                        ) : null}
                        <View style={{ flex: 1 }}>
                          <View style={styles.nameRow}>
                            <Text style={styles.itemName} numberOfLines={1}>
                              {item.canonicalId && dictionaryMap[item.canonicalId]
                                ? itemDisplayName(
                                    language,
                                    dictionaryMap[item.canonicalId],
                                    item.canonicalId,
                                  )
                                : item.itemName || item.externalId}
                            </Text>
                            {item.hasSnapshot ? (
                              <View style={styles.snapshotPill}>
                                <Text style={styles.snapshotText}>
                                  {t(copy.recycleSnapshotBadge)}
                                </Text>
                              </View>
                            ) : null}
                          </View>
                          <Text style={styles.itemSub} numberOfLines={2}>
                            {[
                              item.platform
                                ? item.platform in PLATFORM_META
                                  ? t(
                                      PLATFORM_META[
                                        item.platform as keyof typeof PLATFORM_META
                                      ].short,
                                    )
                                  : item.platform
                                : null,
                              catLabel(item.category),
                              item.hasSnapshot &&
                              ((item.linkedTradeCount ?? 0) > 0 ||
                                (item.linkedRentalCount ?? 0) > 0)
                                ? t(
                                    copy.recycleOrderCountSummary,
                                    item.linkedTradeCount ?? 0,
                                    item.linkedRentalCount ?? 0,
                                  )
                                : null,
                              item.amountCents && item.amountCents > 0
                                ? formatCents(item.amountCents)
                                : null,
                              item.reason
                                ? localizeStoredNote(language, item.reason)
                                : null,
                              item.ignoredAt > 0
                                ? formatShortDate(item.ignoredAt)
                                : null,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </Text>
                        </View>
                        {recycleSelectMode ? null : (
                          <Pressable
                            style={styles.restoreBtn}
                            onPress={() => {
                              onRestoreEntry(item);
                              Alert.alert(
                                t(copy.recycleBinRestoredTitle),
                                item.hasSnapshot
                                  ? t(copy.recycleSnapshotRestoredMsg)
                                  : t(copy.recycleBinRestoredMsg),
                              );
                            }}
                          >
                            <Text style={styles.restoreText}>
                              {t(copy.recycleBinRestore)}
                            </Text>
                          </Pressable>
                        )}
                      </Pressable>
                    </View>
                  );
                })}
              </View>
            </ScrollView>
          </View>
          {recycleSelectMode && selectedFiltered.length > 0 ? (
            <Pressable
              style={styles.primaryBtn}
              onPress={() => {
                const snapshotCount = selectedFiltered.filter(
                  (i) => i.hasSnapshot,
                ).length;
                const count = onBatchRestoreEntries(selectedFiltered);
                setRecycleSelectMode(false);
                setSelectedRecycleKeys(new Set());
                Alert.alert(
                  t(copy.recycleBinRestoredTitle),
                  snapshotCount > 0
                    ? t(
                        copy.recycleBatchSnapshotRestoredMsg,
                        count,
                        snapshotCount,
                      )
                    : t(copy.recycleBatchRestoredMsg, count),
                );
              }}
            >
              <Text style={styles.primaryBtnText}>
                {t(copy.recycleBatchRestore, selectedFiltered.length)}
              </Text>
            </Pressable>
          ) : null}
        </>
      )}
      {ignoredEntries.length > 0 ? (
        <Pressable
          style={styles.clearBtn}
          onPress={() =>
            Alert.alert(
              t(copy.recycleBinClearConfirmTitle),
              t(copy.recycleBinClearConfirmMsg),
              [
                { text: t(copy.cancel), style: 'cancel' },
                {
                  text: t(copy.confirmClear),
                  style: 'destructive',
                  onPress: () => {
                    onClearAll();
                    Alert.alert(
                      t(copy.recycleBinTitle),
                      t(copy.recycleBinClearedMsg),
                    );
                  },
                },
              ],
            )
          }
        >
          <Text style={styles.clearBtnText}>{t(copy.recycleBinClearAll)}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const createStyles = (COLORS: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.lg,
    gap: 10,
  },
  hint: {
    color: COLORS.textMuted,
    fontSize: 11.5,
    lineHeight: 16,
  },
  searchInput: {
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
    color: COLORS.textPrimary,
    fontSize: 12.5,
  },
  emptyText: {
    color: COLORS.textMuted,
    fontSize: 12,
    textAlign: 'center',
    paddingVertical: 14,
  },
  actionBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 2,
  },
  actionLink: {
    color: COLORS.accent,
    fontSize: 12,
    fontWeight: '600',
  },
  inlineRow: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
  },
  subMeta: {
    color: COLORS.textMuted,
    fontSize: 11,
  },
  scrollWrap: {
    maxHeight: 320,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  itemName: {
    flexShrink: 1,
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '600',
  },
  snapshotPill: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
    backgroundColor: COLORS.greenSoft,
    borderWidth: 1,
    borderColor: isDark
      ? 'rgba(16, 185, 129, 0.35)'
      : 'rgba(5, 150, 105, 0.32)',
  },
  snapshotText: {
    color: COLORS.green,
    fontSize: 9.5,
    fontWeight: '700',
  },
  itemSub: {
    color: COLORS.textMuted,
    fontSize: 11,
    marginTop: 2,
  },
  restoreBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1,
    borderColor: COLORS.accent,
  },
  restoreText: {
    color: COLORS.accent,
    fontSize: 12,
    fontWeight: '600',
  },
  primaryBtn: {
    backgroundColor: COLORS.accent,
    borderRadius: RADIUS.sm,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    color: COLORS.accentText,
    fontSize: 13,
    fontWeight: '700',
  },
  clearBtn: {
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: isDark
      ? 'rgba(239, 68, 68, 0.45)'
      : 'rgba(220, 38, 38, 0.38)',
    borderRadius: RADIUS.sm,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  clearBtnText: {
    color: COLORS.red,
    fontSize: 13,
    fontWeight: '600',
  },
});
