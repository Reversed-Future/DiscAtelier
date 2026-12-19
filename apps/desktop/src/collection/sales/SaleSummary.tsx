import { useExchange } from '../../exchange/ExchangeContext';
import { usePurchaseRates } from '../../exchange/usePurchaseRates';
import { formatPrice } from '../../library/money';
import type { CopyDraft, LibrarySnapshot } from '../../library/types';
import { holdingDays, saleTotals } from './totals';

function useTotals(copies: CopyDraft[]) {
  const status = useExchange()?.status;
  const dates = new Set<string>();
  for (const copy of copies) {
    const { sale } = copy;
    if (!sale || copy.amountMinor === null || sale.amountMinor === null) continue;
    if (copy.currency === 'JPY' && copy.acquiredAt && copy.amountMinor) dates.add(copy.acquiredAt);
    if (sale.currency === 'JPY' && sale.amountMinor) dates.add(sale.soldAt);
  }
  const rates = usePurchaseRates([...dates].sort().join('|'));
  return saleTotals(copies, status, rates);
}

export function SaleSummary({ snapshot }: { snapshot: LibrarySnapshot }) {
  const sold = snapshot.copies.filter(item => item.copy.sale);
  const totals = useTotals(sold.map(item => item.copy));
  return <>
    <div><span>已出 {sold.length} 套</span><span>{snapshot.mediumCount} 张</span></div>
    {!!sold.length && <>
      <div>购入　{totals.purchases}</div>
      <div>收回　{totals.proceeds}</div>
      <div title="购入价格减去出手价格，仅计算两项价格都已填写的收藏">实际成本　{totals.cost}</div>
      {totals.complete < sold.length && <small>成本按 {totals.complete} 套计算 · 缺购价 {totals.missingPurchase} 套 · 缺售价 {totals.missingSale} 套</small>}
    </>}
  </>;
}

export function SaleDetails({ copy, disabled, onSale, onRepurchase }: {
  copy: CopyDraft; disabled: boolean; onSale(undo: boolean): void; onRepurchase(): void;
}) {
  const { sale } = copy;
  const totals = useTotals([copy]);
  if (!sale) return copy.status === 'owned' ? <div className="sale-actions">
    <button className="text-button" disabled={disabled} onClick={() => onSale(false)}>标记为已出</button>
  </div> : null;
  return <section className="sale-details">
    <h3>出手记录</h3>
    <dl className="metadata">
      <div><dt>出手日期</dt><dd>{sale.soldAt}</dd></div>
      {copy.acquiredAt && <div><dt>持有时间</dt><dd>{holdingDays(copy.acquiredAt, sale.soldAt)} 天</dd></div>}
      <div><dt>出手价格</dt><dd>{formatPrice(sale.amountMinor, sale.currency)}</dd></div>
      {!!totals.complete && <div><dt>实际成本</dt><dd>{totals.cost}</dd></div>}
      {sale.platform && <div><dt>出手平台</dt><dd>{sale.platform}</dd></div>}
      {sale.notes && <div><dt>备注</dt><dd>{sale.notes}</dd></div>}
    </dl>
    <div className="sale-actions">
      <button className="text-button" disabled={disabled} onClick={() => onSale(false)}>编辑出手记录</button>
      <button className="text-button" disabled={disabled} onClick={() => onSale(true)}>撤销已出</button>
      <button className="text-button" disabled={disabled} onClick={onRepurchase}>重新购入</button>
    </div>
  </section>;
}
