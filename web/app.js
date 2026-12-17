import { parseInstance, startLogin, finishLogin, getSession, fetchYear, fetchAccounts, logout, MastodonError } from './mastodon.js';
import { loadArchive, saveArchive, clearArchive } from './store.js';
import { computeStats, stripHtml, canShow, NO_EXTRA } from './stats.js';
import { dataExtras, GENERIC } from './persona.js';
import { toSimp } from './stats.js';
// 统计 + 不用 AI 也有的人格、年度关键词、口头禅、年度连载
// 隐私选项（首页）：总结里要不要包含私信、仅关注者、带 CW 的正文。默认都不包含，选择记在本机
const INC_KEY = 'tr-include';
let include = { ...NO_EXTRA };
try { include = { ...NO_EXTRA, ...JSON.parse(localStorage.getItem(INC_KEY) || '{}') }; } catch {}
// AI 页的「也发给 AI」：每次进 AI 页都重置为都不发
let aiInclude = { ...NO_EXTRA };
const analyzeHere = d => { const s = computeStats(d, include); return { stats: s.quiet ? s : Object.assign(s, dataExtras(d, s, include)), payload: null }; };
// 优先放到后台线程算（见 analyze-worker.js）；浏览器不支持模块 Worker 或出错时，退回在页面里算
let worker = null, workerBroken = false, jobSeq = 0;
function analyze(d) {
  if (!workerBroken && !worker) {
    try { worker = new Worker('/analyze-worker.js', { type: 'module' }); worker.onerror = () => { workerBroken = true; }; }
    catch { workerBroken = true; }
  }
  if (workerBroken) return Promise.resolve(analyzeHere(d));
  const id = ++jobSeq;
  return new Promise(resolve => {
    const done = r => { worker.removeEventListener('message', onMsg); worker.removeEventListener('error', onErr); resolve(r); };
    const onMsg = ({ data: r }) => { if (r.id === id) done(r.error ? analyzeHere(d) : r); };
    const onErr = () => { workerBroken = true; done(analyzeHere(d)); };
    worker.addEventListener('message', onMsg); worker.addEventListener('error', onErr);
    worker.postMessage({ id, opt: include, aiOpt: NO_EXTRA, archive: { instance: d.instance, me: d.me, statuses: d.statuses, accounts: d.accounts || {}, fetchedAt: d.fetchedAt } });
  });
}
let prepared = null; // 后台线程顺手算好的 AI 信号，进「让 AI 读一读」页时直接用
import { buildPayload } from './signals.js';
import { buildChatPrompt, parseReply } from './ai.js';
import { encodeSummary, decodeShareHash, lookupProfile, createShortLink, fetchShortLink, cardToBlob, SHARE_PREFIX } from './share.js';

const $ = s => document.querySelector(s);
const show = id => document.querySelectorAll('.screen').forEach(s => s.classList.toggle('on', s.id === id));
const pad = n => String(n).padStart(2, '0');
const fmt = n => n.toLocaleString('zh-CN');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const md = d => `${d.getMonth() + 1}月${d.getDate()}日`;
const hm = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const mmdd = d => `${pad(d.getMonth() + 1)}.${pad(d.getDate())}`;
const hourName = h => h < 6 ? `凌晨 ${h} 点` : h < 12 ? `上午 ${h} 点` : h < 13 ? '中午 12 点' : h < 18 ? `下午 ${h - 12} 点` : `晚上 ${h - 12} 点`;
// 标题里用短名：颜文字、波浪线之前的部分，太长就截断
const shortName = n => { const head = n.split(/[\s~～|｜·•(（\[【]/)[0]; return head.length >= 2 ? head : [...n].slice(0, 8).join(''); };
// 一万以上用「万」：152,288 → 15.2 万
const wan = n => n >= 10000 ? `${(n / 10000).toFixed(1).replace(/\.0$/, '')}<small>万</small>` : fmt(n);
const CN_MONTH = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'];
const toast = (m, ms = 3200) => { const t = $('#toast'); t.textContent = m; t.classList.add('on'); setTimeout(() => t.classList.remove('on'), ms); };


// ---------- 嘟文卡 ----------
// 头像加载失败时露出下面的首字母
// 昵称：主体照常显示；颜表情、符号这些装饰不删，用细一号的字跟在后面；:shortcode: 自定义表情换成图片（查不到图片的才去掉）
const NAME_SEP = /[\s~～|｜·•(（\[【:]/;
// suffix（比如标题里的「，」）跟最后一段粘在一起，换行时不会单独掉到下一行
function nameHtml(raw = '', emojis = [], suffix = '') {
  const emo = new Map((emojis || []).map(e => [e.shortcode, e.url || e.static_url]).filter(([, u]) => /^https:\/\//.test(u || '')));
  const render = t => esc(t).replace(/:([\w-]+):/g, (m, c) => emo.has(c) ? `<img class="emo" src="${esc(emo.get(c))}" alt="${m}" onerror="this.remove()">` : '');
  const s = raw.replace(/\s+/g, ' ').trim();
  const i = s.search(NAME_SEP), head = i > 0 ? s.slice(0, i) : '';
  const glue = t => suffix ? `<span class="nowrap">${t}${suffix}</span>` : t;
  const who = (t, cls = '') => `<span class="who${cls}">${t}</span>`; // 分享时选「隐去身份」，.who 会变成色块
  if ([...head].length < 2) return who(render(s)) + suffix;
  const deco = render(s.slice(i)).trim();
  return deco ? who(render(head)) + glue(who(deco, ' deco')) : glue(who(render(head)));
}
const avatarHtml = (p, cls = 'av') => `<div class="${cls}">${esc([...p.name][0] || '?')}${p.avatar ? `<img src="${esc(p.avatar)}" alt="" onerror="this.remove()">` : ''}</div>`;

// 图钉图标（Material Symbols「push_pin」，Apache 2.0）
const PIN_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 9V4h1a1 1 0 0 0 0-2H7a1 1 0 0 0 0 2h1v5c0 1.66-1.34 3-3 3v2h5.97v7l1 1 1-1v-7H19v-2c-1.66 0-3-1.34-3-3z"/></svg>';
function toot(p, t, style = '') {
  return `<div class="toot" style="${style}">${t.pinned ? `<div class="bst pin">${PIN_ICON}置顶嘟文</div>` : ''}${t.boostBy ? `<div class="bst">↻ <span class="who">${esc(t.boostBy)}</span> 转嘟了</div>` : ''}${t.replyTo ? `<div class="bst">↩ 回复 <span class="who">${esc(t.replyTo)}</span></div>` : ''}`
    + `<div class="hd">${avatarHtml(p)}<div class="nm"><span class="n">${p.html ?? `<span class="who">${esc(p.name)}</span>`}</span><small>${esc(p.acct)}</small></div><span class="tm">${esc(t.time)}${t.edited ? ' · 已编辑' : ''}</span></div>`
    + (t.cw ? `<div class="cw"><span>${esc(t.cw)}</span><button>展开</button></div>` : `<div class="tx">${t.html ?? esc(t.text).replace(/\n+/g, '<br>')}</div>`)
    + (t.alt ? '<div class="img"><b>ALT</b></div>' : '')
    + (t.fav != null ? `<div class="ft"><span>回复 <b>${t.reply}</b></span><span>转嘟 <b>${t.boost}</b></span><span>收藏 <b>${t.fav}</b></span></div>` : '')
    + '</div>';
}

// 把引用的那句话在整条嘟文里高亮出来；空白不一致找不到时就不高亮
function highlight(text, quote) {
  const i = quote ? text.indexOf(quote) : -1;
  return i < 0 ? esc(text) : `${esc(text.slice(0, i))}<mark>${esc(quote)}</mark>${esc(text.slice(i + quote.length))}`;
}

// ---------- 落地页 ----------
(function landing() {
  const me = { name: '你', acct: '@you' }, friend = { name: '豆腐脑', acct: '@tofu@alive.bar' };
  $('#pile').innerHTML =
    toot(friend, { boostBy: '你', text: '今年第一条嘟，还记得吗？', time: '1月1日' }, 'left:2cqw;top:0;transform:rotate(-2.5deg)')
    + toot(me, { cw: 'NSFW', time: '周一 09:47' }, 'right:0;top:14cqh;transform:rotate(2deg)')
    + toot(me, { text: '楼下的猫今天也来了。', alt: true, edited: true, time: '03:12' }, 'left:5cqw;top:25cqh;transform:rotate(-1deg)');
  $('#deck').innerHTML = Array.from({ length: 90 }, (_, i) => `<i style="transform:rotate(${((i * 53) % 9 - 4) * .6}deg) translateY(${(i * 29) % 22}px)"></i>`).join('');
})();

const landErr = msg => { $('#landErr').textContent = msg; $('#landErr').classList.toggle('on', !!msg); };
$('#instance').oninput = e => {
  const inst = parseInstance(e.target.value);
  $('#loginBtn').textContent = inst ? `去 ${inst} 登录 →` : '登录毛象 →';
  landErr('');
};
$('#instance').onkeydown = e => { if (e.key === 'Enter') $('#loginBtn').click(); };
// 隐私须知：勾选同意后才能登录；同意过的版本记在本机，下次不必重勾
const PRIVACY_KEY = 'tr-privacy-v1';
try { $('#agree').checked = localStorage.getItem(PRIVACY_KEY) === '1'; } catch {}
const setAgree = on => {
  $('#agree').checked = on;
  try { on ? localStorage.setItem(PRIVACY_KEY, '1') : localStorage.removeItem(PRIVACY_KEY); } catch {}
  if (on) landErr('');
};
$('#agree').onchange = e => setAgree(e.target.checked);
document.querySelectorAll('.privacy-link').forEach(b => b.onclick = e => { e.preventDefault(); $('#privacy').scrollTop = 0; show('privacy'); });
$('#privacyOk').onclick = () => { setAgree(true); show('landing'); };
$('#privacyBack').onclick = () => show('landing');

$('#loginBtn').onclick = async () => {
  const inst = parseInstance($('#instance').value);
  if (!inst) return landErr('请输入你的毛象账号，比如 @you@m.cmx.im');
  if (!$('#agree').checked) return landErr('请先阅读并勾选同意《隐私与数据须知》');
  const existing = getSession();
  if (existing?.instance === inst) return load(existing); // 刚登录过这个实例，不必再授权一次
  $('#loginBtn').disabled = true; $('#loginBtn').textContent = `正在连接 ${inst}…`;
  try { await startLogin(inst); }
  catch (e) {
    $('#loginBtn').disabled = false; $('#loginBtn').textContent = `去 ${inst} 登录 →`;
    landErr(e instanceof MastodonError && e.kind === 'network'
      ? `连不上 ${inst}。检查一下拼写，或者这个实例暂时无法访问。`
      : `${inst} 拒绝了登录请求：${e.message}`);
  }
};

// ---------- 倒带播放（加载页） ----------
function reelPush(text, t) {
  $('#rewDate').textContent = mmdd(t);
  $('#reel').insertAdjacentHTML('afterbegin', `<div class="reel-card"><div class="tx">${esc(text)}</div><div class="tm">${t.getFullYear()}.${mmdd(t)} ${hm(t)}</div></div>`);
  $('#reel').querySelectorAll('.reel-card:nth-child(n+6)').forEach(el => el.remove());
}
const showableText = s => !s.reblog && canShow(s, include) ? stripHtml(s.content).replace(/\s+/g, ' ') : '';

// ---------- 拉取 ----------
let data, stats;

async function load(sess) {
  show('loading');
  const start = new Date(2026, 0, 1), now = new Date();
  $('#loadLab').textContent = '正在倒带';
  $('#rewDate').textContent = mmdd(now);
  $('#rewMeta').textContent = `正在连接 ${sess.instance}`;
  $('#reel').innerHTML = '';

  // 拉到的公开嘟文排队，每 260ms 落下一条；跟不上拉取速度时跳过中间的
  const queue = [];
  const play = setInterval(() => {
    if (queue.length > 24) queue.splice(0, queue.length - 24);
    const s = queue.shift();
    if (s) reelPush(s.text, new Date(s.created_at));
  }, 260);

  try {
    let fetched = 0, countdown = null;
    data = await fetchYear(sess, {
      keepDirect: include.dm,
      // 实例限速（默认每 5 分钟 300 次请求）：显示倒计时，等它恢复后自动继续
      onWait(ms) {
        clearInterval(countdown);
        const until = Date.now() + ms;
        const tick = () => {
          const left = Math.ceil((until - Date.now()) / 1000);
          if (left <= 0) return clearInterval(countdown);
          $('#rewMeta').textContent = `实例限速了，${left} 秒后自动继续（已倒带 ${fmt(fetched)} 条）`;
        };
        tick(); countdown = setInterval(tick, 1000);
      },
      onProgress({ count, oldest, page }) {
        clearInterval(countdown); fetched = count;
        const p = Math.min(1, Math.max(0, (now - oldest) / (now - start)));
        $('#rewMeta').textContent = `已倒带 ${fmt(count)} 条`;
        $('#barFill').style.width = `${p * 100}%`;
        for (const s of page) {
          const text = new Date(s.created_at) >= start && showableText(s);
          if (text) queue.push({ text, created_at: s.created_at });
        }
        if (!queue.length) $('#rewDate').textContent = mmdd(oldest < start ? start : oldest);
      },
    });
  } catch (e) {
    clearInterval(play);
    if (e instanceof MastodonError && e.status === 401) logout();
    show('landing');
    return landErr(e instanceof MastodonError && e.status === 401 ? '登录已过期，请重新登录。' : `拉取嘟文失败：${e.message}`);
  }
  $('#barFill').style.width = '100%';
  $('#rewDate').textContent = '01.01';
  $('#rewMeta').textContent = `倒带完毕，共 ${fmt(data.statuses.length)} 条 · 正在分析`;
  ({ stats, payload: prepared } = await analyze(data));
  // 回复最多的几个人：查一下真实昵称和头像
  if (stats.reply?.length) {
    data.accounts = await fetchAccounts(sess, stats.reply.map(p => p.id)).catch(() => ({}));
    ({ stats, payload: prepared } = await analyze(data));
  }
  if (await persist()) $('#rewMeta').textContent = `倒带完毕，共 ${fmt(data.statuses.length)} 条 · 已保存到本机`;
  setTimeout(() => {
    clearInterval(play);
    if (stats.quiet) startStory(); else showConsent();
  }, 900);
}

// ---------- 本机存档 ----------
let archive = null;
async function persist() {
  archive = { instance: data.instance, me: data.me, includesDm: !!data.includesDm, statuses: data.statuses, accounts: data.accounts || {}, fetchedAt: data.fetchedAt.toISOString(), ai: stats.ai || null };
  return saveArchive(archive);
}
// ---------- 隐私选项 ----------
const INC_BOXES = [['dm', '#incDm', '私信'], ['priv', '#incPriv', '仅关注者'], ['cw', '#incCw', 'CW']];
function syncInclude() {
  for (const [k, sel] of INC_BOXES) $(sel).checked = !!include[k];
  const on = INC_BOXES.filter(([k]) => include[k]).map(([, , name]) => name);
  $('#incSum').textContent = on.length ? `已包含：${on.join('、')}` : '默认只用公开嘟文';
  $('#incHint').textContent = include.dm && archive && !archive.includesDm ? '已保存的数据里没有私信，点「重新拉取」才会加进来' : '';
}
for (const [k, sel] of INC_BOXES) $(sel).onchange = e => {
  include[k] = e.target.checked;
  try { localStorage.setItem(INC_KEY, JSON.stringify(include)); } catch {}
  syncInclude();
};

function showLanding() {
  syncInclude();
  const has = !!archive;
  $('#panel').classList.toggle('has-archive', has);
  $('#panel').classList.toggle('has-ai', !!archive?.ai);
  if (has) {
    $('#resWho').innerHTML = `${nameHtml(archive.me.display_name || archive.me.username, archive.me.emojis)} 的 2026`;
    const t = new Date(archive.fetchedAt);
    $('#resMeta').textContent = `@${archive.me.acct}@${archive.instance} · ${fmt(archive.statuses.length)} 条 · ${t.getMonth() + 1}月${t.getDate()}日 ${hm(t)} 拉取${archive.ai ? ' · 已有 AI 洞见' : ''}`;
  }
  show('landing');
}
// 从本机存档继续：分析期间按钮显示「正在整理」，几万条嘟文时也不会像卡住
async function analyzeArchive(btn) {
  const label = btn.textContent; btn.disabled = true; btn.textContent = '正在整理…';
  data = { ...archive, fetchedAt: new Date(archive.fetchedAt) };
  try { ({ stats, payload: prepared } = await analyze(data)); }
  finally { btn.disabled = false; btn.textContent = label; }
}
$('#resumeBtn').onclick = async () => {
  await analyzeArchive($('#resumeBtn'));
  stats.ai = archive.ai;
  if (stats.ai || stats.quiet) startStory(); else showConsent();
};
$('#refetchBtn').onclick = () => {
  const sess = getSession();
  if (sess?.instance === archive.instance) return load(sess);
  $('#panel').classList.remove('has-archive'); // 登录已失效：回到登录表单，实例已填好
  $('#instance').value = archive.instance; $('#instance').dispatchEvent(new Event('input'));
};
// 重新生成 AI 洞见：沿用已保存的嘟文，回到「让 AI 读一读」页
$('#redoAiBtn').onclick = async () => {
  await analyzeArchive($('#redoAiBtn'));
  showConsent();
};
$('#switchBtn').onclick = () => $('#panel').classList.remove('has-archive');
$('#clearBtn').onclick = async () => {
  await clearArchive();
  logout();
  archive = data = stats = null;
  showLanding();
  toast('已清空这台设备上保存的嘟文、AI 结果和登录状态');
};
$('#homeBtn').onclick = () => showLanding();

// ---------- 交给 AI ----------
let payload, prompt;

function setPayload(p) {
  payload = p;
  prompt = buildChatPrompt(payload);
  const wan = n => n >= 10000 ? `${(n / 10000).toFixed(1)} 万` : fmt(n);
  const kinds = ['公开', aiInclude.priv && '仅关注者', aiInclude.dm && '私信'].filter(Boolean).join('、');
  $('#sizeNote').textContent = `${fmt(payload.toots.length)} 条${kinds}嘟文${aiInclude.cw ? '（含 CW）' : '（不含 CW）'}，约 ${wan(prompt.length)} 字`;
  $('#peekBox').textContent = prompt;
}
for (const [k, key] of [['Priv', 'priv'], ['Cw', 'cw'], ['Dm', 'dm']]) $(`#ai${k}`).onchange = e => {
  aiInclude[key] = e.target.checked;
  setPayload(buildPayload(data, stats, aiInclude));
};
function showConsent() {
  aiInclude = { ...NO_EXTRA };
  for (const k of ['Priv', 'Cw', 'Dm']) $(`#ai${k}`).checked = false;
  // 私信只有在首页勾了、而且这份数据真的拉了私信时才能发
  const dmAvailable = include.dm && data.statuses.some(s => s.visibility === 'direct');
  $('#aiDm').disabled = !dmAvailable; $('#aiDmLabel').classList.toggle('off', !dmAvailable);
  $('#aiDmLabel').title = dmAvailable ? '' : '需要在首页「隐私选项」勾选私信并重新拉取';
  setPayload(prepared || buildPayload(data, stats, aiInclude));
  $('#peekBox').classList.remove('on');
  $('#replyBox').value = ''; $('#replyErr').classList.remove('on');
  show('consent');
}
// 下载 txt：内容太长时粘贴会被截断，改成在 AI 对话里上传文件
$('#txtBtn').onclick = () => {
  const blob = new Blob([prompt], { type: 'text/plain;charset=utf-8' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: '时间线倒带-2026-给AI.txt' });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  $('#pasteBox').classList.add('on');
  toast('已下载：在 AI 对话里上传这个文件并发送', 5000);
};
$('#peekBtn').onclick = () => $('#peekBox').classList.toggle('on');
$('#skipAi').onclick = () => startStory();

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch { // 剪贴板 API 不可用时，退回到选中文字 + execCommand
    const ta = Object.assign(document.createElement('textarea'), { value: text });
    document.body.append(ta); ta.select();
    const ok = document.execCommand('copy'); ta.remove(); return ok;
  }
}
$('#copyBtn').onclick = async () => {
  $('#pasteBox').classList.add('on'); // 先展开粘贴框，不必等剪贴板结果
  const ok = await copyText(prompt);
  toast(ok ? `已复制 ${fmt(prompt.length)} 字，去粘贴给 AI 吧` : '复制失败，请展开「看看内容」手动复制');
};
// 点 AI 图标：链接照常在新标签页打开，同时把内容复制好、展开粘贴框
document.querySelectorAll('.ai-l').forEach(a => a.addEventListener('click', async () => {
  $('#pasteBox').classList.add('on');
  toast(await copyText(prompt) ? `已复制，在 ${a.querySelector('b').textContent} 里粘贴发送吧` : '复制失败，请展开「看看内容」手动复制', 5000);
}));
$('#pasteClip').onclick = async () => {
  try { $('#replyBox').value = await navigator.clipboard.readText(); $('#replyBox').focus(); }
  catch { toast('浏览器不允许读取剪贴板，请长按输入框粘贴'); }
};
$('#useReply').onclick = () => {
  try {
    stats.ai = parseReply($('#replyBox').value, payload);
    persist();
    startStory();
  } catch (e) {
    $('#replyErr').textContent = e.message; $('#replyErr').classList.add('on');
  }
};


// ---------- 故事卡 ----------
let idx = 0, cards = [];
function startStory() { idx = 0; shot = null; show('story'); renderStory(); }

function monthBars(series, { highlight, height } = {}) {
  const vals = series.map(v => v ?? 0), max = Math.max(...vals), min = Math.min(...vals.filter(Boolean), max);
  // 数值都很大、差别很小时（如平均钟点），从最小值附近起画，才看得出变化
  const floor = min > max * 0.6 ? min * 0.9 : 0;
  const hi = highlight ?? vals.indexOf(max);
  return `<div class="months" style="${height ? `height:${height}` : ''}">${vals.map((v, i) => `<div><b class="${i === hi ? 'hi' : ''} ${v === 0 ? 'zero' : ''}" style="height:${max ? Math.max(3, (v - floor) / (max - floor) * 100) : 3}%"></b></div>`).join('')}</div>`
    + `<div class="mlab">${vals.map((_, i) => `<span>${i + 1}</span>`).join('')}</div>`;
}

// 汇总卡用到的数据：故事最后一页和分享链接共用。分享链接只带这些聚合数据，不含任何嘟文正文
function summaryOf(d) {
  const ai = d.ai || {};
  // 昵称里用到的自定义表情最多带 4 个，免得链接太长
  const raw = d.rawName || d.name, e = (d.emojis || []).filter(x => raw.includes(`:${x.shortcode}:`)).slice(0, 4).map(x => [x.shortcode, x.url || x.static_url]);
  return { n: shortName(d.name), nr: raw, e, a: d.acct, av: d.avatar || '', p: ai.persona?.title || d.dataPersona?.title || '', pl: ai.persona?.line || d.dataPersona?.line || '', pf: d.persona || '', w: ai.theme?.word || d.yearWord?.word || '',
    t: d.total, c: d.chars, l: d.likes, h: d.peakHour, m: d.peakMonth, s: d.streak, cl: ai.closing || '' };
}
function profileCard(v) {
  const field = (k, val, ok) => `<div class="pf-field${ok ? ' ok' : ''}"><span>${k}</span><b>${val}</b></div>`;
  return `<div class="sum-fit">
    <div class="profile">
      <div class="pf-banner"><span>2026</span></div>
      <div class="pf-body">
        ${avatarHtml({ name: v.n, avatar: v.av }, 'fav pf-av')}
        <div class="pf-name">${nameHtml(v.nr || v.n, (v.e || []).map(([shortcode, url]) => ({ shortcode, url })))}</div>
        <div class="pf-acct">${esc(v.a)}</div>
        ${v.p ? `<div class="pf-badge">${esc(v.p)}</div>` : ''}
        <div class="pf-bio">${v.pl ? esc(v.pl) : v.p ? `今年的我是「${esc(v.p)}」。` : `今年的我是一只${esc(v.pf)}。`}</div>
        <div class="pf-counts">
          <span><b class="num">${fmt(v.t)}</b>嘟文</span>
          <span><b class="num">${wan(v.c)}</b>字</span>
          <span><b class="num">${wan(v.l)}</b>喜欢</span>
          ${v.w ? `<span class="pf-kw"><b>#${esc(v.w)}</b>关键词</span>` : ''}
        </div>
        <div class="pf-fields">
          ${field('最活跃时间', hourName(v.h))}
          ${field('最活跃月份', `${v.m} 月`)}
          ${field('最长连续', `${v.s} 天每天都在`, true)}
        </div>
      </div>
    </div>
    ${v.cl ? `<div class="pf-pinned">${toot({ name: v.n, acct: v.a, avatar: v.av }, { pinned: true, text: v.cl, time: '2026.12.31' })}</div>` : ''}
    </div>`;
}

function buildCards(d) {
  const asOf = `${d.asOf.getMonth() + 1}.${pad(d.asOf.getDate())}`;
  const myName = nameHtml(d.rawName || d.name, d.emojis);
  const meP = { name: shortName(d.name), html: myName, acct: d.acct, avatar: d.avatar };
  if (d.quiet) return [
    { cls: 'brand', h: `<div class="lab">MASTODON · 2026</div><div class="title" style="margin-top:4cqh;font-size:11cqw">嗨，${nameHtml(d.rawName || d.name, d.emojis, '。')}</div><div class="body" style="margin-top:2cqh">今年的总结，有点短。</div><div class="endrow"><div class="note">${esc(d.acct)}<br>数据截至 ${asOf}</div></div>` },
    { cls: 'white', h: `<div class="lab">全年嘟文</div><div class="row-b" style="margin-top:3cqh"><span class="hero acc">${d.total}</span><span class="unit">条</span></div><div class="quip">今年你发了 ${d.total} 条嘟文。</div>` },
    { cls: 'brand', h: `<div class="lab">MASTODON · 2026</div><div class="verdict" style="font-size:13cqw">2027 年<br>时间线见。</div><div class="endrow"><div class="note">${esc(d.acct)}<br>#2026毛象年度总结</div></div>` },
  ];

  const ai = d.ai || {}, cap = (k, fallback) => ai.captions?.[k] ? esc(ai.captions[k]) : fallback;
  const list = [];

  // 总量 + 第一条嘟
  list.push({ cls: 'white', h: `
    <div class="lab">2026 年，你一共发了</div>
    <div class="total-n"><span class="num">${fmt(d.total)}</span><span>条嘟文</span></div>
    <div class="tri"><div style="flex:${d.original};background:var(--brand)"></div><div style="flex:${d.replies};background:#c9c8ff"></div><div style="flex:${d.boosts};background:var(--ink)"></div></div>
    <div class="cols sm">
      <div><span class="lab"><i class="key" style="background:var(--brand)"></i>原创</span><span class="num">${fmt(d.original)}</span></div>
      <div><span class="lab"><i class="key" style="background:#c9c8ff"></i>回复</span><span class="num">${fmt(d.replies)}</span></div>
      <div><span class="lab"><i class="key" style="background:var(--ink)"></i>转嘟</span><span class="num">${fmt(d.boosts)}</span></div>
    </div>
    ${d.first ? `<div class="lab" style="margin-top:4.5cqh">今年第一条</div><div class="first-toot">${toot(meP, { text: d.first.text, time: `${md(d.first.time)} ${hm(d.first.time)}` })}</div>` : ''}
    <div class="quip">${cap('total', `平均每天 ${d.perDay.toFixed(1)} 条，一共写下 ${fmt(d.chars)} 个字。`)}</div>` });

  // 时间：作息 + 每月曲线
  const heatMax = Math.max(...d.heat);
  list.push({ cls: 'night', h: `
    <div class="lab">你的作息人格</div>
    <div class="persona" style="font-size:12cqw">${d.persona}</div>
    <div class="heat" style="margin:2.5cqh 0 1cqh">${d.heat.map(v => `<i style="opacity:${(0.08 + (v / heatMax) * .92).toFixed(2)}"></i>`).join('')}</div>
    <div class="axis"><span>00</span><span>06</span><span>12</span><span>18</span><span>23 时</span></div>
    <div class="lab" style="margin-top:3.5cqh">每月嘟文</div>
    ${monthBars(d.months, { highlight: d.peakMonth - 1, height: '13cqh' })}
    <div class="pair sm">
      <div><span class="lab">最常出没</span><span class="num">${d.peakHour}<small>点</small></span></div>
      <div><span class="lab">最活跃</span><span class="num acc">${d.peakMonth}<small>月</small></span></div>
      ${d.gap ? `<div><span class="lab">最长沉默</span><span class="num">${d.gap.days}<small>天</small></span></div>` : ''}
    </div>
    <div class="quip">${cap('clock', `你最常在${hourName(d.peakHour)}发嘟；${d.peakMonth} 月发了 ${fmt(d.months[d.peakMonth - 1])} 条，是全年最多的一个月。${d.gap ? `${md(d.gap.from)}起，你有 ${d.gap.days} 天没有发嘟。` : ''}`)}</div>` });

  // AI 洞见
  // 结论 → 解释 → 证据（按月小图、原嘟文）。没有证据时整块垂直居中，不留大片空白
  (ai.insights || []).forEach((ins, i, all) => {
    const evidence = [
      // 有原嘟文作证据时不再画图，避免一屏放不下
      !ins.source && ins.chart && `<div class="lab">${esc(ins.chart.series_label || '')}</div>${monthBars(ins.chart.series, { height: '12cqh' })}`,
      ins.source ? `<div class="ins-toot">${toot(meP, { html: highlight(ins.source.text, ins.quote), time: ins.source.at.replace(/^(\d+)-(\d+)/, (_, m, d) => `${+m}月${+d}日`) })}</div>`
        : ins.quote && `<div class="ins-q">「${esc(ins.quote)}」</div>`,
    ].filter(Boolean).join('');
    list.push({ cls: i % 2 ? 'soft' : 'white', h: `
      <div class="lab">洞见 ${pad(i + 1)} / ${pad(all.length)}</div>
      <div class="title ins-h">${esc(ins.headline)}</div><div class="ins-body">${esc(ins.body)}</div>
      ${evidence ? `<div class="ins-ev">${evidence}</div>` : ''}` });
  });

  if (d.reply.length) {
    const [top, ...rest] = d.reply;
    const peak = top.months ? top.months.indexOf(Math.max(...top.months)) : -1;
    list.push({ h: `
    <div class="lab">今年回复最多的人</div>
    <div class="top-friend">${avatarHtml(top, 'fav')}<div><b>${nameHtml(top.rawName || top.name, top.emojis)}</b><small>${esc(top.acct)}</small></div>
      <div class="top-count"><span class="num">${top.count}</span><span>次回复</span></div></div>
    ${top.months ? `<div class="friend-bars">${monthBars(top.months, { highlight: peak, height: '8cqh' })}</div>` : ''}
    ${top.quote ? `<div class="first-toot friend-toot">${toot(meP, { replyTo: top.name, text: top.quote.text, time: `${md(top.quote.time)} ${hm(top.quote.time)}` })}</div>` : ''}
    ${rest.length ? `<div class="friends">${rest.map((p, i) => `<div class="fr"><span class="rk">${pad(i + 2)}</span>${avatarHtml(p, 'fav')}<div><b>${nameHtml(p.rawName || p.name, p.emojis)}</b><small>${esc(p.acct)}</small></div><span class="num">${p.count}<small>次</small></span></div>`).join('')}</div>` : ''}
    <div class="quip">${cap('people', peak >= 0 ? `你们 ${peak + 1} 月聊得最多，那个月你回复了 TA ${top.months[peak]} 次。` : `这一年，你接<span class="who">${esc(top.name)}</span>的话最多。`)}</div>` });
  }


  if (d.best) list.push({ cls: 'soft', h: `
    <div class="lab">年度高光</div>
    <div class="title" style="margin-top:1.5cqh">你今年最出圈的<br>一条嘟</div>
    <div style="margin:4cqh 0 0;transform:rotate(1.5deg)">${toot(meP, { text: d.best.text, time: md(d.best.time), fav: d.best.fav, boost: d.best.boost, reply: d.best.reply })}</div>
    <div class="quip">${cap('best', d.best.times >= 2 ? `你平时一条嘟平均收到 ${d.best.usual} 次收藏和转嘟，这一条是它的 ${d.best.times} 倍。` : '这一条，是你今年被最多人看见的一次。')}</div>` });

  // 关键词：有 AI 时用它从候选词里挑的（数字 = 提到它的嘟文条数），否则用词频
  const picked = ai.keywords?.length > 0;
  // 大字用最有代表性的词，其余按次数从多到少排
  const words = picked ? [ai.keywords[0], ...ai.keywords.slice(1).sort((a, b) => b[1] - a[1])] : d.words;
  const wordText = w => /^[a-z]{1,3}$/.test(w) ? w.toUpperCase() : w; // ai → AI
  const theme = ai.theme, from = new Set(theme?.from || []);
  const ticLine = d.tic ? `<div class="tic-line">年度口头禅「${esc(d.tic.phrase)}」· ${d.tic.count} 次 · 最常在${d.tic.when}</div>` : '';
  const chip = w => `<span class="${from.has(w[0]) ? 'hit' : ''}">${esc(wordText(w[0]))}<span class="num">${w[1]}</span></span>`;
  if (theme) list.push({ cls: 'white', h: `
    <div class="theme">
      <div class="lab">年度关键词</div>
      <div class="theme-word" style="font-size:${Math.min(24, 80 / [...theme.word].length).toFixed(1)}cqw">${esc(theme.word)}</div>
      <div class="theme-line">${esc(theme.line)}</div>
    </div>
    <div class="kw-bridge"><span class="lab">它藏在你今年最常说的词里</span></div>
    <div class="chips center">${words.map(chip).join('')}</div>
    <div class="note" style="text-align:center;margin-top:1.4cqh">数字为提到该词的嘟文条数${from.size ? ' · 紫色是撑起年度关键词的词' : ''}</div>
    ${ticLine}` });
  // 没有 AI：按「贯穿全年」挑出的年度关键词，配一句自己的原话当例句，像查词典
  else if (d.yearWord) list.push({ cls: 'white', h: `
    <div class="theme">
      <div class="lab">年度关键词</div>
      <div class="theme-word" style="font-size:${Math.min(24, 80 / [...d.yearWord.word].length).toFixed(1)}cqw">${esc(wordText(d.yearWord.word))}</div>
      <div class="dict-def">你的 2026：${d.yearWord.months} 个月里都提到它，一共 ${d.yearWord.total} 条</div>
      ${d.yearWord.example ? `<div class="theme-line">「${esc(d.yearWord.example)}」</div>` : ''}
    </div>
    <div class="kw-bridge"><span class="lab">你今年最常说的词</span></div>
    <div class="chips center">${words.filter(w => w[0] !== d.yearWord.word && !GENERIC.has(toSimp(w[0]))).slice(0, 6).map(chip).join('')}</div>
    ${ticLine}` });
  else if (words.length) list.push({ cls: 'white', h: `
    <div class="lab">你今年最常说的词</div>
    <div class="big-word"><b>${esc(wordText(words[0][0]))}</b><span class="note"><span class="num" style="font-size:7cqw;color:var(--fg)">${words[0][1]}</span> 条嘟文提到</span></div>
    <div class="chips">${words.slice(1).map(chip).join('')}</div>
    <div class="tags">${[...d.tags, ...d.emoji].map(esc).join('　')}</div>
    <div class="quip">${cap('words', `「${esc(wordText(words[0][0]))}」是你今年说得最多的词。`)}</div>` });

  // 年度人格：做成一张盖了章的「鉴定书」纸卡，依据列在下面。有 AI 用 AI 的，没有就用数据算出来的
  const per = ai.persona || d.dataPersona;
  if (per) list.push({ cls: 'soft', h: `
    <div class="lab">${ai.persona ? 'AI 读完你的 2026，觉得你是' : '按你这一年的数据，你是'}</div>
    <div class="cert">
      <div class="cert-hd"><span>年度人格鉴定</span><span>No.2026</span></div>
      <div class="cert-title" style="font-size:${Math.min(12.5, 68 / [...per.title].length).toFixed(1)}cqw">${esc(per.title)}</div>
      ${per.line ? `<div class="cert-line">${esc(per.line)}</div>` : ''}
      <div class="cert-ft">${avatarHtml(meP, 'fav')}<div><b>${myName}</b><small>${esc(d.acct)}</small></div></div>
      <div class="stamp"><small>时间线倒带</small><b>2026</b><small>${ai.persona ? '已鉴定' : '数据鉴定'}</small></div>
    </div>
    ${per.reasons?.length ? `<div class="lab" style="margin-top:3cqh">鉴定依据</div><div class="reasons">${per.reasons.map((r, i) => `<div><span>${pad(i + 1)}</span>${esc(r)}</div>`).join('')}</div>` : ''}` });

  // 最后一页：做成毛象个人主页的样子——横幅、头像、简介、计数、资料字段
  // 最后一页底部放显眼的分享按钮；存图时隐藏（no-shot）
  list.push({ h: profileCard(summaryOf(d)) + `
    <div class="sum-share no-shot${d.ai ? '' : ' two'}"><button class="btn" data-share>分享我的 2026 →</button>${d.ai ? '' : '<button class="btn line" data-ai>让 AI 读一读</button>'}</div>
    <div class="credit no-shot">觉得有意思？<button data-tip>打赏作者</button></div>` });

  list.unshift({ cls: 'brand', h: `
    <div class="lab">MASTODON · 2026 年度总结</div>
    <div class="hero acc" style="font-size:36cqw;margin-top:4cqh">2026</div>
    <div class="title" style="margin-top:4cqh">${nameHtml(d.rawName || d.name, d.emojis, '，')}<br>你的 2026，<br>倒带完毕。</div>
    <div class="cover-stack"><i></i><i></i><div class="toot"><div class="hd">${avatarHtml(meP)}<div class="nm"><span class="n">${myName}</span><small>${esc(d.acct)}</small></div><span class="tm">${fmt(d.total)} 条</span></div><b></b><b></b><b></b></div></div>
    <div class="endrow" style="margin-top:3cqh"><div class="note">数据截至 ${asOf} · 共 ${list.length + 1} 页<span class="no-shot"> · 点右侧或左滑翻页</span></div></div>` });
  return list;
}

function renderStory() {
  cards = buildCards(stats);
  const c = cards[idx];
  $('#tbName').innerHTML = nameHtml(stats.rawName || stats.name, stats.emojis);
  $('#cards').innerHTML = cards.map((c, i) => `<div class="card ${c.cls || ''} ${i === idx ? 'on' : ''}">${c.h}</div>`).join('');
  $('#prog').innerHTML = cards.map((_, i) => `<i class="${i < idx ? 'done' : i === idx ? 'cur' : ''}"></i>`).join('');
  $('#story').className = 'screen on ' + (c.cls || ''); // 控件跟随当前卡片配色
  fitSummary();
  $('#cards .card.on [data-share]')?.addEventListener('click', () => $('#shareBtn').click());
  // 没用 AI 的人：最后一页提示可以让 AI 读一读，点了回到 AI 页（沿用已经分析好的数据）
  $('#cards .card.on [data-ai]')?.addEventListener('click', () => showConsent());
  $('#cards .card.on [data-tip]')?.addEventListener('click', openTip);
}
// 不自动播放：点左右两侧、左右滑动或方向键翻页
function go(n) { const ni = idx + n; if (ni < 0 || ni >= cards.length) return; idx = ni; renderStory(); }

let swipedAt = 0;
$('#next').onclick = () => { if (Date.now() - swipedAt > 400) go(1); };
$('#prev').onclick = () => { if (Date.now() - swipedAt > 400) go(-1); };
let touch = null;
$('#story').addEventListener('touchstart', e => { touch = e.target.closest('.sheet') ? null : { x: e.touches[0].clientX, y: e.touches[0].clientY }; }, { passive: true });
$('#story').addEventListener('touchend', e => {
  if (!touch) return;
  const dx = e.changedTouches[0].clientX - touch.x, dy = e.changedTouches[0].clientY - touch.y;
  touch = null;
  if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5) { swipedAt = Date.now(); go(dx < 0 ? 1 : -1); }
});
document.onkeydown = e => { if (!$('#story').classList.contains('on')) return; if (e.key === 'ArrowRight') go(1); if (e.key === 'ArrowLeft') go(-1); };

// ---------- 分享 ----------
const siteUrl = () => location.origin + '/';
let shareLink = '';
// 默认生成短链接 /s/<id>；服务不可用时退回把数据放在 # 后面的长链接
// 隐去身份：链接里不放账号（打开的人看到色块），图片里昵称、账号、头像变色块
const anonOf = v => ({ ...v, n: '', nr: '', e: [], a: '', av: '' });
async function shareLinkFor(withCard) {
  if (!withCard) return siteUrl();
  const v = summaryOf(stats);
  const code = await encodeSummary($('#shareAnon').checked ? anonOf(v) : v);
  try { return `${siteUrl()}s/${await createShortLink(code)}`; }
  catch (e) { console.warn(e); return siteUrl() + SHARE_PREFIX + code; }
}
function defaultShareText(v, link) {
  const who = v.p ? `「${v.p}」` : `一只${v.pf}`;
  return `我的毛象 2026 倒带完毕：今年的我是${who}${v.w ? `，年度关键词「${v.w}」` : ''}。一共发了 ${fmt(v.t)} 条嘟文、写下 ${fmt(v.c)} 字，收获 ${fmt(v.l)} 个喜欢${v.s >= 2 ? `，最长连续 ${v.s} 天每天都在嘟` : ''}。\n\n来倒带你的 2026 → ${link}\n\n#2026毛象年度总结`;
}
const closeShare = () => { $('#shareSheet').classList.remove('on'); $('#cards').classList.remove('anon'); };
$('#shareBtn').onclick = async () => {
  $('#cards').classList.toggle('anon', $('#shareAnon').checked); // 面板后面的卡片也预览成色块
  $('#shareSheet').classList.add('on');
  previewShot();
  shareLink = await shareLinkFor($('#shareCard').checked);
  $('#shareText').value = defaultShareText(summaryOf(stats), shareLink);
};
$('#shareBg').onclick = $('#shareClose').onclick = closeShare;
// 切换是否附带汇总卡 / 隐去身份：只替换文字里的链接，保留用户改过的其他文字
$('#shareAnon').onchange = () => { $('#cards').classList.toggle('anon', $('#shareAnon').checked); previewShot(); $('#shareCard').onchange(); };
$('#shareCard').onchange = async () => {
  const next = await shareLinkFor($('#shareCard').checked);
  const t = $('#shareText').value;
  $('#shareText').value = t.includes(shareLink) ? t.split(shareLink).join(next) : `${t}\n${next}`;
  shareLink = next;
};
$('#shareCopy').onclick = async () => toast(await copyText($('#shareText').value) ? '已复制，去粘贴吧' : '复制失败，请手动选中文字复制');
// 发到毛象：实例的发嘟页没法接收外部图片，所以先把分享图放进剪贴板，再打开填好文字的发嘟页，粘贴一下就附上了。
// 复制和打开都要在点击的当下发生（浏览器只在用户操作时允许），图片用 Promise 交给剪贴板
$('#shareMasto').onclick = () => {
  let copied = Promise.resolve(false);
  try {
    if (window.ClipboardItem && navigator.clipboard?.write) {
      copied = navigator.clipboard.write([new ClipboardItem({ 'image/png': currentCardFile().then(f => f) })]).then(() => true, () => false);
    }
  } catch {}
  window.open(`https://${data.instance}/share?text=${encodeURIComponent($('#shareText').value)}`, '_blank', 'noopener');
  copied.then(ok => toast(ok ? '分享图已复制：在发嘟框里粘贴就能附上' : '图片没能复制，可以先「保存图片」再在发嘟页添加', 6000));
};

// 分享图：打开面板（或切换「隐去身份」）时就生成并显示，保存 / 系统分享直接用这张
let shot = null; // { key, file, url }
const shotKey = () => `${idx}|${$('#shareAnon').checked}`;
async function currentCardFile() {
  const key = shotKey();
  if (shot?.key === key) return shot.file;
  await document.fonts?.ready; fitSummary(); // 字体还没下完就截，文字会偏宽、换行不同；先等字体，再按最终排版截
  const blob = await cardToBlob($('#cards .card.on'), { anon: $('#shareAnon').checked, refit: fitSummary });
  const file = new File([blob], `时间线倒带-2026-${pad(idx + 1)}.png`, { type: 'image/png' });
  if (shot) URL.revokeObjectURL(shot.url);
  shot = { key, file, url: URL.createObjectURL(file) };
  return file;
}
let shotJob = null;
async function previewShot() {
  const box = $('#shotBox'), key = shotKey();
  if (shot?.key === key) { $('#shotImg').src = shot.url; box.classList.add('ready'); return; }
  box.classList.remove('ready'); $('#shotWait').textContent = '正在生成图片…';
  const job = shotJob = currentCardFile();
  try { await job; if (shotJob === job && shot?.key === key) { $('#shotImg').src = shot.url; box.classList.add('ready'); } }
  catch (e) { console.error(e); if (shotJob === job) $('#shotWait').textContent = '图片生成失败，可以直接截屏'; }
}
// 手机：用系统分享面板（里面有「存储图像 / 保存到相册」）；电脑：直接下载
const isPhone = matchMedia('(pointer: coarse)').matches && !!navigator.canShare;
if (isPhone) { $('#shareImg').textContent = '保存到相册'; $('#shotHint').textContent = '在弹出的面板里选「存储图像」，或长按图片保存'; }
$('#shareImg').onclick = async () => {
  try {
    const file = await currentCardFile();
    if (isPhone && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file] }); } catch (e) { if (e.name !== 'AbortError') toast('没能打开分享面板，可以长按图片保存'); }
      return;
    }
    const a = Object.assign(document.createElement('a'), { href: shot.url, download: file.name });
    a.click(); toast('图片已保存');
  } catch (e) { console.error(e); toast('图片生成失败，可以直接截屏'); }
};

// 手机上调起系统分享：能带图就带图，否则只分享文字和链接
$('#shareNative').onclick = async () => {
  const text = $('#shareText').value;
  if (!navigator.share) return toast(await copyText(text) ? '这个浏览器不支持系统分享，已复制文字' : '这个浏览器不支持系统分享');
  try {
    let file = null;
    try { file = await currentCardFile(); } catch (e) { console.error(e); }
    await navigator.share(file && navigator.canShare?.({ files: [file] }) ? { files: [file], text } : { text });
  } catch (e) { if (e.name !== 'AbortError') toast('分享没有成功'); }
};

// ---------- 打赏：微信 / 支付宝收款码；海外走 Stripe（服务端没配置 Stripe 时只显示收款码） ----------
let tipAmount = 5, intlChecked = false;
const setTipAmount = n => { tipAmount = n; $('#tipPay').textContent = `用 Stripe 打赏 US$${n} →`; };
function switchTip(tab) {
  document.querySelectorAll('#tipTabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  document.querySelectorAll('.tip-pane').forEach(p => p.classList.toggle('on', p.dataset.pane === tab));
}
async function openTip() {
  $('#tipSheet').classList.add('on');
  if (intlChecked) return;
  intlChecked = true;
  const ok = await fetch('/api/tip', { signal: AbortSignal.timeout(5000) }).then(r => r.ok && r.json()).then(r => r?.enabled).catch(() => false);
  $('#tipTabs').classList.toggle('single', !ok); // 海外不可用：只剩收款码，不显示切换
}
document.querySelectorAll('#tipTabs button').forEach(b => b.onclick = () => switchTip(b.dataset.tab));
document.querySelectorAll('.tip-amts button').forEach(b => b.onclick = () => {
  document.querySelectorAll('.tip-amts button, .tip-custom').forEach(x => x.classList.remove('on'));
  b.classList.add('on'); $('#tipCustom').value = ''; setTipAmount(+b.dataset.amt);
});
$('#tipCustom').oninput = e => {
  const n = Math.round(+e.target.value);
  if (!n) return;
  document.querySelectorAll('.tip-amts button').forEach(x => x.classList.remove('on'));
  $('.tip-custom').classList.add('on'); setTipAmount(Math.min(999, Math.max(1, n)));
};
$('#tipPay').onclick = async () => {
  $('#tipPay').disabled = true;
  try {
    const r = await fetch('/api/tip', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ amount: tipAmount }) }).then(r => r.json());
    if (r.url) location.href = r.url; else toast(r.error || '暂时打不开付款页，可以用微信 / 支付宝');
  } catch { toast('暂时打不开付款页，可以用微信 / 支付宝'); }
  finally { $('#tipPay').disabled = false; }
};
$('#tipBg').onclick = $('#tipClose').onclick = () => $('#tipSheet').classList.remove('on');

// 别人打开分享链接：只读展示汇总卡
async function showShared(hash) {
  let v;
  try { v = await decodeShareHash(hash); } catch (e) { console.error(e); }
  if (!v) return false;
  const anon = !v.a; // 分享的人选了隐去身份：用占位文字撑出色块的长度
  if (anon) Object.assign(v, { n: '某位嘟友', nr: '某位毛象嘟友', a: '@someone@mastodon' });
  $('#sharedCard').classList.toggle('anon', anon);
  const render = () => { $('#sharedCard').innerHTML = profileCard(v); fitShared(); };
  render(); show('shared'); fitShared();
  // 新格式链接不带头像和昵称：先用首字母顶着，查到公开资料再换上
  if (!v.av && !anon) lookupProfile(v.a).then(p => {
    if (!p) return;
    const name = p.nr.replace(/:[\w-]+:/g, '').trim();
    Object.assign(v, { nr: p.nr, e: p.e, av: p.av, n: name ? shortName(name) : v.n });
    render();
  }).catch(() => {});
  return true;
}
// 一屏放下：内容超出时把整张卡等比缩小（称号、结束语长短不一，屏幕也有矮有高）
// 内容超出时等比缩小。按「内容实际的下边缘 + 底部留白」算超出多少（内容溢出时 scrollHeight 不含底部留白，会算少）；
// 缩小后文字会重新换行、高度跟着变，所以多算几轮
function fitBox(container, box) {
  if (!container || !box) return;
  box.style.zoom = 1;
  for (let i = 0; i < 4; i++) {
    const cs = getComputedStyle(container), top = container.getBoundingClientRect().top - container.scrollTop;
    const flow = [...container.children].filter(k => { const s = getComputedStyle(k); return s.display !== 'none' && s.position !== 'absolute'; });
    const bottom = Math.max(...flow.map(k => k.getBoundingClientRect().bottom - top));
    const over = bottom + parseFloat(cs.paddingBottom) - container.clientHeight;
    if (over <= 1) break;
    const z = parseFloat(box.style.zoom) || 1, h = box.getBoundingClientRect().height;
    box.style.zoom = Math.max(0.6, z * (1 - over / h)).toFixed(3);
  }
}
function fitShared() { if ($('#shared').classList.contains('on')) fitBox($('#shared'), $('#sharedCard')); }
// 汇总页内容最多（长昵称、置顶嘟文、分享按钮），放不下时同样等比缩小
function fitSummary() { const c = $('#cards .card.on'); if (c?.querySelector('.sum-fit')) fitBox(c, c.querySelector('.sum-fit')); }
const refit = () => { fitShared(); fitSummary(); };
addEventListener('resize', refit);
document.fonts?.ready.then(refit);
// 中文字体按字分片、用到才下载：新的字加载完后文字会变高，要重新算一次
document.fonts?.addEventListener?.('loadingdone', refit);

// ---------- 启动：只有从授权页回来时才自动拉取；刷新则停在落地页 ----------
const prev = getSession();
if (prev) { $('#instance').value = prev.instance; $('#instance').dispatchEvent(new Event('input')); }
async function boot() {
  try { archive = await loadArchive(); const sess = await finishLogin(); if (sess) load(sess); else showLanding(); }
  catch (e) { showLanding(); landErr(e.message); }
}
// 带分享码打开时先展示别人的汇总卡；点「倒带我的 2026」再进入正常流程
// Stripe 付款完成后回来
if (new URLSearchParams(location.search).get('tip') === 'thanks') { history.replaceState(null, '', siteUrl()); setTimeout(() => toast('收到你的打赏啦，谢谢你！', 5000), 600); }
const shortId = location.pathname.match(/^\/s\/([\w-]{7})\/?$/)?.[1];
const sharedCode = /^#[rs]=/.test(location.hash) && location.hash;
$('#sharedGo').onclick = () => { history.replaceState(null, '', siteUrl()); boot(); };
const notFound = msg => { history.replaceState(null, '', siteUrl()); boot(); if (msg) toast(msg, 4000); };
if (shortId) fetchShortLink(shortId).catch(() => null)
  .then(code => code ? showShared(SHARE_PREFIX + code) : false)
  .then(ok => { if (!ok) notFound('这个分享链接找不到了，可能已经过期'); });
else if (sharedCode) showShared(sharedCode).then(ok => { if (!ok) notFound(); });
else boot();
