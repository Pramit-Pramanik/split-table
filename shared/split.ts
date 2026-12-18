export type Person = {id: string; name: string};
export type Contribution = {payer: string; amount: string};
export type Expense = {amount: string; participants: string[]; label?: string} & (
  | {payer: string; contributions?: never}
  | {payer?: never; contributions: Contribution[]}
);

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
    if (!expense || typeof expense !== 'object') throw new TypeError('Each expense must be an object.');
    const {amount, participants} = expense;
    const single = Object.hasOwn(expense, 'payer');
    const multiple = Object.hasOwn(expense, 'contributions');
    if (single === multiple) throw new TypeError('Use either one payer or multiple contributors, not both.');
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
    if (single) {
      const payer = expense.payer;
      const index = typeof payer === 'string' ? roster.get(payer) : undefined;
      if (index === undefined) throw new RangeError('Expense payer is not in the group.');
      net[index] += paise;
    } else {
      const {contributions} = expense;
      if (!Array.isArray(contributions) || contributions.length < 2) {
        throw new RangeError('Multiple funding requires at least two contributors.');
      }
      const seen = new Set<number>();
      let funded = 0n;
      for (const contribution of contributions) {
        if (!contribution || typeof contribution !== 'object') {
          throw new TypeError('Each contribution needs a payer and an amount.');
        }
        const {payer, amount: paid} = contribution;
        const index = typeof payer === 'string' ? roster.get(payer) : undefined;
        if (index === undefined) throw new RangeError('Expense contributor is not in the group.');
        if (seen.has(index)) throw new RangeError('Expense contributors must be unique.');
        seen.add(index);
        const credit = BigInt(toPaise(paid));
        funded += credit;
        net[index] += credit;
      }
      if (funded !== paise) throw new RangeError('Contributions must add up to the expense amount exactly.');
    }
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
