// src/views/Reports.jsx — раздел «Отчёты» (макет reports_mockup_v1, 15.12.2026).
// Все расчёты — в src/lib/reports.js (покрыты тестами). Здесь только загрузка данных и вывод.
// Телефон: списки — карточками (table.m-cards), денежные таблицы — прокрутка вбок с закреплённой первой колонкой.
import { useEffect, useMemo, useState } from 'react';
import { rentals as rentalsApi, cars as carsApi, carExpenses as carExpApi, officeExpenses as offExpApi } from '../lib/api.js';
import { fmtMoney, fmtDate } from '../lib/helpers.js';
import { summary, byCar, payback, monthly, expenseCategories, forward, CURS } from '../lib/reports.js';
import { monthRange, shiftMonth, localToday } from '../lib/cash.js';

const SYM = { USD: '$', EUR: '€', TRY: '₺' };
const GREEN = '#3B6D11', RED = 'var(--warn)';
const MONTHS = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const MONTHS_FULL = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
const TABS = [['sum', 'Итог'], ['cars', 'По машинам'], ['months', 'По месяцам'], ['cats', 'Расходы по статьям'], ['fwd', 'Брони вперёд']];
const LOW_LOAD = 0.4;

const pct = (x) => `${Math.round(x * 100)}%`;
const money = (v, c, color) => (v ? <span style={{ color }}>{fmtMoney(v, c)}</span> : <span className="muted">—</span>);
const multi = (o, colorFn) => {
  const ks = CURS.filter((c) => o && o[c]);
  if (!ks.length) return <span className="muted">—</span>;
  return ks.map((c, i) => <span key={c} style={{ color: colorFn ? colorFn(o[c]) : undefined, whiteSpace: 'nowrap' }}>{i ? ' / ' : ''}{fmtMoney(o[c], c)}</span>);
};
const signColor = (v) => (v < 0 ? RED : undefined);
const cursOf = (...objs) => CURS.filter((c) => objs.some((o) => o && o[c]));

function Load({ v }) {
  return (
    <div style={{ minWidth: 90 }}>
      {pct(v)}{v < LOW_LOAD && <span className="badge maintenance" style={{ marginLeft: 6, fontSize: 10 }}>простой</span>}
      <div style={{ height: 6, background: '#ece7dc', borderRadius: 3, marginTop: 4 }}>
        <div style={{ width: pct(Math.min(1, v)), height: 6, borderRadius: 3, background: v < LOW_LOAD ? RED : 'var(--ok)' }} />
      </div>
    </div>
  );
}
function Kpi({ v, l, color }) {
  return <div className="rep-kpi"><div className="v" style={{ color }}>{v}</div><div className="l">{l}</div></div>;
}

// CSV для Excel (разделитель «;», запятая в дробях, BOM — чтобы кириллица открылась правильно)
function downloadCsv(name, rows) {
  const esc = (v) => { const s = v == null ? '' : String(v); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const text = '﻿' + rows.map((r) => r.map(esc).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const num = (v) => (v ? (v / 100).toFixed(2).replace('.', ',') : '');

export default function Reports() {
  const today = localToday();
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [per, setPer] = useState('prev');
  const [range, setRange] = useState(() => monthRange(shiftMonth(today.slice(0, 7), -1)));
  const [carId, setCarId] = useState('');
  const [tab, setTab] = useState('sum');
  const [chartCur, setChartCur] = useState('TRY');
  const [openUnpaid, setOpenUnpaid] = useState(false);

  useEffect(() => {
    let alive = true;
    Promise.all([rentalsApi.list(), carsApi.list(), carExpApi.listAll(), offExpApi.list()])
      .then(([rentals, cars, carExpenses, officeExpenses]) => { if (alive) setData({ rentals, cars, carExpenses, officeExpenses }); })
      .catch((e) => alive && setErr(String(e.message || e)));
    return () => { alive = false; };
  }, []);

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

  const rep = useMemo(() => {
    if (!data || !from || !to || from > to) return null;
    return {
      sum: summary(data, from, to, today, cid),
      cars: byCar(data, from, to, today),
      months: monthly(data, today, 12, cid),
      cats: expenseCategories(data, from, to, today, cid),
      fwd: forward(data, today, 3, cid),
      pay: car ? payback(data, car, today) : null,
    };
  }, [data, from, to, cid, today, car]);

  if (err) return <div className="card" style={{ padding: 16, color: RED }}>Не удалось загрузить данные: {err}</div>;
  if (!data) return <div className="card muted" style={{ padding: 16 }}>Загрузка отчётов…</div>;

  const periodTitle = (() => {
    if (from.slice(0, 7) === to.slice(0, 7) && from.endsWith('-01') && to === monthRange(from.slice(0, 7)).to) {
      const [y, m] = from.split('-'); return `${MONTHS_FULL[Number(m) - 1]} ${y}`;
    }
    return `${fmtDate(from)} – ${fmtDate(to)}`;
  })();
  const running = to > today;
  const s = rep?.sum;

  const exportCsv = () => {
    if (!rep) return;
    const name = `otchet_${tab}_${from}_${to}${car ? '_' + car.name.replace(/\s+/g, '-') : ''}.csv`;
    if (tab === 'cars') {
      const rows = [['Машина', 'Госномер', 'Дней в аренде', 'Дней в парке', 'Загрузка %', ...CURS.flatMap((c) => [`Заработано ${c}`, `Расходы ${c}`, `Прибыль ${c}`])]];
      for (const x of rep.cars) rows.push([x.car.name, x.car.plate || '', x.days, x.avail, Math.round(x.load * 100), ...CURS.flatMap((c) => [num(x.earned[c]), num(x.expenses[c]), num(x.profit[c])])]);
      return downloadCsv(name, rows);
    }
    if (tab === 'months') {
      const rows = [['Месяц', 'Загрузка %', ...CURS.flatMap((c) => [`Заработано ${c}`, `Расходы машин ${c}`, `Расходы офиса ${c}`, `Прибыль ${c}`])]];
      for (const m of rep.months) rows.push([m.ym, Math.round(m.load * 100), ...CURS.flatMap((c) => [num(m.earned[c]), num(m.carExpenses[c]), num(m.officeExpenses[c]), num(m.total[c])])]);
      return downloadCsv(name, rows);
    }
    if (tab === 'cats') {
      const rows = [['Статья', 'Чей расход', ...CURS]];
      for (const c of rep.cats) rows.push([c.category, c.kind === 'car' ? 'машины' : 'офис', ...CURS.map((k) => num(c.sums[k]))]);
      return downloadCsv(name, rows);
    }
    if (tab === 'fwd') {
      const rows = [['Месяц', 'С', 'По', 'Дней', ...CURS]];
      for (const f of rep.fwd) rows.push([f.ym, f.from, f.to, f.days, ...CURS.map((k) => num(f.sums[k]))]);
      return downloadCsv(name, rows);
    }
    const rows = [['Строка', ...CURS],
      ['Заработано', ...CURS.map((c) => num(s.earned[c]))],
      ['из них не оплачено', ...CURS.map((c) => num(s.unpaid[c]))],
      ['Расходы машин', ...CURS.map((c) => num(s.carExpenses[c]))],
      ['Прибыль машин', ...CURS.map((c) => num(s.carProfit[c]))]];
    if (!car) rows.push(['Расходы офиса', ...CURS.map((c) => num(s.officeExpenses[c]))], ['Общая прибыль', ...CURS.map((c) => num(s.total[c]))]);
    rows.push([], ['Аренда', 'Машина', 'Клиент', 'С', 'По', 'Дней в периоде', 'Заработано в периоде', 'Валюта', 'Не оплачено']);
    for (const r of s.rentalRows) rows.push([r.rental.id, r.rental.car_name || '', r.rental.client_name || '', r.rental.issued_at, r.rental.returned_at || r.rental.due_at || '', r.days, num(r.earned), r.rental.currency, num(r.unpaid)]);
    return downloadCsv(name, rows);
  };

  const showCurs = s ? cursOf(s.earned, s.carExpenses, s.officeExpenses) : [];

  return (
    <div className="reports">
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
          <option value="">Все машины</option>
          {data.cars.map((c) => <option key={c.id} value={c.id}>{c.name}{c.plate ? ` · ${c.plate}` : ''}{c.status === 'sold' ? ' (продана)' : ''}</option>)}
        </select>
        <button className="btn ghost sm" onClick={exportCsv} title="Скачать таблицу текущей вкладки для Excel">⇩ Excel</button>
      </div>

      <div className="rep-tabs">
        {TABS.filter(([k]) => !(car && k === 'cars')).map(([k, l]) => (
          <button key={k} className={`btn sm ${tab === k ? '' : 'ghost'}`} onClick={() => setTab(k)}>{l}</button>
        ))}
        {car && <button className="btn ghost sm" onClick={() => setCarId('')}>× {car.name}</button>}
      </div>

      {!rep ? <div className="card muted" style={{ padding: 16 }}>Проверьте даты периода.</div> : (<>

      {/* ── Итог / отчёт по машине ── */}
      {tab === 'sum' && (<>
        <h3 className="rep-h">{car ? `${car.name}${car.plate ? ' · ' + car.plate : ''} · ` : 'Итог · '}{periodTitle}{running && <span className="muted" style={{ fontWeight: 400, fontSize: 13 }}> · по сегодня, {fmtDate(today)}</span>}</h3>

        <div className="rep-kpis">
          <Kpi v={`${s.daysRented} / ${s.daysAvailable}`} l={car ? 'Дней в аренде / в парке' : 'Дней в аренде / всего'} />
          <Kpi v={pct(s.load)} l={car ? `Загрузка · ${Math.max(0, s.daysAvailable - s.daysRented)} дн простоя` : 'Загрузка парка'} color={s.load < LOW_LOAD ? RED : undefined} />
          <Kpi v={s.rentalsCount} l={`Аренд · средний срок ${s.avgLength ? s.avgLength.toFixed(1) : 0} дн`} />
          <Kpi v={car ? multi(Object.fromEntries(Object.entries(s.earned).map(([c, v]) => [c, s.daysRented ? Math.round(v / s.daysRented) : 0]))) : (rep.cars.filter((x) => x.load < LOW_LOAD).length)}
            l={car ? 'Средняя цена за день' : `Машин в простое (< ${LOW_LOAD * 100}%)`} />
        </div>

        <div className="card rep-scroll" style={{ marginTop: 10 }}>
          <table>
            <thead><tr><th className="rep-y">{fmtDate(from)} – {fmtDate(running ? today : to)}</th>{(showCurs.length ? showCurs : ['TRY']).map((c) => <th key={c} className="rep-y num">{SYM[c]}</th>)}</tr></thead>
            <tbody>
              <tr><td><b>Заработано</b> <span className="muted" style={{ fontSize: 12 }}>(по дням аренды)</span></td>{showCurs.map((c) => <td key={c} className="num">{money(s.earned[c], c, GREEN)}</td>)}</tr>
              <tr style={{ cursor: s.unpaidRows.length ? 'pointer' : 'default' }} onClick={() => s.unpaidRows.length && setOpenUnpaid(!openUnpaid)}>
                <td className="muted">&nbsp;&nbsp;из них не оплачено{s.unpaidRows.length ? (openUnpaid ? ' ▾' : ' ▸') : ''}</td>{showCurs.map((c) => <td key={c} className="num">{money(s.unpaid[c], c, RED)}</td>)}
              </tr>
              {openUnpaid && s.unpaidRows.map((r) => (
                <tr key={'u' + r.rental.id}><td colSpan={showCurs.length + 1} style={{ fontSize: 12.5, background: '#faf7f0' }}>
                  №{r.rental.id} · {r.rental.car_name} · {r.rental.client_name || ''} · {fmtDate(r.rental.issued_at)}–{fmtDate(r.rental.returned_at || r.rental.due_at)} · не оплачено за этот период <b style={{ color: RED }}>{fmtMoney(r.unpaid, r.rental.currency)}</b>
                </td></tr>
              ))}
              {car ? Object.entries(s.carExpensesByCat).map(([cat, sums]) => (
                <tr key={cat}><td>− {cat}</td>{showCurs.map((c) => <td key={c} className="num">{money(sums[c], c, RED)}</td>)}</tr>
              )) : <tr><td><b>− Расходы машин</b></td>{showCurs.map((c) => <td key={c} className="num">{money(s.carExpenses[c], c, RED)}</td>)}</tr>}
              <tr className={car ? 'rep-total' : ''}><td><b>= Прибыль {car ? '' : 'машин'}</b></td>{showCurs.map((c) => <td key={c} className="num" style={{ color: signColor(s.carProfit[c]) }}><b>{s.carProfit[c] ? fmtMoney(s.carProfit[c], c) : '—'}</b></td>)}</tr>
              {!car && <>
                <tr><td><b>− Расходы офиса</b></td>{showCurs.map((c) => <td key={c} className="num">{money(s.officeExpenses[c], c, RED)}</td>)}</tr>
                <tr className="rep-total"><td>= Общая прибыль</td>{showCurs.map((c) => <td key={c} className="num" style={{ color: signColor(s.total[c]) }}>{s.total[c] ? fmtMoney(s.total[c], c) : '—'}</td>)}</tr>
              </>}
            </tbody>
          </table>
        </div>
        {showCurs.length === 0 && <div className="muted" style={{ marginTop: 8 }}>За этот период нет ни аренд, ни расходов.</div>}

        {car && rep.pay && (
          <div className="card rep-scroll" style={{ marginTop: 10 }}>
            <table>
              <thead><tr><th>Окупаемость {rep.pay.since ? `с ${fmtDate(rep.pay.since)}` : '(дата покупки не указана — за всё время)'}</th><th className="num">{SYM[rep.pay.currency]}</th></tr></thead>
              <tbody>
                <tr><td>Цена покупки</td><td className="num">{fmtMoney(rep.pay.price, rep.pay.currency)}</td></tr>
                <tr><td>Прибыль с покупки (только в {SYM[rep.pay.currency]})</td><td className="num" style={{ color: signColor(rep.pay.profit) || GREEN }}>{fmtMoney(rep.pay.profit, rep.pay.currency)}</td></tr>
                <tr className="rep-total"><td>{rep.pay.left ? 'Осталось окупить' : 'Окупилась'}</td><td className="num">{rep.pay.left ? `${fmtMoney(rep.pay.left, rep.pay.currency)} · ${pct(rep.pay.pct)}` : '✓ 100%'}</td></tr>
                {Object.entries(rep.pay.other).map(([c, o]) => (
                  <tr key={c}><td className="muted" style={{ fontSize: 12.5 }}>В {SYM[c]} отдельно (в окупаемость не входит): заработано {fmtMoney(o.earned, c)}, расходы {fmtMoney(o.expenses, c)}</td><td className="num muted">{fmtMoney(o.earned - o.expenses, c)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {car?.status === 'sold' && <div className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>Продана {fmtDate(car.sold_at)}{car.sale_price ? ` за ${fmtMoney(car.sale_price, car.sale_currency)}` : ''} — деньги инвестора, в прибыль не входят.</div>}

        <h3 className="rep-h">Аренды в периоде · {s.rentalRows.length}</h3>
        <div className="card">
          {s.rentalRows.length === 0 ? <div className="empty"><b>Аренд в этом периоде нет</b></div> : (
            <table className="m-cards">
              <thead><tr><th>Аренда</th>{!car && <th>Машина</th>}<th>Клиент</th><th>Даты</th><th className="num">Дней в периоде</th><th className="num">Заработано</th><th className="num">Не оплачено</th></tr></thead>
              <tbody>{s.rentalRows.map((r) => (
                <tr key={r.rental.id}>
                  <td className="mono"><b>№{r.rental.id}</b></td>
                  {!car && <td>{r.rental.car_name || '—'}</td>}
                  <td>{r.rental.client_name || '—'}</td>
                  <td className="mono">{fmtDate(r.rental.issued_at)} – {fmtDate(r.rental.returned_at || r.rental.due_at)}</td>
                  <td className="num">{r.days} из {r.totalDays}</td>
                  <td className="num">{money(r.earned, r.rental.currency, GREEN)}</td>
                  <td className="num">{money(r.unpaid, r.rental.currency, RED)}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </div>
      </>)}

      {/* ── По машинам ── */}
      {tab === 'cars' && (<>
        <h3 className="rep-h">По машинам · {periodTitle}<span className="muted" style={{ fontWeight: 400, fontSize: 13 }}> · нажмите на машину, чтобы открыть её отчёт</span></h3>
        <div className="card">
          {rep.cars.length === 0 ? <div className="empty"><b>Нет машин в этом периоде</b></div> : (
            <table className="m-cards">
              <thead><tr><th>Машина</th><th className="num">Дней</th><th>Загрузка</th><th className="num">Заработано</th><th className="num">Расходы</th><th className="num">Прибыль</th><th className="num">В день</th></tr></thead>
              <tbody>{rep.cars.map((x) => (
                <tr key={x.car.id} style={{ cursor: 'pointer' }} onClick={() => { setCarId(String(x.car.id)); setTab('sum'); window.scrollTo?.(0, 0); }}>
                  <td><b>{x.car.name}</b>{x.car.plate ? <span className="muted mono"> · {x.car.plate}</span> : null}{x.car.status === 'sold' && <span className="badge sold" style={{ marginLeft: 6 }}>продана</span>}</td>
                  <td className="num">{x.days} из {x.avail}</td>
                  <td><Load v={x.load} /></td>
                  <td className="num">{multi(x.earned, () => GREEN)}</td>
                  <td className="num">{multi(x.expenses, () => RED)}</td>
                  <td className="num"><b>{multi(x.profit, signColor)}</b></td>
                  <td className="num">{multi(x.perDay)}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </div>
        <div className="rep-hint">Сортировка — по загрузке. «Простой» — загрузка ниже {LOW_LOAD * 100}%. Если доход и расходы в разных валютах, прибыль показана по каждой: «210 $ / −12 000 ₺».</div>
      </>)}

      {/* ── По месяцам ── */}
      {tab === 'months' && (() => {
        const curs = cursOf(...rep.months.map((m) => m.earned), ...rep.months.map((m) => m.carExpenses));
        const cur = curs.includes(chartCur) ? chartCur : (curs[0] || 'TRY');
        const vals = rep.months.map((m) => m.total[cur] || 0);
        const maxAbs = Math.max(1, ...vals.map(Math.abs));
        return (<>
          <h3 className="rep-h">По месяцам · {car ? car.name + ' · ' : ''}{car ? 'прибыль машины' : 'общая прибыль'} за 12 месяцев</h3>
          <div className="card" style={{ padding: '12px 14px' }}>
            <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
              {curs.map((c) => <button key={c} className={`btn sm ${c === cur ? '' : 'ghost'}`} onClick={() => setChartCur(c)}>{SYM[c]}</button>)}
            </div>
            <div className="rep-chart">
              {rep.months.map((m, i) => (
                <div key={m.ym} className="col" title={`${m.ym}: ${fmtMoney(vals[i], cur)}`}>
                  <div className="val">{vals[i] ? Math.round(vals[i] / 100).toLocaleString('ru') : ''}</div>
                  <div className="b" style={{ height: `${Math.max(2, Math.abs(vals[i]) / maxAbs * 100)}%`, background: vals[i] < 0 ? RED : 'var(--ok)', opacity: m.current ? 0.5 : 1 }} />
                  <div className="m">{MONTHS[Number(m.ym.slice(5)) - 1]}{m.current ? '*' : ''}</div>
                </div>
              ))}
            </div>
            <div className="muted" style={{ fontSize: 11.5 }}>* текущий месяц — по сегодня, он ещё идёт.</div>
          </div>
          <div className="card rep-scroll" style={{ marginTop: 10 }}>
            <table>
              <thead><tr><th>Месяц</th><th className="num">Загрузка</th>{curs.map((c) => <th key={c} className="num">Заработано {SYM[c]}</th>)}{curs.map((c) => <th key={'e' + c} className="num">Расходы {SYM[c]}</th>)}{curs.map((c) => <th key={'p' + c} className="num">Прибыль {SYM[c]}</th>)}</tr></thead>
              <tbody>{rep.months.slice().reverse().map((m) => {
                const exp = {}; for (const c of curs) exp[c] = (m.carExpenses[c] || 0) + (car ? 0 : (m.officeExpenses[c] || 0));
                return (
                  <tr key={m.ym}>
                    <td><b>{MONTHS_FULL[Number(m.ym.slice(5)) - 1]} {m.ym.slice(0, 4)}</b>{m.current && <span className="muted" style={{ fontSize: 12 }}> · пока</span>}</td>
                    <td className="num">{pct(m.load)}</td>
                    {curs.map((c) => <td key={c} className="num">{money(m.earned[c], c, GREEN)}</td>)}
                    {curs.map((c) => <td key={'e' + c} className="num">{money(exp[c], c, RED)}</td>)}
                    {curs.map((c) => <td key={'p' + c} className="num" style={{ color: signColor(m.total[c]) }}><b>{m.total[c] ? fmtMoney(m.total[c], c) : '—'}</b></td>)}
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
          {!car && <div className="rep-hint">Расходы и прибыль здесь — с учётом расходов офиса.</div>}
        </>);
      })()}

      {/* ── Расходы по статьям ── */}
      {tab === 'cats' && (() => {
        const curs = cursOf(...rep.cats.map((c) => c.sums));
        const main = curs.includes('TRY') ? 'TRY' : curs[0];
        const tot = rep.cats.reduce((a, c) => a + (c.sums[main] || 0), 0);
        const rows = rep.cats.slice().sort((a, b) => (b.sums[main] || 0) - (a.sums[main] || 0));
        return (<>
          <h3 className="rep-h">Расходы по статьям · {car ? car.name + ' · ' : ''}{periodTitle}</h3>
          <div className="card rep-scroll">
            {rows.length === 0 ? <div className="empty"><b>Расходов за период нет</b></div> : (
              <table>
                <thead><tr><th>Статья</th>{curs.map((c) => <th key={c} className="num">{SYM[c]}</th>)}{main && <th>Доля в {SYM[main]}</th>}</tr></thead>
                <tbody>{rows.map((c) => (
                  <tr key={c.kind + c.category}>
                    <td>{c.category} <span className="muted" style={{ fontSize: 12 }}>· {c.kind === 'car' ? 'машины' : 'офис'}</span></td>
                    {curs.map((k) => <td key={k} className="num">{money(c.sums[k], k, RED)}</td>)}
                    {main && <td style={{ minWidth: 110 }}>{tot ? pct((c.sums[main] || 0) / tot) : '—'}<div style={{ height: 6, background: '#ece7dc', borderRadius: 3, marginTop: 4 }}><div style={{ height: 6, borderRadius: 3, background: 'var(--accent)', width: tot ? pct((c.sums[main] || 0) / tot) : 0 }} /></div></td>}
                  </tr>
                ))}</tbody>
              </table>
            )}
          </div>
        </>);
      })()}

      {/* ── Брони вперёд ── */}
      {tab === 'fwd' && (() => {
        const curs = cursOf(...rep.fwd.map((f) => f.sums));
        return (<>
          <h3 className="rep-h">Брони вперёд · {car ? car.name + ' · ' : ''}с {fmtDate(rep.fwd[0]?.from)}</h3>
          <div className="card rep-scroll">
            <table>
              <thead><tr><th>Месяц</th>{curs.map((c) => <th key={c} className="num">{SYM[c]}</th>)}<th className="num">Дней аренды</th></tr></thead>
              <tbody>{rep.fwd.map((f) => (
                <tr key={f.ym}>
                  <td><b>{MONTHS_FULL[Number(f.ym.slice(5)) - 1]} {f.ym.slice(0, 4)}</b>{f.partial && <span className="muted" style={{ fontSize: 12 }}> · остаток с {fmtDate(f.from)}</span>}</td>
                  {curs.map((c) => <td key={c} className="num">{money(f.sums[c], c, GREEN)}</td>)}
                  <td className="num">{f.days || '—'}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <div className="rep-hint">Считаются выданные машины (оставшиеся дни) и брони, по дням, которые приходятся на месяц. Отменённые не считаются. Это ещё не деньги: брони могут отменить.</div>
        </>);
      })()}
      </>)}
    </div>
  );
}
