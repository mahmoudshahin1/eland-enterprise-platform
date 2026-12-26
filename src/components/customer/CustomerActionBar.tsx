import React from 'react';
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
    return (
      <div role="toolbar" aria-label={title} data-testid={testId} className="flex flex-wrap items-center gap-2">
        {actions
          .filter((action) => !action.hidden)
          .map((action) => (
            <Button
              key={action.id}
              variant={action.kind === 'primary' ? 'primary' : 'secondary'}
              disabled={action.disabled}
              title={action.disabled ? action.hint : undefined}
              data-action={action.id}
              data-tour={action.tour}
              onClick={() => void action.onClick?.()}
            >
              {action.label}
            </Button>
          ))}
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
