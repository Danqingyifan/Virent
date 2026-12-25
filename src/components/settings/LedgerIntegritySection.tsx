import React from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { formatCents } from '@/engine/finance';
import type { LedgerIntegrityReport } from '@/engine/ledgerAudit';
import { itemDisplayName } from '@/i18n/itemName';
import { settingsMessages as copy } from '@/i18n/messages/settings';
import { useTranslation } from '@/i18n/useTranslation';
import { COLORS, formatShortDate, RADIUS, SPACING } from '@/theme/tokens';
import type { ItemDictionaryRecord } from '@/types/domain';

interface LedgerIntegritySectionProps {
  integrityReport: LedgerIntegrityReport;
  dictionaryMap: Record<string, ItemDictionaryRecord>;
  onOpenAsset: (assetId: string) => void;
  onOpenAssetsTab: () => void;
  onOpenSyncTab: () => void;
  onRebuildCashflows: () => void;
  standalone?: boolean;
}

export function LedgerIntegritySection({
  integrityReport,
  dictionaryMap,
  onOpenAsset,
  onOpenAssetsTab,
  onOpenSyncTab,
  onRebuildCashflows,
  standalone = false,
}: LedgerIntegritySectionProps) {
  const { language, t } = useTranslation();

  return (
    <View style={[styles.expandedBox, standalone && styles.standaloneCard]}>
      <Text style={styles.recycleHint}>{t(copy.integrityHint)}</Text>
      <View style={styles.integrityGrid}>
        <View style={styles.integrityCell}>
          <Text style={styles.subMeta}>{t(copy.integrityMissingCost)}</Text>
          <Text
            style={[
              styles.integrityVal,
              {
                color:
                  integrityReport.missingCostAssets.length > 0
                    ? COLORS.amber
                    : COLORS.green,
              },
            ]}
          >
            {integrityReport.missingCostAssets.length}
          </Text>
        </View>
        <View style={styles.integrityCell}>
          <Text style={styles.subMeta}>{t(copy.integrityUnquoted)}</Text>
          <Text
            style={[
              styles.integrityVal,
              {
                color:
                  integrityReport.unquotedAssets.length > 0
                    ? COLORS.amber
                    : COLORS.green,
              },
            ]}
          >
            {integrityReport.unquotedAssets.length}
          </Text>
        </View>
        <View style={styles.integrityCell}>
          <Text style={styles.subMeta}>{t(copy.integrityPending)}</Text>
          <Text
            style={[
              styles.integrityVal,
              {
                color:
                  integrityReport.pendingConfirmCount > 0
                    ? COLORS.amber
                    : COLORS.green,
              },
            ]}
          >
            {integrityReport.pendingConfirmCount}
          </Text>
        </View>
        <View style={styles.integrityCell}>
          <Text style={styles.subMeta}>{t(copy.integrityTemporal)}</Text>
          <Text
            style={[
              styles.integrityVal,
              {
                color:
                  integrityReport.temporalAnomalies.length > 0
                    ? COLORS.red
                    : COLORS.green,
              },
            ]}
          >
            {integrityReport.temporalAnomalies.length}
          </Text>
        </View>
        <View style={styles.integrityCell}>
          <Text style={styles.subMeta}>{t(copy.integrityDuplicates)}</Text>
          <Text
            style={[
              styles.integrityVal,
              {
                color:
                  integrityReport.duplicateAssetPairs.length > 0
                    ? COLORS.amber
                    : COLORS.green,
              },
            ]}
          >
            {integrityReport.duplicateAssetPairs.length}
          </Text>
        </View>
        <View style={styles.integrityCell}>
          <Text style={styles.subMeta}>{t(copy.integrityCashflow)}</Text>
          <Text
            style={[
              styles.integrityVal,
              {
                color: integrityReport.cashflowDrift.isConsistent
                  ? COLORS.green
                  : COLORS.red,
                fontSize: 11,
              },
            ]}
          >
            {integrityReport.cashflowDrift.isConsistent
              ? t(copy.integrityMatched, integrityReport.cashflowDrift.actualCount)
              : formatCents(integrityReport.cashflowDrift.driftCents, { showSign: true })}
          </Text>
        </View>
      </View>

      {!integrityReport.cashflowDrift.isConsistent ? (
        <Text style={[styles.recycleHint, { color: COLORS.red }]}>
          {t(
            copy.integrityDriftText,
            integrityReport.cashflowDrift.actualCount,
            integrityReport.cashflowDrift.expectedCount,
            formatCents(integrityReport.cashflowDrift.driftCents, { showSign: true }),
          )}
        </Text>
      ) : integrityReport.totalIssueCount === 0 ? (
        <Text style={[styles.recycleHint, { color: COLORS.green }]}>
          {t(copy.integrityAllGood)}
        </Text>
      ) : null}

      {integrityReport.temporalAnomalies.slice(0, 5).map((item, idx) => {
        const label = itemDisplayName(
          language,
          dictionaryMap[item.canonicalId],
          item.canonicalId,
        );
        const reason =
          item.kind === 'SELL_BEFORE_BUY'
            ? copy.integritySellBeforeBuy
            : item.kind === 'RENTAL_BEFORE_BUY'
              ? copy.integrityRentalBeforeBuy
              : copy.integritySettledNoSale;
        return (
          <Pressable
            key={`${item.kind}-${item.assetId}-${idx}`}
            style={styles.recycleRow}
            onPress={() => onOpenAsset(item.assetId)}
          >
            <Ionicons name="alert-circle-outline" size={14} color={COLORS.red} />
            <View style={{ flex: 1 }}>
              <Text style={styles.recycleItemName} numberOfLines={1}>
                {label}
              </Text>
              <Text style={styles.recycleItemSub}>
                {t(reason)} · {formatShortDate(item.primaryTime)}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={14} color={COLORS.textMuted} />
          </Pressable>
        );
      })}

      {integrityReport.duplicateAssetPairs.slice(0, 5).map((pair) => {
        const label = itemDisplayName(
          language,
          dictionaryMap[pair.canonicalId],
          pair.canonicalId,
        );
        return (
          <Pressable
            key={`${pair.assetAId}-${pair.assetBId}`}
            style={styles.recycleRow}
            onPress={() => onOpenAsset(pair.assetAId)}
          >
            <Ionicons name="git-merge-outline" size={14} color={COLORS.amber} />
            <Text style={[styles.recycleItemName, { flex: 1 }]} numberOfLines={1}>
              {t(copy.integrityDuplicatePair, label)}
            </Text>
            <Ionicons name="chevron-forward" size={14} color={COLORS.textMuted} />
          </Pressable>
        );
      })}

      {integrityReport.missingCostAssets.length > 0 ? (
        <Pressable style={styles.recycleRow} onPress={onOpenAssetsTab}>
          <Ionicons name="pricetag-outline" size={14} color={COLORS.amber} />
          <Text style={[styles.recycleItemName, { flex: 1 }]}>
            {t(copy.integrityJumpAssets, integrityReport.missingCostAssets.length)}
          </Text>
          <Ionicons name="chevron-forward" size={14} color={COLORS.textMuted} />
        </Pressable>
      ) : null}

      {integrityReport.pendingConfirmCount > 0 ||
      integrityReport.unquotedAssets.length > 0 ? (
        <Pressable style={styles.recycleRow} onPress={onOpenSyncTab}>
          <Ionicons name="sync-outline" size={14} color={COLORS.amber} />
          <Text style={[styles.recycleItemName, { flex: 1 }]}>
            {t(
              copy.integrityJumpSync,
              integrityReport.pendingConfirmCount +
                integrityReport.unquotedAssets.length,
            )}
          </Text>
          <Ionicons name="chevron-forward" size={14} color={COLORS.textMuted} />
        </Pressable>
      ) : null}

      <Pressable
        style={
          integrityReport.cashflowDrift.isConsistent
            ? styles.ghostBtn
            : styles.primaryBtn
        }
        onPress={onRebuildCashflows}
      >
        <Text
          style={
            integrityReport.cashflowDrift.isConsistent
              ? styles.ghostBtnText
              : styles.primaryBtnText
          }
        >
          {integrityReport.cashflowDrift.isConsistent
            ? t(copy.integrityRebuildAgain)
            : t(copy.integrityRebuildNow)}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  expandedBox: {
    paddingHorizontal: SPACING.lg,
    paddingBottom: SPACING.lg,
    paddingTop: 4,
    gap: 10,
    backgroundColor: COLORS.surfaceSoft,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  standaloneCard: {
    paddingTop: SPACING.lg,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderTopWidth: 1,
    borderColor: COLORS.border,
    borderTopColor: COLORS.border,
    backgroundColor: COLORS.surface,
  },
  subMeta: { color: COLORS.textMuted, fontSize: 11, marginTop: 2 },
  recycleHint: {
    color: COLORS.textMuted,
    fontSize: 11,
    lineHeight: 16,
  },
  recycleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  recycleItemName: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '600',
  },
  recycleItemSub: {
    color: COLORS.textMuted,
    fontSize: 11,
    marginTop: 2,
  },
  integrityGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  integrityCell: {
    width: '31%',
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingVertical: 8,
    paddingHorizontal: 8,
    gap: 2,
  },
  integrityVal: {
    fontSize: 14,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  primaryBtn: {
    backgroundColor: COLORS.accent,
    borderRadius: RADIUS.sm,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    color: '#09090B',
    fontSize: 13,
    fontWeight: '700',
  },
  ghostBtn: {
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ghostBtnText: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '600',
  },
});
