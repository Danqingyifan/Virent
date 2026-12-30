import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useShallow } from 'zustand/react/shallow';
import { bindCsqaqCurrentIp, type CsqaqBindIpResult } from '@/adapters/market/csqaq';
import { EditSteamAccountModal } from '@/components/settings/EditSteamAccountModal';
import { useSettingsStyles } from '@/components/settings/settingsShared';
import { settingsMessages as copy } from '@/i18n/messages/settings';
import { localizeAccountLabel, localizeErrorMessage } from '@/i18n/storedText';
import { useTranslation } from '@/i18n/useTranslation';
import { getVaultSecret, saveVaultSecret } from '@/infra/security/vault';
import { usePortfolioStore } from '@/stores/usePortfolioStore';
import { useTheme } from '@/theme/ThemeProvider';
import { formatShortDate } from '@/theme/tokens';

type CsqaqSettingsBindResult = CsqaqBindIpResult & { tokenSaveFailed?: boolean };

interface SettingsAccountsPageProps {
  onApiKeysStatusChange?: (configured: boolean) => void;
}

export function SettingsAccountsPage({
  onApiKeysStatusChange,
}: SettingsAccountsPageProps) {
  const { language, t } = useTranslation();
  const { colors, isDark } = useTheme();
  const styles = useSettingsStyles();
  const {
    steamAccounts,
    steamImportNewItems,
    setSteamImportNewItems,
    addSteamAccount,
    updateSteamAccount,
    removeSteamAccount,
  } = usePortfolioStore(
    useShallow((s) => ({
      steamAccounts: s.steamAccounts,
      steamImportNewItems: s.steamImportNewItems,
      setSteamImportNewItems: s.setSteamImportNewItems,
      addSteamAccount: s.addSteamAccount,
      updateSteamAccount: s.updateSteamAccount,
      removeSteamAccount: s.removeSteamAccount,
    })),
  );

  // Steam accounts
  const [newSteamLabel, setNewSteamLabel] = useState('');
  const [newSteamId64, setNewSteamId64] = useState('');
  const [editingSteamId, setEditingSteamId] = useState<string | null>(null);
  const [editSteamLabel, setEditSteamLabel] = useState('');
  const [editSteamId64, setEditSteamId64] = useState('');

  // Vault secrets
  const [steamDtKey, setSteamDtKey] = useState('');
  const [csqaqToken, setCsqaqToken] = useState('');
  const [csqaqBinding, setCsqaqBinding] = useState<
    CsqaqSettingsBindResult | 'pending' | null
  >(null);
  const csqaqBindInFlight = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [sdt, qaq] = await Promise.all([
        getVaultSecret('cred_steamdt_api_key'),
        getVaultSecret('cred_csqaq_api_token'),
      ]);
      if (cancelled) return;
      if (sdt) setSteamDtKey(sdt);
      if (qaq) setCsqaqToken((current) => current || qaq);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const isBindingCsqaqIp = csqaqBinding === 'pending';
  const canBindCsqaqIp = csqaqToken.trim().length > 0 && !isBindingCsqaqIp;
  const csqaqBindResult = csqaqBinding === 'pending' ? null : csqaqBinding;
  let csqaqBindMessage: string | null = null;
  if (csqaqBindResult?.ok) {
    csqaqBindMessage = csqaqBindResult.ip
      ? t(copy.csqaqBindSuccessIp, csqaqBindResult.ip)
      : t(copy.csqaqBindSuccess);
    if (csqaqBindResult.tokenSaveFailed) {
      csqaqBindMessage = `${csqaqBindMessage} ${t(copy.csqaqBindTokenSaveFailed)}`;
    }
  } else if (csqaqBindResult) {
    csqaqBindMessage = t(copy.csqaqBindErrors[csqaqBindResult.reason]);
  }
  const csqaqBindColor = csqaqBindResult?.tokenSaveFailed
    ? colors.amber
    : csqaqBindResult?.ok
      ? colors.green
      : colors.red;

  const handleBindCsqaqIp = async () => {
    const token = csqaqToken.trim();
    if (!token || csqaqBindInFlight.current) return;

    csqaqBindInFlight.current = true;
    setCsqaqBinding('pending');
    try {
      const result = await bindCsqaqCurrentIp(token);
      if (result.ok) {
        try {
          await saveVaultSecret('cred_csqaq_api_token', token);
          onApiKeysStatusChange?.(Boolean(steamDtKey.trim() || token));
        } catch {
          setCsqaqBinding({ ...result, tokenSaveFailed: true });
          return;
        }
      }
      setCsqaqBinding(result);
    } catch {
      setCsqaqBinding({ ok: false, reason: 'rejected' });
    } finally {
      csqaqBindInFlight.current = false;
    }
  };

  const handleSaveVault = async () => {
    if (csqaqBindInFlight.current) return;
    const sdt = steamDtKey.trim();
    const qaq = csqaqToken.trim();
    await Promise.all([
      saveVaultSecret('cred_steamdt_api_key', sdt),
      saveVaultSecret('cred_csqaq_api_token', qaq),
    ]);
    onApiKeysStatusChange?.(Boolean(sdt || qaq));
    Alert.alert(t(copy.credentialsSaved), t(copy.credentialsSavedDetails));
  };

  return (
    <>
      <Text style={styles.groupLabel}>{t(copy.steamAccounts)}</Text>
      <View style={styles.sectionCard}>
        <View style={styles.switchRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.subTitle}>{t(copy.importNewItems)}</Text>
            <Text style={styles.subMeta}>{t(copy.importNewHint)}</Text>
          </View>
          <Switch
            value={steamImportNewItems}
            onValueChange={setSteamImportNewItems}
            trackColor={{
              false: isDark ? colors.border : colors.borderActive,
              true: colors.green,
            }}
            thumbColor={colors.onColorText}
          />
        </View>
        {steamAccounts.map((acc) => (
          <View key={acc.steamId64} style={styles.subRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.subTitle}>
                {localizeAccountLabel(language, acc.label)}
              </Text>
              <Text style={styles.subMeta}>
                {acc.steamId64}
                {acc.lastSyncedAt
                  ? t(copy.lastScan, formatShortDate(acc.lastSyncedAt))
                  : t(copy.neverScanned)}
              </Text>
            </View>
            <Pressable
              onPress={() => {
                setEditingSteamId(acc.steamId64);
                setEditSteamLabel(acc.label);
                setEditSteamId64(acc.steamId64);
              }}
              style={styles.miniAction}
            >
              <Text style={styles.miniActionText}>{t(copy.edit)}</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                Alert.alert(
                  t(copy.confirmDeleteSteamTitle),
                  t(
                    copy.confirmDeleteSteamBody,
                    localizeAccountLabel(language, acc.label),
                    acc.steamId64,
                  ),
                  [
                    { text: t(copy.cancel), style: 'cancel' },
                    {
                      text: t(copy.delete),
                      style: 'destructive',
                      onPress: () => removeSteamAccount(acc.steamId64),
                    },
                  ],
                );
              }}
              style={styles.miniAction}
            >
              <Text style={[styles.miniActionText, { color: colors.red }]}>
                {t(copy.delete)}
              </Text>
            </Pressable>
          </View>
        ))}
        <View style={styles.inlineRow}>
          <TextInput
            value={newSteamLabel}
            onChangeText={setNewSteamLabel}
            placeholder={t(copy.accountLabelHint)}
            placeholderTextColor={colors.textMuted}
            style={[styles.input, { flex: 0.9 }]}
          />
          <TextInput
            value={newSteamId64}
            onChangeText={setNewSteamId64}
            placeholder={t(copy.steamIdHint)}
            placeholderTextColor={colors.textMuted}
            keyboardType="number-pad"
            style={[styles.input, { flex: 1.4 }]}
          />
        </View>
        <Pressable
          style={styles.primaryBtn}
          onPress={() => {
            try {
              addSteamAccount(newSteamId64, newSteamLabel);
              setNewSteamLabel('');
              setNewSteamId64('');
            } catch (err) {
              Alert.alert(
                t(copy.addFailed),
                localizeErrorMessage(language, err),
              );
            }
          }}
        >
          <Text style={styles.primaryBtnText}>{t(copy.addSteamAccount)}</Text>
        </Pressable>
      </View>

      <Text style={styles.groupLabel}>{t(copy.marketApiCredentials)}</Text>
      <View style={styles.sectionCard}>
        <Text style={styles.fieldLabel}>{t(copy.steamDtKey)}</Text>
        <TextInput
          value={steamDtKey}
          onChangeText={setSteamDtKey}
          placeholder="Bearer API Key"
          placeholderTextColor={colors.textMuted}
          secureTextEntry
          style={styles.input}
        />
        <Text style={styles.fieldLabel}>{t(copy.csqaqToken)}</Text>
        <Text style={styles.subMeta}>{t(copy.csqaqSetup)}</Text>
        <TextInput
          value={csqaqToken}
          onChangeText={(token) => {
            if (csqaqBindInFlight.current) return;
            setCsqaqToken(token);
            setCsqaqBinding(null);
          }}
          placeholder="CSQAQ ApiToken"
          placeholderTextColor={colors.textMuted}
          accessibilityLabel={t(copy.csqaqToken)}
          autoCapitalize="none"
          autoCorrect={false}
          editable={!isBindingCsqaqIp}
          secureTextEntry
          style={styles.input}
        />
        <Pressable
          accessibilityRole="button"
          aria-busy={isBindingCsqaqIp}
          aria-disabled={!canBindCsqaqIp}
          disabled={!canBindCsqaqIp}
          onPress={() => void handleBindCsqaqIp()}
          style={({ pressed }) => [
            styles.ghostBtn,
            styles.bindIpBtn,
            (!canBindCsqaqIp || pressed) && styles.bindIpBtnDimmed,
          ]}
        >
          {isBindingCsqaqIp ? (
            <ActivityIndicator size="small" color={colors.textPrimary} />
          ) : null}
          <Text style={styles.ghostBtnText}>
            {t(isBindingCsqaqIp ? copy.csqaqBindingIp : copy.csqaqBindIp)}
          </Text>
        </Pressable>
        {csqaqBindMessage ? (
          <Text
            aria-live="polite"
            style={[styles.subMeta, { color: csqaqBindColor }]}
          >
            {csqaqBindMessage}
          </Text>
        ) : null}
        <Pressable
          style={[styles.primaryBtn, isBindingCsqaqIp && styles.bindIpBtnDimmed]}
          disabled={isBindingCsqaqIp}
          onPress={() => void handleSaveVault()}
        >
          <Text style={styles.primaryBtnText}>{t(copy.saveCredentials)}</Text>
        </Pressable>
      </View>

      <EditSteamAccountModal
        visible={editingSteamId !== null}
        onClose={() => setEditingSteamId(null)}
        editSteamLabel={editSteamLabel}
        onChangeLabel={setEditSteamLabel}
        editSteamId64={editSteamId64}
        onChangeSteamId64={setEditSteamId64}
        onSave={() => {
          if (!editingSteamId) return;
          try {
            updateSteamAccount(editingSteamId, editSteamId64, editSteamLabel);
            setEditingSteamId(null);
          } catch (err) {
            Alert.alert(t(copy.saveFailed), localizeErrorMessage(language, err));
          }
        }}
      />
    </>
  );
}
