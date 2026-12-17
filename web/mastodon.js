// 毛象 OAuth 登录（授权码 + PKCE）与嘟文拉取。全部在浏览器里完成，不经过任何服务器。
// 应用在用户的实例上动态注册；token 只存在 sessionStorage，关掉标签页即失效。

const SCOPES = 'read';
const SINCE = new Date(2026, 0, 1); // 本地时区 2026-01-01 00:00
const PENDING_KEY = 'tlr:oauth-pending';
const SESSION_KEY = 'tlr:session';

const redirectUri = () => location.origin + location.pathname;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function store(kind) {
  const s = kind === 'local' ? globalThis.localStorage : globalThis.sessionStorage;
  return {
    get(k) { try { return JSON.parse(s.getItem(k)); } catch { return null; } },
    set(k, v) { try { s.setItem(k, JSON.stringify(v)); } catch {} },
    del(k) { try { s.removeItem(k); } catch {} },
  };
}
const local = store('local'), session = store('session');

// 接受 "@you@m.cmx.im"、"you@m.cmx.im"、"m.cmx.im"、"https://m.cmx.im/@you" 等写法，返回实例域名
export function parseInstance(input) {
  let s = input.trim().toLowerCase();
  if (!s) return null;
  if (/^https?:\/\//.test(s)) {
    try { s = new URL(s).host; } catch { return null; }
  } else if (s.includes('@')) {
    s = s.slice(s.lastIndexOf('@') + 1);
  }
  s = s.replace(/\/.*$/, '');
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?$/.test(s) ? s : null;
}

export class MastodonError extends Error {
  constructor(message, { status, kind } = {}) { super(message); this.status = status; this.kind = kind; }
}

async function request(instance, path, { token, method = 'GET', body, signal, onWait } = {}) {
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fetch(`https://${instance}${path}`, {
        method, signal,
        headers: {
          ...(token && { Authorization: `Bearer ${token}` }),
          ...(body && { 'Content-Type': 'application/json' }),
        },
        body: body && JSON.stringify(body),
      });
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      if (attempt < 2) { await sleep(1500 * (attempt + 1)); continue; }
      throw new MastodonError(`连不上 ${instance}`, { kind: 'network' });
    }
    // 速率限制：默认每 5 分钟 300 次。触发后等到重置时间再继续
    if (res.status === 429 && attempt < 5) {
      const wait = Math.max(1000, (Date.parse(res.headers.get('x-ratelimit-reset')) || Date.now() + 30_000) - Date.now());
      onWait?.(wait); // 告诉页面要等多久，免得看起来像卡住
      await sleep(wait);
      continue;
    }
    if (res.status >= 500 && attempt < 2) { await sleep(1500 * (attempt + 1)); continue; }
    if (!res.ok) {
      let detail = '';
      try { detail = (await res.json()).error || ''; } catch {}
      throw new MastodonError(detail || `${instance} 返回 ${res.status}`, { status: res.status, kind: 'http' });
    }
    const remaining = Number(res.headers.get('x-ratelimit-remaining'));
    if (remaining && remaining < 5) await sleep(5000);
    return res.json();
  }
}

// 每个实例注册一次应用，客户端凭据缓存在 localStorage（它们不代表用户身份）
async function getApp(instance) {
  const key = `tlr:app:${instance}`;
  const cached = local.get(key);
  if (cached?.redirect_uri === redirectUri()) return cached;
  const app = await request(instance, '/api/v1/apps', {
    method: 'POST',
    body: { client_name: '时间线倒带', redirect_uris: redirectUri(), scopes: SCOPES, website: location.origin },
  });
  const saved = { client_id: app.client_id, client_secret: app.client_secret, redirect_uri: redirectUri() };
  local.set(key, saved);
  return saved;
}

const b64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomString = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));
async function pkceChallenge(verifier) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return b64url(new Uint8Array(digest));
}

// 第一步：注册应用并跳转到实例的登录 / 授权页
export async function startLogin(instance) {
  const app = await getApp(instance);
  const verifier = randomString(48), state = randomString(16);
  session.set(PENDING_KEY, { instance, verifier, state });
  const url = new URL(`https://${instance}/oauth/authorize`);
  url.search = new URLSearchParams({
    client_id: app.client_id, scope: SCOPES, redirect_uri: redirectUri(), response_type: 'code',
    state, code_challenge: await pkceChallenge(verifier), code_challenge_method: 'S256',
  });
  location.assign(url);
}

// 第二步：授权后回到本页，用授权码换 token。URL 里没有授权回调时返回 null
export async function finishLogin() {
  const params = new URLSearchParams(location.search);
  if (!params.has('code') && !params.has('error')) return null;

  const pending = session.get(PENDING_KEY);
  session.del(PENDING_KEY);
  history.replaceState(null, '', redirectUri()); // 把授权码从地址栏里去掉
  if (params.has('error')) throw new MastodonError('你取消了授权', { kind: 'denied' });
  if (!pending || pending.state !== params.get('state')) throw new MastodonError('登录状态已失效，请重新登录', { kind: 'state' });

  const app = await getApp(pending.instance);
  const t = await request(pending.instance, '/oauth/token', {
    method: 'POST',
    body: {
      grant_type: 'authorization_code', code: params.get('code'), redirect_uri: redirectUri(), scope: SCOPES,
      client_id: app.client_id, client_secret: app.client_secret, code_verifier: pending.verifier,
    },
  });
  const s = { instance: pending.instance, token: t.access_token };
  session.set(SESSION_KEY, s);
  return s;
}

// 本标签页里已有的登录（刷新后仍在），用于免授权直接继续
export function getSession() { return session.get(SESSION_KEY); }

export function logout() { session.del(SESSION_KEY); }

// 只保留用得到的字段，本机存档小很多
// emojis：昵称里 :shortcode: 自定义表情对应的图片，显示昵称时要用
const slimAccount = a => a && { id: a.id, username: a.username, acct: a.acct, display_name: a.display_name, avatar: a.avatar, avatar_static: a.avatar_static,
  emojis: (a.emojis || []).map(e => ({ shortcode: e.shortcode, url: e.url, static_url: e.static_url })) };
function slim(s) {
  return {
    id: s.id, created_at: s.created_at, visibility: s.visibility, spoiler_text: s.spoiler_text, content: s.content, url: s.url,
    in_reply_to_id: s.in_reply_to_id, in_reply_to_account_id: s.in_reply_to_account_id, edited_at: s.edited_at, pinned: s.pinned,
    favourites_count: s.favourites_count, reblogs_count: s.reblogs_count, replies_count: s.replies_count,
    reblog: s.reblog && { account: slimAccount(s.reblog.account) },
    mentions: (s.mentions || []).map(m => ({ id: m.id, username: m.username, acct: m.acct, url: m.url })),
    tags: (s.tags || []).map(t => ({ name: t.name })),
    media_attachments: (s.media_attachments || []).map(m => ({ description: m.description })),
    poll: !!s.poll,
  };
}

// 查几个账号的昵称和头像（用于社交圈卡片）；查不到的跳过
export async function fetchAccounts({ instance, token }, ids) {
  const list = await Promise.all(ids.map(id => request(instance, `/api/v1/accounts/${id}`, { token }).catch(() => null)));
  return Object.fromEntries(list.filter(Boolean).map(a => [a.id, slimAccount(a)]));
}

// Misskey / Sharkey 原生接口：取 untilId 之前的下一条嘟文 id（兼容接口卡在某条上时用来跳过它）。不是 Misskey 系就返回 null
async function nativeNextId(instance, token, userId, untilId, signal) {
  try {
    const res = await fetch(`https://${instance}/api/users/notes`, {
      method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, limit: 1, ...(untilId && { untilId }), ...(token && { i: token }) }),
    });
    const list = res.ok ? await res.json() : null;
    return Array.isArray(list) && list[0]?.id || null;
  } catch (e) { if (e.name === 'AbortError') throw e; return null; }
}

// 拉取本人 2026 年的全部嘟文（含回复、转嘟）。私信默认在这里就丢弃，后续任何环节都看不到；用户在首页勾了「私信」才保留
export async function fetchYear({ instance, token }, { onProgress, onWait, signal, keepDirect = false } = {}) {
  const me = await request(instance, '/api/v1/accounts/verify_credentials', { token, signal });
  const statuses = [];
  let maxId = '', skipped = 0, size = 40; // size：缩小后保持小页，跳过坏嘟文后再恢复 40，免得反复失败浪费限速额度
  const pageAt = limit => request(instance, `/api/v1/accounts/${me.id}/statuses?limit=${limit}${maxId && `&max_id=${maxId}`}`, { token, signal, onWait });
  for (;;) {
    let page = null;
    // Misskey / Sharkey 等兼容 Mastodon 接口的实例：某条嘟文（比如转嘟的原文已删除）转换失败时，整页都会报 404/500。
    // 先把一页逐步缩小；缩到 1 条还失败，就用它自己的接口查出那条的 id，跳过它继续
    for (const limit of [40, 20, 10, 5, 2, 1].filter(n => n <= size)) {
      try { page = await pageAt(limit); size = limit; break; }
      catch (e) { if (!(e instanceof MastodonError && (e.status === 404 || e.status >= 500))) throw e; }
    }
    if (!page) {
      const broken = await nativeNextId(instance, token, me.id, maxId, signal);
      if (!broken) throw new MastodonError(`${instance} 有一条嘟文读取失败，暂时没法跳过`, { kind: 'http' });
      maxId = broken; skipped++; size = 40;
      continue;
    }
    if (!page.length) break;
    let reachedStart = false;
    for (const st of page) {
      if (new Date(st.created_at) < SINCE) {
        if (st.pinned) continue; // 置顶嘟文可能排在最前面，不能据此判断翻到了年初
        reachedStart = true; break;
      }
      if (keepDirect || st.visibility !== 'direct') statuses.push(slim(st));
    }
    maxId = page.at(-1).id;
    onProgress?.({ count: statuses.length, oldest: new Date(page.at(-1).created_at), page });
    if (reachedStart) break;
  }
  return { instance, me: slimAccount(me), statuses, fetchedAt: new Date(), includesDm: keepDirect, skipped };
}
