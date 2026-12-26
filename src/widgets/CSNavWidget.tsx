import React from 'react';
import {
  FlexWidget,
  SvgWidget,
  TextWidget,
} from 'react-native-android-widget';
import { buildSparklineSvg, WidgetPortfolioSnapshot } from './widgetData';

interface CSNavWidgetProps {
  data: WidgetPortfolioSnapshot;
  widgetWidth?: number;
  widgetHeight?: number;
}

export function CSNavWidget({
  data,
  widgetWidth,
  widgetHeight,
}: CSNavWidgetProps) {
  const accentColor = data.isPositive ? '#22C55E' : '#EF4444';
  const trendGlyph = data.isPositive ? '↗' : '↘';
  const safeWidth = Math.max(180, Math.round(widgetWidth ?? 340));
  const chartHeight =
    widgetHeight && widgetHeight > 0
      ? Math.max(44, Math.min(84, Math.round(widgetHeight - 92)))
      : 62;
  // Generate 2x HiDPI SVG matching the exact live widget aspect ratio so ImageView fills edge-to-edge with zero side margins
  const sparkSvg = data.hasCurveData
    ? buildSparklineSvg(
        data.sparklineValues,
        accentColor,
        safeWidth * 2,
        chartHeight * 2,
        data.sparklineXFractions,
      )
    : null;

  return (
    <FlexWidget
      clickAction="OPEN_APP"
      style={{
        height: 'match_parent',
        width: 'match_parent',
        backgroundColor: '#111114',
        borderRadius: 22,
        overflow: 'hidden',
        flexDirection: 'column',
        justifyContent: 'space-between',
      }}
    >
      {/* Top text block matching Stock Events minimalist layout */}
      <FlexWidget
        style={{
          width: 'match_parent',
          paddingHorizontal: 16,
          paddingTop: 14,
          flexDirection: 'column',
        }}
      >
        <FlexWidget
          style={{
            width: 'match_parent',
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <TextWidget
            text={`${trendGlyph} ${data.headerLabel}`}
            style={{
              fontSize: 13,
              fontWeight: '600',
              color: accentColor,
            }}
          />
          <FlexWidget
            clickAction="REFRESH_WIDGET"
            style={{
              paddingHorizontal: 6,
              paddingVertical: 2,
              borderRadius: 8,
            }}
          >
            <TextWidget
              text={`${data.periodLabel} ↻`}
              style={{
                fontSize: 10,
                fontWeight: '600',
                color: '#71717A',
              }}
            />
          </FlexWidget>
        </FlexWidget>

        <TextWidget
          text={data.navText}
          style={{
            fontSize: 28,
            fontWeight: '700',
            color: '#FAFAFA',
            marginTop: 4,
          }}
        />
        <TextWidget
          text={data.pnlLineText}
          style={{
            fontSize: 12,
            fontWeight: '600',
            color: accentColor,
            marginTop: 2,
          }}
        />
      </FlexWidget>

      {/* Edge-to-edge gradient area curve clipped flush to widget border */}
      {sparkSvg ? (
        <FlexWidget
          style={{
            width: 'match_parent',
            height: chartHeight,
            marginTop: 4,
            justifyContent: 'flex-end',
          }}
        >
          <SvgWidget
            svg={sparkSvg}
            style={{
              width: 'match_parent',
              height: chartHeight,
            }}
          />
        </FlexWidget>
      ) : null}
    </FlexWidget>
  );
}
