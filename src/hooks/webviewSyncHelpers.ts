import type React from 'react';
import { Platform } from 'react-native';
import type {
  ExplicitCaptureCategory,
  WebViewSyncPlatform,
} from '@/adapters/platforms/webviewBridge';
import type {
  UnifiedRentalOrderDTO,
  UnifiedTradeOrderDTO,
  WalletBalanceDTO,
} from '@/adapters/platforms/types';
import { isStaleRentalSnapshot } from '@/engine/rentalSync';
import type { Message } from '@/i18n/language';
import { webSyncMessages as copy } from '@/i18n/messages/webSync';

export interface NativeWebViewHandle {
  injectJavaScript: (script: string) => void;
  goBack?: () => void;
  goForward?: () => void;
  reload?: () => void;
}

export interface NativeWebViewProps {
  ref?: React.Ref<NativeWebViewHandle>;
  source: { uri: string };
  style?: object;
  sharedCookiesEnabled?: boolean;
  thirdPartyCookiesEnabled?: boolean;
  domStorageEnabled?: boolean;
  javaScriptEnabled?: boolean;
  injectedJavaScript?: string;
  injectedJavaScriptBeforeContentLoaded?: string;
  onNavigationStateChange?: (navState: {
    url?: string;
    title?: string;
    canGoBack?: boolean;
    loading?: boolean;
  }) => void;
  onLoadStart?: (event: { nativeEvent?: { url?: string } }) => void;
  onLoadEnd?: (event: { nativeEvent?: { url?: string } }) => void;
  onShouldStartLoadWithRequest?: (req: { url: string }) => boolean;
  onMessage?: (event: { nativeEvent: { data: string } }) => void;
}

export function getNativeWebViewComponent(): React.ComponentType<NativeWebViewProps> | null {
  if (Platform.OS === 'web') return null;
  try {
    // Lazy require avoids importing native-only WebView module on Expo Web
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('react-native-webview') as {
      WebView?: React.ComponentType<NativeWebViewProps>;
      default?: React.ComponentType<NativeWebViewProps>;
    };
    return mod.WebView ?? mod.default ?? null;
  } catch {
    return null;
  }
}

export const CAPTURE_CATEGORIES: ExplicitCaptureCategory[] = [
  'BUY',
  'SELL',
  'LEASE',
  'WALLET',
];

export const CATEGORY_LABEL: Record<ExplicitCaptureCategory, Message> = {
  BUY: copy.purchases,
  SELL: copy.sales,
  LEASE: copy.rentals,
  WALLET: copy.wallet,
};

export const SAMPLE_BUFF_BUY_JSON = JSON.stringify(
  {
    code: 'OK',
    data: {
      items: [
        {
          id: 'BUFF-DEMO-BUY-001',
          goods_id: 38220,
          price: '485.00',
          state: 'SUCCESS',
          transact_time: Math.floor(Date.now() / 1000) - 86400 * 12,
          asset_info: {
            paintwear: '0.1684219034',
            info: { paintseed: 512 },
          },
        },
      ],
      goods_infos: {
        '38220': {
          market_hash_name: 'AK-47 | Redline (Field-Tested)',
          name: 'AK-47 | 红线 (久经沙场)',
        },
      },
    },
  },
  null,
  2,
);

export const SAMPLE_UUYP_LEASE_JSON = JSON.stringify(
  {
    code: 0,
    data: {
      list: [
        {
          orderNo: 'UU-DEMO-LEASE-001',
          templateId: 10942,
          marketHashName: 'AK-47 | Redline (Field-Tested)',
          commodityName: 'AK-47 | 红线 (久经沙场)',
          abrade: '0.1684219034',
          paintSeed: 512,
          leaseDays: 8,
          dailyRent: '2.10',
          deposit: '520.00',
          statusName: '租赁中',
          startTime: Math.floor(Date.now() / 1000) - 86400 * 2,
        },
      ],
    },
  },
  null,
  2,
);

export const SAMPLE_C5_BUY_JSON = JSON.stringify(
  {
    success: true,
    data: {
      list: [
        {
          orderId: 'C5-DEMO-BUY-001',
          itemId: 55102,
          marketHashName: 'AWP | Asiimov (Field-Tested)',
          itemName: 'AWP | 二西莫夫 (久经沙场)',
          wear: '0.2641098231',
          paintSeed: 304,
          price: '805.00',
          statusName: '交易完成',
          finishTime: Math.floor(Date.now() / 1000) - 86400 * 10,
        },
      ],
    },
  },
  null,
  2,
);

export const SAMPLE_ECO_BUY_JSON = JSON.stringify(
  {
    ResultCode: 0,
    ResultData: {
      List: [
        {
          OrderNum: 'ECO-DEMO-BUY-001',
          GoodsId: 88210,
          HashName: 'USP-S | Printstream (Minimal Wear)',
          GoodsName: 'USP 消音版 | 印花集 (略有磨损)',
          PaintWear: '0.0923415678',
          PaintSeed: 128,
          OrderAmount: '472.00',
          OrderStateName: '已完成',
          FinishTime: Math.floor(Date.now() / 1000) - 86400 * 9,
        },
      ],
    },
  },
  null,
  2,
);

export const SAMPLE_JSON_BY_PLATFORM: Record<WebViewSyncPlatform, string> = {
  BUFF: SAMPLE_BUFF_BUY_JSON,
  UUYP: SAMPLE_UUYP_LEASE_JSON,
  C5: SAMPLE_C5_BUY_JSON,
  ECO: SAMPLE_ECO_BUY_JSON,
};

export function normalizePlatformParam(raw?: string): WebViewSyncPlatform {
  const up = raw?.toUpperCase();
  if (up === 'UUYP' || up === 'C5' || up === 'ECO') return up;
  return 'BUFF';
}

export interface WebViewSyncChunk {
  buyOrders: UnifiedTradeOrderDTO[];
  sellOrders: UnifiedTradeOrderDTO[];
  rentalOrders: UnifiedRentalOrderDTO[];
  wallet: WalletBalanceDTO | null;
}

export interface WebViewSyncBufferState {
  buyMap: Record<string, UnifiedTradeOrderDTO>;
  sellMap: Record<string, UnifiedTradeOrderDTO>;
  rentalMap: Record<string, UnifiedRentalOrderDTO>;
  wallet: WalletBalanceDTO | null;
}

export function mergeSyncChunkIntoMaps(
  current: WebViewSyncBufferState,
  chunk: WebViewSyncChunk,
): {
  added: number;
  nextBuy: Record<string, UnifiedTradeOrderDTO> | null;
  nextSell: Record<string, UnifiedTradeOrderDTO> | null;
  nextRental: Record<string, UnifiedRentalOrderDTO> | null;
  nextWallet: WalletBalanceDTO | null;
} {
  let added = 0;
  let nextBuy: Record<string, UnifiedTradeOrderDTO> | null = null;
  let nextSell: Record<string, UnifiedTradeOrderDTO> | null = null;
  let nextRental: Record<string, UnifiedRentalOrderDTO> | null = null;
  let nextWallet: WalletBalanceDTO | null = null;

  if (chunk.buyOrders.length > 0) {
    let buyCopy: Record<string, UnifiedTradeOrderDTO> | null = null;
    for (const o of chunk.buyOrders) {
      const prev = (buyCopy ?? current.buyMap)[o.externalOrderId];
      if (!prev) {
        if (!buyCopy) buyCopy = { ...current.buyMap };
        buyCopy[o.externalOrderId] = o;
        added += 1;
      } else if (
        prev.netAmountCents !== o.netAmountCents ||
        prev.tradeTime !== o.tradeTime ||
        prev.paintWearRaw !== o.paintWearRaw
      ) {
        if (!buyCopy) buyCopy = { ...current.buyMap };
        buyCopy[o.externalOrderId] = o;
      }
    }
    nextBuy = buyCopy;
  }
  if (chunk.sellOrders.length > 0) {
    let sellCopy: Record<string, UnifiedTradeOrderDTO> | null = null;
    for (const o of chunk.sellOrders) {
      const prev = (sellCopy ?? current.sellMap)[o.externalOrderId];
      if (!prev) {
        if (!sellCopy) sellCopy = { ...current.sellMap };
        sellCopy[o.externalOrderId] = o;
        added += 1;
      } else if (
        prev.netAmountCents !== o.netAmountCents ||
        prev.tradeTime !== o.tradeTime ||
        prev.paintWearRaw !== o.paintWearRaw
      ) {
        if (!sellCopy) sellCopy = { ...current.sellMap };
        sellCopy[o.externalOrderId] = o;
      }
    }
    nextSell = sellCopy;
  }
  if (chunk.rentalOrders.length > 0) {
    let rentalCopy: Record<string, UnifiedRentalOrderDTO> | null = null;
    for (const r of chunk.rentalOrders) {
      const existing = (rentalCopy ?? current.rentalMap)[r.externalLeaseId];
      if (!existing || !isStaleRentalSnapshot(r, existing)) {
        if (!rentalCopy) rentalCopy = { ...current.rentalMap };
        rentalCopy[r.externalLeaseId] = r;
        if (!existing) added += 1;
      }
    }
    nextRental = rentalCopy;
  }
  if (chunk.wallet) {
    const prev = current.wallet;
    if (!prev || prev.fetchedAt <= chunk.wallet.fetchedAt) {
      nextWallet = chunk.wallet;
      if (!prev) added += 1;
    }
  }

  return { added, nextBuy, nextSell, nextRental, nextWallet };
}
