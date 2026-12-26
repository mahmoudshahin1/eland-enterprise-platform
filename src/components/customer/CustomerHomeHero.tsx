import React from 'react';
import { PageHeader } from '../ui/PageHeader';
import { CustomerActionBar } from './CustomerActionBar';

type CustomerHomeHeroProps = {
  firstName: string;
  onNewInquiry?: () => void;
  creatingInquiry?: boolean;
  error?: string | null;
};

/** Home header: the shared PageHeader with the greeting and its one primary action, New Inquiry. */
export function CustomerHomeHero({ firstName, onNewInquiry, creatingInquiry = false, error = null }: CustomerHomeHeroProps) {
  const greeting = firstName ? `Welcome back, ${firstName}!` : 'Welcome back!';
  return (
    <div data-tour="customer-home-welcome">
      <PageHeader
        className="mb-0"
        align="center"
        title={greeting}
        description="Manage your inquiries, quotations and orders."
        actions={
          onNewInquiry || error ? (
            <CustomerActionBar
              inHeader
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
          ) : undefined
        }
      />
    </div>
  );
}
