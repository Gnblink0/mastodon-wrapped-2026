// 从嘟文里挖「隐藏模式」：变化、转折、反常、习惯。每个信号都带证据，数字全部由代码算出。
// LLM 只负责从中挑选、串联和讲述；它说出的每个数字都必须能在这里找到（见 ai.js 的校验）。
//
// 发送内容 = 信号 + 全部公开、无 CW 嘟文的全文（不抽样，抽样会丢掉洞见）。
// 私信在拉取时已丢弃；仅关注者和带 CW 的嘟文正文永远不会发送。

import { stripHtml, tokenize, canShow, visOk, NO_EXTRA, topN, inc, wordSource } from './stats.js';

const DAY = 86400_000;
const MONTHS = 12;
const TEXT_BUDGET = 150_000; // 嘟文全文的字数上限：超出时先截断长嘟文，再均匀减少回复
const TICS = ['算了', '救命', '好累', '好困', '睡不着', '想死', '哈哈哈', '呜呜', '笑死', '绷不住', '好想', '可恶', '烦死', '崩溃', '焦虑', '开心', '好耶', '谢谢', '对不起', '不想上班', '失眠', '难过', '想哭', '累了'];

const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const stamp = d => `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
const clip = (t, n) => { const a = [...t]; return a.length > n ? a.slice(0, n).join('') + '…' : t; };
const round1 = x => Math.round(x * 10) / 10;
const monthSeries = () => Array(MONTHS).fill(0);

// opt：AI 页勾选的「也发给 AI」——默认私信、仅关注者、带 CW 的正文都不发
export function buildPayload({ me, statuses, fetchedAt }, stats, opt = NO_EXTRA) {
  if (!opt.dm) statuses = statuses.filter(s => s.visibility !== 'direct');
  const at = s => new Date(s.created_at);
  const own = statuses.filter(s => !s.reblog);
  const showable = own.filter(s => canShow(s, opt));
  const textOf = new Map(showable.map(s => [s.id, stripHtml(s.content).replace(/\s+/g, ' ').trim()]));
  const quote = (s, n = 120) => s && textOf.get(s.id) ? clip(textOf.get(s.id), n) : undefined;

  const signals = [];
  const add = (type, data) => { signals.push({ id: `S${signals.length + 1}`, type, ...data }); };

  // 1. 总览
  add('overview', {
    note: '全年概况',
    total: stats.total, original: stats.original, replies: stats.replies, boosts: stats.boosts, chars: stats.chars,
    per_day: round1(stats.perDay), series: stats.months, series_label: '每月嘟文数',
  });

  // 2. 作息漂移：每月平均发嘟时刻（凌晨 0–4 点记作 24–28，便于看出「越来越晚」）
  const hourSum = monthSeries(), hourN = monthSeries(), nightN = monthSeries();
  for (const s of statuses) {
    const d = at(s), h = d.getHours() + d.getMinutes() / 60;
    hourSum[d.getMonth()] += h < 5 ? h + 24 : h; hourN[d.getMonth()]++;
    if (d.getHours() < 5) nightN[d.getMonth()]++;
  }
  add('hour_drift', {
    note: '每月平均发嘟时刻（24 以上表示过了午夜，如 25.5 = 凌晨 1:30）；以及每月凌晨 0–5 点发嘟的占比',
    series: hourSum.map((v, i) => hourN[i] ? round1(v / hourN[i]) : null), series_label: '每月平均发嘟时刻',
    night_share_pct: nightN.map((v, i) => hourN[i] ? Math.round(v / hourN[i] * 100) : null),
  });

  // 3. 星期 × 时段
  const weekday = Array(7).fill(0); let sundayNight = 0, workHours = 0;
  for (const s of statuses) {
    const d = at(s), wd = (d.getDay() + 6) % 7, h = d.getHours();
    weekday[wd]++;
    if (wd === 6 && h >= 20) sundayNight++;
    if (wd < 5 && h >= 9 && h < 18) workHours++;
  }
  add('week_rhythm', {
    note: '周一到周日的发嘟数；周日晚 8 点后的发嘟数；工作日 9–18 点的发嘟数',
    weekday_counts: weekday, sunday_night: sundayNight, workday_9_to_18: workHours, total: stats.total,
  });

  // 4. 沉默：最长的几段空白，以及空白前后说了什么
  const chrono = [...statuses].sort((a, b) => at(a) - at(b));
  const gaps = [];
  for (let i = 1; i < chrono.length; i++) {
    const days = Math.floor((at(chrono[i]) - at(chrono[i - 1])) / DAY);
    if (days >= 5) gaps.push({ days, before: chrono[i - 1], after: chrono[i] });
  }
  for (const g of gaps.sort((a, b) => b.days - a.days).slice(0, 3)) {
    add('silence', {
      note: '一段没有发嘟的空白',
      days: g.days, from: ymd(at(g.before)), to: ymd(at(g.after)),
      last_before: quote(g.before), first_after: quote(g.after),
    });
  }

  // 5. 爆发日：发嘟最多的几天
  const byDay = new Map();
  for (const s of statuses) inc(byDay, ymd(at(s)));
  const avgPerActiveDay = stats.total / byDay.size;
  for (const [day, count] of topN(byDay, 3)) {
    if (count < avgPerActiveDay * 3) break;
    const that = showable.filter(s => ymd(at(s)) === day).slice(0, 4);
    add('burst_day', {
      note: '发嘟异常多的一天', date: day, count, usual_per_active_day: round1(avgPerActiveDay),
      samples: that.map(s => quote(s, 80)),
      top_words: topN(that.reduce((m, s) => { for (const w of new Set(tokenize(wordSource(s)))) inc(m, w); return m; }, new Map()), 5).map(([w]) => w),
    });
  }

  // 6. 话题迁移：集中出现在某几个月、之后消失或之前没有的词
  const wordMonths = new Map();
  for (const s of showable) {
    const m = at(s).getMonth();
    for (const w of new Set(tokenize(wordSource(s)))) {
      if (!wordMonths.has(w)) wordMonths.set(w, monthSeries());
      wordMonths.get(w)[m]++;
    }
  }
  const activeMonths = stats.months.filter(Boolean).length;
  const scored = [];
  for (const [w, series] of wordMonths) {
    const total = series.reduce((a, b) => a + b, 0);
    if (total < 6) continue;
    let best = 0, bestStart = 0;
    for (let i = 0; i < MONTHS - 2; i++) {
      const win = series[i] + series[i + 1] + series[i + 2];
      if (win > best) { best = win; bestStart = i; }
    }
    const concentration = best / total;
    if (activeMonths >= 5 && concentration >= 0.6) scored.push({ w, series, total, concentration, bestStart, score: concentration * Math.log(total) });
  }
  for (const t of scored.sort((a, b) => b.score - a.score).slice(0, 8)) {
    const first = t.series.findIndex(Boolean) + 1, last = MONTHS - [...t.series].reverse().findIndex(Boolean);
    add('period_word', {
      note: '只在一段时间里频繁出现的词（话题迁移的痕迹）',
      word: t.w, total: t.total, first_month: first, last_month: last,
      peak_months: [t.bestStart + 1, t.bestStart + 3], series: t.series, series_label: `「${t.w}」每月出现在几条嘟文里`,
    });
  }

  // 7. 全年都在说的词（每月的高频词也一并给出，便于发现变化）
  const steady = [...wordMonths].map(([w, s]) => ({ w, s, n: s.filter(Boolean).length, total: s.reduce((a, b) => a + b, 0) }))
    .filter(x => x.n >= Math.min(8, activeMonths)).sort((a, b) => b.total - a.total).slice(0, 6);
  add('words', {
    note: '全年高频词、贯穿全年的词、每月最常用的词；candidates 是候选年度关键词及提到它的嘟文条数',
    candidates: topN(new Map([...wordMonths].map(([w, s]) => [w, s.reduce((a, b) => a + b, 0)])), 40), steady_words: steady.map(x => [x.w, x.total]),
    monthly_top: Array.from({ length: MONTHS }, (_, m) => topN(new Map([...wordMonths].map(([w, s]) => [w, s[m]]).filter(([, c]) => c >= 2)), 5).map(([w]) => w)),
  });

  // 8. 口头禅：次数、最常在几点说、按月分布
  for (const tic of TICS) {
    const hits = showable.filter(s => textOf.get(s.id).includes(tic));
    if (hits.length < 5) continue;
    const hours = Array(24).fill(0), series = monthSeries();
    for (const s of hits) { hours[at(s).getHours()]++; series[at(s).getMonth()]++; }
    add('tic', {
      note: '反复说的口头禅', phrase: tic, count: hits.length, peak_hour: hours.indexOf(Math.max(...hours)),
      series, series_label: `「${tic}」每月出现次数`,
    });
  }

  // 9. 关系弧线：回复最多的几个人，每月的回复次数
  const partners = new Map();
  for (const s of own) {
    if (!s.in_reply_to_account_id || s.in_reply_to_account_id === me.id) continue;
    const m = s.mentions?.find(x => x.id === s.in_reply_to_account_id);
    if (!m) continue;
    if (!partners.has(m.id)) partners.set(m.id, { name: m.username, series: monthSeries() });
    partners.get(m.id).series[at(s).getMonth()]++;
  }
  for (const p of [...partners.values()].map(p => ({ ...p, total: p.series.reduce((a, b) => a + b, 0) })).sort((a, b) => b.total - a.total).slice(0, 5)) {
    if (p.total < 5) break;
    add('relationship', {
      note: '你回复某个人的次数随时间的变化', person: p.name, total: p.total,
      first_month: p.series.findIndex(Boolean) + 1, last_month: MONTHS - [...p.series].reverse().findIndex(Boolean),
      series: p.series, series_label: `每月回复 ${p.name} 的次数`,
    });
  }
  const selfThreads = own.filter(s => s.in_reply_to_account_id === me.id).length;

  // 10. 被看见与自言自语
  const originals = own.filter(s => !s.in_reply_to_id && visOk(s, opt));
  const silentOnes = originals.filter(s => !s.favourites_count && !s.reblogs_count && !s.replies_count).length;
  const topEngaged = [...showable].sort((a, b) => (b.favourites_count + b.reblogs_count) - (a.favourites_count + a.reblogs_count)).slice(0, 3);
  add('reception', {
    note: '公开原创嘟文里，没有任何回复/转嘟/收藏的占比；回复自己（串嘟）的次数；互动最多的几条',
    originals: originals.length, no_interaction: silentOnes,
    no_interaction_pct: originals.length ? Math.round(silentOnes / originals.length * 100) : 0,
    self_replies: selfThreads,
    top: topEngaged.map(s => ({ date: ymd(at(s)), favs: s.favourites_count, boosts: s.reblogs_count, text: quote(s) })),
  });

  // 11. 毛象习惯：CW、图片 ALT、编辑、投票、可见性
  const withCw = own.filter(s => s.spoiler_text);
  const media = own.flatMap(s => s.media_attachments || []);
  const vis = {}; for (const s of own) vis[s.visibility] = (vis[s.visibility] || 0) + 1;
  add('mastodon_habits', {
    note: '只有毛象才有的习惯',
    cw_count: withCw.length,
    cw_labels: topN(withCw.reduce((m, s) => inc(m, s.spoiler_text.trim()), new Map()), 5),
    media_count: media.length, media_with_alt: media.filter(m => m.description).length,
    edited: own.filter(s => s.edited_at).length, polls: own.filter(s => s.poll).length,
    visibility: vis, hashtags: stats.tags, emoji: stats.emoji,
  });

  // 12. 一年的头和尾
  const showChrono = [...showable].sort((a, b) => at(a) - at(b));
  if (showChrono.length) add('bookends', {
    note: '今年第一条和最近一条公开嘟文',
    first_date: ymd(at(showChrono[0])), first: quote(showChrono[0]),
    last_date: ymd(at(showChrono.at(-1))), last: quote(showChrono.at(-1)),
  });

  // 附：全部公开、无 CW 嘟文的全文（含回复），按时间排列
  const toots = fitBudget(showChrono.map(s => ({ at: stamp(at(s)), reply: !!s.in_reply_to_id, text: textOf.get(s.id) })).filter(t => t.text));

  return {
    year: 2026,
    as_of: ymd(fetchedAt),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    signals: JSON.parse(JSON.stringify(signals)), // 去掉 undefined 字段
    toots,
    toots_total: showChrono.length,
  };
}

const lengthOf = list => list.reduce((n, t) => n + t.text.length + 12, 0);
// 超出字数上限时：先把每条截到 280 字；还超就均匀去掉一部分回复，最后才动原创
function fitBudget(list) {
  if (lengthOf(list) <= TEXT_BUDGET) return list;
  list = list.map(t => ({ ...t, text: clip(t.text, 280) }));
  for (const dropReplies of [true, false]) {
    while (lengthOf(list) > TEXT_BUDGET) {
      const pool = list.filter(t => !dropReplies || t.reply);
      if (pool.length < 2) break;
      const drop = new Set(pool.filter((_, i) => i % 4 === 0)); // 每次均匀去掉四分之一
      list = list.filter(t => !drop.has(t));
    }
  }
  return list;
}
