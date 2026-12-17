// 海外打赏：创建 Stripe Checkout 付款页，返回跳转地址。没配置 STRIPE_SECRET_KEY 时返回 503，页面就只显示微信 / 支付宝
// 直接调 Stripe 的 REST 接口，不引入 SDK 依赖

const KEY = process.env.STRIPE_SECRET_KEY;
const json = (body, status = 200) => Response.json(body, { status });

// 页面打开打赏面板时先问一下：海外打赏可不可用
export function GET() {
  return json({ enabled: !!KEY });
}

export async function POST(request) {
  if (!KEY) return json({ error: 'not configured' }, 503);
  let amount;
  try { ({ amount } = await request.json()); } catch {}
  const cents = Math.round(Number(amount) * 100);
  if (!Number.isFinite(cents) || cents < 100 || cents > 99900) return json({ error: '金额需要在 $1 到 $999 之间' }, 400);

  const origin = new URL(request.url).origin;
  const form = new URLSearchParams({
    mode: 'payment',
    submit_type: 'donate',
    'line_items[0][quantity]': '1',
    'line_items[0][price_data][currency]': 'usd',
    'line_items[0][price_data][unit_amount]': String(cents),
    'line_items[0][price_data][product_data][name]': '时间线倒带 · 打赏',
    'line_items[0][price_data][product_data][description]': 'Thanks for supporting Timeline Rewind 2026',
    success_url: `${origin}/?tip=thanks`,
    cancel_url: `${origin}/`,
  });
  const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST', headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: form,
  });
  const session = await res.json();
  if (!res.ok) return json({ error: session.error?.message || 'stripe error' }, 502);
  return json({ url: session.url });
}
