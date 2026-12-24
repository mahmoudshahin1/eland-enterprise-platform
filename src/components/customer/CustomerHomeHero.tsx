import React from 'react';
import { PageHeader } from '../ui/PageHeader';
import { CustomerActionBar } from './CustomerActionBar';

type CustomerHomeHeroProps = {
  firstName: string;
  onNewInquiry?: () => void;
  creatingInquiry?: boolean;
  error?: string | null;
};

/**
 * Home header (item 10.1 / 10.2): the shared PageHeader with the greeting, then the shared ActionBar
 * whose one primary action is New Inquiry. A create error shows in the ActionBar.
 */
export function CustomerHomeHero({ firstName, onNewInquiry, creatingInquiry = false, error = null }: CustomerHomeHeroProps) {
  const greeting = firstName ? `Welcome back, ${firstName}!` : 'Welcome back!';
  return (
    <div data-tour="customer-home-welcome" className="space-y-3">
      <PageHeader
        className="mb-0"
        breadcrumbs={[{ label: 'Home' }]}
        title={greeting}
        description="Manage your inquiries, quotations and orders."
      />
      {onNewInquiry || error ? (
        <CustomerActionBar
          title="Next step"
          testId="customer-home-actions"
          error={error}
          actions={[
            {
              id: 'new-inquiry',
              label: creatingInquiry ? 'Creating…' : 'New Inquiry',
              kind: 'primary',
              hidden: !onNewInquiry,
              disabled: creatingInquiry,
              onClick: onNewInquiry,
            },
          ]}
        />
      ) : null}
    </div>
  );
}
