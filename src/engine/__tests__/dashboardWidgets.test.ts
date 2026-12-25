import { beforeEach, describe, expect, it } from 'vitest';
import {
  __resetTestMemoryDatabase,
  testSqliteAdapter,
} from '@/db/__tests__/mockExpoSqlite';
import { ensureDatabaseInitialized, getDb, resetDatabaseInitFlagForTests } from '@/db/client';
import { appSettings } from '@/db/schema';
import {
  DASHBOARD_WIDGET_CATALOG,
  getDefaultWidgetLayout,
  loadDashboardWidgetLayout,
  saveDashboardWidgetLayout,
} from '@/engine/dashboardWidgets';

describe('dashboardWidgets', () => {
  beforeEach(() => {
    __resetTestMemoryDatabase();
    resetDatabaseInitFlagForTests();
    void testSqliteAdapter;
    ensureDatabaseInitialized();
  });

  it('exposes only HERO_NAV and HOLDINGS_MOVERS as the v1.0 default widgets', () => {
    expect(DASHBOARD_WIDGET_CATALOG.map((w) => w.id)).toEqual([
      'HERO_NAV',
      'HOLDINGS_MOVERS',
    ]);
    const defaults = getDefaultWidgetLayout();
    expect(defaults).toEqual([
      { id: 'HERO_NAV', enabled: true },
      { id: 'HOLDINGS_MOVERS', enabled: true },
    ]);
    expect(loadDashboardWidgetLayout()).toEqual(defaults);
  });

  it('prunes deferred widgets from legacy saved layouts while inserting HERO_NAV and HOLDINGS_MOVERS', () => {
    getDb()
      .insert(appSettings)
      .values({
        key: 'dashboard_widgets_v1',
        value: JSON.stringify([
          { id: 'PLATFORM_CASH', enabled: true },
          { id: 'FINANCE_RATES', enabled: false },
        ]),
        updatedAt: 1_750_000_000,
      })
      .run();

    expect(loadDashboardWidgetLayout()).toEqual([
      { id: 'HERO_NAV', enabled: true },
      { id: 'HOLDINGS_MOVERS', enabled: true },
    ]);
  });

  it('respects user hiding or reordering HERO_NAV and HOLDINGS_MOVERS', () => {
    saveDashboardWidgetLayout([
      { id: 'HOLDINGS_MOVERS', enabled: true },
      { id: 'HERO_NAV', enabled: false },
    ]);

    expect(loadDashboardWidgetLayout()).toEqual([
      { id: 'HOLDINGS_MOVERS', enabled: true },
      { id: 'HERO_NAV', enabled: false },
    ]);
  });
});
