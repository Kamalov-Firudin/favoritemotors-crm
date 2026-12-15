// src/lib/fx.js — курсы валют по месяцам (15.12.2026). Чистые функции, покрыты тестами.
// Таблица fx_rates: month = первое число месяца, usd_try / eur_try — сколько ₺ за 1 $ / 1 €.
// Курс вводит вручную владелец (админ) раз в месяц (решение 15.12.2026). parseTcmb/monthAverage — заготовка
// на случай, если позже решим подтягивать курс ЦБ Турции автоматически.
// Турецкая лира нестабильна, поэтому деньги каждого месяца переводятся по курсу ТОГО ЖЕ месяца.

// Сколько единиц валюты `to` стоит 1 единица `from` в месяце `ym` ('2026-11'). null — курса нет.
export function rateFor(rates, ym, from, to) {
  if (from === to) return 1;
  const r = (rates || []).find((x) => String(x.month).slice(0, 7) === ym);
  if (!r) return null;
  const inTry = { TRY: 1, USD: Number(r.usd_try) || null, EUR: Number(r.eur_try) || null };
  if (!inTry[from] || !inTry[to]) return null;
  return inTry[from] / inTry[to];
}

// Перевод суммы (минорные единицы) по курсу месяца. null — курса нет.
export function convert(rates, ym, amount, from, to) {
  const k = rateFor(rates, ym, from, to);
  return k == null ? null : Math.round(amount * k);
}

// ── Разбор XML ЦБ Турции (https://www.tcmb.gov.tr/kurlar/YYYYMM/DDMMYYYY.xml) ──
// <Currency Kod="USD" CurrencyCode="USD"><Unit>1</Unit>...<ForexSelling>34.6573</ForexSelling>...
export function parseTcmb(xml) {
  const out = {};
  const re = /<Currency\b[^>]*\bCurrencyCode="([A-Z]{3})"[^>]*>([\s\S]*?)<\/Currency>/g;
  let m;
  while ((m = re.exec(xml))) {
    const code = m[1];
    if (code !== 'USD' && code !== 'EUR') continue;
    const unit = Number((m[2].match(/<Unit>\s*([\d.]+)\s*<\/Unit>/) || [])[1] || 1);
    const sell = Number((m[2].match(/<ForexSelling>\s*([\d.]+)\s*<\/ForexSelling>/) || [])[1]);
    if (sell > 0) out[code] = sell / unit;
  }
  return out;
}

// Средний курс месяца из дневных значений [{USD, EUR}, ...]
export function monthAverage(days) {
  const avg = (k) => { const v = days.map((d) => d[k]).filter((x) => x > 0); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length * 10000) / 10000 : null; };
  return { usd_try: avg('USD'), eur_try: avg('EUR'), days: days.length };
}

// Сумма в нескольких валютах → одна валюта по курсу месяца ym.
// { total, parts: {cur: в целевой валюте}, missing: [валюты без курса] } — без курса часть не входит в total.
export function toTarget(sums, rates, ym, target) {
  let total = 0; const parts = {}; const missing = [];
  for (const [c, v] of Object.entries(sums || {})) {
    if (!v) continue;
    const x = convert(rates, ym, v, c, target);
    if (x == null) { missing.push(c); continue; }
    parts[c] = x; total += x;
  }
  return { total, parts, missing };
}
