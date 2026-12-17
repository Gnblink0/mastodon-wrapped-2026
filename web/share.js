// 分享：
//   链接：汇总卡的聚合数据压缩后放进 URL 的 #fragment。# 后面的内容浏览器不会发给任何服务器，也不含任何嘟文正文
//   存图：用 modern-screenshot 把当前卡片渲染成 1080 宽的 PNG，全程在浏览器里完成

const SHOT_URL = 'https://cdn.jsdelivr.net/npm/modern-screenshot@4.7.0/dist/index.mjs';
// #r= 是新格式：只放账号、称号、关键词、数字和结束语，按固定顺序排成数组；头像、昵称、自定义表情打开时再去实例的公开资料里查，链接短一半多
// #s= 是旧格式（带头像和表情图片地址的对象），已经发出去的旧链接照样能打开
export const SHARE_PREFIX = '#r=';
const LEGACY_PREFIX = '#s=';

const toB64url = bytes => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const fromB64url = str => Uint8Array.from(atob(str.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

export async function encodeSummary(v) {
  const arr = [v.a.replace(/^@/, ''), v.p, v.p ? '' : v.pf, v.w, v.t, v.c, v.l, v.h, v.m, v.s, v.cl, v.pl || ''];
  const raw = new TextEncoder().encode(JSON.stringify(arr));
  const packed = await pipe(raw, new CompressionStream('deflate-raw'));
  // 内容很短时压缩反而更长；不压缩的用「.」开头区分（「.」不在 base64url 字符集里）
  return packed.length < raw.length ? toB64url(packed) : '.' + toB64url(raw);
}

// 链接是别人构造的，按不可信输入处理：只取已知字段、限制长度和取值范围；页面渲染时还会再转义一次
const str = (x, n) => typeof x === 'string' ? [...x].slice(0, n).join('') : '';
const num = (x, max = 1e9) => Number.isFinite(+x) ? Math.min(max, Math.max(0, Math.round(+x))) : 0;
const HTTPS = /^https:\/\/[^\s"'<>]+$/;
const ACCT = /^@?([\w.-]{1,64})@([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/i;
function clean(o) {
  const a = ACCT.test(o.a) ? '@' + o.a.replace(/^@/, '') : '';
  return {
    n: str(o.n, 30) || (a && a.split('@')[1]), nr: str(o.nr, 60), a,
    e: (Array.isArray(o.e) ? o.e : []).slice(0, 10).filter(x => Array.isArray(x) && /^[\w-]{1,40}$/.test(x[0]) && HTTPS.test(x[1])).map(([c, u]) => [c, str(u, 300)]),
    av: HTTPS.test(o.av) ? str(o.av, 500) : '',
    p: str(o.p, 20), pl: str(o.pl, 120), pf: str(o.pf, 12), w: str(o.w, 8),
    t: num(o.t), c: num(o.c), l: num(o.l), h: num(o.h, 23), m: Math.max(1, num(o.m, 12)), s: num(o.s, 366), cl: str(o.cl, 60),
  };
}
export async function decodeShareHash(hash) {
  const legacy = hash.startsWith(LEGACY_PREFIX);
  if (!legacy && !hash.startsWith(SHARE_PREFIX)) return null;
  const code = hash.slice(3);
  const bytes = code.startsWith('.') ? fromB64url(code.slice(1)) : await pipe(fromB64url(code), new DecompressionStream('deflate-raw'));
  const o = JSON.parse(new TextDecoder().decode(bytes));
  if (legacy) return clean(o);
  if (!Array.isArray(o)) throw new Error('bad share link');
  const [a, p, pf, w, t, c, l, h, m, s, cl, pl] = o; // 第 12 项（人格描述）是后来加的，旧链接没有
  return clean({ a: typeof a === 'string' ? a : '', p, pf, w, t, c, l, h, m, s, cl, pl });
}

// 短链接：把 #r= 的那段数据交给 /api/share 存起来，换回 7 位 id；打开 /s/<id> 时再取回来
export async function createShortLink(code) {
  const res = await fetch('/api/share', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }), signal: AbortSignal.timeout(6000) });
  if (!res.ok) throw new Error(`short link ${res.status}`);
  const { id } = await res.json();
  if (!/^[\w-]{7}$/.test(id || '')) throw new Error('bad id');
  return id;
}
export async function fetchShortLink(id) {
  const res = await fetch(`/api/share?id=${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(6000) });
  if (!res.ok) return null;
  const { code } = await res.json();
  return typeof code === 'string' ? code : null;
}

// 打开分享链接时，去对方实例的公开接口查头像、昵称和自定义表情（不需要登录；查不到就用首字母）
export async function lookupProfile(acct) {
  const m = ACCT.exec(acct || '');
  if (!m) return null;
  const res = await fetch(`https://${m[2]}/api/v1/accounts/lookup?acct=${encodeURIComponent(m[1])}`, { signal: AbortSignal.timeout(6000) });
  if (!res.ok) return null;
  const x = await res.json();
  return clean({ ...x, a: acct, nr: x.display_name || x.username, n: '', av: x.avatar || x.avatar_static,
    e: (x.emojis || []).map(e => [e.shortcode, e.url || e.static_url]) });
}

// 中文字体被 Google Fonts 拆成上百个按字符范围划分的小文件，全嵌进图片会很慢；只挑出卡片上真正用到的字所在的那几个
let fontCss;
async function fontCssFor(text) {
  const href = document.querySelector('link[href*="fonts.googleapis.com/css"]')?.href;
  fontCss ??= href ? fetch(href).then(r => r.text()).catch(() => '') : Promise.resolve('');
  const used = [...new Set([...text].map(c => c.codePointAt(0)))];
  const hits = range => range.split(',').some(part => {
    const [a, b] = part.trim().replace(/^U\+/i, '').split('-');
    const lo = parseInt(a.replace(/\?/g, '0'), 16), hi = parseInt((b || a).replace(/\?/g, 'F'), 16);
    return used.some(c => c >= lo && c <= hi);
  });
  return ((await fontCss).match(/@font-face\s*{[^}]*}/g) || [])
    .filter(block => { const m = block.match(/unicode-range:\s*([^;}]+)/); return !m || hits(m[1]); })
    .join('\n');
}

// 跨域图片（头像、自定义表情）经本站 /api/img 中转再嵌进图片；中转失败时交回截图库自己处理（会显示首字母）
async function viaRelay(url) {
  if (!/^https:\/\//.test(url) || url.startsWith(location.origin) || /fonts\.gstatic\.com|cdn\.jsdelivr\.net/.test(url)) return false;
  try {
    const res = await fetch(`/api/img?u=${encodeURIComponent(url)}`, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) return false;
    const blob = await res.blob();
    return await new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.onerror = () => r(false); f.readAsDataURL(blob); });
  } catch { return false; }
}

export async function cardToBlob(card, { anon = false, refit } = {}) {
  const { domToBlob } = await import(SHOT_URL);
  const wm = Object.assign(document.createElement('div'), { className: 'wm', textContent: `${location.host} · #2026毛象年度总结` });
  card.append(wm); // 图片底部带上网址，截完就移除
  card.classList.add('shooting'); // 存图时隐藏分享按钮等界面元素
  if (anon) card.classList.add('anon');
  refit?.(); // 按钮藏起来后空间变大，重新算缩放，让内容撑满图片，不留大片空白
  let unlock = () => {};
  try {
    const font = { cssText: await fontCssFor(card.textContent + '✓·→') };
    await document.fonts?.ready;
    unlock = lockLines(card); // 按屏幕上此刻的换行位置把每一行固定住，生成的图片和屏幕一模一样
    return await domToBlob(card, { scale: 1080 / card.offsetWidth, type: 'image/png', font, timeout: 15000, fetchFn: viaRelay });
  } finally { unlock(); wm.remove(); card.classList.remove('shooting'); if (anon) card.classList.remove('anon'); refit?.(); }
}

// 生成图片时浏览器会把文字重新排一遍，字宽稍有出入就会在别处换行，导致错位。
// 这里先量出每段文字在屏幕上实际的换行位置，把每一行包成不换行的片段、行尾插入 <br>，截完再还原。
function lockLines(root) {
  const undo = [], range = document.createRange();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: n => n.nodeValue.trim() && n.parentElement?.offsetParent !== null ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT,
  });
  const nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const text = node.nodeValue, cuts = [];
    let offset = 0, lastTop = null;
    for (const ch of text) {
      range.setStart(node, offset); range.setEnd(node, offset + ch.length);
      const r = [...range.getClientRects()].at(-1);
      // 新的一行：这个字比上一个字明显靠下（半个行高以上；卡片微微倾斜时同一行的字高差很小，不会误判）
      if (r && r.width > 0) { if (lastTop !== null && r.top > lastTop + r.height / 2) cuts.push(offset); lastTop = r.top; }
      offset += ch.length;
    }
    const frag = document.createDocumentFragment(), parts = [];
    let from = 0;
    for (const cut of [...cuts, text.length]) {
      if (from > 0) { const br = document.createElement('br'); frag.append(br); }
      // .ll：自身样式全部清空、只继承父元素（见 index.html），免得被「.xx span」之类的规则误伤
      const span = Object.assign(document.createElement('span'), { className: 'll', textContent: text.slice(from, cut) });
      frag.append(span); parts.push(span);
      from = cut;
    }
    const first = frag.firstChild;
    node.replaceWith(frag);
    undo.push(() => { first.before(node); for (const el of parts) { el.previousSibling?.nodeName === 'BR' && el.previousSibling.remove(); el.remove(); } });
  }
  return () => undo.reverse().forEach(f => f());
}
