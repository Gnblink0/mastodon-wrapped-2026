// 分享：
//   链接：汇总卡的聚合数据压缩后放进 URL 的 #fragment。# 后面的内容浏览器不会发给任何服务器，也不含任何嘟文正文
//   存图：用 modern-screenshot 把当前卡片渲染成 1080 宽的 PNG，全程在浏览器里完成

const SHOT_URL = 'https://cdn.jsdelivr.net/npm/modern-screenshot@4.7.0/dist/index.mjs';
export const SHARE_PREFIX = '#s=';

const toB64url = bytes => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const fromB64url = str => Uint8Array.from(atob(str.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

export async function encodeSummary(v) {
  return toB64url(await pipe(new TextEncoder().encode(JSON.stringify(v)), new CompressionStream('deflate-raw')));
}

// 链接是别人构造的，按不可信输入处理：只取已知字段、限制长度和取值范围；页面渲染时还会再转义一次
export async function decodeSummary(code) {
  const o = JSON.parse(new TextDecoder().decode(await pipe(fromB64url(code), new DecompressionStream('deflate-raw'))));
  const str = (x, n) => typeof x === 'string' ? [...x].slice(0, n).join('') : '';
  const num = (x, max = 1e9) => Number.isFinite(+x) ? Math.min(max, Math.max(0, Math.round(+x))) : 0;
  return {
    n: str(o.n, 30), nr: str(o.nr, 60), a: str(o.a, 80),
    e: (Array.isArray(o.e) ? o.e : []).slice(0, 4).filter(x => Array.isArray(x) && /^[\w-]{1,40}$/.test(x[0]) && /^https:\/\/[^\s"'<>]+$/.test(x[1])).map(([c, u]) => [c, str(u, 300)]),
    av: /^https:\/\/[^\s"'<>]+$/.test(o.av) ? str(o.av, 500) : '',
    p: str(o.p, 20), pf: str(o.pf, 12), w: str(o.w, 8),
    t: num(o.t), c: num(o.c), l: num(o.l), h: num(o.h, 23), m: Math.max(1, num(o.m, 12)), s: num(o.s, 366), cl: str(o.cl, 60),
  };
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

export async function cardToBlob(card) {
  const { domToBlob } = await import(SHOT_URL);
  const wm = Object.assign(document.createElement('div'), { className: 'wm', textContent: `${location.host} · #毛象年度总结` });
  card.append(wm); // 图片底部带上网址，截完就移除
  card.classList.add('shooting'); // 存图时隐藏分享按钮等界面元素
  // 按钮隐藏后空间够了，截图期间先取消缩放，图片按原尺寸排版
  const zoomed = [...card.querySelectorAll('[style*="zoom"]')].map(el => [el, el.style.zoom]);
  zoomed.forEach(([el]) => { el.style.zoom = ''; });
  try {
    const font = { cssText: await fontCssFor(card.textContent + '✓·→') };
    return await domToBlob(card, { scale: 1080 / card.offsetWidth, type: 'image/png', font, timeout: 15000 });
  } finally { wm.remove(); card.classList.remove('shooting'); zoomed.forEach(([el, z]) => { el.style.zoom = z; }); }
}
