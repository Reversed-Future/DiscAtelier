import type { CopyDraft } from '../../library/types';
import type { ExchangeStatus, YenPurchaseRate } from '../../exchange/gateway';
import { yenAmount } from '../../exchange/purchaseAmounts.ts';
import { convertAmounts } from '../../exchange/conversion.ts';
import { formatPrice } from '../../library/money.ts';

type Values = Map<string, bigint>;

function add(values: Values, currency: string, amount: number) {
  values.set(currency, (values.get(currency) ?? 0n) + BigInt(amount));
}

function display(values: Values) {
  return [...values].map(([currency, amount]) => formatPrice(String(amount), currency)).join(' · ') || '未填写';
}

export function saleTotals(copies: CopyDraft[], status: ExchangeStatus | undefined | null,
  rates: ReadonlyMap<string, { rate?: YenPurchaseRate }>) {
  const purchases: Values = new Map(), proceeds: Values = new Map(), currencies = new Set<string>();
  let missingPurchase = 0, missingSale = 0, complete = 0;
  let native = 0n, converted = 0n, available = true, stale = false;

  function convert(amount: number, currency: string, date: string) {
    if (!amount) return 0n;
    if (!status) return null;
    const target = status.settings.target;
    if (currency === target) return BigInt(amount);
    if (currency === 'JPY') return yenAmount(amount, target, rates.get(date)?.rate);
    if (!status.settings.enabled) return null;
    const result = convertAmounts({ [currency]: String(amount) }, status);
    if (!result) return null;
    stale ||= result.stale;
    return BigInt(result.amount);
  }

  for (const copy of copies) {
    const { sale, amountMinor, currency, acquiredAt } = copy;
    if (!sale) continue;
    if (amountMinor === null) missingPurchase++;
    else add(purchases, currency, amountMinor);
    if (sale.amountMinor === null) missingSale++;
    else add(proceeds, sale.currency, sale.amountMinor);
    if (amountMinor === null || sale.amountMinor === null) continue;
    complete++;
    currencies.add(currency);
    currencies.add(sale.currency);
    native += BigInt(amountMinor) - BigInt(sale.amountMinor);
    const cost = convert(amountMinor, currency, acquiredAt);
    const received = convert(sale.amountMinor, sale.currency, sale.soldAt);
    if (cost === null || received === null) available = false;
    else converted += cost - received;
  }
  const mixed = currencies.size > 1;
  const net = mixed ? converted : native;
  const unit = mixed ? status?.settings.target : [...currencies][0];
  const cost = !complete ? '价格未齐' : !unit || (mixed && !available) ? '汇率未齐'
    : (mixed ? '≈ ' : '') + (net < 0n ? '−' : '') + formatPrice(String(net < 0n ? -net : net), unit)
      + (mixed && stale ? ' · 旧缓存' : '');
  return { purchases: display(purchases), proceeds: display(proceeds), cost, complete, missingPurchase, missingSale };
}

export function holdingDays(start: string, end: string) {
  return start ? (Date.parse(end) - Date.parse(start)) / 86400000 : null;
}
