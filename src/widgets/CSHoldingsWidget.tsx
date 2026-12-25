import React from 'react';
import {
  FlexWidget,
  ListWidget,
  TextWidget,
} from 'react-native-android-widget';
import { WidgetPortfolioSnapshot } from './widgetData';
import { translatorFor } from '@/i18n/language';

interface CSHoldingsWidgetProps {
  data: WidgetPortfolioSnapshot;
}

/**
 * Minimalist Stock Events style scrollable holdings list widget.
 * IMPORTANT: ListWidget is the sole child of the root container and the root
 * carries NO clickAction so Android launchers receive accurate scroll bounds
 * and never swallow vertical swipes into the app drawer.
 */
export function CSHoldingsWidget({ data }: CSHoldingsWidgetProps) {
  const t = translatorFor(data.language);

  return (
    <FlexWidget
      style={{
        height: 'match_parent',
        width: 'match_parent',
        backgroundColor: '#111114',
        borderRadius: 22,
        paddingHorizontal: 16,
        paddingVertical: 10,
        flexDirection: 'column',
      }}
    >
      {data.holdings.length === 0 ? (
        <FlexWidget
          clickAction="OPEN_APP"
          style={{
            height: 'match_parent',
            width: 'match_parent',
            justifyContent: 'center',
            alignItems: 'center',
          }}
        >
          <TextWidget
            text={t([
              '暂无在持饰品，点击打开 Virent',
              'No holdings. Tap to open Virent.',
            ])}
            style={{
              fontSize: 12,
              color: '#71717A',
            }}
          />
        </FlexWidget>
      ) : (
        <ListWidget
          style={{
            width: 'match_parent',
            height: 'match_parent',
          }}
        >
          {data.holdings.map((row) => (
            <FlexWidget
              key={row.id}
              clickAction="OPEN_APP"
              style={{
                width: 'match_parent',
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                paddingVertical: 8,
                borderBottomWidth: 1,
                borderBottomColor: '#1A1A1E',
              }}
            >
              <FlexWidget
                style={{
                  flex: 1,
                  flexDirection: 'column',
                  paddingRight: 10,
                }}
              >
                <TextWidget
                  text={row.title}
                  maxLines={1}
                  truncate="END"
                  style={{
                    fontSize: 13.5,
                    fontWeight: '700',
                    color: '#FAFAFA',
                  }}
                />
                <TextWidget
                  text={row.subtitle}
                  maxLines={1}
                  truncate="END"
                  style={{
                    fontSize: 11,
                    color: '#71717A',
                    marginTop: 1,
                  }}
                />
              </FlexWidget>

              <FlexWidget
                style={{
                  flexDirection: 'column',
                  alignItems: 'flex-end',
                }}
              >
                <TextWidget
                  text={row.valueText}
                  style={{
                    fontSize: 13.5,
                    fontWeight: '700',
                    color: '#FAFAFA',
                  }}
                />
                <TextWidget
                  text={row.pnlText}
                  style={{
                    fontSize: 11,
                    fontWeight: '600',
                    color: row.pnlColor,
                    marginTop: 1,
                  }}
                />
              </FlexWidget>
            </FlexWidget>
          ))}
        </ListWidget>
      )}
    </FlexWidget>
  );
}
