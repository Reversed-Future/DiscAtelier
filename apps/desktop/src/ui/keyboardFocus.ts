// WebView2 can promote a previously clicked button to :focus-visible on
// unrelated key presses. Only show the shared ring for keyboard navigation.
export function installKeyboardFocus() {
  const root = document.documentElement;
  const navigationKeys = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']);
  let navigating = false;
  function clear() {
    navigating = false;
    root.removeAttribute('data-keyboard-navigation');
  }
  window.addEventListener('pointerdown', clear, true);
  window.addEventListener('blur', clear);
  window.addEventListener('keydown', event => {
    navigating = !event.altKey && !event.ctrlKey && !event.metaKey
      && (event.key === 'Tab' || navigationKeys.has(event.key));
  }, true);
  window.addEventListener('keyup', () => { navigating = false; }, true);
  // A seek shortcut can also use an arrow, but it doesn't move focus.
  window.addEventListener('focusin', () => {
    if (navigating) root.setAttribute('data-keyboard-navigation', '');
  }, true);
}
