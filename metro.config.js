const fs = require('fs');
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

config.resolver.assetExts.push('wasm');

const LOG_DIR = path.join(__dirname, 'logs');
const LOG_FILE = path.join(LOG_DIR, 'device-diag.log');
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_FILE_BYTES = 5 * 1024 * 1024;

function ensureLogDir() {
  if (!fs.existsSync(LOG_DIR)) {
    fs.mkdirSync(LOG_DIR, { recursive: true });
  }
}

function appendEntriesToLogFile(entries) {
  ensureLogDir();
  try {
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > MAX_FILE_BYTES) {
      fs.writeFileSync(
        LOG_FILE,
        `=== Log rotated at ${new Date().toISOString()} ===\n`,
        'utf8',
      );
    }
  } catch {
    // Ignore rotation errors
  }

  const lines = entries.map((e) => {
    const tsIso = e && e.ts ? new Date(e.ts).toISOString() : new Date().toISOString();
    const scope = (e && e.scope) || 'SYSTEM';
    const level = (e && e.level) || 'INFO';
    const message = (e && e.message) || '';
    const detail = e && e.detail ? `\n${e.detail}` : '';
    return `[${tsIso}][${scope}][${level}] ${message}${detail}\n---\n`;
  });

  fs.appendFileSync(LOG_FILE, lines.join(''), 'utf8');
}

config.server.enhanceMiddleware = (middleware) => {
  return (req, res, next) => {
    res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');

    if (req.url && req.url.startsWith('/__cs_diag_log')) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');

      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
      }

      if (req.method === 'GET') {
        res.statusCode = 200;
        res.end(JSON.stringify({ ok: true, logFile: 'logs/device-diag.log' }));
        return;
      }

      if (req.method === 'DELETE') {
        try {
          ensureLogDir();
          fs.writeFileSync(LOG_FILE, '', 'utf8');
        } catch {
          // Ignore
        }
        res.statusCode = 200;
        res.end(JSON.stringify({ ok: true, cleared: true }));
        return;
      }

      if (req.method === 'POST') {
        let body = '';
        let aborted = false;
        req.on('data', (chunk) => {
          body += chunk.toString('utf8');
          if (body.length > MAX_BODY_BYTES) {
            aborted = true;
            res.statusCode = 413;
            res.end(JSON.stringify({ ok: false, error: 'Payload too large' }));
          }
        });
        req.on('end', () => {
          if (aborted) return;
          try {
            const parsed = JSON.parse(body || '{}');
            const entries = Array.isArray(parsed.entries)
              ? parsed.entries
              : parsed.message
                ? [parsed]
                : [];
            if (entries.length > 0) {
              appendEntriesToLogFile(entries);
            }
            res.statusCode = 200;
            res.end(JSON.stringify({ ok: true, written: entries.length }));
          } catch (err) {
            res.statusCode = 400;
            res.end(JSON.stringify({ ok: false, error: String(err) }));
          }
        });
        return;
      }
    }

    return middleware(req, res, next);
  };
};

module.exports = config;
