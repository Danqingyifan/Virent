import React, { useState } from 'react';
import { Alert, Pressable, Switch, Text, TextInput, View } from 'react-native';
import { useShallow } from 'zustand/react/shallow';
import {
  TRADING_PLATFORMS,
  useSettingsStyles,
} from '@/components/settings/settingsShared';
import {
  getC5SubleaseRewardRate,
  getRentalFeeRateForPlatform,
  getSellFeeRateForPlatform,
  getWithdrawFeeRateForPlatform,
} from '@/engine/finance';
import { settingsMessages as copy } from '@/i18n/messages/settings';
import { useTranslation } from '@/i18n/useTranslation';
import { usePortfolioStore } from '@/stores/usePortfolioStore';
import { useTheme } from '@/theme/ThemeProvider';
import { PLATFORM_META } from '@/theme/tokens';
import type { TradingPlatformCode } from '@/types/domain';

export function SettingsFeesPage() {
  const { t } = useTranslation();
  const { colors, isDark } = useTheme();
  const styles = useSettingsStyles();
  const {
    feeConfig,
    primaryValuationPlatform,
    updateFeeConfig,
    recalculateOrderFees,
  } = usePortfolioStore(
    useShallow((s) => ({
      feeConfig: s.feeConfig,
      primaryValuationPlatform: s.primaryValuationPlatform,
      updateFeeConfig: s.updateFeeConfig,
      recalculateOrderFees: s.recalculateOrderFees,
    })),
  );

  const [sellFeePctMap, setSellFeePctMap] = useState<
    Record<TradingPlatformCode, string>
  >({
    BUFF: (getSellFeeRateForPlatform(feeConfig, 'BUFF') * 100).toFixed(1),
    UUYP: (getSellFeeRateForPlatform(feeConfig, 'UUYP') * 100).toFixed(1),
    C5: (getSellFeeRateForPlatform(feeConfig, 'C5') * 100).toFixed(1),
    ECO: (getSellFeeRateForPlatform(feeConfig, 'ECO') * 100).toFixed(1),
  });
  const [withdrawFeePctMap, setWithdrawFeePctMap] = useState<
    Record<TradingPlatformCode, string>
  >({
    BUFF: (getWithdrawFeeRateForPlatform(feeConfig, 'BUFF') * 100).toFixed(1),
    UUYP: (getWithdrawFeeRateForPlatform(feeConfig, 'UUYP') * 100).toFixed(1),
    C5: (getWithdrawFeeRateForPlatform(feeConfig, 'C5') * 100).toFixed(1),
    ECO: (getWithdrawFeeRateForPlatform(feeConfig, 'ECO') * 100).toFixed(1),
  });
  const [rentalFeePctMap, setRentalFeePctMap] = useState<
    Record<TradingPlatformCode, string>
  >({
    UUYP: (getRentalFeeRateForPlatform(feeConfig, 'UUYP') * 100).toFixed(1),
    C5: (getRentalFeeRateForPlatform(feeConfig, 'C5') * 100).toFixed(1),
    ECO: (getRentalFeeRateForPlatform(feeConfig, 'ECO') * 100).toFixed(1),
    BUFF: (getRentalFeeRateForPlatform(feeConfig, 'BUFF') * 100).toFixed(1),
  });
  const [c5SubleaseRewardPct, setC5SubleaseRewardPct] = useState<string>(() =>
    String(Number((getC5SubleaseRewardRate(feeConfig) * 100).toFixed(2))),
  );

  const rateSignature = JSON.stringify({
    sell: TRADING_PLATFORMS.map((p) => getSellFeeRateForPlatform(feeConfig, p)),
    withdraw: TRADING_PLATFORMS.map((p) => getWithdrawFeeRateForPlatform(feeConfig, p)),
    rental: TRADING_PLATFORMS.map((p) => getRentalFeeRateForPlatform(feeConfig, p)),
    c5Reward: getC5SubleaseRewardRate(feeConfig),
  });
  const [prevRateSignature, setPrevRateSignature] = useState(rateSignature);
  if (prevRateSignature !== rateSignature) {
    setPrevRateSignature(rateSignature);
    setSellFeePctMap({
      BUFF: (getSellFeeRateForPlatform(feeConfig, 'BUFF') * 100).toFixed(1),
      UUYP: (getSellFeeRateForPlatform(feeConfig, 'UUYP') * 100).toFixed(1),
      C5: (getSellFeeRateForPlatform(feeConfig, 'C5') * 100).toFixed(1),
      ECO: (getSellFeeRateForPlatform(feeConfig, 'ECO') * 100).toFixed(1),
    });
    setWithdrawFeePctMap({
      BUFF: (getWithdrawFeeRateForPlatform(feeConfig, 'BUFF') * 100).toFixed(1),
      UUYP: (getWithdrawFeeRateForPlatform(feeConfig, 'UUYP') * 100).toFixed(1),
      C5: (getWithdrawFeeRateForPlatform(feeConfig, 'C5') * 100).toFixed(1),
      ECO: (getWithdrawFeeRateForPlatform(feeConfig, 'ECO') * 100).toFixed(1),
    });
    setRentalFeePctMap({
      UUYP: (getRentalFeeRateForPlatform(feeConfig, 'UUYP') * 100).toFixed(1),
      C5: (getRentalFeeRateForPlatform(feeConfig, 'C5') * 100).toFixed(1),
      ECO: (getRentalFeeRateForPlatform(feeConfig, 'ECO') * 100).toFixed(1),
      BUFF: (getRentalFeeRateForPlatform(feeConfig, 'BUFF') * 100).toFixed(1),
    });
    setC5SubleaseRewardPct(
      String(Number((getC5SubleaseRewardRate(feeConfig) * 100).toFixed(2))),
    );
  }

  const buildSellRatesFromInputs = (): Record<TradingPlatformCode, number> => {
    const parseRate = (raw: string) =>
      Math.max(0, Math.min(20, Number.parseFloat(raw) || 0)) / 100;
    return {
      BUFF: parseRate(sellFeePctMap.BUFF),
      UUYP: parseRate(sellFeePctMap.UUYP),
      C5: parseRate(sellFeePctMap.C5),
      ECO: parseRate(sellFeePctMap.ECO),
    };
  };

  const buildWithdrawRatesFromInputs = (): Record<TradingPlatformCode, number> => {
    const parseRate = (raw: string) =>
      Math.max(0, Math.min(10, Number.parseFloat(raw) || 0)) / 100;
    return {
      BUFF: parseRate(withdrawFeePctMap.BUFF),
      UUYP: parseRate(withdrawFeePctMap.UUYP),
      C5: parseRate(withdrawFeePctMap.C5),
      ECO: parseRate(withdrawFeePctMap.ECO),
    };
  };

  const buildRentalRatesFromInputs = (): Record<TradingPlatformCode, number> => {
    const parseRate = (raw: string) =>
      Math.max(0, Math.min(50, Number.parseFloat(raw) || 0)) / 100;
    return {
      UUYP: parseRate(rentalFeePctMap.UUYP),
      C5: parseRate(rentalFeePctMap.C5),
      ECO: parseRate(rentalFeePctMap.ECO),
      BUFF: parseRate(rentalFeePctMap.BUFF),
    };
  };

  const buildC5SubleaseRewardRateFromInput = (): number => {
    const parsed = Number.parseFloat(c5SubleaseRewardPct);
    if (!Number.isFinite(parsed)) return 0;
    return Math.max(0, Math.min(50, parsed)) / 100;
  };

  const handleApplyFees = () => {
    const sellRates = buildSellRatesFromInputs();
    const withdrawRates = buildWithdrawRatesFromInputs();
    const fallbackPlatform: TradingPlatformCode = primaryValuationPlatform;
    updateFeeConfig({
      sellFeeRate: sellRates[fallbackPlatform],
      withdrawFeeRate: withdrawRates[fallbackPlatform],
      sellFeeRates: sellRates,
      withdrawFeeRates: withdrawRates,
      rentalFeeRates: buildRentalRatesFromInputs(),
      c5SubleaseRewardRate: buildC5SubleaseRewardRateFromInput(),
    });
    Alert.alert(t(copy.updated), t(copy.feeSettingsApplied));
  };

  return (
    <>
      <Text style={styles.groupLabel}>{t(copy.feeSettings)}</Text>
      <View style={styles.sectionCard}>
        <Text style={styles.fieldLabel}>{t(copy.sellFee)}</Text>
        <View style={styles.feeGrid}>
          {TRADING_PLATFORMS.map((code) => (
            <View key={code} style={styles.feeCell}>
              <Text style={styles.subMeta}>{t(PLATFORM_META[code].short)}</Text>
              <TextInput
                value={sellFeePctMap[code]}
                onChangeText={(txt) =>
                  setSellFeePctMap((prev) => ({
                    ...prev,
                    [code]: txt,
                  }))
                }
                keyboardType="decimal-pad"
                style={styles.input}
              />
            </View>
          ))}
        </View>
        <Text style={styles.fieldLabel}>{t(copy.withdrawalFee)}</Text>
        <View style={styles.feeGrid}>
          {TRADING_PLATFORMS.map((code) => (
            <View key={code} style={styles.feeCell}>
              <Text style={styles.subMeta}>{t(PLATFORM_META[code].short)}</Text>
              <TextInput
                value={withdrawFeePctMap[code]}
                onChangeText={(txt) =>
                  setWithdrawFeePctMap((prev) => ({
                    ...prev,
                    [code]: txt,
                  }))
                }
                keyboardType="decimal-pad"
                style={styles.input}
              />
            </View>
          ))}
        </View>
        <Text style={styles.fieldLabel}>{t(copy.rentalFees)}</Text>
        <View style={styles.feeGrid}>
          {TRADING_PLATFORMS.map((code) => (
            <View key={code} style={styles.feeCell}>
              <Text style={styles.subMeta}>{t(PLATFORM_META[code].short)}</Text>
              <TextInput
                value={rentalFeePctMap[code]}
                onChangeText={(txt) =>
                  setRentalFeePctMap((prev) => ({
                    ...prev,
                    [code]: txt,
                  }))
                }
                keyboardType="decimal-pad"
                style={styles.input}
              />
            </View>
          ))}
        </View>
        <View style={styles.c5RewardRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.fieldLabel}>
              {t(copy.c5SubleaseRewardLabel)}
            </Text>
            <Text style={styles.subMeta}>{t(copy.c5SubleaseRewardHint)}</Text>
          </View>
          <TextInput
            value={c5SubleaseRewardPct}
            onChangeText={setC5SubleaseRewardPct}
            keyboardType="decimal-pad"
            style={[styles.input, { width: 72, textAlign: 'right' }]}
          />
        </View>
        <View style={styles.switchRow}>
          <Text style={[styles.subTitle, styles.switchLabel]}>
            {t(copy.deductWithdrawalFee)}
          </Text>
          <Switch
            value={feeConfig.deductWithdrawFeeInApr}
            onValueChange={(v) =>
              updateFeeConfig({ deductWithdrawFeeInApr: v })
            }
            trackColor={{
              false: isDark ? colors.border : colors.borderActive,
              true: colors.green,
            }}
            thumbColor={colors.onColorText}
          />
        </View>
        <View style={styles.inlineRow}>
          <Pressable
            style={[styles.primaryBtn, { flex: 1 }]}
            onPress={handleApplyFees}
          >
            <Text style={styles.primaryBtnText}>{t(copy.saveRates)}</Text>
          </Pressable>
          <Pressable
            style={[styles.ghostBtn, { flex: 1 }]}
            onPress={() => {
              const sellRates = buildSellRatesFromInputs();
              const withdrawRates = buildWithdrawRatesFromInputs();
              const res = recalculateOrderFees({
                rentalFeeRates: buildRentalRatesFromInputs(),
                sellFeeRates: sellRates,
                withdrawFeeRates: withdrawRates,
                c5SubleaseRewardRate: buildC5SubleaseRewardRateFromInput(),
              });
              Alert.alert(
                t(copy.recalculated),
                t(
                  copy.recalculateOrdersDetails,
                  res.rentalsUpdated,
                  res.sellsUpdated,
                ),
              );
            }}
          >
            <Text style={styles.ghostBtnText}>{t(copy.recalculateRentals)}</Text>
          </Pressable>
        </View>
      </View>
    </>
  );
}
