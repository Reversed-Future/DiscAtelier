// Explicit unlink suppresses both automatic matchers during this session.
export const excludedTitleMatches = new Set<string>();
export const opticalBindingChanged = 'optical-binding-changed';
export function notifyOpticalBinding() {
  window.dispatchEvent(new Event(opticalBindingChanged));
}
