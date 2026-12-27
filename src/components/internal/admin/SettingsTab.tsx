/** Administration > Platform settings: the business rules first, then the technical settings by subject. */
import React from 'react';
import { BusinessRulesPanel } from '../BusinessRulesPanel';
import { Card, Field, Input } from '../../ui';
import type { AdminSettingRow } from './adminTypes';
import type { AdministrationData } from './useAdministrationData';
import { VatRatesPanel } from './VatRatesPanel';

/** The subjects, by the first word of a setting's key, in the order they show. A key with a new first word shows under "Other". */
const SUBJECTS: Array<[string, string]> = [
  ['security', 'Security'],
  ['notifications', 'Notifications'],
  ['storage', 'Storage'],
  ['workflow', 'Workflow'],
  ['ui', 'Look of the application'],
];

/** What a setting is called. One without a name here shows its key. */
const SETTING_NAME: Record<string, string> = {
  'security.autoUnlockMinutes': 'Automatic unlock, in minutes',
  'notifications.emailEnabled': 'Email notifications',
  'storage.maxImportBytes': 'Largest import file, in bytes',
  'storage.maxDocumentBytes': 'Largest document file, in bytes',
  'workflow.emergencyPublishEnabled': 'Emergency publish of a workflow version',
  'workflow.engine.standard': 'Workflow engine for standard inquiries (roll-out switch)',
  'workflow.engine.vip': 'Workflow engine for VIP requests (roll-out switch)',
  'workflow.engine.customCable': 'Workflow engine for custom cables (roll-out switch)',
  'workflow.engine.orderRelease': 'Workflow engine for order release (roll-out switch)',
  'ui.pilotR13Enabled': 'New look of the pilot screens',
};

/** Stored and checked by the server, but nothing in the application reads them yet. */
const NOT_USED_YET = new Set([
  'security.autoUnlockMinutes',
  'notifications.emailEnabled',
  'storage.maxImportBytes',
  'storage.maxDocumentBytes',
  'workflow.engine.vip',
  'workflow.engine.customCable',
  'workflow.engine.orderRelease',
]);

export const SettingsTab: React.FC<{ admin: AdministrationData }> = ({ admin }) => {
  const { api, runAction, settings } = admin;
  const technical = settings.rows.filter((s) => !s.rule);
  const save = (key: string, value: boolean | number) =>
    void runAction(async () => {
      await api(`/api/admin/platform/settings/${encodeURIComponent(key)}`, { method: 'PUT', body: JSON.stringify({ value }) });
    });
  const typed = (key: string, value: number) => settings.setRows((rows) => rows.map((row) => (row.key === key ? { ...row, valueJson: value } : row)));

  const subjectOf = (key: string) => SUBJECTS.find(([first]) => key.startsWith(`${first}.`))?.[1] ?? 'Other';
  const groups = [...SUBJECTS.map(([, title]) => title), 'Other']
    .map((title) => ({ title, rows: technical.filter((s) => subjectOf(s.key) === title) }))
    .filter((group) => group.rows.length > 0);

  const line = (setting: AdminSettingRow) => {
    const id = `setting-${setting.key}`;
    const name = SETTING_NAME[setting.key] ?? setting.key;
    const origin = (
      <>
        {setting.persisted ? 'Changed here' : 'Default value'}
        {NOT_USED_YET.has(setting.key) && <span className="block font-semibold text-near">Not used by the application yet</span>}
        <span className="block break-all">{setting.key}</span>
      </>
    );
    if (typeof setting.valueJson === 'boolean')
      return (
        <label key={setting.key} htmlFor={id} className="flex items-start gap-2.5 text-[14px]">
          <input id={id} type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={setting.valueJson} onChange={(e) => save(setting.key, e.target.checked)} />
          <span className="min-w-0">
            <span className="block font-semibold text-ink">{name}</span>
            <span className="eq-muted block">
              {setting.valueJson ? 'Enabled' : 'Disabled'} · {origin}
            </span>
          </span>
        </label>
      );
    return (
      <Field key={setting.key} label={name} htmlFor={id} hint={origin} className="sm:max-w-[240px]">
        <Input
          id={id}
          type="number"
          min={0}
          className="tabular-nums"
          value={Number(setting.valueJson)}
          onChange={(e) => typed(setting.key, Number(e.target.value))}
          onBlur={(e) => save(setting.key, Number(e.target.value))}
        />
      </Field>
    );
  };

  return (
    <div className="space-y-4">
      <BusinessRulesPanel api={api} rules={settings.rows.filter((s) => s.rule)} onRulesChanged={settings.reload} />
      <VatRatesPanel api={api} />
      <Card title="Technical settings" subtitle="Every setting is checked before it is stored, and every change is in the audit trail.">
        <div className="divide-y divide-line">
          {groups.map((group) => (
            <section key={group.title} aria-label={group.title} className="grid gap-x-6 gap-y-3 py-4 first:pt-0 last:pb-0 md:grid-cols-[200px_minmax(0,1fr)]">
              <h3 className="text-[14px] font-semibold text-muted">{group.title}</h3>
              <div className="grid gap-4 sm:grid-cols-2">{group.rows.map(line)}</div>
            </section>
          ))}
        </div>
      </Card>
    </div>
  );
};
