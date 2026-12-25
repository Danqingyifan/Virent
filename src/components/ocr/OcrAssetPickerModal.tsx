import React from 'react';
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
import { formatCents } from '@/engine/finance';
import { itemDisplayName } from '@/i18n/itemName';
import { screenshotMessages as copy } from '@/i18n/messages/screenshot';
import { useTranslation } from '@/i18n/useTranslation';
import { COLORS, RADIUS, SPACING, STATUS_META } from '@/theme/tokens';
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
            <Pressable onPress={onClose}>
              <Ionicons name="close" size={22} color={COLORS.textSecondary} />
            </Pressable>
          </View>
          <TextInput
            value={assetSearch}
            onChangeText={onChangeSearch}
            placeholder={t(copy.search)}
            placeholderTextColor={COLORS.textMuted}
            style={[styles.input, { marginVertical: 10 }]}
          />
          <ScrollView
            style={{ maxHeight: 340 }}
            keyboardShouldPersistTaps="handled"
          >
            {filteredAssets.slice(0, 40).map((a) => {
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
                      {t(STATUS_META[a.status].label)}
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

const styles = StyleSheet.create({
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
    backgroundColor: COLORS.surfaceSoft,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 12,
    paddingVertical: 9,
    color: COLORS.textPrimary,
    fontSize: 13,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.68)',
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
