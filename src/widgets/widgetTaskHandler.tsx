import React from 'react';
import type { WidgetTaskHandlerProps } from 'react-native-android-widget';
import { CSHoldingsWidget } from './CSHoldingsWidget';
import { CSNavWidget } from './CSNavWidget';
import { buildWidgetSnapshotFromDb } from './widgetData';

export const NAV_WIDGET_NAME = 'CSNavWidget';
export const HOLDINGS_WIDGET_NAME = 'CSHoldingsWidget';

function renderWidgetByName(widgetName: string) {
  const data = buildWidgetSnapshotFromDb();
  if (widgetName === HOLDINGS_WIDGET_NAME) {
    return <CSHoldingsWidget data={data} />;
  }
  return <CSNavWidget data={data} />;
}

export async function widgetTaskHandler(props: WidgetTaskHandlerProps) {
  const widgetName = props.widgetInfo.widgetName;

  switch (props.widgetAction) {
    case 'WIDGET_ADDED':
    case 'WIDGET_UPDATE':
    case 'WIDGET_RESIZED':
      props.renderWidget(renderWidgetByName(widgetName));
      break;

    case 'WIDGET_CLICK':
      if (props.clickAction === 'REFRESH_WIDGET') {
        props.renderWidget(renderWidgetByName(widgetName));
      }
      break;

    case 'WIDGET_DELETED':
    default:
      break;
  }
}
