import React from 'react';
import {
  buildWidgetSnapshotFromDb,
  buildWidgetSnapshotFromState,
  type PreloadedWidgetSource,
} from './widgetData';

const NAV_WIDGET_NAME = 'CSNavWidget';
const HOLDINGS_WIDGET_NAME = 'CSHoldingsWidget';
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
    typeof navigator === 'undefined' ||
    navigator.product !== 'ReactNative'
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
        const { Platform } = await import('react-native');
        if (Platform.OS !== 'android') return;

        const [
          { requestWidgetUpdate },
          { CSNavWidget },
          { CSHoldingsWidget },
          { updateNativeHoldingsWidget },
        ] = await Promise.all([
          import('react-native-android-widget'),
          import('./CSNavWidget'),
          import('./CSHoldingsWidget'),
          import('../../modules/virent-holdings-widget'),
        ]);

        const data = captured
          ? buildWidgetSnapshotFromState(captured)
          : buildWidgetSnapshotFromDb();

        const pushedNative = updateNativeHoldingsWidget({
          emptyText: data.emptyHoldingsText,
          holdings: data.holdings.map((row) => ({
            id: row.id,
            title: row.title,
            subtitle: row.subtitle,
            valueText: row.valueText,
            pnlText: row.pnlText,
            pnlColor: row.pnlColor,
          })),
        });

        const tasks: Promise<unknown>[] = [
          requestWidgetUpdate({
            widgetName: NAV_WIDGET_NAME,
            renderWidget: () => <CSNavWidget data={data} />,
            widgetNotFound: () => {},
          }),
        ];
        if (!pushedNative) {
          tasks.push(
            requestWidgetUpdate({
              widgetName: HOLDINGS_WIDGET_NAME,
              renderWidget: () => <CSHoldingsWidget data={data} />,
              widgetNotFound: () => {},
            }),
          );
        }
        await Promise.all(tasks);
      } catch {
        // Safe fallback in Expo Go or test environments where native widget module is absent
      }
    })();
  }, SYNC_DEBOUNCE_MS);
}
