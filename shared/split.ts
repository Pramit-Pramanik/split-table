export type Person = {id: string; name: string};
export type Expense = {payer: string; amount: string; participants: string[]; label?: string};

/** Settle shared rupee expenses using exact integer paise. */
const MAX_PAISE = BigInt(Number.MAX_SAFE_INTEGER);

export function toPaise(text: string) {
  if (typeof text !== 'string') throw new TypeError('Amount must be a decimal rupee string.');
  const value = text.trim();
  if (!/^[0-9]{1,14}(?:\.[0-9]{1,2})?$/.test(value)) {
    throw new RangeError('Enter a positive amount with at most two decimal places.');
  }
  const [whole, fraction = ''] = value.split('.');
  const paise = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (paise <= 0n || paise > MAX_PAISE) throw new RangeError('Amount is outside the supported range.');
  return Number(paise);
}

/**
 * Positive balances are owed money; negative balances owe money.
 * Spare paise rotate in roster order when the same group splits multiple bills.
 * Greedy transfers settle all balances; this does not claim a globally minimal set.
 */
export function settle(people: Person[], expenses: Expense[]) {
  if (!Array.isArray(people) || !Array.isArray(expenses)) {
    throw new TypeError('People and expenses must be arrays.');
  }
  const roster = new Map<string, number>();
  for (const [index, person] of people.entries()) {
    if (!person) throw new TypeError('Each person needs an ID and a name.');
    const {id, name} = person;
    if (typeof id !== 'string' || !id.trim() || typeof name !== 'string' || !name.trim()) {
      throw new TypeError('Each person needs an ID and a name.');
    }
    if (roster.has(id)) throw new RangeError('Person IDs must be unique.');
    roster.set(id, index);
  }

  const net = people.map(() => 0n);
  const rotation = new Map<string, number>();
  for (const expense of expenses) {
    if (!expense) throw new TypeError('Each expense needs a payer and participants.');
    const {payer, amount, participants} = expense;
    if (!roster.has(payer)) throw new RangeError('Expense payer is not in the group.');
    if (!Array.isArray(participants) || !participants.length) {
      throw new RangeError('Each expense needs at least one participant.');
    }
    if (new Set(participants).size !== participants.length) {
      throw new RangeError('Expense participants must be unique.');
    }
    const group = participants.map(id => {
      if (!roster.has(id)) throw new RangeError('Expense participant is not in the group.');
      return roster.get(id)!;
    }).sort((a, b) => a - b);
    const paise = BigInt(toPaise(amount));
    const portion = paise / BigInt(group.length);
    const extra = Number(paise % BigInt(group.length));
    net[roster.get(payer)!] += paise;
    for (const index of group) net[index] -= portion;
    if (extra) {
      const key = group.join(',');
      const offset = rotation.get(key) ?? 0;
      for (let i = 0; i < extra; i++) net[group[(offset + i) % group.length]] -= 1n;
      rotation.set(key, (offset + extra) % group.length);
    }
  }

  const owed: {id: string; remaining: bigint}[] = [], owing: typeof owed = [], transfers: {from: string; to: string; cents: number}[] = [];
  const balances = people.map(({id}, index) => {
    const cents = net[index];
    if (cents > MAX_PAISE || cents < -MAX_PAISE) throw new RangeError('Balance is outside the supported range.');
    if (cents > 0n) owed.push({id, remaining: cents});
    if (cents < 0n) owing.push({id, remaining: -cents});
    return {id, cents: Number(cents)};
  });
  let source = 0, target = 0;
  while (source < owing.length && target < owed.length) {
    const debtor = owing[source], creditor = owed[target];
    const amount = debtor.remaining < creditor.remaining ? debtor.remaining : creditor.remaining;
    transfers.push({from: debtor.id, to: creditor.id, cents: Number(amount)});
    debtor.remaining -= amount;
    creditor.remaining -= amount;
    if (!debtor.remaining) source++;
    if (!creditor.remaining) target++;
  }
  return {balances, transfers};
}
