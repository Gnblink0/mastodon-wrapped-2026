// 从嘟文计算年度统计。纯函数，不碰 DOM，可以在 Node 里测试。
// 隐私：私信在拉取时已丢弃；「仅关注者」嘟文只参与计数，正文、关键词都不会用到；带 CW 的嘟文正文不展示。

const DAY = 86400_000;
export const SHOWABLE = new Set(['public', 'unlisted']);
// 哪些嘟文的正文能被展示 / 分析。默认只有公开和不公开、且没有 CW 的；用户可以分别勾选放宽：
//   dm 私信（不勾时拉取阶段就丢弃）、priv 仅关注者可见、cw 带内容警告的
export const NO_EXTRA = { dm: false, priv: false, cw: false };
export const visOk = (s, opt = NO_EXTRA) => SHOWABLE.has(s.visibility) || (opt.priv && s.visibility === 'private') || (opt.dm && s.visibility === 'direct');
export const canShow = (s, opt = NO_EXTRA) => visOk(s, opt) && (!s.spoiler_text || opt.cw);

// 繁体用户也要过滤停用词：先把常见繁体字转成简体再查表（显示时仍是原文）
const T2S = new Map([...'這個們麼沒現說時樣還會對後經過讓從裡裏點開覺頭種東歡實際應該無嗎為來與並卻將當於兒誰陣邊問題機關傳記錄見話聽讀寫買賣場長門間電車給絕準備發認識總導較雖況據進衝衛處嚴兩幾類學習歲號網頁貓熱鬧錢錯難帶動態變體專業團條試'].map((c, i) => [c, '这个们么没现说时样还会对后经过让从里里点开觉头种东欢实际应该无吗为来与并却将当于儿谁阵边问题机关传记录见话听读写买卖场长门间电车给绝准备发认识总导较虽况据进冲卫处严两几类学习岁号网页猫热闹钱错难带动态变体专业团条试'[i]]));
export const toSimp = w => [...w].map(c => T2S.get(c) || c).join('');
const STOPWORDS = new Set(('的 了 是 我 你 他 她 它 们 这 那 就 都 也 和 在 有 不 没 吗 吧 啊 呢 哦 嗯 呀 么 什么 怎么 一个 一下 一些 这个 那个 这样 那样 自己 我们 你们 他们 '
  + '还是 但是 因为 所以 如果 然后 就是 可以 没有 不是 还有 已经 现在 今天 时候 觉得 知道 真的 感觉 其实 可能 应该 一样 东西 为什么 '
  + '也是 也不 一直 有点 有没有 不过 而且 或者 只是 这么 那么 好像 大家 别人 一定 不会 不能 不要 需要 开始 发现 看到 出来 起来 一起 这种 那种 '
  + '很多 太多 非常 特别 比较 一点 最近 以后 之前 之后 时间 事情 问题 还在 不想 不了 可是 只有 这里 那里 哪里 怎么办 是不是 有人 一次 每天 '
  + 'the a an and or of to in is it for on with that this be are was i you my me https http com www').split(' '));

// 由这些字组成的词（我的、都是、他们、这个……）基本都是虚词
const FUNCTION_CHARS = new Set('我你他她它们的了是都也在有就不没很还又再这那个些么吗吧呢啊哦嗯呀和与或及而且但却并被把让给对从向到于以之其此所得地着过才只最更太挺真好要会能可想去来说看做'.split(''));
for (const w of ('甚至 结果 本人 然而 虽然 已经 直接 确实 完全 一般 大概 估计 似乎 果然 居然 竟然 终于 总是 依然 仍然 认为 表示 所有 一切 任何 每个 各种 人家 地方 明天 昨天 今年 去年 以前 接着 即使 原来 不然 毕竟 反正 简直 真是 而是 正是 于是 一种 有些 多少 东西 时候 今天 现在 '
  + '除了 根本 完全 绝对 简直 到底 难道 至少 尤其 几乎 一般 基本 基本上 总是 通常 从来 从不 根本不 只要 只能 只好 不如 不然 否则 何况 况且 即使 哪怕 无论 不管 总之 总之 所以说 其次 首先 然而 于是 因此 结果 本身 自然 当然 果然 倒是 还好 好在 幸好 难怪 怪不得 一边 一面 '
  + '这次 那次 当时 这边 那边 之类 以及 还要 还会 还能 不用 不好 不行 不错 一样 然后 而已 罢了 怎样 如何 为了 关于 对于 根据 通过 进行 出现 使用 包括 可以 那些 这些 哈哈').split(' ')) STOPWORDS.add(w);

// 字数：中日韩文字按字计，其他语言（英文等用空格分词的）按单词计
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;
export function countWords(text) {
  const cjk = (text.match(CJK) || []).length;
  const words = (text.replace(CJK, ' ').match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) || []).length;
  return cjk + words;
}

// 去掉昵称里的自定义 emoji 短代码（:blobcat:）
export const cleanName = (name, fallback) => (name || '').replace(/:[\w-]+:/g, '').replace(/\s+/g, ' ').trim() || fallback;

// links: 'short' 按毛象自己的方式缩短链接（github.com/xxx…）；'drop' 去掉所有链接、@ 和标签
// 同一条嘟文会被统计、人格、AI 信号反复处理；把去 HTML 和分词的结果缓存起来，几万条嘟文时快很多
const memo = (cache, key, make) => { let v = cache.get(key); if (v === undefined) { v = make(); if (cache.size > 200_000) cache.clear(); cache.set(key, v); } return v; };
const stripCache = new Map(), tokenCache = new Map();
export function stripHtml(html = '', { links = 'short' } = {}) {
  return memo(stripCache, links + html, () => stripHtmlRaw(html, links));
}
function stripHtmlRaw(html, links) {
  const h = links === 'drop'
    ? html.replace(/<a\b[^>]*>[\s\S]*?<\/a>/gi, ' ')
    : html.replace(/<span class="invisible">[\s\S]*?<\/span>/gi, '').replace(/<span class="ellipsis">([\s\S]*?)<\/span>/gi, '$1…');
  return h
    .replace(/(^|[^\d]):[\w]{2,}:(?!\d)/g, '$1') // 毛象自定义表情短代码（:blobcat:）
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>\s*<p>/gi, '\n\n').replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&')
    .trim();
}

const kindOf = s => s.reblog ? 'boost' : s.in_reply_to_id ? 'reply' : 'original';
export const topN = (map, n) => [...map].sort((a, b) => b[1] - a[1]).slice(0, n);
export const inc = (map, k, by = 1) => map.set(k, (map.get(k) || 0) + by);
const dayIndex = d => (d.getDay() + 6) % 7; // 周一 = 0

function personaOf(hours, total) {
  const share = (from, to) => hours.slice(from, to).reduce((a, b) => a + b, 0) / total;
  if (share(0, 5) >= 0.2) return '夜猫子';
  if (share(5, 9) >= 0.2) return '早起鸟';
  if (share(9, 18) >= 0.55) return '白天在线';
  if (share(18, 24) >= 0.5) return '晚间选手';
  return '全天候';
}

const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
// 把一段文字切成可统计的词：跳过单字（多为虚词）、纯数字和停用词
export function tokenize(text) { return memo(tokenCache, text, () => tokenizeRaw(text)); }
function tokenizeRaw(text) {
  const clean = text.replace(/https?:\/\/\S+/g, ' ').replace(/[@#][\w\u4e00-\u9fff.@-]+/g, ' ');
  const out = [];
  for (const { segment, isWordLike } of segmenter.segment(clean)) {
    const w = segment.toLowerCase();
    const sw = toSimp(w);
    if (isWordLike && w.length >= 2 && !/^\d+$/.test(w) && !STOPWORDS.has(sw) && ![...sw].every(c => FUNCTION_CHARS.has(c))) out.push(w);
  }
  return out;
}

// 关键词统一按「提到这个词的嘟文条数」算：一条嘟文里说几遍都只算一条；链接文字不算
// （年度关键词、AI 候选词也用同一口径：见 persona.js / signals.js）
export const wordSource = s => stripHtml(s.content, { links: 'drop' });
function keywords(texts) {
  const words = new Map();
  for (const t of texts) for (const w of new Set(tokenize(t))) inc(words, w);
  return topN(words, 9);
}

// 这条嘟的互动（收藏 + 转嘟）和平时一条嘟相比是多少倍
function vsUsual(s, pool) {
  const avg = pool.reduce((n, x) => n + x.favourites_count + x.reblogs_count, 0) / pool.length;
  return { usual: Math.round(avg * 10) / 10, times: avg ? Math.round((s.favourites_count + s.reblogs_count) / avg) : 0 };
}

export function computeStats({ instance, me, statuses, accounts = {}, fetchedAt = new Date() }, opt = NO_EXTRA) {
  if (!opt.dm) statuses = statuses.filter(s => s.visibility !== 'direct'); // 没勾私信：哪怕存档里有，也完全不参与
  // 本站用户的 acct 不带域名，统一补全成 @user@实例
  const fullAcct = acct => `@${acct.includes('@') ? acct : `${acct}@${instance}`}`;
  const total = statuses.length;
  const base = {
    name: cleanName(me.display_name, me.username), rawName: me.display_name || me.username, emojis: me.emojis || [], acct: fullAcct(me.acct), avatar: me.avatar || me.avatar_static, // 动图头像用原版，才会动
    total, asOf: fetchedAt,
  };
  if (total < 10) return { ...base, quiet: true };

  const own = statuses.filter(s => !s.reblog);
  const counts = { original: 0, reply: 0, boost: 0 };
  const hours = Array(24).fill(0), heat = Array(7 * 24).fill(0), months = Array(12).fill(0);
  for (const s of statuses) {
    counts[kindOf(s)]++;
    const d = new Date(s.created_at);
    hours[d.getHours()]++; heat[dayIndex(d) * 24 + d.getHours()]++; months[d.getMonth()]++;
  }

  // 字数：本人写的全部文字（含仅关注者，只计数）
  const chars = own.reduce((n, s) => n + countWords(stripHtml(s.content, { links: 'drop' })), 0);
  // 收获喜欢：本人嘟文收到的收藏总数
  const likes = own.reduce((n, s) => n + (s.favourites_count || 0), 0);
  // 最长连续天数：每天都至少发了一条（本地日期）
  const days = [...new Set(statuses.map(s => { const d = new Date(s.created_at); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); }))].sort((a, b) => a - b);
  let streak = days.length ? 1 : 0, run = 1;
  for (let i = 1; i < days.length; i++) { run = days[i] - days[i - 1] === DAY ? run + 1 : 1; streak = Math.max(streak, run); }

  // 可以展示正文的嘟文：公开 / 不公开，且没有 CW
  const showable = own.filter(s => canShow(s, opt));
  const asToot = s => ({
    text: stripHtml(s.content), time: new Date(s.created_at), url: s.url,
    fav: s.favourites_count, boost: s.reblogs_count, reply: s.replies_count,
  });
  const chrono = [...showable].sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  const firstOriginal = chrono.find(s => !s.in_reply_to_id) || chrono[0];
  const best = [...showable].sort((a, b) => (b.favourites_count + b.reblogs_count) - (a.favourites_count + a.reblogs_count))[0];

  // 最长沉默：相邻两条嘟文之间的最大间隔
  const times = statuses.map(s => +new Date(s.created_at)).sort((a, b) => a - b);
  let gap = null;
  for (let i = 1; i < times.length; i++) {
    const days = Math.floor((times[i] - times[i - 1]) / DAY);
    if (!gap || days > gap.days) gap = { days, from: new Date(times[i - 1]), to: new Date(times[i]) };
  }

  // 社交圈：回复别人最多的人、转嘟最多的人
  const replyTo = new Map(), people = new Map(), repliesTo = new Map();
  for (const s of own) {
    if (!s.in_reply_to_account_id || s.in_reply_to_account_id === me.id) continue;
    const m = s.mentions?.find(x => x.id === s.in_reply_to_account_id);
    if (!m) continue;
    people.set(m.id, { name: m.username, acct: fullAcct(m.acct), url: m.url });
    inc(replyTo, m.id);
    if (!repliesTo.has(m.id)) repliesTo.set(m.id, []);
    repliesTo.get(m.id).push(s);
  }
  // 头号嘟友：每月回复次数，以及引用一条你回复 TA 的话（公开、无 CW；互动最多的，其次挑长度适中的）
  const friendDetail = id => {
    const list = repliesTo.get(id) || [];
    const months = Array(12).fill(0);
    for (const s of list) months[new Date(s.created_at).getMonth()]++;
    const text = s => stripHtml(s.content).replace(/^(@\S+\s*)+/, '').replace(/\s+/g, ' ').trim();
    const pick = list.filter(s => canShow(s, opt) && [...text(s)].length >= 6)
      .sort((a, b) => (b.favourites_count - a.favourites_count) || (Math.abs(40 - [...text(a)].length) - Math.abs(40 - [...text(b)].length)))[0];
    return { months, quote: pick && { text: text(pick), time: new Date(pick.created_at) } };
  };
  const boosted = new Map();
  for (const s of statuses) {
    if (!s.reblog || s.reblog.account.id === me.id) continue;
    const a = s.reblog.account;
    people.set(a.id, { name: cleanName(a.display_name, a.username), rawName: a.display_name || a.username, emojis: a.emojis || [], acct: fullAcct(a.acct), url: a.url, avatar: a.avatar_static });
    inc(boosted, a.id);
  }
  // 有查到的账号资料时，用真实昵称和头像
  const reply = topN(replyTo, 10).map(([id, c]) => {
    const a = accounts[id];
    return { id, ...people.get(id), ...(a && { name: cleanName(a.display_name, a.username), rawName: a.display_name || a.username, emojis: a.emojis || [], avatar: a.avatar || a.avatar_static }), count: c };
  });
  if (reply[0]) Object.assign(reply[0], friendDetail(reply[0].id));
  const [boostTopId, boostTopCount] = topN(boosted, 1)[0] || [];

  // 关键词、标签、emoji：只用公开 / 不公开的嘟文
  const texts = own.filter(s => canShow(s, opt)).map(wordSource); // 和卡片能展示的嘟文同一范围（默认公开、不公开、无 CW）
  const tags = new Map(), emoji = new Map();
  for (const s of own) if (visOk(s, opt)) for (const t of s.tags || []) inc(tags, t.name.toLowerCase());
  for (const t of texts) for (const e of t.match(/\p{Extended_Pictographic}/gu) || []) inc(emoji, e);

  const peakHour = hours.indexOf(Math.max(...hours));
  const peakMonth = months.indexOf(Math.max(...months)) + 1;
  const elapsedDays = Math.max(1, Math.ceil((fetchedAt - new Date(fetchedAt.getFullYear(), 0, 1)) / DAY));

  return {
    ...base,
    original: counts.original, replies: counts.reply, boosts: counts.boost, chars, likes, streak,
    perDay: total / elapsedDays,
    first: firstOriginal && asToot(firstOriginal),
    best: best && best.favourites_count + best.reblogs_count > 0 ? { ...asToot(best), ...vsUsual(best, showable) } : null,
    heat, hours, peakHour, nightShare: Math.round(hours.slice(0, 6).reduce((a, b) => a + b, 0) / total * 100),
    persona: personaOf(hours, total),
    months, peakMonth,
    gap: gap && gap.days >= 7 ? gap : null,
    reply,
    boostTop: boostTopId ? { ...people.get(boostTopId), count: boostTopCount } : null,
    words: keywords(texts),
    tags: topN(tags, 3).map(([t]) => `#${t}`),
    emoji: topN(emoji, 3).map(([e]) => e),
  };
}
