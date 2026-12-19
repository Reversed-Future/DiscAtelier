import { SaleDialog } from '../collection/sales/SaleDialog';
import { useState } from 'react';
import type { LibraryCopy } from '../library/types';
import { priceInput } from '../library/money';
import { PurchaseFields } from './PurchaseFields';
import { BundlePicker, bundlePurchaseEdits } from './BundlePicker';
import { validatePurchase } from './purchase/validatePurchase';

export function usePurchaseEditor(item: LibraryCopy) {
  const [copy, setCopy] = useState(item.copy);
  const [amount, setAmount] = useState(() => priceInput(item.copy.amountMinor, item.copy.currency));
  const [bundle, setBundle] = useState<LibraryCopy[]>([]);
  function changes() {
    if (copy === item.copy && amount === priceInput(item.copy.amountMinor, item.copy.currency) && !bundle.length) return { edits: [] };
    const checked = validatePurchase(copy, amount);
    if ('issue' in checked) return checked;
    const value = checked.value;
    if (!bundle.length && JSON.stringify(value) === JSON.stringify(item.copy)) return { edits: [] };
    return { edits: [{ id: item.id, expectedRevision: item.revision, copy: value }, ...bundlePurchaseEdits(value, bundle)] };
  }
  return { canSell: item.copy.status === 'owned' || !!item.copy.sale, copy, setCopy, amount, setAmount, bundle, setBundle, changes };
}

export function PurchaseEditorPanel({ draft, id, title, creator, onBusy }: {
  draft: ReturnType<typeof usePurchaseEditor>; id: string; title: string; creator: string; onBusy(value: boolean): void;
}) {
  const [sale, setSale] = useState<boolean | null>(null);
  return <><PurchaseFields value={draft.copy} amount={draft.amount} setAmount={draft.setAmount} onChange={draft.setCopy}
    title={title} creator={creator} onBusy={onBusy}
    onSale={draft.canSell && !draft.bundle.length && (draft.copy.status === 'owned' || draft.copy.sale) ? setSale : undefined}
    afterDate={<BundlePicker excludeId={id} value={draft.bundle} onChange={draft.setBundle}/>}/>
    {sale !== null && <SaleDialog draft undo={sale} title={title} copy={draft.copy} purchaseAmount={draft.amount}
      onClose={() => setSale(null)} onSave={async next => draft.setCopy(next)}/>}</>;
}
