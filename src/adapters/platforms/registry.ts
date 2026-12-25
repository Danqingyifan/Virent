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
  isRejectedEcoTradePayload,
  parseEcoBuyOrders,
  parseEcoLeaseOrders,
  parseEcoSellOrders,
  parseEcoWallet,
} from '@/adapters/platforms/eco';
import {
  UnifiedRentalOrderDTO,
  UnifiedTradeOrderDTO,
  WalletBalanceDTO,
} from '@/adapters/platforms/types';
import {
  isRejectedUuypTradePayload,
  parseUuypLeaseOrders,
  parseUuypTradeOrders,
  parseUuypWallet,
  UUYP_WHITELIST_DOMAINS,
} from '@/adapters/platforms/uuyp';
import { TradingPlatformCode } from '@/types/domain';

export interface PlatformWebViewSpec {
  platform: TradingPlatformCode;
  whitelistDomains: readonly string[];
  homeUrl: string;
  isRejectedTradePayload: (rawPayloadJson: string | null) => boolean;
  parseBuyOrders: (rawJson: unknown) => UnifiedTradeOrderDTO[];
  parseSellOrders: (rawJson: unknown) => UnifiedTradeOrderDTO[];
  parseLeaseOrders?: (rawJson: unknown) => UnifiedRentalOrderDTO[];
  parseWallet: (rawJson: unknown) => WalletBalanceDTO | null;
}

export const PLATFORM_REGISTRY: Record<TradingPlatformCode, PlatformWebViewSpec> = {
  BUFF: {
    platform: 'BUFF',
    whitelistDomains: BUFF_WHITELIST_DOMAINS,
    homeUrl: 'https://buff.163.com/',
    isRejectedTradePayload: isRejectedBuffTradePayload,
    parseBuyOrders: parseBuffBuyHistory,
    parseSellOrders: parseBuffSellHistory,
    parseWallet: parseBuffWallet,
  },
  UUYP: {
    platform: 'UUYP',
    whitelistDomains: UUYP_WHITELIST_DOMAINS,
    homeUrl: 'https://www.youpin898.com/',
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
