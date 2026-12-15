// backup/fx-rates.mjs — автоматическое обновление курсов валют по месяцам (15.12.2026).
// СЕЙЧАС НЕ ИСПОЛЬЗУЕТСЯ (15.12.2026): владелец вводит курс вручную в «Отчётах» → «💱 Курсы валют».
// Заготовка на будущее, если решим подтягивать курс ЦБ Турции автоматически (нужен workflow в .github/workflows).
// Учти: скрипт пишет source/final, а ручной ввод — source=manual; перед включением согласовать.
//
// Источник: ЦБ Турции (TCMB), https://www.tcmb.gov.tr/kurlar/YYYYMM/DDMMYYYY.xml — курс продажи (ForexSelling).
// Если у ЦБ за месяц нет ни одного ответа — запасной источник ECB через api.frankfurter.app.
// В таблицу fx_rates пишется СРЕДНИЙ курс за рабочие дни месяца (usd_try, eur_try).
// Закрытые месяцы (final = true) повторно не скачиваются; текущий месяц обновляется при каждом запуске.
//
// Запуск: GitHub Actions (.github/workflows/fx-rates.yml) или вручную:
//   SUPABASE_URL=... SUPABASE_SERVICE_KEY=... node backup/fx-rates.mjs
//   FX_FROM=2024-01 — с какого месяца заполнять (по умолчанию — с первой аренды в базе)
// В лог пишутся только месяцы, источник и число дней. Ключи и персональные данные — никогда.
import { parseTcmb, monthAverage } from '../src/lib/fx.js';

const env = process.env;
const fail = (m) => { console.error('ОШИБКА:', m); process.exit(1); };
if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) fail('нет SUPABASE_URL / SUPABASE_SERVICE_KEY');
const base = env.SUPABASE_URL.replace(/\/+$/, '') + '/rest/v1';
const H = { apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`, 'Content-Type': 'application/json' };

const iso = (d) => d.toISOString().slice(0, 10);
const todayIso = iso(new Date());
const curYm = todayIso.slice(0, 7);

async function api(path, opts = {}) {
  const r = await fetch(base + path, { ...opts, headers: { ...H, ...(opts.headers || {}) } });
  if (!r.ok) fail(`Supabase ${r.status} на ${path.split('?')[0]}: ${(await r.text()).slice(0, 200)}`);
  return r.status === 204 ? null : r.json();
}
async function get(url, ms = 15000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try { const r = await fetch(url, { signal: ctl.signal, headers: { 'User-Agent': 'fm-crm-fx/1.0' } }); return r.ok ? await r.text() : null; }
  catch { return null; } finally { clearTimeout(t); }
}

function monthsFrom(fromYm) {
  const out = []; let [y, m] = fromYm.split('-').map(Number);
  for (;;) { const ym = `${y}-${String(m).padStart(2, '0')}`; if (ym > curYm) break; out.push(ym); m++; if (m > 12) { m = 1; y++; } }
  return out;
}
function workdays(ym) {
  const [y, m] = ym.split('-').map(Number); const out = [];
  for (let d = new Date(Date.UTC(y, m - 1, 1)); d.getUTCMonth() === m - 1; d.setUTCDate(d.getUTCDate() + 1)) {
    const wd = d.getUTCDay(); const s = iso(d);
    if (wd !== 0 && wd !== 6 && s <= todayIso) out.push(s);
  }
  return out;
}

async function tcmbMonth(ym) {
  const days = workdays(ym); const vals = [];
  for (let i = 0; i < days.length; i += 4) {           // по 4 запроса одновременно — бережно к сайту ЦБ
    const part = await Promise.all(days.slice(i, i + 4).map(async (d) => {
      const [Y, M, D] = d.split('-');
      const xml = await get(`https://www.tcmb.gov.tr/kurlar/${Y}${M}/${D}${M}${Y}.xml`);
      if (!xml) return null;                             // выходной/праздник — у ЦБ нет файла
      const r = parseTcmb(xml); return r.USD && r.EUR ? r : null;
    }));
    vals.push(...part.filter(Boolean));
  }
  return vals;
}
async function ecbMonth(ym) {
  const days = workdays(ym); if (!days.length) return [];
  const range = `${days[0]}..${days[days.length - 1]}`;
  const [u, e] = await Promise.all([
    get(`https://api.frankfurter.app/${range}?from=USD&to=TRY`), get(`https://api.frankfurter.app/${range}?from=EUR&to=TRY`)]);
  if (!u || !e) return [];
  const U = JSON.parse(u).rates || {}, E = JSON.parse(e).rates || {};
  return Object.keys(U).filter((d) => E[d]).map((d) => ({ USD: U[d].TRY, EUR: E[d].TRY }));
}

// с какого месяца: FX_FROM или первая аренда в базе
let fromYm = env.FX_FROM;
if (!fromYm) {
  const first = await api('/rentals?select=issued_at&issued_at=not.is.null&order=issued_at.asc&limit=1');
  fromYm = (first?.[0]?.issued_at || todayIso).slice(0, 7);
}
const have = await api('/fx_rates?select=month,final');
const done = new Set((have || []).filter((r) => r.final).map((r) => String(r.month).slice(0, 7)));
const todo = monthsFrom(fromYm).filter((ym) => !done.has(ym));
console.log(`Месяцев к обновлению: ${todo.length} (с ${fromYm}, уже закрыто: ${done.size})`);

let saved = 0;
for (const ym of todo) {
  let source = 'tcmb', vals = await tcmbMonth(ym);
  if (!vals.length) { source = 'ecb'; vals = await ecbMonth(ym); }
  if (!vals.length) { console.log(`${ym}: курс не получен ни от ЦБ Турции, ни от ECB — пропуск`); continue; }
  const a = monthAverage(vals);
  const final = ym < curYm;                              // прошедший месяц больше не меняется
  await api('/fx_rates?on_conflict=month', {
    method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify([{ month: `${ym}-01`, usd_try: a.usd_try, eur_try: a.eur_try, days: a.days, source, final, updated_at: new Date().toISOString() }]),
  });
  saved++;
  console.log(`${ym}: ${source}, дней ${a.days}${final ? ', закрыт' : ', текущий'}`);
}
console.log(`Готово: обновлено месяцев ${saved} из ${todo.length}`);
if (todo.length && !saved) process.exit(1);             // ни одного курса — пусть GitHub покажет ошибку
