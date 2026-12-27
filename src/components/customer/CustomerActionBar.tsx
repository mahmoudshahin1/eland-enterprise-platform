import React from 'react';
import { ChevronDown } from 'lucide-react';
import { ActionBar, type ActionBarAction } from '../ui/ActionBar';
import { Button } from '../ui/Button';

/**
 * Item 10.2 on the customer pages: the actions of a page, with one of kind 'primary'. On a record they stand in the
 * shared ActionBar under the header; with `inHeader` the same actions are the buttons at the right of the page header.
 */
export function CustomerActionBar({
  title,
  actions,
  error,
  notice,
  emptyText,
  testId,
  inHeader = false,
}: {
  title: string;
  actions: ActionBarAction[];
  error?: string | null;
  notice?: string | null;
  emptyText?: string;
  testId?: string;
  /** Plain buttons for PageHeader `actions`; meant for pages whose actions ask for no reason. */
  inHeader?: boolean;
}) {
  if (inHeader) {
    const visible = actions.filter((action) => !action.hidden);
    const button = (action: ActionBarAction) => (
      <Button
        key={action.id}
        variant={action.kind === 'primary' ? 'primary' : 'secondary'}
        className={action.kind === 'danger' ? 'text-error-600' : undefined}
        disabled={action.disabled}
        title={action.disabled ? action.hint : undefined}
        data-action={action.id}
        data-tour={action.tour}
        leadingIcon={action.icon}
        onClick={(event) => {
          event.currentTarget.closest('details')?.removeAttribute('open');
          void action.onClick?.();
        }}
      >
        {action.label}
      </Button>
    );
    const menu = visible.filter((action) => action.inMenu);
    return (
      <div role="toolbar" aria-label={title} data-testid={testId} className="flex flex-wrap items-center gap-2">
        {visible.filter((action) => !action.inMenu).map(button)}
        {menu.length > 0 && (
          <details
            className="relative"
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) event.currentTarget.removeAttribute('open');
            }}
          >
            <summary className="eq-btn2 cursor-pointer list-none" data-action="more-actions">
              More <ChevronDown className="h-4 w-4" aria-hidden />
            </summary>
            <div className="eq-panel absolute end-0 z-30 mt-1 flex min-w-[220px] flex-col items-stretch gap-1 p-2">{menu.map(button)}</div>
          </details>
        )}
        {error ? (
          <p role="alert" className="basis-full text-[13px] text-error-600">
            {error}
          </p>
        ) : null}
      </div>
    );
  }
  return (
    <div className="eq-panel overflow-visible p-0">
      <ActionBar
        title={title}
        actions={actions}
        error={error}
        notice={notice}
        emptyText={emptyText}
        sticky={false}
        testId={testId}
      />
    </div>
  );
}
