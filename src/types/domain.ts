export type PlatformCode =
  | 'BUFF'
  | 'UUYP'
  | 'C5'
  | 'ECO'
  | 'STEAM'
  | 'OFFLINE'
  | 'MANUAL';

export type TradingPlatformCode = 'BUFF' | 'UUYP' | 'C5' | 'ECO';

export type ValuationPlatform = 'BUFF' | 'UUYP' | 'C5';

export type ValuationMode = 'FLOOR' | 'LIQUIDATION';

export type AssetStatus =
  | 'IN_INVENTORY'
  | 'LISTED'
  | 'RENTING'
  | 'COOLDOWN'
  | 'SETTLED';

export type AssetHoldingPurpose = 'RENTAL' | 'APPRECIATION';

export type AssetPurposeChoice = AssetHoldingPurpose | 'PERSONAL';

export function getAssetHoldingPurpose(
  asset: Pick<AssetRecord, 'holdingPurpose'>,
): AssetHoldingPurpose {
  return asset.holdingPurpose === 'APPRECIATION' ? 'APPRECIATION' : 'RENTAL';
}

export type CostSource = 'SYNCED' | 'MANUAL' | 'UNLINKED';

export type SettledType = 'SOLD' | 'BOUGHT_OUT' | 'COMPENSATED';

export type MatchConfidence =
  | 'EXACT'
  | 'FUZZY_AUTO'
  | 'MANUAL'
  | 'IGNORED'
  | 'PENDING_CONFIRM';

export type RentalStatus =
  | 'ACTIVE'
  | 'RETURNING'
  | 'COMPLETED'
  | 'BOUGHT_OUT'
  | 'COMPENSATED';

export type TradeDirection = 'BUY' | 'SELL' | 'BUYOUT';

export type CashflowType =
  | 'PURCHASE_OUT'
  | 'RENT_IN'
  | 'COMPENSATION_IN'
  | 'SELL_IN'
  | 'BUYOUT_IN'
  | 'WITHDRAW_FEE_OUT';

export type WeaponType = 'KNIFE' | 'GLOVES' | 'RIFLE' | 'PISTOL' | 'OTHER';

export type ExteriorCode = 'FN' | 'MW' | 'FT' | 'WW' | 'BS' | 'NONE';

export type PlatformAuthMode = 'WEBVIEW' | 'OPENAPI' | 'PUBLIC_ID';

export interface ValvePresentation {
  catalogId: string;
  imageId: number;
  nameEn: string;
  nameZh: string;
}

export interface ItemDictionaryRecord {
  canonicalId: string;
  marketHashName: string;
  cnName: string;
  weaponType: WeaponType;
  exterior: ExteriorCode | null;
  buffGoodsId: string | null;
  uuypTemplateId: string | null;
  c5ItemId: string | null;
  ecoItemId: string | null;
  iconUrl: string | null;
  valvePresentation?: ValvePresentation;
  updatedAt: number;
}

export interface SteamAccountEntry {
  steamId64: string;
  label: string;
  lastSyncedAt: number | null;
  lastScannedCount: number;
}

export interface PlatformAccountRecord {
  id: string;
  platform: PlatformCode;
  authMode: PlatformAuthMode;
  secureCredKey: string | null;
  displayAccountName: string | null;
  isConnected: boolean;
  availableBalanceCents: number;
  frozenBalanceCents: number;
  pendingRentCents: number;
  lastSyncOrderTime: number;
  lastSyncedAt: number | null;
  updatedAt: number;
}

export interface AssetRecord {
  id: string;
  canonicalId: string;
  fingerprintHash: string | null;
  paintWearRaw: string | null;
  paintWear: number | null;
  paintSeed: number | null;
  phaseTag: string | null;
  stickersJson: string | null;
  currentSteamAssetId: string | null;
  status: AssetStatus;
  holdingPurpose?: AssetHoldingPurpose;
  costSource: CostSource;
  purchasePlatform: PlatformCode | null;
  purchaseOrderId: string | null;
  purchaseTime: number;
  purchaseCostCents: number;
  targetDailyRentCents: number | null;
  cooldownUntil: number | null;
  settledType: SettledType | null;
  settledTime: number | null;
  settledNetCents: number | null;
  notes: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface TradeOrderRecord {
  id: string;
  platform: PlatformCode;
  externalOrderId: string;
  syncAccountId?: string | null;
  direction: TradeDirection;
  assetId: string | null;
  canonicalId: string;
  matchConfidence: MatchConfidence;
  grossAmountCents: number;
  feeCents: number;
  netAmountCents: number;
  tradeTime: number;
  rawPayloadJson: string | null;
  createdAt: number;
}

export interface RentalOrderRecord {
  id: string;
  platform: PlatformCode;
  externalLeaseId: string;
  syncAccountId?: string | null;
  assetId: string | null;
  canonicalId: string;
  matchConfidence: MatchConfidence;
  status: RentalStatus;
  leaseDays: number;
  dailyRentCents: number;
  grossRentCents: number;
  platformFeeCents: number;
  isSubleased?: boolean;
  subleaseRewardCents?: number;
  netRentCents: number;
  depositCents: number;
  compensationCents: number;
  startTime: number;
  expectedEndTime: number;
  actualReturnTime: number | null;
  cooldownEndTime: number | null;
  sourceUpdatedAt?: number | null;
  rawPayloadJson: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface CashflowRecord {
  id: string;
  flowTime: number;
  flowType: CashflowType;
  amountCents: number;
  assetId: string | null;
  refOrderType: 'TRADE' | 'RENTAL' | 'MANUAL' | null;
  refOrderId: string | null;
  notes: string | null;
  createdAt: number;
}

export interface PlatformPriceQuote {
  platform: ValuationPlatform;
  sellFloorCents: number | null;
  buyBidCents: number | null;
  updatedAt: number;
}

export interface PriceSnapshotRecord {
  canonicalId: string;
  primaryPlatform: ValuationPlatform;
  sellFloorCents: number;
  buyBidCents: number;
  platformPrices: Partial<Record<ValuationPlatform, PlatformPriceQuote>>;
  providerSource: 'STEAMDT' | 'CSQAQ' | 'CLOUD_GATEWAY' | 'SEED' | 'MANUAL';
  fetchedAt: number;
}

export interface PortfolioDailyNavRecord {
  snapshotDate: string; // YYYY-MM-DD
  cashTotalCents: number;
  inInventoryValCents: number;
  rentingValCents: number;
  cooldownValCents: number;
  totalCostCents: number;
  cumNetRentCents: number;
  navFloorCents: number;
  navLiquidationCents: number;
  createdAt: number;
}

export interface FeeConfig {
  sellFeeRate: number; // default 0.025 (2.5%)
  withdrawFeeRate: number; // default 0.01 (1.0%)
  deductWithdrawFeeInApr: boolean; // default true
  /** Per-platform default sell commission rates (e.g. 0.025 = 2.5%) */
  sellFeeRates?: Partial<Record<TradingPlatformCode, number>>;
  /** Per-platform default withdrawal fee rates (e.g. 0.01 = 1.0%) */
  withdrawFeeRates?: Partial<Record<TradingPlatformCode, number>>;
  /** Per-platform default rental commission rates (e.g. 0.2 = 20%, 0 = 0% promo) */
  rentalFeeRates?: Partial<Record<TradingPlatformCode, number>>;
  /** Extra C5 tenant sublease reward rate applied on forwarded/subleased C5 leases (default 0.05 = 5%) */
  c5SubleaseRewardRate?: number;
}

export interface AssetComputedMetrics {
  assetId: string;
  holdingDays: number;
  isShortSample: boolean;
  rentingDays: number;
  cooldownDays: number;
  idleDays: number;
  occupancyRate: number; // 0..1
  rentalCount: number;
  activeRental: RentalOrderRecord | null;
  netRentEarnedCents: number;
  netRentAfterWithdrawCents: number;
  paybackRatio: number | null; // 0..N, null if unlinked/zero cost
  daysToPayback: number | null;
  marketFloorValueCents: number;
  liquidationNetValueCents: number;
  effectiveValueCents: number; // settledNetCents if settled, else marketFloorValueCents
  principalPnlCents: number | null;
  totalPnlCents: number | null;
  realizedRentalApr: number | null;
  comprehensiveApr: number | null;
}

export interface AssetPositionMetrics {
  key: string;
  canonicalId: string;
  representative: AssetRecord;
  items: AssetRecord[];
  quantity: number;
  costedCount: number;
  unlinkedCount: number;
  rentingCount: number;
  cooldownCount: number;
  availableCount: number;
  settledCount: number;
  totalCostCents: number;
  avgCostCents: number;
  totalValueCents: number;
  avgValueCents: number;
  totalPrincipalPnlCents: number | null;
  principalPnlRatio: number | null;
  totalNetRentCents: number;
  totalPnlCents: number | null;
  totalRentalCount: number;
  occupancyRate: number;
  paybackRatio: number | null;
  realizedRentalApr: number | null;
  comprehensiveApr: number | null;
  isShortSample: boolean;
  historicalSettledCount: number;
  historicalSettledRealizedPnlCents: number;
  historicalSettledRentCents: number;
  lifetimeTotalPnlCents: number | null;
}

export interface PortfolioBucketBreakdown {
  cashAvailableCents: number;
  pendingRentCents: number;
  frozenBalanceCents: number;
  cashTotalCents: number; // available + pendingRent
  inInventoryCents: number; // IN_INVENTORY + LISTED
  rentingCents: number; // RENTING
  cooldownCents: number; // COOLDOWN
  activeItemsFloorCents: number;
  activeItemsLiquidationCents: number;
  activeCount: number;
  settledCount: number;
}

export interface TodoAlert {
  id: string;
  kind: 'COOLDOWN_READY' | 'RENTAL_EXPIRING' | 'UNLINKED_COST';
  assetId: string;
  canonicalId: string;
  hoursRemaining?: number;
  severity: 'info' | 'warning' | 'danger';
}

export interface MonthlyRentPoint {
  monthKey: string; // YYYY-MM
  label: string; // MM月
  netRentCents: number;
  leaseCount: number;
}

export interface PortfolioSummary {
  buckets: PortfolioBucketBreakdown;
  navFloorCents: number;
  navLiquidationCents: number;
  activeCostCents: number;
  totalHistoricalCostCents: number;
  principalUnrealizedPnlCents: number;
  principalLiquidationPnlCents: number;
  settledRealizedPnlCents: number;
  cumNetRentCents: number;
  totalWithdrawFeesCents: number;
  totalComprehensivePnlCents: number;
  totalComprehensiveLiquidationPnlCents: number;
  overallRealizedRentalApr: number | null;
  overallComprehensiveApr: number | null;
  overallComprehensiveLiquidationApr: number | null;
  overallOccupancyRate: number;
  metricsByAssetId: Record<string, AssetComputedMetrics>;
  topPerformers: AssetComputedMetrics[];
  lowEfficiencyAlerts: AssetComputedMetrics[];
  todoAlerts: TodoAlert[];
  monthlyRentSeries: MonthlyRentPoint[];
}

export interface WithdrawalRecord {
  id: string;
  platform: TradingPlatformCode;
  grossAmountCents: number;
  feeCents: number;
  netReceivedCents: number;
  channel: string;
  withdrawTime: number;
  notes: string | null;
  createdAt: number;
}

export interface DepositRecord {
  id: string;
  platform: TradingPlatformCode;
  amountCents: number;
  channel: string;
  depositTime: number;
  notes: string | null;
  createdAt: number;
}

export interface AttachedStickerRecord {
  id: string;
  canonicalId: string;
  name: string;
  costCents: number;
  purchaseTime: number;
  purchasePlatform: PlatformCode | null;
  attachedAt: number;
  sourceAssetId?: string;
  sourceSteamAssetId?: string | null;
  sourceBuyOrderIds?: string[];
  sourceCashflowIds?: string[];
}

export function parseAttachedStickers(
  stickersJson: string | null,
): AttachedStickerRecord[] {
  if (!stickersJson) return [];
  try {
    const parsed = JSON.parse(stickersJson) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is AttachedStickerRecord =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as AttachedStickerRecord).id === 'string' &&
        typeof (item as AttachedStickerRecord).canonicalId === 'string' &&
        typeof (item as AttachedStickerRecord).name === 'string' &&
        typeof (item as AttachedStickerRecord).costCents === 'number',
    );
  } catch {
    return [];
  }
}

export function isStickerOrAttachmentItem(
  dict?: Pick<ItemDictionaryRecord, 'marketHashName' | 'cnName' | 'weaponType'> | null,
): boolean {
  if (!dict) return false;
  const hash = (dict.marketHashName ?? '').trim();
  const cn = (dict.cnName ?? '').trim();
  if (
    /^(?:sticker|charm|keychain|patch)\s*[|｜]/i.test(hash) ||
    /^(?:印花|挂件|布章)\s*[|｜]/.test(cn)
  ) {
    return true;
  }
  if (/^name tag$/i.test(hash) || /^改名卡$/.test(cn)) {
    return true;
  }
  if (
    dict.weaponType === 'KNIFE' ||
    dict.weaponType === 'GLOVES' ||
    dict.weaponType === 'RIFLE' ||
    dict.weaponType === 'PISTOL'
  ) {
    return false;
  }
  const hay = `${hash} ${cn}`;
  return /\bsticker\b|印花(?!集)|\bcharm\b|挂件|\bkeychain\b|\bpatch\b|布章|\bname tag\b|改名卡/i.test(
    hay,
  );
}

export type BaseHoldingCategory =
  | 'KNIFE_GLOVES'
  | 'GUNS'
  | 'STICKER_CHARM'
  | 'CASE_CAPSULE'
  | 'OTHER';

export type HoldingCategoryKey = 'ALL' | 'SKIN_GEAR' | BaseHoldingCategory;

export function classifyHoldingCategory(
  dict?: Pick<ItemDictionaryRecord, 'marketHashName' | 'cnName' | 'weaponType'> | null,
): BaseHoldingCategory {
  if (!dict) return 'OTHER';
  const hash = (dict.marketHashName ?? '').trim();
  const hay = `${hash} ${dict.cnName ?? ''}`;

  const isCaseHardened = /case hardened|表面淬火/i.test(hay);
  if (
    !isCaseHardened &&
    (/\b(?:Weapon Case|Sticker Capsule|Autograph Capsule|Patch Pack|Pin Capsule|Souvenir Package|Capsule|Terminal)\b|武器箱|胶囊|纪念包|收藏包|终端机/i.test(
      hay,
    ) ||
      /\bCase$/i.test(hash))
  ) {
    return 'CASE_CAPSULE';
  }

  if (isStickerOrAttachmentItem(dict)) {
    return 'STICKER_CHARM';
  }

  if (
    dict.weaponType === 'KNIFE' ||
    dict.weaponType === 'GLOVES' ||
    /\b(?:Knife|Bayonet|Karambit|Shadow Daggers|Gloves|Hand Wraps)\b|匕首|爪子刀|刺刀|蝴蝶刀|折叠刀|猎杀者|弯刀|暗影双匕|鲍伊|短剑|熊刀|折刀|锯齿爪|海豹短刀|系绳|求生|流浪者|骷髅|廓尔喀|手套|裹手/i.test(
      hay,
    )
  ) {
    return 'KNIFE_GLOVES';
  }

  if (
    dict.weaponType === 'RIFLE' ||
    dict.weaponType === 'PISTOL' ||
    /\b(?:AK-47|M4A4|M4A1-S|AWP|AUG|SG 553|FAMAS|Galil AR|SSG 08|SCAR-20|G3SG1|USP-S|Glock-18|Desert Eagle|P250|Five-SeveN|Tec-9|CZ75-Auto|Dual Berettas|R8 Revolver|P2000|MAC-10|MP9|MP7|MP5-SD|UMP-45|P90|PP-Bizon|Nova|XM1014|MAG-7|Sawed-Off|M249|Negev|Zeus x27)\b|消音版|沙漠之鹰|沙鹰|格洛克|加利尔|法玛斯|双持贝瑞塔|内格夫|截短霰弹枪|电击枪|FN57|野牛|新星/i.test(
      hay,
    )
  ) {
    return 'GUNS';
  }

  return 'OTHER';
}

export function matchesHoldingCategory(
  category: HoldingCategoryKey,
  dict?: Pick<ItemDictionaryRecord, 'marketHashName' | 'cnName' | 'weaponType'> | null,
): boolean {
  if (category === 'ALL') return true;
  const base = classifyHoldingCategory(dict);
  if (category === 'SKIN_GEAR') {
    return base === 'KNIFE_GLOVES' || base === 'GUNS';
  }
  return base === category;
}
