import { StrictMode, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { settle, toPaise } from '../../shared/split';
import '../../styles.css';

import type { Expense, Person } from '../../shared/split';
type Draft = { people: Person[]; expenses: Expense[] };
type SavedBill = Draft & { version: number };

const emptyDraft: Draft = { people: [], expenses: [] };
const example: Draft = {
  people: [{ id: 'asha', name: 'Asha' }, { id: 'dev', name: 'Dev' }, { id: 'noor', name: 'Noor' }],
  expenses: [
    { payer: 'asha', amount: '720.00', participants: ['asha', 'dev', 'noor'], label: 'Pizza' },
    { payer: 'dev', amount: '150.00', participants: ['dev', 'noor'], label: 'Milkshakes' },
    { payer: 'noor', amount: '90.00', participants: ['asha', 'dev', 'noor'], label: 'Delivery' },
  ],
};
const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
function money(paise: number | bigint) {
  const exact = BigInt(paise), absolute = exact < 0n ? -exact : exact;
  return (exact < 0n ? '−' : '') + currency.format(absolute / 100n) + '.' + String(absolute % 100n).padStart(2, '0');
}

async function readBill(response: Response): Promise<SavedBill> {
  if (!response.ok) throw new Error('The server could not load the bill.');
  const data = await response.json() as SavedBill;
  if (!Array.isArray(data.people) || !Array.isArray(data.expenses) || !Number.isSafeInteger(data.version)) {
    throw new Error('The server returned an unexpected bill.');
  }
  settle(data.people, data.expenses);
  return data;
}

function App() {
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [version, setVersion] = useState<number | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(true);
  const [conflict, setConflict] = useState(false);
  const [message, setMessage] = useState('Loading your table…');
  const [serverError, setServerError] = useState('');
  const [personError, setPersonError] = useState('');
  const [expenseError, setExpenseError] = useState('');
  const [name, setName] = useState('');
  const [label, setLabel] = useState('');
  const [amount, setAmount] = useState('');
  const [payer, setPayer] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const { people, expenses } = draft;
  const { balances, transfers } = settle(people, expenses);
  const nameOf = (id: string) => people.find(person => person.id === id)?.name ?? id;
  const total = expenses.reduce((sum, expense) => sum + BigInt(toPaise(expense.amount)), 0n);
  const inactive = busy || version === null;

  function applySaved(saved: SavedBill) {
    setDraft({ people: saved.people, expenses: saved.expenses });
    setVersion(saved.version);
    setDirty(false);
    setConflict(false);
    setPayer(saved.people[0]?.id ?? '');
    setPicked(saved.people.map(person => person.id));
  }

  async function load(signal?: AbortSignal) {
    setBusy(true);
    setServerError('');
    try {
      const response = await fetch('/api/bill', { signal, cache: 'no-store' });
      const saved = await readBill(response);
      if (signal?.aborted) return;
      applySaved(saved);
      setMessage('Table loaded.');
    } catch {
      if (!signal?.aborted) setServerError('Could not load the saved table. Try again when the server is available.');
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  function edit(next: Draft, note: string) {
    setDraft(next);
    setDirty(true);
    setMessage(note);
    if (!conflict) setServerError('');
  }

  async function save() {
    if (version === null || !dirty || busy || conflict) return;
    setBusy(true);
    setServerError('');
    try {
      const response = await fetch('/api/bill', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...draft, version }),
      });
      if (response.status === 409) {
        setConflict(true);
        setServerError('The saved table changed elsewhere. Your edits are still here. Reload the saved version before saving again.');
        return;
      }
      if (!response.ok) {
        setServerError('The server could not confirm the save. Your edits are still here.');
        return;
      }
      const saved = await readBill(response);
      applySaved(saved);
      setMessage('Table saved.');
    } catch {
      setServerError('Could not confirm the save. Your edits are still here.');
    } finally {
      setBusy(false);
    }
  }

  function addPerson(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextName = name.trim();
    if (!nextName || people.some(person => person.name.toLowerCase() === nextName.toLowerCase())) {
      setPersonError(nextName ? 'That name is already at the table.' : 'Enter a name.');
      return;
    }
    const id = typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : 'person-' + Array.from(crypto.getRandomValues(new Uint8Array(16))).map(value => value.toString(16).padStart(2, '0')).join('');
    setName('');
    setPersonError('');
    setPicked(previous => [...previous, id]);
    if (!payer) setPayer(id);
    edit({ ...draft, people: [...people, { id, name: nextName }] }, 'Added ' + nextName + '.');
  }

  function addExpense(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!label.trim() || !payer || !picked.length) {
      setExpenseError(!label.trim() ? 'Enter an expense name.' : !payer ? 'Choose who paid.' : 'Choose at least one person to share the expense.');
      return;
    }
    const expense = { label: label.trim(), amount: amount.trim(), payer, participants: [...picked] };
    const next = { ...draft, expenses: [...expenses, expense] };
    try { toPaise(expense.amount); settle(next.people, next.expenses); }
    catch { setExpenseError('Enter a positive amount with up to two decimal places and check the selected people.');return; }
    edit(next, 'Added ' + expense.label + '.');
    setLabel('');
    setAmount('');
    setExpenseError('');
    setPicked(people.map(person => person.id));
  }

  function replaceDraft(next: Draft, note: string) {
    if ((people.length || expenses.length) && !window.confirm('Replace this draft? The saved table won’t change unless you save.')) return;
    setPayer(next.people[0]?.id ?? '');
    setPicked(next.people.map(person => person.id));
    setName('');
    setLabel('');
    setAmount('');
    setPersonError('');
    setExpenseError('');
    edit(next, note);
  }

  return <>
    <header className="shell mast"><a className="brand" href="./"><span aria-hidden="true">✳</span> Split Table</a><span className="edition">The fair-share club</span></header>
    <main className="shell">
      <section className="hero" aria-labelledby="title">
        <div><p className="kicker">For bills with friends</p><h1 id="title">Less maths.<br/>More pizza.</h1><p>Track who paid, choose who shared each expense, and see who owes whom.</p></div>
        <svg viewBox="0 0 300 218" fill="none" aria-hidden="true" className="receipt">
          <g transform="rotate(12 156 112)"><rect x="109" y="18" width="134" height="184" rx="17" fill="#ea9366"/><path d="M90 14h125v177l-15-9-16 9-15-9-16 9-16-9-16 9-16-9-15 9V14Z" fill="#fff9ee" stroke="#442a21" strokeWidth="3"/><circle cx="153" cy="62" r="25" fill="#ffcc76"/><path d="m142 62 7 7 15-17M114 112h76m-76 16h61m-61 16h76" stroke="#442a21" strokeWidth="3" strokeLinecap="round"/><path d="M115 160h36" stroke="#d67850" strokeWidth="3" strokeLinecap="round"/></g>
          <path d="m48 59 5 13 13 5-13 5-5 13-5-13-13-5 13-5 5-13Zm206 85 4 10 10 4-10 4-4 10-4-10-10-4 10-4 4-10Z" fill="#442a21"/>
        </svg>
      </section>
      <p className="privacy">Changes stay in this tab until you select Save table. Use this demo only with non-sensitive data.</p>
      <div className="utility">
        <button type="button" onClick={() => void save()} disabled={inactive || !dirty || conflict}>{busy && version !== null ? 'Working…' : 'Save table'}</button>
        <button type="button" className="secondary" disabled={inactive} onClick={() => replaceDraft(example, 'Pizza example loaded as an unsaved draft.')}>Load pizza example</button>
        <button type="button" className="secondary" disabled={inactive || (!people.length && !expenses.length)} onClick={() => replaceDraft(emptyDraft, 'Table cleared in this draft.')}>Clear table</button>
        {(version === null && !busy || conflict) && <button type="button" className="secondary" disabled={busy} onClick={() => {
          if (!dirty || window.confirm('Discard your unsaved edits and reload the saved table?')) void load();
        }}>{conflict ? 'Reload saved table' : 'Retry load'}</button>}
      </div>
      {serverError ? <p className="error" role="alert">{serverError}</p> : <p className="privacy" role="status">{busy ? 'Contacting the server…' : dirty ? message + ' Unsaved changes.' : message}</p>}
      <div className="layout">
        <div className="stack">
          <section className="panel" aria-labelledby="people-title">
            <p className="kicker">01 / People</p><h2 id="people-title">Who’s at the table?</h2>
            <form className="person-form" onSubmit={addPerson}>
              <label htmlFor="person-name">Name</label><div className="inline"><input id="person-name" required maxLength={40} placeholder="e.g. Asha" autoComplete="off" value={name} disabled={inactive} onChange={event => setName(event.target.value)}/><button disabled={inactive}>Add person</button></div>
            </form>
            <ul className="people" aria-label="People in this split">{people.length ? people.map(person => <li key={person.id}>{person.name}</li>) : <li className="muted">Add someone to get started.</li>}</ul>
            {personError && <p className="error" role="alert">{personError}</p>}
          </section>
          <section className="panel" aria-labelledby="expense-title">
            <p className="kicker">02 / Expenses</p><h2 id="expense-title">What did you pay for?</h2>
            <form className="expense-form" onSubmit={addExpense}>
              <div><label htmlFor="label">Expense name</label><input id="label" required maxLength={80} placeholder="e.g. Dinner" autoComplete="off" value={label} disabled={inactive} onChange={event => setLabel(event.target.value)}/></div>
              <div className="expense-fields"><div><label htmlFor="amount">Amount (₹)</label><input id="amount" required inputMode="decimal" placeholder="0.00" maxLength={17} autoComplete="off" value={amount} disabled={inactive} onChange={event => setAmount(event.target.value)}/></div>
                <div><label htmlFor="payer">Paid by</label><select id="payer" required disabled={inactive || !people.length} value={payer} onChange={event => setPayer(event.target.value)}>{!people.length && <option value="">Add someone first</option>}{people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></div></div>
              <fieldset disabled={inactive}><legend>Split equally among</legend><div className="participants">{people.length ? people.map(person => <label key={person.id}><input type="checkbox" checked={picked.includes(person.id)} onChange={event => {
                const checked = event.target.checked;
                setPicked(previous => checked ? [...previous, person.id] : previous.filter(id => id !== person.id));
              }}/><span>{person.name}</span></label>) : <p className="muted">Add someone first.</p>}</div></fieldset>
              {expenseError && <p className="error" role="alert">{expenseError}</p>}
              <button disabled={inactive || !people.length}>Add expense</button>
            </form>
          </section>
        </div>
        <div className="stack">
          <section className="panel settlement" aria-labelledby="settlement-title">
            <p className="kicker">03 / Settle up</p><h2 id="settlement-title">Who owes whom?</h2>
            <div className="total"><span>Total spent</span><strong>{money(total)}</strong></div>
            <ul className="lines" aria-label="Suggested payments">{transfers.length ? transfers.map(t => <li key={t.from + '→' + t.to}><span>{nameOf(t.from)} pays {nameOf(t.to)}</span><strong>{money(t.cents)}</strong></li>) : <li className="muted">{expenses.length ? 'Everyone is settled.' : 'Add an expense to see suggested payments.'}</li>}</ul>
            <details><summary>Show everyone’s balance</summary><ul className="lines" aria-label="Balances">{balances.length ? balances.map(b => <li key={b.id}><span>{nameOf(b.id)}</span><strong>{b.cents > 0 ? 'Gets ' + money(b.cents) : b.cents < 0 ? 'Owes ' + money(-b.cents) : 'Settled'}</strong></li>) : <li className="muted">No one added yet.</li>}</ul></details>
          </section>
          <section className="panel" aria-labelledby="ledger-title"><p className="kicker">04 / Ledger</p><h2 id="ledger-title">What’s on the bill?</h2>
            <ul className="lines" aria-label="Expenses">{expenses.length ? expenses.map((expense, i) => <li key={i}><div>{expense.label || 'Unnamed expense'}<small>{nameOf(expense.payer)} paid · Shared by {expense.participants.map(nameOf).join(', ')}</small></div><div className="ledger-side"><strong>{money(toPaise(expense.amount))}</strong><button type="button" className="remove" disabled={inactive} aria-label={'Remove expense: ' + (expense.label || 'Unnamed expense')} onClick={() => edit({ ...draft, expenses: expenses.filter((_, index) => index !== i) }, 'Removed ' + (expense.label || 'expense') + '.')}>Remove</button></div></li>) : <li className="muted">No expenses yet.</li>}</ul>
          </section>
        </div>
      </div>
    </main>
    <footer className="shell">Split Table <span aria-hidden="true">✳</span> All amounts in Indian rupees.</footer>
  </>;
}

createRoot(document.getElementById('root')!).render(<StrictMode><App/></StrictMode>);
