import type { CopyDraft } from '../../library/types';
import { parsePrice } from '../../library/money';
import type { FieldIssue } from '../editionNavigation';

export function validatePurchase(copy: CopyDraft, amount: string): { value: CopyDraft } | { issue: FieldIssue } {
  let amountMinor;
  try { amountMinor = parsePrice(amount, copy.currency); }
  catch (cause) {
    return { issue: {page: 'purchase', selector: 'input[aria-label="价格"]', message: (cause as Error).message} };
  }
  if (copy.sale && copy.sale.soldAt < copy.acquiredAt) {
    return { issue: {page: 'purchase', selector: '.date-field button', message: '购入日期不能晚于出手日期'} };
  }
  if (copy.purchaseUrl) {
    let url;
    try { url = new URL(copy.purchaseUrl); } catch { /* Report beside the field below. */ }
    if (!url || !['https:', 'http:'].includes(url.protocol) || !url.hostname || url.username || url.password) {
      return { issue: {page: 'purchase', selector: 'input[aria-label="购买链接"]', message: '购买链接须为不含登录凭据的 HTTP 或 HTTPS 地址'} };
    }
  }
  return { value: { ...copy, amountMinor } };
}
