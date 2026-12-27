import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Order, PaymentMethod } from '@twiggy/contracts';
import { ApiError, api } from './api.ts';
import { inr } from './cart.tsx';
import { GeniePlace, genie } from './genie.tsx';

const Icon = ({ children }: { children: ReactNode }) => <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;
const WAYS: { id: PaymentMethod; name: string; line: (total: string) => string; icon: ReactNode }[] = [
  { id: 'upi', name: 'UPI', line: () => 'Pay online from your UPI app', icon: <Icon><rect x="6.5" y="2.5" width="11" height="19" rx="2.5" /><path d="M10.500 18.500h3M9.500 11l2 2 3.500-4" /></Icon> },
  { id: 'card', name: 'Card', line: () => 'Pay online by credit or debit card', icon: <Icon><rect x="2.5" y="5" width="19" height="14" rx="2.5" /><path d="M2.500 9.500h19M6.500 15h4" /></Icon> },
  { id: 'cash', name: 'Cash', line: (total) => `Hand the rider ${total}`, icon: <Icon><rect x="2.5" y="6" width="19" height="12" rx="2" /><circle cx="12" cy="12" r="2.700" /><path d="M6 9.500v5M18 9.500v5" /></Icon> },
];
export const wayName = (m: PaymentMethod | null) => WAYS.find((w) => w.id === m)?.name ?? '';

function Receipt({ order, onClose }: { order: Order; onClose: () => void }) {
  const { method, reference, paid_at } = order.payment;
  return (
    <>
      <div className="paid" role="status">
        <svg width="84" height="84" viewBox="0 0 84 84" fill="none" aria-hidden="true"><circle cx="42" cy="42" r="38" /><path d="M26 43l11 11 22-24" /></svg>
        <h2 id="pay-title">Paid {inr(order.total)}</h2>
        <p>Thank you. Enjoy your meal.</p>
      </div>
      <dl className="receipt">
        <div><dt>Restaurant</dt><dd>{order.restaurant_name}</dd></div>
        <div><dt>Paid by</dt><dd>{wayName(method)}</dd></div>
        <div><dt>Receipt</dt><dd>{reference}</dd></div>
        <div><dt>Time</dt><dd>{new Date(paid_at!).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</dd></div>
      </dl>
      <p className="hint">Demo receipt. No real money moved.</p>
      <button className="primary" autoFocus onClick={onClose}>Done</button>
    </>
  );
}

function Choose({ order, onPaid, onClose }: { order: Order; onPaid: (o: Order) => void; onClose: () => void }) {
  const [way, setWay] = useState<PaymentMethod>('upi');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const total = inr(order.total);
  const pay = () => {
    setBusy(true);
    setError('');
    api.payOrder(order.order_id, way)
      .then((o) => { onPaid(o); genie.react('glad', 'clap'); })
      .catch((e: unknown) => { setError(e instanceof ApiError ? e.message : 'The payment did not go through. Try again.'); setBusy(false); });
  };
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); pay(); }}>
      <div className="with-genie"><GeniePlace shot="bust" /><div><h2 id="pay-title">Your food is here</h2><p className="hint">Choose how to pay {order.restaurant_name}.</p></div></div>
      <div className="due">
        <p>{order.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}</p>
        <div className="line grand"><span>To pay</span><span>{total}</span></div>
      </div>
      <fieldset className="choices ways">
        <legend className="sr">Payment method</legend>
        {WAYS.map((w) => (
          <label key={w.id}><input type="radio" name="way" value={w.id} checked={way === w.id} onChange={() => setWay(w.id)} />{w.icon}<span><strong>{w.name}</strong>{w.line(total)}</span></label>
        ))}
      </fieldset>
      <p className="notice">Demo payment. No real money moves, and you never need to enter card or bank details here.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row">
        <button className="primary" disabled={busy}>{busy ? 'One moment…' : way === 'cash' ? `I paid ${total} in cash` : `Pay ${total}`}</button>
        <button type="button" className="quiet" onClick={onClose}>Pay later</button>
      </div>
    </form>
  );
}

/** Opens when food has arrived and is not paid for, and stays for the receipt. */
export function PayDialog({ order, onPaid, onClose }: { order: Order | null; onPaid: (o: Order) => void; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  const id = order?.order_id;
  useEffect(() => { if (id) box.current?.showModal(); else box.current?.close(); }, [id]);
  return (
    <dialog ref={box} className="pay" aria-labelledby="pay-title" onCancel={(e) => { e.preventDefault(); onClose(); }}>
      {order && (order.payment.status === 'paid' ? <Receipt order={order} onClose={onClose} /> : <Choose key={id} order={order} onPaid={onPaid} onClose={onClose} />)}
    </dialog>
  );
}
