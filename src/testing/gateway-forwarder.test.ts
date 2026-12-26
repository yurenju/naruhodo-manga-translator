import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { localWorkerGateway, startGatewayForwarder, type GatewayForwarder } from './gateway-forwarder.ts';

/** 假的 gateway：記下收到的請求，回應交給 handler。 */
async function fakeGateway(handler: (req: IncomingMessage, res: ServerResponse, body: string) => void) {
  const received: { method?: string; url?: string; headers: IncomingMessage['headers']; body: string }[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk: Buffer) => (body += chunk));
    req.on('end', () => {
      received.push({ method: req.method, url: req.url, headers: req.headers, body });
      handler(req, res, body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { server, origin, received };
}

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});
function closeServer(server: Server) {
  return () => new Promise<void>((resolve) => (server.closeAllConnections(), server.close(() => resolve())));
}
async function forwarderTo(gatewayBaseUrl: string): Promise<GatewayForwarder> {
  const forwarder = await startGatewayForwarder(gatewayBaseUrl);
  cleanups.push(forwarder.close);
  return forwarder;
}

describe('startGatewayForwarder：本機 Worker 經 Node 的 fetch 打 gateway（沙盒裡 workerd 不走 proxy）', () => {
  it('baseUrl 是本機 origin 加上原本 gateway 的路徑', async () => {
    const forwarder = await forwarderTo('https://gw.example/v1/acct/gw/anthropic/');
    expect(forwarder.baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/v1\/acct\/gw\/anthropic$/);
  });

  it('請求的路徑、query、header 與 body 原樣送到 gateway，回應的狀態、header 與 body 原樣傳回', async () => {
    const gw = await fakeGateway((_req, res) => res.writeHead(201, { 'content-type': 'application/json', 'request-id': 'r1' }).end('{"ok":true}'));
    cleanups.push(closeServer(gw.server));
    const forwarder = await forwarderTo(`${gw.origin}/v1/acct/gw/anthropic`);

    const res = await fetch(`${forwarder.baseUrl}/v1/messages?beta=1`, {
      method: 'POST',
      headers: { 'cf-aig-authorization': 'Bearer t', 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: '{"model":"m"}',
    });

    expect(res.status).toBe(201);
    expect(res.headers.get('request-id')).toBe('r1');
    expect(await res.text()).toBe('{"ok":true}');
    expect(gw.received).toHaveLength(1);
    const req = gw.received[0]!;
    expect(req.method).toBe('POST');
    expect(req.url).toBe('/v1/acct/gw/anthropic/v1/messages?beta=1');
    expect(req.body).toBe('{"model":"m"}');
    expect(req.headers).toMatchObject({ 'cf-aig-authorization': 'Bearer t', 'anthropic-version': '2023-06-01' });
    expect(req.headers).not.toHaveProperty('x-api-key');
  });

  it('SSE：gateway 送出第一段就傳回來，不等整個回應結束', async () => {
    let finish!: () => void;
    const gw = await fakeGateway((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('event: message_start\ndata: {}\n\n');
      finish = () => res.end('event: message_stop\ndata: {}\n\n');
    });
    cleanups.push(closeServer(gw.server));
    const forwarder = await forwarderTo(`${gw.origin}/anthropic`);

    const res = await fetch(`${forwarder.baseUrl}/v1/messages`, { method: 'POST', body: '{}' });
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    // gateway 還沒結束回應，第一段就已經到了
    expect(decoder.decode((await reader.read()).value)).toContain('message_start');
    finish();
    let rest = '';
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) rest += decoder.decode(chunk.value);
    expect(rest).toContain('message_stop');
  });

  it('連不上 gateway：回 502 與原因', async () => {
    const gw = await fakeGateway(() => {});
    await closeServer(gw.server)();
    const forwarder = await forwarderTo(`${gw.origin}/anthropic`);

    const res = await fetch(`${forwarder.baseUrl}/v1/messages`, { method: 'POST', body: '{}' });

    expect(res.status).toBe(502);
    expect(await res.text()).toContain('gateway 轉送失敗');
  });
});

describe('localWorkerGateway：本機 Worker 拿到的 gateway 設定', () => {
  it('CLAUDE_API_BASE_URL 換成轉送器，token 不變', async () => {
    const gateway = await localWorkerGateway({ NARUHODO_ANTHROPIC_BASE_URL: 'https://gw.example/v1/acct/gw/anthropic', NARUHODO_AIG_TOKEN: 'placeholder' });
    cleanups.push(gateway.close);
    expect(gateway.secrets.CLAUDE_API_BASE_URL).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/v1\/acct\/gw\/anthropic$/);
    expect(gateway.secrets.CLAUDE_AIG_TOKEN).toBe('placeholder');
  });

  it('沒設好 gateway：丟出說明，不起轉送器', async () => {
    await expect(localWorkerGateway({})).rejects.toThrow('NARUHODO_ANTHROPIC_BASE_URL');
  });
});
