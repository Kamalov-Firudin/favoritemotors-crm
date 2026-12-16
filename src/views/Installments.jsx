// src/views/Installments.jsx — рассрочка машины (16.12.2026, макет partners_mockup_v1).
//   InstallmentFields — поля рассрочки (в форме новой машины и в окне «Оформить рассрочку»)
//   InstallmentModal  — окно оформления / изменения рассрочки у существующей машины
//   InstallmentPanel  — вкладка «Рассрочка» в карточке машины: прогресс, график, платежи
// Цена покупки машины = цена по договору рассрочки (окупаемость в отчётах считается правильно).
// Платежи по рассрочке — не «расходы машины», а выплаты за счёт доли (Финансы → Распределение).
import { useEffect, useState } from 'react';
import { installments as instApi, partnerPayouts, cars as carsApi } from '../lib/api.js';
import { installmentSchedule, paymentDate } from '../lib/partners.js';
import { fmtMoney, fmtDate, toMinor, fromMinor, CURRENCIES } from '../lib/helpers.js';
import { usePerms } from '../lib/perms.js';
import { toast, confirmDialog } from '../lib/ui.jsx';

const MONTHS = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

export const emptyInstallment = (currency = 'TRY') => ({
  kind: 'fixed', seller: '', total_amount: '', currency, down_payment: '', down_date: '', payments_count: '', payment_amount: '',
  first_payment_date: '', paid_before: '0', due_date: '', term_months: '', paid_before_amount: '', note: '',
});
export const instFromRow = (x) => ({
  ...x, kind: x.kind || 'fixed', total_amount: fromMinor(x.total_amount), down_payment: x.down_payment ? fromMinor(x.down_payment) : '',
  payment_amount: x.payment_amount ? fromMinor(x.payment_amount) : '', payments_count: x.payments_count ? String(x.payments_count) : '',
  paid_before: String(x.paid_before || 0), first_payment_date: x.first_payment_date || '',
  due_date: x.due_date || '', term_months: '', paid_before_amount: x.paid_before_amount ? fromMinor(x.paid_before_amount) : '',
  down_date: x.down_date || '', seller: x.seller || '', note: x.note || '',
});
const base = (f) => ({ kind: f.kind || 'fixed', seller: f.seller?.trim() || null, total_amount: toMinor(f.total_amount), currency: f.currency,
  down_payment: toMinor(f.down_payment), down_date: f.down_date || null, payer: 'investor', note: f.note?.trim() || null });
// срок в месяцах → дата «выплатить до» (от даты договора, иначе от сегодня)
export const dueFromTerm = (start, months) => paymentDate(start || new Date().toISOString().slice(0, 10), Number(months) + 1);

// Проверка и перевод формы в запись базы. Возвращает { row } или { error }.
export function instToRow(f) {
  if (f.kind === 'flexible') {
    const total = toMinor(f.total_amount), down = toMinor(f.down_payment), before = toMinor(f.paid_before_amount);
    if (!(total > 0)) return { error: 'Укажите сумму по договору' };
    if (!f.due_date) return { error: 'Укажите срок или дату «выплатить до»' };
    if (down + before > total) return { error: 'Первый взнос + уже оплачено больше суммы по договору — проверьте цифры' };
    return { row: { ...base(f), due_date: f.due_date, paid_before_amount: before,
      payments_count: null, payment_amount: null, first_payment_date: null, paid_before: 0 } };
  }
  const total = toMinor(f.total_amount), pay = toMinor(f.payment_amount), down = toMinor(f.down_payment);
  const cnt = parseInt(f.payments_count, 10), before = parseInt(f.paid_before || '0', 10);
  if (!(total > 0)) return { error: 'Укажите цену по договору' };
  if (!(cnt > 0)) return { error: 'Укажите количество платежей' };
  if (!(pay > 0)) return { error: 'Укажите сумму платежа' };
  if (!f.first_payment_date) return { error: 'Укажите дату первого платежа' };
  if (before < 0 || before > cnt) return { error: `«Уже оплачено платежей» — от 0 до ${cnt}` };
  if (down + cnt * pay < total * 0.98 || down + cnt * pay > total * 1.02) {
    return { warn: `Первый взнос + ${cnt} × платёж = ${fmtMoney(down + cnt * pay, f.currency)}, а цена по договору ${fmtMoney(total, f.currency)}. Проверьте цифры.`, row: null };
  }
  return { row: { ...base(f), kind: 'fixed', payments_count: cnt, payment_amount: pay, first_payment_date: f.first_payment_date, paid_before: before,
    due_date: null, paid_before_amount: 0 } };
}

export function InstallmentFields({ f, setF, showPaidBefore = true }) {
  const set = (k) => (e) => {
    const v = e.target.value; const next = { ...f, [k]: v };
    // подсказка суммы платежа: (цена − взнос) / количество
    if ((k === 'total_amount' || k === 'down_payment' || k === 'payments_count') && !f._payTouched) {
      const t = toMinor(next.total_amount), d = toMinor(next.down_payment), c = parseInt(next.payments_count, 10);
      if (t > 0 && c > 0) next.payment_amount = fromMinor(Math.round((t - d) / c));
    }
    if (k === 'payment_amount') next._payTouched = true;
    // свободная: срок в месяцах ↔ «выплатить до»
    if (k === 'term_months' || k === 'down_date') {
      const m = parseInt(next.term_months, 10);
      if (m > 0) next.due_date = dueFromTerm(next.down_date, m);
    }
    if (k === 'due_date') next.term_months = '';
    setF(next);
  };
  const flex = f.kind === 'flexible';
  return (<>
    <div className="field full">
      <label>Вид рассрочки</label>
      <div className="seg inst-kind">
        <button type="button" className={!flex ? 'on' : ''} onClick={() => setF({ ...f, kind: 'fixed' })}>Фиксированные платежи</button>
        <button type="button" className={flex ? 'on' : ''} onClick={() => setF({ ...f, kind: 'flexible' })}>Свободные платежи</button>
      </div>
      <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>{flex ? 'Сумма по договору фиксирована, платите любую сумму в любой месяц — главное уложиться в срок.' : 'Одинаковые платежи по графику, например 12 × 12 000 ₺.'}</div>
    </div>
    <div className="field full"><label>Продавец / банк</label><input value={f.seller} onChange={set('seller')} placeholder="Otokoç, Borusan, банк…" /></div>
    {flex ? (<>
      <div className="field"><label>Сумма по договору *</label>
        <div className="amount-row"><input inputMode="decimal" value={f.total_amount} onChange={set('total_amount')} placeholder="полная сумма" />
          <select value={f.currency} onChange={set('currency')}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select></div></div>
      <div className="field"><label>Первый взнос</label><input inputMode="decimal" value={f.down_payment} onChange={set('down_payment')} placeholder="0" /></div>
      <div className="field"><label>Дата договора</label><input type="date" value={f.down_date} onChange={set('down_date')} /></div>
      <div className="field"><label>Срок, месяцев</label><input inputMode="numeric" value={f.term_months} onChange={set('term_months')} placeholder="10" /></div>
      <div className="field"><label>Выплатить до *</label><input type="date" value={f.due_date} onChange={set('due_date')} /></div>
      {showPaidBefore && <div className="field"><label>Уже оплачено до CRM (сумма)</label><input inputMode="decimal" value={f.paid_before_amount} onChange={set('paid_before_amount')} placeholder="0" /></div>}
      <div className="field full"><label>Заметка</label><input value={f.note} onChange={set('note')} placeholder="номер договора и т. п." /></div>
    </>) : (<>
    <div className="field"><label>Цена по договору *</label>
      <div className="amount-row"><input inputMode="decimal" value={f.total_amount} onChange={set('total_amount')} placeholder="полная, со всеми платежами" />
        <select value={f.currency} onChange={set('currency')}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select></div></div>
    <div className="field"><label>Первый взнос</label><input inputMode="decimal" value={f.down_payment} onChange={set('down_payment')} placeholder="0" /></div>
    <div className="field"><label>Дата первого взноса</label><input type="date" value={f.down_date} onChange={set('down_date')} /></div>
    <div className="field"><label>Количество платежей *</label><input inputMode="numeric" value={f.payments_count} onChange={set('payments_count')} placeholder="12" /></div>
    <div className="field"><label>Сумма платежа *</label><input inputMode="decimal" value={f.payment_amount} onChange={set('payment_amount')} /></div>
    <div className="field"><label>Дата первого платежа *</label><input type="date" value={f.first_payment_date} onChange={set('first_payment_date')} /></div>
    {showPaidBefore && <div className="field"><label>Уже оплачено платежей</label><input inputMode="numeric" value={f.paid_before} onChange={set('paid_before')} /></div>}
    <div className="field full"><label>Заметка</label><input value={f.note} onChange={set('note')} placeholder="номер договора и т. п." /></div>
    </>)}
  </>);
}

export function InstallmentModal({ car, existing, onClose, onSaved }) {
  const [f, setF] = useState(() => existing ? instFromRow(existing) : { ...emptyInstallment(car.purchase_currency || 'TRY'), down_date: car.purchase_date || '' });
  const [saving, setSaving] = useState(false);
  const save = async (force = false) => {
    const r = instToRow(f);
    if (r.error) return toast(r.error);
    let row = r.row;
    if (r.warn) {
      if (!force && !(await confirmDialog(r.warn + ' Сохранить как есть?', { okText: 'Сохранить' }))) return;
      row = forceRow(f);
    }
    setSaving(true);
    try {
      if (existing) await instApi.update({ ...row, id: existing.id, car_id: car.id });
      else await instApi.create({ ...row, car_id: car.id });
      // цена покупки = цена по договору (для окупаемости)
      if (car.purchase_price !== row.total_amount || car.purchase_currency !== row.currency) {
        await carsApi.update({ ...car, purchase_price: row.total_amount, purchase_currency: row.currency, purchase_date: car.purchase_date || row.down_date || row.first_payment_date });
      }
      toast('Рассрочка сохранена'); onSaved();
    } catch (e) { toast(String(e.message || e)); } finally { setSaving(false); }
  };
  return (
    <div className="overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ maxWidth: 620 }}>
        <div className="modal-head"><h3>{existing ? 'Изменить рассрочку' : 'Оформить рассрочку'} · {car.name}</h3><button className="x" onClick={onClose}>×</button></div>
        <div className="modal-body"><InstallmentFields f={f} setF={setF} /></div>
        <div className="modal-foot"><button className="btn ghost" onClick={onClose}>Отмена</button><button className="btn" disabled={saving} onClick={() => save()}>{saving ? 'Сохраняю…' : 'Сохранить'}</button></div>
      </div>
    </div>
  );
}
// запись без проверки сходимости сумм (владелец подтвердил)
export function forceRow(f) {
  return { ...base(f), kind: 'fixed', payments_count: parseInt(f.payments_count, 10), payment_amount: toMinor(f.payment_amount), first_payment_date: f.first_payment_date,
    paid_before: parseInt(f.paid_before || '0', 10), due_date: null, paid_before_amount: 0 };
}

export function InstallmentPanel({ car }) {
  const { role } = usePerms();
  const isAdmin = role === 'admin';
  const [inst, setInst] = useState(undefined);
  const [payouts, setPayouts] = useState([]);
  const [edit, setEdit] = useState(false);
  const load = async () => {
    const [list, pays] = await Promise.all([instApi.list(), partnerPayouts.list()]);
    setInst(list.find((x) => x.car_id === car.id) || null); setPayouts(pays);
  };
  useEffect(() => { load(); }, [car.id]);
  if (inst === undefined) return <div className="muted" style={{ padding: 12 }}>Загрузка…</div>;
  const today = new Date().toISOString().slice(0, 10);

  if (!inst) return (
    <div style={{ padding: '8px 0' }}>
      <div className="muted" style={{ marginBottom: 10 }}>Эта машина куплена без рассрочки.</div>
      {isAdmin && <button className="btn" onClick={() => setEdit(true)}>Оформить рассрочку</button>}
      {edit && <InstallmentModal car={car} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); load(); }} />}
    </div>
  );

  const s = installmentSchedule(inst, payouts, today);
  const mine = payouts.filter((x) => x.installment_id === inst.id);
  const remove = async () => {
    if (!(await confirmDialog('Удалить рассрочку? График уберётся. Уже внесённые платежи останутся в Кассе и Распределении.', { danger: true, okText: 'Удалить' }))) return;
    try { await instApi.remove(inst.id); toast('Рассрочка удалена'); load(); } catch (e) { toast(String(e.message || e)); }
  };
  const pays = mine.length > 0 && (
    <div className="inst-pays">
      <b style={{ fontSize: 13 }}>Платежи в CRM</b>
      {mine.map((x) => <div key={x.id}><span>{fmtDate(x.pay_date)}{x.from_share === false ? ' · из общих денег' : ''}</span><span className="mono">{fmtMoney(x.amount, x.currency)}</span></div>)}
    </div>
  );
  const adminBtns = isAdmin && <div style={{ display: 'flex', gap: 8, marginTop: 10 }}><button className="btn ghost sm" onClick={() => setEdit(true)}>Изменить</button><button className="btn ghost sm" onClick={remove}>Удалить</button></div>;
  const modal = edit && <InstallmentModal car={car} existing={inst} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); load(); }} />;

  if (s.flexible) return (
    <div className="inst">
      <div className="inst-grid">
        <div>
          {[['Вид', 'Свободные платежи'], ['Продавец', inst.seller || '—'], ['Сумма по договору', fmtMoney(inst.total_amount, inst.currency)],
            ['Первый взнос', inst.down_payment ? `${fmtMoney(inst.down_payment, inst.currency)}${inst.down_date ? ' · ' + fmtDate(inst.down_date) : ''}` : '—'],
            ['Выплатить до', fmtDate(inst.due_date)],
            ...(inst.paid_before_amount ? [['Оплачено до CRM', fmtMoney(inst.paid_before_amount, inst.currency)]] : []),
            ['Чьи деньги', 'Инвестор (из его доли)']].map(([l, v]) => (
            <div key={l} className="inst-line"><span className="muted">{l}</span><span>{v}</span></div>
          ))}
        </div>
        <div>
          <div>Выплачено <b>{fmtMoney(s.paidAmount, inst.currency)}</b> из {fmtMoney(s.total, inst.currency)}</div>
          <div className="inst-prog"><b style={{ width: `${Math.round(s.pct * 100)}%` }} /></div>
          {s.done ? <div style={{ color: 'var(--ok)', fontWeight: 700 }}>Рассрочка выплачена ✓</div> : (<>
            <div>Осталось <b>{fmtMoney(s.left, inst.currency)}</b></div>
            {s.overdue
              ? <div style={{ color: 'var(--warn)', fontWeight: 600 }}>Срок прошёл {fmtDate(s.due)}, долг не закрыт</div>
              : <div>До конца срока <b>{s.monthsLeft} мес.</b> → чтобы уложиться, в среднем <b>{fmtMoney(s.perMonth, inst.currency)}/мес.</b></div>}
            <div className="muted" style={{ fontSize: 12 }}>Это подсказка, а не обязательный платёж.</div>
          </>)}
        </div>
      </div>
      {pays || <div className="muted" style={{ fontSize: 13 }}>Платежей в CRM пока нет.</div>}
      <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>Платёж любой суммы вносится в «Финансы → Распределение → + Платёж по рассрочке».</div>
      {adminBtns}{modal}
    </div>
  );

  return (
    <div className="inst">
      <div className="inst-grid">
        <div>
          {[['Продавец', inst.seller || '—'], ['Цена по договору', fmtMoney(inst.total_amount, inst.currency)],
            ['Первый взнос', inst.down_payment ? `${fmtMoney(inst.down_payment, inst.currency)}${inst.down_date ? ' · ' + fmtDate(inst.down_date) : ''}` : '—'],
            ['Платежи', `${inst.payments_count} × ${fmtMoney(inst.payment_amount, inst.currency)}, ${Number(inst.first_payment_date.slice(8))}-го числа`],
            ['Первый платёж', fmtDate(inst.first_payment_date)], ['Чьи деньги', 'Инвестор (из его доли)']].map(([l, v]) => (
            <div key={l} className="inst-line"><span className="muted">{l}</span><span>{v}</span></div>
          ))}
        </div>
        <div>
          <div>Оплачено <b>{s.paidCount} из {inst.payments_count}</b> · <b>{fmtMoney(s.paidAmount, inst.currency)}</b> из {fmtMoney(s.total, inst.currency)}</div>
          <div className="inst-prog"><b style={{ width: `${Math.round(s.pct * 100)}%` }} /></div>
          {s.done ? <div style={{ color: 'var(--ok)', fontWeight: 700 }}>Рассрочка выплачена ✓</div> : (
            <div>Осталось <b>{fmtMoney(s.left, inst.currency)}</b>{s.next && <> · {s.next.status === 'late' ? <span style={{ color: 'var(--warn)' }}>просрочен платёж <b>{fmtDate(s.next.date)}</b></span> : <>следующий <b>{fmtDate(s.next.date)} — {fmtMoney(s.next.amount, inst.currency)}</b></>}</>}</div>
          )}
          {s.late.length > 1 && <div style={{ color: 'var(--warn)', fontSize: 12.5 }}>Просрочено платежей: {s.late.length}</div>}
        </div>
      </div>
      <div className="inst-sched">
        {s.items.map((it) => <div key={it.n} className={it.status} title={`Платёж ${it.n}: ${fmtDate(it.date)} — ${fmtMoney(it.amount, inst.currency)}`}>{MONTHS[Number(it.date.slice(5, 7)) - 1]}<br /><small>{it.date.slice(2, 4)}</small></div>)}
      </div>
      <div className="muted" style={{ fontSize: 12 }}>зелёный — оплачен · рамка — следующий · красный — просрочен · серый — впереди</div>
      {pays}
      <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>Платёж вносится в «Финансы → Распределение → + Платёж по рассрочке». Цена покупки машины = цена по договору, поэтому окупаемость в «Отчётах» считается правильно.</div>
      {adminBtns}{modal}
    </div>
  );
}
