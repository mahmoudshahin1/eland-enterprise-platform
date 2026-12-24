import React from 'react';
import { ActionBar, type ActionBarAction } from '../ui/ActionBar';

/**
 * Item 10.2 on the customer pages: the shared ActionBar in its panel, in the same place on every page
 * (under the page header). One action has kind 'primary'; the others sit in its "More actions" menu.
 */
export function CustomerActionBar({
  title,
  actions,
  error,
  notice,
  emptyText,
  testId,
}: {
  title: string;
  actions: ActionBarAction[];
  error?: string | null;
  notice?: string | null;
  emptyText?: string;
  testId?: string;
}) {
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
