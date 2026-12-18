/// <reference types="vite/client" />
import { StrictMode, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { settle, toPaise } from '../../shared/split';
import './receipt.css';

import type { Expense, Person } from '../../shared/split';
type Contribution = { payer: string; amount: string };
type Draft = { people: Person[]; expenses: Expense[] };
type SavedBill = Draft & { version: number };

const publicDemo = import.meta.env.MODE === 'public-demo';
const demoKey = 'split-table-public-demo-bill-v1';

function loadDemoBill(): SavedBill {
  const saved = localStorage.getItem(demoKey);
  if (!saved) return { people: [], expenses: [], version: 0 };
  const candidate = JSON.parse(saved) as SavedBill;
  if (!Number.isSafeInteger(candidate.version) || candidate.version < 0) throw new Error('Invalid saved bill.');
  settle(candidate.people, candidate.expenses);
  return candidate;
}

function saveDemoBill(bill: SavedBill): Response {
  if (loadDemoBill().version !== bill.version) return new Response(null, {status: 409});
  settle(bill.people, bill.expenses);
  const saved = { ...bill, version: bill.version + 1 };
  localStorage.setItem(demoKey, JSON.stringify(saved));
  return Response.json(saved);
}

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

function validPaise(amount: string): bigint | null {
  try { return BigInt(toPaise(amount.trim())); }
  catch { return null; }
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

type Theme = 'light' | 'dark';
const themeKey = 'split-table-theme';

function App() {
  const [theme, setTheme] = useState<Theme>(() => {
    try { return localStorage.getItem(themeKey) === 'dark' ? 'dark' : 'light'; }
    catch { return 'light'; }
  });
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem(themeKey, theme); } catch { /* Preview still works without saved preferences. */ }
  }, [theme]);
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
  const [mode, setMode] = useState<'one' | 'multiple'>('one');
  const [contributions, setContributions] = useState<Contribution[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const { people, expenses } = draft;
  const { balances, transfers } = settle(people, expenses);
  const nameOf = (id: string) => people.find(person => person.id === id)?.name ?? id;
  const total = expenses.reduce((sum, expense) => sum + BigInt(toPaise(expense.amount)), 0n);
  const inactive = busy || version === null;
  const goal = validPaise(amount);
  const contributionAmounts = contributions.map(row => validPaise(row.amount));
  const paid = contributionAmounts.reduce<bigint>((sum, value) => sum + (value ?? 0n), 0n);
  const difference = goal === null ? null : goal - paid;

  function selectMode(next: 'one' | 'multiple') {
    setMode(next);
    setExpenseError('');
    if (next === 'multiple' && !contributions.length) {
      const first = payer || people[0]?.id || '';
      setContributions([
        { payer: first, amount: '' },
        { payer: people.find(person => person.id !== first)?.id || '', amount: '' },
      ]);
    }
  }

  function updateContribution(index: number, patch: Partial<Contribution>) {
    setContributions(previous => previous.map((row, i) => i === index ? { ...row, ...patch } : row));
  }

  function addContribution() {
    const next = people.find(person => !contributions.some(row => row.payer === person.id));
    if (next) setContributions(previous => [...previous, { payer: next.id, amount: '' }]);
  }

  function resetPayment() {
    setMode('one');
    setContributions([]);
  }

  function applySaved(saved: SavedBill) {
    setDraft({ people: saved.people, expenses: saved.expenses });
    setVersion(saved.version);
    setDirty(false);
    setConflict(false);
    setPayer(saved.people[0]?.id ?? '');
    resetPayment();
    setPicked(saved.people.map(person => person.id));
  }

  async function load(signal?: AbortSignal) {
    setBusy(true);
    setServerError('');
    try {
      const saved = import.meta.env.MODE === "public-demo" ? loadDemoBill() : await readBill(await fetch('/api/bill', { signal, cache: 'no-store' }));
      if (signal?.aborted) return;
      applySaved(saved);
      setMessage('Table loaded.');
    } catch {
      if (!signal?.aborted) setServerError(publicDemo ? 'Could not read your saved bill in this browser.' : 'Could not load the saved table. Try again when the server is available.');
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
      const response = import.meta.env.MODE === "public-demo" ? saveDemoBill({ ...draft, version }) : await fetch('/api/bill', {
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
        setServerError(publicDemo ? 'This browser could not save the bill. Your edits are still here.' : 'The server could not confirm the save. Your edits are still here.');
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
    if (!label.trim() || !picked.length || (mode === 'one' && !payer)) {
      setExpenseError(!label.trim() ? 'Enter an expense name.' : !picked.length ? 'Choose at least one person to share the expense.' : 'Choose who paid.');
      return;
    }
    if (goal === null) {
      setExpenseError('Enter a positive expense total with up to two decimal places.');
      return;
    }
    if (mode === 'multiple') {
      if (contributions.length < 2 || new Set(contributions.map(row => row.payer)).size !== contributions.length ||
          contributions.some(row => !people.some(person => person.id === row.payer))) {
        setExpenseError('Choose at least two different people who paid.');
        return;
      }
      if (contributionAmounts.some(value => value === null)) {
        setExpenseError('Enter a positive amount with up to two decimal places for each payer.');
        return;
      }
      if (difference !== 0n) {
        setExpenseError('The contributions must add up to the expense total.');
        return;
      }
    }
    const fields = { label: label.trim(), amount: amount.trim(), participants: [...picked] };
    const expense: Expense = mode === 'one'
      ? { ...fields, payer }
      : { ...fields, contributions: contributions.map(row => ({ payer: row.payer, amount: row.amount.trim() })) };
    const next = { ...draft, expenses: [...expenses, expense] };
    try { settle(next.people, next.expenses); }
    catch { setExpenseError('This expense could not be split. Check the amounts and selected people.');return; }
    edit(next, 'Added ' + expense.label + '.');
    setLabel('');
    setAmount('');
    setExpenseError('');
    setPicked(people.map(person => person.id));
    resetPayment();
  }

  function replaceDraft(next: Draft, note: string) {
    if ((people.length || expenses.length) && !window.confirm('Replace this draft? The saved table won’t change unless you save.')) return;
    setPayer(next.people[0]?.id ?? '');
    resetPayment();
    setPicked(next.people.map(person => person.id));
    setName('');
    setLabel('');
    setAmount('');
    setPersonError('');
    setExpenseError('');
    edit(next, note);
  }

  return <>
    <header className="shell mast">
      <a className="brand" href="./"><svg viewBox="0 0 28 28" fill="none" aria-hidden="true"><path d="M6 3h16v22l-4-3-4 3-4-3-4 3V3Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/><path d="M10 9h8m-8 5h8m-8 4h4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg>Split Table</a>
      <div className="appearance" role="group" aria-label="Color theme">
        <button type="button" aria-pressed={theme === 'light'} onClick={() => setTheme('light')}>Light</button>
        <button type="button" aria-pressed={theme === 'dark'} onClick={() => setTheme('dark')}>Dark</button>
      </div>
    </header>
    <main className="shell">
      <section className="hero" aria-labelledby="title">
        <div><p className="kicker">Shared expenses</p><h1 id="title">Share the cost.<br/>Split it fairly.</h1><p>Split each item with the people who shared it. Then see who pays whom.</p></div>
        <svg viewBox="0 0 300 218" fill="none" aria-hidden="true" className="receipt">
          <g transform="rotate(12 156 112)"><rect x="109" y="18" width="134" height="184" rx="17" fill="#ea9366"/><path d="M90 14h125v177l-15-9-16 9-15-9-16 9-16-9-16 9-16-9-15 9V14Z" fill="#fff9ee" stroke="#442a21" strokeWidth="3"/><circle cx="153" cy="62" r="25" fill="#ffcc76"/><path d="m142 62 7 7 15-17M114 112h76m-76 16h61m-61 16h76" stroke="#442a21" strokeWidth="3" strokeLinecap="round"/><path d="M115 160h36" stroke="#d67850" strokeWidth="3" strokeLinecap="round"/></g>
          <path d="m48 59 5 13 13 5-13 5-5 13-5-13-13-5 13-5 5-13Zm206 85 4 10 10 4-10 4-4 10-4-10-10-4 10-4 4-10Z" fill="#442a21"/>
        </svg>
      </section>
      <p className="privacy">{publicDemo ? "Public demo: Save table keeps your bill only in this browser." : "Select Save table to keep your changes."}</p>
      <div className="utility">
        <button type="button" onClick={() => void save()} disabled={inactive || !dirty || conflict}>{busy && version !== null ? 'Working…' : 'Save table'}</button>
        <button type="button" className="secondary" disabled={inactive} onClick={() => replaceDraft(example, 'Sample bill loaded.')}>Try a sample bill</button>
        <button type="button" className="secondary" disabled={inactive || (!people.length && !expenses.length)} onClick={() => replaceDraft(emptyDraft, 'Table cleared in this draft.')}>Clear table</button>
        {(version === null && !busy || conflict) && <button type="button" className="secondary" disabled={busy} onClick={() => {
          if (!dirty || window.confirm('Discard your unsaved edits and reload the saved table?')) void load();
        }}>{conflict ? 'Reload saved table' : 'Retry load'}</button>}
      </div>
      {serverError ? <p className="error" role="alert">{serverError}</p> : <p className="privacy" role="status">{busy ? 'Contacting the server…' : dirty ? 'Unsaved changes. ' + message : message}</p>}
      <div className="layout">
        <div className="stack">
          <section className="panel" aria-labelledby="people-title">
            <h2 id="people-title">People</h2>
            <form className="person-form" onSubmit={addPerson}>
              <label htmlFor="person-name">Name</label><div className="inline"><input id="person-name" required maxLength={40} placeholder="e.g. Asha" autoComplete="off" value={name} disabled={inactive} onChange={event => setName(event.target.value)}/><button disabled={inactive}>Add person</button></div>
            </form>
            <ul className="people" aria-label="People in this split">{people.length ? people.map(person => <li key={person.id}>{person.name}</li>) : <li className="muted">Add someone to get started.</li>}</ul>
            {personError && <p className="error" role="alert">{personError}</p>}
          </section>
          <section className="panel" aria-labelledby="expense-title">
            <h2 id="expense-title">Add an expense</h2>
            <form className="expense-form" onSubmit={addExpense}>
              <div><label htmlFor="label">Expense name</label><input id="label" required maxLength={80} placeholder="e.g. Dinner" autoComplete="off" value={label} disabled={inactive} onChange={event => setLabel(event.target.value)}/></div>
              <div><label htmlFor="amount">Total amount (INR)</label><input id="amount" required inputMode="decimal" placeholder="0.00" maxLength={17} autoComplete="off" value={amount} disabled={inactive} onChange={event => setAmount(event.target.value)}/></div>
              <fieldset disabled={inactive}><legend>Paid by</legend>
                <div className="payer-mode">
                  <label><input type="radio" name="payer-mode" checked={mode === 'one'} onChange={() => selectMode('one')}/><span>One person</span></label>
                  <label><input type="radio" name="payer-mode" checked={mode === 'multiple'} disabled={people.length < 2} onChange={() => selectMode('multiple')}/><span>Multiple people</span></label>
                </div>
                {mode === 'one' ? <div className="payer-single"><label htmlFor="payer">Choose who paid</label><select id="payer" required disabled={!people.length} value={payer} onChange={event => setPayer(event.target.value)}>{!people.length && <option value="">Add someone first</option>}{people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></div> :
                  <div className="payer-rows">
                    <p className="muted">Enter what each person paid. Choose who shares the cost separately below.</p>
                    {contributions.map((row, index) => <div className="payer-row" key={index}>
                      <div><label htmlFor={'contributor-' + index}>Payer {index + 1}</label><select id={'contributor-' + index} value={row.payer} required onChange={event => updateContribution(index, { payer: event.target.value })}>{people.map(person => <option key={person.id} value={person.id} disabled={person.id !== row.payer && contributions.some(other => other.payer === person.id)}>{person.name}</option>)}</select></div>
                      <div><label htmlFor={'contribution-' + index}>Paid (INR)</label><input id={'contribution-' + index} value={row.amount} required inputMode="decimal" placeholder="0.00" maxLength={17} autoComplete="off" onChange={event => updateContribution(index, { amount: event.target.value })}/></div>
                      {contributions.length > 2 && <button type="button" className="secondary payer-remove" aria-label={'Remove payer ' + (index + 1)} onClick={() => setContributions(previous => previous.filter((_, i) => i !== index))}>Remove</button>}
                    </div>)}
                    <button type="button" className="secondary payer-add" disabled={contributions.length >= people.length} onClick={addContribution}>Add another payer</button>
                    <p className={difference !== null && difference < 0n ? 'error' : 'muted'} role="status">
                      {difference === null ? 'Enter the expense total to check the contributions.' : difference < 0n ? money(-difference) + ' over the expense total.' : difference > 0n ? money(difference) + ' left to assign.' : 'Contributions match the expense total.'}
                    </p>
                  </div>}
              </fieldset>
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
            <h2 id="settlement-title">Who pays whom</h2>
            <div className="total"><span>Total spent</span><strong>{money(total)}</strong></div>
            <ul className="lines" aria-label="Suggested payments">{transfers.length ? transfers.map(t => <li key={t.from + '→' + t.to}><span>{nameOf(t.from)} pays {nameOf(t.to)}</span><strong>{money(t.cents)}</strong></li>) : <li className="muted">{expenses.length ? 'Everyone is settled.' : 'Add an expense to see suggested payments.'}</li>}</ul>
            <details><summary>Show everyone’s balance</summary><ul className="lines" aria-label="Balances">{balances.length ? balances.map(b => <li key={b.id}><span>{nameOf(b.id)}</span><strong>{b.cents > 0 ? 'Gets ' + money(b.cents) : b.cents < 0 ? 'Owes ' + money(-b.cents) : 'Settled'}</strong></li>) : <li className="muted">No one added yet.</li>}</ul></details>
          </section>
          <section className="panel" aria-labelledby="ledger-title"><h2 id="ledger-title">Items on the bill</h2>
            <ul className="lines" aria-label="Expenses">{expenses.length ? expenses.map((expense, i) => <li className="ledger-row" key={i}><span className="ledger-title">{expense.label || 'Unnamed expense'}</span><small className="ledger-detail">{expense.contributions
              ? 'Paid by ' + expense.contributions.map(row => nameOf(row.payer) + ': ' + money(toPaise(row.amount))).join('; ')
              : nameOf(expense.payer) + ' paid'}{' \u00B7 Shared by '}{expense.participants.map(nameOf).join(', ')}</small><div className="ledger-side"><strong>{money(toPaise(expense.amount))}</strong><button type="button" className="remove" disabled={inactive} aria-label={'Remove expense: ' + (expense.label || 'Unnamed expense')} onClick={() => edit({ ...draft, expenses: expenses.filter((_, index) => index !== i) }, 'Removed ' + (expense.label || 'expense') + '.')}>Remove</button></div></li>) : <li className="muted">No expenses yet.</li>}</ul>
          </section>
        </div>
      </div>
    </main>
    <footer className="shell">Split Table calculates amounts. It does not send payments.</footer>
  </>;
}

createRoot(document.getElementById('root')!).render(<StrictMode><App/></StrictMode>);
