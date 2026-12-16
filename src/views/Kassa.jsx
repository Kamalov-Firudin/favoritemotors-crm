// src/views/Kassa.jsx — «Касса»: только реальные деньги по кассам (макет v6, утверждён 01.12.2026).
// Остаток на начало = стартовый остаток кассы + все движения до начала периода → перенос между
// месяцами считается сам. Валюты не складываются. Переводы между своими кассами не доход и не расход.
import { useEffect, useMemo, useState, Fragment } from 'react';
import { isCarInService } from '../lib/helpers.js';
import {
  cashAccounts as accountsApi, cashMovements as movementsApi, cashTransfers as transfersApi,
  rentals as rentalsApi, payments as paymentsApi, cars as carsApi,
} from '../lib/api.js';
import { fmtMoney, fmtDate, toMinor, fromMinor } from '../lib/helpers.js';
import {
  CUR_ORDER, monthRange, shiftMonth, weekRange, localToday, isoAdd,
  computeKassa, advances, advanceTotals, addAdvanceRows, receiptsByCar, expensesByCategory, debtByCar,
} from '../lib/cash.js';
import { usePerms } from '../lib/perms.js';
import { toast } from '../lib/ui.jsx';
import ExpenseModal, { newExpenseForm } from './ExpenseModal.jsx';

const SYM = { USD: '$', EUR: '€', TRY: '₺' };
const GREEN = '#3B6D11', RED = '#993C1D', OTHER = '#8a5a1a', NOTE = '#2f5d9e';
const MONTHS = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
const monthName = (ym) => { const [y, m] = ym.split('-'); return `${MONTHS[Number(m) - 1]} ${y}`; };

const cell = (v, cur, color) => (v ? <span className="mono" style={{ color, fontWeight: color ? 600 : 400 }}>{fmtMoney(v, cur)}</span> : <span style={{ color: '#c3bdb0' }}>—</span>);
const th = { textAlign: 'right' };
const subTd = { background: '#fbf9f4', fontSize: 12.5, color: 'var(--ink-soft)' };

// Списки движений: последние сверху (16.12.2026). «Перешло из прошлого месяца» (adv_in) — первым, «получено заранее» (adv_out) — последним.
const ADV_RANK = { adv_in: 0, adv_out: 2 };
const newestFirst = (rows) => [...rows].sort((a, b) => {
  const ra = ADV_RANK[a.source] ?? 1, rb = ADV_RANK[b.source] ?? 1;
  if (ra !== rb) return ra - rb;
  if (a.op_date !== b.op_date) return a.op_date < b.op_date ? 1 : -1;
  return Number(b.source_id || 0) - Number(a.source_id || 0);
});

export default function Kassa() {
  const { canWrite, canPurge } = usePerms();
  const todayIso = localToday();
  const curYm = todayIso.slice(0, 7);
  const [per, setPer] = useState('cur'); // week | cur | prev | next | custom
  const [custom, setCustom] = useState(monthRange(curYm));
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [open, setOpen] = useState({});          // раскрытые строки
  const [oldMode, setOldMode] = useState('bycar'); // старые долги: bycar | sep
  const [openingForm, setOpeningForm] = useState(null);
  const [transferForm, setTransferForm] = useState(null);
  const [expense, setExpense] = useState(null); // { kind: 'car'|'office', form }

  const range = useMemo(() => {
    if (per === 'week') return weekRange(todayIso);
    if (per === 'prev') return monthRange(shiftMonth(curYm, -1));
    if (per === 'next') return monthRange(shiftMonth(curYm, 1));
    if (per === 'custom') return custom;
    return monthRange(curYm);
  }, [per, custom, todayIso, curYm]);

  const load = async () => {
    setErr(null);
    try {
      const maxTo = range.to > monthRange(shiftMonth(curYm, 1)).to ? range.to : monthRange(shiftMonth(curYm, 1)).to;
      const [accounts, movements, rentals, payments, cars] = await Promise.all([
        accountsApi.list(), movementsApi.until(maxTo), rentalsApi.list(), paymentsApi.listAll(), carsApi.listAll(),
      ]);
      setData({ accounts, movements, rentals, payments, cars });
    } catch (e) {
      setErr(String(e.message || e));
    }
  };
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (k) => setOpen((o) => ({ ...o, [k]: !o[k] }));

  if (err) return <div className="card" style={{ padding: 16, color: RED }}>Не удалось загрузить кассу: {err}</div>;
  if (!data) return <div className="muted" style={{ padding: 16 }}>Загрузка кассы…</div>;

  const { accounts, movements, rentals, payments, cars } = data;
  const { from, to } = range;
  const curs = CUR_ORDER.filter((c) => accounts.some((a) => a.currency === c));
  const startDate = accounts.reduce((m, a) => (!m || a.opening_date < m ? a.opening_date : m), null);
  const unconfirmed = accounts.filter((a) => !a.opening_confirmed_at);
  const beforeStart = startDate && to < startDate;

  const kassa = computeKassa(accounts, movements, from, to);
  const rentalsById = Object.fromEntries(rentals.map((r) => [r.id, r]));
  const carsById = Object.fromEntries(cars.map((c) => [c.id, c]));
  // Поступления по дням (решение 01.12.2026): оплата аренды делится по дням аренды между месяцами.
  const isFuture = from > todayIso;               // период ещё не начался — показываем только оплату заранее
  const { advStart, advEnd, endList, startList } = advanceTotals(rentals, payments, from, to);
  const adv = endList;                             // получено заранее за следующие месяцы (на конец периода)
  const advSum = advEnd;
  const carry = isFuture ? advances(rentals, payments, isoAdd(from, -1), from, to).filter((a) => a.next > 0) : [];
  const carrySum = {};
  for (const a of carry) carrySum[a.currency] = (carrySum[a.currency] || 0) + a.next;
  const byDays = {}, startNoAdv = {};
  for (const c of CUR_ORDER) {
    const k = kassa.byCurrency[c]; if (!k) continue;
    startNoAdv[c] = (k.start || 0) - (advStart[c] || 0);
    byDays[c] = (k.receipts || 0) - (advEnd[c] || 0) + (advStart[c] || 0);
  }
  const byCar = addAdvanceRows(receiptsByCar(movements, rentalsById, from, to, payments), startList, endList, from, to);
  const debts = debtByCar(rentals);
  const expCats = expensesByCategory(movements, from, to);
  const carLabel = (id) => { const c = carsById[id]; return c ? `${c.name}${c.plate ? ' · ' + c.plate.slice(-4) : ''}` : 'Без машины'; };

  // Машины: все видимые + те, у кого были деньги в периоде (даже если скрыты)
  const carIds = [...new Set([...cars.filter(isCarInService).map((c) => c.id), ...Object.values(byCar).map((c) => c.car_id).filter(Boolean)])];
  const carRows = carIds.map((id) => ({ id, rec: byCar[id], debt: debts[id] || {} }))
    .sort((a, b) => carLabel(a.id).localeCompare(carLabel(b.id), 'ru'));
  const totalReceipts = {}, totalOld = {};
  for (const c of Object.values(byCar)) {
    for (const [cur, v] of Object.entries(c.sums)) totalReceipts[cur] = (totalReceipts[cur] || 0) + v;
    for (const [cur, v] of Object.entries(c.oldSums)) totalOld[cur] = (totalOld[cur] || 0) + v;
  }
  const totalExp = {};
  for (const c of expCats) for (const [cur, v] of Object.entries(c.sums)) totalExp[cur] = (totalExp[cur] || 0) + v;

  const chips = [['week', 'Эта неделя'], ['cur', 'Этот месяц'], ['prev', 'Прошлый месяц'], ['next', 'Следующий месяц']];
  const accName = (id) => accounts.find((a) => a.id === id)?.name || '—';
  const movDesc = (m) => {
    if (m.source === 'transfer_in' || m.source === 'transfer_out') return `Перевод ${m.source === 'transfer_in' ? '←' : '→'}${m.note ? ' · ' + m.note : ''}`;
    if (m.source === 'car_expense') return `${carLabel(m.car_id)} · ${m.category || ''} · ${m.note || ''}`;
    if (m.source === 'office_expense') return `Офис · ${m.category || ''} · ${m.note || ''}`;
    return `№${m.rental_id} · ${carLabel(m.car_id)}${m.source === 'refund' ? ' · Возврат клиенту' : ''}${m.note ? ' · ' + m.note : ''}`;
  };

  return (
    <div>
      {unconfirmed.length > 0 && (
        <div style={{ background: '#fdeee8', border: '1px solid #e8b9a6', color: '#7a2e14', borderRadius: 10, padding: '10px 14px', fontSize: 13, marginBottom: 14, display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <span>⚠ Стартовые остатки на {fmtDate(startDate)} не подтверждены ({unconfirmed.map((a) => a.name).join(', ')}) — «Остаток на начало» считается от {unconfirmed.every((a) => !Number(a.opening_balance)) ? 'нуля' : 'неподтверждённых сумм'}.</span>
          {canPurge && <button className="btn sm" onClick={() => setOpeningForm(Object.fromEntries(accounts.map((a) => [a.id, fromMinor(a.opening_balance)])))}>Ввести стартовые остатки</button>}
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap', alignItems: 'center' }}>
        {chips.map(([k, l]) => <button key={k} className={`btn sm ${per === k ? '' : 'ghost'}`} onClick={() => setPer(k)}>{l}</button>)}
        <input type="date" value={from} onChange={(e) => { setCustom({ from: e.target.value, to }); setPer('custom'); }} style={{ fontSize: 13 }} />
        <input type="date" value={to} onChange={(e) => { setCustom({ from, to: e.target.value }); setPer('custom'); }} style={{ fontSize: 13 }} />
        <button className="btn ghost sm" onClick={load} title="Обновить">↻</button>
        {canPurge && unconfirmed.length === 0 && <button className="btn ghost sm" style={{ marginLeft: 'auto' }} onClick={() => setOpeningForm(Object.fromEntries(accounts.map((a) => [a.id, fromMinor(a.opening_balance)])))}>Стартовые остатки</button>}
      </div>

      {beforeStart ? (
        <div className="card" style={{ padding: 16, fontSize: 14 }}>
          Касса ведётся с <b>{fmtDate(startDate)}</b>. Деньги до этой даты смотрите во вкладке <b>«Финансы (как было)»</b>.
        </div>
      ) : (<>
        {from < startDate && <div className="hint" style={{ fontSize: 12.5, color: NOTE, marginBottom: 8 }}>Касса ведётся с {fmtDate(startDate)} — более ранние дни периода в кассу не входят.</div>}

        {/* ── Итог по валютам ── */}
        {isFuture ? (<>
          <div className="card" style={{ overflowX: 'auto', marginBottom: 8 }}>
            <table>
              <thead><tr><th style={{ background: '#fff27a' }}>{monthName(from.slice(0, 7))} (ещё не начался)</th>{curs.map((c) => <th key={c} style={{ ...th, background: '#fff27a' }}>{SYM[c]}</th>)}</tr></thead>
              <tbody>
                <tr style={{ background: '#fffbd6' }}><td style={{ fontSize: 16, fontWeight: 800 }}>Поступления за {monthName(from.slice(0, 7))} <span className="muted" style={{ fontSize: 12, fontWeight: 400 }}>(оплачено заранее, по дням)</span></td>{curs.map((c) => <td key={c} style={{ ...th, fontSize: 16, fontWeight: 800 }}>{cell(carrySum[c], c, GREEN)}</td>)}</tr>
              </tbody>
            </table>
          </div>
          <div className="hint" style={{ fontSize: 12, color: NOTE, marginBottom: 12 }}>
            Перенос остатка кассы появится {fmtDate(from)} — когда месяц начнётся. Здесь только та часть уже полученных оплат, которая приходится на дни этого месяца.
          </div>
          <div style={{ marginBottom: 18 }}>
            {carry.length === 0 ? <div className="card muted" style={{ padding: 12 }}>Оплат за {monthName(from.slice(0, 7))} заранее нет.</div> : (
              <div className="card" style={{ overflowX: 'auto' }}><table>
                <thead><tr><th>Аренда</th><th>Машина</th><th>Клиент</th><th>Период</th><th style={th}>За {monthName(from.slice(0, 7))}</th></tr></thead>
                <tbody>{carry.map((a) => (
                  <tr key={a.rental.id}><td className="mono">№{a.rental.id}</td><td>{carLabel(a.rental.car_id)}</td><td>{a.rental.client_name}</td>
                    <td className="mono">{fmtDate(a.rental.issued_at)} – {fmtDate(a.rental.returned_at || a.rental.due_at)}</td>
                    <td style={th}>{cell(a.next, a.currency, GREEN)}</td></tr>
                ))}</tbody>
              </table></div>
            )}
          </div>
        </>) : (<>
        <div className="card" style={{ overflowX: 'auto', marginBottom: 8 }}>
          <table>
            <thead><tr><th style={{ background: '#fff27a' }}>{`${fmtDate(from)} – ${fmtDate(to)}`}</th>{curs.map((c) => <th key={c} style={{ ...th, background: '#fff27a' }}>{SYM[c]}</th>)}</tr></thead>
            <tbody>
              <tr style={{ cursor: startList.length ? 'pointer' : 'default' }} onClick={() => startList.length && toggle('advStart')}>
                <td className="muted">Остаток на начало <span style={{ fontSize: 12 }}>(без оплат, полученных раньше за дни этого и следующих месяцев){startList.length ? (open.advStart ? ' ▾' : ' ▸ какие аренды') : ''}</span></td>
                {curs.map((c) => <td key={c} style={th}>{cell(startNoAdv[c], c)}</td>)}
              </tr>
              {open.advStart && startList.map((a) => (
                <tr key={'s' + a.rental.id}><td colSpan={curs.length + 1} style={subTd}>
                  №{a.rental.id} · <b>{carLabel(a.rental.car_id)}</b> · {a.rental.client_name || ''} · аренда {fmtDate(a.rental.issued_at)}–{fmtDate(a.rental.returned_at || a.rental.due_at)} · деньги получены раньше, относятся к дням с {fmtDate(from)}: <b>{fmtMoney(a.advance, a.currency)}</b>
                  {a.next != null && a.next !== a.advance ? <> · из них за этот период {fmtMoney(a.next, a.currency)}</> : null}
                </td></tr>
              ))}
              <tr><td><b>+ Поступления за период</b> <span className="muted" style={{ fontSize: 12 }}>(по дням аренды, за вычетом возвратов)</span></td>{curs.map((c) => <td key={c} style={th}>{cell(byDays[c], c, GREEN)}</td>)}</tr>
              <tr style={{ cursor: adv.length ? 'pointer' : 'default' }} onClick={() => adv.length && toggle('adv')}>
                <td><b>+ Получено заранее</b> <span className="muted" style={{ fontSize: 12 }}>(за следующие месяцы){adv.length ? (open.adv ? ' ▾' : ' ▸') : ''}</span></td>
                {curs.map((c) => <td key={c} style={th}>{cell(advSum[c], c, OTHER)}</td>)}
              </tr>
              {open.adv && adv.map((a) => (
                <tr key={a.rental.id}><td colSpan={curs.length + 1} style={subTd}>
                  №{a.rental.id} · {carLabel(a.rental.car_id)} · {a.rental.client_name || ''} · {fmtDate(a.rental.issued_at)}–{fmtDate(a.rental.returned_at || a.rental.due_at)} · <b>{fmtMoney(a.advance, a.currency)}</b>
                </td></tr>
              ))}
              <tr><td><b>− Расходы</b></td>{curs.map((c) => <td key={c} style={th}>{cell(kassa.byCurrency[c]?.expenses, c, RED)}</td>)}</tr>
              {curs.some((c) => kassa.byCurrency[c]?.payouts) && <tr><td><b>− Выплаты партнёрам</b> <span className="muted" style={{ fontSize: 12 }}>(и рассрочки; прибыль не уменьшают)</span></td>{curs.map((c) => <td key={c} style={th}>{cell(kassa.byCurrency[c]?.payouts, c, RED)}</td>)}</tr>}
              <tr style={{ background: '#fffbd6' }}><td style={{ fontSize: 17, fontWeight: 800 }}>= Остаток на конец <span className="muted" style={{ fontSize: 12, fontWeight: 400 }}>(деньги в кассе)</span></td>{curs.map((c) => <td key={c} style={{ ...th, fontSize: 17, fontWeight: 800 }}>{cell(kassa.byCurrency[c]?.end, c)}</td>)}</tr>
            </tbody>
          </table>
        </div>
        <div className="hint" style={{ fontSize: 12, color: NOTE, marginBottom: 18 }}>
          Оплата аренды делится по дням: часть за дни следующего месяца показана как «Получено заранее» и перейдёт в поступления того месяца.
          Долг, оплаченный позже, идёт в месяц получения. Переводы между своими кассами в итог не входят. Остаток на конец = деньги в кассе.
        </div>
        </>)}

        {!isFuture && (<>
        {/* ── По кассам ── */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '0 0 8px' }}>
          <h3 style={{ fontSize: 15, margin: 0 }}>По кассам</h3>
          {canWrite && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button className="btn sm" onClick={() => setExpense({ kind: 'car', form: newExpenseForm('car', todayIso) })}>+ Расход машины</button>
              <button className="btn sm" onClick={() => setExpense({ kind: 'office', form: newExpenseForm('office', todayIso) })}>+ Расход офиса</button>
              <button className="btn ghost sm" onClick={() => setTransferForm({ transfer_date: todayIso, from_account_id: '', to_account_id: '', amount_from: '', amount_to: '', fx_rate: '', note: '' })}>⇄ Перевод / обмен</button>
            </div>
          )}
        </div>
        <div className="card" style={{ overflowX: 'auto', marginBottom: 18 }}>
          <table>
            <thead><tr><th>Касса</th><th style={th}>Начало</th><th style={th}>Приход</th><th style={th}>Расход и выплаты</th><th style={th}>Переводы</th><th style={th}>Конец</th></tr></thead>
            <tbody>{kassa.accounts.map((x) => {
              const a = x.account, k = 'acc' + a.id;
              const rows = movements.filter((m) => m.account_id === a.id && m.op_date >= from && m.op_date <= to);
              return (
                <Fragment key={a.id}>
                  <tr style={{ cursor: rows.length ? 'pointer' : 'default' }} onClick={() => rows.length && toggle(k)}>
                    <td><span className="muted">{rows.length ? (open[k] ? '▾ ' : '▸ ') : '   '}</span><b>{a.name}</b>{!a.opening_confirmed_at && <span title="Стартовый остаток не подтверждён" style={{ color: RED }}> *</span>}</td>
                    <td style={th}>{cell(x.start, a.currency)}</td>
                    <td style={th}>{cell(x.receipts, a.currency, GREEN)}</td>
                    <td style={th}>{cell(x.expenses + (x.payouts || 0), a.currency, RED)}</td>
                    <td style={th}>{x.transfers ? cell(x.transfers, a.currency, x.transfers > 0 ? GREEN : RED) : cell(0, a.currency)}</td>
                    <td style={th}><b>{fmtMoney(x.end, a.currency)}</b></td>
                  </tr>
                  {open[k] && newestFirst(rows).map((m) => (
                    <tr key={m.source + m.source_id}><td colSpan={5} style={subTd}>{fmtDate(m.op_date)} · {movDesc(m)}</td>
                      <td style={{ ...subTd, ...th }}>{cell(m.amount, m.currency, m.amount < 0 ? RED : GREEN)}</td></tr>
                  ))}
                </Fragment>
              );
            })}</tbody>
          </table>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(440px, 100%), 1fr))', gap: 14, alignItems: 'start' }}>
          {/* ── Поступления по машинам ── */}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', margin: '0 0 8px' }}>
              <h3 style={{ fontSize: 15, margin: 0 }}>Поступления по машинам</h3>
              <div style={{ display: 'flex', gap: 4 }} title="Оплата долга, накопленного до начала периода (по завершённым и по ещё идущим арендам)">
                <button className={`btn sm ${oldMode === 'bycar' ? '' : 'ghost'}`} onClick={() => setOldMode('bycar')}>Старые долги: по машинам</button>
                <button className={`btn sm ${oldMode === 'sep' ? '' : 'ghost'}`} onClick={() => setOldMode('sep')}>отдельной строкой</button>
              </div>
            </div>
            <div className="card" style={{ overflowX: 'auto' }}>
              <table>
                <thead><tr><th>Машина</th>{curs.map((c) => <th key={c} style={th}>{SYM[c]}</th>)}<th style={th}>Долг сейчас</th></tr></thead>
                <tbody>
                  {carRows.map(({ id, rec, debt }) => {
                    // «отдельной строкой»: часть платежа, покрывающая долг до начала периода, уходит в общую строку
                    const rows = (rec?.rows || []).filter((m) => oldMode === 'bycar' || Number(m.amount) !== m.oldAmount);
                    const sums = {};
                    for (const m of rows) sums[m.currency] = (sums[m.currency] || 0) + Number(m.amount) - (oldMode === 'sep' ? m.oldAmount : 0);
                    const k = 'car' + id;
                    return (
                      <Fragment key={id}>
                        <tr style={{ cursor: rows.length ? 'pointer' : 'default' }} onClick={() => rows.length && toggle(k)}>
                          <td><span className="muted">{rows.length ? (open[k] ? '▾ ' : '▸ ') : '   '}</span><b>{carLabel(id)}</b></td>
                          {curs.map((c) => <td key={c} style={th}>{cell(sums[c], c, GREEN)}</td>)}
                          <td style={th}>{Object.keys(debt).length ? Object.entries(debt).map(([c, v]) => <div key={c} className="mono" style={{ color: RED, fontWeight: 600 }}>{fmtMoney(v, c)}</div>) : cell(0)}</td>
                        </tr>
                        {open[k] && newestFirst(rows).map((m) => (
                          <tr key={m.source + m.source_id}>
                            <td style={subTd}>&nbsp;&nbsp;&nbsp;{m.source === 'adv_in' || m.source === 'adv_out' ? '' : fmtDate(m.op_date) + ' · '}№{m.rental_id}
                              <span className="muted"> · аренда {fmtDate(m.rental?.issued_at)}–{fmtDate(m.rental?.returned_at || m.rental?.due_at)}</span>
                              {m.source === 'adv_in' && <span style={{ color: GREEN, fontWeight: 600 }}> · получено раньше, за дни с {fmtDate(from)}</span>}
                              {m.source === 'adv_out' && <span style={{ color: OTHER, fontWeight: 600 }}> · перенесено на следующие месяцы (получено заранее)</span>}
                              {m.oldDebt && <span style={{ color: NOTE, fontWeight: 600 }}> · {m.oldAmount === Number(m.amount) ? 'оплата долга' : `в т.ч. долг ${fmtMoney(m.oldAmount, m.currency)}`} за дни до {fmtDate(from)}</span>}
                              {m.source === 'refund' && <span style={{ color: RED, fontWeight: 600 }}> · Возврат клиенту</span>}
                              {m.kind && m.kind !== 'rental' && <span style={{ color: OTHER, fontWeight: 600 }}> · {m.kind === 'damage' ? 'Повреждение' : m.kind === 'fine' ? 'Штраф' : 'Прочее'}</span>}
                              {m.account_id && accounts.find((a) => a.id === m.account_id)?.kind !== 'cash' && <span className="muted"> · {accName(m.account_id)}</span>}
                              {m.note ? <span className="muted"> · {m.note}</span> : null}
                            </td>
                            {curs.map((c) => <td key={c} style={{ ...subTd, ...th }}>{c === m.currency ? cell(m.amount, c, m.amount < 0 ? RED : undefined) : ''}</td>)}
                            <td style={subTd}></td>
                          </tr>
                        ))}
                      </Fragment>
                    );
                  })}
                  {oldMode === 'sep' && Object.keys(totalOld).length > 0 && (
                    <tr><td><b style={{ color: NOTE }}>Оплата долгов за дни до {fmtDate(from)}</b></td>{curs.map((c) => <td key={c} style={th}>{cell(totalOld[c], c, GREEN)}</td>)}<td></td></tr>
                  )}
                  <tr style={{ background: 'var(--paper)', fontWeight: 800 }}><td>Итого поступления за период <span className="muted" style={{ fontSize: 12, fontWeight: 400 }}>(по дням аренды, возвраты вычтены)</span></td>{curs.map((c) => <td key={c} style={th}>{cell(totalReceipts[c], c)}</td>)}<td></td></tr>
                  {Object.keys(totalOld).length > 0 && (
                    <tr><td className="muted" style={{ fontSize: 12.5 }}>из них оплата долгов за дни до {fmtDate(from)}</td>{curs.map((c) => <td key={c} style={th}>{cell(totalOld[c], c, NOTE)}</td>)}<td></td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* ── Расходы по статьям ── */}
          <div>
            <h3 style={{ fontSize: 15, margin: '0 0 8px' }}>Расходы по статьям</h3>
            <div className="card" style={{ overflowX: 'auto' }}>
              <table>
                <thead><tr><th>Статья</th>{curs.map((c) => <th key={c} style={th}>{SYM[c]}</th>)}</tr></thead>
                <tbody>
                  {expCats.length === 0 && <tr><td colSpan={curs.length + 1} className="muted">Расходов за период нет</td></tr>}
                  {expCats.map((c) => (
                    <Fragment key={c.key}>
                      <tr style={{ cursor: 'pointer' }} onClick={() => toggle('exp' + c.key)}>
                        <td><span className="muted">{open['exp' + c.key] ? '▾ ' : '▸ '}</span>{c.key}</td>
                        {curs.map((cur) => <td key={cur} style={th}>{cell(c.sums[cur], cur, RED)}</td>)}
                      </tr>
                      {open['exp' + c.key] && newestFirst(c.rows).map((m) => (
                        <tr key={m.source + m.source_id}><td style={subTd}>&nbsp;&nbsp;&nbsp;{fmtDate(m.op_date)} · {m.source === 'car_expense' ? carLabel(m.car_id) + ' · ' : ''}{m.note || ''} <span className="muted">· {accName(m.account_id)}</span></td>
                          {curs.map((cur) => <td key={cur} style={{ ...subTd, ...th }}>{cur === m.currency ? cell(-m.amount, cur) : ''}</td>)}</tr>
                      ))}
                    </Fragment>
                  ))}
                  <tr style={{ background: 'var(--paper)', fontWeight: 800 }}><td>Итого расходы</td>{curs.map((c) => <td key={c} style={th}>{cell(totalExp[c], c)}</td>)}</tr>
                </tbody>
              </table>
            </div>
            <div className="hint" style={{ fontSize: 12, color: 'var(--ink-soft)', marginTop: 6 }}>Расход вносится кнопками «+ Расход машины» / «+ Расход офиса» в блоке «По кассам». Изменить или скрыть расход — во вкладке «Финансы (как было)» → «Месяц».</div>
          </div>
        </div>
        </>)}
      </>)}

      {openingForm && <OpeningModal accounts={accounts} form={openingForm} setForm={setOpeningForm} onDone={() => { setOpeningForm(null); load(); }} />}
      {expense && (
        <ExpenseModal
          kind={expense.kind}
          cars={(data?.cars || []).filter(isCarInService).sort((a, b) => String(a.name).localeCompare(String(b.name)))}
          accounts={accounts}
          form={expense.form}
          setForm={(f) => setExpense(f ? { ...expense, form: f } : null)}
          onDone={() => { setExpense(null); load(); }}
        />
      )}
      {transferForm && <TransferModal accounts={accounts} form={transferForm} setForm={setTransferForm} onDone={() => { setTransferForm(null); load(); }} />}
    </div>
  );
}

// ── Стартовые остатки (только админ) ──────────────────────────────────────────
function OpeningModal({ accounts, form, setForm, onDone }) {
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      for (const a of accounts) await accountsApi.setOpening({ id: a.id, opening_balance: toMinor(form[a.id]) });
      toast('Стартовые остатки сохранены', 'success');
      onDone();
    } catch (e) { toast(String(e.message || e), 'error'); }
    finally { setBusy(false); }
  };
  return (
    <div className="overlay"><div className="modal" style={{ maxWidth: 460 }}>
      <div className="modal-head"><h3>Стартовые остатки касс</h3><button className="x" onClick={() => setForm(null)}>×</button></div>
      <div className="modal-body">
        <div className="field full" style={{ gridColumn: '1 / -1', fontSize: 12.5, color: 'var(--ink-soft)' }}>
          Сколько денег было в каждой кассе <b>на утро {fmtDate(accounts[0]?.opening_date)}</b>, по пересчёту — до платежей этого дня. Чужие залоги считаются вместе с наличными.
        </div>
        {accounts.map((a) => (
          <div key={a.id} className="field">
            <label>{a.name}</label>
            <div className="amount-row"><input value={form[a.id] ?? ''} onChange={(e) => setForm({ ...form, [a.id]: e.target.value })} placeholder="0.00" /><span className="muted" style={{ alignSelf: 'center' }}>{SYM[a.currency]}</span></div>
          </div>
        ))}
      </div>
      <div className="modal-foot"><button className="btn ghost" onClick={() => setForm(null)}>Отмена</button><button className="btn" disabled={busy} onClick={save}>Сохранить и подтвердить</button></div>
    </div></div>
  );
}

// ── Перевод между кассами / обмен валюты ─────────────────────────────────────
function TransferModal({ accounts, form, setForm, onDone }) {
  const [busy, setBusy] = useState(false);
  const fromAcc = accounts.find((a) => String(a.id) === String(form.from_account_id));
  const toAcc = accounts.find((a) => String(a.id) === String(form.to_account_id));
  const exchange = fromAcc && toAcc && fromAcc.currency !== toAcc.currency;
  const set = (k) => (e) => {
    const next = { ...form, [k]: e.target.value };
    if (!exchange && k === 'amount_from') next.amount_to = e.target.value;
    if (exchange && (k === 'amount_from' || k === 'amount_to')) {
      const f = parseFloat(String(next.amount_from).replace(',', '.')), t = parseFloat(String(next.amount_to).replace(',', '.'));
      if (f > 0 && t > 0) next.fx_rate = (t / f).toFixed(4);
    }
    setForm(next);
  };
  const save = async () => {
    if (!fromAcc || !toAcc) return toast('Выберите обе кассы');
    if (fromAcc.id === toAcc.id) return toast('Кассы должны быть разными');
    const amount_from = toMinor(form.amount_from), amount_to = exchange ? toMinor(form.amount_to) : amount_from;
    if (amount_from <= 0 || amount_to <= 0) return toast('Укажите сумму');
    setBusy(true);
    try {
      await transfersApi.create({
        transfer_date: form.transfer_date, from_account_id: fromAcc.id, to_account_id: toAcc.id,
        amount_from, amount_to, fx_rate: exchange ? Number(form.fx_rate) || null : null, note: form.note.trim() || null,
      });
      toast(exchange ? 'Обмен записан' : 'Перевод записан', 'success');
      onDone();
    } catch (e) { toast(String(e.message || e), 'error'); }
    finally { setBusy(false); }
  };
  return (
    <div className="overlay"><div className="modal" style={{ maxWidth: 480 }}>
      <div className="modal-head"><h3>{exchange ? 'Обмен валюты' : 'Перевод между кассами'}</h3><button className="x" onClick={() => setForm(null)}>×</button></div>
      <div className="modal-body">
        <div className="field"><label>Дата</label><input type="date" value={form.transfer_date} onChange={set('transfer_date')} /></div>
        <div className="field"><label>Из кассы</label><select value={form.from_account_id} onChange={set('from_account_id')}><option value="">—</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
        <div className="field"><label>В кассу</label><select value={form.to_account_id} onChange={set('to_account_id')}><option value="">—</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
        <div className="field"><label>{exchange ? `Отдал (${SYM[fromAcc.currency]})` : 'Сумма'}</label><input value={form.amount_from} onChange={set('amount_from')} placeholder="0.00" /></div>
        {exchange && (<>
          <div className="field"><label>Получил ({SYM[toAcc.currency]})</label><input value={form.amount_to} onChange={set('amount_to')} placeholder="0.00" /></div>
          <div className="field"><label>Курс</label><input value={form.fx_rate} onChange={set('fx_rate')} placeholder="считается сам" /></div>
        </>)}
        <div className="field full"><label>Заметка</label><input value={form.note} onChange={set('note')} placeholder="сдал наличные в банк, обмен в обменнике…" /></div>
        <div className="field full" style={{ gridColumn: '1 / -1', fontSize: 12, color: 'var(--ink-soft)' }}>Перевод — не доход и не расход: из одной кассы ушло, в другую пришло.</div>
      </div>
      <div className="modal-foot"><button className="btn ghost" onClick={() => setForm(null)}>Отмена</button><button className="btn" disabled={busy} onClick={save}>Записать</button></div>
    </div></div>
  );
}
