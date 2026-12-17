// 存图用的图片中转：很多实例的图片服务器不给跨域头（CORS），截图库读不到头像和自定义表情，图片里只剩首字母。
// 只在存图时用；只转发 https 的图片，限制大小和超时，不当通用代理
const MAX = 3 * 1024 * 1024;

export async function GET(request) {
  const raw = new URL(request.url).searchParams.get('u') || '';
  let u;
  try { u = new URL(raw); } catch { return new Response('bad url', { status: 400 }); }
  // 只要 https 和普通域名（不接受 IP、localhost 之类）
  if (u.protocol !== 'https:' || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(u.hostname) || /^\d+(\.\d+)+$/.test(u.hostname)) {
    return new Response('bad url', { status: 400 });
  }
  let res;
  try { res = await fetch(u, { signal: AbortSignal.timeout(8000), redirect: 'follow' }); }
  catch { return new Response('fetch failed', { status: 502 }); }
  const type = res.headers.get('content-type') || '';
  if (!res.ok || !type.startsWith('image/')) return new Response('not an image', { status: 415 });
  if (Number(res.headers.get('content-length')) > MAX) return new Response('too large', { status: 413 });
  const body = await res.arrayBuffer();
  if (body.byteLength > MAX) return new Response('too large', { status: 413 });
  return new Response(body, {
    headers: { 'Content-Type': type, 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=86400, s-maxage=604800' },
  });
}
