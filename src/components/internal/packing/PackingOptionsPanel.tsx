import React from 'react';
import { useAuth } from '../../../context/AuthContext';
import { Notice } from './PackingFields';
import { PackingItemsSection } from './PackingItemsSection';
import { packingMasterApi } from './packingMasterApi';
import { PackingRulesSection } from './PackingRulesSection';
import { PalletSettingSection } from './PalletSettingSection';
import { useLoaded } from './usePackingMaster';

/**
 * R13-7A: Master Data > Packing Options. The packing rules, the spools and coils they use and the pallet setting.
 * Technical Office managers (the Section Heads included) and the administrator change them; Technical Office engineers read them on the Technical Office
 * page, tab "Packing data" (and see each cable's own packing under it on the quotation page).
 */
export const PackingOptionsPanel: React.FC = () => {
  const { jwtToken } = useAuth();
  const token = jwtToken ?? '';
  const { data, error, busy, run } = useLoaded(() => packingMasterApi.master(token), [token]);
  if (!data) return <Notice tone={error ? 'error' : 'info'}>{error ?? 'Loading the packing options...'}</Notice>;
  return (
    <div className="space-y-3" data-testid="packing-options-panel">
      {!data.access.canEdit && <Notice>You can read the packing rules. Technical Office managers (the Section Heads included) and the administrator change them.</Notice>}
      {error && <Notice tone="error">{error}</Notice>}
      <PalletSettingSection master={data} busy={busy} onSave={(b) => run(() => packingMasterApi.savePallet(token, b), 'The pallet setting was not saved.')} />
      <PackingItemsSection
        master={data}
        busy={busy}
        onSave={(b) => run(() => packingMasterApi.saveItem(token, b), 'The spool or coil was not saved.')}
        onRetire={(code) => run(() => packingMasterApi.retireItem(token, code), 'The spool or coil was not retired.')}
      />
      <PackingRulesSection
        master={data}
        busy={busy}
        onAdd={(b) => run(() => packingMasterApi.addOption(token, b), 'The packing rule was not saved.')}
        onReplace={(id, b) => run(() => packingMasterApi.replaceOption(token, id, b), 'The packing rule was not changed.')}
        onClose={(id) => run(() => packingMasterApi.closeOption(token, id), 'The packing rule was not closed.')}
      />
    </div>
  );
};
