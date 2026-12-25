import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Stack, useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import {
  buildSyncBatchesFromTradeDrafts,
  extractRentalsFromScreenshot,
  extractTradesFromScreenshot,
  RecognizedRentalDraft,
  RecognizedTradeDraft,
  ScreenshotOrderKind,
} from '@/adapters/ocr/screenshotOrderParser';
import {
  testVlmEndpointConnection,
  VLM_PRESETS,
  VlmConfig,
  VlmPresetKey,
} from '@/infra/ai/vlmClient';
import { getVaultSecret, saveVaultSecret } from '@/infra/security/vault';
import { loadAppSetting, saveAppSetting } from '@/db/repositories/portfolioRepo';
import { parseDateToSecCst } from '@/utils/dateInput';
import { usePortfolioStore } from '@/stores/usePortfolioStore';
import { useShallow } from 'zustand/react/shallow';
import { TradingPlatformCode } from '@/types/domain';
import { formatCents, yuanToCents } from '@/engine/finance';
import { logDiag } from '@/utils/diagLogger';
import { DatePickerField } from '@/components/DatePickerField';
import { OcrAssetPickerModal } from '@/components/ocr/OcrAssetPickerModal';
import { VlmConfigPanel } from '@/components/ocr/VlmConfigPanel';
import { COLORS, PLATFORM_META, RADIUS, SPACING } from '@/theme/tokens';
import { screenshotMessages as copy } from '@/i18n/messages/screenshot';
import { useTranslation } from '@/i18n/useTranslation';
import { itemDisplayName } from '@/i18n/itemName';

const PLATFORMS: TradingPlatformCode[] = ['BUFF', 'UUYP', 'C5', 'ECO'];

const PRESET_PROFILES_SETTING_KEY = 'vlm_preset_profiles_v1';
type SavedVlmProfiles = Partial<
  Record<VlmPresetKey, { baseUrl: string; model: string }>
>;

function loadSavedVlmProfiles(): SavedVlmProfiles {
  try {
    const raw = loadAppSetting(PRESET_PROFILES_SETTING_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as SavedVlmProfiles;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveVlmPresetProfile(cfg: VlmConfig): void {
  const profiles = loadSavedVlmProfiles();
  profiles[cfg.preset] = {
    baseUrl: cfg.baseUrl.trim(),
    model: cfg.model.trim(),
  };
  saveAppSetting(PRESET_PROFILES_SETTING_KEY, JSON.stringify(profiles));
  saveAppSetting('vlm_provider_config', JSON.stringify(cfg));
}

function loadSavedVlmConfig(): VlmConfig {
  try {
    const raw = loadAppSetting('vlm_provider_config');
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<VlmConfig>;
      if (parsed.baseUrl && parsed.model) {
        return {
          preset: parsed.preset ?? 'GEMINI',
          baseUrl: parsed.baseUrl,
          model: parsed.model,
        };
      }
    }
  } catch {
    // ignore
  }
  return {
    preset: 'GEMINI',
    baseUrl: VLM_PRESETS.GEMINI.baseUrl,
    model: VLM_PRESETS.GEMINI.model,
  };
}

export default function ImportScreenshotScreen() {
  const { language, t } = useTranslation();
  const router = useRouter();
  const { assets, dictionaryMap, summary, addRental, ingestSyncBatch } =
    usePortfolioStore(
      useShallow((s) => ({
        assets: s.assets,
        dictionaryMap: s.dictionaryMap,
        summary: s.summary,
        addRental: s.addRental,
        ingestSyncBatch: s.ingestSyncBatch,
      })),
    );

  const [config, setConfig] = useState<VlmConfig>(() => loadSavedVlmConfig());
  const initialConfigRef = useRef(config);
  const [apiKey, setApiKey] = useState('');
  const [configExpanded, setConfigExpanded] = useState(true);
  const [orderKind, setOrderKind] = useState<ScreenshotOrderKind>('RENTAL');
  const [defaultPlatform, setDefaultPlatform] =
    useState<TradingPlatformCode>('UUYP');

  const [isRecognizing, setIsRecognizing] = useState(false);
  const [isTestingConn, setIsTestingConn] = useState(false);
  const [connStatus, setConnStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [progressText, setProgressText] = useState('');
  const [drafts, setDrafts] = useState<RecognizedRentalDraft[]>([]);
  const [tradeDrafts, setTradeDrafts] = useState<RecognizedTradeDraft[]>([]);
  // Keep raw text buffers so numeric TextInputs never snap back while backspacing/typing decimals
  const [rentalTextMap, setRentalTextMap] = useState<
    Record<string, { leaseDays?: string; netRent?: string }>
  >({});
  const [tradePriceTextMap, setTradePriceTextMap] = useState<
    Record<string, string>
  >({});
  const mountedRef = useRef(true);
  const ocrAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      ocrAbortRef.current?.abort();
      ocrAbortRef.current = null;
    };
  }, []);

  // Asset picker modal for assigning/changing matched asset on a draft
  const [pickingForDraftId, setPickingForDraftId] = useState<string | null>(null);
  const [pickingKind, setPickingKind] = useState<'RENTAL' | 'TRADE'>('RENTAL');
  const [assetSearch, setAssetSearch] = useState('');

  const presetMeta = VLM_PRESETS[config.preset] ?? VLM_PRESETS.OPENAI_COMPAT;

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const savedKey = await getVaultSecret('cred_vlm_api_key');
      if (cancelled) return;
      const initialCfg = initialConfigRef.current;
      if (savedKey) {
        setApiKey(savedKey);
        setConfigExpanded(false);
      } else if (
        !VLM_PRESETS[initialCfg.preset]?.requiresApiKey &&
        initialCfg.baseUrl
      ) {
        setConfigExpanded(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const filteredAssets = useMemo(() => {
    const q = assetSearch.trim().toLowerCase();
    if (!q) return assets;
    return assets.filter((a) => {
      const d = dictionaryMap[a.canonicalId];
      const hay = `${d?.cnName ?? ''} ${d?.marketHashName ?? ''} ${a.paintWearRaw ?? ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [assets, dictionaryMap, assetSearch]);

  const applyPreset = (preset: VlmPresetKey) => {
    const saved = loadSavedVlmProfiles()[preset];
    const p = VLM_PRESETS[preset];
    setConfig({
      preset,
      baseUrl: saved?.baseUrl || p.baseUrl,
      model: saved?.model || p.model,
    });
    setConnStatus(null);
  };

  const handleSaveConfig = async () => {
    await saveVaultSecret('cred_vlm_api_key', apiKey.trim());
    saveVlmPresetProfile(config);
    setConfigExpanded(false);
    Alert.alert(
      t(copy.configSaved),
      apiKey.trim()
        ? t(copy.encryptedConfig)
        : t(copy.keylessConfig),
    );
  };

  const handleTestConnection = async () => {
    setIsTestingConn(true);
    setConnStatus(null);
    const targetUrl = config.baseUrl.trim();
    logDiag(
      'INFO',
      'SYNC',
      `[OCR-TEST] 开始测试视觉接口连通性 (${config.preset} / ${config.model})`,
      { url: targetUrl, hasApiKey: Boolean(apiKey.trim()) },
    );
    try {
      const result = await testVlmEndpointConnection({
        config,
        apiKey,
      });
      setConnStatus({ ok: result.ok, text: result.message });
      if (result.ok) {
        saveVlmPresetProfile(config);
      }
      logDiag(
        result.ok ? 'INFO' : 'ERROR',
        'SYNC',
        `[OCR-TEST] ${result.ok ? t(copy.connectionSuccess) : t(copy.connectionFailed)} (${result.latencyMs}ms): ${result.message}`,
        { url: targetUrl, model: config.model, preset: config.preset },
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setConnStatus({ ok: false, text: msg });
      logDiag('ERROR', 'SYNC', `[OCR-TEST] 测试异常: ${msg}`, {
        url: targetUrl,
        model: config.model,
      });
    } finally {
      setIsTestingConn(false);
    }
  };

  const handlePickAndRecognize = async () => {
    const cleanKey = apiKey.trim();
    if (presetMeta.requiresApiKey && !cleanKey) {
      setConfigExpanded(true);
      Alert.alert(
        t(copy.missingKey),
        t(copy.missingKeyHint),
      );
      return;
    }
    if (!config.baseUrl.trim() || !config.model.trim()) {
      setConfigExpanded(true);
      Alert.alert(t(copy.incompleteConfig), t(copy.configRequired));
      return;
    }

    // Persist latest config automatically
    await saveVaultSecret('cred_vlm_api_key', cleanKey);
    saveVlmPresetProfile(config);

    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert(t(copy.photoPermission), t(copy.photoPermissionHint));
      return;
    }

    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      base64: true,
      quality: 0.72,
    });

    if (picked.canceled || !picked.assets || picked.assets.length === 0) {
      return;
    }

    setIsRecognizing(true);
    const total = picked.assets.length;
    const newlyRecognizedRentals: RecognizedRentalDraft[] = [];
    const newlyRecognizedTrades: RecognizedTradeDraft[] = [];
    const errors: string[] = [];
    const maxSec = Math.round(presetMeta.timeoutMs / 1000);
    const currentKind = orderKind;
    ocrAbortRef.current?.abort();
    const abortController = new AbortController();
    ocrAbortRef.current = abortController;

    try {
      for (let i = 0; i < total; i++) {
        if (!mountedRef.current || abortController.signal.aborted) break;
        const img = picked.assets[i];
        if (!img.base64) {
          errors.push(t(copy.unreadableImage, i + 1));
          logDiag('ERROR', 'SYNC', `[OCR] 截图 #${i + 1} 未能读取 Base64 数据`);
          continue;
        }
        const approxKb = Math.round((img.base64.length * 3) / 4 / 1024);
        const dimLabel =
          img.width && img.height ? `${img.width}×${img.height}` : t(copy.unknownSize);
        const startedAt = Date.now();

        setProgressText(
          t(copy.recognizingStart, i + 1, total, dimLabel, approxKb, maxSec),
        );
        logDiag(
          'INFO',
          'SYNC',
          `[OCR][${currentKind}] 开始上传并识别截图 #${i + 1}/${total} (${dimLabel}, ${approxKb} KB, ${config.model})`,
          { url: config.baseUrl.trim(), preset: config.preset },
        );

        const ticker = setInterval(() => {
          if (!mountedRef.current) return;
          const sec = Math.floor((Date.now() - startedAt) / 1000);
          setProgressText(
            t(copy.recognizing, i + 1, total, dimLabel, approxKb, sec, maxSec),
          );
        }, 1000);

        try {
          if (currentKind === 'RENTAL') {
            const items = await extractRentalsFromScreenshot({
              imageBase64: img.base64,
              mimeType: img.mimeType ?? 'image/jpeg',
              config,
              apiKey: cleanKey,
              defaultPlatform,
              assets,
              dictionaryMap,
              signal: abortController.signal,
            });
            const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
            newlyRecognizedRentals.push(...items);
            logDiag(
              'INFO',
              'SYNC',
              `[OCR][RENTAL] 截图 #${i + 1} 识别完成 (${elapsedSec}s)，提取 +${items.length} 笔租单 (${config.model})`,
            );
          } else {
            const items = await extractTradesFromScreenshot({
              imageBase64: img.base64,
              mimeType: img.mimeType ?? 'image/jpeg',
              direction: currentKind,
              config,
              apiKey: cleanKey,
              defaultPlatform,
              assets,
              dictionaryMap,
              signal: abortController.signal,
            });
            const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
            newlyRecognizedTrades.push(...items);
            logDiag(
              'INFO',
              'SYNC',
              `[OCR][${currentKind}] 截图 #${i + 1} 识别完成 (${elapsedSec}s)，提取 +${items.length} 笔${currentKind === 'BUY' ? '买单' : '卖单'} (${config.model})`,
            );
          }
        } catch (err) {
          if (!mountedRef.current || abortController.signal.aborted) break;
          const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
          const msg = err instanceof Error ? err.message : String(err);
          errors.push(t(copy.imageFailed, i + 1, elapsedSec, msg));
          logDiag(
            'ERROR',
            'SYNC',
            `[OCR][${currentKind}] 截图 #${i + 1} 识别失败 (${elapsedSec}s): ${msg}`,
          );
        } finally {
          clearInterval(ticker);
        }
      }

      if (!mountedRef.current || abortController.signal.aborted) return;

      const foundCount =
        currentKind === 'RENTAL'
          ? newlyRecognizedRentals.length
          : newlyRecognizedTrades.length;

      if (currentKind === 'RENTAL' && newlyRecognizedRentals.length > 0) {
        setDrafts((prev) => [...newlyRecognizedRentals, ...prev]);
        setProgressText(
          t(copy.recognitionComplete, newlyRecognizedRentals.length),
        );
      } else if (currentKind !== 'RENTAL' && newlyRecognizedTrades.length > 0) {
        setTradeDrafts((prev) => [...newlyRecognizedTrades, ...prev]);
        const kindLabel = t(currentKind === 'BUY' ? copy.kindBuy : copy.kindSell);
        setProgressText(
          t(copy.tradeRecognitionComplete, newlyRecognizedTrades.length, kindLabel),
        );
      } else {
        setProgressText(
          errors.length > 0
            ? errors[0]
            : t(copy.noRecognizedRentals),
        );
      }
      if (errors.length > 0 && foundCount > 0) {
        Alert.alert(t(copy.someFailed), errors.join('\n'));
      } else if (errors.length > 0 && foundCount === 0) {
        Alert.alert(t(copy.recognitionFailed), errors.join('\n'));
      }
    } finally {
      if (ocrAbortRef.current === abortController) {
        ocrAbortRef.current = null;
      }
      if (mountedRef.current) {
        setIsRecognizing(false);
      }
    }
  };

  const updateDraft = (
    id: string,
    patch: Partial<RecognizedRentalDraft>,
  ) => {
    setDrafts((prev) =>
      prev.map((d) => (d.id === id ? { ...d, ...patch } : d)),
    );
  };

  const removeDraft = (id: string) => {
    setDrafts((prev) => prev.filter((d) => d.id !== id));
  };

  const updateTradeDraft = (
    id: string,
    patch: Partial<RecognizedTradeDraft>,
  ) => {
    setTradeDrafts((prev) =>
      prev.map((d) => (d.id === id ? { ...d, ...patch } : d)),
    );
  };

  const removeTradeDraft = (id: string) => {
    setTradeDrafts((prev) => prev.filter((d) => d.id !== id));
  };

  const visibleTradeDrafts = useMemo(
    () =>
      orderKind === 'RENTAL'
        ? []
        : tradeDrafts.filter((d) => d.direction === orderKind),
    [tradeDrafts, orderKind],
  );

  const selectedReadyTradeDrafts = useMemo(
    () => visibleTradeDrafts.filter((d) => d.selected && d.priceCents > 0),
    [visibleTradeDrafts],
  );

  const handleCommitTrades = () => {
    if (selectedReadyTradeDrafts.length === 0) {
      Alert.alert(t(copy.noReadyTrades), t(copy.noReadyTradesHint));
      return;
    }

    const batches = buildSyncBatchesFromTradeDrafts(
      selectedReadyTradeDrafts,
      assets,
      dictionaryMap,
    );
    let buys = 0;
    let sells = 0;
    let pending = 0;
    for (const b of batches) {
      const report = ingestSyncBatch(b);
      buys += report.buysImported;
      sells += report.sellsImported;
      pending += report.pendingConfirmCount;
    }

    const writtenIds = new Set(selectedReadyTradeDrafts.map((d) => d.id));
    setTradeDrafts((prev) => prev.filter((d) => !writtenIds.has(d.id)));

    const parts: string[] = [];
    if (buys > 0) parts.push(t(copy.tradeImportBuys, buys));
    if (sells > 0) parts.push(t(copy.tradeImportSells, sells));
    if (pending > 0) parts.push(t(copy.tradeImportPending, pending));

    Alert.alert(
      t(copy.tradeImportComplete),
      parts.length > 0
        ? t(copy.tradeImportSummary, parts.join(' · '))
        : t(copy.tradeImportFallbackDone),
      [{ text: t(copy.done), onPress: () => router.back() }],
    );
  };

  const selectedReadyDrafts = useMemo(
    () =>
      drafts.filter(
        (d) => d.selected && d.matchedAssetId !== null && d.netRentCents > 0,
      ),
    [drafts],
  );

  const selectedUnmatchedCount = useMemo(
    () =>
      drafts.filter((d) => d.selected && d.matchedAssetId === null).length,
    [drafts],
  );

  const handleCommitAll = () => {
    if (selectedReadyDrafts.length === 0) {
      Alert.alert(
        t(copy.noReadyRentals),
        selectedUnmatchedCount > 0
          ? t(copy.unmatchedHint, selectedUnmatchedCount)
          : t(copy.recognizeFirst),
      );
      return;
    }

    let written = 0;
    for (const d of selectedReadyDrafts) {
      if (!d.matchedAssetId) continue;
      const targetAsset = assets.find((a) => a.id === d.matchedAssetId);
      const depositCents =
        (targetAsset
          ? summary?.metricsByAssetId[targetAsset.id]?.marketFloorValueCents
          : 0) ??
        targetAsset?.purchaseCostCents ??
        0;

      addRental({
        assetId: d.matchedAssetId,
        platform: d.platform,
        status: d.status,
        leaseDays: d.leaseDays,
        dailyRentCents: d.dailyRentCents,
        platformFeeRate: 0,
        depositCents,
        netRentOverrideCents: d.netRentCents,
        startTime: parseDateToSecCst(d.startDateStr),
      });
      written++;
    }

    const writtenIds = new Set(selectedReadyDrafts.map((d) => d.id));
    setDrafts((prev) => prev.filter((d) => !writtenIds.has(d.id)));

    Alert.alert(
      t(copy.importComplete),
      t(copy.importCounts, written),
      [
        {
          text: t(copy.done),
          onPress: () => router.back(),
        },
      ],
    );
  };

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ title: t(copy.title) }} />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        {/* Step 1: VLM Config */}
        <VlmConfigPanel
          config={config}
          setConfig={setConfig}
          apiKey={apiKey}
          onChangeApiKey={setApiKey}
          configExpanded={configExpanded}
          onToggleExpanded={() => setConfigExpanded((v) => !v)}
          onApplyPreset={applyPreset}
          isTestingConn={isTestingConn}
          onTestConnection={() => void handleTestConnection()}
          onSaveConfig={() => void handleSaveConfig()}
          connStatus={connStatus}
        />

        {/* Step 2: Pick Screenshots */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t(copy.chooseSection)}</Text>
          <Text style={styles.cardSub}>{t(copy.screenshotHint)}</Text>

          <Text style={styles.label}>{t(copy.orderKindLabel)}</Text>
          <View style={styles.chipRow}>
            {(
              [
                { key: 'RENTAL', label: t(copy.kindRental) },
                { key: 'BUY', label: t(copy.kindBuy) },
                { key: 'SELL', label: t(copy.kindSell) },
              ] as { key: ScreenshotOrderKind; label: string }[]
            ).map((opt) => (
              <Pressable
                key={opt.key}
                onPress={() => setOrderKind(opt.key)}
                style={[
                  styles.chip,
                  orderKind === opt.key && styles.chipActive,
                ]}
              >
                <Text
                  style={[
                    styles.chipText,
                    orderKind === opt.key && styles.chipTextActive,
                  ]}
                >
                  {opt.label}
                </Text>
              </Pressable>
            ))}
          </View>

          <Text style={styles.label}>{t(copy.defaultPlatform)}</Text>
          <View style={styles.chipRow}>
            {PLATFORMS.map((p) => (
              <Pressable
                key={p}
                onPress={() => setDefaultPlatform(p)}
                style={[
                  styles.chip,
                  defaultPlatform === p && styles.chipActive,
                ]}
              >
                <Text
                  style={[
                    styles.chipText,
                    defaultPlatform === p && styles.chipTextActive,
                  ]}
                >
                  {t(PLATFORM_META[p].short)}
                </Text>
              </Pressable>
            ))}
          </View>

          <Pressable
            style={[styles.primaryBtn, isRecognizing && { opacity: 0.6 }]}
            disabled={isRecognizing}
            onPress={() => void handlePickAndRecognize()}
          >
            {isRecognizing ? (
              <ActivityIndicator size="small" color="#06121E" />
            ) : (
              <Ionicons name="images-outline" size={18} color="#06121E" />
            )}
            <Text style={styles.primaryBtnText}>
              {isRecognizing
                ? t(copy.scanning)
                : t(copy.chooseImages)}
            </Text>
          </Pressable>

          {progressText ? (
            <Text style={styles.progressText}>{progressText}</Text>
          ) : null}
        </View>

        {/* Step 3A: Preview & Edit Rental Drafts */}
        {orderKind === 'RENTAL' && drafts.length > 0 ? (
          <View style={styles.card}>
            <View style={styles.cardHeaderRow}>
              <Text style={styles.cardTitle}>{t(copy.reviewSection, drafts.length)}</Text>
              <Pressable onPress={() => setDrafts([])}>
                <Text style={styles.clearText}>{t(copy.clearDrafts)}</Text>
              </Pressable>
            </View>
            <Text style={styles.cardSub}>{t(copy.reviewHint)}</Text>

            {drafts.map((d) => {
              const matchedAsset = d.matchedAssetId
                ? assets.find((a) => a.id === d.matchedAssetId)
                : undefined;
              const matchedName = matchedAsset
                ? itemDisplayName(language, dictionaryMap[matchedAsset.canonicalId], matchedAsset.canonicalId)
                : null;

              return (
                <View key={d.id} style={styles.draftItem}>
                  <View style={styles.draftTopRow}>
                    <Pressable
                      onPress={() =>
                        updateDraft(d.id, { selected: !d.selected })
                      }
                      hitSlop={8}
                    >
                      <Ionicons
                        name={d.selected ? 'checkbox' : 'square-outline'}
                        size={20}
                        color={d.selected ? COLORS.accent : COLORS.textMuted}
                      />
                    </Pressable>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.draftSkinName} numberOfLines={2}>
                        {d.skinName}
                      </Text>
                      <Text style={styles.draftMeta}>
                        {t(PLATFORM_META[d.platform].short)} ·{' '}
                        {d.status === 'ACTIVE' ? t(copy.active) : t(copy.returned)}
                        {d.wearHint ? t(copy.float, d.wearHint) : ''}
                      </Text>
                    </View>
                    <Pressable
                      onPress={() => removeDraft(d.id)}
                      hitSlop={8}
                    >
                      <Ionicons
                        name="trash-outline"
                        size={16}
                        color={COLORS.red}
                      />
                    </Pressable>
                  </View>

                  {/* Matched Asset Selector */}
                  <Pressable
                    style={[
                      styles.matchBtn,
                      !matchedAsset && styles.matchBtnWarn,
                    ]}
                    onPress={() => {
                      setAssetSearch('');
                      setPickingKind('RENTAL');
                      setPickingForDraftId(d.id);
                    }}
                  >
                    <Ionicons
                      name={
                        matchedAsset
                          ? 'link-outline'
                          : 'alert-circle-outline'
                      }
                      size={14}
                      color={matchedAsset ? COLORS.green : COLORS.amber}
                    />
                    <Text
                      style={[
                        styles.matchBtnText,
                        { color: matchedAsset ? COLORS.green : COLORS.amber },
                      ]}
                      numberOfLines={1}
                    >
                      {matchedName
                        ? t(copy.matched, matchedName)
                        : t(copy.unmatched)}
                    </Text>
                  </Pressable>

                  {/* Editable Days / Net Rent / Start Date */}
                  <View style={styles.draftInputsRow}>
                    <View style={{ flex: 0.7 }}>
                      <Text style={styles.miniLabel}>{t(copy.duration)}</Text>
                      <TextInput
                        value={rentalTextMap[d.id]?.leaseDays ?? String(d.leaseDays)}
                        onChangeText={(txt) => {
                          setRentalTextMap((prev) => ({
                            ...prev,
                            [d.id]: { ...prev[d.id], leaseDays: txt },
                          }));
                          const parsed = Number.parseInt(txt, 10);
                          if (Number.isFinite(parsed) && parsed >= 1) {
                            updateDraft(d.id, { leaseDays: parsed });
                          }
                        }}
                        onBlur={() => {
                          const raw = rentalTextMap[d.id]?.leaseDays;
                          const parsed = raw !== undefined ? Number.parseInt(raw, 10) : d.leaseDays;
                          const finalDays = Number.isFinite(parsed) && parsed >= 1 ? parsed : 1;
                          updateDraft(d.id, { leaseDays: finalDays });
                          setRentalTextMap((prev) => ({
                            ...prev,
                            [d.id]: { ...prev[d.id], leaseDays: String(finalDays) },
                          }));
                        }}
                        keyboardType="number-pad"
                        style={styles.miniInput}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.miniLabel}>{t(copy.netRent)}</Text>
                      <TextInput
                        value={rentalTextMap[d.id]?.netRent ?? (d.netRentCents / 100).toFixed(2)}
                        onChangeText={(txt) => {
                          setRentalTextMap((prev) => ({
                            ...prev,
                            [d.id]: { ...prev[d.id], netRent: txt },
                          }));
                          updateDraft(d.id, {
                            netRentCents: Math.max(0, yuanToCents(txt)),
                          });
                        }}
                        onBlur={() => {
                          setRentalTextMap((prev) => ({
                            ...prev,
                            [d.id]: {
                              ...prev[d.id],
                              netRent: (d.netRentCents / 100).toFixed(2),
                            },
                          }));
                        }}
                        keyboardType="decimal-pad"
                        style={styles.miniInput}
                      />
                    </View>
                    <View style={{ flex: 1.3 }}>
                      <Text style={styles.miniLabel}>{t(copy.startDate)}</Text>
                      <DatePickerField
                        compact
                        value={d.startDateStr}
                        onChange={(txt) => updateDraft(d.id, { startDateStr: txt })}
                        title={t(copy.startDate)}
                      />
                    </View>
                  </View>
                </View>
              );
            })}
          </View>
        ) : null}

        {/* Step 3B: Preview & Edit BUY / SELL Drafts */}
        {orderKind !== 'RENTAL' && visibleTradeDrafts.length > 0 ? (
          <View style={styles.card}>
            <View style={styles.cardHeaderRow}>
              <Text style={styles.cardTitle}>
                {t(
                  copy.tradeReviewSection,
                  visibleTradeDrafts.length,
                  t(orderKind === 'BUY' ? copy.kindBuy : copy.kindSell),
                )}
              </Text>
              <Pressable
                onPress={() =>
                  setTradeDrafts((prev) =>
                    prev.filter((d) => d.direction !== orderKind),
                  )
                }
              >
                <Text style={styles.clearText}>{t(copy.clearDrafts)}</Text>
              </Pressable>
            </View>
            <Text style={styles.cardSub}>
              {orderKind === 'BUY'
                ? t(copy.buyReviewHint)
                : t(copy.sellReviewHint)}
            </Text>

            {visibleTradeDrafts.map((d) => {
              const matchedAsset = d.matchedAssetId
                ? assets.find((a) => a.id === d.matchedAssetId)
                : undefined;
              const matchedName = matchedAsset
                ? itemDisplayName(
                    language,
                    dictionaryMap[matchedAsset.canonicalId],
                    matchedAsset.canonicalId,
                  )
                : null;

              return (
                <View key={d.id} style={styles.draftItem}>
                  <View style={styles.draftTopRow}>
                    <Pressable
                      onPress={() =>
                        updateTradeDraft(d.id, { selected: !d.selected })
                      }
                      hitSlop={8}
                    >
                      <Ionicons
                        name={d.selected ? 'checkbox' : 'square-outline'}
                        size={20}
                        color={d.selected ? COLORS.accent : COLORS.textMuted}
                      />
                    </Pressable>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.draftSkinName} numberOfLines={2}>
                        {d.skinName}
                      </Text>
                      <Text style={styles.draftMeta}>
                        {t(PLATFORM_META[d.platform].short)} ·{' '}
                        {t(d.direction === 'BUY' ? copy.kindBuy : copy.kindSell)}
                        {d.wearHint ? t(copy.float, d.wearHint) : ''}
                      </Text>
                    </View>
                    <Pressable
                      onPress={() => removeTradeDraft(d.id)}
                      hitSlop={8}
                    >
                      <Ionicons
                        name="trash-outline"
                        size={16}
                        color={COLORS.red}
                      />
                    </Pressable>
                  </View>

                  {d.direction === 'SELL' ? (
                    <Pressable
                      style={[
                        styles.matchBtn,
                        !matchedAsset && styles.matchBtnWarn,
                      ]}
                      onPress={() => {
                        setAssetSearch('');
                        setPickingKind('TRADE');
                        setPickingForDraftId(d.id);
                      }}
                    >
                      <Ionicons
                        name={
                          matchedAsset
                            ? 'link-outline'
                            : 'sparkles-outline'
                        }
                        size={14}
                        color={matchedAsset ? COLORS.green : COLORS.textSecondary}
                      />
                      <Text
                        style={[
                          styles.matchBtnText,
                          {
                            color: matchedAsset
                              ? COLORS.green
                              : COLORS.textSecondary,
                          },
                        ]}
                        numberOfLines={1}
                      >
                        {matchedName
                          ? t(copy.tradeMatched, matchedName)
                          : t(copy.tradeAutoMatch)}
                      </Text>
                    </Pressable>
                  ) : null}

                  <View style={styles.draftInputsRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.miniLabel}>
                        {t(d.direction === 'BUY' ? copy.buyPriceLabel : copy.sellPriceLabel)}
                      </Text>
                      <TextInput
                        value={tradePriceTextMap[d.id] ?? (d.priceCents / 100).toFixed(2)}
                        onChangeText={(txt) => {
                          setTradePriceTextMap((prev) => ({ ...prev, [d.id]: txt }));
                          updateTradeDraft(d.id, {
                            priceCents: Math.max(0, yuanToCents(txt)),
                          });
                        }}
                        onBlur={() => {
                          setTradePriceTextMap((prev) => ({
                            ...prev,
                            [d.id]: (d.priceCents / 100).toFixed(2),
                          }));
                        }}
                        keyboardType="decimal-pad"
                        style={styles.miniInput}
                      />
                    </View>
                    <View style={{ flex: 1.2 }}>
                      <Text style={styles.miniLabel}>{t(copy.tradeDateLabel)}</Text>
                      <DatePickerField
                        compact
                        value={d.tradeDateStr}
                        onChange={(txt) => updateTradeDraft(d.id, { tradeDateStr: txt })}
                        title={t(copy.tradeDateLabel)}
                      />
                    </View>
                  </View>
                </View>
              );
            })}
          </View>
        ) : null}
      </ScrollView>

      {/* Bottom Sticky Commit Bar */}
      {orderKind === 'RENTAL' && drafts.length > 0 ? (
        <View style={styles.bottomBar}>
          <Text style={styles.bottomSummary}>
            {t(copy.readyRentals, selectedReadyDrafts.length, formatCents(
              selectedReadyDrafts.reduce((s, d) => s + d.netRentCents, 0),
            ))}
            {selectedUnmatchedCount > 0
              ? t(copy.unmatchedCount, selectedUnmatchedCount)
              : ''}
          </Text>
          <Pressable
            style={[
              styles.commitBtn,
              selectedReadyDrafts.length === 0 && { opacity: 0.45 },
            ]}
            onPress={handleCommitAll}
          >
            <Text style={styles.commitBtnText}>{t(copy.saveSelected, selectedReadyDrafts.length)}</Text>
          </Pressable>
        </View>
      ) : null}

      {orderKind !== 'RENTAL' && visibleTradeDrafts.length > 0 ? (
        <View style={styles.bottomBar}>
          <Text style={styles.bottomSummary}>
            {t(
              copy.readyTradesSummary,
              selectedReadyTradeDrafts.length,
              t(orderKind === 'BUY' ? copy.kindBuy : copy.kindSell),
              formatCents(
                selectedReadyTradeDrafts.reduce((s, d) => s + d.priceCents, 0),
              ),
            )}
          </Text>
          <Pressable
            style={[
              styles.commitBtn,
              selectedReadyTradeDrafts.length === 0 && { opacity: 0.45 },
            ]}
            onPress={handleCommitTrades}
          >
            <Text style={styles.commitBtnText}>
              {t(
                copy.commitTradesBtn,
                selectedReadyTradeDrafts.length,
                t(orderKind === 'BUY' ? copy.kindBuy : copy.kindSell),
              )}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {/* Asset Picker Modal */}
      <OcrAssetPickerModal
        visible={pickingForDraftId !== null}
        onClose={() => setPickingForDraftId(null)}
        assetSearch={assetSearch}
        onChangeSearch={setAssetSearch}
        filteredAssets={filteredAssets}
        dictionaryMap={dictionaryMap}
        onSelectAsset={(assetId) => {
          if (pickingForDraftId) {
            if (pickingKind === 'TRADE') {
              updateTradeDraft(pickingForDraftId, { matchedAssetId: assetId });
            } else {
              updateDraft(pickingForDraftId, { matchedAssetId: assetId });
            }
          }
          setPickingForDraftId(null);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.bg },
  scroll: { flex: 1 },
  scrollContent: { padding: SPACING.md, gap: SPACING.md, paddingBottom: 40 },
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
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: COLORS.accent,
    borderRadius: RADIUS.md,
    paddingVertical: 12,
    marginTop: 4,
  },
  primaryBtnText: { color: '#06121E', fontSize: 14, fontWeight: '700' },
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
  progressText: {
    color: COLORS.accent,
    fontSize: 12,
    lineHeight: 18,
  },
  clearText: {
    color: COLORS.red,
    fontSize: 12,
    fontWeight: '600',
  },
  draftItem: {
    backgroundColor: COLORS.surfaceSoft,
    borderRadius: RADIUS.md,
    padding: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
    gap: 8,
  },
  draftTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  draftSkinName: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '700',
  },
  draftMeta: {
    color: COLORS.textMuted,
    fontSize: 11,
    marginTop: 2,
  },
  matchBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: RADIUS.sm,
    backgroundColor: 'rgba(34, 197, 94, 0.10)',
    borderWidth: 1,
    borderColor: 'rgba(34, 197, 94, 0.30)',
  },
  matchBtnWarn: {
    backgroundColor: 'rgba(245, 158, 11, 0.12)',
    borderColor: 'rgba(245, 158, 11, 0.35)',
  },
  matchBtnText: { fontSize: 11, fontWeight: '600', flex: 1 },
  draftInputsRow: { flexDirection: 'row', gap: 8 },
  miniLabel: { color: COLORS.textMuted, fontSize: 10, marginBottom: 3 },
  miniInput: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 6,
    color: COLORS.textPrimary,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  bottomBar: {
    backgroundColor: COLORS.surface,
    borderTopWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    gap: 8,
  },
  bottomSummary: {
    color: COLORS.textSecondary,
    fontSize: 12,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  commitBtn: {
    backgroundColor: COLORS.green,
    borderRadius: RADIUS.md,
    paddingVertical: 12,
    alignItems: 'center',
  },
  commitBtnText: { color: '#052E16', fontSize: 14, fontWeight: '700' },
});
