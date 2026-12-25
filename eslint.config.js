const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: [
      'dist/*',
      'dist-ota-*/*',
      '.expo/*',
      '.expo-verify-*/*',
      '.tmp-android-verify*/*',
      'node_modules/*',
    ],
  },
]);
