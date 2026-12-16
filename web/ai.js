// 生成洞见的两种方式：
//   1. 复制给任意 AI：buildChatPrompt() 拼出完整文字，用户粘贴到 Claude / ChatGPT / Gemini 等网页版，再把回答贴回来交给 parseReply()
//   2. 一键生成：generateInsights() 用用户自己的 Claude API Key（只存在 sessionStorage）直接请求 Anthropic API
// 输出必须过校验：数字要能在发送的数据里找到，引用要是用户真写过的原话；不合格的条目直接丢弃。

const SDK_URL = 'https://esm.sh/@anthropic-ai/sdk@1.22.0';
const MODEL = 'claude-opus-5-5';

const SYSTEM = `你在为一位长毛象（Mastodon）中文用户写 2026 年度总结里的「洞见」。你会收到两部分：代码从 TA 一年嘟文里算出的信号（signals，所有统计数字都在这里），以及 TA 今年全部公开嘟文的原文（toots，每行一条，↩ 开头的是回复别人）。

目标：让 TA 读完心里一惊——「卧槽，它怎么知道」「原来我这一年是这样的」。这种感觉来自 TA 自己没意识到、但一看就认的变化、转折、反常和习惯，而不是总量。

怎么做：
- 通读全部嘟文和信号，找出 1–3 个真正让人一惊的发现。宁缺毋滥：只有一个够格就只写一个，绝不为了凑数写平庸的。优先：前后变化（某个词消失了、作息变晚了、和某人的对话变少了）、反常（某一天突然发了很多、沉默前后的话）、被看穿的小习惯（口头禅总在几点出现、周日晚上格外多）。能把两三个信号串成一个故事的，最好。
- 每条洞见只讲一件事，用具体的月份、次数、原话说话。适用于任何人的话（「你热爱生活」「你是个有趣的人」）一律不要。
- 推断要留余地（「看起来」「也许」），只说数据里有什么，不替 TA 下结论；不做心理诊断，不揣测 TA 和别人的关系好坏。
- 挑一句最能佐证的原话放进 quote，必须一字不差地摘自嘟文原文，不超过 40 个字；没有合适的就留空字符串。正文里引用原话时用「」括起来。
- 次数、比例等数字只能用 signals 里现成的，不要自己数嘟文、换算、加总或估算；signals 里没有的频率，就用「反复」「好几次」这样的说法。月份写成「9 月」这样的阿拉伯数字。

不要重复：这份总结的其他卡片已经展示了总嘟数和第一条嘟、作息与最活跃的月份、回复最多的几个人和次数、互动最多的那条、年度关键词和次数。insights 和 persona 不要再复述这些事实，也不要互相重复；同一个事实整份总结只说一次。要从嘟文全文里找新的细节、习惯和反差。

文风：像一个认真读完 TA 所有嘟文的老朋友，清醒、具体、有一点幽默，不煽情。用第二人称「你」。不用网络烂梗，不用 emoji，不堆感叹号。

输出字段：
- insights：1–3 条，最戳人的放第一条。headline 不超过 24 个字，是那句让人一惊的话；body 不超过 80 个字，交代证据和你的解读；signal_ids 填你依据的信号 id（第一个最重要）；quote 见上。
- theme：年度关键词。用一个词（2–4 个字）概括 TA 这一年的底色，可以是抽象的（如「韧性」「折腾」「搬家」），但必须由嘟文里的事实撑得住，不要和 persona 的 title 重复；line 不超过 40 个字，说清这个词从哪来；from_words 从你挑的 keywords 里选 2–3 个最能撑起这个词的。
- persona：给这一年的 TA 画一张像。这是整份总结的高潮，要综合全年，不能只复述某一件事。
  - title：不超过 8 个字，具体、有画面，别用「生活家」「思考者」这种空词。
  - line：不超过 60 个字，一句有洞察的判断，把多个观察串起来；最好点出一个反差或矛盾（「看起来……其实……」「嘴上……手上……」）。
  - reasons：3 条依据，每条不超过 30 个字，各自指向不同方面（作息、话题、社交、习惯……），要具体到月份、习惯或「」里的原话。
- captions：给几张统计卡各写一句说明，每句不超过 40 个字，要比单纯复述数字多一层意思，而且必须说的是那张卡上的内容：total（总量）、clock（作息与每月曲线）、people（社交圈，要提到回复最多的那个人）、best（年度高光，即 reception 信号里互动最多的那条：说说它为什么会火、或者它说明了你什么，不要复述收藏和转嘟次数）、words（关键词，必须围绕你在 keywords 里挑出的词来写）。
- keywords：从 words 信号的 candidates 里挑 5 个最能代表 TA 这一年的词，按代表性排序。跳过虚词和泛泛的词（「喜欢」「朋友」「东西」），优先具体的人、物、事、话题。必须原样取自 candidates。
- closing：给这一年的一句结束语，不超过 30 个字。`;

const STR = { type: 'string' };
const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['insights', 'theme', 'persona', 'captions', 'keywords', 'closing'],
  properties: {
    insights: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['headline', 'body', 'signal_ids', 'quote'],
        properties: { headline: STR, body: STR, signal_ids: { type: 'array', items: STR }, quote: STR },
      },
    },
    persona: { type: 'object', additionalProperties: false, required: ['title', 'line', 'reasons'], properties: { title: STR, line: STR, reasons: { type: 'array', items: STR } } },
    captions: {
      type: 'object', additionalProperties: false, required: ['total', 'clock', 'year', 'people', 'best', 'words'],
      properties: { total: STR, clock: STR, year: STR, people: STR, best: STR, words: STR },
    },
    theme: { type: 'object', additionalProperties: false, required: ['word', 'line', 'from_words'], properties: { word: STR, line: STR, from_words: { type: 'array', items: STR } } },
    keywords: { type: 'array', items: STR },
    closing: STR,
  },
};

export class AIError extends Error {}

const FORMAT = `只输出一个 JSON 对象，前后不要有任何其他文字，格式如下：
{"insights":[{"headline":"","body":"","signal_ids":["S1"],"quote":""}],"theme":{"word":"","line":"","from_words":[""]},"persona":{"title":"","line":"","reasons":["","",""]},"captions":{"total":"","clock":"","year":"","people":"","best":"","words":""},"keywords":[""],"closing":""}`;

// 发送给模型的数据部分：信号用 JSON，嘟文每行一条，省掉 JSON 的引号开销
export function renderData(payload) {
  const { toots, toots_total, ...meta } = payload;
  const lines = toots.map(t => `[${t.at}] ${t.reply ? '↩ ' : ''}${t.text}`).join('\n');
  const note = toots.length < toots_total ? `（共 ${toots_total} 条，因篇幅限制收录了其中 ${toots.length} 条，较长的已截断）` : `（共 ${toots.length} 条）`;
  return `【信号】\n${JSON.stringify(meta)}\n\n【今年全部公开嘟文】${note}\n${lines}`;
}

// 复制给任意 AI 的完整文字
export function buildChatPrompt(payload) {
  return `${SYSTEM}\n\n${FORMAT}\n\n${renderData(payload)}\n\n（以上是全部数据。请按要求只输出 JSON。）`;
}

// 解析用户贴回来的回答：容忍代码块、前后说明文字
export function parseReply(text, payload) {
  const start = text.indexOf('{'), end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new AIError('没找到 AI 的回答内容，请确认复制了完整的回答');
  let out;
  try { out = JSON.parse(text.slice(start, end + 1)); }
  catch { throw new AIError('回答好像不完整，请确认复制了 AI 的全部回答'); }
  const result = validate(out, payload);
  if (!result.insights.length && !result.persona) throw new AIError('回答里没有可用的内容，换个 AI 试试？');
  return result;
}

export async function generateInsights(apiKey, payload) {
  let sdk;
  try { sdk = await import(SDK_URL); } catch { throw new AIError('加载 Claude SDK 失败，检查一下网络'); }
  const Anthropic = sdk.default;
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });

  let res;
  try {
    res = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default', // 被安全分类器拒绝时，服务端自动换模型重试
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
      system: SYSTEM,
      messages: [{ role: 'user', content: renderData(payload) }],
    });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new AIError('API Key 无效');
    if (e instanceof Anthropic.PermissionDeniedError) throw new AIError('这个 Key 没有调用权限');
    if (e instanceof Anthropic.RateLimitError) throw new AIError('请求太频繁或额度不足，稍后再试');
    if (e instanceof Anthropic.APIConnectionError) throw new AIError('连不上 Anthropic API');
    if (e instanceof Anthropic.APIError) throw new AIError(`Claude 返回错误：${e.message}`);
    throw e;
  }
  if (res.stop_reason === 'refusal') throw new AIError('Claude 拒绝了这次请求');
  if (res.stop_reason === 'max_tokens') throw new AIError('Claude 的回答被截断了');
  const text = res.content.filter(b => b.type === 'text').map(b => b.text).join('');
  let out;
  try { out = JSON.parse(text); } catch { throw new AIError('Claude 的回答格式不对'); }
  return validate(out, payload);
}

// ---------- 校验 ----------
const numbersIn = t => (t.replace(/(\d),(?=\d{3})/g, '$1').match(/\d+(?:\.\d+)?/g) || []);
const squash = t => t.replace(/[\s…]/g, '');

export function validate(out, payload) {
  // 可引用的原文：全部嘟文和信号里的字符串
  const corpus = [];
  const walk = v => { if (typeof v === 'string') corpus.push(squash(v)); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
  walk(payload.toots.map(t => t.text)); walk(payload.signals);
  const quoteOk = q => q && [...q].length >= 4 && corpus.some(c => c.includes(squash(q)));
  // 数字只认信号里的；用「」引用的原话里的数字，只要原话确实存在也放行。月份、日期、钟点这类小整数总是可以出现
  const allowed = new Set(numbersIn(JSON.stringify(payload.signals)));
  const numsOk = t => numbersIn(t.replace(/「([^」]*)」/g, (m, q) => quoteOk(q) ? '' : m))
    .every(n => allowed.has(n) || (Number.isInteger(+n) && +n <= 31) || n === '2026' || n === '2027');
  // 被丢掉的内容记下来打印到控制台，方便排查「怎么少了一块」
  const dropped = [];
  const keep = (what, text, ok, why) => { if (text && !ok) dropped.push({ what, why, text }); return text && ok ? text : ''; };
  const checkNums = (what, text) => keep(what, text, numsOk(text || ''), '数字在统计信号里找不到');

  const byId = new Map(payload.signals.map(s => [s.id, s]));
  const insights = (out.insights || [])
    .filter(i => i.headline && i.body && checkNums('洞见', i.headline) && checkNums('洞见', i.body))
    .map(i => {
      const sigs = (i.signal_ids || []).map(id => byId.get(id)).filter(Boolean);
      const quote = quoteOk(i.quote) ? i.quote : '';
      // 找到引用出自哪条嘟文，卡片上把整条嘟文作为证据展示
      const source = quote && payload.toots.find(t => squash(t.text).includes(squash(quote)));
      // 只画和这条洞见真正相关的图：图的主题（词、口头禅、人名）要出现在标题或正文里
      const text = i.headline + i.body;
      const chart = sigs.find(s => Array.isArray(s.series) && s.series.length === 12 && [s.word, s.phrase, s.person].some(x => x && text.includes(x)));
      return { headline: i.headline, body: i.body, quote, source, chart };
    })
    .slice(0, 3);

  const captions = {};
  for (const [k, v] of Object.entries(out.captions || {})) if (checkNums(`说明·${k}`, v)) captions[k] = v;
  const candidates = new Map(payload.signals.find(s => s.type === 'words')?.candidates || []);
  const chosen = [...new Set(out.keywords || [])].filter(w => candidates.has(w));
  // 兜底：人格依据里提到回复最多的人，或「关键词 + 数字」，说明在复述别的卡片
  const topPerson = payload.signals.find(s => s.type === 'relationship')?.person;
  const repeatsOtherCards = r => (topPerson && r.toLowerCase().includes(topPerson.toLowerCase()))
    || (/\d/.test(r) && chosen.some(w => r.toLowerCase().includes(w)));
  // 人格：逐项校验，只丢有问题的那一句，标题在就保留这一页
  const p = out.persona || {};
  const personaTitle = checkNums('人格标题', p.title);
  const persona = personaTitle ? {
    title: personaTitle,
    line: checkNums('人格描述', p.line),
    reasons: (p.reasons || []).filter(r => checkNums('人格依据', r) && keep('人格依据', r, !repeatsOtherCards(r), '和其他卡片重复')).slice(0, 3),
  } : null;

  const keywords = [...new Set(out.keywords || [])].filter(w => candidates.has(w)).slice(0, 6).map(w => [w, candidates.get(w)]);
  // 关键词卡的说明必须提到至少一个挑出的关键词，否则和卡片内容对不上
  if (captions.words && !keywords.some(([w]) => captions.words.toLowerCase().includes(w))) delete captions.words;
  const t = out.theme || {};
  const themeWord = keep('年度关键词', t.word, t.word && [...t.word].length <= 6 && numsOk(t.word), '太长或含有找不到的数字');
  const theme = themeWord ? { word: themeWord, line: checkNums('年度关键词说明', t.line), from: (t.from_words || []).filter(w => chosen.includes(w)) } : null;
  const closing = checkNums('结束语', out.closing);
  if (dropped.length) console.info('[时间线倒带] 以下 AI 内容未通过校验，已丢弃：', dropped);
  return { insights, theme, persona, captions, keywords, closing };
}
