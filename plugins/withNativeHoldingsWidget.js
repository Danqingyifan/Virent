const fs = require('fs');
const path = require('path');
const {
  AndroidConfig,
  withAndroidManifest,
  withDangerousMod,
  withStringsXml,
} = require('expo/config-plugins');

const WIDGET_CLASS_NAME = 'CSHoldingsWidget';
const WIDGET_LABEL = 'Virent · Holdings';
const WIDGET_DESCRIPTION = '可滚动查看在持饰品的市值与近 30 天真实涨跌';
const PROVIDER_XML_NAME = 'widgetprovider_csholdingswidget';
const RECEIVER_NAME = `.widget.${WIDGET_CLASS_NAME}`;

function buildReceiverJavaSource(packageName) {
  return [
    `package ${packageName}.widget;`,
    '',
    'import com.virent.holdingswidget.VirentHoldingsWidgetProvider;',
    '',
    `public class ${WIDGET_CLASS_NAME} extends VirentHoldingsWidgetProvider {`,
    '}',
    '',
  ].join('\n');
}

function buildProviderXml() {
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<appwidget-provider xmlns:android="http://schemas.android.com/apk/res/android"',
    '    android:minWidth="250dp"',
    '    android:minHeight="220dp"',
    '    android:targetCellWidth="4"',
    '    android:targetCellHeight="4"',
    '    android:resizeMode="horizontal|vertical"',
    `    android:description="@string/widget_${WIDGET_CLASS_NAME.toLowerCase()}_description"`,
    '    android:initialLayout="@layout/virent_holdings_widget"',
    '    android:updatePeriodMillis="1800000"',
    '    android:widgetCategory="home_screen">',
    '</appwidget-provider>',
    '',
  ].join('\n');
}

function withNativeHoldingsWidget(config) {
  config = withAndroidManifest(config, (androidManifestConfig) => {
    const mainApplication = AndroidConfig.Manifest.getMainApplicationOrThrow(
      androidManifestConfig.modResults,
    );
    mainApplication.receiver = mainApplication.receiver ?? [];
    const exists = mainApplication.receiver.some(
      (r) => r.$?.['android:name'] === RECEIVER_NAME,
    );
    if (!exists) {
      mainApplication.receiver.push({
        $: {
          'android:name': RECEIVER_NAME,
          'android:exported': 'false',
          'android:label': WIDGET_LABEL,
        },
        'intent-filter': [
          {
            action: [
              {
                $: {
                  'android:name': 'android.appwidget.action.APPWIDGET_UPDATE',
                },
              },
            ],
          },
        ],
        'meta-data': {
          $: {
            'android:name': 'android.appwidget.provider',
            'android:resource': `@xml/${PROVIDER_XML_NAME}`,
          },
        },
      });
    }
    return androidManifestConfig;
  });

  config = withStringsXml(config, (stringsConfig) => {
    stringsConfig.modResults = AndroidConfig.Strings.setStringItem(
      [
        {
          $: {
            name: `widget_${WIDGET_CLASS_NAME.toLowerCase()}_description`,
            translatable: 'false',
          },
          _: WIDGET_DESCRIPTION,
        },
      ],
      stringsConfig.modResults,
    );
    return stringsConfig;
  });

  config = withDangerousMod(config, [
    'android',
    (dangerousConfig) => {
      const packageName = dangerousConfig.android?.package;
      if (!packageName) {
        throw new Error('withNativeHoldingsWidget: missing android.package in app.json');
      }
      const platformRoot = dangerousConfig.modRequest.platformProjectRoot;
      const widgetJavaDir = path.join(
        platformRoot,
        'app',
        'src',
        'main',
        'java',
        ...packageName.split('.'),
        'widget',
      );
      fs.mkdirSync(widgetJavaDir, { recursive: true });
      fs.writeFileSync(
        path.join(widgetJavaDir, `${WIDGET_CLASS_NAME}.java`),
        buildReceiverJavaSource(packageName),
        'utf8',
      );

      const xmlDir = path.join(platformRoot, 'app', 'src', 'main', 'res', 'xml');
      fs.mkdirSync(xmlDir, { recursive: true });
      fs.writeFileSync(
        path.join(xmlDir, `${PROVIDER_XML_NAME}.xml`),
        buildProviderXml(),
        'utf8',
      );

      return dangerousConfig;
    },
  ]);

  return config;
}

withNativeHoldingsWidget.buildReceiverJavaSource = buildReceiverJavaSource;
withNativeHoldingsWidget.buildProviderXml = buildProviderXml;

module.exports = withNativeHoldingsWidget;
