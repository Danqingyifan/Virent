const { spawnSync } = require('child_process');

const [, , variant, ...easArgs] = process.argv;
if (!variant || easArgs.length === 0) {
  console.error('Usage: node scripts/eas-with-variant.js <production|preview|development> <eas args...>');
  process.exit(1);
}

const isWin = process.platform === 'win32';
const quoteWinArg = (arg) =>
  /[\s"&|<>^()]/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg;

const res = isWin
  ? spawnSync(
      'npx.cmd',
      ['eas-cli@latest', ...easArgs].map(quoteWinArg),
      {
        stdio: 'inherit',
        shell: true,
        env: {
          ...process.env,
          APP_VARIANT: variant,
        },
      },
    )
  : spawnSync('npx', ['eas-cli@latest', ...easArgs], {
      stdio: 'inherit',
      env: {
        ...process.env,
        APP_VARIANT: variant,
      },
    });

process.exit(res.status ?? 1);
