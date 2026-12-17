// 短链接：/s/<id> 对应这里存的一段分享卡数据（和 #r= 长链接里的内容一模一样：账号、数字、称号、关键词、结束语，不含任何嘟文）
// 存在 Upstash Redis（Vercel Marketplace），约一年后自动过期。同样的内容总是得到同一个 id，重复点分享不会多存
import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';

const REDIS_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const TTL = 400 * 86400;
const PER_IP_PER_HOUR = 30;

async function redis(...commands) {
  const res = await fetch(`${REDIS_URL}/pipeline`, {
    method: 'POST', headers: { Authorization: `Bearer ${REDIS_TOKEN}` }, body: JSON.stringify(commands),
  });
  if (!res.ok) throw new Error(`redis ${res.status}`);
  return (await res.json()).map(r => { if (r.error) throw new Error(r.error); return r.result; });
}
const json = (body, status = 200, headers = {}) => Response.json(body, { status, headers });

// 只收分享卡格式：base64url（「.」开头表示没压缩），解出来是 11 项数组，每项类型和长度都对
function valid(code) {
  if (typeof code !== 'string' || code.length > 800 || !/^\.?[\w-]+$/.test(code)) return false;
  try {
    const raw = Buffer.from(code.replace(/^\./, ''), 'base64url');
    const arr = JSON.parse((code.startsWith('.') ? raw : inflateRawSync(raw, { maxOutputLength: 4096 })).toString('utf8'));
    return Array.isArray(arr) && (arr.length === 11 || (arr.length === 12 && typeof arr[11] === 'string' && arr[11].length <= 120)) && (arr[0] === '' || /^[\w.-]{1,64}@[a-z0-9.-]+$/i.test(arr[0])) // 空 = 隐去身份
      && [1, 2, 3, 10].every(i => typeof arr[i] === 'string' && arr[i].length <= 80)
      && [4, 5, 6, 7, 8, 9].every(i => Number.isFinite(arr[i]));
  } catch { return false; }
}

export async function POST(request) {
  if (!REDIS_URL || !REDIS_TOKEN) return json({ error: 'not configured' }, 503);
  let code;
  try { ({ code } = await request.json()); } catch {}
  if (!valid(code)) return json({ error: 'bad payload' }, 400);
  const ip = (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';
  const [count] = await redis(['INCR', `rl:${ip}`], ['EXPIRE', `rl:${ip}`, 3600, 'NX']);
  if (count > PER_IP_PER_HOUR) return json({ error: 'too many' }, 429);
  const id = createHash('sha256').update(code).digest('base64url').slice(0, 7);
  await redis(['SET', `s:${id}`, code, 'EX', TTL]);
  return json({ id });
}

export async function GET(request) {
  if (!REDIS_URL || !REDIS_TOKEN) return json({ error: 'not configured' }, 503);
  const id = new URL(request.url).searchParams.get('id') || '';
  if (!/^[\w-]{7}$/.test(id)) return json({ error: 'bad id' }, 400);
  const [code] = await redis(['GET', `s:${id}`]);
  if (!code) return json({ error: 'not found' }, 404);
  // 同一个 id 的内容不会变，可以缓存
  return json({ code }, 200, { 'Cache-Control': 'public, max-age=3600, s-maxage=86400' });
}
