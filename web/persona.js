// 不用 AI 也有的「年度人格 / 年度关键词 / 口头禅 / 年度连载」：全部由规则从数据里算出来
// 人格称号 = 节奏形容词 + 社交方式职业，各自挑数据里最突出的那一项（分数 = 指标 / 门槛，≥1 才算数）

import { stripHtml, tokenize, canShow, visOk, NO_EXTRA, topN, inc, wordSource, toSimp } from './stats.js';

const DAY = 86400_000;
const at = s => new Date(s.created_at);
const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
const fmt = n => n.toLocaleString('zh-CN');
const hourName = h => h < 6 ? `凌晨 ${h} 点` : h < 12 ? `上午 ${h} 点` : h < 13 ? '中午 12 点' : h < 18 ? `下午 ${h - 12} 点` : `晚上 ${h - 12} 点`;

// 年度关键词里要排除的泛词（出现得多但说明不了什么）
export const GENERIC = new Set(('今天 明天 昨天 现在 时候 感觉 觉得 真的 一下 一个 什么 这个 那个 还是 已经 因为 所以 但是 可以 没有 就是 自己 我们 你们 他们 东西 事情 喜欢 朋友 大家 一样 有点 然后 不是 时间 一直 可能 怎么 知道 看到 开始 最近 今年 一天 为什么 这么 那么 如果 虽然 其实 应该 需要 问题 '
  + '的话 比如 最后 经常 容易 而且 或者 还有 只是 只有 比较 特别 非常 完全 直接 本来 果然 居然 突然 终于 马上 刚刚 之前 之后 以后 以前 地方 样子 部分 一些 一点 有些 很多 好多 这样 那样 怎么样 起来 出来 下来 过来 回来 一起 每天 继续 估计 好像 似乎 大概 不过 毕竟 反正 甚至 原来 而已 罢了 是不是 有没有 能不能 要不要 记得 发现 无法 影响').split(' '));
// 常见口头禅；另外也会自动找出「反复单独成句的短语」
const TICS = '笑死 绷不住 好耶 救命 哈哈哈 呜呜 好家伙 离谱 无语 太好了 可爱 会谢 破防 麻了 摆烂 躺平 好累 好困 睡不着 算了 可恶 烦死 崩溃 焦虑 开心 不想上班 失眠 难过 想哭 累了 好想 草 牛 好吃 好饿 我真的 太难了 冲 嘿嘿 啊啊啊 呃 诶 确实 行吧 绝了 服了'.split(' ');
// 语气词、感叹词：可以当口头禅，但不当年度关键词（「不想上班」「失眠」「可爱」这类有实际意思的词不在这里，照样能当年度关键词）
const FILLER = new Set('笑死 绷不住 好耶 救命 哈哈哈 呜呜 好家伙 离谱 无语 太好了 会谢 麻了 草 牛 我真的 冲 嘿嘿 啊啊啊 呃 诶 确实 行吧 绝了 服了 算了 可恶'.split(' '));
const PLAIN = new Set(['好的', '是的', '谢谢', '对不起', '嗯嗯', '好滴']); // 太客气的回复语，不算口头禅

export function dataExtras({ me, statuses }, stats, opt = NO_EXTRA) {
  if (!opt.dm) statuses = statuses.filter(s => s.visibility !== 'direct');
  const own = statuses.filter(s => !s.reblog);
  const showable = own.filter(s => canShow(s, opt));
  const textOf = new Map(showable.map(s => [s.id, stripHtml(s.content)]));
  const total = stats.total;

  // ---------- 年度关键词：贯穿全年（出现的月份多）比单纯出现次数多更重要 ----------
  const wordMonths = new Map();
  for (const s of showable) for (const w of new Set(tokenize(wordSource(s)))) {
    if (!wordMonths.has(w)) wordMonths.set(w, Array(12).fill(0));
    wordMonths.get(w)[at(s).getMonth()]++;
  }
  const activeMonths = Math.max(1, stats.months.filter(Boolean).length);
  const yw = [...wordMonths].filter(([w]) => !GENERIC.has(toSimp(w)) && !FILLER.has(toSimp(w)))
    .map(([w, s]) => { const n = s.reduce((a, b) => a + b, 0), months = s.filter(Boolean).length; return { w, total: n, months, score: (months / activeMonths) ** 1.5 * Math.log(n + 1) }; })
    .filter(x => x.total >= 5).sort((a, b) => b.score - a.score)[0];
  let yearWord = null;
  if (yw) {
    // 例句：自己的原话（公开、无 CW），去掉开头的 @，挑长度居中的一条
    const hits = showable.map(s => textOf.get(s.id).replace(/^(@\S+\s*)+/, '').replace(/\s*#\S+/g, '').replace(/\s+/g, ' ').trim())
      .filter(t => t.toLowerCase().includes(yw.w) && [...t].length >= 8 && [...t].length <= 60)
      .sort((a, b) => [...a].length - [...b].length);
    yearWord = { word: yw.w, months: yw.months, total: yw.total, example: hits[Math.floor(hits.length / 2)] || '' };
  }

  // ---------- 口头禅 ----------
  const norm = t => t.replace(/哈{3,}/g, '哈哈哈').replace(/啊{3,}/g, '啊啊啊').replace(/呜{2,}/g, '呜呜');
  const tics = new Map();
  for (const s of showable) {
    const t = norm(textOf.get(s.id));
    const found = new Set(TICS.filter(x => t.includes(x)));
    for (const c of t.split(/[\s，。！？!?,.、；;：:…~～（）()「」“”"'\n]+/)) {
      const n = [...c].length;
      if (n >= 2 && n <= 4 && !/^[\w@#]/.test(c) && !GENERIC.has(c)) found.add(c);
    }
    for (const x of found) {
      if (PLAIN.has(x)) continue;
      if (!tics.has(x)) tics.set(x, { n: 0, hours: Array(24).fill(0), listed: TICS.includes(x) });
      const e = tics.get(x); e.n++; e.hours[at(s).getHours()]++;
    }
  }
  // 自动发现的短句要更多次才算（避免把普通句子当口头禅）
  const tic = [...tics].filter(([, e]) => e.n >= (e.listed ? 5 : 10)).map(([phrase, e]) => ({ phrase, count: e.n, hour: e.hours.indexOf(Math.max(...e.hours)) }))
    .sort((a, b) => b.count - a.count)[0] || null;

  // ---------- 年度连载：反复用的话题标签 ----------
  const tagN = new Map(), tagM = new Map();
  for (const s of own) if (visOk(s, opt)) for (const t of s.tags || []) {
    const k = t.name; inc(tagN, k.toLowerCase());
    if (!tagM.has(k.toLowerCase())) tagM.set(k.toLowerCase(), { name: k, months: new Set() });
    tagM.get(k.toLowerCase()).months.add(at(s).getMonth());
  }
  const series = topN(tagN, 5).filter(([k, n]) => n >= 10 && tagM.get(k).months.size >= 3)
    .map(([k, n]) => ({ tag: tagM.get(k).name, count: n, months: tagM.get(k).months.size }));

  // ---------- 人格 ----------
  const hours = stats.hours, share = (a, b) => hours.slice(a, b).reduce((x, y) => x + y, 0) / total;
  const selfReplies = own.filter(s => s.in_reply_to_account_id === me.id).length;
  const repliesToOthers = stats.replies - selfReplies;
  const edited = own.filter(s => s.edited_at).length;
  const avgChars = Math.round(stats.chars / Math.max(1, stats.original + stats.replies));
  const originals = own.filter(s => !s.in_reply_to_id && visOk(s, opt));
  const silentPct = pct(originals.filter(s => !s.favourites_count && !s.reblogs_count && !s.replies_count).length, originals.length);
  const perDay = new Map(); for (const s of statuses) inc(perDay, at(s).toDateString());
  const activeDays = perDay.size, busiest = Math.max(0, ...perDay.values());
  const bursts = [...perDay.values()].filter(n => n >= Math.max(10, 4 * total / Math.max(1, activeDays))).length; // 平时一天的 4 倍以上
  const top = stats.reply?.[0];
  const night = Math.round(share(0, 5) * 100), morning = Math.round(share(5, 9) * 100), day = Math.round(share(9, 18) * 100);

  // [分数, 词, 依据]；分数 ≥ 1 才入选，取最高
  const adjs = [
    [stats.streak / 14, stats.streak >= 60 ? '全勤打卡的' : '日更不断的', `最长连续 ${stats.streak} 天每天都在`],
    [(stats.gap?.days || 0) / 30, '说走就走的', stats.gap && `最长一次消失了 ${stats.gap.days} 天`],
    [bursts / 6, '间歇性爆发的', `有 ${bursts} 天突然发了很多，最多一天 ${busiest} 条`],
    [night / 20, '凌晨营业的', `凌晨 0–5 点的嘟文占 ${night}%${stats.peakHour < 5 ? `，最常在凌晨 ${stats.peakHour} 点` : ''}`],
    [morning / 20, '早起营业的', `早上 5–9 点的嘟文占 ${morning}%`],
    [day / 55, '带薪摸鱼的', `${day}% 的嘟文发在白天 9–18 点`],
    [edited / total / 0.1, '反复推敲的', `改了 ${fmt(edited)} 次嘟文`],
  ];
  const jobs = [
    [selfReplies / total / 0.15, '连载作者', `回复了自己 ${fmt(selfReplies)} 次，串起一条条长嘟`, `一年 ${fmt(total)} 条嘟文，${fmt(selfReplies)} 条是在回复自己。你把时间线写成了连载。`],
    [repliesToOthers / total / 0.4, '接话员', `${pct(repliesToOthers, total)}% 的嘟文是在回别人${top ? `，回得最多的是 ${top.name}（${top.count} 次）` : ''}`, `一年 ${fmt(total)} 条嘟文，${pct(repliesToOthers, total)}% 都在接别人的话。`],
    [stats.boosts / total / 0.35, '搬运工', `${pct(stats.boosts, total)}% 是转嘟，一共 ${fmt(stats.boosts)} 条`, `你转了 ${fmt(stats.boosts)} 条嘟，替时间线搬来不少好东西。`],
    [avgChars / 120, '专栏作家', `平均每条 ${avgChars} 字`, `平均每条 ${avgChars} 字，你把嘟文当文章写。`],
    [total >= 100 && avgChars ? 15 / avgChars : 0, '碎碎念选手', `平均每条只有 ${avgChars} 字`, `平均每条只有 ${avgChars} 字，想到什么说什么。`],
    [originals.length >= 20 ? silentPct / 50 : 0, '树洞住户', `${silentPct}% 的原创嘟文没人回应`, `${silentPct}% 的原创没人回应，你照样认真写。`],
    [stats.original / total / 0.6, '独白演员', `${pct(stats.original, total)}% 是原创`, `${pct(stats.original, total)}% 是原创，你更喜欢自己说。`],
  ];
  const best = list => list.filter(x => x[0] >= 1 && x[2]).sort((a, b) => b[0] - a[0])[0];
  const adj = best(adjs), job = best(jobs);
  const reasons = [adj?.[2], job?.[2]];
  if (series[0]) reasons.push(`年度连载 #${series[0].tag} 更新了 ${series[0].count} 期${series[0].months >= 12 ? '，12 个月从没断过' : `，跨了 ${series[0].months} 个月`}`);
  if (edited >= 10 && adj?.[1] !== '反复推敲的') reasons.push(`改了 ${fmt(edited)} 次嘟文`);
  const persona = {
    title: (adj?.[1] || '细水长流的') + (job?.[1] || '常驻居民'),
    line: job?.[3] || `一年 ${fmt(total)} 条嘟文，你一直都在。`,
    reasons: reasons.filter(Boolean).slice(0, 4),
  };

  return { dataPersona: persona, yearWord, tic: tic && { ...tic, when: hourName(tic.hour) }, series };
}
