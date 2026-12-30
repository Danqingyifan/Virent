import React, { useMemo } from 'react';
import { Ionicons } from '@expo/vector-icons';
import {
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { searchValveCatalog } from '@/adapters/steam/valveCatalog';
import { formatCents } from '@/engine/finance';
import { itemDisplayName } from '@/i18n/itemName';
import { screenshotMessages as copy } from '@/i18n/messages/screenshot';
import { useTranslation } from '@/i18n/useTranslation';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { RADIUS, SPACING, type ThemeColors } from '@/theme/tokens';
import type { AssetRecord, ItemDictionaryRecord } from '@/types/domain';

interface OcrAssetPickerModalProps {
  visible: boolean;
  onClose: () => void;
  assetSearch: string;
  onChangeSearch: (value: string) => void;
  filteredAssets: AssetRecord[];
  dictionaryMap: Record<string, ItemDictionaryRecord>;
  onSelectAsset: (assetId: string) => void;
}

export function OcrAssetPickerModal({
  visible,
  onClose,
  assetSearch,
  onChangeSearch,
  filteredAssets,
  dictionaryMap,
  onSelectAsset,
}: OcrAssetPickerModalProps) {
  const { language, t } = useTranslation();
  const { colors, statusMeta } = useTheme();
  const styles = useThemedStyles(createStyles);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView style={styles.modalBackdrop} behavior="padding">
        <View style={styles.modalCard}>
          <View style={styles.cardHeaderRow}>
            <Text style={styles.cardTitle}>{t(copy.chooseItem)}</Text>
            <Pressable onPress={onClose} hitSlop={8}>
              <Ionicons name="close" size={22} color={colors.textSecondary} />
            </Pressable>
          </View>
          <TextInput
            value={assetSearch}
            onChangeText={onChangeSearch}
            placeholder={t(copy.search)}
            placeholderTextColor={colors.textMuted}
            style={[styles.input, { marginVertical: 10 }]}
          />
          <ScrollView
            style={{ maxHeight: 340 }}
            keyboardShouldPersistTaps="handled"
          >
            {filteredAssets.slice(0, 50).map((a) => {
              const cn = itemDisplayName(
                language,
                dictionaryMap[a.canonicalId],
                a.canonicalId,
              );
              return (
                <Pressable
                  key={a.id}
                  style={styles.pickRow}
                  onPress={() => onSelectAsset(a.id)}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.pickTitle} numberOfLines={1}>
                      {cn}
                    </Text>
                    <Text style={styles.pickSub}>
                      {t(statusMeta[a.status].label)}
                      {t(copy.cost)} {formatCents(a.purchaseCostCents)}
                      {a.paintWearRaw
                        ? t(copy.float, a.paintWearRaw.slice(0, 8))
                        : ''}
                    </Text>
                  </View>
                  <Text style={styles.pickAction}>{t(copy.select)}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

interface OcrCatalogPickerModalProps {
  visible: boolean;
  onClose: () => void;
  query: string;
  onChangeQuery: (value: string) => void;
  dictionary: ItemDictionaryRecord[];
  onSelectStandard: (choice: {
    cnName: string;
    marketHashName: string | null;
  }) => void;
}

export function OcrCatalogPickerModal({
  visible,
  onClose,
  query,
  onChangeQuery,
  dictionary,
  onSelectStandard,
}: OcrCatalogPickerModalProps) {
  const { language, t } = useTranslation();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    const out: { key: string; cnName: string; marketHashName: string; fromLocal: boolean }[] = [];
    const seen = new Set<string>();

    for (let i = 0; i < dictionary.length; i++) {
      const d = dictionary[i];
      if (
        q &&
        !d.cnName.toLowerCase().includes(q) &&
        !d.marketHashName.toLowerCase().includes(q)
      ) {
        continue;
      }
      if (seen.has(d.marketHashName)) continue;
      seen.add(d.marketHashName);
      out.push({
        key: `loc-${d.canonicalId}`,
        cnName: d.cnName,
        marketHashName: d.marketHashName,
        fromLocal: true,
      });
      if (out.length >= 20) break;
    }

    if (q.length >= 1) {
      const valveHits = searchValveCatalog(q, 25);
      for (let i = 0; i < valveHits.length; i++) {
        const row = valveHits[i];
        if (seen.has(row.nameEn)) continue;
        seen.add(row.nameEn);
        out.push({
          key: `val-${row.nameEn}`,
          cnName: row.nameZh,
          marketHashName: row.nameEn,
          fromLocal: false,
        });
      }
    }

    return out.slice(0, 40);
  }, [dictionary, query]);

  const trimmedQuery = query.trim();

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView style={styles.modalBackdrop} behavior="padding">
        <View style={styles.modalCard}>
          <View style={styles.cardHeaderRow}>
            <Text style={styles.cardTitle}>{t(copy.chooseCatalogItem)}</Text>
            <Pressable onPress={onClose} hitSlop={8}>
              <Ionicons name="close" size={22} color={colors.textSecondary} />
            </Pressable>
          </View>
          <TextInput
            value={query}
            onChangeText={onChangeQuery}
            placeholder={t(copy.searchCatalogHint)}
            placeholderTextColor={colors.textMuted}
            style={[styles.input, { marginVertical: 10 }]}
          />
          {trimmedQuery.length > 0 ? (
            <Pressable
              style={styles.customNameBtn}
              onPress={() =>
                onSelectStandard({
                  cnName: trimmedQuery,
                  marketHashName: null,
                })
              }
            >
              <Ionicons name="create-outline" size={15} color={colors.textSecondary} />
              <Text style={styles.customNameText} numberOfLines={1}>
                {t(copy.useCustomName, trimmedQuery)}
              </Text>
            </Pressable>
          ) : null}
          <ScrollView
            style={{ maxHeight: 320 }}
            keyboardShouldPersistTaps="handled"
          >
            {matches.map((m) => (
              <Pressable
                key={m.key}
                style={styles.pickRow}
                onPress={() =>
                  onSelectStandard({
                    cnName: m.cnName,
                    marketHashName: m.marketHashName,
                  })
                }
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.pickTitle} numberOfLines={1}>
                    {language === 'en' ? m.marketHashName : m.cnName}
                  </Text>
                  <Text style={styles.pickSub} numberOfLines={1}>
                    {language === 'en' ? m.cnName : m.marketHashName}
                  </Text>
                </View>
                <Text style={styles.pickAction}>{t(copy.select)}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const createStyles = (COLORS: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardTitle: {
    color: COLORS.textPrimary,
    fontSize: 15,
    fontWeight: '700',
  },
  input: {
    backgroundColor: isDark ? COLORS.surfaceSoft : COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 12,
    paddingVertical: 9,
    color: COLORS.textPrimary,
    fontSize: 13,
  },
  customNameBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 6,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceSoft,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  customNameText: {
    flex: 1,
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: COLORS.overlay,
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: COLORS.surface,
    borderTopLeftRadius: RADIUS.lg,
    borderTopRightRadius: RADIUS.lg,
    padding: SPACING.lg,
    borderTopWidth: 1,
    borderColor: COLORS.border,
  },
  pickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  pickTitle: { color: COLORS.textPrimary, fontSize: 13, fontWeight: '600' },
  pickSub: { color: COLORS.textMuted, fontSize: 11, marginTop: 2 },
  pickAction: { color: COLORS.accent, fontSize: 12, fontWeight: '700' },
});
