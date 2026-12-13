import React, { useEffect, useState } from 'react';
import { PermissionState } from '../../ui';
import { useAuth } from '../../../context/AuthContext';
import { createBatch, getCapabilities, type Capabilities } from '../../../services/importCenterApiService';
import { BatchList } from './BatchList';
import { ImportWizard } from './ImportWizard';
import { ErrorBanner, errorMessage } from './shared';

/** The Import Center tab: batch list, plus the step-by-step wizard for one batch. */
export const ImportCenterPage: React.FC = () => {
  const { jwtToken } = useAuth();
  const token = jwtToken ?? '';
  const [caps, setCaps] = useState<Capabilities | null>(null);
  const [batchId, setBatchId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    getCapabilities(token)
      .then(setCaps)
      .catch((e) => setError(errorMessage(e)));
  }, [token]);

  const onNew = async () => {
    setCreating(true);
    setError(null);
    try {
      const { batch } = await createBatch(token);
      setBatchId(batch.id);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setCreating(false);
    }
  };

  if (caps && !caps.canView) return <PermissionState moduleName="the Import Center" requiredRole="Import batch viewer" />;
  if (batchId) return <ImportWizard batchId={batchId} onBack={() => setBatchId(null)} />;
  return (
    <div className="space-y-3">
      <ErrorBanner message={error} />
      <BatchList token={token} caps={caps} onOpen={setBatchId} onNew={() => void onNew()} creating={creating} />
    </div>
  );
};
