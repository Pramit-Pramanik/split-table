import test from 'node:test';
import {randomBytes} from 'node:crypto';
import {createConnection} from 'mysql2/promise';
import assert from 'node:assert/strict';
import {buildApp} from './server.js';
import {emptyBill, openStore, type BillStore} from './db.js';

test('bill is validated, settled, persisted, and protected against stale saves', async t => {
  let stored = emptyBill();
  const store: BillStore = {
    get: async () => structuredClone(stored),
    async save(bill, version) {
      if (version !== stored.version) return false;
      stored = structuredClone({...bill, version: version + 1});
      return true;
    },
  };
  const app = buildApp(store);
  t.after(() => app.close());
  const url = '/api/bill';
  assert.deepEqual((await app.inject({url})).json(),
    {people: [], expenses: [], balances: [], transfers: [], version: 0});
  const payload = {people: [{id: 'a', name: 'A'}, {id: 'b', name: 'B'}],
    expenses: [{payer: 'a', amount: '1.02', participants: ['a', 'b']}], version: 0};
  const first = await app.inject({method: 'PUT', url, payload});
  assert.equal(first.statusCode, 200);
  assert.deepEqual(first.json().transfers, [{from: 'b', to: 'a', cents: 51}]);
  assert.equal(first.json().version, 1);
  assert.deepEqual((await app.inject({url})).json(), first.json());
  assert.equal((await app.inject({method: 'PUT', url, payload})).statusCode, 409);
  const invalid = {...payload, version: 1, expenses: [{...payload.expenses[0], participants: ['unknown']}]};
  assert.equal((await app.inject({method: 'PUT', url, payload: invalid})).statusCode, 400);
  assert.equal((await app.inject({method: 'PUT', url, payload: {...payload, version: 1}, headers: {origin: 'https://external.example'}})).statusCode, 403);
  assert.equal((await app.inject({url, headers: {host: 'external.example'}})).statusCode, 403);
  assert.equal((await app.inject({url})).json().version, 1);
  const updated = await app.inject({method: 'PUT', url, payload: {...payload, expenses: [], version: 1}});
  assert.equal(updated.json().version, 2);
  assert.deepEqual(updated.json().transfers, []);
  const shared = {amount: '300.00', label: 'Groceries', participants: ['a', 'b'],
    contributions: [{payer: 'a', amount: '200.00'}, {payer: 'b', amount: '100.00'}]};
  const multi = {...payload, version: 2, expenses: [shared]};
  const reject = await app.inject({method: 'PUT', url, payload: {...multi, expenses: [{...shared, amount: '301.00'}]}});
  assert.equal(reject.statusCode, 400);
  const rejectBoth = await app.inject({method: 'PUT', url, payload: {...multi, expenses: [{...shared, payer: 'a'}]}});
  assert.equal(rejectBoth.statusCode, 400);
  const split = await app.inject({method: 'PUT', url, payload: multi});
  assert.equal(split.statusCode, 200);
  assert.deepEqual(split.json().transfers, [{from: 'b', to: 'a', cents: 5000}]);
  assert.deepEqual((await app.inject({url})).json().expenses, [shared]);
});

const testUrl = process.env.MYSQL_TEST_URL;
test('real MySQL: persists across connections and rejects concurrent stale writes', {skip: !testUrl}, async () => {
  assert.ok(testUrl);
  assert.match(new URL(testUrl).pathname, /^\/[a-z0-9_]+_test$/i,
    'MYSQL_TEST_URL must use a dedicated database whose name ends in _test');
  const table = 'split_table_bill_test_' + randomBytes(8).toString('hex');
  const admin = await createConnection(testUrl);
  let first: Awaited<ReturnType<typeof openStore>> | undefined;
  let second: Awaited<ReturnType<typeof openStore>> | undefined;
  try {
    first = await openStore(testUrl, table);
    second = await openStore(testUrl, table);
    assert.equal((await first.get()).version, 0);
    const bill = {people: [{id: 'a', name: 'Alice'}], expenses: []};
    const other = {
      people: [{id: 'a', name: 'Alice'}, {id: 'b', name: 'Bob'}],
      expenses: [{amount: '75.00', label: 'Shared groceries', participants: ['a', 'b'],
        contributions: [{payer: 'a', amount: '50.00'}, {payer: 'b', amount: '25.00'}]}],
    };
    const attempts = await Promise.all([first.save(bill, 0), second.save(other, 0)]);
    assert.equal(attempts.filter(Boolean).length, 1);
    const original = await second.get();
    assert.deepEqual(original, {...(attempts[0] ? bill : other), version: 1});
    assert.equal(await second.save(other, 1), true);
    assert.equal(await first.save(bill, 1), false);
    assert.deepEqual(await first.get(), {...other, version: 2});
  } finally {
    await Promise.all([first?.close(), second?.close()]);
    try {
      await admin.query('DROP TABLE IF EXISTS ??', [table]);
    } finally {
      await admin.end();
    }
  }
});
