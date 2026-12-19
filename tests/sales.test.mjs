import { test } from 'node:test';
import assert from 'node:assert/strict';
import { saleTotals, holdingDays } from '../apps/desktop/src/collection/sales/totals.ts';

const item = (paid, received, currency = 'CNY', unit = currency) => ({
  currency, acquiredAt: '2024-02-28', amountMinor: paid,
  sale: { currency: unit, soldAt: '2024-03-01', amountMinor: received },
});

test('sold totals count gifts, keep unpriced records out of net and ignore current copies', () => {
  const sales = [item(10000, 0), item(3000, null), item(null, 990), { currency: 'CNY', amountMinor: 3100 }];
  assert.deepEqual(saleTotals(sales, null, new Map()), {
    purchases: 'CNY 130.00', proceeds: 'CNY 9.90', cost: 'CNY 100.00',
    complete: 1, missingPurchase: 1, missingSale: 1,
  });
  assert.equal(saleTotals([item(1000, 1025)], null, new Map()).cost, '−CNY 0.25');
  assert.equal(saleTotals([item(1000, null)], null, new Map()).cost, '价格未齐');
  assert.equal(holdingDays('2024-02-28', '2024-03-01'), 2);
  assert.equal(holdingDays('', '2024-03-01'), null);
});

test('mixed currency net uses the JPY quote for each transaction date, or stays unavailable', () => {
  const status = { settings: { target: 'CNY', enabled: true }, rates: [] };
  const sales = [item(1000, 1000, 'JPY', 'CNY'), item(3000, 500, 'CNY', 'JPY')];
  const quotes = new Map([['2024-02-28', { rate: { cnyPerJpy: '0.05' } }]]);
  assert.equal(saleTotals(sales, status, quotes).cost, '汇率未齐');
  quotes.set('2024-03-01', { rate: { cnyPerJpy: '0.04' } });
  assert.equal(saleTotals(sales, status, quotes).cost, '≈ CNY 50.00');
  assert.equal(saleTotals([item(2600, 500, 'JPY')], status, quotes).cost, 'JPY 2,100');
});
