/**
 * A click on a card or a table row opens the item, unless the click landed on a control inside it
 * (a checkbox, a button, a link, a menu or a field), which keeps its own action.
 */
const CONTROL_SELECTOR = 'button, a, input, select, textarea, label, [role="menu"], [role="menuitem"], [data-row-click="ignore"]';

export function clickIsOnControl(target: EventTarget | null, container?: Element | null): boolean {
  if (!target || typeof (target as Element).closest !== 'function') return false;
  const control = (target as Element).closest(CONTROL_SELECTOR);
  if (!control) return false;
  return container ? container.contains(control) && control !== container : true;
}

/** Text the user has selected inside the row is a selection, not a request to open it. */
export function clickIsTextSelection(): boolean {
  if (typeof window === 'undefined' || typeof window.getSelection !== 'function') return false;
  const selection = window.getSelection();
  return Boolean(selection && selection.type === 'Range' && String(selection).trim());
}

export function shouldOpenOnRowClick(event: { target: EventTarget | null; currentTarget: EventTarget | null }): boolean {
  return !clickIsOnControl(event.target, event.currentTarget as Element | null) && !clickIsTextSelection();
}
