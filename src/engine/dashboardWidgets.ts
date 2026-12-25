import type { Message } from '@/i18n/language';
import { ensureDatabaseInitialized, getDb } from '@/db/client';
import { appSettings } from '@/db/schema';
import { saveAppSetting } from '@/db/repositories/portfolioRepo';
import { eq } from 'drizzle-orm';

export type DashboardWidgetId =
  | 'HERO_NAV'
  | 'HOLDINGS_MOVERS'
  | 'FINANCE_RATES'
  | 'ASSET_STRUCTURE'
  | 'PLATFORM_CASH'
  | 'TODO_ALERTS'
  | 'MONTHLY_RENT'
  | 'NAV_TREND'
  | 'TOP_EARNERS'
  | 'LOW_EFFICIENCY'
  | 'LEDGER_AUDIT';

export type DashboardWidgetCategory = 'FINANCE' | 'ASSETS' | 'RANKING';

export const WIDGET_CATEGORY_LABELS: Record<DashboardWidgetCategory, Message> = {
  FINANCE: ['财务与收益', 'Finance and returns'],
  ASSETS: ['资产与现金', 'Assets and cash'],
  RANKING: ['榜单与风控', 'Rankings and risk'],
};

export interface DashboardWidgetMeta {
  id: DashboardWidgetId;
  category: DashboardWidgetCategory;
  title: Message;
  subtitle: Message;
  defaultEnabled: boolean;
}

export interface DashboardWidgetConfigItem {
  id: DashboardWidgetId;
  enabled: boolean;
}

// v1.0 exposes only the two core widgets; other DashboardWidgetId entries are
// kept typed in the codebase and deferred until polished in future releases.
export const DASHBOARD_WIDGET_CATALOG: DashboardWidgetMeta[] = [
  {
    id: 'HERO_NAV',
    category: 'FINANCE',
    title: ['账户总净值', 'Total net asset value'],
    subtitle: [
      '底价/秒出总净值、XIRR、在持本金、累计净租金与综合盈亏',
      'Floor/quick-sale NAV, XIRR, active cost, net rent, and total P&L',
    ],
    defaultEnabled: true,
  },
  {
    id: 'HOLDINGS_MOVERS',
    category: 'RANKING',
    title: ['持仓周期涨跌', 'Holdings performance'],
    subtitle: [
      '按所选周期展示各饰品迷你走势与涨跌贡献，支持多维排序',
      'Per-item sparklines and period movers with sorting',
    ],
    defaultEnabled: true,
  },
];

const SETTINGS_KEY = 'dashboard_widgets_v1';

export function getDefaultWidgetLayout(): DashboardWidgetConfigItem[] {
  return DASHBOARD_WIDGET_CATALOG.map((w) => ({
    id: w.id,
    enabled: w.defaultEnabled,
  }));
}

export function loadDashboardWidgetLayout(): DashboardWidgetConfigItem[] {
  const defaults = getDefaultWidgetLayout();
  try {
    ensureDatabaseInitialized();
    const row = getDb()
      .select()
      .from(appSettings)
      .where(eq(appSettings.key, SETTINGS_KEY))
      .get();
    if (!row?.value) return defaults;

    const parsed = JSON.parse(row.value) as unknown;
    if (!Array.isArray(parsed)) return defaults;

    const validIds = new Set(DASHBOARD_WIDGET_CATALOG.map((w) => w.id));
    const seen = new Set<DashboardWidgetId>();
    const out: DashboardWidgetConfigItem[] = [];

    for (const item of parsed) {
      if (
        item &&
        typeof item === 'object' &&
        validIds.has((item as DashboardWidgetConfigItem).id)
      ) {
        const id = (item as DashboardWidgetConfigItem).id;
        if (!seen.has(id)) {
          seen.add(id);
          out.push({
            id,
            enabled: Boolean((item as DashboardWidgetConfigItem).enabled),
          });
        }
      }
    }

    // Prepend HERO_NAV for legacy saved layouts so it stays at the top until moved or hidden;
    // place HOLDINGS_MOVERS right after HERO_NAV; append any other newly introduced widgets at the end.
    for (const def of defaults) {
      if (!seen.has(def.id)) {
        if (def.id === 'HERO_NAV') {
          out.unshift(def);
        } else if (def.id === 'HOLDINGS_MOVERS') {
          const heroIdx = out.findIndex((item) => item.id === 'HERO_NAV');
          if (heroIdx >= 0) {
            out.splice(heroIdx + 1, 0, def);
          } else {
            out.unshift(def);
          }
        } else {
          out.push(def);
        }
      }
    }
    return out;
  } catch {
    return defaults;
  }
}

export function saveDashboardWidgetLayout(
  layout: DashboardWidgetConfigItem[],
): void {
  saveAppSetting(SETTINGS_KEY, JSON.stringify(layout));
}
