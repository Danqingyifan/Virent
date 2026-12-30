import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { PLATFORM_REGISTRY } from '@/adapters/platforms/registry';
import {
  buildCollectCurrentPageScript,
  buildPassiveInterceptorScript,
  CapturedCategory,
  CapturedHttpResponse,
  classifyCapturedPayload,
  collectFromCapturedResponses,
  ExplicitCaptureCategory,
  isAllowedSyncUrl,
  isConfirmedEmptyOrderResponse,
  urlsMatchSyncTarget,
  WebViewDomHint,
  WebViewSessionAuth,
  WebViewSyncPlatform,
} from '@/adapters/platforms/webviewBridge';
import {
  buildAutoPaginateScript,
  buildStopAutoPaginateScript,
  findBestPaginatableTarget,
} from '@/adapters/platforms/autoPagination';
import { logDiag } from '@/utils/diagLogger';
import {
  UnifiedRentalOrderDTO,
  UnifiedTradeOrderDTO,
  WalletBalanceDTO,
} from '@/adapters/platforms/types';
import { formatCents } from '@/engine/finance';
import { useFocusedBackHandler } from '@/hooks/useFocusedBackHandler';
import {
  CAPTURE_CATEGORIES,
  CATEGORY_LABEL,
  getNativeWebViewComponent,
  mergeSyncChunkIntoMaps,
  type NativeWebViewHandle,
  normalizePlatformParam,
  SAMPLE_JSON_BY_PLATFORM,
} from '@/hooks/webviewSyncHelpers';
import {
  clearPendingWebViewProfileIfMatches,
  getLastBoundWebViewProfile,
  getLastWebViewProfileBindError,
  getWebViewProfileName,
  isWebViewMultiProfileSupported,
  prepareNextWebViewProfile,
} from '@/adapters/platforms/webviewProfile';
import {
  primarySyncAccountId,
  type OrderSyncCategory,
} from '@/engine/orderSyncIdentity';
import { usePortfolioStore } from '@/stores/usePortfolioStore';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import {
  PLATFORM_META,
  RADIUS,
  SPACING,
  type ThemeColors,
} from '@/theme/tokens';
import { webSyncMessages as copy } from '@/i18n/messages/webSync';
import { localizeErrorMessage } from '@/i18n/storedText';
import { useTranslation } from '@/i18n/useTranslation';

const NativeWebView = getNativeWebViewComponent();

export default function PlatformWebViewSyncScreen() {
  const { language, t } = useTranslation();
  const { colors: COLORS } = useTheme();
  const styles = useThemedStyles(createStyles);
  const {
    platform: rawParam,
    subAccountId,
    subLabel,
  } = useLocalSearchParams<{
    platform?: string;
    subAccountId?: string;
    subLabel?: string;
  }>();
  const platform: WebViewSyncPlatform = normalizePlatformParam(rawParam);
  const platformSpec = PLATFORM_REGISTRY[platform];
  const effectiveAccountId = subAccountId || primarySyncAccountId(platform);
  const targetProfileName = getWebViewProfileName(platform, effectiveAccountId);

  const ingestSyncBatch = usePortfolioStore((s) => s.ingestSyncBatch);
  const homeUrl = platformSpec.homeUrl;
  const platformName = t(PLATFORM_META[platform].name);

  const webViewRef = useRef<NativeWebViewHandle | null>(null);
  const canGoBackRef = useRef(false);
  const currentUrlRef = useRef<string>('');
  const isPageReadyRef = useRef(false);

  const [webViewKey, setWebViewKey] = useState(0);
  const [readyProfileKey, setReadyProfileKey] = useState<string | null>(null);
  const loggedProfileKeyRef = useRef<string | null>(null);
  const [selectedCategory, setSelectedCategory] =
    useState<ExplicitCaptureCategory>(platformSpec.defaultCategory);
  const [interceptedCount, setInterceptedCount] = useState(0);
  const [recentUrls, setRecentUrls] = useState<string[]>([]);
  const [isAutoPaginating, setIsAutoPaginatingRaw] = useState(false);
  const isAutoPaginatingRef = useRef(false);
  const setIsAutoPaginating = (next: boolean) => {
    isAutoPaginatingRef.current = next;
    setIsAutoPaginatingRaw(next);
  };
  const [isOneTapSyncing, setIsOneTapSyncing] = useState(false);
  const autoStopRef = useRef(false);
  const oneTapActiveRef = useRef(false);
  const pendingOneTapStartRef = useRef(false);
  const oneTapStepIdxRef = useRef(0);
  const oneTapWaitingLoadRef = useRef(false);
  const oneTapExpectedUrlRef = useRef<string | null>(null);
  const oneTapNavObservedRef = useRef(false);
  const oneTapWaitingApiRef = useRef(false);
  const oneTapCollectStartedAtRef = useRef(0);
  const oneTapCollectAttemptRef = useRef(0);
  const oneTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const oneTapStepTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const runOneTapStepRef = useRef<(stepIdx: number) => void>(() => {});
  const triggerStepCollectRef = useRef<(stepIdx: number, attempt?: number) => void>(() => {});
  const commitCapturedToLedgerRef = useRef<(isOneTap?: boolean) => void>(() => {});
  const oneTapLoginDetectedRef = useRef(false);
  const [showManualMode, setShowManualMode] = useState(Platform.OS === 'web');
  const [showSingleCapture, setShowSingleCapture] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [showStatusStrip, setShowStatusStrip] = useState(() =>
    Boolean(
      targetProfileName &&
        Platform.OS === 'android' &&
        !isWebViewMultiProfileSupported(),
    ),
  );
  const [manualCategory, setManualCategory] = useState<CapturedCategory>('AUTO');
  const [manualJson, setManualJson] = useState('');
  const [statusText, setRawStatusText] = useState(() => {
    if (
      targetProfileName &&
      Platform.OS === 'android' &&
      !isWebViewMultiProfileSupported()
    ) {
      return t(copy.multiProfileUnavailable);
    }
    return platformSpec.captureSessionAuth
      ? t(copy.uuypHelp)
      : t(copy.platformHelp, platformName);
  });
  const setStatusText = (text: string) => {
    setRawStatusText(text);
    setShowStatusStrip(true);
  };

  const [buyMap, setBuyMap] = useState<Record<string, UnifiedTradeOrderDTO>>({});
  const [sellMap, setSellMap] = useState<Record<string, UnifiedTradeOrderDTO>>({});
  const buyMapRef = useRef<Record<string, UnifiedTradeOrderDTO>>({});
  const sellMapRef = useRef<Record<string, UnifiedTradeOrderDTO>>({});
  const [rentalMap, setRentalMap] = useState<Record<string, UnifiedRentalOrderDTO>>({});
  const rentalMapRef = useRef<Record<string, UnifiedRentalOrderDTO>>({});
  const [wallet, setWallet] = useState<WalletBalanceDTO | null>(null);
  const walletRef = useRef<WalletBalanceDTO | null>(null);
  const completedFeeds = useRef(new Set<OrderSyncCategory>());

  const clearOneTapTimers = () => {
    if (oneTapTimerRef.current) {
      clearTimeout(oneTapTimerRef.current);
      oneTapTimerRef.current = null;
    }
    if (oneTapStepTimeoutRef.current) {
      clearTimeout(oneTapStepTimeoutRef.current);
      oneTapStepTimeoutRef.current = null;
    }
  };

  const targetProfileNameRef = useRef(targetProfileName);
  useEffect(() => {
    targetProfileNameRef.current = targetProfileName;
  }, [targetProfileName]);

  useLayoutEffect(() => {
    let cancelled = false;
    prepareNextWebViewProfile(targetProfileName);
    loggedProfileKeyRef.current = null;
    Promise.resolve().then(() => {
      if (!cancelled) {
        setReadyProfileKey(effectiveAccountId);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [effectiveAccountId, targetProfileName]);

  useEffect(() => {
    return () => {
      autoStopRef.current = true;
      isAutoPaginatingRef.current = false;
      oneTapActiveRef.current = false;
      pendingOneTapStartRef.current = false;
      oneTapWaitingLoadRef.current = false;
      oneTapWaitingApiRef.current = false;
      oneTapExpectedUrlRef.current = null;
      oneTapNavObservedRef.current = false;
      clearOneTapTimers();
      clearPendingWebViewProfileIfMatches(targetProfileNameRef.current);
    };
  }, []);

  const passiveScript = useMemo(
    () => buildPassiveInterceptorScript(platform),
    [platform],
  );

  const mergeChunkIntoBuffer = (chunk: {
    buyOrders: UnifiedTradeOrderDTO[];
    sellOrders: UnifiedTradeOrderDTO[];
    rentalOrders: UnifiedRentalOrderDTO[];
    wallet: WalletBalanceDTO | null;
  }) => {
    const merged = mergeSyncChunkIntoMaps(
      {
        buyMap: buyMapRef.current,
        sellMap: sellMapRef.current,
        rentalMap: rentalMapRef.current,
        wallet: walletRef.current,
      },
      chunk,
    );
    if (merged.nextBuy) {
      buyMapRef.current = merged.nextBuy;
      setBuyMap(merged.nextBuy);
    }
    if (merged.nextSell) {
      sellMapRef.current = merged.nextSell;
      setSellMap(merged.nextSell);
    }
    if (merged.nextRental) {
      rentalMapRef.current = merged.nextRental;
      setRentalMap(merged.nextRental);
    }
    if (merged.nextWallet) {
      walletRef.current = merged.nextWallet;
      setWallet(merged.nextWallet);
    }
    return merged.added;
  };

  const triggerStepCollect = (stepIdx: number, attempt = 0) => {
    const steps = platformSpec.syncSteps;
    const step = steps[stepIdx];
    if (!oneTapActiveRef.current || !step || !webViewRef.current) return;
    if (attempt === 0) {
      oneTapCollectStartedAtRef.current = Date.now();
    }
    oneTapCollectAttemptRef.current = attempt;
    oneTapWaitingApiRef.current = false;
    setStatusText(
      attempt > 0
        ? t(copy.oneTapWaitingApi, stepIdx + 1, steps.length, t(CATEGORY_LABEL[step.category]))
        : t(copy.oneTapProgress, stepIdx + 1, steps.length, t(CATEGORY_LABEL[step.category])),
    );
    logDiag(
      'INFO',
      'WEBVIEW',
      `[${platform}][${step.category}] 一键同步触发采集 (${stepIdx + 1}/${steps.length}, attempt=${attempt})`,
    );
    webViewRef.current.injectJavaScript(
      buildCollectCurrentPageScript(platform, step.category, step.autoPaginate),
    );
    if (oneTapStepTimeoutRef.current) clearTimeout(oneTapStepTimeoutRef.current);
    oneTapStepTimeoutRef.current = setTimeout(() => {
      if (!oneTapActiveRef.current) return;
      oneTapWaitingApiRef.current = false;
      runOneTapStepRef.current(stepIdx + 1);
    }, 15000);
  };
  useEffect(() => {
    triggerStepCollectRef.current = triggerStepCollect;
  });

  const scheduleNextOneTapStep = (nextIdx: number, delayMs = 400) => {
    if (!oneTapActiveRef.current) return;
    oneTapWaitingApiRef.current = false;
    oneTapWaitingLoadRef.current = false;
    oneTapExpectedUrlRef.current = null;
    oneTapNavObservedRef.current = false;
    if (oneTapTimerRef.current) clearTimeout(oneTapTimerRef.current);
    oneTapTimerRef.current = setTimeout(() => {
      if (!oneTapActiveRef.current) return;
      runOneTapStepRef.current(nextIdx);
    }, delayMs);
  };

  const runOneTapStep = (stepIdx: number) => {
    const steps = platformSpec.syncSteps;
    if (!oneTapActiveRef.current) return;
    oneTapWaitingApiRef.current = false;
    oneTapCollectAttemptRef.current = 0;
    if (stepIdx >= steps.length) {
      clearOneTapTimers();
      oneTapActiveRef.current = false;
      pendingOneTapStartRef.current = false;
      oneTapWaitingLoadRef.current = false;
      oneTapExpectedUrlRef.current = null;
      oneTapNavObservedRef.current = false;
      setIsOneTapSyncing(false);
      const count =
        Object.keys(buyMapRef.current).length +
        Object.keys(sellMapRef.current).length +
        Object.keys(rentalMapRef.current).length +
        (walletRef.current ? 1 : 0);
      if (count > 0) {
        commitCapturedToLedgerRef.current(true);
      } else {
        setStatusText(t(copy.oneTapDoneEmptyBody));
        Alert.alert(t(copy.oneTapDoneEmptyTitle), t(copy.oneTapDoneEmptyBody));
      }
      return;
    }

    const step = steps[stepIdx];
    oneTapStepIdxRef.current = stepIdx;
    setSelectedCategory(step.category);

    if (step.skipNavigation) {
      oneTapWaitingLoadRef.current = false;
      oneTapExpectedUrlRef.current = null;
      oneTapNavObservedRef.current = false;
      setStatusText(
        t(copy.oneTapProgress, stepIdx + 1, steps.length, t(CATEGORY_LABEL[step.category])),
      );
      if (oneTapTimerRef.current) clearTimeout(oneTapTimerRef.current);
      oneTapTimerRef.current = setTimeout(() => {
        triggerStepCollectRef.current(stepIdx, 0);
      }, 300);
      return;
    }

    oneTapWaitingLoadRef.current = true;
    oneTapExpectedUrlRef.current = step.url;
    oneTapNavObservedRef.current = false;
    setStatusText(
      t(copy.oneTapNavigating, stepIdx + 1, steps.length, t(CATEGORY_LABEL[step.category])),
    );
    logDiag(
      'INFO',
      'WEBVIEW',
      `[${platform}][${step.category}] 一键同步跳转 -> ${step.url}`,
    );
    webViewRef.current?.injectJavaScript(
      `window.__CS_RECENT_RESPONSES__ = []; window.location.href = ${JSON.stringify(step.url)}; true;`,
    );
    if (oneTapTimerRef.current) clearTimeout(oneTapTimerRef.current);
    oneTapTimerRef.current = setTimeout(() => {
      if (!oneTapActiveRef.current || !oneTapWaitingLoadRef.current) return;
      oneTapWaitingLoadRef.current = false;
      triggerStepCollectRef.current(stepIdx, 0);
    }, 8500);
  };
  useEffect(() => {
    runOneTapStepRef.current = runOneTapStep;
  });

  const handleStartOneTapSync = () => {
    setShowSingleCapture(false);
    if (Platform.OS === 'web' || !webViewRef.current) {
      setStatusText(t(copy.webPreviewAction));
      return;
    }
    clearOneTapTimers();
    autoStopRef.current = false;
    oneTapLoginDetectedRef.current = false;
    oneTapWaitingLoadRef.current = false;
    oneTapWaitingApiRef.current = false;
    oneTapExpectedUrlRef.current = null;
    oneTapNavObservedRef.current = false;
    oneTapActiveRef.current = true;
    setIsOneTapSyncing(true);
    setShowManualMode(false);
    logDiag('INFO', 'WEBVIEW', `[${platform}] 用户启动「一键同步全部」 (pageReady=${isPageReadyRef.current})`);

    if (!isPageReadyRef.current) {
      pendingOneTapStartRef.current = true;
      setStatusText(t(copy.oneTapWaitingPageReady));
      oneTapTimerRef.current = setTimeout(() => {
        if (!oneTapActiveRef.current || !pendingOneTapStartRef.current) return;
        pendingOneTapStartRef.current = false;
        isPageReadyRef.current = true;
        runOneTapStepRef.current(0);
      }, 6000);
      return;
    }

    pendingOneTapStartRef.current = false;
    runOneTapStep(0);
  };

  const handleWebViewMessage = async (event: { nativeEvent: { data: string } }) => {
    let msg: {
      type?: string;
      category?: ExplicitCaptureCategory;
      autoPaginate?: boolean;
      count?: number;
      url?: string;
      lastUrl?: string;
      method?: string;
      status?: number;
      topKeys?: string[];
      pageUrl?: string;
      page?: number;
      totalPages?: number | null;
      pagesFetched?: number;
      reason?: string;
      error?: string;
      response?: CapturedHttpResponse;
      responses?: CapturedHttpResponse[];
      sessionAuth?: WebViewSessionAuth | null;
      domHint?: WebViewDomHint;
      text?: string;
    };
    try {
      msg = JSON.parse(event.nativeEvent.data) as typeof msg;
    } catch {
      return;
    }

    try {
      if (msg.type === 'INTERCEPT_HIT' || msg.type === 'INTERCEPT_COUNT') {
        const hitUrl = msg.url || msg.lastUrl || '';
        setInterceptedCount(msg.count ?? 0);
        if (hitUrl) {
          setRecentUrls((prev) => [hitUrl, ...prev.slice(0, 14)]);
          logDiag(
            'INFO',
            'WEBVIEW',
            `[${platform}] 监听到接口 ${msg.method ?? 'GET'} ${hitUrl}`,
            { status: msg.status ?? 200, topKeys: msg.topKeys ?? [] },
          );
        }
        if (oneTapActiveRef.current && oneTapWaitingApiRef.current) {
          const stepIdx = oneTapStepIdxRef.current;
          const nextAttempt = oneTapCollectAttemptRef.current + 1;
          oneTapWaitingApiRef.current = false;
          if (oneTapTimerRef.current) clearTimeout(oneTapTimerRef.current);
          oneTapTimerRef.current = setTimeout(() => {
            if (!oneTapActiveRef.current) return;
            triggerStepCollectRef.current(stepIdx, nextAttempt);
          }, 400);
        }
        return;
      }

      if (msg.type === 'SYNC_ERROR') {
        if (msg.text) {
          setStatusText(localizeErrorMessage(language, msg.text));
          logDiag('ERROR', 'WEBVIEW', `[${platform}] ${msg.text}`);
        }
        return;
      }

      if (msg.type === 'AUTO_PAGE_CHUNK' && msg.response) {
        if (oneTapStepTimeoutRef.current) {
          clearTimeout(oneTapStepTimeoutRef.current);
          oneTapStepTimeoutRef.current = null;
        }
        const cat = msg.category ?? selectedCategory;
        const { chunk } = collectFromCapturedResponses(platform, cat, [
          msg.response,
        ]);
        const added = mergeChunkIntoBuffer(chunk);
        const totalHint = msg.totalPages ? ` / ${msg.totalPages}` : '';
        setStatusText(
          t(copy.pageProgress, msg.page ?? '?', totalHint, added, t(CATEGORY_LABEL[cat])),
        );
        return;
      }

      if (msg.type === 'AUTO_PAGE_DONE') {
        setIsAutoPaginating(false);
        const cat = msg.category ?? selectedCategory;
        const fetched = msg.pagesFetched ?? 0;
        let summarySuffix = '';
        if (cat === 'BUY' || cat === 'SELL') {
          const bufOrders = Object.values(
            cat === 'BUY' ? buyMapRef.current : sellMapRef.current,
          );
          const totalGrossCents = bufOrders.reduce(
            (s, o) => s + o.grossAmountCents,
            0,
          );
          summarySuffix = `, uniqueCount=${bufOrders.length}, totalGrossYuan=${(totalGrossCents / 100).toFixed(2)}`;
        }
        logDiag(
          'INFO',
          'WEBVIEW',
          `[${platform}][${cat}] 自动翻页结束: reason=${msg.reason ?? 'COMPLETED'}, pagesFetched=${fetched}, totalPages=${msg.totalPages ?? 'unknown'}${summarySuffix}`,
          msg.error ? { error: msg.error } : undefined,
        );
        if (msg.reason === 'STOPPED') {
          setStatusText(
            t(copy.stopped, fetched),
          );
        } else if (msg.reason === 'COMPLETED') {
          if (cat !== 'WALLET') completedFeeds.current.add(cat === 'LEASE' ? 'RENTAL' : cat);
          setStatusText(
            t(copy.allPagesDone, fetched + 1, t(CATEGORY_LABEL[cat])),
          );
          if (oneTapActiveRef.current) {
            scheduleNextOneTapStep(oneTapStepIdxRef.current + 1);
          }
        } else {
          setStatusText(
            t(copy.pagesDone, msg.reason ?? 'DONE', fetched),
          );
          if (oneTapActiveRef.current) {
            scheduleNextOneTapStep(oneTapStepIdxRef.current + 1);
          }
        }
        return;
      }

      if (msg.type === 'COLLECT_BATCH' && Array.isArray(msg.responses)) {
        if (oneTapStepTimeoutRef.current) {
          clearTimeout(oneTapStepTimeoutRef.current);
          oneTapStepTimeoutRef.current = null;
        }
        const cat = msg.category ?? selectedCategory;
        const wantsAuto = Boolean(msg.autoPaginate) && cat !== 'WALLET';
        if (wantsAuto) completedFeeds.current.delete(cat === 'LEASE' ? 'RENTAL' : cat);
        let allResponses = [...msg.responses];

        logDiag(
          'INFO',
          'WEBVIEW',
          `[${platform}][${cat}] 收到采集批次 (${msg.pageUrl ?? ''})，网页缓冲 ${msg.responses.length} 条${wantsAuto ? ' [自动翻页模式]' : ''}`,
          platformSpec.captureSessionAuth
            ? {
                hasAuthHeader: Boolean(
                  msg.sessionAuth?.headers?.Authorization ||
                    msg.sessionAuth?.headers?.authorization,
                ),
                headerKeys: Object.keys(msg.sessionAuth?.headers ?? {}),
                cookieLength: msg.sessionAuth?.cookie?.length ?? 0,
              }
            : undefined,
        );

        // Execute CORS-free native read-only queries when declared by the platform spec
        if (
          platformSpec.fetchOrdersNatively &&
          Platform.OS !== 'web' &&
          msg.sessionAuth
        ) {
          if (wantsAuto) {
            autoStopRef.current = false;
            setIsAutoPaginating(true);
          }
          setStatusText(
            wantsAuto
              ? t(copy.uuypAll, t(CATEGORY_LABEL[cat]))
              : t(copy.uuypRequest, t(CATEGORY_LABEL[cat])),
          );
          try {
            const nativeRes = await platformSpec.fetchOrdersNatively(
              cat,
              msg.sessionAuth,
              fetch,
              wantsAuto
                ? {
                    maxPages: 80,
                    delayMs: 250,
                    shouldStop: () => autoStopRef.current,
                    onComplete: () => {
                      completedFeeds.current.add(cat === 'LEASE' ? 'RENTAL' : cat);
                    },
                    onProgress: (page, totalItems) => {
                      setStatusText(
                        t(copy.uuypProgress, page, totalItems, t(CATEGORY_LABEL[cat])),
                      );
                    },
                  }
                : undefined,
            );
            allResponses = [...allResponses, ...nativeRes];
          } finally {
            if (wantsAuto) setIsAutoPaginating(false);
          }
        }

        // Dump redacted 2-item JSON schema samples for the newest 6 responses
        const newestSamples = allResponses.slice(-6).reverse();
        for (const r of newestSamples) {
          logDiag(
            'INFO',
            'WEBVIEW',
            `[${platform}][${cat}] 原始报文样本: ${r.method ?? 'GET'} ${r.url ?? '(unknown)'} (HTTP ${r.status ?? 200})`,
            r.payload,
          );
        }

        const { chunk } = collectFromCapturedResponses(
          platform,
          cat,
          allResponses,
        );
        const parsedCount =
          chunk.buyOrders.length +
          chunk.sellOrders.length +
          chunk.rentalOrders.length +
          (chunk.wallet ? 1 : 0);
        const added = mergeChunkIntoBuffer(chunk);

        // Kick off in-WebView auto-pagination for browser-paginated platforms after page 1 is captured
        if (wantsAuto && !platformSpec.fetchOrdersNatively && webViewRef.current) {
          const target = findBestPaginatableTarget(platform, cat, allResponses);
          const targetUrl =
            target?.url ?? platformSpec.directSameOriginApi?.[cat] ?? '';

          if (targetUrl) {
            autoStopRef.current = false;
            oneTapWaitingApiRef.current = false;
            setIsAutoPaginating(true);
            setStatusText(
              t(copy.firstPage, added),
            );
            logDiag(
              'INFO',
              'WEBVIEW',
              `[${platform}][${cat}] 启动自动翻页 -> ${targetUrl}`,
            );
            webViewRef.current.injectJavaScript(
              buildAutoPaginateScript({
                platform,
                category: cat,
                targetUrl,
                maxPages: 100,
                delayMs: 500,
              }),
            );
            return;
          }
          setIsAutoPaginating(false);
        }

        if (added > 0 || parsedCount > 0) {
          oneTapWaitingApiRef.current = false;
          setStatusText(
            t(copy.collected, added > 0 ? added : parsedCount, t(CATEGORY_LABEL[cat])),
          );
          logDiag(
            'INFO',
            'WEBVIEW',
            `[${platform}][${cat}] 解析成功 +${added} 条 (parsed=${parsedCount})`,
          );
        } else {
          const hasConfirmedEmptyList = isConfirmedEmptyOrderResponse(
            platform,
            cat,
            allResponses,
          );

          if (hasConfirmedEmptyList) {
            oneTapWaitingApiRef.current = false;
            setStatusText(
              t(copy.noRecords, t(CATEGORY_LABEL[cat])),
            );
            logDiag(
              'INFO',
              'WEBVIEW',
              `[${platform}][${cat}] 接口返回成功但列表为空（0 条）`,
            );
          } else {
            const elapsedMs = Date.now() - oneTapCollectStartedAtRef.current;
            const attempt = oneTapCollectAttemptRef.current;
            const hasSessionAuth = Boolean(
              msg.sessionAuth?.headers?.Authorization ||
                msg.sessionAuth?.headers?.authorization ||
                (msg.sessionAuth?.cookie && msg.sessionAuth.cookie.length > 0),
            );
            const canRetryApi =
              oneTapActiveRef.current &&
              !oneTapLoginDetectedRef.current &&
              elapsedMs < 10000 &&
              attempt < 25 &&
              (!platformSpec.fetchOrdersNatively || !hasSessionAuth || cat === 'WALLET');

            if (canRetryApi) {
              const stepIdx = oneTapStepIdxRef.current;
              const steps = platformSpec.syncSteps;
              oneTapWaitingApiRef.current = true;
              setStatusText(
                t(copy.oneTapWaitingApi, stepIdx + 1, steps.length, t(CATEGORY_LABEL[cat])),
              );
              logDiag(
                'INFO',
                'WEBVIEW',
                `[${platform}][${cat}] 订单接口尚未就绪，等待回包重试 (attempt=${attempt + 1}, elapsed=${elapsedMs}ms, buffered=${allResponses.length})`,
              );
              if (oneTapTimerRef.current) clearTimeout(oneTapTimerRef.current);
              oneTapTimerRef.current = setTimeout(() => {
                if (!oneTapActiveRef.current) return;
                triggerStepCollectRef.current(stepIdx, attempt + 1);
              }, 1200);
              return;
            }

            oneTapWaitingApiRef.current = false;
            setStatusText(
              t(copy.noMatch, t(CATEGORY_LABEL[cat]), allResponses.length),
            );
            logDiag(
              'WARN',
              'WEBVIEW',
              `[${platform}][${cat}] 未匹配到已知字段（缓冲 ${allResponses.length} 条），附页面 DOM 线索`,
              { pageUrl: msg.pageUrl, domHint: msg.domHint },
            );
          }
        }
        if (oneTapActiveRef.current) {
          scheduleNextOneTapStep(oneTapStepIdxRef.current + 1);
        }
      }
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      const displayMsg = localizeErrorMessage(language, err);
      setStatusText(t(copy.captureError, displayMsg));
      logDiag('ERROR', 'WEBVIEW', `[${platform}] 处理 WebView 消息异常: ${rawMsg}`);
      if (oneTapActiveRef.current && !oneTapLoginDetectedRef.current) {
        scheduleNextOneTapStep(oneTapStepIdxRef.current + 1, 500);
      }
    }
  };

  const handleCollectCurrentPage = (autoPaginate = false) => {
    if (Platform.OS === 'web' || !webViewRef.current) {
      setStatusText(
        t(copy.webPreviewAction),
      );
      return;
    }
    const useAuto = autoPaginate && selectedCategory !== 'WALLET';
    logDiag(
      'INFO',
      'WEBVIEW',
      `[${platform}][${selectedCategory}] 用户点击「${useAuto ? '自动翻页全采' : '采集当前页'}」`,
    );
    setStatusText(
      useAuto
        ? t(copy.preparePages, t(CATEGORY_LABEL[selectedCategory]))
        : t(copy.collectPage, t(CATEGORY_LABEL[selectedCategory])),
    );
    webViewRef.current.injectJavaScript(
      buildCollectCurrentPageScript(platform, selectedCategory, useAuto),
    );
  };

  const handleStopAutoPaginate = () => {
    autoStopRef.current = true;
    oneTapActiveRef.current = false;
    pendingOneTapStartRef.current = false;
    oneTapWaitingLoadRef.current = false;
    oneTapWaitingApiRef.current = false;
    oneTapExpectedUrlRef.current = null;
    oneTapNavObservedRef.current = false;
    clearOneTapTimers();
    setIsAutoPaginating(false);
    setIsOneTapSyncing(false);
    webViewRef.current?.injectJavaScript(buildStopAutoPaginateScript());
    setStatusText(t(copy.stopping));
  };

  const handleGoHome = () => {
    autoStopRef.current = true;
    oneTapActiveRef.current = false;
    pendingOneTapStartRef.current = false;
    oneTapWaitingLoadRef.current = false;
    oneTapWaitingApiRef.current = false;
    oneTapExpectedUrlRef.current = null;
    oneTapNavObservedRef.current = false;
    isPageReadyRef.current = false;
    currentUrlRef.current = '';
    clearOneTapTimers();
    setIsAutoPaginating(false);
    setIsOneTapSyncing(false);
    setShowManualMode(false);
    prepareNextWebViewProfile(targetProfileName);
    loggedProfileKeyRef.current = null;
    setWebViewKey((k) => k + 1);
    setStatusText(t(copy.backHome, platformName));
  };

  const handleParseManualJson = () => {
    const trimmed = manualJson.trim();
    if (!trimmed) {
      Alert.alert(t(copy.pasteJson), t(copy.pasteJsonDetails));
      return;
    }
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const chunk = classifyCapturedPayload(
        platform,
        manualCategory,
        undefined,
        parsed,
      );
      const added = mergeChunkIntoBuffer(chunk);
      if (added > 0) {
        setStatusText(
          t(copy.parsedJson, added),
        );
        setManualJson('');
      } else {
        Alert.alert(
          t(copy.noJsonRecords),
          t(copy.checkJson),
        );
      }
    } catch {
      Alert.alert(t(copy.invalidJson), t(copy.invalidJsonHelp));
    }
  };

  const buyList = Object.values(buyMap);
  const sellList = Object.values(sellMap);
  const rentalList = Object.values(rentalMap);
  const totalCaptured =
    buyList.length + sellList.length + rentalList.length + (wallet ? 1 : 0);

  const commitCapturedToLedger = (isOneTap = false) => {
    if (isAutoPaginatingRef.current) return;
    const buys = Object.values(buyMapRef.current);
    const sells = Object.values(sellMapRef.current);
    const rentals = Object.values(rentalMapRef.current);
    const curWallet = walletRef.current;
    const capturedTotal = buys.length + sells.length + rentals.length + (curWallet ? 1 : 0);
    if (capturedTotal === 0) {
      if (!isOneTap) {
        Alert.alert(t(copy.nothingToSave), t(copy.nothingToSaveHelp));
      }
      return;
    }
    try {
      logDiag(
        'INFO',
        'SYNC',
        `[${platform}] 开始写入本地账本: 买单 ${buys.length} · 卖单 ${sells.length} · 租单 ${rentals.length} · 钱包 ${curWallet ? 1 : 0}`,
      );
      const report = ingestSyncBatch(
        {
          platform,
          buyOrders: buys,
          sellOrders: sells,
          rentalOrders: rentals,
          wallet: curWallet,
          progress: { source: 'WEBVIEW', completed: [...completedFeeds.current] },
        },
        subAccountId || undefined,
      );

      buyMapRef.current = {};
      sellMapRef.current = {};
      rentalMapRef.current = {};
      walletRef.current = null;
      setBuyMap({});
      setSellMap({});
      setRentalMap({});
      setWallet(null);
      completedFeeds.current.clear();
      setStatusText(
        t(copy.savedSummary, report.buysImported, report.sellsImported, report.rentalsImported, report.rentalsUpdated, report.orphansBackfilled),
      );
      logDiag(
        'INFO',
        'SYNC',
        `[${platform}] 写入本地账本成功: 买+${report.buysImported} 卖+${report.sellsImported} 租+${report.rentalsImported}(更${report.rentalsUpdated}) 待确认${report.pendingConfirmCount}`,
      );

      Alert.alert(
        t(copy.savedTitle, platformName),
        t(copy.savedPurchases, report.buysImported) +
          t(copy.savedSales, report.sellsImported) +
          t(copy.savedRentals, report.rentalsImported, report.rentalsUpdated) +
          t(copy.savedCosts, report.orphansBackfilled) +
          t(copy.savedReview, report.pendingConfirmCount) +
          t(copy.savedWallet, t(report.walletUpdated ? copy.updated : copy.unchanged)),
        [{ text: t(copy.backToSync), onPress: () => router.back() }],
      );
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      const displayMsg = localizeErrorMessage(language, err);
      logDiag('ERROR', 'SYNC', `[${platform}] 写入本地账本失败: ${rawMsg}`);
      setStatusText(t(copy.saveError, displayMsg));
      Alert.alert(t(copy.saveFailed), t(copy.saveErrorDetails, displayMsg));
    }
  };

  const handleCommitToLedger = () => commitCapturedToLedger(false);
  useEffect(() => {
    commitCapturedToLedgerRef.current = commitCapturedToLedger;
  });

  useEffect(() => {
    canGoBackRef.current = false;
  }, [webViewKey, effectiveAccountId]);

  const isSyncing = isOneTapSyncing || isAutoPaginating;

  const renderHeaderTitle = useCallback(
    () => (
      <View style={styles.headerTitleWrap}>
        <Text style={styles.headerTitleText} numberOfLines={1}>
          {platformName}
        </Text>
        <View style={styles.headerSubRow}>
          <Ionicons name="shield-checkmark" size={11} color={COLORS.green} />
          <Text style={styles.headerSubText} numberOfLines={1}>
            {subLabel || t(copy.readOnlyBadge)}
          </Text>
        </View>
      </View>
    ),
    [COLORS, platformName, styles, subLabel, t],
  );

  const renderHeaderRight = useCallback(
    () => (
      <View style={styles.headerRightRow}>
        {showManualMode && Platform.OS !== 'web' ? (
          <Pressable
            style={styles.headerPillBtn}
            onPress={() => setShowManualMode(false)}
          >
            <Text style={styles.headerPillText}>{t(copy.switchWeb)}</Text>
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t(copy.moreActions)}
          hitSlop={10}
          style={styles.headerIconBtn}
          onPress={() => setMoreMenuOpen(true)}
        >
          <Ionicons
            name="ellipsis-horizontal"
            size={20}
            color={COLORS.textSecondary}
          />
        </Pressable>
      </View>
    ),
    [COLORS, showManualMode, styles, t],
  );

  useFocusedBackHandler(true, () => {
    if (moreMenuOpen) {
      setMoreMenuOpen(false);
      return true;
    }
    if (isSyncing) {
      Alert.alert(t(copy.leaveSyncTitle), t(copy.leaveSyncBody), [
        { text: t(copy.keepSyncing), style: 'cancel' },
        {
          text: t(copy.stopAndLeave),
          style: 'destructive',
          onPress: () => {
            handleStopAutoPaginate();
            router.back();
          },
        },
      ]);
      return true;
    }
    if (showSingleCapture) {
      setShowSingleCapture(false);
      return true;
    }
    if (showManualMode && Platform.OS !== 'web') {
      setShowManualMode(false);
      return true;
    }
    if (canGoBackRef.current && webViewRef.current?.goBack) {
      webViewRef.current.goBack();
      return true;
    }
    return false;
  });

  const walletTotalCents = wallet
    ? wallet.availableBalanceCents +
      wallet.frozenBalanceCents +
      wallet.pendingRentCents
    : null;

  return (
    <View style={styles.container}>
      <Stack.Screen
        options={{
          headerTitle: renderHeaderTitle,
          headerRight: renderHeaderRight,
        }}
      />

      {/* Conditional slim status strip (hidden during normal browsing) */}
      {isSyncing || showStatusStrip ? (
        <View style={styles.statusStrip}>
          {isSyncing ? (
            <ActivityIndicator size="small" color={COLORS.accent} />
          ) : (
            <Ionicons
              name="information-circle-outline"
              size={14}
              color={COLORS.textMuted}
            />
          )}
          <Text style={styles.statusStripText} numberOfLines={2}>
            {statusText}
          </Text>
          {!isSyncing ? (
            <Pressable
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t(copy.close)}
              onPress={() => setShowStatusStrip(false)}
            >
              <Ionicons name="close" size={15} color={COLORS.textMuted} />
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {/* Main Content: Native WebView or Web/Manual JSON fallback */}
      {!showManualMode && NativeWebView && readyProfileKey === effectiveAccountId ? (
        <NativeWebView
          key={`${webViewKey}-${effectiveAccountId}`}
          ref={webViewRef}
          source={{ uri: homeUrl }}
          style={styles.webview}
          sharedCookiesEnabled
          thirdPartyCookiesEnabled
          domStorageEnabled
          javaScriptEnabled
          injectedJavaScriptBeforeContentLoaded={passiveScript}
          injectedJavaScript={passiveScript}
          onNavigationStateChange={(nav) => {
            canGoBackRef.current = Boolean(nav.canGoBack);
            if (nav.url) {
              currentUrlRef.current = nav.url;
              logDiag(
                'INFO',
                'WEBVIEW',
                `[${platform}] 页面导航 -> ${nav.url}`,
              );
              if (
                oneTapWaitingLoadRef.current &&
                oneTapExpectedUrlRef.current &&
                urlsMatchSyncTarget(nav.url, oneTapExpectedUrlRef.current)
              ) {
                oneTapNavObservedRef.current = true;
              }
              if (
                oneTapActiveRef.current &&
                /\/(?:login|passport|signin|auth\/login)(?:\/|\?|$|#)/i.test(nav.url)
              ) {
                oneTapLoginDetectedRef.current = true;
                oneTapActiveRef.current = false;
                pendingOneTapStartRef.current = false;
                oneTapWaitingLoadRef.current = false;
                oneTapWaitingApiRef.current = false;
                oneTapExpectedUrlRef.current = null;
                oneTapNavObservedRef.current = false;
                clearOneTapTimers();
                setIsOneTapSyncing(false);
                setStatusText(t(copy.oneTapLoginRequired));
                logDiag('WARN', 'WEBVIEW', `[${platform}] 一键同步检测到登录页，已暂停等待登录`);
              }
            }
          }}
          onLoadStart={(ev) => {
            const startUrl = ev?.nativeEvent?.url;
            if (startUrl) {
              currentUrlRef.current = startUrl;
              if (
                oneTapWaitingLoadRef.current &&
                oneTapExpectedUrlRef.current &&
                urlsMatchSyncTarget(startUrl, oneTapExpectedUrlRef.current)
              ) {
                oneTapNavObservedRef.current = true;
              }
            }
          }}
          onLoadEnd={(ev) => {
            const loadedUrl = ev?.nativeEvent?.url || currentUrlRef.current;
            if (loadedUrl) {
              currentUrlRef.current = loadedUrl;
            }
            isPageReadyRef.current = true;

            const instanceKey = `${webViewKey}-${effectiveAccountId}`;
            if (loggedProfileKeyRef.current !== instanceKey) {
              loggedProfileKeyRef.current = instanceKey;
              const boundProfile = getLastBoundWebViewProfile();
              const bindErr = getLastWebViewProfileBindError();
              logDiag(
                targetProfileName && boundProfile !== targetProfileName ? 'WARN' : 'INFO',
                'WEBVIEW',
                `[${platform}] WebView Profile 已绑定: ${boundProfile} (expected=${targetProfileName || 'Default'}, accountId=${effectiveAccountId}${bindErr ? `, err=${bindErr}` : ''})`,
              );
              if (
                Platform.OS === 'android' &&
                targetProfileName &&
                boundProfile !== targetProfileName
              ) {
                setStatusText(t(copy.multiProfileUnavailable));
              }
            }

            if (oneTapActiveRef.current && pendingOneTapStartRef.current) {
              pendingOneTapStartRef.current = false;
              if (oneTapTimerRef.current) clearTimeout(oneTapTimerRef.current);
              oneTapTimerRef.current = setTimeout(() => {
                if (!oneTapActiveRef.current) return;
                runOneTapStepRef.current(0);
              }, 250);
              return;
            }

            if (oneTapActiveRef.current && oneTapWaitingLoadRef.current) {
              const expectedUrl = oneTapExpectedUrlRef.current;
              const matchesExpected =
                !expectedUrl ||
                urlsMatchSyncTarget(loadedUrl, expectedUrl) ||
                oneTapNavObservedRef.current;
              if (!matchesExpected) {
                logDiag(
                  'INFO',
                  'WEBVIEW',
                  `[${platform}] 忽略旧页面 onLoadEnd (${loadedUrl || 'unknown'})，继续等待目标页 -> ${expectedUrl}`,
                );
                return;
              }
              oneTapWaitingLoadRef.current = false;
              oneTapNavObservedRef.current = false;
              const stepIdx = oneTapStepIdxRef.current;
              if (oneTapTimerRef.current) clearTimeout(oneTapTimerRef.current);
              oneTapTimerRef.current = setTimeout(() => {
                triggerStepCollectRef.current(stepIdx, 0);
              }, 900);
            }
          }}
          onShouldStartLoadWithRequest={(req) => {
            const allowed = isAllowedSyncUrl(platform, req.url);
            if (!allowed) {
              setStatusText(t(copy.blockedNavigation, req.url));
            }
            return allowed;
          }}
          onMessage={(ev) => void handleWebViewMessage(ev)}
        />
      ) : (
        <ScrollView
          style={styles.manualContainer}
          contentContainerStyle={styles.manualContent}
        >
          <View style={styles.webNoticeCard}>
            <Text style={styles.webNoticeTitle}>
              {Platform.OS === 'web'
                ? t(copy.webPreview)
                : t(copy.jsonTools)}
            </Text>
            <Text style={styles.webNoticeSub}>
              {Platform.OS === 'web'
                ? t(copy.nativeHelp)
                : t(copy.jsonHelp)}
            </Text>
          </View>

          {recentUrls.length > 0 ? (
            <View style={styles.webNoticeCard}>
              <Text style={styles.webNoticeTitle}>{t(copy.recentEndpoints, interceptedCount)}</Text>
              {recentUrls.map((u, idx) => (
                <Text key={`${u}-${idx}`} style={styles.debugUrlText} numberOfLines={1}>
                  · {u}
                </Text>
              ))}
            </View>
          ) : null}

          <View style={styles.catRow}>
            {(['AUTO', 'BUY', 'SELL', 'LEASE', 'WALLET'] as CapturedCategory[]).map(
              (c) => (
                <Pressable
                  key={c}
                  style={[
                    styles.catChip,
                    manualCategory === c && styles.catChipActive,
                  ]}
                  onPress={() => setManualCategory(c)}
                >
                  <Text
                    style={[
                      styles.catChipText,
                      manualCategory === c && styles.catChipTextActive,
                    ]}
                  >
                    {c === 'AUTO'
                      ? t(copy.detect)
                      : c === 'BUY'
                        ? t(copy.purchases)
                        : c === 'SELL'
                          ? t(copy.sales)
                          : c === 'LEASE'
                            ? t(copy.rentals)
                            : t(copy.wallet)}
                  </Text>
                </Pressable>
              ),
            )}
          </View>

          <TextInput
            value={manualJson}
            onChangeText={setManualJson}
            placeholder={t(copy.jsonPlaceholder)}
            placeholderTextColor={COLORS.textMuted}
            multiline
            textAlignVertical="top"
            style={styles.jsonInput}
          />

          <View style={styles.manualBtnRow}>
            <Pressable
              style={styles.sampleBtn}
              onPress={() => setManualJson(SAMPLE_JSON_BY_PLATFORM[platform])}
            >
              <Text style={styles.sampleBtnText}>{t(copy.sampleJson)}</Text>
            </Pressable>
            <Pressable style={styles.parseBtn} onPress={handleParseManualJson}>
              <Text style={styles.parseBtnText}>{t(copy.parseJson)}</Text>
            </Pressable>
          </View>
        </ScrollView>
      )}

      {/* Single-handed minimalist bottom dock */}
      {!showManualMode || isSyncing || totalCaptured > 0 ? (
      <View style={styles.dock}>
        {/* Collapsible single-category manual capture drawer */}
        {!showManualMode && showSingleCapture && !isSyncing ? (
          <View style={styles.drawerCard}>
            <View style={styles.categoryGroup}>
              {CAPTURE_CATEGORIES.map((cat) => {
                const active = selectedCategory === cat;
                return (
                  <Pressable
                    key={cat}
                    style={[styles.catPill, active && styles.catPillActive]}
                    onPress={() => {
                      setSelectedCategory(cat);
                      setStatusText(
                        t(copy.categoryPicked, t(CATEGORY_LABEL[cat])),
                      );
                    }}
                  >
                    <Text
                      style={[
                        styles.catPillText,
                        active && styles.catPillTextActive,
                      ]}
                    >
                      {t(CATEGORY_LABEL[cat])}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <View style={styles.drawerActions}>
              {selectedCategory !== 'WALLET' ? (
                <>
                  <Pressable
                    style={[styles.drawerBtn, styles.drawerBtnPrimary]}
                    onPress={() => handleCollectCurrentPage(true)}
                  >
                    <Ionicons
                      name="layers-outline"
                      size={14}
                      color={COLORS.textPrimary}
                    />
                    <Text style={styles.drawerBtnPrimaryText}>
                      {t(copy.allPages)}
                    </Text>
                  </Pressable>
                  <Pressable
                    style={styles.drawerBtn}
                    onPress={() => handleCollectCurrentPage(false)}
                  >
                    <Ionicons
                      name="scan-outline"
                      size={14}
                      color={COLORS.textSecondary}
                    />
                    <Text style={styles.drawerBtnText}>{t(copy.thisPage)}</Text>
                  </Pressable>
                </>
              ) : (
                <Pressable
                  style={[styles.drawerBtn, styles.drawerBtnPrimary]}
                  onPress={() => handleCollectCurrentPage(false)}
                >
                  <Ionicons
                    name="wallet-outline"
                    size={14}
                    color={COLORS.textPrimary}
                  />
                  <Text style={styles.drawerBtnPrimaryText}>
                    {t(copy.collectWallet)}
                  </Text>
                </Pressable>
              )}
            </View>
          </View>
        ) : null}

        {/* Minimal borderless browser controls + manual drawer toggle */}
        {!showManualMode ? (
          <View style={styles.dockNavRow}>
            <View style={styles.dockIcons}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t(copy.back)}
                hitSlop={8}
                style={({ pressed }) => [
                  styles.iconActionBtn,
                  pressed && styles.pressedFade,
                ]}
                onPress={() => webViewRef.current?.goBack?.()}
              >
                <Ionicons
                  name="arrow-back"
                  size={18}
                  color={COLORS.textSecondary}
                />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t(copy.forward)}
                hitSlop={8}
                style={({ pressed }) => [
                  styles.iconActionBtn,
                  pressed && styles.pressedFade,
                ]}
                onPress={() => webViewRef.current?.goForward?.()}
              >
                <Ionicons
                  name="arrow-forward"
                  size={18}
                  color={COLORS.textSecondary}
                />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t(copy.reload)}
                hitSlop={8}
                style={({ pressed }) => [
                  styles.iconActionBtn,
                  pressed && styles.pressedFade,
                ]}
                onPress={() => webViewRef.current?.reload?.()}
              >
                <Ionicons
                  name="refresh"
                  size={18}
                  color={COLORS.textSecondary}
                />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t(copy.home)}
                hitSlop={8}
                style={({ pressed }) => [
                  styles.iconActionBtn,
                  pressed && styles.pressedFade,
                ]}
                onPress={handleGoHome}
              >
                <Ionicons
                  name="home-outline"
                  size={18}
                  color={COLORS.textSecondary}
                />
              </Pressable>
            </View>

            {!isSyncing ? (
              <Pressable
                style={[
                  styles.manualTogglePill,
                  showSingleCapture && styles.manualTogglePillActive,
                ]}
                onPress={() => setShowSingleCapture((v) => !v)}
              >
                <Text
                  style={[
                    styles.manualToggleText,
                    showSingleCapture && styles.manualToggleTextActive,
                  ]}
                >
                  {t(copy.singleCapture)}
                </Text>
                <Ionicons
                  name={showSingleCapture ? 'chevron-down' : 'chevron-up'}
                  size={13}
                  color={
                    showSingleCapture ? COLORS.textPrimary : COLORS.textMuted
                  }
                />
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {/* Smart single-CTA primary area */}
        {isSyncing ? (
          <View style={styles.syncingRow}>
            <Text style={styles.syncingCounter} numberOfLines={1}>
              {totalCaptured > 0
                ? `${t(copy.purchaseCount, buyList.length)} · ${t(copy.saleCount, sellList.length)} · ${t(copy.rentalCount, rentalList.length)}${walletTotalCents !== null ? ` · ${formatCents(walletTotalCents)}` : ''}`
                : t(copy.observedCount, interceptedCount)}
            </Text>
            <Pressable style={styles.stopBtn} onPress={handleStopAutoPaginate}>
              <Ionicons name="stop-circle-outline" size={14} color="#FFFFFF" />
              <Text style={styles.stopBtnText}>{t(copy.stopShort)}</Text>
            </Pressable>
          </View>
        ) : totalCaptured > 0 ? (
          <View style={styles.capturedWrap}>
            <View style={styles.counterRow}>
              <Text
                style={[
                  styles.counterItem,
                  buyList.length > 0 && styles.counterItemActive,
                ]}
              >
                {t(copy.purchaseCount, buyList.length)}
              </Text>
              <Text style={styles.counterDot}>·</Text>
              <Text
                style={[
                  styles.counterItem,
                  sellList.length > 0 && styles.counterItemActive,
                ]}
              >
                {t(copy.saleCount, sellList.length)}
              </Text>
              <Text style={styles.counterDot}>·</Text>
              <Text
                style={[
                  styles.counterItem,
                  rentalList.length > 0 && styles.counterItemActive,
                ]}
              >
                {t(copy.rentalCount, rentalList.length)}
              </Text>
              <Text style={styles.counterDot}>·</Text>
              <Text
                style={[
                  styles.counterItem,
                  walletTotalCents !== null && styles.counterItemActive,
                ]}
              >
                {t(copy.balancePrefix)}
                {walletTotalCents !== null
                  ? formatCents(walletTotalCents)
                  : t(copy.noBalance)}
              </Text>
            </View>
            <View style={styles.ctaRow}>
              {!showManualMode ? (
                <Pressable
                  style={styles.resyncBtn}
                  onPress={handleStartOneTapSync}
                >
                  <Ionicons
                    name="flash-outline"
                    size={14}
                    color={COLORS.textPrimary}
                  />
                  <Text style={styles.resyncBtnText}>{t(copy.resync)}</Text>
                </Pressable>
              ) : null}
              <Pressable
                style={[styles.commitBtn, { flex: 1 }]}
                onPress={handleCommitToLedger}
              >
                <Text style={styles.commitBtnText}>
                  {t(copy.saveToLedger, `(${totalCaptured})`)}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : !showManualMode ? (
          <Pressable
            style={({ pressed }) => [
              styles.primarySyncBtn,
              pressed && styles.pressedFade,
            ]}
            onPress={handleStartOneTapSync}
          >
            <Ionicons name="flash" size={15} color={COLORS.accentText} />
            <Text style={styles.primarySyncBtnText}>{t(copy.oneTapSync)}</Text>
          </Pressable>
        ) : null}
      </View>
      ) : null}

      {/* Overflow tools bottom sheet */}
      <Modal
        visible={moreMenuOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setMoreMenuOpen(false)}
      >
        <View style={styles.sheetBackdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setMoreMenuOpen(false)}
          />
          <View style={styles.sheetCard}>
            <Text style={styles.sheetTitle}>{t(copy.moreActions)}</Text>
            <View style={styles.sheetList}>
              <Pressable
                style={({ pressed }) => [
                  styles.sheetRow,
                  pressed && styles.sheetRowPressed,
                ]}
                onPress={() => {
                  setMoreMenuOpen(false);
                  handleGoHome();
                }}
              >
                <View style={styles.sheetIconBadge}>
                  <Ionicons
                    name="home-outline"
                    size={16}
                    color={COLORS.textSecondary}
                  />
                </View>
                <Text style={styles.sheetRowText}>{t(copy.backToHome)}</Text>
              </Pressable>
              <View style={styles.sheetDivider} />
              <Pressable
                style={({ pressed }) => [
                  styles.sheetRow,
                  pressed && styles.sheetRowPressed,
                ]}
                onPress={() => {
                  setMoreMenuOpen(false);
                  setShowManualMode(false);
                  setShowSingleCapture((v) => !v);
                }}
              >
                <View style={styles.sheetIconBadge}>
                  <Ionicons
                    name="options-outline"
                    size={16}
                    color={COLORS.textSecondary}
                  />
                </View>
                <Text style={styles.sheetRowText}>{t(copy.singleCapture)}</Text>
              </Pressable>
              <View style={styles.sheetDivider} />
              <Pressable
                style={({ pressed }) => [
                  styles.sheetRow,
                  pressed && styles.sheetRowPressed,
                ]}
                onPress={() => {
                  setMoreMenuOpen(false);
                  if (isOneTapSyncing || isAutoPaginating) {
                    handleStopAutoPaginate();
                  }
                  setShowManualMode((v) => !v);
                }}
              >
                <View style={styles.sheetIconBadge}>
                  <Ionicons
                    name="code-slash-outline"
                    size={16}
                    color={COLORS.textSecondary}
                  />
                </View>
                <Text style={styles.sheetRowText}>
                  {showManualMode ? t(copy.switchWeb) : t(copy.openJsonMode)}
                </Text>
                {interceptedCount > 0 && !showManualMode ? (
                  <Text style={styles.sheetRowBadge}>
                    {t(copy.observedCount, interceptedCount)}
                  </Text>
                ) : null}
              </Pressable>
              <View style={styles.sheetDivider} />
              <Pressable
                style={({ pressed }) => [
                  styles.sheetRow,
                  pressed && styles.sheetRowPressed,
                ]}
                onPress={() => {
                  setMoreMenuOpen(false);
                  router.push('/logs');
                }}
              >
                <View style={styles.sheetIconBadge}>
                  <Ionicons
                    name="terminal-outline"
                    size={16}
                    color={COLORS.textSecondary}
                  />
                </View>
                <Text style={styles.sheetRowText}>{t(copy.openLogs)}</Text>
              </Pressable>
            </View>
            <View style={styles.sheetFooter}>
              <Ionicons
                name="shield-checkmark"
                size={13}
                color={COLORS.green}
              />
              <Text style={styles.sheetFooterText}>{t(copy.subtitle)}</Text>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const createStyles = (COLORS: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  headerTitleWrap: {
    alignItems: 'flex-start',
    gap: 1,
  },
  headerTitleText: {
    color: COLORS.textPrimary,
    fontSize: 15,
    fontWeight: '700',
  },
  headerSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  headerSubText: {
    color: COLORS.textMuted,
    fontSize: 11,
    fontWeight: '500',
  },
  headerRightRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginRight: 4,
  },
  headerPillBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  headerPillText: {
    color: COLORS.textPrimary,
    fontSize: 11.5,
    fontWeight: '600',
  },
  headerIconBtn: {
    padding: 4,
  },
  statusStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: COLORS.surface,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.border,
  },
  statusStripText: {
    flex: 1,
    color: COLORS.textSecondary,
    fontSize: 11.5,
    lineHeight: 16,
  },
  webview: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  manualContainer: {
    flex: 1,
  },
  manualContent: {
    padding: SPACING.lg,
    gap: SPACING.md,
  },
  webNoticeCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    padding: SPACING.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    gap: 4,
  },
  webNoticeTitle: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '700',
  },
  webNoticeSub: {
    color: COLORS.textSecondary,
    fontSize: 12,
    lineHeight: 18,
  },
  debugUrlText: {
    color: COLORS.textMuted,
    fontSize: 11,
  },
  catRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  catChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceSoft,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  catChipActive: {
    backgroundColor: COLORS.accentSoft,
    borderColor: COLORS.accent,
  },
  catChipText: {
    color: COLORS.textSecondary,
    fontSize: 12,
  },
  catChipTextActive: {
    color: COLORS.accent,
    fontWeight: '700',
  },
  jsonInput: {
    minHeight: 180,
    backgroundColor: COLORS.surfaceSoft,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    padding: SPACING.md,
    color: COLORS.textPrimary,
    fontSize: 12,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  manualBtnRow: {
    flexDirection: 'row',
    gap: SPACING.md,
  },
  sampleBtn: {
    flex: 1,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.borderActive,
    borderRadius: RADIUS.md,
    paddingVertical: 11,
    alignItems: 'center',
  },
  sampleBtnText: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '600',
  },
  parseBtn: {
    flex: 1,
    backgroundColor: COLORS.accent,
    borderRadius: RADIUS.md,
    paddingVertical: 11,
    alignItems: 'center',
  },
  parseBtnText: {
    color: COLORS.accentText,
    fontSize: 13,
    fontWeight: '700',
  },
  dock: {
    backgroundColor: COLORS.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.border,
    paddingHorizontal: SPACING.md,
    paddingTop: 8,
    paddingBottom: 12,
    gap: 8,
  },
  drawerCard: {
    backgroundColor: COLORS.surfaceSoft,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 8,
    gap: 8,
  },
  categoryGroup: {
    flexDirection: 'row',
    gap: 6,
  },
  catPill: {
    flex: 1,
    paddingVertical: 6,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
  },
  catPillActive: {
    backgroundColor: COLORS.accentSoft,
    borderColor: COLORS.accent,
  },
  catPillText: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  catPillTextActive: {
    color: COLORS.accent,
    fontWeight: '700',
  },
  drawerActions: {
    flexDirection: 'row',
    gap: 8,
  },
  drawerBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 8,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  drawerBtnPrimary: {
    borderColor: COLORS.borderActive,
  },
  drawerBtnText: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  drawerBtnPrimaryText: {
    color: COLORS.textPrimary,
    fontSize: 12,
    fontWeight: '600',
  },
  dockNavRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 30,
  },
  dockIcons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 18,
    paddingLeft: 4,
  },
  iconActionBtn: {
    padding: 4,
  },
  pressedFade: {
    opacity: 0.65,
  },
  manualTogglePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  manualTogglePillActive: {
    borderColor: COLORS.borderActive,
  },
  manualToggleText: {
    color: COLORS.textSecondary,
    fontSize: 11.5,
    fontWeight: '600',
  },
  manualToggleTextActive: {
    color: COLORS.textPrimary,
  },
  primarySyncBtn: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: COLORS.accent,
    borderRadius: RADIUS.md,
  },
  primarySyncBtnText: {
    color: COLORS.accentText,
    fontSize: 14,
    fontWeight: '700',
  },
  syncingRow: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 12,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceSoft,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  syncingCounter: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: 12.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  stopBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.red,
  },
  stopBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  capturedWrap: {
    gap: 8,
  },
  counterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  counterItem: {
    color: COLORS.textMuted,
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
  counterItemActive: {
    color: COLORS.textPrimary,
    fontWeight: '600',
  },
  counterDot: {
    color: COLORS.textMuted,
    fontSize: 11.5,
  },
  ctaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  resyncBtn: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 14,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  resyncBtnText: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '600',
  },
  commitBtn: {
    height: 44,
    backgroundColor: COLORS.green,
    borderRadius: RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  commitBtnText: {
    color: isDark ? '#052E16' : COLORS.onColorText,
    fontSize: 14,
    fontWeight: '700',
  },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: COLORS.overlay,
    justifyContent: 'flex-end',
    padding: SPACING.md,
  },
  sheetCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.lg,
    gap: 12,
  },
  sheetTitle: {
    color: COLORS.textPrimary,
    fontSize: 14,
    fontWeight: '700',
  },
  sheetList: {
    backgroundColor: COLORS.surfaceSoft,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    overflow: 'hidden',
  },
  sheetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  sheetRowPressed: {
    backgroundColor: COLORS.surfaceElevated,
  },
  sheetIconBadge: {
    width: 28,
    height: 28,
    borderRadius: 7,
    backgroundColor: isDark
      ? 'rgba(161, 161, 170, 0.12)'
      : 'rgba(9, 9, 11, 0.06)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetRowText: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: 13.5,
    fontWeight: '500',
  },
  sheetRowBadge: {
    color: COLORS.textMuted,
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
  sheetDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.border,
    marginLeft: 52,
  },
  sheetFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingTop: 2,
  },
  sheetFooterText: {
    color: COLORS.textMuted,
    fontSize: 11,
  },
});
