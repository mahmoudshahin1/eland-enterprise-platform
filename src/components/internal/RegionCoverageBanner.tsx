import React, { useEffect, useState } from 'react';
import { quotationFlowApi } from '../../services/quotationFlowApiService';
import { Note } from './admin/AdminParts';

/**
 * R13-5: shown to an administrator when a sales region has no active Sales Manager. Urgent requests of that region then
 * wait for an administrator, so the gap is worth fixing (add a Sales Manager to the region's Sales team).
 * Quiet when every region is covered or the reader is not allowed to see it.
 */
export const RegionCoverageBanner: React.FC<{ token: string; reloadKey?: number }> = ({ token, reloadKey }) => {
  const [warning, setWarning] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    quotationFlowApi
      .regionCoverage(token)
      .then((c) => live && setWarning(c.warning))
      .catch(() => live && setWarning(null));
    return () => {
      live = false;
    };
  }, [token, reloadKey]);
  if (!warning) return null;
  return (
    <Note tone="check" role="alert" testId="region-coverage-warning">
      {warning}
    </Note>
  );
};
