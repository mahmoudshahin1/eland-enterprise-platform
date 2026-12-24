import React, { useEffect, useState } from 'react';
import { ErrorState } from '../ui/ErrorState';
import { Tabs } from '../ui/Tabs';
import { PageHeader } from '../ui/PageHeader';
import { useAuth } from '../../context/AuthContext';
import { UploadedCablesCatalogPanel } from './DesignBomMatchingPanel';
import { VipCustomCablesWorkspace } from './vip-cables/VipCustomCablesWorkspace';

export { requestedParameters } from './designWorkbenchPresentation';

type Mode = 'vip' | 'uploaded';

/**
 * Technical Office · VIP Custom Cables (items 20, 21, 33). The engineer's own cables grouped by inquiry; a
 * request opens the build page of its whole inquiry (upload and split files, read parameters, rematch with %
 * and differences, history, then "Use this" or "Build new" into the cable and BOM editor). The uploaded
 * design pool stays one tab away.
 */
export function TeDesignWorkbench({ requestId, onPick, onOpenRelease }: { requestId: string | null; onPick: (id: string) => void; onOpenRelease: (id: string) => void }) {
  const { jwtToken } = useAuth();
  const token = jwtToken || '';
  const [mode, setMode] = useState<Mode>('vip');
  const [groupKey, setGroupKey] = useState<string | null>(requestId ? `request:${requestId}` : null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (requestId) {
      setMode('vip');
      setGroupKey(`request:${requestId}`);
    }
  }, [requestId]);

  const openGroup = (key: string | null) => {
    setGroupKey(key);
    if (!key) onPick('');
  };

  const tabs = (
    <Tabs
      label="VIP Custom Cables mode"
      activeId={mode}
      onChange={(id) => setMode(id as Mode)}
      items={[
        { id: 'vip', label: 'VIP Custom Cables' },
        { id: 'uploaded', label: 'Uploaded Cables & Matching' },
      ]}
    />
  );

  return (
    <div className="flex flex-col gap-4">
      {(mode === 'uploaded' || !groupKey) && (
        <PageHeader className="mb-0" title="VIP Custom Cables" description="Your Eland customer cables, one build page per inquiry." actions={tabs} />
      )}
      {error ? <ErrorState title="The uploaded cables could not be loaded" message={error} next="Try again in a moment." /> : null}
      {mode === 'uploaded' ? (
        <UploadedCablesCatalogPanel
          token={token}
          onOpenTicket={(id) => {
            setMode('vip');
            setGroupKey(`request:${id}`);
          }}
          onError={(msg) => setError(msg)}
        />
      ) : (
        <VipCustomCablesWorkspace token={token} groupKey={groupKey} onOpenGroup={openGroup} onOpenRelease={onOpenRelease} />
      )}
    </div>
  );
}
