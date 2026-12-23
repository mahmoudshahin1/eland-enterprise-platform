/**
 * Administration > Users > Edit: the Remove button of each role. Positive: the button asks the page to remove that role.
 * Negative: when the server refuses (the last Sales Manager of a region), the reason shows and the role stays listed.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import React, { useState } from 'react';
import { installDom, mount, skip } from '../../cable-build/jsdomHarness';
import { UserRolesList } from './UserRolesList';

const REFUSAL = 'This is the last active Sales Manager for Export Africa. Add another Sales Manager to the Export Africa Sales team first.';

const Harness: React.FC<{ refuse: boolean; removed: string[] }> = ({ refuse, removed }) => {
  const [roles, setRoles] = useState(['SALES_MANAGER', 'SALES_REPRESENTATIVE']);
  return (
    <UserRolesList
      roles={roles}
      onRemove={async (code) => {
        if (refuse) throw new Error(REFUSAL);
        removed.push(code);
        setRoles((prev) => prev.filter((r) => r !== code));
      }}
    />
  );
};

describe('Administration: Remove role', { skip }, () => {
  let restore: () => void = () => undefined;
  before(() => {
    restore = installDom(() => undefined).restore;
  });
  after(() => restore());

  it('positive: Remove takes that role off the list and tells the page which role', async () => {
    const removed: string[] = [];
    const page = await mount(<Harness refuse={false} removed={removed} />);
    assert.equal(page.all('[data-testid="user-role"]').length, 2);
    await page.click(page.host.querySelector('button[aria-label="Remove role SALES_REPRESENTATIVE"]') as HTMLElement);
    await page.waitFor(() => page.all('[data-testid="user-role"]').length === 1);
    assert.deepEqual(removed, ['SALES_REPRESENTATIVE']);
    assert.equal(page.all('[data-testid="user-role-error"]').length, 0);
    await page.unmount();
  });

  it('negative: a refusal shows the reason and the role stays on the list', async () => {
    const removed: string[] = [];
    const page = await mount(<Harness refuse removed={removed} />);
    await page.click(page.host.querySelector('button[aria-label="Remove role SALES_MANAGER"]') as HTMLElement);
    await page.waitFor(() => page.all('[data-testid="user-role-error"]').length === 1);
    assert.match(page.byTestId('user-role-error')!.textContent || '', /last active Sales Manager for Export Africa/);
    assert.equal(page.all('[data-testid="user-role"]').length, 2, 'both roles are still listed');
    assert.deepEqual(removed, []);
    await page.unmount();
  });
});
