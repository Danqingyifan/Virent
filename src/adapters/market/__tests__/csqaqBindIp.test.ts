import { describe, expect, it, vi } from 'vitest';
import { bindCsqaqCurrentIp } from '@/adapters/market/csqaq';

type FetchMock = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

describe('CSQAQ current IP binding', () => {
  it('posts the current token without a body and reads the confirmed IP', async () => {
    const fetchImpl = vi.fn<FetchMock>().mockResolvedValue(Response.json({
      code: 200,
      data: '绑定IP更新成功，当前绑定IP为：203.0.113.12',
    }));

    await expect(bindCsqaqCurrentIp('  test-token  ', { fetchImpl }))
      .resolves.toEqual({ ok: true, ip: '203.0.113.12' });
    expect(fetchImpl).toHaveBeenCalledExactlyOnceWith(
      'https://api.csqaq.com/api/v1/sys/bind_local_ip',
      expect.objectContaining({ method: 'POST', headers: { ApiToken: 'test-token' } }),
    );
    expect(fetchImpl.mock.calls[0]?.[1]?.body).toBeUndefined();
  });

  it.each([
    ['当前绑定IP为：2001:db8::7', '2001:db8::7'],
    ['当前绑定IP为：::ffff:203.0.113.12', '::ffff:203.0.113.12'],
    ['当前绑定IP为：203.0.113.999', null],
    ['绑定成功', null],
  ])('shows only a valid address from a successful result', async (data, ip) => {
    const fetchImpl = vi.fn<FetchMock>().mockResolvedValue(Response.json({ code: 200, data }));
    await expect(bindCsqaqCurrentIp('test-token', { fetchImpl })).resolves.toEqual({ ok: true, ip });
  });

  it('requires a token before requesting a binding', async () => {
    const fetchImpl = vi.fn<FetchMock>();
    await expect(bindCsqaqCurrentIp('   ', { fetchImpl })).resolves.toEqual({ ok: false, reason: 'missingToken' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    [200, 429, 'rateLimited'],
    [429, undefined, 'rateLimited'],
    [403, undefined, 'unauthorized'],
    [200, 401, 'unauthorized'],
    [200, undefined, 'rejected'],
    [500, 200, 'rejected'],
  ])('maps HTTP %s and API code %s without forwarding server messages', async (status, code, reason) => {
    const fetchImpl = vi.fn<FetchMock>().mockResolvedValue(Response.json({ code, msg: 'Success', data: 'test-token' }, { status }));
    await expect(bindCsqaqCurrentIp('test-token', { fetchImpl })).resolves.toEqual({ ok: false, reason });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('handles malformed JSON and failed network requests', async () => {
    const fetchImpl = vi.fn<FetchMock>()
      .mockResolvedValueOnce(new Response('{'))
      .mockRejectedValueOnce(new Error('test-token'));

    await expect(bindCsqaqCurrentIp('test-token', { fetchImpl })).resolves.toEqual({ ok: false, reason: 'rejected' });
    await expect(bindCsqaqCurrentIp('test-token', { fetchImpl })).resolves.toEqual({ ok: false, reason: 'network' });
  });
});
