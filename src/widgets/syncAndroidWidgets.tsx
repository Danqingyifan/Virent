import React from 'react';
import { loadDashboardNavRange } from '@/engine/dashboardWidgets';
import { resolveTheme } from '@/theme/themePreference';
import {
  buildWidgetSnapshotFromDb,
  buildWidgetSnapshotFromState,
  type PreloadedWidgetSource,
} from './widgetData';

const NAV_WIDGET_NAME = 'CSNavWidget';
const SYNC_DEBOUNCE_MS = 250;

let pendingTimer: ReturnType<typeof setTimeout> | null = null;
let pendingSource: PreloadedWidgetSource | undefined;

/**
 * Actively pushes the latest ledger snapshot to any pinned Android home screen
 * widgets. Debounces rapid successive refreshes and reuses preloaded in-memory
 * state to avoid redundant full-DB reads and NAV recomputations.
 */
export function syncAndroidHomeWidgets(source?: PreloadedWidgetSource): void {
  if (
    (typeof window !== 'undefined' && typeof document !== 'undefined') ||
    (typeof process !== 'undefined' && typeof process.versions?.node === 'string')
  ) {
    return;
  }

  pendingSource = source;
  if (pendingTimer !== null) {
    clearTimeout(pendingTimer);
  }
  pendingTimer = setTimeout(() => {
    pendingTimer = null;
    const captured = pendingSource;
    pendingSource = undefined;

    void (async () => {
      try {
        const { Appearance, Platform } = await import('react-native');
        if (Platform.OS !== 'android') return;

        const [
          { requestWidgetUpdate },
          { CSNavWidget },
          { updateNativeHoldingsWidget },
        ] = await Promise.all([
          import('react-native-android-widget'),
          import('./CSNavWidget'),
          import('../../modules/virent-holdings-widget'),
        ]);

        const data = captured
          ? buildWidgetSnapshotFromState({
              ...captured,
              range: captured.range ?? loadDashboardNavRange(),
            })
          : buildWidgetSnapshotFromDb();

        const resolvedTheme = resolveTheme(
          data.themePreference,
          Appearance.getColorScheme(),
        );

        await Promise.all([
          updateNativeHoldingsWidget({
            emptyText: data.emptyHoldingsText,
            themePreference: data.themePreference,
            holdings: data.holdings.map((row) => ({
              id: row.id,
              title: row.title,
              subtitle: row.subtitle,
              valueText: row.valueText,
              pnlText: row.pnlText,
              pnlColor: row.pnlColor,
              pnlTone: row.pnlTone,
            })),
          }),
          requestWidgetUpdate({
            widgetName: NAV_WIDGET_NAME,
            renderWidget: (widgetInfo) => (
              <CSNavWidget
                data={data}
                widgetWidth={widgetInfo.width}
                widgetHeight={widgetInfo.height}
                resolvedTheme={resolvedTheme}
              />
            ),
            widgetNotFound: () => {},
          }),
        ]);
      } catch {
        // Safe fallback in Expo Go or test environments where native widget module is absent
      }
    })();
  }, SYNC_DEBOUNCE_MS);
}
