import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (file: string) => readFileSync(file, 'utf8');

describe('internal navigation: the Cable Parameters page is retired', () => {
  it('has no sidebar entry, dashboard button or department link to the internal cable builder', () => {
    assert.doesNotMatch(read('src/components/layout/Sidebar.tsx'), /id: 'cable_configurator'/);
    assert.doesNotMatch(read('src/components/internal/InternalDashboard.tsx'), /cable_configurator|Cable parameters/);
    assert.doesNotMatch(read('src/components/internal/DepartmentWorkspaces.tsx'), /cable_configurator/);
  });

  it('old links to /internal/cable-parameters open the inquiries page instead of the builder', () => {
    const app = read('src/App.tsx');
    assert.doesNotMatch(app, /CableConfiguratorHub/);
    assert.match(app, /internalTab === 'cable_configurator' && <Navigate to=\{internalPathForTab\('sales_quotations'\)\} replace \/>/);
  });

  it('keeps the customer Build via Parameters flow', () => {
    assert.match(read('src/App.tsx'), /BuildViaParametersPage/);
  });
});
