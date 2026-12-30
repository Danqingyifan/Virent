import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  SettingsNavRow,
  useSettingsStyles,
} from '@/components/settings/settingsShared';
import { settingsMessages as copy } from '@/i18n/messages/settings';
import { localizeErrorMessage } from '@/i18n/storedText';
import { useTranslation } from '@/i18n/useTranslation';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { RADIUS, SPACING, type ThemeColors } from '@/theme/tokens';
import type { AppRuntimeVersionInfo } from '@/utils/appVersionInfo';
import { shareBundledImageAsset } from '@/utils/fileExport';

const QQ_GROUP_NUMBER = '170153667';
const QQ_GROUP_URL = 'https://qm.qq.com/q/ClBITubdf2';
const GITHUB_REPO_URL = 'https://github.com/Danqingyifan/Virent';

const APP_ICON_ASSET = require('../../../assets/icon.png') as number;
const QQ_GROUP_QR_ASSET = require('../../../docs/assets/qq-group-qr.jpg') as number;
const WECHAT_SPONSOR_QR_ASSET =
  require('../../../docs/assets/sponsor-wechat.jpg') as number;
const ALIPAY_SPONSOR_QR_ASSET =
  require('../../../docs/assets/sponsor-alipay.jpg') as number;

interface SettingsAboutPageProps {
  versionInfo: AppRuntimeVersionInfo;
  isPreviewOrDev: boolean;
}

type SponsorChannel = 'WECHAT' | 'ALIPAY';

export function SettingsAboutPage({
  versionInfo,
  isPreviewOrDev,
}: SettingsAboutPageProps) {
  const { language, t } = useTranslation();
  const { colors } = useTheme();
  const styles = useSettingsStyles();
  const localStyles = useThemedStyles(createLocalStyles);
  const [communityOpen, setCommunityOpen] = useState(false);
  const [sponsorOpen, setSponsorOpen] = useState(false);
  const [sponsorChannel, setSponsorChannel] = useState<SponsorChannel>('WECHAT');
  const [isSharingQr, setIsSharingQr] = useState(false);

  const openExternalUrl = async (url: string) => {
    try {
      await Linking.openURL(url);
    } catch (err) {
      Alert.alert(
        t(copy.aboutOpenLinkFailed),
        localizeErrorMessage(language, err),
      );
    }
  };

  const handleShareQr = async (assetModule: number, filename: string) => {
    if (isSharingQr) return;
    setIsSharingQr(true);
    try {
      const result = await shareBundledImageAsset(
        assetModule,
        filename,
        'image/jpeg',
      );
      if (result === 'UNAVAILABLE') {
        Alert.alert(t(copy.aboutShareQrFailed));
      }
    } catch (err) {
      Alert.alert(
        t(copy.aboutShareQrFailed),
        localizeErrorMessage(language, err),
      );
    } finally {
      setIsSharingQr(false);
    }
  };

  const activeSponsorAsset =
    sponsorChannel === 'WECHAT'
      ? WECHAT_SPONSOR_QR_ASSET
      : ALIPAY_SPONSOR_QR_ASSET;
  const activeSponsorFilename =
    sponsorChannel === 'WECHAT'
      ? 'virent-wechat-sponsor.jpg'
      : 'virent-alipay-sponsor.jpg';

  return (
    <>
      {/* Minimalist Brand Header */}
      <View style={localStyles.brandHeader}>
        <Image source={APP_ICON_ASSET} style={localStyles.brandIcon} />
        <Text style={localStyles.brandName}>Virent</Text>
        <Text style={localStyles.brandTagline}>{t(copy.aboutTagline)}</Text>
        <View style={localStyles.versionPill}>
          <Text style={localStyles.versionPillText}>
            {isPreviewOrDev
              ? `v${versionInfo.appVersion} · ${versionInfo.channel} · AGPL-3.0`
              : `v${versionInfo.appVersion} · AGPL-3.0`}
          </Text>
        </View>
      </View>

      {/* Community, Open Source & Optional Support */}
      <View style={styles.groupCard}>
        <SettingsNavRow
          icon="chatbubbles-outline"
          title={t(copy.aboutCommunityTitle)}
          summary={t(copy.aboutCommunitySubtitle)}
          onPress={() => setCommunityOpen(true)}
        />
        <View style={styles.divider} />
        <SettingsNavRow
          icon="logo-github"
          title={t(copy.aboutOpenSourceTitle)}
          summary={t(copy.aboutOpenSourceSubtitle)}
          onPress={() => void openExternalUrl(GITHUB_REPO_URL)}
        />
        <View style={styles.divider} />
        <SettingsNavRow
          icon="cafe-outline"
          title={t(copy.aboutSupportTitle)}
          onPress={() => setSponsorOpen(true)}
        />
      </View>

      {/* QQ Community Sheet */}
      <Modal
        visible={communityOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setCommunityOpen(false)}
      >
        <View style={localStyles.backdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setCommunityOpen(false)}
          />
          <View style={localStyles.sheet}>
            <View style={localStyles.grabber} />
            <View style={localStyles.sheetHeader}>
              <Text style={localStyles.sheetTitle} numberOfLines={1}>
                {t(copy.aboutCommunityGroupName)}
              </Text>
              <Pressable
                style={localStyles.closeBtn}
                hitSlop={8}
                onPress={() => setCommunityOpen(false)}
              >
                <Ionicons name="close" size={18} color={colors.textSecondary} />
              </Pressable>
            </View>
            <ScrollView
              contentContainerStyle={localStyles.sheetBody}
              showsVerticalScrollIndicator={false}
            >
              <Text style={localStyles.sheetHint}>
                {t(copy.aboutCommunityHint)}
              </Text>

              <View style={localStyles.groupIdCard}>
                <Text style={localStyles.groupIdLabel}>
                  {t(copy.aboutCommunityGroupNumberLabel)}
                </Text>
                <Text style={localStyles.groupIdValue} selectable>
                  {QQ_GROUP_NUMBER}
                </Text>
              </View>

              <View style={localStyles.qqQrFrame}>
                <Image
                  source={QQ_GROUP_QR_ASSET}
                  style={localStyles.qqQrImage}
                  resizeMode="contain"
                />
              </View>

              <View style={localStyles.actionStack}>
                <Pressable
                  style={styles.primaryBtn}
                  onPress={() => void openExternalUrl(QQ_GROUP_URL)}
                >
                  <Text style={styles.primaryBtnText}>
                    {t(copy.aboutJoinQqGroup)}
                  </Text>
                </Pressable>
                <Pressable
                  disabled={isSharingQr}
                  style={[styles.ghostBtn, isSharingQr && { opacity: 0.6 }]}
                  onPress={() =>
                    void handleShareQr(QQ_GROUP_QR_ASSET, 'virent-qq-group.jpg')
                  }
                >
                  {isSharingQr ? (
                    <ActivityIndicator size="small" color={colors.textPrimary} />
                  ) : (
                    <Text style={styles.ghostBtnText}>
                      {t(copy.aboutShareQr)}
                    </Text>
                  )}
                </Pressable>
              </View>

              <Text style={localStyles.footnote}>
                {t(copy.aboutQqQrHint)}
              </Text>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Buy Me a Coffee Sheet (QR codes remain completely hidden until user taps) */}
      <Modal
        visible={sponsorOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setSponsorOpen(false)}
      >
        <View style={localStyles.backdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setSponsorOpen(false)}
          />
          <View style={localStyles.sheet}>
            <View style={localStyles.grabber} />
            <View style={localStyles.sheetHeader}>
              <Text style={localStyles.sheetTitle} numberOfLines={1}>
                {t(copy.aboutSupportTitle)}
              </Text>
              <Pressable
                style={localStyles.closeBtn}
                hitSlop={8}
                onPress={() => setSponsorOpen(false)}
              >
                <Ionicons name="close" size={18} color={colors.textSecondary} />
              </Pressable>
            </View>
            <ScrollView
              contentContainerStyle={localStyles.sheetBody}
              showsVerticalScrollIndicator={false}
            >
              <Text style={localStyles.sheetHint}>
                {t(copy.aboutSupportHint)}
              </Text>

              {/* WeChat Pay / Alipay Segmented Switch */}
              <View style={localStyles.channelSegment}>
                {(
                  [
                    { key: 'WECHAT', label: copy.aboutWechatPay },
                    { key: 'ALIPAY', label: copy.aboutAlipay },
                  ] as const
                ).map((item) => {
                  const active = sponsorChannel === item.key;
                  return (
                    <Pressable
                      key={item.key}
                      style={[
                        localStyles.channelBtn,
                        active &&
                          (item.key === 'WECHAT'
                            ? localStyles.channelBtnWechat
                            : localStyles.channelBtnAlipay),
                      ]}
                      onPress={() => setSponsorChannel(item.key)}
                    >
                      <Text
                        style={[
                          localStyles.channelBtnText,
                          active && localStyles.channelBtnTextActive,
                        ]}
                      >
                        {t(item.label)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <View style={localStyles.sponsorQrFrame}>
                <Image
                  source={activeSponsorAsset}
                  style={localStyles.sponsorQrImage}
                  resizeMode="contain"
                />
              </View>

              <Pressable
                disabled={isSharingQr}
                style={[styles.primaryBtn, isSharingQr && { opacity: 0.6 }]}
                onPress={() =>
                  void handleShareQr(activeSponsorAsset, activeSponsorFilename)
                }
              >
                <Text style={styles.primaryBtnText}>
                  {isSharingQr ? t(copy.aboutSharingQr) : t(copy.aboutShareQr)}
                </Text>
              </Pressable>

              <Text style={localStyles.footnote}>{t(copy.aboutQrHint)}</Text>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </>
  );
}

const createLocalStyles = (COLORS: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
  brandHeader: {
    alignItems: 'center',
    paddingVertical: SPACING.xl,
    paddingHorizontal: SPACING.lg,
    gap: 8,
  },
  brandIcon: {
    width: 64,
    height: 64,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  brandName: {
    color: COLORS.textPrimary,
    fontSize: 20,
    fontWeight: '700',
    letterSpacing: 0.2,
    marginTop: 2,
  },
  brandTagline: {
    color: COLORS.textSecondary,
    fontSize: 12.5,
    textAlign: 'center',
    lineHeight: 18,
  },
  versionPill: {
    marginTop: 2,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  versionPillText: {
    color: COLORS.textMuted,
    fontSize: 11.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  backdrop: {
    flex: 1,
    backgroundColor: COLORS.overlay,
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: COLORS.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: COLORS.border,
    paddingTop: 10,
    maxHeight: '88%',
  },
  grabber: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: COLORS.borderActive,
    marginBottom: 8,
  },
  sheetHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: SPACING.lg,
    paddingBottom: SPACING.md,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    gap: 10,
  },
  sheetTitle: {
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
  sheetBody: {
    padding: SPACING.lg,
    paddingBottom: 30,
    gap: 14,
  },
  sheetHint: {
    color: COLORS.textSecondary,
    fontSize: 12.5,
    lineHeight: 18,
  },
  groupIdCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  groupIdLabel: {
    color: COLORS.textSecondary,
    fontSize: 12.5,
    fontWeight: '500',
  },
  groupIdValue: {
    color: COLORS.textPrimary,
    fontSize: 15,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    letterSpacing: 0.5,
  },
  qqQrFrame: {
    alignSelf: 'center',
    width: 240,
    height: 300,
    borderRadius: RADIUS.lg,
    overflow: 'hidden',
    backgroundColor: '#141414',
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  qqQrImage: {
    width: '100%',
    height: '100%',
  },
  channelSegment: {
    flexDirection: 'row',
    padding: 4,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    gap: 6,
  },
  channelBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  channelBtnWechat: {
    backgroundColor: isDark
      ? 'rgba(16, 185, 129, 0.2)'
      : 'rgba(5, 150, 105, 0.14)',
    borderWidth: 1,
    borderColor: isDark
      ? 'rgba(16, 185, 129, 0.55)'
      : 'rgba(5, 150, 105, 0.45)',
  },
  channelBtnAlipay: {
    backgroundColor: isDark
      ? 'rgba(56, 189, 248, 0.2)'
      : 'rgba(2, 132, 199, 0.14)',
    borderWidth: 1,
    borderColor: isDark
      ? 'rgba(56, 189, 248, 0.55)'
      : 'rgba(2, 132, 199, 0.45)',
  },
  channelBtnText: {
    color: COLORS.textSecondary,
    fontSize: 13,
    fontWeight: '600',
  },
  channelBtnTextActive: {
    color: COLORS.textPrimary,
    fontWeight: '700',
  },
  sponsorQrFrame: {
    alignSelf: 'center',
    width: 250,
    height: 330,
    borderRadius: RADIUS.lg,
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  sponsorQrImage: {
    width: '100%',
    height: '100%',
  },
  actionStack: {
    gap: 8,
  },
  footnote: {
    color: COLORS.textMuted,
    fontSize: 11.5,
    lineHeight: 16,
    textAlign: 'center',
  },
});
