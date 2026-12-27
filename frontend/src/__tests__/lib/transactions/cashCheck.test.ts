import { coerceCashCheckPrefs, compareCash, type CashAccount } from '@/lib/transactions/cashCheck';

const account = (amount: string, kind: CashAccount['kind'] = 'cash'): CashAccount => ({ id: amount, name: 'A', amount, kind });
const book = { life: 100_000, emergency: 50_000, held: 10_000 };

it('takes unpaid card bills off what you have', () => {
  expect(compareCash([account('180000'), account('20000', 'card')], book, 0)).toEqual({ actual: 160_000, expected: 160_000, gap: 0 });
});

it('expects less in the bank while a partner owes you, and more while you owe them', () => {
  // Paid 1,000, half of it theirs: the bank is down 1,000, the books only 500.
  expect(compareCash([account('159500')], book, 500).gap).toBe(0);
  expect(compareCash([account('160500')], book, -500).gap).toBe(0);
});

it('counts a blank account as nothing and drops the cents', () => {
  const { gap } = compareCash([account('159999.6'), account('')], book, 0);
  expect(Object.is(gap, 0)).toBe(true);
});

it('drops stored text that does not fit', () => {
  const good = account('5');
  expect(coerceCashCheckPrefs({ accounts: [good, { ...good, amount: 'x' }, { ...good, kind: 'loan' }, null], matchedOn: 'soon' })).toEqual({ accounts: [good] });
  expect(coerceCashCheckPrefs({ matchedOn: '2026-99-99' })).toEqual({ accounts: [] });
  expect(coerceCashCheckPrefs(null)).toEqual({ accounts: [] });
});
