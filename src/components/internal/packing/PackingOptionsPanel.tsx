import React from 'react';
import { useAuth } from '../../../context/AuthContext';
import { ErrorState, LoadingState } from '../../ui';
import { Note } from '../masterData/MasterParts';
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
  const { data, error, busy, run, setError } = useLoaded(() => packingMasterApi.master(token), [token]);
  // An open form shows the refusal beside its own fields, so the page does not say it a second time behind the dialog.
  const [formOpen, setFormOpen] = React.useState(false);
  const onForm = React.useCallback(
    (open: boolean) => {
      setError(null);
      setFormOpen(open);
    },
    [setError]
  );
  if (!data) return error ? <ErrorState title="The packing options did not load" message={error} /> : <LoadingState text="Loading the packing options..." />;
  const form = { error, onForm };
  return (
    <div className="space-y-4" data-testid="packing-options-panel">
      {!data.access.canEdit && <Note>You can read the packing rules. Technical Office managers (the Section Heads included) and the administrator change them.</Note>}
      {error && !formOpen && <Note tone="error">{error}</Note>}
      <PalletSettingSection master={data} busy={busy} {...form} onSave={(b) => run(() => packingMasterApi.savePallet(token, b), 'The pallet setting was not saved.')} />
      <PackingItemsSection
        master={data}
        busy={busy}
        {...form}
        onSave={(b) => run(() => packingMasterApi.saveItem(token, b), 'The spool or coil was not saved.')}
        onRetire={(code) => run(() => packingMasterApi.retireItem(token, code), 'The spool or coil was not retired.')}
      />
      <PackingRulesSection
        master={data}
        busy={busy}
        {...form}
        onAdd={(b) => run(() => packingMasterApi.addOption(token, b), 'The packing rule was not saved.')}
        onReplace={(id, b) => run(() => packingMasterApi.replaceOption(token, id, b), 'The packing rule was not changed.')}
        onClose={(id) => run(() => packingMasterApi.closeOption(token, id), 'The packing rule was not closed.')}
      />
    </div>
  );
};
