import React, { useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  normalizeVlmPreset,
  VLM_PRESETS,
  type VlmConfig,
  type VlmPresetKey,
} from '@/infra/ai/vlmClient';
import { screenshotMessages as copy } from '@/i18n/messages/screenshot';
import { useTranslation } from '@/i18n/useTranslation';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { RADIUS, SPACING, type ThemeColors } from '@/theme/tokens';

interface VlmConfigPanelProps {
  config: VlmConfig;
  setConfig: React.Dispatch<React.SetStateAction<VlmConfig>>;
  apiKey: string;
  onChangeApiKey: (value: string) => void;
  configExpanded: boolean;
  onToggleExpanded: () => void;
  onApplyPreset: (preset: VlmPresetKey) => void;
  isTestingConn: boolean;
  onTestConnection: () => void;
  onSaveConfig: () => void;
  connStatus: { ok: boolean; text: string } | null;
}

export function VlmConfigPanel({
  config,
  setConfig,
  apiKey,
  onChangeApiKey,
  configExpanded,
  onToggleExpanded,
  onApplyPreset,
  isTestingConn,
  onTestConnection,
  onSaveConfig,
  connStatus,
}: VlmConfigPanelProps) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [showKey, setShowKey] = useState(false);

  const activeMode = normalizeVlmPreset(config.preset);
  const modeMeta = VLM_PRESETS[activeMode];
  const isLocal = activeMode === 'LOCAL_PC';
  const isConfigured =
    Boolean(config.baseUrl.trim()) &&
    Boolean(config.model.trim()) &&
    (!modeMeta.requiresApiKey || Boolean(apiKey.trim()));

  return (
    <View style={styles.card}>
      <Pressable style={styles.headerRow} onPress={onToggleExpanded}>
        <View style={styles.headerIconBadge}>
          <Ionicons
            name={isLocal ? 'desktop-outline' : 'cloud-outline'}
            size={18}
            color={colors.accent}
          />
        </View>
        <View style={styles.headerBody}>
          <View style={styles.headerTitleLine}>
            <Text style={styles.cardTitle}>{t(copy.vlmSettingsTitle)}</Text>
            <View
              style={[
                styles.statusBadge,
                isConfigured ? styles.statusBadgeReady : styles.statusBadgeIdle,
              ]}
            >
              <View
                style={[
                  styles.statusDot,
                  {
                    backgroundColor: isConfigured
                      ? colors.green
                      : colors.textMuted,
                  },
                ]}
              />
              <Text
                style={[
                  styles.statusBadgeText,
                  isConfigured && { color: colors.green },
                ]}
              >
                {isConfigured ? t(copy.vlmStatusReady) : t(copy.vlmStatusSetup)}
              </Text>
            </View>
          </View>
          <Text style={styles.cardSub} numberOfLines={1}>
            {isConfigured
              ? `${t(modeMeta.label)} · ${config.model.trim()}`
              : t(copy.supportedServices)}
          </Text>
        </View>
        <Ionicons
          name={configExpanded ? 'chevron-up' : 'chevron-down'}
          size={18}
          color={colors.textMuted}
        />
      </Pressable>

      {configExpanded ? (
        <View style={styles.body}>
          <View style={styles.divider} />

          {/* Clean 2-mode segmented toggle: Cloud API vs Local PC */}
          <View style={styles.modeSegment}>
            {(
              [
                {
                  key: 'OPENAI_COMPAT' as VlmPresetKey,
                  icon: 'cloud-outline' as const,
                },
                {
                  key: 'LOCAL_PC' as VlmPresetKey,
                  icon: 'desktop-outline' as const,
                },
              ]
            ).map((item) => {
              const selected = activeMode === item.key;
              return (
                <Pressable
                  key={item.key}
                  onPress={() => onApplyPreset(item.key)}
                  style={[
                    styles.modePill,
                    selected && styles.modePillActive,
                  ]}
                >
                  <Ionicons
                    name={item.icon}
                    size={14}
                    color={selected ? colors.textPrimary : colors.textMuted}
                  />
                  <Text
                    style={[
                      styles.modePillText,
                      selected && styles.modePillTextActive,
                    ]}
                  >
                    {t(VLM_PRESETS[item.key].label)}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.helperBanner}>
            <Ionicons
              name="information-circle-outline"
              size={15}
              color={colors.textSecondary}
              style={{ marginTop: 1 }}
            />
            <Text style={styles.helperText}>{t(modeMeta.hint)}</Text>
          </View>

          {/* Endpoint URL */}
          <View style={styles.fieldGroup}>
            <View style={styles.fieldLabelRow}>
              <Text style={styles.label}>{t(copy.endpoint)}</Text>
              <Text style={styles.fieldTagRequired}>{t(copy.tagRequired)}</Text>
            </View>
            <TextInput
              value={config.baseUrl}
              onChangeText={(v) => setConfig((c) => ({ ...c, baseUrl: v }))}
              placeholder={
                isLocal
                  ? t(copy.endpointLocalPlaceholder)
                  : t(copy.endpointCloudPlaceholder)
              }
              placeholderTextColor={colors.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              style={styles.input}
            />
          </View>

          {/* Model Name */}
          <View style={styles.fieldGroup}>
            <View style={styles.fieldLabelRow}>
              <Text style={styles.label}>{t(copy.model)}</Text>
              <Text style={styles.fieldTagRequired}>{t(copy.tagRequired)}</Text>
            </View>
            <TextInput
              value={config.model}
              onChangeText={(v) => setConfig((c) => ({ ...c, model: v }))}
              placeholder={
                isLocal
                  ? t(copy.modelLocalPlaceholder)
                  : t(copy.modelCloudPlaceholder)
              }
              placeholderTextColor={colors.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              style={styles.input}
            />
          </View>

          {/* API Key */}
          <View style={styles.fieldGroup}>
            <View style={styles.fieldLabelRow}>
              <Text style={styles.label}>{t(copy.apiKeyLabel)}</Text>
              <Text
                style={
                  modeMeta.requiresApiKey
                    ? styles.fieldTagRequired
                    : styles.fieldTagOptional
                }
              >
                {modeMeta.requiresApiKey
                  ? t(copy.tagRequired)
                  : t(copy.tagOptional)}
              </Text>
            </View>
            <View style={styles.secretInputWrap}>
              <TextInput
                value={apiKey}
                onChangeText={onChangeApiKey}
                placeholder={
                  modeMeta.requiresApiKey
                    ? t(copy.hostedKeyExample)
                    : t(copy.optionalKeyHint)
                }
                placeholderTextColor={colors.textMuted}
                secureTextEntry={!showKey}
                autoCapitalize="none"
                autoCorrect={false}
                style={styles.secretInput}
              />
              <Pressable
                onPress={() => setShowKey((v) => !v)}
                hitSlop={10}
                style={styles.eyeBtn}
                accessibilityRole="button"
                accessibilityLabel={showKey ? 'Hide API key' : 'Show API key'}
              >
                <Ionicons
                  name={showKey ? 'eye-off-outline' : 'eye-outline'}
                  size={17}
                  color={colors.textMuted}
                />
              </Pressable>
            </View>
            <Text style={styles.vaultNote}>
              <Ionicons
                name="lock-closed-outline"
                size={11}
                color={colors.textMuted}
              />{' '}
              {t(copy.vaultNote)}
            </Text>
          </View>

          {/* Action Buttons */}
          <View style={styles.actionRow}>
            <Pressable
              style={({ pressed }) => [
                styles.ghostBtn,
                pressed && { opacity: 0.75 },
                isTestingConn && { opacity: 0.65 },
              ]}
              disabled={isTestingConn}
              onPress={onTestConnection}
            >
              {isTestingConn ? (
                <ActivityIndicator size="small" color={colors.textPrimary} />
              ) : (
                <Ionicons
                  name="pulse-outline"
                  size={15}
                  color={colors.textPrimary}
                />
              )}
              <Text style={styles.ghostBtnText}>
                {isTestingConn ? t(copy.testing) : t(copy.testConnection)}
              </Text>
            </Pressable>

            <Pressable
              style={({ pressed }) => [
                styles.saveBtn,
                pressed && { opacity: 0.85 },
              ]}
              onPress={onSaveConfig}
            >
              <Ionicons name="checkmark" size={16} color={colors.accentText} />
              <Text style={styles.saveBtnText}>{t(copy.saveConfig)}</Text>
            </Pressable>
          </View>

          {connStatus ? (
            <View
              style={[
                styles.connBanner,
                connStatus.ok ? styles.connBannerOk : styles.connBannerErr,
              ]}
            >
              <Ionicons
                name={
                  connStatus.ok
                    ? 'checkmark-circle-outline'
                    : 'alert-circle-outline'
                }
                size={15}
                color={connStatus.ok ? colors.green : colors.red}
              />
              <Text
                style={[
                  styles.connBannerText,
                  { color: connStatus.ok ? colors.green : colors.red },
                ]}
              >
                {connStatus.text}
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const createStyles = (COLORS: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    padding: SPACING.md,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  headerIconBadge: {
    width: 38,
    height: 38,
    borderRadius: 11,
    backgroundColor: COLORS.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  headerBody: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  headerTitleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  cardTitle: {
    color: COLORS.textPrimary,
    fontSize: 15,
    fontWeight: '700',
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
  },
  statusBadgeReady: {
    backgroundColor: COLORS.greenSoft,
    borderColor: `${COLORS.green}55`,
  },
  statusBadgeIdle: {
    backgroundColor: COLORS.surfaceSoft,
    borderColor: COLORS.border,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusBadgeText: {
    color: COLORS.textMuted,
    fontSize: 10.5,
    fontWeight: '600',
  },
  cardSub: {
    color: COLORS.textSecondary,
    fontSize: 12,
  },
  body: {
    gap: 12,
    marginTop: 12,
  },
  divider: {
    height: 1,
    backgroundColor: COLORS.border,
  },
  modeSegment: {
    flexDirection: 'row',
    gap: 6,
    padding: 4,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  modePill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: RADIUS.sm,
  },
  modePillActive: {
    backgroundColor: isDark ? COLORS.surfaceElevated : COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderActive,
  },
  modePillText: {
    color: COLORS.textMuted,
    fontSize: 12.5,
    fontWeight: '600',
  },
  modePillTextActive: {
    color: COLORS.textPrimary,
    fontWeight: '700',
  },
  helperBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
    backgroundColor: COLORS.surfaceSoft,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  helperText: {
    flex: 1,
    color: COLORS.textSecondary,
    fontSize: 11.5,
    lineHeight: 16.5,
  },
  fieldGroup: {
    gap: 6,
  },
  fieldLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  label: {
    color: COLORS.textPrimary,
    fontSize: 12.5,
    fontWeight: '600',
  },
  fieldTagRequired: {
    color: COLORS.textMuted,
    fontSize: 10.5,
    fontWeight: '600',
  },
  fieldTagOptional: {
    color: COLORS.textMuted,
    fontSize: 10.5,
    fontWeight: '500',
  },
  input: {
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: COLORS.textPrimary,
    fontSize: 13,
  },
  secretInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingLeft: 12,
    paddingRight: 6,
  },
  secretInput: {
    flex: 1,
    paddingVertical: 10,
    color: COLORS.textPrimary,
    fontSize: 13,
  },
  eyeBtn: {
    padding: 6,
  },
  vaultNote: {
    color: COLORS.textMuted,
    fontSize: 11,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 2,
  },
  ghostBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.borderActive,
    borderRadius: RADIUS.md,
    paddingVertical: 11,
  },
  ghostBtnText: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '600',
  },
  saveBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: COLORS.accent,
    borderRadius: RADIUS.md,
    paddingVertical: 11,
  },
  saveBtnText: {
    color: COLORS.accentText,
    fontSize: 13,
    fontWeight: '700',
  },
  connBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
  },
  connBannerOk: {
    backgroundColor: COLORS.greenSoft,
    borderColor: `${COLORS.green}55`,
  },
  connBannerErr: {
    backgroundColor: COLORS.redSoft,
    borderColor: `${COLORS.red}55`,
  },
  connBannerText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
  },
});
