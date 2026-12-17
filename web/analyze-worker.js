// 分析放到后台线程：几万条嘟文时页面也不会卡住，加载动画照常播放
// 统计、无 AI 人格 / 关键词、AI 用的信号一次算完（分词结果在同一个线程里共用缓存）
import { computeStats } from './stats.js';
import { dataExtras } from './persona.js';
import { buildPayload } from './signals.js';

onmessage = ({ data: { id, archive, opt, aiOpt } }) => {
  try {
    const d = { ...archive, fetchedAt: new Date(archive.fetchedAt) };
    const stats = computeStats(d, opt);
    if (!stats.quiet) Object.assign(stats, dataExtras(d, stats, opt));
    postMessage({ id, stats, payload: stats.quiet ? null : buildPayload(d, stats, aiOpt) });
  } catch (e) {
    postMessage({ id, error: String(e?.message || e) });
  }
};
