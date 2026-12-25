import React from 'react';
import {
  FlexWidget,
  TextWidget,
  type WidgetTaskHandlerProps,
} from 'react-native-android-widget';
import { CSNavWidget } from './CSNavWidget';
import { buildWidgetSnapshotFromDb } from './widgetData';

export const NAV_WIDGET_NAME = 'CSNavWidget';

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

function renderNavWidgetSafely() {
  try {
    const data = buildWidgetSnapshotFromDb();
    return <CSNavWidget data={data} />;
  } catch {
    return renderFallbackWidget();
  }
}

export async function widgetTaskHandler(props: WidgetTaskHandlerProps) {
  switch (props.widgetAction) {
    case 'WIDGET_ADDED':
    case 'WIDGET_UPDATE':
    case 'WIDGET_RESIZED':
      props.renderWidget(renderNavWidgetSafely());
      break;

    case 'WIDGET_CLICK':
      if (props.clickAction === 'REFRESH_WIDGET') {
        props.renderWidget(renderNavWidgetSafely());
      }
      break;

    case 'WIDGET_DELETED':
    default:
      break;
  }
}
