import React, { useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { useShallow } from 'zustand/react/shallow';
import { WithdrawalModal } from '@/components/settings/WithdrawalModal';
import { useSettingsStyles } from '@/components/settings/settingsShared';
import {
  computeEstimatedNetExternalCapitalCents,
  formatCents,
  getWithdrawFeeRateForPlatform,
  yuanToCents,
} from '@/engine/finance';
import { settingsMessages as copy } from '@/i18n/messages/settings';
import { useTranslation } from '@/i18n/useTranslation';
import { usePortfolioStore } from '@/stores/usePortfolioStore';
import { useTheme } from '@/theme/ThemeProvider';
import { formatShortDate, PLATFORM_META } from '@/theme/tokens';
import type { TradingPlatformCode } from '@/types/domain';
import { formatDateYmd } from '@/utils/dateInput';

function todayLocalYmd(): string {
  const now = new Date();
  return formatDateYmd(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function SettingsWithdrawalsPage() {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const styles = useSettingsStyles();
  const {
    feeConfig,
    withdrawals,
    cashflows,
    summary,
    addWithdrawal,
    deleteWithdrawal,
  } = usePortfolioStore(
    useShallow((s) => ({
      feeConfig: s.feeConfig,
      withdrawals: s.withdrawals,
      cashflows: s.cashflows,
      summary: s.summary,
      addWithdrawal: s.addWithdrawal,
      deleteWithdrawal: s.deleteWithdrawal,
    })),
  );

  const [withdrawalModalOpen, setWithdrawalModalOpen] = useState(false);
  const [wdPlatform, setWdPlatform] = useState<TradingPlatformCode>('UUYP');
  const [wdGrossInput, setWdGrossInput] = useState('');
  const [wdFeeInput, setWdFeeInput] = useState('');
  const [wdChannel, setWdChannel] = useState(() => t(copy.alipay));
  const [wdDateStr, setWdDateStr] = useState(() => todayLocalYmd());
  const [wdNotes, setWdNotes] = useState('');

  const totalWithdrawNetCents = withdrawals.reduce(
    (s, w) => s + w.netReceivedCents,
    0,
  );
  const totalWithdrawFeeCents = withdrawals.reduce((s, w) => s + w.feeCents, 0);
  const estimatedNetCapitalCents = computeEstimatedNetExternalCapitalCents(
    cashflows,
    summary?.buckets.cashTotalCents ?? 0,
  );

  const handleSaveWithdrawal = () => {
    const grossCents = yuanToCents(wdGrossInput);
    if (grossCents <= 0) {
      Alert.alert(t(copy.invalidAmount), t(copy.withdrawalPositive));
      return;
    }
    const feeCents =
      wdFeeInput.trim().length > 0
        ? Math.max(0, yuanToCents(wdFeeInput))
        : Math.round(
            grossCents * getWithdrawFeeRateForPlatform(feeConfig, wdPlatform),
          );
    if (feeCents >= grossCents) {
      Alert.alert(t(copy.invalidFee), t(copy.withdrawalFeeTooHigh));
      return;
    }
    const parsedDate = Date.parse(`${wdDateStr.trim()}T12:00:00Z`);
    const withdrawTime = Number.isFinite(parsedDate)
      ? Math.floor(parsedDate / 1000)
      : Math.floor(Date.now() / 1000);
    addWithdrawal({
      platform: wdPlatform,
      grossAmountCents: grossCents,
      feeCents,
      channel: wdChannel.trim() || t(copy.defaultChannel),
      withdrawTime,
      notes: wdNotes.trim() || undefined,
    });
    setWdGrossInput('');
    setWdFeeInput('');
    setWdNotes('');
    setWithdrawalModalOpen(false);
    Alert.alert(
      t(copy.withdrawalRecorded),
      t(
        copy.withdrawalRecordedDetails,
        formatCents(grossCents - feeCents),
        formatCents(feeCents),
      ),
    );
  };

  return (
    <>
      <Text style={styles.groupLabel}>{t(copy.withdrawals)}</Text>
      <View style={styles.sectionCard}>
        <View style={styles.inlineRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.subMeta}>{t(copy.totalWithdrawn)}</Text>
            <Text style={[styles.subTitle, { color: colors.green }]}>
              {formatCents(totalWithdrawNetCents)}
            </Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.subMeta}>{t(copy.totalWithdrawFee)}</Text>
            <Text style={[styles.subTitle, { color: colors.amber }]}>
              {formatCents(totalWithdrawFeeCents)}
            </Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.subMeta}>{t(copy.autoNetCapital)}</Text>
            <Text style={styles.subTitle}>
              {formatCents(estimatedNetCapitalCents)}
            </Text>
          </View>
        </View>
        <Text style={styles.subMeta}>{t(copy.autoNetCapitalHint)}</Text>
        <Pressable
          style={styles.primaryBtn}
          onPress={() => {
            setWdDateStr(todayLocalYmd());
            setWdChannel(t(copy.alipay));
            setWithdrawalModalOpen(true);
          }}
        >
          <Text style={styles.primaryBtnText}>{t(copy.addWithdrawal)}</Text>
        </Pressable>
        {withdrawals.length === 0 ? (
          <Text style={styles.subMeta}>{t(copy.noWithdrawals)}</Text>
        ) : (
          withdrawals.slice(0, 15).map((w) => (
            <View key={w.id} style={styles.subRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.subTitle}>
                  {t(
                    copy.withdrawalLine,
                    t(PLATFORM_META[w.platform].short),
                    w.channel,
                    formatCents(w.netReceivedCents),
                  )}
                </Text>
                <Text style={styles.subMeta}>
                  {t(
                    copy.withdrawalFees,
                    formatShortDate(w.withdrawTime),
                    formatCents(w.feeCents),
                    w.notes ? ` · ${w.notes}` : '',
                  )}
                </Text>
              </View>
              <Pressable
                onPress={() => {
                  Alert.alert(
                    t(copy.confirmDeleteWithdrawalTitle),
                    t(
                      copy.confirmDeleteWithdrawalBody,
                      t(PLATFORM_META[w.platform].short),
                      formatCents(w.netReceivedCents),
                    ),
                    [
                      { text: t(copy.cancel), style: 'cancel' },
                      {
                        text: t(copy.delete),
                        style: 'destructive',
                        onPress: () => deleteWithdrawal(w.id),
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
          ))
        )}
      </View>

      <WithdrawalModal
        visible={withdrawalModalOpen}
        onClose={() => setWithdrawalModalOpen(false)}
        feeConfig={feeConfig}
        wdPlatform={wdPlatform}
        onChangePlatform={setWdPlatform}
        wdGrossInput={wdGrossInput}
        onChangeGrossInput={setWdGrossInput}
        wdFeeInput={wdFeeInput}
        onChangeFeeInput={setWdFeeInput}
        wdChannel={wdChannel}
        onChangeChannel={setWdChannel}
        wdDateStr={wdDateStr}
        onChangeDateStr={setWdDateStr}
        wdNotes={wdNotes}
        onChangeNotes={setWdNotes}
        onSave={handleSaveWithdrawal}
      />
    </>
  );
}
