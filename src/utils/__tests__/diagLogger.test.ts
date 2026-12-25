import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearDiagLogs,
  formatDiagLogsForExport,
  getDiagLogs,
  getDiagSinkStatus,
  logDiag,
  normalizeMetroHostUriToOrigin,
  redactSensitiveData,
  resolveMetroDevOrigin,
  summarizePayloadForLog,
} from '@/utils/diagLogger';

describe('Diagnostic Logger & Sensitive Redaction', () => {
  beforeEach(() => {
    clearDiagLogs();
  });

  it('redacts tokens, cookies, secrets, and phone numbers while preserving order schema fields', () => {
    const raw = {
      orderId: 'C5-9988',
      marketHashName: 'AK-47 | Vulcan (Minimal Wear)',
      price: '2280.00',
      paintwear: '0.0812345678',
      paintseed: 421,
      Authorization: 'Bearer super-secret-jwt',
      app_secret: 'c5-secret-123',
      user: {
        phone: '13800138000',
        cookie: 'session=xyz',
        nickname: 'player1',
      },
    };

    const redacted = redactSensitiveData(raw) as Record<string, unknown>;
    expect(redacted.orderId).toBe('C5-9988');
    expect(redacted.marketHashName).toBe('AK-47 | Vulcan (Minimal Wear)');
    expect(redacted.paintwear).toBe('0.0812345678');
    expect(redacted.Authorization).toBe('[REDACTED]');
    expect(redacted.app_secret).toBe('[REDACTED]');
    const user = redacted.user as Record<string, unknown>;
    expect(user.phone).toBe('[REDACTED]');
    expect(user.cookie).toBe('[REDACTED]');
    expect(user.nickname).toBe('player1');
  });

  it('trims long arrays to 2 sample items in summarizePayloadForLog', () => {
    const items = Array.from({ length: 15 }, (_, idx) => ({
      orderId: `ORD-${idx + 1}`,
      price: '100.00',
    }));
    const summary = summarizePayloadForLog({ data: { list: items } });
    expect(summary).toContain('ORD-1');
    expect(summary).toContain('ORD-2');
    expect(summary).not.toContain('ORD-3');
    expect(summary).toContain('+13 more items');
  });

  it('caps ring buffer at 200 entries and exports filtered logs cleanly', () => {
    for (let i = 0; i < 215; i++) {
      logDiag('INFO', 'WEBVIEW', `msg-${i}`);
    }
    logDiag('ERROR', 'STEAM', 'steam timeout error');

    const logs = getDiagLogs();
    expect(logs).toHaveLength(200);
    expect(logs[0].scope).toBe('STEAM');

    const exportedErrors = formatDiagLogsForExport('ERRORS');
    expect(exportedErrors).toContain('steam timeout error');
    expect(exportedErrors).not.toContain('msg-100');

    // Under Vitest runtime, Metro file sink is disabled cleanly
    expect(resolveMetroDevOrigin()).toBeNull();
    expect(getDiagSinkStatus().metroOrigin).toBeNull();
  });

  it('normalizes Expo SDK 58 tunnel hostUri values to HTTPS origins', () => {
    expect(
      normalizeMetroHostUriToOrigin(
        'c-example-user-demo.on.expo.app',
      ),
    ).toBe('https://c-example-user-demo.on.expo.app');
    expect(
      normalizeMetroHostUriToOrigin('abc-anonymous-8081.exp.direct:80'),
    ).toBe('https://abc-anonymous-8081.exp.direct');
    expect(normalizeMetroHostUriToOrigin('192.168.1.50:8081')).toBe(
      'http://192.168.1.50:8081',
    );
    expect(
      normalizeMetroHostUriToOrigin(
        'https://demo.on.expo.app/index.ts.bundle?dev=true',
      ),
    ).toBe('https://demo.on.expo.app');
  });
});
