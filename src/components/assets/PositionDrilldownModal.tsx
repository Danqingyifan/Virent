import React from 'react';
import { Ionicons } from '@expo/vector-icons';
import {
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { ItemThumbnail } from '@/components/ItemThumbnail';
import { WearBar } from '@/components/WearBar';
import { formatCents, formatPercent } from '@/engine/finance';
import { itemDisplayName } from '@/i18n/itemName';
import { holdingsMessages as copy } from '@/i18n/messages/holdings';
import { useTranslation } from '@/i18n/useTranslation';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import {
  formatShortDate,
  PLATFORM_META,
  RADIUS,
  SPACING,
  type ThemeColors,
} from '@/theme/tokens';
import {
  type AssetComputedMetrics,
  type AssetPositionMetrics,
  type ItemDictionaryRecord,
  getAssetHoldingPurpose,
  parseAttachedStickers,
} from '@/types/domain';

interface PositionDrilldownModalProps {
  inspectingStack: AssetPositionMetrics | null;
  onClose: () => void;
  dictionaryMap: Record<string, ItemDictionaryRecord>;
  metricsByAssetId: Record<string, AssetComputedMetrics> | undefined;
  onOpenAsset: (assetId: string) => void;
  onRemoveAsset: (assetId: string) => void;
}

export function PositionDrilldownModal({
  inspectingStack,
  onClose,
  dictionaryMap,
  metricsByAssetId,
  onOpenAsset,
  onRemoveAsset,
}: PositionDrilldownModalProps) {
  const { colors: COLORS, statusMeta } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { language, t } = useTranslation();

  return (
    <Modal
      visible={inspectingStack !== null}
      animationType="slide"
      transparent
      onRequestClose={onClose}
    >
      <View style={styles.modalBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={styles.modalCard}>
          <View style={styles.grabber} />
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle} numberOfLines={1}>
              {inspectingStack
                ? `${itemDisplayName(language, dictionaryMap[inspectingStack.representative.canonicalId], inspectingStack.representative.canonicalId)} ×${inspectingStack.quantity}`
                : ''}
            </Text>
            <Pressable style={styles.closeBtn} hitSlop={8} onPress={onClose}>
              <Ionicons name="close" size={18} color={COLORS.textSecondary} />
            </Pressable>
          </View>
          {inspectingStack ? (
            <ScrollView
              contentContainerStyle={styles.stackModalBody}
              showsVerticalScrollIndicator={false}
            >
              {/* 2x2 Position KPI Grid */}
              <View style={styles.kpiGrid}>
                <View style={styles.kpiRow}>
                  <View style={styles.kpiBox}>
                    <Text style={styles.kpiLabel}>{t(copy.avgCostLabel)}</Text>
                    <Text style={styles.kpiValue}>
                      {inspectingStack.costedCount > 0
                        ? formatCents(inspectingStack.avgCostCents)
                        : '--'}
                    </Text>
                    <Text style={styles.kpiSub}>
                      {t(copy.totalCostSub, formatCents(inspectingStack.totalCostCents))}
                    </Text>
                  </View>
                  <View style={styles.kpiBox}>
                    <Text style={styles.kpiLabel}>{t(copy.unitValueLabel)}</Text>
                    <Text style={styles.kpiValue}>
                      {formatCents(inspectingStack.avgValueCents)}
                    </Text>
                    <Text style={styles.kpiSub}>
                      {t(copy.totalValueSub, formatCents(inspectingStack.totalValueCents))}
                    </Text>
                  </View>
                </View>
                <View style={styles.kpiRow}>
                  <View style={styles.kpiBox}>
                    <Text style={styles.kpiLabel}>{t(copy.positionAprLabel)}</Text>
                    <Text
                      style={[
                        styles.kpiValue,
                        {
                          color:
                            inspectingStack.comprehensiveApr === null
                              ? COLORS.textMuted
                              : inspectingStack.comprehensiveApr >= 0
                                ? COLORS.green
                                : COLORS.red,
                        },
                      ]}
                    >
                      {formatPercent(inspectingStack.comprehensiveApr, {
                        showSign: true,
                      })}
                    </Text>
                    <Text style={styles.kpiSub} numberOfLines={1}>
                      {t(
                        copy.positionRentalAprSub,
                        formatPercent(inspectingStack.realizedRentalApr),
                        (inspectingStack.occupancyRate * 100).toFixed(0),
                      )}
                    </Text>
                  </View>
                  <View style={styles.kpiBox}>
                    <Text style={styles.kpiLabel}>{t(copy.positionRentLabel)}</Text>
                    <Text style={styles.kpiValue}>
                      {formatCents(inspectingStack.totalNetRentCents)}
                    </Text>
                    <Text style={styles.kpiSub}>
                      {`${formatPercent(inspectingStack.paybackRatio)} · ${inspectingStack.totalRentalCount}`}
                    </Text>
                  </View>
                </View>
              </View>

              {/* Status Mix Chips */}
              <View style={styles.statusMixRow}>
                <Text style={styles.statusMixLabel}>{t(copy.positionStatusMix)}</Text>
                {inspectingStack.rentingCount > 0 ? (
                  <View
                    style={[
                      styles.statusMixChip,
                      { backgroundColor: statusMeta.RENTING.bg },
                    ]}
                  >
                    <Text
                      style={[
                        styles.statusMixText,
                        { color: statusMeta.RENTING.color },
                      ]}
                    >
                      {t(statusMeta.RENTING.label)} {inspectingStack.rentingCount}
                    </Text>
                  </View>
                ) : null}
                {inspectingStack.cooldownCount > 0 ? (
                  <View
                    style={[
                      styles.statusMixChip,
                      { backgroundColor: statusMeta.COOLDOWN.bg },
                    ]}
                  >
                    <Text
                      style={[
                        styles.statusMixText,
                        { color: statusMeta.COOLDOWN.color },
                      ]}
                    >
                      {t(statusMeta.COOLDOWN.label)} {inspectingStack.cooldownCount}
                    </Text>
                  </View>
                ) : null}
                {inspectingStack.availableCount > 0 ? (
                  <View
                    style={[
                      styles.statusMixChip,
                      { backgroundColor: statusMeta.IN_INVENTORY.bg },
                    ]}
                  >
                    <Text
                      style={[
                        styles.statusMixText,
                        { color: statusMeta.IN_INVENTORY.color },
                      ]}
                    >
                      {t(statusMeta.IN_INVENTORY.label)}{' '}
                      {inspectingStack.availableCount}
                    </Text>
                  </View>
                ) : null}
                {inspectingStack.settledCount > 0 ? (
                  <View
                    style={[
                      styles.statusMixChip,
                      { backgroundColor: statusMeta.SETTLED.bg },
                    ]}
                  >
                    <Text
                      style={[
                        styles.statusMixText,
                        { color: statusMeta.SETTLED.color },
                      ]}
                    >
                      {t(statusMeta.SETTLED.label)} {inspectingStack.settledCount}
                    </Text>
                  </View>
                ) : null}
              </View>

              {/* Option A Historical Closed Summary Banner */}
              {inspectingStack.historicalSettledCount > 0 ? (
                <View style={styles.historicalBanner}>
                  <Ionicons
                    name="archive-outline"
                    size={14}
                    color={COLORS.textSecondary}
                  />
                  <Text style={styles.historicalBannerText}>
                    {t(
                      copy.historicalClosedSummary,
                      inspectingStack.historicalSettledCount,
                      formatCents(
                        inspectingStack.historicalSettledRealizedPnlCents,
                        { showSign: true },
                      ),
                      formatCents(inspectingStack.lifetimeTotalPnlCents ?? 0, {
                        showSign: true,
                      }),
                    )}
                  </Text>
                </View>
              ) : null}

              <Text style={styles.lotSectionTitle}>
                {t(copy.lotListTitle, inspectingStack.quantity)}
              </Text>

              {/* C5-Style 2-Column Visual Lot Grid */}
              <View style={styles.lotGrid}>
                {inspectingStack.items.map((it, idx) => {
                  const lotMetrics = metricsByAssetId?.[it.id];
                  const lotStatusMeta = statusMeta[it.status];
                  const stickers = parseAttachedStickers(it.stickersJson);
                  const stickerCostCents = stickers.reduce(
                    (sum, s) => sum + Math.max(0, s.costCents),
                    0,
                  );
                  const displayName = itemDisplayName(
                    language,
                    dictionaryMap[it.canonicalId],
                    it.canonicalId,
                  );

                  return (
                    <Pressable
                      key={it.id}
                      style={({ pressed }) => [
                        styles.lotCard,
                        pressed && styles.lotCardPressed,
                      ]}
                      onPress={() => {
                        onClose();
                        onOpenAsset(it.id);
                      }}
                    >
                      {/* Top Image Stage */}
                      <View style={styles.lotStage}>
                        <ItemThumbnail
                          dict={dictionaryMap[it.canonicalId]}
                          width={118}
                          height={72}
                          borderless
                        />
                        <View
                          style={[
                            styles.lotStatusPill,
                            { backgroundColor: lotStatusMeta.bg },
                          ]}
                        >
                          <Text
                            style={[
                              styles.lotStatusText,
                              { color: lotStatusMeta.color },
                            ]}
                            numberOfLines={1}
                          >
                            {t(lotStatusMeta.label)}
                          </Text>
                        </View>
                        <View style={styles.lotSeedPill}>
                          <Text style={styles.lotSeedText}>
                            {it.paintSeed !== null ? `#${it.paintSeed}` : `#${idx + 1}`}
                          </Text>
                        </View>
                        <View
                          style={[
                            styles.lotPurposePill,
                            getAssetHoldingPurpose(it) === 'RENTAL' &&
                              styles.lotPurposeRentalPill,
                          ]}
                        >
                          <Text
                            style={[
                              styles.lotPurposeText,
                              getAssetHoldingPurpose(it) === 'RENTAL' &&
                                styles.lotPurposeRentalText,
                            ]}
                          >
                            {getAssetHoldingPurpose(it) === 'APPRECIATION'
                              ? t(copy.purposeAppreciation)
                              : t(copy.purposeRental)}
                          </Text>
                        </View>
                      </View>

                      {/* Wear Bar + Raw Float */}
                      {it.paintWear !== null ? (
                        <View style={styles.wearSection}>
                          <WearBar wear={it.paintWear} height={3} />
                          <Text style={styles.floatText} numberOfLines={1}>
                            {it.paintWearRaw || it.paintWear.toFixed(8)}
                          </Text>
                        </View>
                      ) : (
                        <View style={styles.wearSection}>
                          <Text style={styles.floatMutedText}>
                            {language === 'en' ? 'No float' : '无磨损'}
                          </Text>
                        </View>
                      )}

                      {/* Attached Stickers Strip */}
                      {stickers.length > 0 ? (
                        <View style={styles.stickerStrip}>
                          <View style={styles.stickerIcons}>
                            {stickers.slice(0, 4).map((stk) => (
                              <ItemThumbnail
                                key={stk.id}
                                dict={dictionaryMap[stk.canonicalId]}
                                width={20}
                                height={20}
                                borderless
                              />
                            ))}
                            {stickers.length > 4 ? (
                              <Text style={styles.stickerMore}>
                                +{stickers.length - 4}
                              </Text>
                            ) : null}
                          </View>
                          {stickerCostCents > 0 ? (
                            <Text style={styles.stickerCostText}>
                              +{formatCents(stickerCostCents)}
                            </Text>
                          ) : null}
                        </View>
                      ) : null}

                      {/* Footer Metadata */}
                      <View style={styles.lotFooter}>
                        <Text style={styles.lotName} numberOfLines={1}>
                          {displayName}
                        </Text>
                        <View style={styles.lotPriceRow}>
                          <Text style={styles.lotCostVal} numberOfLines={1}>
                            {it.purchaseCostCents > 0
                              ? formatCents(it.purchaseCostCents)
                              : t(copy.unlinkedSteam)}
                          </Text>
                          {lotMetrics ? (
                            <Text
                              style={[
                                styles.lotAprVal,
                                {
                                  color:
                                    lotMetrics.comprehensiveApr === null
                                      ? COLORS.textMuted
                                      : lotMetrics.comprehensiveApr >= 0
                                        ? COLORS.green
                                        : COLORS.red,
                                },
                              ]}
                            >
                              {formatPercent(lotMetrics.comprehensiveApr, {
                                showSign: true,
                              })}
                            </Text>
                          ) : null}
                        </View>
                        <Text style={styles.lotSubMeta} numberOfLines={1}>
                          {lotMetrics
                            ? `${language === 'en' ? 'Rent' : '租'} ${formatCents(lotMetrics.netRentEarnedCents)} · `
                            : ''}
                          {it.purchasePlatform
                            ? t(PLATFORM_META[it.purchasePlatform].short)
                            : '--'}
                          {' · '}
                          {formatShortDate(it.purchaseTime).slice(2)}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>

              <Pressable
                style={styles.stackRemoveAllBtn}
                onPress={() => {
                  const itemsToDelete = inspectingStack.items;
                  Alert.alert(
                    t(copy.removeStackTitle),
                    t(copy.removeStackDetails, itemsToDelete.length),
                    [
                      { text: t(copy.cancel), style: 'cancel' },
                      {
                        text: t(copy.removeAll),
                        style: 'destructive',
                        onPress: () => {
                          for (const it of itemsToDelete) {
                            onRemoveAsset(it.id);
                          }
                          onClose();
                        },
                      },
                    ],
                  );
                }}
              >
                <Ionicons name="trash-outline" size={14} color={COLORS.red} />
                <Text style={styles.stackRemoveAllText}>
                  {t(copy.removeStack, inspectingStack.quantity)}
                </Text>
              </Pressable>
            </ScrollView>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const createStyles = (COLORS: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
    modalBackdrop: {
      flex: 1,
      backgroundColor: COLORS.overlay,
      justifyContent: 'flex-end',
    },
    modalCard: {
      backgroundColor: COLORS.surface,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      maxHeight: '90%',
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
    modalHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingHorizontal: SPACING.lg,
      paddingBottom: SPACING.md,
      borderBottomWidth: 1,
      borderBottomColor: COLORS.border,
      gap: 10,
    },
    modalTitle: {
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
    stackModalBody: {
      paddingHorizontal: SPACING.lg,
      paddingTop: SPACING.md,
      paddingBottom: 28,
      gap: SPACING.md,
    },
    kpiGrid: {
      gap: SPACING.sm,
    },
    kpiRow: {
      flexDirection: 'row',
      gap: SPACING.sm,
    },
    kpiBox: {
      flex: 1,
      backgroundColor: COLORS.bg,
      borderRadius: RADIUS.md,
      borderWidth: 1,
      borderColor: COLORS.border,
      paddingHorizontal: 11,
      paddingVertical: 9,
      gap: 2,
    },
    kpiLabel: {
      color: COLORS.textMuted,
      fontSize: 10.5,
    },
    kpiValue: {
      color: COLORS.textPrimary,
      fontSize: 15,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
    },
    kpiSub: {
      color: COLORS.textSecondary,
      fontSize: 10.5,
      fontVariant: ['tabular-nums'],
    },
    statusMixRow: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 6,
    },
    statusMixLabel: {
      color: COLORS.textMuted,
      fontSize: 11,
      marginRight: 2,
    },
    statusMixChip: {
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 6,
    },
    statusMixText: {
      fontSize: 10.5,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
    },
    historicalBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderRadius: RADIUS.sm,
      backgroundColor: COLORS.bg,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    historicalBannerText: {
      flex: 1,
      color: COLORS.textSecondary,
      fontSize: 11,
      fontVariant: ['tabular-nums'],
    },
    lotSectionTitle: {
      color: COLORS.textMuted,
      fontSize: 11,
      fontWeight: '600',
      letterSpacing: 0.2,
    },
    lotGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'space-between',
      rowGap: 10,
    },
    lotCard: {
      width: '48.6%',
      backgroundColor: isDark ? COLORS.bg : COLORS.surface,
      borderRadius: RADIUS.md,
      borderWidth: 1,
      borderColor: COLORS.border,
      overflow: 'hidden',
    },
    lotCardPressed: {
      opacity: 0.82,
    },
    lotStage: {
      height: 88,
      backgroundColor: COLORS.imageStage,
      alignItems: 'center',
      justifyContent: 'center',
      position: 'relative',
    },
    lotStatusPill: {
      position: 'absolute',
      top: 6,
      left: 6,
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 5,
    },
    lotStatusText: {
      fontSize: 9.5,
      fontWeight: '700',
    },
    lotSeedPill: {
      position: 'absolute',
      top: 6,
      right: 6,
      paddingHorizontal: 5,
      paddingVertical: 2,
      borderRadius: 5,
      backgroundColor: isDark
        ? 'rgba(9, 9, 11, 0.72)'
        : 'rgba(255, 255, 255, 0.90)',
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    lotSeedText: {
      color: COLORS.textSecondary,
      fontSize: 9.5,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
    },
    lotPurposePill: {
      position: 'absolute',
      bottom: 6,
      right: 6,
      paddingHorizontal: 5,
      paddingVertical: 2,
      borderRadius: 5,
      backgroundColor: COLORS.amberSoft,
      borderWidth: 1,
      borderColor: isDark
        ? 'rgba(245, 158, 11, 0.35)'
        : 'rgba(217, 119, 6, 0.32)',
    },
    lotPurposeRentalPill: {
      backgroundColor: COLORS.skySoft,
      borderColor: isDark
        ? 'rgba(56, 189, 248, 0.35)'
        : 'rgba(2, 132, 199, 0.30)',
    },
    lotPurposeText: {
      color: COLORS.amber,
      fontSize: 9,
      fontWeight: '700',
    },
    lotPurposeRentalText: {
      color: COLORS.sky,
    },
    wearSection: {
      paddingHorizontal: 8,
      paddingTop: 6,
      paddingBottom: 4,
      gap: 3,
    },
    floatText: {
      color: COLORS.textSecondary,
      fontSize: 10,
      fontVariant: ['tabular-nums'],
    },
    floatMutedText: {
      color: COLORS.textMuted,
      fontSize: 10,
    },
    stickerStrip: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderTopWidth: 1,
      borderTopColor: COLORS.border,
      backgroundColor: COLORS.surfaceSoft,
      gap: 4,
    },
    stickerIcons: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      flex: 1,
    },
    stickerMore: {
      color: COLORS.textMuted,
      fontSize: 9.5,
      fontWeight: '700',
    },
    stickerCostText: {
      color: COLORS.amber,
      fontSize: 9.5,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
    },
    lotFooter: {
      paddingHorizontal: 8,
      paddingTop: 5,
      paddingBottom: 8,
      gap: 2,
    },
    lotName: {
      color: COLORS.textPrimary,
      fontSize: 11.5,
      fontWeight: '600',
    },
    lotPriceRow: {
      flexDirection: 'row',
      alignItems: 'baseline',
      justifyContent: 'space-between',
      gap: 4,
      marginTop: 1,
    },
    lotCostVal: {
      color: COLORS.textPrimary,
      fontSize: 13,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
      flex: 1,
    },
    lotAprVal: {
      color: COLORS.green,
      fontSize: 11,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
    },
    lotSubMeta: {
      color: COLORS.textMuted,
      fontSize: 10,
      fontVariant: ['tabular-nums'],
    },
    stackRemoveAllBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingVertical: 11,
      borderRadius: RADIUS.md,
      backgroundColor: COLORS.redSoft,
      marginTop: 2,
    },
    stackRemoveAllText: {
      color: COLORS.red,
      fontSize: 12.5,
      fontWeight: '700',
    },
  });
