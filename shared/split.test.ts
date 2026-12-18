import test from 'node:test';
import assert from 'node:assert/strict';
import {settle, toPaise, type Contribution, type Expense} from './split.js';

const people = ['a', 'b', 'c'].map(id => ({id, name: id.toUpperCase()}));
const bill = (payer: string, amount: unknown, participants: string[]): Expense => ({payer, amount: amount as string, participants, label: 'Example'});
function checked(expenses: Expense[]) {
  const result = settle(people, expenses);
  const residual = Object.fromEntries(result.balances.map(({id, cents}) => [id, cents]));
  assert.equal(Object.values(residual).reduce((a, b) => a + b, 0), 0);
  for (const {from, to, cents} of result.transfers) {
    assert.ok(Number.isSafeInteger(cents) && cents > 0);
    residual[from] += cents;
    residual[to] -= cents;
  }
  assert.deepEqual(residual, {a: 0, b: 0, c: 0});
  return result;
}

test('excluded guest pays nothing; the participating payer owes their own share', () => {
  const result = checked([bill('a', '11.20', ['a', 'b'])]);
  assert.deepEqual(result.balances.map(x => x.cents), [560, -560, 0]);
  assert.deepEqual(result.transfers, [{from: 'b', to: 'a', cents: 560}]);
});

test('payer outside the split is repaid in full', () => {
  assert.deepEqual(checked([bill('a', '8', ['b', 'c'])]).balances.map(x => x.cents), [800, -400, -400]);
});

test('three-way uneven split rotates spare paise in roster order', () => {
  const once = bill('a', '10.00', ['c', 'a', 'b']);
  assert.deepEqual(checked([once]).balances.map(x => x.cents), [666, -333, -333]);
  assert.deepEqual(checked([once, once, once]).balances.map(x => x.cents), [2000, -1000, -1000]);
});

test('different payers net out before issuing transfers', () => {
  const result = checked([bill('a', '10', ['a', 'b']), bill('c', '12', ['a', 'b', 'c'])]);
  assert.deepEqual(result.balances.map(x => x.cents), [100, -900, 800]);
  assert.deepEqual(result.transfers, [{from: 'b', to: 'a', cents: 100}, {from: 'b', to: 'c', cents: 800}]);
});

test('zero expenses and exact cancellations need no transfers', () => {
  assert.deepEqual(checked([]).transfers, []);
  assert.deepEqual(checked([bill('a', '5', ['b']), bill('b', '5', ['a'])]).transfers, []);
});

test('handles one paise without zero payments and parses decimals exactly', () => {
  assert.equal(toPaise('0.29'), 29);
  assert.equal(toPaise(' 1.2 '), 120);
  assert.deepEqual(checked([bill('c', '0.01', ['a', 'b', 'c'])]).transfers, [{from: 'a', to: 'c', cents: 1}]);
});

test('rejects invalid amounts, unknown IDs, duplicate IDs, and empty groups', () => {
  for (const amount of ['0', '-1', '1.001', '1e2', 'NaN', '90071992547409.92', 2]) {
    assert.throws(() => settle(people, [bill('a', amount, ['b'])]));
  }
  for (const invalid of [bill('x', '1', ['a']), bill('a', '1', ['x']), bill('a', '1', []), bill('a', '1', ['b', 'b'])]) {
    assert.throws(() => settle(people, [invalid]));
  }
  assert.throws(() => settle([...people, people[0]], []));
});

const multi = (amount: string, participants: string[], contributions: Contribution[]): Expense =>
  ({amount, participants, contributions, label: 'Shared payment'});

test('contributors and split participants are independent; legacy bills can mix with multi', () => {
  const expense = multi('12', ['b', 'c'], [{payer: 'a', amount: '7'}, {payer: 'b', amount: '5'}]);
  assert.deepEqual(checked([expense]).balances.map(x => x.cents), [700, -100, -600]);
  const mixed = checked([expense, bill('c', '3', ['a', 'b', 'c'])]);
  assert.deepEqual(mixed.balances.map(x => x.cents), [600, -200, -400]);
  assert.deepEqual(mixed.transfers, [{from: 'b', to: 'a', cents: 200}, {from: 'c', to: 'a', cents: 400}]);
});

test('multi-contributor sum and odd participant rounding use exact paise', () => {
  const expense = multi('0.31', ['a', 'b', 'c'], [{payer: 'a', amount: '0.1'}, {payer: 'b', amount: '0.21'}]);
  assert.deepEqual(checked([expense]).balances.map(x => x.cents), [-1, 11, -10]);
});

test('rejects invalid amounts, duplicate or unknown contributors, and under/overfunding', () => {
  const a = {payer: 'a', amount: '0.1'};
  const b = {payer: 'b', amount: '0.2'};
  const invalid: Array<[string, unknown[]]> = [
    ['0.29', [a, b]], ['0.31', [a, b]], ['0.1', [a]], ['0.3', []],
    ['0.3', [a, {...b, payer: 'a'}]], ['0.3', [a, {...b, payer: 'x'}]],
    ['0.3', [a, {...b, amount: '0.201'}]], ['0.1', [a, {...b, amount: '0'}]],
    ['0.1', [a, null]], ['0.3', [a, {...b, amount: 0.2}]],
  ];
  for (const [amount, contributions] of invalid) {
    assert.throws(() => settle(people, [multi(amount, ['a', 'b'], contributions as Contribution[])]));
  }
});

test('rejects both funding formats, neither format, and a non-array contribution list', () => {
  const base = {amount: '1', participants: ['b']};
  const contributions = [{payer: 'a', amount: '0.5'}, {payer: 'b', amount: '0.5'}];
  for (const invalid of [
    {...base, payer: 'a', contributions}, base, {...base, contributions: null},
    {...base, payer: undefined, contributions}, {...base, payer: 'a', contributions: undefined},
  ]) {
    assert.throws(() => settle(people, [invalid as unknown as Expense]));
  }
});
