import {
  BUFF_WHITELIST_DOMAINS,
  isRejectedBuffTradePayload,
  parseBuffBuyHistory,
  parseBuffSellHistory,
  parseBuffWallet,
} from '@/adapters/platforms/buff';
import {
  C5_WHITELIST_DOMAINS,
  isRejectedC5TradePayload,
  parseC5BuyOrders,
  parseC5LeaseOrders,
  parseC5SellOrders,
  parseC5Wallet,
} from '@/adapters/platforms/c5';
import {
  ECO_WHITELIST_DOMAINS,
  EcoPreviewAssetTrait,
  extractEcoPreviewAssetMap,
  isRejectedEcoTradePayload,
  parseEcoBuyOrders,
  parseEcoLeaseOrders,
  parseEcoSellOrders,
  parseEcoWallet,
} from '@/adapters/platforms/eco';
import {
  CapturedHttpResponse,
  ExplicitCaptureCategory,
  PlatformNativeFetchOptions,
  PlatformSyncStep,
  UnifiedRentalOrderDTO,
  UnifiedTradeOrderDTO,
  WalletBalanceDTO,
  WebViewSessionAuth,
} from '@/adapters/platforms/types';
import {
  fetchUuypOrdersNatively,
  isRejectedUuypTradePayload,
  parseUuypLeaseOrders,
  parseUuypTradeOrders,
  parseUuypWallet,
  UUYP_WHITELIST_DOMAINS,
} from '@/adapters/platforms/uuyp';
import { isStaleRentalSnapshot } from '@/engine/rentalSync';
import { TradingPlatformCode } from '@/types/domain';

export interface PlatformWebViewSpec {
  platform: TradingPlatformCode;
  whitelistDomains: readonly string[];
  homeUrl: string;
  defaultCategory: ExplicitCaptureCategory;
  /** Ordered steps executed by "Sync All". */
  syncSteps: readonly PlatformSyncStep[];
  /** Optional same-origin APIs fetched directly inside WebView on page capture (e.g. SSR fallback). */
  directSameOriginApi?: Partial<Record<ExplicitCaptureCategory, string>>;
  /** When true, collector extracts Authorization / localStorage JWT + cookies for native fetch. */
  captureSessionAuth?: boolean;
  /** Optional CORS-free native fetcher using captured WebView session auth. */
  fetchOrdersNatively?: (
    category: ExplicitCaptureCategory,
    auth: WebViewSessionAuth,
    fetchImpl?: typeof fetch,
    options?: PlatformNativeFetchOptions,
  ) => Promise<CapturedHttpResponse[]>;
  /** Pagination parameter defaults when a captured request lacks an explicit page parameter. */
  paginationDefaults?: {
    queryParam?: string;
    jsonBodyKey?: string;
  };
  /** Classifies a captured response URL into a category when manual category is AUTO. */
  detectUrlCategory?: (lowerUrl: string) => ExplicitCaptureCategory | null;
  /** Returns true when a captured response URL must be excluded for the given category. */
  shouldExcludeResponse?: (
    category: ExplicitCaptureCategory,
    url?: string,
  ) => boolean;
  /** Returns true when a 200 JSON payload confirms an empty order list for the exact history endpoint. */
  isConfirmedEmptyResponse?: (
    category: ExplicitCaptureCategory,
    lowerUrl: string,
    payload: Record<string, unknown>,
  ) => boolean;
  /** Optional batch-level lease parser that cross-references multiple buffered responses. */
  parseLeaseBatch?: (responses: readonly CapturedHttpResponse[]) => {
    rentalOrders: UnifiedRentalOrderDTO[];
    matchedUrls: string[];
  };
  isRejectedTradePayload: (rawPayloadJson: string | null) => boolean;
  parseBuyOrders: (rawJson: unknown) => UnifiedTradeOrderDTO[];
  parseSellOrders: (rawJson: unknown) => UnifiedTradeOrderDTO[];
  parseLeaseOrders?: (rawJson: unknown) => UnifiedRentalOrderDTO[];
  parseWallet: (rawJson: unknown) => WalletBalanceDTO | null;
}

const isC5LesseeUrl = (rawUrl?: string): boolean => {
  if (!rawUrl) return false;
  const low = rawUrl.toLowerCase();
  return (
    /[?&]renttype=1(?:&|$)/i.test(low) ||
    low.includes('/rent/lessee/settle')
  );
};

function parseEcoLeaseBatch(responses: readonly CapturedHttpResponse[]): {
  rentalOrders: UnifiedRentalOrderDTO[];
  matchedUrls: string[];
} {
  let previewMap: Record<string, EcoPreviewAssetTrait> = {};
  for (const r of responses) {
    if ((r.url ?? '').toLowerCase().includes('querypreviewassets')) {
      previewMap = { ...previewMap, ...extractEcoPreviewAssetMap(r.payload) };
    }
  }

  const rentalMap = new Map<string, UnifiedRentalOrderDTO>();
  const matchedUrls: string[] = [];
  for (let i = responses.length - 1; i >= 0; i--) {
    const entry = responses[i];
    if (!entry || entry.payload === undefined || entry.payload === null) continue;
    const leases = parseEcoLeaseOrders(entry.payload, previewMap);
    if (leases.length === 0) continue;
    for (const r of leases) {
      const prev = rentalMap.get(r.externalLeaseId);
      if (!prev || (isStaleRentalSnapshot(prev, r) && !isStaleRentalSnapshot(r, prev))) {
        rentalMap.set(r.externalLeaseId, r);
      }
    }
    if (entry.url) matchedUrls.push(entry.url);
  }
  return { rentalOrders: Array.from(rentalMap.values()), matchedUrls };
}

export const PLATFORM_REGISTRY: Record<TradingPlatformCode, PlatformWebViewSpec> = {
  BUFF: {
    platform: 'BUFF',
    whitelistDomains: BUFF_WHITELIST_DOMAINS,
    homeUrl: 'https://buff.163.com/',
    defaultCategory: 'BUY',
    syncSteps: [
      {
        category: 'BUY',
        url: 'https://buff.163.com/market/buy_order/history?game=csgo',
        autoPaginate: true,
      },
      {
        category: 'SELL',
        url: 'https://buff.163.com/market/sell_order/history?game=csgo',
        autoPaginate: true,
      },
      {
        category: 'WALLET',
        url: 'https://buff.163.com/user-center/asset/withdraw/',
        autoPaginate: false,
      },
    ],
    directSameOriginApi: {
      BUY: '/api/market/buy_order/history?game=csgo&page_size=20&page_num=1',
      SELL: '/api/market/sell_order/history?game=csgo&page_size=20&page_num=1',
      WALLET: '/api/asset/get_brief_asset',
    },
    paginationDefaults: {
      queryParam: 'page_num',
      jsonBodyKey: 'page',
    },
    detectUrlCategory: (low) => {
      if (low.includes('get_brief_asset') || low.includes('user/info')) return 'WALLET';
      if (low.includes('sell_order')) return 'SELL';
      if (low.includes('buy_order')) return 'BUY';
      return null;
    },
    isConfirmedEmptyResponse: (category, lowUrl, p) => {
      const urlOk =
        (category === 'BUY' && lowUrl.includes('/market/buy_order/history')) ||
        (category === 'SELL' && lowUrl.includes('/market/sell_order/history'));
      if (!urlOk || String(p.code ?? '').toUpperCase() !== 'OK') return false;
      const d = p.data as Record<string, unknown> | undefined;
      return Boolean(d && Array.isArray(d.items) && d.items.length === 0);
    },
    isRejectedTradePayload: isRejectedBuffTradePayload,
    parseBuyOrders: parseBuffBuyHistory,
    parseSellOrders: parseBuffSellHistory,
    parseWallet: parseBuffWallet,
  },
  UUYP: {
    platform: 'UUYP',
    whitelistDomains: UUYP_WHITELIST_DOMAINS,
    homeUrl: 'https://www.youpin898.com/',
    defaultCategory: 'LEASE',
    syncSteps: [
      {
        category: 'BUY',
        url: 'https://www.youpin898.com/',
        autoPaginate: true,
        skipNavigation: true,
      },
      {
        category: 'SELL',
        url: 'https://www.youpin898.com/',
        autoPaginate: true,
        skipNavigation: true,
      },
      {
        category: 'LEASE',
        url: 'https://www.youpin898.com/',
        autoPaginate: true,
        skipNavigation: true,
      },
      {
        category: 'WALLET',
        url: 'https://www.youpin898.com/mine?menu=wallet',
        autoPaginate: false,
      },
    ],
    captureSessionAuth: true,
    fetchOrdersNatively: fetchUuypOrdersNatively,
    detectUrlCategory: (low) => {
      if (low.includes('wallet') || low.includes('getuserinfo')) return 'WALLET';
      if (low.includes('lease') || low.includes('rent')) return 'LEASE';
      if (low.includes('sell')) return 'SELL';
      if (low.includes('buy') || low.includes('purchase')) return 'BUY';
      return null;
    },
    isConfirmedEmptyResponse: (category, lowUrl, p) => {
      const urlOk =
        (category === 'BUY' && lowUrl.includes('/buy/list')) ||
        (category === 'SELL' && lowUrl.includes('/sell/list')) ||
        (category === 'LEASE' && lowUrl.includes('/lease/out/list'));
      if (!urlOk || (p.code !== 0 && p.Code !== 0)) return false;
      const d = (p.data ?? p.Data) as Record<string, unknown> | undefined;
      if (!d || typeof d !== 'object') return false;
      return (
        (Array.isArray(d.orderDataList) && d.orderDataList.length === 0) ||
        (Array.isArray(d.orderList) && d.orderList.length === 0)
      );
    },
    isRejectedTradePayload: isRejectedUuypTradePayload,
    parseBuyOrders: (raw) => parseUuypTradeOrders(raw, 'BUY'),
    parseSellOrders: (raw) => parseUuypTradeOrders(raw, 'SELL'),
    parseLeaseOrders: parseUuypLeaseOrders,
    parseWallet: parseUuypWallet,
  },
  C5: {
    platform: 'C5',
    whitelistDomains: C5_WHITELIST_DOMAINS,
    homeUrl: 'https://www.c5game.com/',
    defaultCategory: 'BUY',
    syncSteps: [
      {
        category: 'BUY',
        url: 'https://www.c5game.com/user/order/buy',
        autoPaginate: true,
      },
      {
        category: 'SELL',
        url: 'https://www.c5game.com/user/sell?actag=2',
        autoPaginate: true,
      },
      {
        category: 'LEASE',
        url: 'https://www.c5game.com/user/rent?actag=2',
        autoPaginate: true,
      },
      {
        category: 'WALLET',
        url: 'https://www.c5game.com/user/user/',
        autoPaginate: false,
      },
    ],
    detectUrlCategory: (low) => {
      if (low.includes('wallet') || low.includes('balance')) return 'WALLET';
      if (low.includes('lease') || low.includes('rent')) return 'LEASE';
      if (low.includes('sell')) return 'SELL';
      if (low.includes('buy')) return 'BUY';
      return null;
    },
    shouldExcludeResponse: (category, url) =>
      category === 'LEASE' && isC5LesseeUrl(url),
    isConfirmedEmptyResponse: (category, lowUrl, p) => {
      const urlOk =
        (category === 'BUY' && lowUrl.includes('/purchase/orders/list')) ||
        (category === 'SELL' && lowUrl.includes('/sell/orders/list')) ||
        (category === 'LEASE' &&
          lowUrl.includes('/lessee/v1/list') &&
          /[?&]renttype=2(?:&|$)/i.test(lowUrl));
      if (!urlOk || p.success !== true) return false;
      const d = p.data as Record<string, unknown> | undefined;
      if (!d || typeof d !== 'object') return false;
      return (
        (Array.isArray(d.list) && d.list.length === 0) ||
        (Array.isArray(d.items) && d.items.length === 0) ||
        (Array.isArray(d.records) && d.records.length === 0)
      );
    },
    isRejectedTradePayload: isRejectedC5TradePayload,
    parseBuyOrders: parseC5BuyOrders,
    parseSellOrders: parseC5SellOrders,
    parseLeaseOrders: parseC5LeaseOrders,
    parseWallet: parseC5Wallet,
  },
  ECO: {
    platform: 'ECO',
    whitelistDomains: ECO_WHITELIST_DOMAINS,
    homeUrl: 'https://www.ecosteam.cn/',
    defaultCategory: 'BUY',
    syncSteps: [
      {
        category: 'BUY',
        url: 'https://www.ecosteam.cn/html/person/buyorder.html',
        autoPaginate: true,
      },
      {
        category: 'SELL',
        url: 'https://www.ecosteam.cn/html/person/sellorder.html',
        autoPaginate: true,
      },
      {
        category: 'LEASE',
        url: 'https://www.ecosteam.cn/html/person/rentrecordlist.html',
        autoPaginate: true,
      },
      {
        category: 'WALLET',
        url: 'https://www.ecosteam.cn/html/person/person.html',
        autoPaginate: false,
      },
    ],
    paginationDefaults: {
      queryParam: 'page',
      jsonBodyKey: 'PageIndex',
    },
    detectUrlCategory: (low) => {
      if (low.includes('wallet') || low.includes('balance')) return 'WALLET';
      if (low.includes('lease') || low.includes('rent')) return 'LEASE';
      if (low.includes('sell')) return 'SELL';
      if (low.includes('buy')) return 'BUY';
      return null;
    },
    isConfirmedEmptyResponse: (category, lowUrl, p) => {
      const urlOk =
        ((category === 'BUY' || category === 'SELL') &&
          lowUrl.includes('/order/getmyorderslist')) ||
        (category === 'LEASE' && lowUrl.includes('/rent/queryorders'));
      const codeVal = p.ResultCode ?? p.Code ?? p.code;
      const nestedStatus = (p.StatusData as Record<string, unknown> | undefined)
        ?.ResultCode;
      if (
        !urlOk ||
        (codeVal !== 0 &&
          codeVal !== '0' &&
          nestedStatus !== 0 &&
          nestedStatus !== '0')
      ) {
        return false;
      }
      const rootData = (p.StatusData ?? p) as Record<string, unknown>;
      const d = (rootData.ResultData ?? rootData.Data ?? rootData.data) as
        | Record<string, unknown>
        | undefined;
      if (!d || typeof d !== 'object') return false;
      return (
        (Array.isArray(d.List) && d.List.length === 0) ||
        (Array.isArray(d.PageResult) && d.PageResult.length === 0) ||
        (Array.isArray(d.list) && d.list.length === 0)
      );
    },
    parseLeaseBatch: parseEcoLeaseBatch,
    isRejectedTradePayload: isRejectedEcoTradePayload,
    parseBuyOrders: parseEcoBuyOrders,
    parseSellOrders: parseEcoSellOrders,
    parseLeaseOrders: parseEcoLeaseOrders,
    parseWallet: parseEcoWallet,
  },
};

export function getPlatformSpec(platform: string): PlatformWebViewSpec | null {
  const key = platform.toUpperCase() as TradingPlatformCode;
  return key in PLATFORM_REGISTRY ? PLATFORM_REGISTRY[key] : null;
}
