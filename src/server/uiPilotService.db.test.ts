import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import dotenv from 'dotenv';
import { getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import type { RequestActor } from './auth';
import { setAdminSetting } from './platform/settingsRegistry';
import { getUiPilotR13ForActor, setUiPilotR13ForActor } from './uiPilotService';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * R13-2 (D9): the UI_PILOT_R13 pilot look's two switches. The admin-wide setting is a kill switch (off there is
 * off for everyone); otherwise each signed-in internal user's own override decides for themselves, on by default.
 */
describe('UI_PILOT_R13: the per-user switch and the admin kill switch (R13-2)', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `UP${Date.now().toString(36)}`;

  async function person(key: string, roleCode: string): Promise<RequestActor> {
    const prisma = getPrisma()!;
    const roleRow = await prisma.role.findUniqueOrThrow({ where: { code: roleCode } });
    const user = await prisma.userAccount.create({
      data: {
        username: `${key}-${stamp}`.toLowerCase(),
        email: `${key}-${stamp}@test.local`.toLowerCase(),
        fullName: `${key} ${stamp}`,
        passwordHash: 'x',
        userType: 'internal',
        roles: { create: { roleId: roleRow.id } },
      },
    });
    return { id: user.id, name: user.fullName, email: user.email, userType: 'internal', roles: [roleCode] };
  }

  it('no override and the admin default on: enabled, with mine null', async () => {
    await ensureIdentitySeed();
    await setAdminSetting('ui.pilotR13Enabled', true);
    const user = await person('u1', 'SALES_REPRESENTATIVE');
    const state = await getUiPilotR13ForActor(user);
    assert.deepEqual(state, { enabled: true, mine: null, default: true });
  });

  it('a user turns their own switch off: disabled for them, the admin default stays on', async () => {
    await setAdminSetting('ui.pilotR13Enabled', true);
    const user = await person('u2', 'COSTING_USER');
    const off = await setUiPilotR13ForActor(user, false);
    assert.deepEqual(off, { enabled: false, mine: false, default: true });
    const on = await setUiPilotR13ForActor(user, true);
    assert.deepEqual(on, { enabled: true, mine: true, default: true });
    const cleared = await setUiPilotR13ForActor(user, null);
    assert.deepEqual(cleared, { enabled: true, mine: null, default: true });
  });

  it('the admin kill switch wins over a user who turned their own on', async () => {
    const user = await person('u3', 'PROCUREMENT_USER');
    await setUiPilotR13ForActor(user, true);
    await setAdminSetting('ui.pilotR13Enabled', false);
    const state = await getUiPilotR13ForActor(user);
    assert.deepEqual(state, { enabled: false, mine: true, default: false });
    await setAdminSetting('ui.pilotR13Enabled', true); // leave the shared setting as every other test expects it
  });

  it('a customer user is refused; signing out (no id) is refused', async () => {
    await assert.rejects(getUiPilotR13ForActor({ id: 'cust-1', userType: 'customer', roles: ['CUSTOMER_USER'] }), /Customer users/);
    await assert.rejects(getUiPilotR13ForActor({ userType: 'internal', roles: [] }), /Sign in is required/);
  });
});
