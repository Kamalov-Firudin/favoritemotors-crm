import React, { useState, useEffect, useCallback } from 'react';
import { countsAsDebt } from '../lib/debt.js';
import { cars as carsApi, rentals as rentalsApi, carExpenses, officeExpenses, payments as paymentsApi, cashAccounts as accountsApi, METHOD_BY_KIND, CAR_EXPENSE_CATS, OFFICE_EXPENSE_CATS, PAYMENT_KIND_LABELS } from '../lib/api.js';
import { CURRENCIES, toMinor, fromMinor, fmtMoney, fmtDate, rentalDaysT } from '../App.jsx';
import * as XLSX from 'xlsx';
import { toast, confirmDialog } from '../lib/ui.jsx';
import { usePerms } from '../lib/perms.js';

const today = () => new Date().toISOString().slice(0, 10);
const thisMonth = () => new Date().toISOString().slice(0, 7); // YYYY-MM

// Предустановленные периоды
function getPeriods() {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth(); // 0-based

  const monthStart = (y, m) => `${y}-${String(m + 1).padStart(2, '0')}-01`;
  const monthEnd = (y, m) => {
    const last = new Date(y, m + 1, 0).getDate();
    return `${y}-${String(m + 1).padStart(2, '0')}-${last}`;
  };
  const qStart = (y, q) => monthStart(y, q * 3);
  const qEnd = (y, q) => monthEnd(y, q * 3 + 2);
  const curQ = Math.floor(m / 3);

  return [
    { label: 'Этот месяц',    from: monthStart(y, m),     to: monthEnd(y, m) },
    { label: 'Прошлый месяц', from: monthStart(y, m - 1 < 0 ? 11 : m - 1), to: monthEnd(y, m - 1 < 0 ? 11 : m - 1) },
    { label: 'Этот квартал',  from: qStart(y, curQ),       to: qEnd(y, curQ) },
    { label: `${y} год`,      from: `${y}-01-01`,           to: `${y}-12-31` },
    { label: `${y - 1} год`,  from: `${y - 1}-01-01`,       to: `${y - 1}-12-31` },
  ];
}

function sumByCurrency(rows) {
  const r = {};
  for (const row of rows) {
    const cur = row.currency || 'TRY';
    r[cur] = (r[cur] || 0) + (Number(row.amount) || 0);
  }
  return r;
}

// Делит сумму аренды по календарным месяцам её срока, пропорционально дням.
// Завершённые — по фактическим датам (выдача–возврат), идущие/брони — по плановым (выдача–план).
// Возвращает { 'YYYY-MM': доля_в_копейках }, доли в сумме дают полную сумму.
const DAY_MS = 86400000;
function monthSplit(r) {
  const amt = Number(r.amount) || 0;
  const startISO = r.issued_at;
  const endISO = r.returned_at || r.due_at || startISO;
  if (!startISO) return {};
  const start = new Date(startISO + 'T00:00:00Z');
  const end = new Date(endISO + 'T00:00:00Z');
  const totalDays = Math.round((end - start) / DAY_MS);
  if (!Number.isFinite(totalDays) || totalDays <= 0) return { [startISO.slice(0, 7)]: amt };
  const dayCount = {};
  for (let i = 0; i < totalDays; i++) {
    const ym = new Date(start.getTime() + i * DAY_MS).toISOString().slice(0, 7);
    dayCount[ym] = (dayCount[ym] || 0) + 1;
  }
  const yms = Object.keys(dayCount).sort();
  const out = {};
  let assigned = 0;
  yms.forEach((ym, idx) => {
    const portion = idx === yms.length - 1 ? amt - assigned : Math.round(amt * dayCount[ym] / totalDays);
    assigned += idx === yms.length - 1 ? 0 : portion;
    out[ym] = portion;
  });
  return out;
}

function SumLine({ sums, color }) {
  // Валюты в фиксированном порядке, каждая на своей строке.
  // whiteSpace:nowrap не даёт символу валюты оторваться от числа при переносе,
  // tabular-nums выравнивает разряды по вертикали.
  const entries = CURRENCIES.filter((c) => sums[c] != null).map((c) => [c, sums[c]]);
  if (entries.length === 0) return <span style={{ color: 'var(--muted)' }}>—</span>;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
      {entries.map(([cur, amt]) => (
        <span key={cur} style={{ color, fontWeight: 500, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
          {fmtMoney(amt, cur)}
        </span>
      ))}
    </div>
  );
}

const CAT_COLORS = {
  'ТО': '#EF9F27', 'Ремонт': '#D85A30', 'Страхование': '#639922',
  'Шины': '#378ADD', 'Мойка': '#1D9E75',
  'Аренда': '#7F77DD', 'Коммунальные услуги': '#7F77DD', 'Реклама': '#7F77DD',
  'Зарплата': '#7F77DD', 'Связь': '#7F77DD',
  'Прочее': '#888780',
};

const EMPTY_CAR_EXP = { date: today(), category: 'ТО', description: '', amount: '', currency: 'TRY', note: '', car_id: '' };
const EMPTY_OFF_EXP = { date: today(), category: 'Аренда', description: '', amount: '', currency: 'TRY', note: '' };

export default function Finances() {
  const { canWrite } = usePerms();
  const periods = getPeriods();
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [reportFrom, setReportFrom] = useState(periods[0].from);
  const [reportTo, setReportTo] = useState(periods[0].to);
  const [reportTab, setReportTab] = useState('month'); // 'month' | 'report'
  const [exporting, setExporting] = useState(false);
  const [exportPick, setExportPick] = useState(false);
  const [rentals, setRentals] = useState([]);
  const [cars, setCars] = useState([]);
  const [carExp, setCarExp] = useState([]);
  const [offExp, setOffExp] = useState([]);
  const [payments, setPayments] = useState([]);
  const [cats, setCats] = useState({ car: [], office: [] });
  const [carForm, setCarForm] = useState(null);
  // Кассы (миграция 01.12.2026): у расхода выбирается касса своей валюты; пусто = наличные по умолчанию.
  const [cashAccs, setCashAccs] = useState([]);
  useEffect(() => { accountsApi.list().then(setCashAccs).catch(() => setCashAccs([])); }, []);
  const withAccount = (form) => {
    const acc = cashAccs.find((a) => String(a.id) === String(form.account_id || ''));
    if (acc && acc.currency !== form.currency) throw new Error(`Касса «${acc.name}» в другой валюте — выберите кассу в ${form.currency}`);
    return { account_id: acc ? acc.id : null, method: acc ? METHOD_BY_KIND[acc.kind] : null };
  };
  const [offForm, setOffForm] = useState(null);
  const [filterCar, setFilterCar] = useState('');
  const [showCarry, setShowCarry] = useState(false);

  const load = useCallback(async () => {
    const [r, c, ce, oe, pm, ct] = await Promise.all([
      rentalsApi.list(),
      carsApi.list(),
      carExpenses.listAll(),
      officeExpenses.list(),
      paymentsApi.listAll(),
      Promise.resolve({ car: CAR_EXPENSE_CATS, office: OFFICE_EXPENSE_CATS }),
    ]);
    setRentals(r); setCars(c); setCarExp(ce); setOffExp(oe);
    setPayments(pm.map((p) => ({ ...p, car_id: p.rentals?.car_id })));
    setCats(ct);
  }, []);

  useEffect(() => { load(); }, [load]);

  const [y, mo] = month.split('-').map(Number);
  const from = `${month}-01`;
  const lastDay = new Date(y, mo, 0).getDate();
  const to = `${month}-${String(lastDay).padStart(2, '0')}`;

  const filteredRentals = rentals.filter((r) => {
    const d = r.issued_at || '';
    return d >= from && d <= to && (r.status === 'completed' || r.status === 'active');
  });

  const filteredCarExp = carExp.filter((e) => e.date >= from && e.date <= to);
  const filteredOffExp = offExp.filter((e) => e.date >= from && e.date <= to);

  // ── КАССА месяца ──
  // Получено = реально поступившие платежи по дате платежа (paid_at) в этом месяце
  const monthPayments = payments.filter((p) => p.paid_at >= from && p.paid_at <= to && (!filterCar || String(p.car_id) === filterCar));
  const receivedSums = sumByCurrency(monthPayments); // всего поступило (аренда + прочее)
  // Разнос прихода по категории: аренда отдельно, возмещения/штрафы/прочее отдельно.
  const isRentalP = (p) => (p.kind ?? 'rental') === 'rental';
  const receivedRentalSums = sumByCurrency(monthPayments.filter(isRentalP));
  const receivedOtherSums = sumByCurrency(monthPayments.filter((p) => !isRentalP(p)));
  // Долг клиентов = сколько ещё не доплачено СЕЙЧАС по всем незакрытым арендам (не только этого месяца —
  // долги тянутся через месяцы). По-клиентски: переплата клиента гасит его же долг, но не долг другого.
  // Отдельно — переплата (наш долг перед клиентом). Брони и отменённые в расчёт не идут.
  const debtRentals = rentals.filter((r) => countsAsDebt(r) && (!filterCar || String(r.car_id) === filterCar));
  const balByClient = {};
  for (const r of debtRentals) {
    const cur = r.currency || 'TRY';
    const d = Number(r.amount || 0) - Number(r.paid || 0);
    (balByClient[r.client_id] = balByClient[r.client_id] || {});
    balByClient[r.client_id][cur] = (balByClient[r.client_id][cur] || 0) + d;
  }
  const debtSums = {}, creditSums = {};
  for (const cid in balByClient) for (const cur in balByClient[cid]) {
    const v = balByClient[cid][cur];
    if (v > 0) debtSums[cur] = (debtSums[cur] || 0) + v;
    else if (v < 0) creditSums[cur] = (creditSums[cur] || 0) + (-v);
  }
  // Бронь = сумма броней, выдача которых в этом месяце (справочно, в прибыль НЕ идёт)
  const monthBookings = rentals.filter((r) => r.status === 'reserved' && (r.issued_at || '') >= from && (r.issued_at || '') <= to && (!filterCar || String(r.car_id) === filterCar));
  const bookingSums = sumByCurrency(monthBookings);

  const carExpSums = sumByCurrency(filterCar ? filteredCarExp.filter((e) => String(e.car_id) === filterCar) : filteredCarExp);
  const offExpSums = sumByCurrency(filteredOffExp);
  // Общий расход = расходы машин + расходы офиса, по каждой валюте отдельно
  const totalExpSums = {};
  for (const cur of new Set([...Object.keys(carExpSums), ...Object.keys(offExpSums)]))
    totalExpSums[cur] = (carExpSums[cur] || 0) + (offExpSums[cur] || 0);

  // Касса за месяц = все поступления (аренда + прочее) − все расходы (машины + офис),
  // по каждой валюте отдельно (валюты не смешиваются). Это движение налички за месяц,
  // НЕ вечный остаток. Так возмещение ремонта (+) и сам ремонт (−) видны в одной валюте.
  const cashSums = {};
  for (const cur of new Set([...Object.keys(receivedSums), ...Object.keys(totalExpSums)]))
    cashSums[cur] = (receivedSums[cur] || 0) - (totalExpSums[cur] || 0);

  // Заработано за месяц — доля ВСЕХ активных/завершённых аренд (в т.ч. выданных ранее),
  //   приходящаяся на выбранный месяц.
  // Ожидается в будущих месяцах — доли тех же аренд, приходящиеся на месяцы после выбранного
  //   (полный прогноз дохода, включая длинные аренды, выданные в прошлых месяцах).
  const accrualBase = (filterCar ? rentals.filter((r) => String(r.car_id) === filterCar) : rentals)
    .filter((r) => r.status === 'completed' || r.status === 'active');
  const earnedSums = {};
  for (const r of accrualBase) {
    const split = monthSplit(r);
    if (split[month]) { const cur = r.currency || 'TRY'; earnedSums[cur] = (earnedSums[cur] || 0) + split[month]; }
  }
  const carryByMonth = {}; // { 'YYYY-MM': { cur: minor } } — доли ВСЕХ аренд в будущих месяцах (прогноз)
  for (const r of accrualBase) {
    const cur = r.currency || 'TRY';
    const split = monthSplit(r);
    for (const [ym, portion] of Object.entries(split)) {
      if (ym > month) { (carryByMonth[ym] = carryByMonth[ym] || {}); carryByMonth[ym][cur] = (carryByMonth[ym][cur] || 0) + portion; }
    }
  }
  const carryMonths = Object.keys(carryByMonth).sort();

  // Перенос по машинам (прозрачность начисления):
  //  carryIn  — доля дохода ЭТОГО месяца от аренд, начатых в ПРОШЛЫХ месяцах (пришло сюда).
  //  carryOut — доли аренд, приходящиеся на БУДУЩИЕ месяцы (уйдут вперёд), построчно по машине и месяцу.
  const carryInRows = [];
  const carryOutRows = [];
  for (const r of accrualBase) {
    const split = monthSplit(r);
    const startYM = (r.issued_at || '').slice(0, 7);
    const base = { car: r.car_name || '', plate: r.car_plate || '', client: r.client_name || '', currency: r.currency || 'TRY' };
    if (startYM < month && split[month]) carryInRows.push({ ...base, amount: split[month] });
    for (const [ym, portion] of Object.entries(split)) {
      if (ym > month && portion) carryOutRows.push({ ...base, ym, amount: portion });
    }
  }
  carryInRows.sort((a, b) => b.amount - a.amount);
  carryOutRows.sort((a, b) => a.ym.localeCompare(b.ym) || b.amount - a.amount);
  const carryInSums = {};
  for (const r of carryInRows) carryInSums[r.currency] = (carryInSums[r.currency] || 0) + r.amount;

  // Генерируем список месяцев за последние 12
  const months = [];
  const d = new Date();
  for (let i = 0; i < 12; i++) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    months.push(`${y}-${m}`);
    d.setMonth(d.getMonth() - 1);
  }
  function monthLabel(ym) {
    const [y, m] = ym.split('-');
    const names = ['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
    return `${names[Number(m) - 1]} ${y}`;
  }

  const setF = (setter, form) => (k) => (e) => setter({ ...form, [k]: e.target.value });

  const saveCarExp = async () => {
    if (!carForm.description.trim()) return toast('Укажите описание');
    if (!carForm.car_id) return toast('Выберите машину');
    let acc; try { acc = withAccount(carForm); } catch (e) { return toast(e.message); }
    const payload = { ...carForm, amount: toMinor(carForm.amount), ...acc };
    if (carForm.id) await carExpenses.update(payload);
    else await carExpenses.create(payload);
    setCarForm(null); await load();
  };

  const saveOffExp = async () => {
    if (!offForm.description.trim()) return toast('Укажите описание');
    let acc; try { acc = withAccount(offForm); } catch (e) { return toast(e.message); }
    const payload = { ...offForm, amount: toMinor(offForm.amount), ...acc };
    if (offForm.id) await officeExpenses.update(payload);
    else await officeExpenses.create(payload);
    setOffForm(null); await load();
  };

  const removeCarExp = async (e) => {
    if (!(await confirmDialog(`Удалить «${e.description}»?`, { danger: true, okText: 'Удалить' }))) return;
    await carExpenses.remove(e.id); await load();
  };
  const removeOffExp = async (e) => {
    if (!(await confirmDialog(`Удалить «${e.description}»?`, { danger: true, okText: 'Удалить' }))) return;
    await officeExpenses.remove(e.id); await load();
  };

  const displayCarExp = filterCar ? filteredCarExp.filter((e) => String(e.car_id) === filterCar) : filteredCarExp;
  const displayRentals = accrualBase
    .map((r) => ({ r, portion: monthSplit(r)[month] || 0 }))
    .filter((x) => x.portion > 0)
    .sort((a, b) => a.r.issued_at.localeCompare(b.r.issued_at));

  const STATUS_RU = { reserved: 'Бронь', active: 'В аренде', completed: 'Завершена', cancelled: 'Отменена' };

  const usedCurrencies = () => {
    const s = new Set();
    repRentals.forEach((r) => s.add(r.currency || 'TRY'));
    repCarExp.forEach((e) => s.add(e.currency || 'TRY'));
    repOffExp.forEach((e) => s.add(e.currency || 'TRY'));
    return CURRENCIES.filter((c) => s.has(c));
  };

  const saveBook = (rows, sheetName, suffix) => {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
    XLSX.writeFile(wb, `Отчёт_${suffix}_${reportFrom}_${reportTo}.xlsx`);
    setExportPick(false);
  };

  const exportCars = () => {
    const curs = usedCurrencies();
    const header = ['Машина', 'Гос.номер', 'Аренд', 'Дней', 'Км', ...curs.flatMap((c) => [`Доход ${c}`, `Расход ${c}`, `Прибыль ${c}`])];
    const rows = [header];
    const tot = {}; curs.forEach((c) => (tot[c] = { inc: 0, exp: 0 }));
    carReport.forEach(({ car, days, rentals: rc, inc, exp, profit, km }) => {
      const row = [car.name, car.plate || '', rc, days, km];
      curs.forEach((c) => { row.push((inc[c] || 0) / 100, (exp[c] || 0) / 100, (profit[c] || 0) / 100); tot[c].inc += inc[c] || 0; tot[c].exp += exp[c] || 0; });
      rows.push(row);
    });
    const totRow = ['ИТОГО', '', '', '', ''];
    curs.forEach((c) => totRow.push(tot[c].inc / 100, tot[c].exp / 100, (tot[c].inc - tot[c].exp) / 100));
    rows.push(totRow);
    saveBook(rows, 'Сводка по машинам', 'машины');
  };

  const exportRentals = () => {
    const header = ['Машина', 'Гос.номер', 'Клиент', 'Телефон', 'Выдана', 'Возврат', 'Дней', 'Валюта', 'Сумма', 'Оплачено', 'Долг', 'Статус', 'Заметка'];
    const rows = [header];
    repRentals.slice().sort((a, b) => a.issued_at.localeCompare(b.issued_at)).forEach((r) => {
      const end = r.returned_at || r.due_at;
      const days = end ? rentalDaysT(r.issued_at, r.pickup_time, end, r.return_time) : '';
      const ret = r.returned_at ? fmtDate(r.returned_at) : (r.due_at ? 'до ' + fmtDate(r.due_at) : '');
      const amt = Number(r.amount) || 0, paid = Number(r.paid) || 0;
      rows.push([r.car_name, r.car_plate || '', r.client_name, r.client_phone || '', fmtDate(r.issued_at), ret, days, r.currency, amt / 100, paid / 100, (amt - paid) / 100, STATUS_RU[r.status] || r.status, r.note || '']);
    });
    saveBook(rows, 'Аренды', 'аренды');
  };

  const exportCashflow = () => {
    const header = ['Дата', 'Тип', 'Машина/Категория', 'Описание', 'Валюта', 'Сумма'];
    const all = [];
    repRentals.forEach((r) => all.push([r.issued_at, 'Доход аренды', r.car_name, `Аренда: ${r.client_name}`, r.currency, (Number(r.amount) || 0) / 100]));
    repOtherPayments.forEach((p) => all.push([p.paid_at, 'Прочий доход', PAYMENT_KIND_LABELS[p.kind] || p.kind || '', p.note || '', p.currency, (Number(p.amount) || 0) / 100]));
    repCarExp.forEach((e) => all.push([e.date, 'Расход машины', e.car_name || '', `${e.category || ''} ${e.description || ''}`.trim(), e.currency, (Number(e.amount) || 0) / 100]));
    repOffExp.forEach((e) => all.push([e.date, 'Расход офиса', e.category || '', e.description || '', e.currency, (Number(e.amount) || 0) / 100]));
    all.sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    const rows = [header, ...all.map((a) => [fmtDate(a[0]), a[1], a[2], a[3], a[4], a[5]])];
    saveBook(rows, 'Движение денег', 'деньги');
  };

  // Данные для раздела «Отчёт»
  const repRentals = rentals.filter(r =>
    (r.status === 'completed' || r.status === 'active') &&
    r.issued_at >= reportFrom && r.issued_at <= reportTo
  );
  const repCarExp = carExp.filter(e => e.date >= reportFrom && e.date <= reportTo);
  const repOffExp = offExp.filter(e => e.date >= reportFrom && e.date <= reportTo);
  // Неарендные поступления (возмещения/штрафы/прочее) за период — для «Движения денег».
  const repOtherPayments = payments.filter(p => (p.kind ?? 'rental') !== 'rental' && p.paid_at >= reportFrom && p.paid_at <= reportTo);

  const repIncome = sumByCurrency(repRentals);
  const repCarExpSums = sumByCurrency(repCarExp);
  const repOffExpSums = sumByCurrency(repOffExp);

  // Прибыль по машинам для превью
  const carReport = (cars || []).map(car => {
    const cRentals = repRentals.filter(r => r.car_id === car.id);
    const cExp = repCarExp.filter(e => e.car_id === car.id);
    const days = cRentals.reduce((acc, r) => {
      const end = r.returned_at || r.due_at;
      if (!end) return acc;
      return acc + rentalDaysT(r.issued_at, r.pickup_time, end, r.return_time);
    }, 0);
    const inc = sumByCurrency(cRentals);
    const exp = sumByCurrency(cExp);
    const km = cRentals.reduce((acc, r) => {
      if (r.km_out != null && r.km_in != null && r.km_in >= r.km_out) return acc + (r.km_in - r.km_out);
      return acc;
    }, 0);
    const profit = {};
    new Set([...Object.keys(inc), ...Object.keys(exp)]).forEach(cur => {
      profit[cur] = (inc[cur] || 0) - (exp[cur] || 0);
    });
    return { car, days, rentals: cRentals.length, inc, exp, profit, km };
  }).filter(r => r.rentals > 0 || Object.keys(r.inc).length > 0);

  return (
    <>
      <div className="head">
        <h1>Финансы</h1>
        <div style={{ display: 'flex', gap: 4 }}>
          {[['month', 'Месяц'], ['report', 'Отчёт']].map(([key, label]) => (
            <button key={key} onClick={() => setReportTab(key)}
              className={reportTab === key ? 'btn' : 'btn ghost'}
              style={{ fontSize: 13 }}>{label}</button>
          ))}
        </div>
      </div>

      {/* ── ВКЛАДКА: МЕСЯЦ ── */}
      {reportTab === 'month' && (<>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 20 }}>
          <select value={month} onChange={(e) => setMonth(e.target.value)} style={{ fontSize: 13 }}>
            {months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
          </select>
          <select value={filterCar} onChange={(e) => setFilterCar(e.target.value)} style={{ fontSize: 13 }}>
            <option value="">Все машины</option>
            {cars.map((c) => <option key={c.id} value={String(c.id)}>{c.name}{c.plate ? ` · ${c.plate}` : ''}</option>)}
          </select>
        </div>

        {/* Сводка месяца */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, marginBottom: 20, alignItems: 'start' }}>
          <div className="card" style={{ padding: '12px 16px', borderLeft: '3px solid #3B6D11' }}>
            <div style={{ fontSize: 11, color: 'var(--ink-soft)', marginBottom: 6, fontWeight: 600 }}>Доходы</div>
            <div style={{ fontSize: 10, color: 'var(--ink-soft)', textTransform: 'uppercase', letterSpacing: '.03em' }}>Получено (аренда)</div>
            <div style={{ fontSize: 15, marginBottom: 8 }}><SumLine sums={receivedRentalSums} color="#3B6D11" /></div>
            {Object.keys(receivedOtherSums).length > 0 && (<>
              <div style={{ fontSize: 10, color: 'var(--ink-soft)', textTransform: 'uppercase', letterSpacing: '.03em' }} title="Возмещения ремонта, штрафы и прочее — деньги в кассу, но не за аренду">Прочий приход</div>
              <div style={{ fontSize: 13, marginBottom: 8, fontWeight: 500 }}><SumLine sums={receivedOtherSums} color="#8a5a1a" /></div>
            </>)}
            <div style={{ fontSize: 10, color: 'var(--ink-soft)', textTransform: 'uppercase', letterSpacing: '.03em' }}>Заработано за месяц</div>
            <div style={{ fontSize: 14, fontWeight: 500 }}><SumLine sums={earnedSums} color="#3B6D11" /></div>
            <div style={{ fontSize: 10, color: 'var(--ink-soft)', textTransform: 'uppercase', letterSpacing: '.03em', marginTop: 8 }}>Долг клиентов (всего сейчас)</div>
            <div style={{ fontSize: 13, fontWeight: 500 }}><SumLine sums={debtSums} color="#993C1D" /></div>
            {Object.keys(creditSums).length > 0 && (<>
              <div style={{ fontSize: 10, color: 'var(--ink-soft)', textTransform: 'uppercase', letterSpacing: '.03em', marginTop: 8 }}>Переплата (вернуть клиентам)</div>
              <div style={{ fontSize: 13 }}><SumLine sums={creditSums} color="#3B6D11" /></div>
            </>)}
            {Object.keys(bookingSums).length > 0 && (<>
              <div style={{ fontSize: 10, color: 'var(--ink-soft)', textTransform: 'uppercase', letterSpacing: '.03em', marginTop: 8 }}>Бронь (не в прибыли)</div>
              <div style={{ fontSize: 13 }}><SumLine sums={bookingSums} color="var(--ink-soft)" /></div>
            </>)}
            {(Object.keys(carryInSums).length > 0 || carryMonths.length > 0) && (
              <div style={{ marginTop: 8, borderTop: '1px dashed var(--line)', paddingTop: 6 }}>
                {Object.keys(carryInSums).length > 0 && (
                  <div style={{ fontSize: 11, color: '#3B6D11', marginTop: 2 }}>
                    Пришло из прошлых месяцев: <b>{CURRENCIES.filter((c) => carryInSums[c]).map((c) => fmtMoney(carryInSums[c], c)).join(' · ')}</b>
                  </div>
                )}
                {carryMonths.map((ym) => (
                  <div key={ym} style={{ fontSize: 11, color: '#8a6d3b', marginTop: 2 }}>
                    Уйдёт в {monthLabel(ym)}: <b>{Object.entries(carryByMonth[ym]).map(([cur, v]) => fmtMoney(v, cur)).join(' · ')}</b>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="card" style={{ padding: '12px 16px', borderLeft: '3px solid #993C1D' }}>
            <div style={{ fontSize: 11, color: 'var(--ink-soft)', marginBottom: 6, fontWeight: 600 }}>Общий расход</div>
            <div style={{ fontSize: 15, marginBottom: 8 }}><SumLine sums={totalExpSums} color="#993C1D" /></div>
            <div style={{ fontSize: 10, color: 'var(--ink-soft)', textTransform: 'uppercase', letterSpacing: '.03em' }}>Расходы машин</div>
            <div style={{ fontSize: 13 }}><SumLine sums={carExpSums} color="#993C1D" /></div>
            <div style={{ fontSize: 10, color: 'var(--ink-soft)', textTransform: 'uppercase', letterSpacing: '.03em', marginTop: 6 }}>Расходы офиса</div>
            <div style={{ fontSize: 13 }}><SumLine sums={offExpSums} color="#993C1D" /></div>
          </div>
          <div className="card" style={{ padding: '12px 16px', borderLeft: '3px solid var(--accent)', background: 'var(--paper)' }}>
            <div style={{ fontSize: 11, color: 'var(--ink-soft)', marginBottom: 2, fontWeight: 600 }} title="Заработано за месяц (аренда, по начислению) + прочий приход − расходы. Главный итог: как отработал месяц.">ПРИБЫЛЬ за месяц</div>
            <div style={{ fontSize: 10, color: 'var(--ink-soft)', marginBottom: 4 }}>доход − расходы · смотреть в конце месяца</div>
            {CURRENCIES.map((cur) => {
              const inc = (earnedSums[cur] || 0) + (receivedOtherSums[cur] || 0);
              const exp = (carExpSums[cur] || 0) + (filterCar ? 0 : offExpSums[cur] || 0);
              const profit = inc - exp;
              if (inc === 0 && exp === 0) return null;
              return <div key={cur} style={{ fontSize: 20, fontWeight: 700, color: profit >= 0 ? '#3B6D11' : '#993C1D' }}>{fmtMoney(profit, cur)}</div>;
            })}
            <div style={{ fontSize: 11, color: 'var(--ink-soft)', textTransform: 'uppercase', letterSpacing: '.03em', marginTop: 12, fontWeight: 600 }} title="Все поступления за месяц (аренда + прочее) минус все расходы, по каждой валюте. Движение налички за месяц, НЕ остаток.">КАССА за месяц</div>
            <div style={{ fontSize: 10, color: 'var(--ink-soft)', marginBottom: 4 }}>сколько налички прибавилось</div>
            {CURRENCIES.filter((cur) => cashSums[cur] != null).map((cur) => (
              <div key={cur} style={{ fontSize: 18, fontWeight: 700, color: (cashSums[cur] || 0) >= 0 ? '#3B6D11' : '#993C1D' }}>{fmtMoney(cashSums[cur] || 0, cur)}</div>
            ))}
          </div>
        </div>

        {/* Перенос по машинам — прозрачность начисления «Заработано» */}
        {(carryInRows.length > 0 || carryOutRows.length > 0) && (
          <div style={{ marginBottom: 20 }}>
            <button className="btn ghost sm" onClick={() => setShowCarry((v) => !v)}>
              {showCarry ? '▾' : '▸'} Перенос по машинам {filterCar ? '' : '(все машины)'} — что пришло в {monthLabel(month)} и что уйдёт вперёд
            </button>
            {showCarry && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginTop: 10 }}>
                <div className="card">
                  <div style={{ padding: '10px 16px', borderBottom: '1px solid var(--line)' }}>
                    <b style={{ fontSize: 13 }}>Пришло в {monthLabel(month)}</b>
                    <div style={{ fontSize: 12, color: 'var(--ink-soft)', marginTop: 2 }}>доход этого месяца от аренд, начатых в прошлых месяцах</div>
                  </div>
                  {carryInRows.length === 0
                    ? <div className="empty" style={{ padding: 14 }}>Ничего не перенесено на этот месяц</div>
                    : (
                      <table>
                        <thead><tr><th>Машина</th><th>Клиент</th><th style={{ textAlign: 'right' }}>Начислено</th></tr></thead>
                        <tbody>{carryInRows.map((r, i) => (
                          <tr key={i}>
                            <td><b>{r.car}</b> <span className="muted mono">{r.plate}</span></td>
                            <td className="muted">{r.client}</td>
                            <td className="mono" style={{ textAlign: 'right', color: '#3B6D11', fontWeight: 500 }}>{fmtMoney(r.amount, r.currency)}</td>
                          </tr>
                        ))}</tbody>
                      </table>
                    )}
                </div>
                <div className="card">
                  <div style={{ padding: '10px 16px', borderBottom: '1px solid var(--line)' }}>
                    <b style={{ fontSize: 13 }}>Уйдёт в будущие месяцы</b>
                    <div style={{ fontSize: 12, color: 'var(--ink-soft)', marginTop: 2 }}>доли текущих аренд после {monthLabel(month)}</div>
                  </div>
                  {carryOutRows.length === 0
                    ? <div className="empty" style={{ padding: 14 }}>Ничего не переносится вперёд</div>
                    : (
                      <table>
                        <thead><tr><th>Машина</th><th>Клиент</th><th>Месяц</th><th style={{ textAlign: 'right' }}>Уйдёт</th></tr></thead>
                        <tbody>{carryOutRows.map((r, i) => (
                          <tr key={i}>
                            <td><b>{r.car}</b> <span className="muted mono">{r.plate}</span></td>
                            <td className="muted">{r.client}</td>
                            <td className="muted">{monthLabel(r.ym)}</td>
                            <td className="mono" style={{ textAlign: 'right', color: '#8a6d3b', fontWeight: 500 }}>{fmtMoney(r.amount, r.currency)}</td>
                          </tr>
                        ))}</tbody>
                      </table>
                    )}
                </div>
              </div>
            )}
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>

          {/* Расходы машин */}
          <div className="card">
            <div style={{ padding: '10px 16px', borderBottom: '1px solid var(--line)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <b style={{ fontSize: 13 }}>Расходы машин</b>
              {canWrite && <button className="btn sm" onClick={() => setCarForm({ ...EMPTY_CAR_EXP })}>+ Добавить</button>}
            </div>
            {displayCarExp.length === 0 ? <div className="empty" style={{ padding: '20px' }}><b>Расходов нет за этот период</b></div> : (
              <div style={{ maxHeight: 260, overflowY: 'auto' }}>
                <table>
                  <thead><tr><th>Дата</th><th>Машина</th><th>Описание</th><th>Сумма</th><th></th></tr></thead>
                  <tbody>{displayCarExp.map((e) => (
                    <tr key={e.id}>
                      <td className="mono muted">{fmtDate(e.date)}</td>
                      <td className="muted" style={{ fontSize: 12 }}>{e.car_name}</td>
                      <td><span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                        <span style={{ width: 7, height: 7, borderRadius: '50%', background: CAT_COLORS[e.category] || '#888', display: 'inline-block', flexShrink: 0 }} />
                        {e.description}
                      </span></td>
                      <td className="mono" style={{ color: '#993C1D', fontWeight: 500 }}>{fmtMoney(e.amount, e.currency)}</td>
                      <td><div className="row-actions">
                        {canWrite && <button className="btn ghost sm" onClick={() => setCarForm({ ...e, amount: fromMinor(e.amount) })}>Изм.</button>}
                        {canWrite && <button className="btn ghost sm" onClick={() => removeCarExp(e)}>Скрыть</button>}
                      </div></td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </div>

          {/* Расходы офиса */}
          <div className="card">
            <div style={{ padding: '10px 16px', borderBottom: '1px solid var(--line)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <b style={{ fontSize: 13 }}>Расходы офиса</b>
              {canWrite && <button className="btn sm" onClick={() => setOffForm({ ...EMPTY_OFF_EXP })}>+ Добавить</button>}
            </div>
            {filteredOffExp.length === 0 ? <div className="empty" style={{ padding: '20px' }}><b>Расходов нет за этот период</b></div> : (
              <div style={{ maxHeight: 260, overflowY: 'auto' }}>
                <table>
                  <thead><tr><th>Дата</th><th>Категория</th><th>Описание</th><th>Сумма</th><th></th></tr></thead>
                  <tbody>{filteredOffExp.map((e) => (
                    <tr key={e.id}>
                      <td className="mono muted">{fmtDate(e.date)}</td>
                      <td><span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                        <span style={{ width: 7, height: 7, borderRadius: '50%', background: CAT_COLORS[e.category] || '#888', display: 'inline-block', flexShrink: 0 }} />
                        {e.category}
                      </span></td>
                      <td>{e.description}</td>
                      <td className="mono" style={{ color: '#993C1D', fontWeight: 500 }}>{fmtMoney(e.amount, e.currency)}</td>
                      <td><div className="row-actions">
                        {canWrite && <button className="btn ghost sm" onClick={() => setOffForm({ ...e, amount: fromMinor(e.amount) })}>Изм.</button>}
                        {canWrite && <button className="btn ghost sm" onClick={() => removeOffExp(e)}>Скрыть</button>}
                      </div></td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </div>

          {/* Доходы — полная ширина внизу со скроллом */}
          <div className="card" style={{ gridColumn: '1 / -1' }}>
            <div style={{ padding: '10px 16px', borderBottom: '1px solid var(--line)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <b style={{ fontSize: 13 }}>Доходы — начислено за месяц</b>
              <span style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{displayRentals.length} записей</span>
            </div>
            {displayRentals.length === 0
              ? <div className="empty" style={{ padding: '20px' }}><b>Нет аренд, приносящих доход в этом месяце</b></div>
              : (
                <div style={{ maxHeight: 240, overflowY: 'auto' }}>
                  <table>
                    <thead><tr><th>Клиент</th><th>Машина</th><th>Срок аренды</th><th>Статус</th><th>Начислено за месяц</th><th>Сумма аренды</th></tr></thead>
                    <tbody>{displayRentals.map(({ r, portion }) => (
                      <tr key={r.id}>
                        <td><b>{r.client_name}</b></td>
                        <td className="muted">{r.car_name}{r.car_plate ? ` · ${r.car_plate}` : ''}</td>
                        <td className="mono muted">{fmtDate(r.issued_at)}–{r.returned_at ? fmtDate(r.returned_at) : (r.due_at ? fmtDate(r.due_at) : '…')}</td>
                        <td>{r.status === 'active' ? <span className="badge out">идёт</span> : <span className="badge done">завершена</span>}</td>
                        <td className="mono" style={{ color: '#3B6D11', fontWeight: 600 }}>{fmtMoney(portion, r.currency)}</td>
                        <td className="mono muted" style={{ fontSize: 12 }}>{fmtMoney(r.amount, r.currency)}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              )
            }
          </div>
        </div>
      </>)}

      {/* ── ВКЛАДКА: ОТЧЁТ ── */}
      {reportTab === 'report' && (<>
        {/* Выбор периода */}
        <div className="card" style={{ padding: '16px 20px', marginBottom: 16 }}>
          <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <div>
              <div style={{ fontSize: 11, color: 'var(--ink-soft)', marginBottom: 4 }}>Быстрый выбор</div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {getPeriods().map((p) => (
                  <button key={p.label} className="btn ghost sm"
                    style={{ fontSize: 12, background: reportFrom === p.from && reportTo === p.to ? 'var(--ink)' : '', color: reportFrom === p.from && reportTo === p.to ? '#fff' : '' }}
                    onClick={() => { setReportFrom(p.from); setReportTo(p.to); }}>
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="field" style={{ margin: 0 }}>
              <label>С</label>
              <input type="date" value={reportFrom} onChange={(e) => setReportFrom(e.target.value)} style={{ width: 140 }} />
            </div>
            <div className="field" style={{ margin: 0 }}>
              <label>По</label>
              <input type="date" value={reportTo} onChange={(e) => setReportTo(e.target.value)} style={{ width: 140 }} />
            </div>
            <button className="btn" onClick={() => setExportPick(true)} style={{ marginLeft: 'auto' }}>
              ↓ Скачать отчёт
            </button>
          </div>
        </div>

        {/* Сводка отчёта */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, marginBottom: 20 }}>
          {[['Доходы', repIncome, '#3B6D11'], ['Расходы машин', repCarExpSums, '#993C1D'], ['Расходы офиса', repOffExpSums, '#993C1D']].map(([label, sums, color]) => (
            <div key={label} className="card" style={{ padding: '12px 16px' }}>
              <div style={{ fontSize: 11, color: 'var(--ink-soft)', marginBottom: 4 }}>{label}</div>
              <SumLine sums={sums} color={color} />
            </div>
          ))}
          <div className="card" style={{ padding: '12px 16px', borderLeft: '3px solid var(--accent)' }}>
            <div style={{ fontSize: 11, color: 'var(--ink-soft)', marginBottom: 4 }}>Чистая прибыль</div>
            {CURRENCIES.map((cur) => {
              const inc = repIncome[cur] || 0;
              const exp = (repCarExpSums[cur] || 0) + (repOffExpSums[cur] || 0);
              const profit = inc - exp;
              if (inc === 0 && exp === 0) return null;
              return <div key={cur} style={{ fontSize: 14, fontWeight: 600, color: profit >= 0 ? '#3B6D11' : '#993C1D' }}>{fmtMoney(profit, cur)}</div>;
            })}
          </div>
        </div>

        {/* Таблица по машинам */}
        <div className="card">
          <div style={{ padding: '10px 16px', borderBottom: '1px solid var(--line)' }}>
            <b style={{ fontSize: 13 }}>По машинам</b>
          </div>
          {carReport.length === 0 ? (
            <div className="empty" style={{ padding: '20px' }}><b>Нет данных за выбранный период</b></div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Машина</th>
                  <th>Аренд</th>
                  <th>Дней</th>
                  <th>Км</th>
                  <th>Доход</th>
                  <th>Расходы</th>
                  <th>Прибыль</th>
                </tr>
              </thead>
              <tbody>
                {carReport.map(({ car, days, rentals: rCount, inc, exp, profit, km }) => (
                  <tr key={car.id}>
                    <td>
                      <b>{car.name}</b>
                      {car.plate && <div style={{ fontSize: 11, color: 'var(--ink-soft)', fontFamily: 'var(--mono)' }}>{car.plate}</div>}
                    </td>
                    <td className="mono">{rCount}</td>
                    <td className="mono">{days}</td>
                    <td className="mono">{km > 0 ? `${km.toLocaleString()} км` : '—'}</td>
                    <td>{CURRENCIES.filter(c => inc[c]).map(c => (
                      <div key={c} style={{ fontSize: 12, color: '#3B6D11', fontWeight: 500 }}>{fmtMoney(inc[c], c)}</div>
                    ))}</td>
                    <td>{CURRENCIES.filter(c => exp[c]).map(c => (
                      <div key={c} style={{ fontSize: 12, color: '#993C1D', fontWeight: 500 }}>{fmtMoney(exp[c], c)}</div>
                    ))}{!CURRENCIES.some(c => exp[c]) && <span style={{ color: 'var(--ink-soft)' }}>—</span>}</td>
                    <td>{CURRENCIES.filter(c => profit[c] !== undefined && (inc[c] || exp[c])).map(c => (
                      <div key={c} style={{ fontSize: 13, fontWeight: 600, color: profit[c] >= 0 ? '#3B6D11' : '#993C1D' }}>{fmtMoney(profit[c], c)}</div>
                    ))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </>)}

      {/* Формы добавления расходов (общие для обеих вкладок) */}
      {carForm && (
        <div className="overlay">
          <div className="modal" style={{ maxWidth: 480 }}>
            <div className="modal-head"><h3>{carForm.id ? 'Изменить расход' : 'Расход машины'}</h3><button className="x" onClick={() => setCarForm(null)}>×</button></div>
            <div className="modal-body">
              <div className="field">
                <label>Машина *</label>
                <select value={carForm.car_id} onChange={setF(setCarForm, carForm)('car_id')}>
                  <option value="">— выберите —</option>
                  {cars.map((c) => <option key={c.id} value={c.id}>{c.name}{c.plate ? ` · ${c.plate}` : ''}</option>)}
                </select>
              </div>
              <div className="field"><label>Дата *</label><input type="date" value={carForm.date} onChange={setF(setCarForm, carForm)('date')} /></div>
              <div className="field">
                <label>Категория</label>
                <select value={carForm.category} onChange={setF(setCarForm, carForm)('category')}>
                  {cats.car.map((c) => <option key={c}>{c}</option>)}
                </select>
              </div>
              <div className="field full"><label>Описание *</label><input value={carForm.description} onChange={setF(setCarForm, carForm)('description')} placeholder="Замена масла + фильтр" /></div>
              <div className="field">
                <label>Сумма</label>
                <div className="amount-row">
                  <input value={carForm.amount} onChange={setF(setCarForm, carForm)('amount')} placeholder="0.00" />
                  <select value={carForm.currency} onChange={setF(setCarForm, carForm)('currency')}>
                    {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
                  </select>
                </div>
              </div>
              {cashAccs.length > 0 && (
                <div className="field">
                  <label>Касса</label>
                  <select value={carForm.account_id || ''} onChange={setF(setCarForm, carForm)('account_id')}>
                    <option value="">Наличные (по умолчанию)</option>
                    {cashAccs.filter((a) => a.currency === carForm.currency && a.is_active && !a.is_default).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                </div>
              )}
              <div className="field full"><label>Заметка</label><input value={carForm.note || ''} onChange={setF(setCarForm, carForm)('note')} /></div>
            </div>
            <div className="modal-foot"><button className="btn ghost" onClick={() => setCarForm(null)}>Отмена</button><button className="btn" onClick={saveCarExp}>Сохранить</button></div>
          </div>
        </div>
      )}

      {offForm && (
        <div className="overlay">
          <div className="modal" style={{ maxWidth: 480 }}>
            <div className="modal-head"><h3>{offForm.id ? 'Изменить расход' : 'Расход офиса'}</h3><button className="x" onClick={() => setOffForm(null)}>×</button></div>
            <div className="modal-body">
              <div className="field"><label>Дата *</label><input type="date" value={offForm.date} onChange={setF(setOffForm, offForm)('date')} /></div>
              <div className="field">
                <label>Категория</label>
                <select value={offForm.category} onChange={setF(setOffForm, offForm)('category')}>
                  {cats.office.map((c) => <option key={c}>{c}</option>)}
                </select>
              </div>
              <div className="field full"><label>Описание *</label><input value={offForm.description} onChange={setF(setOffForm, offForm)('description')} placeholder="Аренда офиса июнь" /></div>
              <div className="field">
                <label>Сумма</label>
                <div className="amount-row">
                  <input value={offForm.amount} onChange={setF(setOffForm, offForm)('amount')} placeholder="0.00" />
                  <select value={offForm.currency} onChange={setF(setOffForm, offForm)('currency')}>
                    {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
                  </select>
                </div>
              </div>
              {cashAccs.length > 0 && (
                <div className="field">
                  <label>Касса</label>
                  <select value={offForm.account_id || ''} onChange={setF(setOffForm, offForm)('account_id')}>
                    <option value="">Наличные (по умолчанию)</option>
                    {cashAccs.filter((a) => a.currency === offForm.currency && a.is_active && !a.is_default).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                </div>
              )}
              <div className="field full"><label>Заметка</label><input value={offForm.note || ''} onChange={setF(setOffForm, offForm)('note')} /></div>
            </div>
            <div className="modal-foot"><button className="btn ghost" onClick={() => setOffForm(null)}>Отмена</button><button className="btn" onClick={saveOffExp}>Сохранить</button></div>
          </div>
        </div>
      )}
      {exportPick && (
        <div className="overlay">
          <div className="modal" style={{ maxWidth: 460 }}>
            <div className="modal-head"><h3>Скачать отчёт</h3><button className="x" onClick={() => setExportPick(false)}>×</button></div>
            <div className="modal-body" style={{ display: 'block' }}>
              <div style={{ fontSize: 12, color: 'var(--ink-soft)', marginBottom: 12 }}>Период: {fmtDate(reportFrom)} — {fmtDate(reportTo)}. Выберите, что выгрузить в Excel:</div>
              <button className="btn ghost" style={{ width: '100%', justifyContent: 'flex-start', textAlign: 'left', marginBottom: 8, padding: '12px 14px', height: 'auto', display: 'block' }} onClick={exportCars}>
                <b>Сводка по машинам</b><div style={{ fontSize: 12, color: 'var(--ink-soft)', marginTop: 2 }}>аренд, дней, км, доход, расходы, прибыль по каждой машине</div>
              </button>
              <button className="btn ghost" style={{ width: '100%', justifyContent: 'flex-start', textAlign: 'left', marginBottom: 8, padding: '12px 14px', height: 'auto', display: 'block' }} onClick={exportRentals}>
                <b>Аренды построчно</b><div style={{ fontSize: 12, color: 'var(--ink-soft)', marginTop: 2 }}>каждая аренда: клиент, даты, дни, сумма, оплачено, долг</div>
              </button>
              <button className="btn ghost" style={{ width: '100%', justifyContent: 'flex-start', textAlign: 'left', padding: '12px 14px', height: 'auto', display: 'block' }} onClick={exportCashflow}>
                <b>Движение денег</b><div style={{ fontSize: 12, color: 'var(--ink-soft)', marginTop: 2 }}>доходы аренд и расходы (машин + офиса) построчно</div>
              </button>
            </div>
            <div className="modal-foot"><button className="btn ghost" onClick={() => setExportPick(false)}>Отмена</button></div>
          </div>
        </div>
      )}
    </>
  );
}
