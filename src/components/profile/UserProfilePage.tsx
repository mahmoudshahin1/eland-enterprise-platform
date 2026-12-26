import React, { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { roleDisplayName, visibleProfileFields } from '../../domain/userProfileView';
import { CUSTOMER_HOME_PATH } from '../../app/shellRoutes';
import { CustomerPageHero } from '../customer/CustomerPageHero';
import { Badge, Button, Card, Input, KeyFacts } from '../ui';
import { NewDesignSwitch } from './NewDesignSwitch';

export const UserProfilePage: React.FC = () => {
  const { currentUser, changePassword } = useAuth();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (!currentUser) return null;

  const isCustomer = currentUser.userType === 'customer';
  const fields = visibleProfileFields(currentUser);

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setStatusMessage(null);
    setErrorMessage(null);
    if (newPassword.length < 8) {
      setErrorMessage('New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMessage('New password and confirmation do not match.');
      return;
    }
    setSubmitting(true);
    const result = await changePassword(currentPassword, newPassword);
    setSubmitting(false);
    if (result.success) {
      setStatusMessage(result.message || 'Password updated.');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      return;
    }
    setErrorMessage(result.message || 'Failed to change password.');
  };

  const chips = (
    <>
      <Badge>{isCustomer ? 'Customer' : 'Internal'}</Badge>
      <Badge tone="info">{isCustomer ? currentUser.companyName || currentUser.role || 'Customer' : roleDisplayName(currentUser.role)}</Badge>
    </>
  );

  return (
    <div className="space-y-[18px]">
      <CustomerPageHero
        breadcrumbs={isCustomer ? [{ label: 'Home', to: CUSTOMER_HOME_PATH }, { label: 'Profile' }] : undefined}
        title={isCustomer ? 'Profile' : currentUser.fullName}
        titleAccessory={chips}
        subtitle="View your account details and update your password."
      />
      <Card title="Profile details" subtitle="Account profile">
        <KeyFacts label="Profile details" facts={fields.map((field) => ({ label: field.label, value: field.value }))} />
      </Card>

      {!isCustomer && <NewDesignSwitch />}

      <Card title="Change password">
        <form onSubmit={onSubmit}>
          <div className="grid gap-4 md:grid-cols-3">
            <label className="eq-label min-w-0">
              Current password
              <Input
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                required
              />
            </label>
            <label className="eq-label min-w-0">
              New password
              <Input
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
                minLength={8}
              />
            </label>
            <label className="eq-label min-w-0">
              Confirm new password
              <Input
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
                minLength={8}
              />
            </label>
          </div>
          {errorMessage && <p role="alert" className="mt-3 text-[13px] font-semibold text-error-600">{errorMessage}</p>}
          {statusMessage && <p role="status" className="mt-3 text-[13px] font-semibold text-success-500">{statusMessage}</p>}
          <div className="mt-4 flex justify-end">
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Updating…' : 'Update password'}
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
};
