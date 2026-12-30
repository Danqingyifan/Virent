import React from 'react';
import { Appearance } from 'react-native';
import {
  FlexWidget,
  TextWidget,
  type WidgetTaskHandlerProps,
} from 'react-native-android-widget';
import { syncMarketPrices } from '@/adapters/market/marketService';
import { resolveTheme, type ResolvedTheme } from '@/theme/themePreference';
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
  const systemScheme = Appearance.getColorScheme();
  try {
    const data = buildWidgetSnapshotFromDb();
    const resolvedTheme = resolveTheme(data.themePreference, systemScheme);
    props.renderWidget(
      <CSNavWidget
        data={data}
        widgetWidth={width}
        widgetHeight={height}
        resolvedTheme={resolvedTheme}
      />,
    );
    try {
      const { updateNativeHoldingsWidget } = await import(
        '../../modules/virent-holdings-widget'
      );
      await updateNativeHoldingsWidget({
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
      });
    } catch {
      // Ignore when native holdings widget module is unavailable
    }
  } catch {
    const fallbackTheme: ResolvedTheme =
      systemScheme === 'light' ? 'light' : 'dark';
    props.renderWidget(renderFallbackWidget(fallbackTheme));
  }
}

function renderFallbackWidget(resolvedTheme: ResolvedTheme) {
  const isLight = resolvedTheme === 'light';
  return (
    <FlexWidget
      style={{
        height: 'match_parent',
        width: 'match_parent',
        justifyContent: 'center',
        alignItems: 'center',
        backgroundColor: isLight ? '#FFFFFF' : '#111114',
        borderRadius: 22,
        padding: 12,
      }}
      clickAction="OPEN_APP"
    >
      <TextWidget
        text="Virent"
        style={{
          fontSize: 14,
          fontWeight: '700',
          color: isLight ? '#09090B' : '#FAFAFA',
        }}
      />
      <TextWidget
        text="Tap to refresh"
        style={{
          fontSize: 11,
          color: '#71717A',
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
