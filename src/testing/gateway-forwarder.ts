/**
 * 本機 Worker（wrangler dev --env dev）打 AI Gateway 的中繼站：Worker 的 CLAUDE_API_BASE_URL 指向這裡（http://127.0.0.1:<port>/<gateway 網址的路徑>），
 * 這裡再用 Node 的 fetch 把請求原樣送到真的 gateway origin。
 *
 * 為什麼要繞這一圈：workerd 不讀 HTTPS_PROXY/HTTP_PROXY，會直接連 gateway。Docker Sandbox 裡直連的請求走 sbx 的透明通道，
 * key 與 gateway token 的佔位值不會被換成真的，gateway 回 401（docs/agents/sbx-setup.md）。Node 的 fetch 在沙盒裡有 NODE_USE_ENV_PROXY=1，
 * 會經過 sbx proxy，佔位值就會被換掉。不分機器一律經過這裡（ADR 0019：程式不判斷自己跑在哪裡）；沙盒外 Node 的 fetch 直接連 gateway，結果一樣。
 *
 * 只轉送 header 與 body，不印出、不記錄任何 header 值（裡面有 key 與 gateway token）。回應的 body 邊收邊送（Claude 的 SSE 不先整包讀完）。
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';
import { workerGatewaySecrets } from './test-api-key.ts';

type Env = Record<string, string | undefined>;

/** 只屬於這一段連線的 header，不往下一段轉（RFC 9110 7.6.1）；host 由 fetch 依目標重填。 */
const HOP_BY_HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'te', 'trailer', 'upgrade', 'host', 'content-length']);
/** fetch 已經解壓、長度也會變，這兩個不能照抄回去。 */
const DECODED = new Set(['content-encoding', 'content-length']);

export interface GatewayForwarder {
  /** 給 Worker 的 CLAUDE_API_BASE_URL：本機的 origin 加上原本 gateway 網址的路徑。 */
  baseUrl: string;
  close(): Promise<void>;
}

/** 在 127.0.0.1 的空 port 起一個轉送器，把收到的請求送到 gatewayBaseUrl 的 origin（路徑與 query 不變）。 */
export async function startGatewayForwarder(gatewayBaseUrl: string): Promise<GatewayForwarder> {
  const gateway = new URL(gatewayBaseUrl);
  const server = createServer((req, res) => void forward(gateway.origin, req, res));
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}${gateway.pathname.replace(/\/+$/, '')}`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

async function forward(origin: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
      if (value === undefined || HOP_BY_HOP.has(name)) continue;
      for (const v of Array.isArray(value) ? value : [value]) headers.append(name, v);
    }
    // 翻譯請求只有幾百 KB，先收完再送，不用處理 fetch 的 streaming request body（duplex）
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks);
    const upstream = await fetch(origin + req.url, { method: req.method, headers, body, redirect: 'manual' });

    const out: Record<string, string | string[]> = {};
    upstream.headers.forEach((value, name) => {
      if (!HOP_BY_HOP.has(name) && !DECODED.has(name)) out[name] = value;
    });
    const cookies = upstream.headers.getSetCookie();
    if (cookies.length) out['set-cookie'] = cookies;
    res.writeHead(upstream.status, out);
    if (!upstream.body) {
      res.end();
      return;
    }
    const stream = Readable.fromWeb(upstream.body as import('node:stream/web').ReadableStream);
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  } catch (error) {
    // 只回錯誤訊息（例如連不上 gateway），不帶任何 header 值
    if (res.headersSent) res.destroy();
    else res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' }).end(`gateway 轉送失敗：${(error as Error).message}`);
  }
}

/**
 * 本機 Worker（env.dev）要的 gateway 設定，CLAUDE_API_BASE_URL 換成轉送器（npm run worker:dev 與 browser smoke 共用）。
 * 用完呼叫 close。沒設好 gateway 就丟出 gatewayProblem 的說明。
 */
export async function localWorkerGateway(env: Env): Promise<{ secrets: { CLAUDE_API_BASE_URL: string; CLAUDE_AIG_TOKEN: string }; close(): Promise<void> }> {
  const secrets = workerGatewaySecrets(env);
  const forwarder = await startGatewayForwarder(secrets.CLAUDE_API_BASE_URL);
  return { secrets: { ...secrets, CLAUDE_API_BASE_URL: forwarder.baseUrl }, close: forwarder.close };
}
