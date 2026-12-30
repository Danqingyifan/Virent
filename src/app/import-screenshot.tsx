import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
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
  isLocalOcrSupported,
  recognizeLocalOcr,
} from '../../modules/virent-ocr';
import {
  type AutoOrOrderKind,
  type AutoOrPlatform,
  parseLocalOcrOrders,
} from '@/adapters/ocr/localPlatformOrderParser';
import {
  buildSyncBatchesFromTradeDrafts,
  deduplicateAndFlagRentalDrafts,
  deduplicateAndFlagTradeDrafts,
  extractOrdersAutoFromScreenshot,
  extractRentalsFromScreenshot,
  extractTradesFromScreenshot,
  type RecognizedRentalDraft,
  type RecognizedTradeDraft,
  type ScreenshotOrderKind,
} from '@/adapters/ocr/screenshotOrderParser';
import {
  normalizeVlmPreset,
  testVlmEndpointConnection,
  VLM_PRESETS,
  type VlmConfig,
  type VlmPresetKey,
} from '@/infra/ai/vlmClient';
import { getVaultSecret, saveVaultSecret } from '@/infra/security/vault';
import { loadAppSetting, saveAppSetting } from '@/db/repositories/portfolioRepo';
import {
  getC5SubleaseRewardRate,
  getRentalFeeRateForPlatform,
  getSellFeeRateForPlatform,
} from '@/engine/platformFees';
import { parseDateToSecCst } from '@/utils/dateInput';
import { usePortfolioStore } from '@/stores/usePortfolioStore';
import { useShallow } from 'zustand/react/shallow';
import type { RentalStatus, TradingPlatformCode } from '@/types/domain';
import { formatCents, yuanToCents } from '@/engine/finance';
import { logDiag } from '@/utils/diagLogger';
import { DatePickerField } from '@/components/DatePickerField';
import {
  OcrAssetPickerModal,
  OcrCatalogPickerModal,
} from '@/components/ocr/OcrAssetPickerModal';
import { VlmConfigPanel } from '@/components/ocr/VlmConfigPanel';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import {
  PLATFORM_META,
  RADIUS,
  SPACING,
  type ThemeColors,
} from '@/theme/tokens';
import { screenshotMessages as copy } from '@/i18n/messages/screenshot';
import { useTranslation } from '@/i18n/useTranslation';
import { localizeErrorMessage } from '@/i18n/storedText';
import { itemDisplayName } from '@/i18n/itemName';

type OcrEngineMode = 'LOCAL_OCR' | 'CLOUD_VLM';

const PLATFORMS: TradingPlatformCode[] = ['BUFF', 'UUYP', 'C5', 'ECO'];
const RENTAL_STATUS_CYCLE: RentalStatus[] = ['COMPLETED', 'ACTIVE', 'BOUGHT_OUT'];
const ENGINE_MODE_SETTING_KEY = 'ocr_engine_mode_v1';
const PENDING_DRAFTS_SETTING_KEY = 'ocr_pending_drafts_v1';
const PRESET_PROFILES_SETTING_KEY = 'vlm_preset_profiles_v1';

type SavedVlmProfiles = Partial<
  Record<VlmPresetKey, { baseUrl: string; model: string }>
>;

interface SavedPendingDrafts {
  rentals: RecognizedRentalDraft[];
  trades: RecognizedTradeDraft[];
}

function loadSavedEngineMode(): OcrEngineMode {
  const raw = loadAppSetting(ENGINE_MODE_SETTING_KEY);
  return raw === 'CLOUD_VLM' ? 'CLOUD_VLM' : 'LOCAL_OCR';
}

function loadSavedPendingDrafts(): SavedPendingDrafts {
  try {
    const raw = loadAppSetting(PENDING_DRAFTS_SETTING_KEY);
    if (!raw) return { rentals: [], trades: [] };
    const parsed = JSON.parse(raw) as Partial<SavedPendingDrafts>;
    return {
      rentals: Array.isArray(parsed.rentals) ? parsed.rentals : [],
      trades: Array.isArray(parsed.trades) ? parsed.trades : [],
    };
  } catch {
    return { rentals: [], trades: [] };
  }
}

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

const LEGACY_PRESET_URLS = new Set([
  'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
  'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',
  'https://api.openai.com/v1/chat/completions',
  'http://192.168.1.100:11434/v1/chat/completions',
]);

function loadSavedVlmConfig(): VlmConfig {
  try {
    const raw = loadAppSetting('vlm_provider_config');
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<VlmConfig> & { preset?: string };
      const preset = normalizeVlmPreset(parsed.preset);
      const baseUrl = typeof parsed.baseUrl === 'string' ? parsed.baseUrl.trim() : '';
      const model = typeof parsed.model === 'string' ? parsed.model.trim() : '';
      // Keep user's saved endpoint/model; clear unconfigured legacy auto-filled defaults
      if (baseUrl && model) {
        return { preset, baseUrl, model };
      }
      return { preset, baseUrl, model };
    }
  } catch {
    // ignore
  }
  return {
    preset: 'OPENAI_COMPAT',
    baseUrl: '',
    model: '',
  };
}

export default function ImportScreenshotScreen() {
  const { language, t } = useTranslation();
  const { colors: COLORS } = useTheme();
  const styles = useThemedStyles(createStyles);
  const router = useRouter();
  const {
    assets,
    dictionary,
    dictionaryMap,
    tradeOrders,
    rentalOrders,
    feeConfig,
    summary,
    addRental,
    ingestSyncBatch,
  } = usePortfolioStore(
    useShallow((s) => ({
      assets: s.assets,
      dictionary: s.dictionary,
      dictionaryMap: s.dictionaryMap,
      tradeOrders: s.tradeOrders,
      rentalOrders: s.rentalOrders,
      feeConfig: s.feeConfig,
      summary: s.summary,
      addRental: s.addRental,
      ingestSyncBatch: s.ingestSyncBatch,
    })),
  );

  const localOcrAvailable = useMemo(() => isLocalOcrSupported(), []);
  const [engineMode, setEngineMode] = useState<OcrEngineMode>(() =>
    loadSavedEngineMode(),
  );
  const [config, setConfig] = useState<VlmConfig>(() => loadSavedVlmConfig());
  const initialConfigRef = useRef(config);
  const [apiKey, setApiKey] = useState('');
  const [configExpanded, setConfigExpanded] = useState(true);

  const initialPending = useMemo(() => loadSavedPendingDrafts(), []);
  const [kindMode, setKindMode] = useState<AutoOrOrderKind>('AUTO');
  const [platformMode, setPlatformMode] = useState<AutoOrPlatform>('AUTO');
  const [reviewTab, setReviewTab] = useState<ScreenshotOrderKind>(() => {
    if (initialPending.rentals.length > 0) return 'RENTAL';
    if (initialPending.trades.some((d) => d.direction === 'BUY')) return 'BUY';
    if (initialPending.trades.some((d) => d.direction === 'SELL')) return 'SELL';
    return 'RENTAL';
  });

  const [drafts, setDrafts] = useState<RecognizedRentalDraft[]>(
    initialPending.rentals,
  );
  const [tradeDrafts, setTradeDrafts] = useState<RecognizedTradeDraft[]>(
    initialPending.trades,
  );

  const [isRecognizing, setIsRecognizing] = useState(false);
  const [isTestingConn, setIsTestingConn] = useState(false);
  const [connStatus, setConnStatus] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [progressText, setProgressText] = useState('');

  // Raw numeric text buffers so decimals / backspacing never snap mid-edit
  const [rentalTextMap, setRentalTextMap] = useState<
    Record<string, { leaseDays?: string; netRent?: string }>
  >({});
  const [tradePriceTextMap, setTradePriceTextMap] = useState<
    Record<string, string>
  >({});

  // Modals: asset binding (RENTAL/SELL), standard catalog binding (BUY), original image preview
  const [pickingForDraftId, setPickingForDraftId] = useState<string | null>(null);
  const [pickingKind, setPickingKind] = useState<'RENTAL' | 'TRADE'>('RENTAL');
  const [assetSearch, setAssetSearch] = useState('');

  const [catalogPickingTradeId, setCatalogPickingTradeId] = useState<string | null>(
    null,
  );
  const [catalogQuery, setCatalogQuery] = useState('');
  const [previewImageUri, setPreviewImageUri] = useState<string | null>(null);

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

  // Auto-persist pending drafts so accidental back navigation never loses scanned results
  useEffect(() => {
    try {
      saveAppSetting(
        PENDING_DRAFTS_SETTING_KEY,
        JSON.stringify({ rentals: drafts, trades: tradeDrafts }),
      );
    } catch {
      // non-fatal
    }
  }, [drafts, tradeDrafts]);

  const presetMeta = VLM_PRESETS[normalizeVlmPreset(config.preset)];

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const savedKey = await getVaultSecret('cred_vlm_api_key');
      if (cancelled) return;
      const initialCfg = initialConfigRef.current;
      const normalizedPreset = normalizeVlmPreset(initialCfg.preset);
      if (savedKey) {
        setApiKey(savedKey);
        if (initialCfg.baseUrl && initialCfg.model) {
          setConfigExpanded(false);
        }
      } else {
        // If no key was ever saved and config still holds an old unedited vendor preset, clear it cleanly
        if (LEGACY_PRESET_URLS.has(initialCfg.baseUrl.trim())) {
          setConfig({ preset: normalizedPreset, baseUrl: '', model: '' });
        } else if (
          !VLM_PRESETS[normalizedPreset].requiresApiKey &&
          initialCfg.baseUrl &&
          initialCfg.model
        ) {
          setConfigExpanded(false);
        }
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

  const handleSelectEngine = (mode: OcrEngineMode) => {
    setEngineMode(mode);
    saveAppSetting(ENGINE_MODE_SETTING_KEY, mode);
  };

  const applyPreset = (preset: VlmPresetKey) => {
    const saved = loadSavedVlmProfiles()[preset];
    setConfig({
      preset,
      baseUrl: saved?.baseUrl && !LEGACY_PRESET_URLS.has(saved.baseUrl) ? saved.baseUrl : '',
      model: saved?.baseUrl && !LEGACY_PRESET_URLS.has(saved.baseUrl) ? (saved.model ?? '') : '',
    });
    setConnStatus(null);
  };

  const handleSaveConfig = async () => {
    await saveVaultSecret('cred_vlm_api_key', apiKey.trim());
    saveVlmPresetProfile(config);
    setConfigExpanded(false);
    Alert.alert(
      t(copy.configSaved),
      apiKey.trim() ? t(copy.encryptedConfig) : t(copy.keylessConfig),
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
      const result = await testVlmEndpointConnection({ config, apiKey });
      setConnStatus({
        ok: result.ok,
        text: localizeErrorMessage(language, result.message),
      });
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
      setConnStatus({ ok: false, text: localizeErrorMessage(language, err) });
    } finally {
      setIsTestingConn(false);
    }
  };

  const handleCancelRecognition = () => {
    ocrAbortRef.current?.abort();
    ocrAbortRef.current = null;
    setIsRecognizing(false);
  };

  const handlePickAndRecognize = async () => {
    const isLocal = engineMode === 'LOCAL_OCR';

    if (isLocal && !localOcrAvailable) {
      Alert.alert(t(copy.engineLocal), t(copy.localOcrUnavailable));
      return;
    }

    const cleanKey = apiKey.trim();
    if (!isLocal) {
      if (presetMeta.requiresApiKey && !cleanKey) {
        setConfigExpanded(true);
        Alert.alert(t(copy.missingKey), t(copy.missingKeyHint));
        return;
      }
      if (!config.baseUrl.trim() || !config.model.trim()) {
        setConfigExpanded(true);
        Alert.alert(t(copy.incompleteConfig), t(copy.configRequired));
        return;
      }
      await saveVaultSecret('cred_vlm_api_key', cleanKey);
      saveVlmPresetProfile(config);
    }

    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert(t(copy.photoPermission), t(copy.photoPermissionHint));
      return;
    }

    // Local OCR reads full crisp pixels directly from URI (no base64 RAM overhead)
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      base64: !isLocal,
      quality: isLocal ? 1 : 0.72,
    });

    if (picked.canceled || !picked.assets || picked.assets.length === 0) {
      return;
    }

    setIsRecognizing(true);
    const total = picked.assets.length;
    const rawNewRentals: RecognizedRentalDraft[] = [];
    const rawNewTrades: RecognizedTradeDraft[] = [];
    const errors: string[] = [];
    let skippedCancelledTotal = 0;

    ocrAbortRef.current?.abort();
    const abortController = new AbortController();
    ocrAbortRef.current = abortController;

    try {
      for (let i = 0; i < total; i++) {
        if (!mountedRef.current || abortController.signal.aborted) break;
        const img = picked.assets[i];
        const startedAt = Date.now();
        const dimLabel =
          img.width && img.height ? `${img.width}×${img.height}` : t(copy.unknownSize);

        if (isLocal) {
          setProgressText(
            t(copy.recognizingStart, i + 1, total, dimLabel, 0, 10),
          );
          try {
            const ocrResult = await recognizeLocalOcr(img.uri);
            if (abortController.signal.aborted) break;
            const parsed = parseLocalOcrOrders(ocrResult, {
              platformOverride: platformMode,
              kindOverride: kindMode,
              assets,
              dictionary,
              dictionaryMap,
              sourceImageUri: img.uri,
            });
            rawNewRentals.push(...parsed.rentals);
            rawNewTrades.push(...parsed.trades);
            skippedCancelledTotal += parsed.skippedCancelledCount;
            const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(2);
            logDiag(
              'INFO',
              'SYNC',
              `[LOCAL-OCR] #${i + 1}/${total} (${parsed.detectedPlatform}/${parsed.detectedKind}) ${elapsedSec}s: +${parsed.rentals.length}租 +${parsed.trades.length}买卖, 跳过取消=${parsed.skippedCancelledCount}`,
            );
          } catch (err) {
            if (!mountedRef.current || abortController.signal.aborted) break;
            const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
            const rawMsg = err instanceof Error ? err.message : String(err);
            const displayMsg = localizeErrorMessage(language, err);
            errors.push(t(copy.imageFailed, i + 1, elapsedSec, displayMsg));
            logDiag('ERROR', 'SYNC', `[LOCAL-OCR] #${i + 1} 失败: ${rawMsg}`);
          }
          continue;
        }

        // Advanced AI VLM path
        if (!img.base64) {
          errors.push(t(copy.unreadableImage, i + 1));
          continue;
        }
        const approxKb = Math.round((img.base64.length * 3) / 4 / 1024);
        const maxSec = Math.round(presetMeta.timeoutMs / 1000);
        const explicitPlatform: TradingPlatformCode | null =
          platformMode === 'AUTO' ? null : platformMode;
        const fallbackPlat: TradingPlatformCode = explicitPlatform ?? 'UUYP';

        setProgressText(
          t(copy.recognizingStart, i + 1, total, dimLabel, approxKb, maxSec),
        );
        const ticker = setInterval(() => {
          if (!mountedRef.current) return;
          const sec = Math.floor((Date.now() - startedAt) / 1000);
          setProgressText(
            t(copy.recognizing, i + 1, total, dimLabel, approxKb, sec, maxSec),
          );
        }, 1000);

        try {
          if (kindMode === 'AUTO') {
            const autoRes = await extractOrdersAutoFromScreenshot({
              imageBase64: img.base64,
              mimeType: img.mimeType ?? 'image/jpeg',
              config,
              apiKey: cleanKey,
              platformOverride: explicitPlatform,
              assets,
              dictionaryMap,
              signal: abortController.signal,
            });
            rawNewRentals.push(
              ...autoRes.rentals.map((it) => ({ ...it, sourceImageUri: img.uri })),
            );
            rawNewTrades.push(
              ...autoRes.trades.map((it) => ({ ...it, sourceImageUri: img.uri })),
            );
          } else if (kindMode === 'RENTAL') {
            const items = await extractRentalsFromScreenshot({
              imageBase64: img.base64,
              mimeType: img.mimeType ?? 'image/jpeg',
              config,
              apiKey: cleanKey,
              defaultPlatform: fallbackPlat,
              assets,
              dictionaryMap,
              signal: abortController.signal,
            });
            rawNewRentals.push(
              ...items.map((it) => ({ ...it, sourceImageUri: img.uri })),
            );
          } else {
            const items = await extractTradesFromScreenshot({
              imageBase64: img.base64,
              mimeType: img.mimeType ?? 'image/jpeg',
              direction: kindMode,
              config,
              apiKey: cleanKey,
              defaultPlatform: fallbackPlat,
              assets,
              dictionaryMap,
              signal: abortController.signal,
            });
            rawNewTrades.push(
              ...items.map((it) => ({ ...it, sourceImageUri: img.uri })),
            );
          }
        } catch (err) {
          if (!mountedRef.current || abortController.signal.aborted) break;
          const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
          const rawMsg = err instanceof Error ? err.message : String(err);
          const displayMsg = localizeErrorMessage(language, err);
          errors.push(t(copy.imageFailed, i + 1, elapsedSec, displayMsg));
          logDiag('ERROR', 'SYNC', `[OCR-VLM] #${i + 1} 失败: ${rawMsg}`);
        } finally {
          clearInterval(ticker);
        }
      }

      if (!mountedRef.current || abortController.signal.aborted) return;

      const rentalDedup = deduplicateAndFlagRentalDrafts(
        rawNewRentals,
        drafts,
        rentalOrders,
        dictionaryMap,
      );
      const tradeDedup = deduplicateAndFlagTradeDrafts(
        rawNewTrades,
        tradeDrafts,
        tradeOrders,
        dictionaryMap,
      );

      if (rentalDedup.drafts.length > 0) {
        setDrafts((prev) => [...rentalDedup.drafts, ...prev]);
      }
      if (tradeDedup.drafts.length > 0) {
        setTradeDrafts((prev) => [...tradeDedup.drafts, ...prev]);
      }

      // Focus the review tab that received new items
      if (rentalDedup.drafts.length > 0) {
        setReviewTab('RENTAL');
      } else if (tradeDedup.drafts.some((d) => d.direction === 'BUY')) {
        setReviewTab('BUY');
      } else if (tradeDedup.drafts.some((d) => d.direction === 'SELL')) {
        setReviewTab('SELL');
      }

      const addedTotal = rentalDedup.drafts.length + tradeDedup.drafts.length;
      const filteredTotal =
        skippedCancelledTotal +
        rentalDedup.removedOverlapCount +
        tradeDedup.removedOverlapCount;

      if (addedTotal > 0) {
        const suffix =
          filteredTotal > 0 ? t(copy.localSkippedSuffix, filteredTotal) : '';
        setProgressText(
          t(
            isLocal ? copy.localRecognizeSummary : copy.vlmRecognizeSummary,
            addedTotal,
            suffix,
          ),
        );
      } else {
        setProgressText(
          errors.length > 0 ? errors[0] : t(copy.noRecognizedAny),
        );
      }

      if (errors.length > 0 && addedTotal > 0) {
        Alert.alert(t(copy.someFailed), errors.join('\n'));
      } else if (errors.length > 0 && addedTotal === 0) {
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

  const updateDraft = (id: string, patch: Partial<RecognizedRentalDraft>) => {
    setDrafts((prev) => prev.map((d) => (d.id === id ? { ...d, ...patch } : d)));
  };

  const removeDraft = (id: string) => {
    setDrafts((prev) => prev.filter((d) => d.id !== id));
  };

  const updateTradeDraft = (id: string, patch: Partial<RecognizedTradeDraft>) => {
    setTradeDrafts((prev) =>
      prev.map((d) => (d.id === id ? { ...d, ...patch } : d)),
    );
  };

  const removeTradeDraft = (id: string) => {
    setTradeDrafts((prev) => prev.filter((d) => d.id !== id));
  };

  const cyclePlatform = (current: TradingPlatformCode): TradingPlatformCode => {
    const idx = PLATFORMS.indexOf(current);
    return PLATFORMS[(idx + 1) % PLATFORMS.length];
  };

  const cycleRentalStatus = (current: RentalStatus): RentalStatus => {
    const idx = RENTAL_STATUS_CYCLE.indexOf(current);
    return RENTAL_STATUS_CYCLE[(idx + 1) % RENTAL_STATUS_CYCLE.length];
  };

  const buyDrafts = useMemo(
    () => tradeDrafts.filter((d) => d.direction === 'BUY'),
    [tradeDrafts],
  );
  const sellDrafts = useMemo(
    () => tradeDrafts.filter((d) => d.direction === 'SELL'),
    [tradeDrafts],
  );
  const totalDraftCount = drafts.length + tradeDrafts.length;

  const visibleTradeDrafts = useMemo(
    () =>
      reviewTab === 'BUY' ? buyDrafts : reviewTab === 'SELL' ? sellDrafts : [],
    [buyDrafts, reviewTab, sellDrafts],
  );

  const selectedReadyTradeDrafts = useMemo(
    () => visibleTradeDrafts.filter((d) => d.selected && d.priceCents > 0),
    [visibleTradeDrafts],
  );

  const selectedReadyRentalDrafts = useMemo(
    () =>
      drafts.filter(
        (d) => d.selected && d.matchedAssetId !== null && d.netRentCents > 0,
      ),
    [drafts],
  );

  const selectedUnmatchedRentalCount = useMemo(
    () => drafts.filter((d) => d.selected && d.matchedAssetId === null).length,
    [drafts],
  );

  const computeEffectiveRentalNetCents = (d: RecognizedRentalDraft): number => {
    if (!d.applyPlatformFee) return d.netRentCents;
    const baseRate = getRentalFeeRateForPlatform(feeConfig, d.platform);
    const subRate =
      d.platform === 'C5' && d.isSubleased
        ? getC5SubleaseRewardRate(feeConfig)
        : 0;
    const feeCents = Math.round(d.netRentCents * baseRate);
    const subCents = Math.round(d.netRentCents * subRate);
    return Math.max(0, d.netRentCents - feeCents - subCents);
  };

  const computeEffectiveTradeNetCents = (d: RecognizedTradeDraft): number => {
    if (d.direction !== 'SELL' || !d.applyPlatformFee) return d.priceCents;
    const rate = getSellFeeRateForPlatform(feeConfig, d.platform);
    return Math.max(0, d.priceCents - Math.round(d.priceCents * rate));
  };

  const handleCommitTrades = () => {
    if (selectedReadyTradeDrafts.length === 0) {
      Alert.alert(t(copy.noReadyTrades), t(copy.noReadyTradesHint));
      return;
    }

    const batches = buildSyncBatchesFromTradeDrafts(
      selectedReadyTradeDrafts,
      assets,
      dictionaryMap,
      feeConfig,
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

    const remainingOthers =
      drafts.length + (tradeDrafts.length - selectedReadyTradeDrafts.length);
    Alert.alert(
      t(copy.tradeImportComplete),
      parts.length > 0
        ? t(copy.tradeImportSummary, parts.join(' · '))
        : t(copy.tradeImportFallbackDone),
      [
        {
          text: t(copy.done),
          onPress: () => {
            if (remainingOthers === 0) router.back();
          },
        },
      ],
    );
  };

  const handleCommitRentals = () => {
    if (selectedReadyRentalDrafts.length === 0) {
      Alert.alert(
        t(copy.noReadyRentals),
        selectedUnmatchedRentalCount > 0
          ? t(copy.unmatchedHint, selectedUnmatchedRentalCount)
          : t(copy.recognizeFirst),
      );
      return;
    }

    let written = 0;
    for (const d of selectedReadyRentalDrafts) {
      if (!d.matchedAssetId) continue;
      const targetAsset = assets.find((a) => a.id === d.matchedAssetId);
      const depositCents =
        d.depositCents ??
        (targetAsset
          ? summary?.metricsByAssetId[targetAsset.id]?.marketFloorValueCents
          : 0) ??
        targetAsset?.purchaseCostCents ??
        0;

      const baseFeeRate = d.applyPlatformFee
        ? getRentalFeeRateForPlatform(feeConfig, d.platform)
        : 0;
      const subRate =
        d.applyPlatformFee && d.platform === 'C5' && d.isSubleased
          ? getC5SubleaseRewardRate(feeConfig)
          : 0;

      addRental({
        assetId: d.matchedAssetId,
        platform: d.platform,
        status: d.status,
        leaseDays: d.leaseDays,
        dailyRentCents: d.dailyRentCents,
        platformFeeRate: baseFeeRate,
        isSubleased: Boolean(d.isSubleased),
        subleaseRewardRate: subRate,
        depositCents,
        ...(d.applyPlatformFee
          ? { grossRentOverrideCents: d.netRentCents }
          : { netRentOverrideCents: d.netRentCents }),
        startTime: parseDateToSecCst(d.startDateStr),
      });
      written++;
    }

    const writtenIds = new Set(selectedReadyRentalDrafts.map((d) => d.id));
    setDrafts((prev) => prev.filter((d) => !writtenIds.has(d.id)));

    const remainingOthers =
      tradeDrafts.length + (drafts.length - selectedReadyRentalDrafts.length);
    Alert.alert(t(copy.importComplete), t(copy.importCounts, written), [
      {
        text: t(copy.done),
        onPress: () => {
          if (remainingOthers === 0) router.back();
        },
      },
    ]);
  };

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ title: t(copy.title) }} />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        {/* Engine Switcher: Zero-Config On-Device OCR (Default) vs Advanced AI VLM */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t(copy.engineSection)}</Text>
          <View style={styles.engineSegment}>
            <Pressable
              onPress={() => handleSelectEngine('LOCAL_OCR')}
              style={[
                styles.enginePill,
                engineMode === 'LOCAL_OCR' && styles.enginePillActive,
              ]}
            >
              <Ionicons
                name="phone-portrait-outline"
                size={14}
                color={
                  engineMode === 'LOCAL_OCR'
                    ? COLORS.textPrimary
                    : COLORS.textSecondary
                }
              />
              <Text
                style={[
                  styles.enginePillText,
                  engineMode === 'LOCAL_OCR' && styles.enginePillTextActive,
                ]}
              >
                {t(copy.engineLocal)}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => handleSelectEngine('CLOUD_VLM')}
              style={[
                styles.enginePill,
                engineMode === 'CLOUD_VLM' && styles.enginePillActive,
              ]}
            >
              <Ionicons
                name="sparkles-outline"
                size={14}
                color={
                  engineMode === 'CLOUD_VLM'
                    ? COLORS.textPrimary
                    : COLORS.textSecondary
                }
              />
              <Text
                style={[
                  styles.enginePillText,
                  engineMode === 'CLOUD_VLM' && styles.enginePillTextActive,
                ]}
              >
                {t(copy.engineVlm)}
              </Text>
            </Pressable>
          </View>

          {engineMode === 'LOCAL_OCR' ? (
            localOcrAvailable ? (
              <Text style={styles.cardSub}>{t(copy.localOcrReadyHint)}</Text>
            ) : (
              <View style={styles.warnBox}>
                <Ionicons
                  name="information-circle-outline"
                  size={16}
                  color={COLORS.amber}
                />
                <Text style={styles.warnBoxText}>
                  {t(copy.localOcrUnavailable)}
                </Text>
              </View>
            )
          ) : null}
        </View>

        {/* Advanced VLM Settings (hidden completely in On-Device Offline OCR mode) */}
        {engineMode === 'CLOUD_VLM' ? (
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
        ) : null}

        {/* Step 2: Pick Screenshots */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t(copy.chooseSection)}</Text>
          <Text style={styles.cardSub}>{t(copy.screenshotHint)}</Text>

          <Text style={styles.label}>{t(copy.orderKindLabel)}</Text>
          <View style={styles.chipRow}>
            {(
              [
                { key: 'AUTO', label: t(copy.autoDetect) },
                { key: 'RENTAL', label: t(copy.kindRental) },
                { key: 'BUY', label: t(copy.kindBuy) },
                { key: 'SELL', label: t(copy.kindSell) },
              ] as { key: AutoOrOrderKind; label: string }[]
            ).map((opt) => (
              <Pressable
                key={opt.key}
                onPress={() => {
                  setKindMode(opt.key);
                  if (opt.key !== 'AUTO') setReviewTab(opt.key);
                }}
                style={[
                  styles.chip,
                  kindMode === opt.key && styles.chipActive,
                ]}
              >
                <Text
                  style={[
                    styles.chipText,
                    kindMode === opt.key && styles.chipTextActive,
                  ]}
                >
                  {opt.label}
                </Text>
              </Pressable>
            ))}
          </View>

          <Text style={styles.label}>{t(copy.defaultPlatform)}</Text>
          <View style={styles.chipRow}>
            {(['AUTO', ...PLATFORMS] as AutoOrPlatform[]).map((p) => (
              <Pressable
                key={p}
                onPress={() => setPlatformMode(p)}
                style={[
                  styles.chip,
                  platformMode === p && styles.chipActive,
                ]}
              >
                <Text
                  style={[
                    styles.chipText,
                    platformMode === p && styles.chipTextActive,
                  ]}
                >
                  {p === 'AUTO' ? t(copy.autoDetect) : t(PLATFORM_META[p].short)}
                </Text>
              </Pressable>
            ))}
          </View>

          <View style={styles.scanBtnRow}>
            <Pressable
              style={[
                styles.primaryBtn,
                { flex: 1 },
                isRecognizing && { opacity: 0.65 },
              ]}
              disabled={isRecognizing}
              onPress={() => void handlePickAndRecognize()}
            >
              {isRecognizing ? (
                <ActivityIndicator size="small" color={COLORS.accentText} />
              ) : (
                <Ionicons name="images-outline" size={18} color={COLORS.accentText} />
              )}
              <Text style={styles.primaryBtnText}>
                {isRecognizing ? t(copy.scanning) : t(copy.chooseImages)}
              </Text>
            </Pressable>
            {isRecognizing ? (
              <Pressable
                style={styles.cancelScanBtn}
                onPress={handleCancelRecognition}
              >
                <Text style={styles.cancelScanText}>{t(copy.cancelScan)}</Text>
              </Pressable>
            ) : null}
          </View>

          {progressText ? (
            <Text style={styles.progressText}>{progressText}</Text>
          ) : null}
        </View>

        {/* Step 3: Mixed-Batch Review Tabs & Editable Cards */}
        {totalDraftCount > 0 ? (
          <View style={styles.card}>
            <View style={styles.reviewTabRow}>
              {(
                [
                  { key: 'RENTAL', label: t(copy.tabRentals, drafts.length) },
                  { key: 'BUY', label: t(copy.tabBuys, buyDrafts.length) },
                  { key: 'SELL', label: t(copy.tabSells, sellDrafts.length) },
                ] as { key: ScreenshotOrderKind; label: string }[]
              ).map((tab) => {
                const active = reviewTab === tab.key;
                return (
                  <Pressable
                    key={tab.key}
                    onPress={() => setReviewTab(tab.key)}
                    style={[
                      styles.reviewTabPill,
                      active && styles.reviewTabPillActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.reviewTabText,
                        active && styles.reviewTabTextActive,
                      ]}
                      numberOfLines={1}
                    >
                      {tab.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {/* 3A: RENTAL Drafts */}
            {reviewTab === 'RENTAL' && drafts.length > 0 ? (
              <>
                <View style={styles.cardHeaderRow}>
                  <Text style={styles.cardSub}>{t(copy.reviewHint)}</Text>
                  <Pressable onPress={() => setDrafts([])} hitSlop={8}>
                    <Text style={styles.clearText}>{t(copy.clearDrafts)}</Text>
                  </Pressable>
                </View>

                {drafts.map((d) => {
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
                  const baseRatePct = Math.round(
                    getRentalFeeRateForPlatform(feeConfig, d.platform) * 1000,
                  ) / 10;
                  const estNetCents = computeEffectiveRentalNetCents(d);

                  return (
                    <View
                      key={d.id}
                      style={[
                        styles.draftItem,
                        d.possibleDuplicate && styles.draftItemDup,
                      ]}
                    >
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
                          <View style={styles.metaChipRow}>
                            <Pressable
                              style={styles.inlineTag}
                              onPress={() =>
                                updateDraft(d.id, {
                                  platform: cyclePlatform(d.platform),
                                })
                              }
                            >
                              <Text style={styles.inlineTagText}>
                                {t(PLATFORM_META[d.platform].short)}
                              </Text>
                            </Pressable>
                            <Pressable
                              style={styles.inlineTag}
                              onPress={() =>
                                updateDraft(d.id, {
                                  status: cycleRentalStatus(d.status),
                                })
                              }
                            >
                              <Text style={styles.inlineTagText}>
                                {d.status === 'ACTIVE'
                                  ? t(copy.active)
                                  : d.status === 'BOUGHT_OUT'
                                    ? t(copy.boughtOut)
                                    : t(copy.returned)}
                              </Text>
                            </Pressable>
                            {d.wearHint ? (
                              <Text style={styles.draftMeta}>
                                {d.wearHint.slice(0, 8)}
                              </Text>
                            ) : null}
                            {d.sourceImageUri ? (
                              <Pressable
                                style={styles.inlineTag}
                                onPress={() =>
                                  setPreviewImageUri(d.sourceImageUri ?? null)
                                }
                              >
                                <Ionicons
                                  name="eye-outline"
                                  size={11}
                                  color={COLORS.textSecondary}
                                />
                                <Text style={styles.inlineTagText}>
                                  {t(copy.viewOriginal)}
                                </Text>
                              </Pressable>
                            ) : null}
                          </View>
                        </View>
                        <Pressable onPress={() => removeDraft(d.id)} hitSlop={8}>
                          <Ionicons
                            name="trash-outline"
                            size={16}
                            color={COLORS.red}
                          />
                        </Pressable>
                      </View>

                      {d.possibleDuplicate ? (
                        <View style={styles.dupBanner}>
                          <Ionicons
                            name="warning-outline"
                            size={13}
                            color={COLORS.amber}
                          />
                          <Text style={styles.dupBannerText}>
                            {t(copy.duplicateBadge)}
                          </Text>
                        </View>
                      ) : null}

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

                      {/* Fee & C5 Sublease toggles */}
                      <View style={styles.metaChipRow}>
                        <Pressable
                          style={[
                            styles.inlineTag,
                            d.applyPlatformFee && styles.inlineTagActive,
                          ]}
                          onPress={() =>
                            updateDraft(d.id, {
                              applyPlatformFee: !d.applyPlatformFee,
                            })
                          }
                        >
                          <Text
                            style={[
                              styles.inlineTagText,
                              d.applyPlatformFee && styles.inlineTagTextActive,
                            ]}
                          >
                            {d.applyPlatformFee
                              ? t(copy.feeDeductLabel, baseRatePct)
                              : t(copy.feeZeroLabel)}
                          </Text>
                        </Pressable>
                        {d.platform === 'C5' ? (
                          <Pressable
                            style={[
                              styles.inlineTag,
                              d.isSubleased && styles.inlineTagActive,
                            ]}
                            onPress={() =>
                              updateDraft(d.id, {
                                isSubleased: !d.isSubleased,
                                applyPlatformFee: true,
                              })
                            }
                          >
                            <Text
                              style={[
                                styles.inlineTagText,
                                d.isSubleased && styles.inlineTagTextActive,
                              ]}
                            >
                              {t(copy.c5SubleaseToggle)}
                            </Text>
                          </Pressable>
                        ) : null}
                        {d.applyPlatformFee && estNetCents !== d.netRentCents ? (
                          <Text style={styles.draftMeta}>
                            {t(copy.netAfterFeeHint, formatCents(estNetCents))}
                          </Text>
                        ) : null}
                      </View>

                      {/* Editable Days / Rent / Start Date */}
                      <View style={styles.draftInputsRow}>
                        <View style={{ flex: 0.7 }}>
                          <Text style={styles.miniLabel}>{t(copy.duration)}</Text>
                          <TextInput
                            value={
                              rentalTextMap[d.id]?.leaseDays ?? String(d.leaseDays)
                            }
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
                              const parsed =
                                raw !== undefined
                                  ? Number.parseInt(raw, 10)
                                  : d.leaseDays;
                              const finalDays =
                                Number.isFinite(parsed) && parsed >= 1
                                  ? parsed
                                  : 1;
                              updateDraft(d.id, { leaseDays: finalDays });
                              setRentalTextMap((prev) => ({
                                ...prev,
                                [d.id]: {
                                  ...prev[d.id],
                                  leaseDays: String(finalDays),
                                },
                              }));
                            }}
                            keyboardType="number-pad"
                            style={styles.miniInput}
                          />
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.miniLabel}>
                            {d.applyPlatformFee
                              ? t(copy.grossRent)
                              : t(copy.netRent)}
                          </Text>
                          <TextInput
                            value={
                              rentalTextMap[d.id]?.netRent ??
                              (d.netRentCents / 100).toFixed(2)
                            }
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
                          <Text style={styles.miniLabel}>
                            {t(copy.startDate)}
                          </Text>
                          <DatePickerField
                            compact
                            value={d.startDateStr}
                            onChange={(txt) =>
                              updateDraft(d.id, { startDateStr: txt })
                            }
                            title={t(copy.startDate)}
                          />
                        </View>
                      </View>
                    </View>
                  );
                })}
              </>
            ) : null}

            {/* 3B: BUY / SELL Drafts */}
            {reviewTab !== 'RENTAL' && visibleTradeDrafts.length > 0 ? (
              <>
                <View style={styles.cardHeaderRow}>
                  <Text style={styles.cardSub}>
                    {reviewTab === 'BUY'
                      ? t(copy.buyReviewHint)
                      : t(copy.sellReviewHint)}
                  </Text>
                  <Pressable
                    onPress={() =>
                      setTradeDrafts((prev) =>
                        prev.filter((d) => d.direction !== reviewTab),
                      )
                    }
                    hitSlop={8}
                  >
                    <Text style={styles.clearText}>{t(copy.clearDrafts)}</Text>
                  </Pressable>
                </View>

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
                  const sellFeePct =
                    Math.round(
                      getSellFeeRateForPlatform(feeConfig, d.platform) * 1000,
                    ) / 10;
                  const estNetCents = computeEffectiveTradeNetCents(d);

                  return (
                    <View
                      key={d.id}
                      style={[
                        styles.draftItem,
                        d.possibleDuplicate && styles.draftItemDup,
                      ]}
                    >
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
                          <View style={styles.metaChipRow}>
                            <Pressable
                              style={styles.inlineTag}
                              onPress={() =>
                                updateTradeDraft(d.id, {
                                  platform: cyclePlatform(d.platform),
                                })
                              }
                            >
                              <Text style={styles.inlineTagText}>
                                {t(PLATFORM_META[d.platform].short)}
                              </Text>
                            </Pressable>
                            {d.wearHint ? (
                              <Text style={styles.draftMeta}>
                                {d.wearHint.slice(0, 8)}
                              </Text>
                            ) : null}
                            {d.sourceImageUri ? (
                              <Pressable
                                style={styles.inlineTag}
                                onPress={() =>
                                  setPreviewImageUri(d.sourceImageUri ?? null)
                                }
                              >
                                <Ionicons
                                  name="eye-outline"
                                  size={11}
                                  color={COLORS.textSecondary}
                                />
                                <Text style={styles.inlineTagText}>
                                  {t(copy.viewOriginal)}
                                </Text>
                              </Pressable>
                            ) : null}
                          </View>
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

                      {d.possibleDuplicate ? (
                        <View style={styles.dupBanner}>
                          <Ionicons
                            name="warning-outline"
                            size={13}
                            color={COLORS.amber}
                          />
                          <Text style={styles.dupBannerText}>
                            {t(copy.duplicateBadge)}
                          </Text>
                        </View>
                      ) : null}

                      {/* BUY: Standard Valve/Dictionary binding; SELL: Ledger holding binding */}
                      {d.direction === 'BUY' ? (
                        <Pressable
                          style={[
                            styles.matchBtn,
                            !d.canonicalMarketHashName && styles.matchBtnWarn,
                          ]}
                          onPress={() => {
                            setCatalogQuery(d.skinName);
                            setCatalogPickingTradeId(d.id);
                          }}
                        >
                          <Ionicons
                            name={
                              d.canonicalMarketHashName
                                ? 'checkmark-circle-outline'
                                : 'search-outline'
                            }
                            size={14}
                            color={
                              d.canonicalMarketHashName
                                ? COLORS.green
                                : COLORS.amber
                            }
                          />
                          <Text
                            style={[
                              styles.matchBtnText,
                              {
                                color: d.canonicalMarketHashName
                                  ? COLORS.green
                                  : COLORS.amber,
                              },
                            ]}
                            numberOfLines={1}
                          >
                            {d.canonicalMarketHashName
                              ? t(
                                  copy.boundStandard,
                                  language === 'en'
                                    ? d.canonicalMarketHashName
                                    : (d.canonicalCnName ?? d.skinName),
                                )
                              : t(copy.bindStandardHint)}
                          </Text>
                        </Pressable>
                      ) : (
                        <>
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
                              color={
                                matchedAsset
                                  ? COLORS.green
                                  : COLORS.textSecondary
                              }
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

                          <View style={styles.metaChipRow}>
                            <Pressable
                              style={[
                                styles.inlineTag,
                                d.applyPlatformFee && styles.inlineTagActive,
                              ]}
                              onPress={() =>
                                updateTradeDraft(d.id, {
                                  applyPlatformFee: !d.applyPlatformFee,
                                })
                              }
                            >
                              <Text
                                style={[
                                  styles.inlineTagText,
                                  d.applyPlatformFee &&
                                    styles.inlineTagTextActive,
                                ]}
                              >
                                {d.applyPlatformFee
                                  ? t(copy.feeDeductLabel, sellFeePct)
                                  : t(copy.feeZeroLabel)}
                              </Text>
                            </Pressable>
                            {d.applyPlatformFee &&
                            estNetCents !== d.priceCents ? (
                              <Text style={styles.draftMeta}>
                                {t(
                                  copy.netAfterFeeHint,
                                  formatCents(estNetCents),
                                )}
                              </Text>
                            ) : null}
                          </View>
                        </>
                      )}

                      <View style={styles.draftInputsRow}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.miniLabel}>
                            {t(
                              d.direction === 'BUY'
                                ? copy.buyPriceLabel
                                : copy.sellPriceLabel,
                            )}
                          </Text>
                          <TextInput
                            value={
                              tradePriceTextMap[d.id] ??
                              (d.priceCents / 100).toFixed(2)
                            }
                            onChangeText={(txt) => {
                              setTradePriceTextMap((prev) => ({
                                ...prev,
                                [d.id]: txt,
                              }));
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
                          <Text style={styles.miniLabel}>
                            {t(copy.tradeDateLabel)}
                          </Text>
                          <DatePickerField
                            compact
                            value={d.tradeDateStr}
                            onChange={(txt) =>
                              updateTradeDraft(d.id, { tradeDateStr: txt })
                            }
                            title={t(copy.tradeDateLabel)}
                          />
                        </View>
                      </View>
                    </View>
                  );
                })}
              </>
            ) : null}
          </View>
        ) : null}
      </ScrollView>

      {/* Bottom Sticky Commit Bar */}
      {reviewTab === 'RENTAL' && drafts.length > 0 ? (
        <View style={styles.bottomBar}>
          <Text style={styles.bottomSummary}>
            {t(
              copy.readyRentals,
              selectedReadyRentalDrafts.length,
              formatCents(
                selectedReadyRentalDrafts.reduce(
                  (s, d) => s + computeEffectiveRentalNetCents(d),
                  0,
                ),
              ),
            )}
            {selectedUnmatchedRentalCount > 0
              ? t(copy.unmatchedCount, selectedUnmatchedRentalCount)
              : ''}
          </Text>
          <Pressable
            style={[
              styles.commitBtn,
              selectedReadyRentalDrafts.length === 0 && { opacity: 0.45 },
            ]}
            onPress={handleCommitRentals}
          >
            <Text style={styles.commitBtnText}>
              {t(copy.saveSelected, selectedReadyRentalDrafts.length)}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {reviewTab !== 'RENTAL' && visibleTradeDrafts.length > 0 ? (
        <View style={styles.bottomBar}>
          <Text style={styles.bottomSummary}>
            {t(
              copy.readyTradesSummary,
              selectedReadyTradeDrafts.length,
              t(reviewTab === 'BUY' ? copy.kindBuy : copy.kindSell),
              formatCents(
                selectedReadyTradeDrafts.reduce(
                  (s, d) => s + computeEffectiveTradeNetCents(d),
                  0,
                ),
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
                t(reviewTab === 'BUY' ? copy.kindBuy : copy.kindSell),
              )}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {/* Asset Picker Modal (for RENTAL & SELL) */}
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

      {/* Standard Catalog Picker Modal (for BUY) */}
      <OcrCatalogPickerModal
        visible={catalogPickingTradeId !== null}
        onClose={() => setCatalogPickingTradeId(null)}
        query={catalogQuery}
        onChangeQuery={setCatalogQuery}
        dictionary={dictionary}
        onSelectStandard={(choice) => {
          if (catalogPickingTradeId) {
            updateTradeDraft(catalogPickingTradeId, {
              skinName: choice.cnName,
              canonicalCnName: choice.cnName,
              canonicalMarketHashName: choice.marketHashName,
            });
          }
          setCatalogPickingTradeId(null);
        }}
      />

      {/* Fullscreen Original Screenshot Comparison Modal */}
      <Modal
        visible={previewImageUri !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setPreviewImageUri(null)}
      >
        <View style={styles.previewBackdrop}>
          <Pressable
            style={styles.previewCloseBtn}
            onPress={() => setPreviewImageUri(null)}
          >
            <Ionicons name="close" size={20} color={COLORS.textPrimary} />
            <Text style={styles.previewCloseText}>{t(copy.closePreview)}</Text>
          </Pressable>
          {previewImageUri ? (
            <ScrollView
              style={styles.previewScroll}
              contentContainerStyle={styles.previewScrollContent}
              maximumZoomScale={3}
              minimumZoomScale={1}
            >
              <Image
                source={{ uri: previewImageUri }}
                style={styles.previewImage}
                resizeMode="contain"
              />
            </ScrollView>
          ) : null}
        </View>
      </Modal>
    </View>
  );
}

const createStyles = (COLORS: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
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
    flex: 1,
    color: COLORS.textSecondary,
    fontSize: 12,
    lineHeight: 17,
  },
  engineSegment: {
    flexDirection: 'row',
    backgroundColor: COLORS.surfaceSoft,
    borderRadius: RADIUS.md,
    padding: 3,
    gap: 4,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  enginePill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderRadius: RADIUS.sm,
  },
  enginePillActive: {
    backgroundColor: isDark ? COLORS.surfaceElevated : COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderActive,
  },
  enginePillText: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  enginePillTextActive: {
    color: COLORS.textPrimary,
    fontWeight: '700',
  },
  warnBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    padding: 10,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.amberSoft,
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.35)',
  },
  warnBoxText: {
    flex: 1,
    color: COLORS.amber,
    fontSize: 12,
    lineHeight: 17,
  },
  label: {
    color: COLORS.textSecondary,
    fontSize: 12,
    marginTop: 2,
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
    backgroundColor: COLORS.accentSoft,
    borderColor: COLORS.accent,
  },
  chipText: { color: COLORS.textSecondary, fontSize: 12, fontWeight: '600' },
  chipTextActive: { color: COLORS.accent },
  scanBtnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: COLORS.accent,
    borderRadius: RADIUS.md,
    paddingVertical: 12,
    paddingHorizontal: 12,
  },
  primaryBtnText: { color: COLORS.accentText, fontSize: 14, fontWeight: '700' },
  cancelScanBtn: {
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.redSoft,
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.35)',
  },
  cancelScanText: {
    color: COLORS.red,
    fontSize: 13,
    fontWeight: '700',
  },
  progressText: {
    color: COLORS.accent,
    fontSize: 12,
    lineHeight: 18,
  },
  reviewTabRow: {
    flexDirection: 'row',
    gap: 6,
  },
  reviewTabPill: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 7,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceSoft,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  reviewTabPillActive: {
    backgroundColor: COLORS.surfaceElevated,
    borderColor: COLORS.accent,
  },
  reviewTabText: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  reviewTabTextActive: {
    color: COLORS.accent,
    fontWeight: '700',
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
  draftItemDup: {
    borderColor: 'rgba(245, 158, 11, 0.45)',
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
  metaChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
  },
  inlineTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  inlineTagActive: {
    backgroundColor: COLORS.accentSoft,
    borderColor: COLORS.accent,
  },
  inlineTagText: {
    color: COLORS.textSecondary,
    fontSize: 10.5,
    fontWeight: '600',
  },
  inlineTagTextActive: {
    color: COLORS.accent,
  },
  draftMeta: {
    color: COLORS.textMuted,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  dupBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: COLORS.amberSoft,
  },
  dupBannerText: {
    color: COLORS.amber,
    fontSize: 11,
    fontWeight: '600',
  },
  matchBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.greenSoft,
    borderWidth: 1,
    borderColor: isDark
      ? 'rgba(16, 185, 129, 0.30)'
      : 'rgba(5, 150, 105, 0.28)',
  },
  matchBtnWarn: {
    backgroundColor: COLORS.amberSoft,
    borderColor: isDark
      ? 'rgba(245, 158, 11, 0.35)'
      : 'rgba(217, 119, 6, 0.32)',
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
  commitBtnText: {
    color: isDark ? '#052E16' : COLORS.onColorText,
    fontSize: 14,
    fontWeight: '700',
  },
  previewBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.94)',
    paddingTop: 48,
    paddingBottom: 24,
  },
  previewCloseBtn: {
    alignSelf: 'flex-end',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginRight: SPACING.md,
    marginBottom: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceElevated,
  },
  previewCloseText: {
    color: COLORS.textPrimary,
    fontSize: 12,
    fontWeight: '600',
  },
  previewScroll: { flex: 1 },
  previewScrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 8,
  },
  previewImage: {
    width: '100%',
    height: 700,
  },
});
