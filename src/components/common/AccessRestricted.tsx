import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { roleDisplayName } from '../../domain/userProfileView';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { KeyFacts } from '../ui/KeyFacts';
import { PageHeader } from '../ui/PageHeader';

interface AccessRestrictedProps {
  moduleName: string;
  requiredRole?: string;
}

/** Shown in place of a page the signed-in person has no right to open. */
export const AccessRestricted: React.FC<AccessRestrictedProps> = ({ moduleName, requiredRole }) => {
  const { currentUser, logout } = useAuth();
  const navigate = useNavigate();
  // The sign-in page sends a signed-in person home, so the session ends first.
  const switchAccount = async () => {
    await logout();
    navigate('/login');
  };

  return (
    <div className="max-w-3xl">
      <PageHeader
        title={`No access: ${moduleName}`}
        description={`Your account (${currentUser?.fullName || 'Guest'}) does not have permission to open this page. An administrator can give it to you.`}
      />
      <Card
        footer={
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void switchAccount()}>Switch account</Button>
            <Button variant="secondary" onClick={() => window.history.back()}>
              Back
            </Button>
          </div>
        }
      >
        {currentUser ? (
          <KeyFacts
            label="Signed-in account"
            className="[&_dl]:!grid-cols-1 sm:[&_dl]:!grid-cols-3"
            facts={[
              { label: 'Signed-in account', value: currentUser.fullName },
              { label: 'User type', value: <span className="capitalize">{currentUser.userType}</span> },
              { label: 'Assigned role', value: roleDisplayName(currentUser.role) },
              ...(requiredRole ? [{ label: 'Role this page needs', value: roleDisplayName(requiredRole) }] : []),
            ]}
          />
        ) : (
          <p className="eq-muted">You are not signed in.</p>
        )}
      </Card>
    </div>
  );
};
