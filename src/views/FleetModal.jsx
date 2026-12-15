// src/views/FleetModal.jsx — списки по плиткам «Свободно» и «В аренде» (15.12.2026).
import { fmtDate } from '../lib/helpers.js';
import { usePerms } from '../lib/perms.js';

const daysWord = (n) => { const a = n % 10, b = n % 100; return a === 1 && b !== 11 ? 'день' : a >= 2 && a <= 4 && (b < 12 || b > 14) ? 'дня' : 'дней'; };

export default function FleetModal({ kind, fleet, onClose, onBook }) {
  const { canWrite } = usePerms();
  const isFree = kind === 'free';
  const rows = isFree ? fleet.free : fleet.out;
  return (
    <div className="overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ maxWidth: 760 }}>
        <div className="modal-head">
          <h3>{isFree ? `Свободно сейчас — ${rows.length}` : `В аренде — ${rows.length}`}</h3>
          <button className="x" onClick={onClose}>×</button>
        </div>
        <div className="modal-body" style={{ display: 'block' }}>
          {rows.length === 0 ? (
            <div className="empty"><b>{isFree ? 'Свободных машин нет' : 'Машин в аренде нет'}</b></div>
          ) : (
            <table className="m-cards">
              <thead>
                {isFree
                  ? <tr><th>Машина</th><th>Госномер</th><th>Ближайшая бронь</th><th></th></tr>
                  : <tr><th>Машина</th><th>Клиент</th><th>Выдана</th><th>Возврат</th></tr>}
              </thead>
              <tbody>
                {isFree ? rows.map(({ car, next, freeDays }) => (
                  <tr key={car.id}>
                    <td><b>{car.name}</b></td>
                    <td className="mono">{car.plate || '—'}</td>
                    <td>
                      {next ? <>
                        {fmtDate(next.issued_at)} — №{next.id}{next.client_name ? `, ${next.client_name}` : ''}
                        <div className="muted" style={{ fontSize: 12, color: freeDays === 0 ? 'var(--warn)' : undefined }}>
                          {freeDays === 0 ? 'выдача сегодня' : `свободна ${freeDays} ${daysWord(freeDays)}`}
                        </div>
                      </> : <span className="muted">броней нет</span>}
                    </td>
                    <td>{canWrite && <button className="btn sm" onClick={() => onBook(car.id)}>Забронировать</button>}</td>
                  </tr>
                )) : rows.map(({ car, rental, overdueDays }) => (
                  <tr key={car.id} style={overdueDays ? { background: '#fbeeea' } : undefined}>
                    <td><b>{car.name}</b> <span className="muted mono">{car.plate || ''}</span></td>
                    <td>{rental.client_name || '—'}{rental.client_phone ? <div className="muted mono" style={{ fontSize: 12 }}>{rental.client_phone}</div> : null}</td>
                    <td className="mono">{fmtDate(rental.issued_at)}</td>
                    <td className="mono" style={overdueDays ? { color: 'var(--warn)', fontWeight: 700 } : undefined}>
                      {rental.due_at ? fmtDate(rental.due_at) : 'без срока'}
                      {overdueDays ? <div style={{ fontSize: 12 }}>просрочено {overdueDays} {daysWord(overdueDays)}</div> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {!isFree && fleet.maintenance.length > 0 && (
            <div className="muted" style={{ fontSize: 12, marginTop: 10 }}>На ремонте: {fleet.maintenance.map((m) => m.car.name).join(', ')}</div>
          )}
        </div>
      </div>
    </div>
  );
}
