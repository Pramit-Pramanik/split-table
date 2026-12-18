import {readFile} from 'node:fs/promises';
import {createPool, type ResultSetHeader, type RowDataPacket} from 'mysql2/promise';

export type Person = {id: string; name: string};
export type Expense = {payer: string; amount: string; participants: string[]; label?: string};
export type Bill = {people: Person[]; expenses: Expense[]};
export type StoredBill = Bill & {version: number};

export interface BillStore {
  get(): Promise<StoredBill>;
  save(bill: Bill, expectedVersion: number): Promise<boolean>;
}

export const emptyBill = (): StoredBill => ({people: [], expenses: [], version: 0});

export async function openStore(url: string, table = 'split_table_bill'): Promise<BillStore & {close(): Promise<void>}> {
  if (!/^split_table_bill(?:_test_[a-f0-9]{16})?$/.test(table)) throw new Error('Invalid bill table name.');
  const pool = createPool(url);
  try {
    const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8').catch(error => {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return readFile(new URL('../../api/schema.sql', import.meta.url), 'utf8');
    });
    await pool.query(schema.replace('split_table_bill', table));
  } catch (error) {
    await pool.end();
    throw error;
  }

  return {
    async get() {
      type StoredRow = RowDataPacket & {snapshot: Bill | string; version: number};
      const [rows] = await pool.execute<StoredRow[]>(
        `SELECT snapshot, version FROM ${table} WHERE id = 1`,
      );
      const row = rows[0];
      if (!row) return emptyBill();
      const {people, expenses} = typeof row.snapshot === 'string'
        ? JSON.parse(row.snapshot) as Bill
        : row.snapshot;
      return {people, expenses, version: row.version};
    },
    async save(bill, expectedVersion) {
      const snapshot = JSON.stringify(bill);
      if (!expectedVersion) {
        try {
          await pool.execute(`INSERT INTO ${table} (id, version, snapshot) VALUES (1, 1, ?)`, [snapshot]);
          return true;
        } catch (error) {
          if ((error as {code?: string}).code === 'ER_DUP_ENTRY') return false;
          throw error;
        }
      }
      const [result] = await pool.execute<ResultSetHeader>(
        `UPDATE ${table} SET snapshot = ?, version = version + 1 WHERE id = 1 AND version = ?`,
        [snapshot, expectedVersion],
      );
      return result.affectedRows === 1;
    },
    close: () => pool.end(),
  };
}
