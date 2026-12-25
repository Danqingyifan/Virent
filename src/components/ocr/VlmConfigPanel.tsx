import React from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  VLM_PRESETS,
  type VlmConfig,
  type VlmPresetKey,
} from '@/infra/ai/vlmClient';
import { screenshotMessages as copy } from '@/i18n/messages/screenshot';
import { useTranslation } from '@/i18n/useTranslation';
import { COLORS, RADIUS, SPACING } from '@/theme/tokens';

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
  const presetMeta = VLM_PRESETS[config.preset];

  return (
    <View style={styles.card}>
      <Pressable style={styles.cardHeaderRow} onPress={onToggleExpanded}>
        <View style={{ flex: 1 }}>
          <Text style={styles.cardTitle}>
            {t(copy.configSection, t(presetMeta.label))}
          </Text>
          <Text style={styles.cardSub}>
            {apiKey
              ? t(copy.keySaved)
              : !presetMeta.requiresApiKey
                ? t(copy.keylessActive, config.baseUrl)
                : t(copy.supportedServices)}
          </Text>
        </View>
        <Ionicons
          name={configExpanded ? 'chevron-up' : 'chevron-down'}
          size={18}
          color={COLORS.textSecondary}
        />
      </Pressable>

      {configExpanded ? (
        <View style={{ gap: 10, marginTop: 10 }}>
          {/* Invariant: clicking any preset MUST keep configExpanded open */}
          <View style={styles.chipRow}>
            {(
              ['GEMINI', 'QWEN', 'LOCAL_PC', 'OPENAI_COMPAT'] as VlmPresetKey[]
            ).map((key) => (
              <Pressable
                key={key}
                onPress={() => onApplyPreset(key)}
                style={[styles.chip, config.preset === key && styles.chipActive]}
              >
                <Text
                  style={[
                    styles.chipText,
                    config.preset === key && styles.chipTextActive,
                  ]}
                >
                  {t(VLM_PRESETS[key].label)}
                </Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.hintText}>{t(presetMeta.hint)}</Text>
          {config.preset === 'LOCAL_PC' ? (
            <View style={styles.chipRow}>
              <Pressable
                style={styles.chip}
                onPress={() =>
                  setConfig((c) => ({
                    ...c,
                    baseUrl: 'http://192.168.1.100:11434/v1/chat/completions',
                    model: c.model || 'qwen2.5vl:7b',
                  }))
                }
              >
                <Text style={styles.chipText}>{t(copy.quickFillLocal)}</Text>
              </Pressable>
              <Pressable
                style={styles.chip}
                onPress={() =>
                  setConfig((c) => ({
                    ...c,
                    baseUrl: 'http://100.x.y.z:11434/v1/chat/completions',
                    model: c.model || 'qwen2.5vl:7b',
                  }))
                }
              >
                <Text style={styles.chipText}>{t(copy.quickFillTailscale)}</Text>
              </Pressable>
            </View>
          ) : null}

          <Text style={styles.label}>
            {presetMeta.requiresApiKey ? t(copy.requiredKey) : t(copy.optionalKey)}
          </Text>
          <TextInput
            value={apiKey}
            onChangeText={onChangeApiKey}
            placeholder={
              presetMeta.requiresApiKey
                ? t(copy.hostedKeyExample)
                : t(copy.optionalKeyHint)
            }
            placeholderTextColor={COLORS.textMuted}
            secureTextEntry
            style={styles.input}
          />

          <Text style={styles.label}>{t(copy.endpoint)}</Text>
          <TextInput
            value={config.baseUrl}
            onChangeText={(v) =>
              setConfig((c) => {
                const trimmed = v.trim();
                const isOfficialGemini = trimmed === VLM_PRESETS.GEMINI.baseUrl;
                const isOfficialQwen = trimmed === VLM_PRESETS.QWEN.baseUrl;
                const nextPreset: VlmPresetKey = isOfficialGemini
                  ? 'GEMINI'
                  : isOfficialQwen
                    ? 'QWEN'
                    : c.preset === 'GEMINI' || c.preset === 'QWEN'
                      ? 'LOCAL_PC'
                      : c.preset;
                return { ...c, preset: nextPreset, baseUrl: v };
              })
            }
            placeholder={t(copy.endpointExample)}
            placeholderTextColor={COLORS.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.input}
          />

          <Text style={styles.label}>{t(copy.model)}</Text>
          <TextInput
            value={config.model}
            onChangeText={(v) => setConfig((c) => ({ ...c, model: v }))}
            placeholder={t(copy.modelExample)}
            placeholderTextColor={COLORS.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.input}
          />

          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Pressable
              style={[styles.secondaryBtn, { flex: 1 }]}
              disabled={isTestingConn}
              onPress={onTestConnection}
            >
              <Text style={styles.secondaryBtnText}>
                {isTestingConn ? t(copy.testing) : t(copy.testConnection)}
              </Text>
            </Pressable>
            <Pressable
              style={[styles.secondaryBtn, { flex: 1, borderColor: COLORS.accent }]}
              onPress={onSaveConfig}
            >
              <Text style={[styles.secondaryBtnText, { color: COLORS.accent }]}>
                {t(copy.saveConfig)}
              </Text>
            </Pressable>
          </View>

          {connStatus ? (
            <Text
              style={[
                styles.hintText,
                { color: connStatus.ok ? COLORS.green : COLORS.red },
              ]}
            >
              {connStatus.ok ? '✓ ' : '✗ '}
              {connStatus.text}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    padding: SPACING.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    gap: 10,
  },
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
  cardSub: {
    color: COLORS.textSecondary,
    fontSize: 12,
    lineHeight: 17,
  },
  hintText: {
    color: COLORS.accent,
    fontSize: 11,
    lineHeight: 16,
  },
  label: {
    color: COLORS.textSecondary,
    fontSize: 12,
    marginTop: 2,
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
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceSoft,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  chipActive: {
    backgroundColor: 'rgba(56, 189, 248, 0.16)',
    borderColor: COLORS.accent,
  },
  chipText: { color: COLORS.textSecondary, fontSize: 12, fontWeight: '600' },
  chipTextActive: { color: COLORS.accent },
  secondaryBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingVertical: 10,
  },
  secondaryBtnText: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '600',
  },
});
