// src/views/Reports.jsx — «Отчёты» в виде инфографики (макет reports_mockup_v2, 15.12.2026).
// Расчёты — src/lib/reports.js (покрыты тестами). Точные цифры — «Подробно (таблицы)» внизу (ReportsTables).
// Телефон: блоки в одну колонку, карточки машин друг под другом, полоски дней сжимаются.
import { useEffect, useMemo, useState } from 'react';
import { rentals as rentalsApi, cars as carsApi, carExpenses as carExpApi, officeExpenses as offExpApi, fxRates as fxApi } from '../lib/api.js';
import { fmtMoney, fmtDate } from '../lib/helpers.js';
import { summary, byCar, payback, monthly, expenseCategories, forward, carDayStates, fleetAverage, profitByMonth, dataSince, CURS } from '../lib/reports.js';
import { toTarget, rateFor } from '../lib/fx.js';
import { monthRange, shiftMonth, localToday } from '../lib/cash.js';
import ReportsTables from './ReportsTables.jsx';
import FxModal from './FxModal.jsx';
import { usePerms } from '../lib/perms.js';

const SYM = { USD: '$', EUR: '€', TRY: '₺' };
const CUR_MAIN_ORDER = ['TRY', 'USD', 'EUR'];
const MONTHS = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const MONTHS_FULL = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const LOW_LOAD = 0.4;

const pct = (x) => `${Math.round(x * 100)}%`;
const whole = (m) => Math.round((m || 0) / 100).toLocaleString('ru-RU');          // 3280000 → «32 800»
const big = (m, c) => `${whole(m)} ${SYM[c] || c}`;
const cursIn = (...objs) => CUR_MAIN_ORDER.filter((c) => objs.some((o) => o && o[c]));
const dayWord = (n) => { const a = n % 10, b = n % 100; return a === 1 && b !== 11 ? 'день' : a >= 2 && a <= 4 && (b < 12 || b > 14) ? 'дня' : 'дней'; };
const carWord = (n) => { const a = n % 10, b = n % 100; return a === 1 && b !== 11 ? 'машина' : a >= 2 && a <= 4 && (b < 12 || b > 14) ? 'машины' : 'машин'; };
const rentWord = (n) => { const a = n % 10, b = n % 100; return a === 1 && b !== 11 ? 'аренда' : a >= 2 && a <= 4 && (b < 12 || b > 14) ? 'аренды' : 'аренд'; };

// ── Малые блоки ──
function CurSwitch({ curs, cur, setCur }) {
  if (curs.length < 2) return null;
  return <div className="ig-cur">{curs.map((c) => <button key={c} className={`btn sm ${c === cur ? '' : 'ghost'}`} onClick={() => setCur(c)}>{SYM[c]}</button>)}</div>;
}

// «Заработано → − расходы → = прибыль» полосами (одна валюта)
function MoneyFlow({ rows, cur }) {
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.value || 0)));
  let left = 1; // для «водопада»: расходы откладываются справа налево от заработанного
  return (
    <div className="ig-flow">
      {rows.map((r, i) => {
        const w = Math.abs(r.value || 0) / max;
        let style;
        if (r.kind === 'minus') { left -= w; style = { left: pct(Math.max(0, left)), width: pct(w), background: 'var(--warn)' }; }
        else if (r.kind === 'total') style = { left: 0, width: pct(Math.max(0, r.value) / max), background: r.value < 0 ? 'var(--warn)' : 'var(--ok)' };
        else style = { left: 0, width: pct(w), background: 'var(--ok)' };
        return (
          <div key={i} className={`ig-flow-row ${r.kind === 'total' ? 'total' : ''}`}>
            <span className={r.kind === 'minus' ? 'muted' : ''}>{r.label}</span>
            <div className="ig-track">{r.value ? <div className="ig-seg" style={style} /> : null}</div>
            <span className="ig-v" style={{ color: r.kind === 'minus' && r.value ? 'var(--warn)' : (r.kind === 'total' && r.value < 0 ? 'var(--warn)' : undefined) }}>{r.value ? big(r.value, cur) : '—'}</span>
          </div>
        );
      })}
    </div>
  );
}

function Ring({ value }) {
  const C = 2 * Math.PI * 48;
  return (
    <svg className="ig-ring" viewBox="0 0 120 120" role="img" aria-label={`загрузка ${pct(value)}`}>
      <circle cx="60" cy="60" r="48" fill="none" stroke="var(--ig-track)" strokeWidth="16" />
      <circle cx="60" cy="60" r="48" fill="none" stroke={value < LOW_LOAD ? 'var(--warn)' : 'var(--ok)'} strokeWidth="16"
        strokeDasharray={`${C * Math.min(1, value)} ${C}`} transform="rotate(-90 60 60)" />
      <text x="60" y="60" textAnchor="middle" fontSize="26" fontWeight="800" fill="var(--ink)">{pct(value)}</text>
      <text x="60" y="78" textAnchor="middle" fontSize="10" fill="var(--ink-soft)">загрузка</text>
    </svg>
  );
}

const STATE_TITLE = { paid: 'в аренде, оплачен', unpaid: 'в аренде, не оплачен', free: 'стояла', none: 'машины не было в парке', future: 'ещё не наступил' };
function DayStrip({ days }) {
  return (
    <div className="ig-strip" style={{ gridTemplateColumns: `repeat(${days.length}, 1fr)` }}>
      {days.map((d) => <i key={d.date} className={d.state} title={`${fmtDate(d.date)} — ${STATE_TITLE[d.state]}${d.rentalId ? ` · №${d.rentalId}` : ''}`} />)}
    </div>
  );
}
function DayLegend() {
  return (
    <div className="ig-legend">
      <span><i className="ig-sw paid" />в аренде, оплачен</span>
      <span><i className="ig-sw unpaid" />в аренде, не оплачен</span>
      <span><i className="ig-sw free" />стояла</span>
    </div>
  );
}

// Полосы по убыванию (статьи расходов, брони вперёд)
function RankBars({ rows, cur, color = 'var(--accent)' }) {
  const max = Math.max(1, ...rows.map((r) => r.value || 0));
  return (
    <div className="ig-rank">
      {rows.map((r) => (
        <div key={r.key} className="ig-rank-row" title={`${r.label}: ${fmtMoney(r.value, cur)}`}>
          <span>{r.label}</span>
          <div className="ig-track sm"><div className="ig-seg" style={{ left: 0, width: pct((r.value || 0) / max), background: color }} /></div>
          <span className="ig-v">{r.value ? <>{whole(r.value)}{r.suffix || ''}</> : '—'}</span>
        </div>
      ))}
    </div>
  );
}

// Прибыль по месяцам одним столбиком: все валюты переведены в target по курсу ТОГО месяца.
// Месяц без курса: в столбик входит только то, что уже в target, столбик заштрихован.
function MonthBars({ items, target, height = 170, sel, onSel }) {
  const max = Math.max(1, ...items.map((it) => Math.abs(it.conv.total)));
  const k = max >= 1000000 ? 100000 : 100; // подпись в тысячах, если суммы большие
  return (
    <div className="ig-cols" style={{ height }}>
      {items.map((it) => {
        const v = it.conv.total; const partial = it.conv.missing.length > 0;
        return (
          <button type="button" key={it.ym} className={`ig-col ${sel === it.ym ? 'sel' : ''}`} onClick={() => onSel(sel === it.ym ? null : it.ym)}
            title={`${MONTHS_FULL[Number(it.ym.slice(5)) - 1]} ${it.ym.slice(0, 4)}: ≈ ${fmtMoney(v, target)}${partial ? ' (нет курса)' : ''}`}>
            <em>{v ? Math.round(v / k).toLocaleString('ru-RU') : ''}{partial ? '*' : ''}</em>
            <b className={partial ? 'partial' : ''} style={{ height: `${Math.max(v ? 3 : 0, Math.abs(v) / max * 100)}%`, background: v < 0 ? 'var(--warn)' : 'var(--ok)', opacity: it.current ? 0.5 : 1 }} />
            <span>{MONTHS[Number(it.ym.slice(5)) - 1]}</span>
          </button>
        );
      })}
    </div>
  );
}

// Подпись «≈ всего» с разбором: что в какой валюте и по какому курсу
function ConvDetail({ it, target, rates }) {
  const src = Object.entries(it.profit).filter(([, v]) => v);
  if (!src.length) return <span className="muted">нет данных</span>;
  return (
    <span>
      {src.map(([c, v], i) => (
        <span key={c}>{i ? ' + ' : ''}{big(v, c)}{c !== target && it.conv.parts[c] != null ? <span className="muted"> ({rateFor(rates, it.ym, c, target) >= 1 ? `× ${String(Math.round(rateFor(rates, it.ym, c, target) * 100) / 100).replace('.', ',')}` : `÷ ${String(Math.round(rateFor(rates, it.ym, target, c) * 100) / 100).replace('.', ',')}`} = {big(it.conv.parts[c], target)})</span> : null}{it.conv.missing.includes(c) ? <span style={{ color: 'var(--warn)' }}> (нет курса — не учтено)</span> : null}</span>
      ))}
      {' '}= <b>≈ {big(it.conv.total, target)}</b>
    </span>
  );
}

function Calendar({ days }) {
  const first = new Date(days[0].date + 'T00:00:00Z').getUTCDay(); // 0 = вс
  const lead = (first + 6) % 7; // неделя с понедельника
  return (
    <div className="ig-cal">
      {['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'].map((w) => <div key={w} className="w">{w}</div>)}
      {Array.from({ length: lead }).map((_, i) => <div key={'e' + i} className="e" />)}
      {days.map((d) => <div key={d.date} className={d.state} title={`${fmtDate(d.date)} — ${STATE_TITLE[d.state]}${d.rentalId ? ` · №${d.rentalId}` : ''}`}>{Number(d.date.slice(8))}</div>)}
    </div>
  );
}

// ─────────────────────────────────────────────
export default function Reports() {
  const today = localToday();
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [per, setPer] = useState('prev');
  const [range, setRange] = useState(() => monthRange(shiftMonth(today.slice(0, 7), -1)));
  const [carId, setCarId] = useState('');
  const [cur, setCur] = useState('TRY');
  const [target, setTarget] = useState('TRY'); // в какой валюте «≈ всего»
  const [selMonth, setSelMonth] = useState(null);
  const [showTables, setShowTables] = useState(false);
  const [showDebts, setShowDebts] = useState(false);
  const [fxOpen, setFxOpen] = useState(false);
  const { role } = usePerms();
  const isAdmin = role === 'admin';

  useEffect(() => {
    let alive = true;
    Promise.all([rentalsApi.list(), carsApi.list(), carExpApi.listAll(), offExpApi.list(), fxApi.list()])
      .then(([rentals, cars, carExpenses, officeExpenses, rates]) => { if (alive) setData({ rentals, cars, carExpenses, officeExpenses, rates }); })
      .catch((e) => alive && setErr(String(e.message || e)));
    return () => { alive = false; };
  }, []);
  const reloadRates = async () => { const rates = await fxApi.list(); setData((d) => ({ ...d, rates })); };

  const pick = (p) => {
    setPer(p);
    const ym = today.slice(0, 7);
    if (p === 'cur') setRange(monthRange(ym));
    if (p === 'prev') setRange(monthRange(shiftMonth(ym, -1)));
    if (p === 'year') setRange({ from: `${today.slice(0, 4)}-01-01`, to: `${today.slice(0, 4)}-12-31` });
  };
  const { from, to } = range;
  const cid = carId ? Number(carId) : null;
  const car = data?.cars.find((c) => c.id === cid) || null;
  const toEff = to > today ? today : to;
  const longPeriod = (Date.parse(toEff) - Date.parse(from)) / 86400000 > 62;

  const rep = useMemo(() => {
    if (!data || !from || !to || from > to || from > today) return null;
    const sum = summary(data, from, to, today, cid);
    return {
      sum,
      avg: fleetAverage(sum, cid ? data.cars.filter((c) => c.id === cid) : data.cars, from, to, today, dataSince(data)),
      since: dataSince(data),
      cars: cid ? [] : byCar(data, from, to, today),
      months: monthly(data, today, 12, cid),
      cats: expenseCategories(data, from, to, today, cid),
      fwd: forward(data, today, 3, cid),
      pay: car ? payback(data, car, today, data.rates) : null,
      days: car && !longPeriod ? carDayStates(data, car, from, toEff, today) : null,
      carDays: !cid && !longPeriod ? Object.fromEntries(data.cars.map((c) => [c.id, carDayStates(data, c, from, toEff, today)])) : null,
      periodMonths: profitByMonth(data, from, to, today, cid),
    };
  }, [data, from, to, cid, today, car, longPeriod, toEff]);

  // месяцы для курсов: от первой аренды / покупки машины до текущего, новые сверху
  const fxMonths = (() => {
    if (!data) return [];
    let first = today.slice(0, 7);
    for (const r of data.rentals) if (r.issued_at && r.issued_at.slice(0, 7) < first) first = r.issued_at.slice(0, 7);
    for (const c of data.cars) if (c.purchase_date && c.purchase_date.slice(0, 7) < first) first = c.purchase_date.slice(0, 7);
    const out = []; for (let ym = today.slice(0, 7); ym >= first; ym = shiftMonth(ym, -1)) out.push(ym);
    return out;
  })();
  const prevYm = shiftMonth(today.slice(0, 7), -1);
  const prevRateMissing = data && !(data.rates || []).some((x) => String(x.month).slice(0, 7) === prevYm);

  if (err) return <div className="card" style={{ padding: 16, color: 'var(--warn)' }}>Не удалось загрузить данные: {err}</div>;
  if (!data) return <div className="card muted" style={{ padding: 16 }}>Загрузка отчётов…</div>;

  const periodTitle = (() => {
    if (from.slice(0, 7) === to.slice(0, 7) && from.endsWith('-01') && to === monthRange(from.slice(0, 7)).to) {
      const [y, m] = from.split('-'); return `${MONTHS_FULL[Number(m) - 1]} ${y}`;
    }
    if (from.endsWith('-01-01') && to.endsWith('-12-31') && from.slice(0, 4) === to.slice(0, 4)) return `${from.slice(0, 4)} год`;
    return `${fmtDate(from)} – ${fmtDate(to)}`;
  })();
  const running = to > today;
  const s = rep?.sum;

  // валюты, которые есть в периоде; основная — первая из ₺ / $ / €
  const curs = s ? cursIn(s.earned, s.carExpenses, s.officeExpenses) : [];
  const c1 = curs.includes(cur) ? cur : (curs[0] || 'TRY');
  const profitObj = s ? (car ? s.carProfit : s.total) : {};

  const flowRows = s ? [
    { label: 'Заработано', value: s.earned[c1] || 0 },
    ...(car
      ? Object.entries(s.carExpensesByCat).filter(([, v]) => v[c1]).map(([k, v]) => ({ label: `− ${k}`, value: v[c1], kind: 'minus' }))
      : [{ label: '− расходы машин', value: s.carExpenses[c1] || 0, kind: 'minus' }, { label: '− расходы офиса', value: s.officeExpenses[c1] || 0, kind: 'minus' }]),
    { label: '= Прибыль', value: profitObj[c1] || 0, kind: 'total' },
  ] : [];

  const unpaidCurs = s ? cursIn(s.unpaid) : [];
  // «≈ всего» по курсам месяцев
  const rates = data.rates || [];
  const allCurs = rep ? cursIn(...rep.months.map((m) => m.total), ...rep.periodMonths.map((m) => m.profit)) : [];
  // одна валюта — переводить нечего, показываем в ней; несколько — в выбранной (по умолчанию ₺)
  const tgtOptions = allCurs.length > 1 ? CUR_MAIN_ORDER.filter((c) => c === 'TRY' || allCurs.includes(c)) : allCurs;
  const tgt = allCurs.length === 1 ? allCurs[0] : (tgtOptions.includes(target) ? target : 'TRY');
  const monthItems = rep ? rep.months.map((m) => ({ ym: m.ym, current: m.current, profit: m.total, conv: toTarget(m.total, rates, m.ym, tgt) })) : [];
  const yearTotal = monthItems.reduce((a, it) => a + it.conv.total, 0);
  const missMonths = monthItems.filter((it) => it.conv.missing.length);
  const periodConv = rep ? rep.periodMonths.map((m) => ({ ym: m.ym, profit: m.profit, conv: toTarget(m.profit, rates, m.ym, tgt) })) : [];
  const periodTotal = periodConv.reduce((a, it) => a + it.conv.total, 0);
  const periodMiss = periodConv.filter((it) => it.conv.missing.length);
  const multiCur = cursIn(profitObj).length > 1;
  const selItem = monthItems.find((it) => it.ym === selMonth);
  const catCurs = rep ? cursIn(...rep.cats.map((c) => c.sums)) : [];
  const catMain = catCurs[0];
  const fwdCurs = rep ? cursIn(...rep.fwd.map((f) => f.sums)) : [];
  const fwdMain = fwdCurs[0];

  return (
    <div className="reports ig">
      {/* ── Период и машина ── */}
      <div className="rep-bar">
        {[['cur', 'Этот месяц'], ['prev', 'Прошлый месяц'], ['year', 'Этот год']].map(([k, l]) => (
          <button key={k} className={`btn sm ${per === k ? '' : 'ghost'}`} onClick={() => pick(k)}>{l}</button>
        ))}
        <span className="rep-dates">
          <input type="date" value={from} onChange={(e) => { setPer('custom'); setRange({ from: e.target.value, to }); }} />
          <span className="muted">—</span>
          <input type="date" value={to} onChange={(e) => { setPer('custom'); setRange({ from, to: e.target.value }); }} />
        </span>
        <select value={carId} onChange={(e) => setCarId(e.target.value)}>
          <option value="">Весь парк</option>
          {data.cars.map((c) => <option key={c.id} value={c.id}>{c.name}{c.plate ? ` · ${c.plate}` : ''}{c.status === 'sold' ? ' (продана)' : ''}</option>)}
        </select>
        {isAdmin && <button className="btn ghost sm" onClick={() => setFxOpen(true)}>💱 Курсы валют</button>}
      </div>
      {isAdmin && prevRateMissing && (
        <div className="ig-remind" onClick={() => setFxOpen(true)}>
          Введите курс $ и € за {MONTHS_FULL[Number(prevYm.slice(5)) - 1].toLowerCase()} — нужен для окупаемости машин. <b>Ввести ▸</b>
        </div>
      )}
      {fxOpen && <FxModal months={fxMonths} rates={data.rates} onClose={() => setFxOpen(false)} onSaved={reloadRates} />}

      {!rep ? <div className="card muted" style={{ padding: 16 }}>{from > today ? 'Этот период ещё не начался — смотрите «Брони вперёд» в таблицах.' : 'Проверьте даты периода.'}</div> : (<>

      <h2 className="ig-title">
        {car ? <>{car.name}{car.plate ? <span className="muted mono"> · {car.plate}</span> : null}</> : periodTitle}
        <small> · {car ? periodTitle : 'весь парк'}{running ? `, по ${fmtDate(today)}` : ''}</small>
      </h2>
      {rep.since && from < rep.since && (
        <div className="muted" style={{ fontSize: 12.5, margin: '-4px 0 10px' }}>Данные в CRM — с {fmtDate(rep.since)}. Дни раньше этой даты в загрузку и простой не входят.</div>
      )}
      {car && <button className="btn ghost sm" style={{ marginBottom: 10 }} onClick={() => setCarId('')}>← Весь парк</button>}

      {/* ── Крупные цифры машины ── */}
      {car && (
        <div className="ig-kpis">
          <div className="ig-kpi"><div className="v">{cursIn(profitObj).length ? cursIn(profitObj).map((c, i) => <span key={c} style={{ color: profitObj[c] < 0 ? 'var(--warn)' : 'var(--ok)' }}>{i ? ' / ' : ''}{big(profitObj[c], c)}</span>) : '—'}</div><div className="l">Прибыль{multiCur ? <> · ≈ всего {big(periodTotal, tgt)}{periodMiss.length ? ' (не всё — нет курса)' : ''}</> : null}</div></div>
          <div className="ig-kpi"><div className="v">{s.daysRented} из {s.daysAvailable}</div><div className="l">Дней в аренде</div></div>
          <div className="ig-kpi"><div className="v" style={{ color: s.load < LOW_LOAD ? 'var(--warn)' : undefined }}>{pct(s.load)}</div><div className="l">Загрузка · {Math.max(0, s.daysAvailable - s.daysRented)} {dayWord(Math.max(0, s.daysAvailable - s.daysRented))} стояла</div></div>
          <div className="ig-kpi"><div className="v">{cursIn(s.earned).length && s.daysRented ? cursIn(s.earned).map((c, i) => <span key={c}>{i ? ' / ' : ''}{big(Math.round(s.earned[c] / s.daysRented), c)}</span>) : '—'}</div><div className="l">Средняя цена за день</div></div>
        </div>
      )}

      <div className={`ig-grid ${car ? 'two' : 'hero'}`}>
        {/* ── Деньги ── */}
        <section className="card ig-card">
          <h3>{car ? 'Деньги машины' : 'Сколько заработали'}</h3>
          {!car && (
            <div className="ig-hero">
              {cursIn(profitObj).length === 0 ? <div className="muted">За этот период нет ни аренд, ни расходов.</div> :
                cursIn(profitObj).map((c, i) => (
                  <div key={c}>
                    <div className={`ig-big ${i ? 'sm' : ''}`} style={{ color: profitObj[c] < 0 ? 'var(--warn)' : 'var(--ok)' }}>{whole(profitObj[c])} <span>{SYM[c]}</span></div>
                    <div className="ig-lbl">{i ? (c === 'USD' ? 'в долларах' : c === 'EUR' ? 'в евро' : 'в лирах') : `общая прибыль ${c === 'TRY' ? 'в лирах' : c === 'USD' ? 'в долларах' : 'в евро'}`}</div>
                  </div>
                ))}
            </div>
          )}
          {multiCur && (
            <div className="ig-total">
              ≈ всего <b>{big(periodTotal, tgt)}</b>
              <span className="muted"> по курсу {periodConv.length > 1 ? 'каждого месяца' : MONTHS_GEN[Number(periodConv[0]?.ym.slice(5)) - 1]}</span>
              {periodMiss.length > 0 && <span style={{ color: 'var(--warn)' }}> · без курса за {periodMiss.map((it) => MONTHS[Number(it.ym.slice(5)) - 1]).join(', ')} — не всё учтено{isAdmin ? <> · <a href="#" className="ig-link" onClick={(e) => { e.preventDefault(); setFxOpen(true); }}>ввести курс</a></> : null}</span>}
            </div>
          )}
          {curs.length > 0 && <>
            <div className="ig-cur-row"><span className="muted">{car ? 'Валюта:' : 'Откуда прибыль:'}</span><CurSwitch curs={curs} cur={c1} setCur={setCur} />{curs.length < 2 && <b>{SYM[c1]}</b>}</div>
            <MoneyFlow rows={flowRows} cur={c1} />
          </>}
          {unpaidCurs.length > 0 && (
            <div className="ig-note warn" onClick={() => setShowDebts(!showDebts)}>
              ⚠ Клиенты ещё должны за этот период: <b>{unpaidCurs.map((c) => big(s.unpaid[c], c)).join(' · ')}</b> ({s.unpaidRows.length} {rentWord(s.unpaidRows.length)}) — {showDebts ? 'скрыть' : 'нажмите, чтобы увидеть кто'}
            </div>
          )}
          {showDebts && (
            <div className="ig-list">
              {s.unpaidRows.map((r) => (
                <div key={r.rental.id}><span><b>№{r.rental.id}</b> · {r.rental.client_name || '—'}{!car && <> · {r.rental.car_name}</>}</span><span className="mono" style={{ color: 'var(--warn)' }}>{fmtMoney(r.unpaid, r.rental.currency)}</span></div>
              ))}
            </div>
          )}
        </section>

        {/* ── Загрузка (парк) / календарь (машина) ── */}
        {!car ? (
          <section className="card ig-card">
            <h3>Насколько загружен парк</h3>
            <div className="ig-ringbox">
              <Ring value={s.load} />
              <div className="ig-ringtxt">
                <div>В среднем каждая машина была в аренде <b>{rep.avg.avgDays} {dayWord(rep.avg.avgDays)} из {rep.avg.periodDays}</b></div>
                <div className="muted" style={{ fontSize: 12.5, marginTop: 6 }}>
                  {rep.avg.carsCount} {carWord(rep.avg.carsCount)} · {s.rentalsCount} {rentWord(s.rentalsCount)}{s.rentalsCount ? <> · клиент брал машину в среднем на <b>{Math.round(s.avgLength)}</b> {dayWord(Math.round(s.avgLength))}</> : null}
                </div>
                {rep.cars.filter((x) => x.load < LOW_LOAD).length > 0 && (
                  <div style={{ marginTop: 8, color: 'var(--warn)' }}><b>{rep.cars.filter((x) => x.load < LOW_LOAD).length}</b> {carWord(rep.cars.filter((x) => x.load < LOW_LOAD).length)} в простое (в аренде меньше {LOW_LOAD * 100}% дней)</div>
                )}
              </div>
            </div>
          </section>
        ) : (
          <section className="card ig-card">
            <h3>{rep.days ? `Дни: ${periodTitle.toLowerCase()}` : 'Загрузка по месяцам'}</h3>
            {rep.days ? (<>
              <Calendar days={rep.days} />
              <DayLegend />
            </>) : (
              <div className="ig-rank">
                {rep.months.filter((m) => m.from <= toEff && m.to >= from).map((m) => (
                  <div key={m.ym} className="ig-rank-row"><span>{MONTHS_FULL[Number(m.ym.slice(5)) - 1]}</span><div className="ig-track sm"><div className="ig-seg" style={{ left: 0, width: pct(m.load), background: m.load < LOW_LOAD ? 'var(--warn)' : 'var(--ok)' }} /></div><span className="ig-v">{pct(m.load)}</span></div>
                ))}
              </div>
            )}
            {s.rentalRows.length > 0 && (
              <div className="ig-list" style={{ marginTop: 10 }}>
                {s.rentalRows.map((r) => (
                  <div key={r.rental.id}>
                    <span><b>№{r.rental.id}</b> · {r.rental.client_name || '—'} · {fmtDate(r.rental.issued_at).slice(0, 5)}–{fmtDate(r.rental.returned_at || r.rental.due_at).slice(0, 5)}</span>
                    <span className="mono" style={{ color: 'var(--ok)' }}>{whole(r.earned)} {SYM[r.rental.currency]}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </div>

      {/* ── Окупаемость (машина) ── */}
      {car && (
        <section className="card ig-card">
          <h3>Окупилась ли машина</h3>
          {!car.purchase_price || !car.purchase_currency ? <div className="muted">Цена покупки не указана — добавьте её в карточке машины («Изм.»), и здесь появится окупаемость.</div>
          : !rep.pay ? null : (() => {
            const p = rep.pay;
            const otherCurs = Object.keys(p.other);
            const onlyOther = otherCurs.length > 0 && !p.profit; // весь доход в другой валюте и курса нет — процент был бы обманчивым
            const monthName = (ym) => `${MONTHS_FULL[Number(ym.slice(5)) - 1].toLowerCase()} ${ym.slice(0, 4)}`;
            return (<>
              {!onlyOther && <div className="ig-pay"><b style={{ width: pct(p.pct) }} /></div>}
              <div style={{ fontSize: 13.5 }}>
                {!onlyOther && <><b>{pct(p.pct)}</b> · </>}куплена {p.since ? fmtDate(p.since) + ' ' : ''}за <b>{big(p.price, p.currency)}</b>
                {!onlyOther && <> · прибыль с покупки <b style={{ color: p.profit < 0 ? 'var(--warn)' : 'var(--ok)' }}>{big(p.profit, p.currency)}</b> · {p.left ? <>осталось <b>{big(p.left, p.currency)}</b></> : <b style={{ color: 'var(--ok)' }}>окупилась ✓</b>}</>}
              </div>
              {p.converted ? <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>Доход в других валютах переведён в {SYM[p.currency]} по курсу того месяца, когда он заработан: {big(p.converted, p.currency)}.</div> : null}
              {otherCurs.length > 0 && (
                <div className="ig-note">
                  Без курса пока не учтено: {otherCurs.map((c) => big(p.other[c].earned - p.other[c].expenses, c)).join(', ')}
                  {p.missingMonths.length ? <> (нет курса за {p.missingMonths.length > 3 ? `${p.missingMonths.length} мес.` : p.missingMonths.map(monthName).join(', ')})</> : null}.
                  {' '}{isAdmin ? <a href="#" className="ig-link" onClick={(e) => { e.preventDefault(); setFxOpen(true); }}>Ввести курс ▸</a> : 'Курс вводит администратор.'}
                </div>
              )}
            </>);
          })()}
          {car.status === 'sold' && <div className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>Продана {fmtDate(car.sold_at)}{car.sale_price ? ` за ${fmtMoney(car.sale_price, car.sale_currency)}` : ''} — деньги инвестора, в прибыль не входят.</div>}
        </section>
      )}

      {/* ── Машины (парк) ── */}
      {!car && (
        <section className="card ig-card">
          <h3>Машины — кто сколько принёс <span className="muted" style={{ fontWeight: 400, fontSize: 12.5 }}>· нажмите на машину</span></h3>
          {rep.cars.length === 0 ? <div className="muted">Нет машин в этом периоде.</div> : (
            <div className="ig-cars">
              {[...rep.cars].sort((a, b) => ((b.profit.TRY || 0) - (a.profit.TRY || 0)) || ((b.profit.USD || 0) - (a.profit.USD || 0)) || ((b.profit.EUR || 0) - (a.profit.EUR || 0))).map((x) => {
                const pc = cursIn(x.profit, x.earned);
                const unpaid = cursIn(x.unpaid);
                return (
                  <button key={x.car.id} type="button" className="ig-car" onClick={() => { setCarId(String(x.car.id)); window.scrollTo?.(0, 0); }}>
                    <div className="top"><span className="name">{x.car.name}</span><span className="plate">{x.car.plate || ''}</span></div>
                    <div className="profit">{pc.length ? pc.map((c, i) => <span key={c} style={{ color: (x.profit[c] || 0) < 0 ? 'var(--warn)' : 'var(--ok)', fontSize: i ? 15 : undefined }}>{i ? ' / ' : ''}{big(x.profit[c] || 0, c)}</span>) : <span className="muted">—</span>}</div>
                    <div className="sub">
                      {(() => { const e = cursIn(x.earned).map((c) => big(x.earned[c], c)); const r = cursIn(x.expenses).map((c) => big(x.expenses[c], c)); return `заработано ${e.length ? e.join(' + ') : '0'} · расходы ${r.length ? r.join(' + ') : '—'}`; })()}
                      {unpaid.length > 0 && <span style={{ color: 'var(--warn)' }}> · не оплачено {unpaid.map((c) => big(x.unpaid[c], c)).join(', ')}</span>}
                    </div>
                    {rep.carDays ? <DayStrip days={rep.carDays[x.car.id]} /> : <div className="ig-meter"><b style={{ width: pct(x.load), background: x.load < LOW_LOAD ? 'var(--warn)' : 'var(--ok)' }} /></div>}
                    <div className="sub">{x.days} из {x.avail} {dayWord(x.avail)} в аренде · {pct(x.load)}{x.load < LOW_LOAD && <span className="ig-tag">простой</span>}{x.car.status === 'sold' && <span className="ig-tag grey">продана</span>}</div>
                  </button>
                );
              })}
            </div>
          )}
          {rep.carDays && <DayLegend />}
        </section>
      )}

      <div className="ig-grid two">
        {/* ── По месяцам ── */}
        <section className="card ig-card">
          <h3>{car ? 'Эта машина по месяцам' : 'Прибыль по месяцам'}</h3>
          {allCurs.length === 0 ? <div className="muted">Данных пока нет.</div> : (<>
            <div className="ig-total" style={{ marginTop: 0 }}>
              За 12 месяцев: <b style={{ color: yearTotal < 0 ? 'var(--warn)' : undefined }}>≈ {big(yearTotal, tgt)}</b>
              {tgtOptions.length > 1 && <span className="ig-cur" style={{ marginLeft: 8 }}>{tgtOptions.map((c) => <button key={c} className={`btn sm ${c === tgt ? '' : 'ghost'}`} onClick={() => setTarget(c)}>{SYM[c]}</button>)}</span>}
            </div>
            {allCurs.length > 1 && <div className="muted" style={{ fontSize: 12 }}>Все валюты переведены в {SYM[tgt]} по курсу того месяца, когда заработаны.</div>}
            <MonthBars items={monthItems} target={tgt} height={car ? 130 : 170} sel={selMonth} onSel={setSelMonth} />
            <div className="ig-month-detail">
              {selItem ? <><b>{MONTHS_FULL[Number(selItem.ym.slice(5)) - 1]} {selItem.ym.slice(0, 4)}:</b> <ConvDetail it={selItem} target={tgt} rates={rates} /></>
                : <span className="muted">Нажмите на столбик — покажу, из чего сложилась сумма.</span>}
            </div>
            <div className="muted" style={{ fontSize: 11.5 }}>
              над столбиком — {Math.max(0, ...monthItems.map((it) => Math.abs(it.conv.total))) >= 1000000 ? 'тыс. ' : ''}{SYM[tgt]} · последний месяц ещё идёт{!car && ' · с учётом расходов офиса'}
              {missMonths.length > 0 && <span style={{ color: 'var(--warn)' }}> · * нет курса за {missMonths.map((it) => MONTHS[Number(it.ym.slice(5)) - 1]).join(', ')} — эти суммы в {SYM[tgt]} не учтены{isAdmin ? <> · <a href="#" className="ig-link" onClick={(e) => { e.preventDefault(); setFxOpen(true); }}>ввести курс</a></> : null}</span>}
            </div>
          </>)}
        </section>

        {/* ── Куда ушли деньги ── */}
        <section className="card ig-card">
          <h3>Куда ушли деньги {catMain && <>· {SYM[catMain]}</>}</h3>
          {!catMain ? <div className="muted">Расходов за период нет.</div> : (<>
            <RankBars cur={catMain} rows={rep.cats.filter((c) => c.sums[catMain]).sort((a, b) => b.sums[catMain] - a.sums[catMain]).map((c) => ({ key: c.kind + c.category, label: `${c.category}${!car ? (c.kind === 'car' ? '' : ' · офис') : ''}`, value: c.sums[catMain] }))} />
            {catCurs.slice(1).map((k) => (
              <div key={k} className="muted" style={{ fontSize: 12 }}>+ в {k === 'USD' ? 'долларах' : k === 'EUR' ? 'евро' : 'лирах'}: {rep.cats.filter((c) => c.sums[k]).map((c) => `${c.category.toLowerCase()} ${big(c.sums[k], k)}`).join(', ')}</div>
            ))}
          </>)}
        </section>
      </div>

      {/* ── Брони вперёд ── */}
      <section className="card ig-card">
        <h3>Уже забронировано вперёд</h3>
        {!fwdMain ? <div className="muted">Будущих броней нет.</div> : (<>
          <RankBars cur={fwdMain} color="var(--ok)" rows={rep.fwd.map((f) => ({ key: f.ym, label: `${MONTHS_FULL[Number(f.ym.slice(5)) - 1]}${f.partial ? ' (остаток)' : ''}`, value: f.sums[fwdMain] || 0, suffix: ` ${SYM[fwdMain]}` }))} />
          <div className="muted" style={{ fontSize: 12 }}>
            {fwdCurs.slice(1).map((k) => `+ ${rep.fwd.filter((f) => f.sums[k]).map((f) => `${big(f.sums[k], k)} в ${MONTHS_GEN[Number(f.ym.slice(5)) - 1].replace(/я$/, 'е').replace(/а$/, 'е')}`).join(', ')}`).filter(Boolean).join(' · ')}
            {fwdCurs.length > 1 ? ' · ' : ''}брони ещё могут отменить
          </div>
        </>)}
      </section>

      {/* ── Таблицы ── */}
      <div style={{ margin: '18px 0 6px' }}>
        <button className="btn ghost" onClick={() => setShowTables(!showTables)}>{showTables ? '▾ Скрыть таблицы' : '▸ Подробно (таблицы и Excel)'}</button>
      </div>
      {showTables && <ReportsTables data={data} from={from} to={to} carId={cid} today={today} onPickCar={(id) => { setCarId(String(id)); }} />}
      </>)}
    </div>
  );
}
