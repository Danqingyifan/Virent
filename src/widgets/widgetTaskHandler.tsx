import React from 'react';
import {
  FlexWidget,
  TextWidget,
  type WidgetTaskHandlerProps,
} from 'react-native-android-widget';
import { syncMarketPrices } from '@/adapters/market/marketService';
import { CSNavWidget } from './CSNavWidget';
import { buildWidgetSnapshotFromDb } from './widgetData';

export const NAV_WIDGET_NAME = 'CSNavWidget';

const WIDGET_NETWORK_TIMEOUT_MS = 8000;

async function refreshLivePricesSafelyForWidget(): Promise<void> {
  try {
    await Promise.race([
      syncMarketPrices({ force: false }),
      new Promise<void>((resolve) =>
        setTimeout(resolve, WIDGET_NETWORK_TIMEOUT_MS),
      ),
    ]);
  } catch {
    // Non-fatal: offline or unconfigured API key falls back cleanly to local SQLite
  }
}

async function renderAndSyncWidgets(
  props: WidgetTaskHandlerProps,
  tryNetworkRefresh: boolean,
) {
  if (tryNetworkRefresh) {
    await refreshLivePricesSafelyForWidget();
  }
  const { width, height } = props.widgetInfo;
  try {
    const data = buildWidgetSnapshotFromDb();
    props.renderWidget(
      <CSNavWidget data={data} widgetWidth={width} widgetHeight={height} />,
    );
    try {
      const { updateNativeHoldingsWidget } = await import(
        '../../modules/virent-holdings-widget'
      );
      await updateNativeHoldingsWidget({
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
    } catch {
      // Ignore when native holdings widget module is unavailable
    }
  } catch {
    props.renderWidget(renderFallbackWidget());
  }
}

function renderFallbackWidget() {
  return (
    <FlexWidget
      style={{
        height: 'match_parent',
        width: 'match_parent',
        justifyContent: 'center',
        alignItems: 'center',
        backgroundColor: '#111419',
        borderRadius: 16,
        padding: 12,
      }}
      clickAction="OPEN_APP"
    >
      <TextWidget
        text="Virent"
        style={{
          fontSize: 14,
          fontWeight: '700',
          color: '#E5E7EB',
        }}
      />
      <TextWidget
        text="Tap to refresh"
        style={{
          fontSize: 11,
          color: '#9CA3AF',
          marginTop: 4,
        }}
      />
    </FlexWidget>
  );
}

export async function widgetTaskHandler(props: WidgetTaskHandlerProps) {
  switch (props.widgetAction) {
    case 'WIDGET_ADDED':
    case 'WIDGET_RESIZED':
      await renderAndSyncWidgets(props, false);
      break;

    case 'WIDGET_UPDATE':
      await renderAndSyncWidgets(props, true);
      break;

    case 'WIDGET_CLICK':
      if (props.clickAction === 'REFRESH_WIDGET') {
        await renderAndSyncWidgets(props, true);
      }
      break;

    case 'WIDGET_DELETED':
    default:
      break;
  }
}
