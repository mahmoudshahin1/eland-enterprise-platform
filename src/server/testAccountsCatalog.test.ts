import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FLOW_ACCOUNTS, FLOW_TEAMS } from './quotationFlowAccounts';
import { TEST_ACCOUNTS } from './testAccounts';
import { DEV_PERSONA_ACCOUNTS, devPersonaProfile, isDevSeededUser } from './devPersonaAccounts';
import { INITIAL_ROLES } from '../domain/permissionCatalog';
import { E2E_ACCOUNTS } from '../../docs/handoff/e2e/accounts.mjs';

/**
 * The user's account list (Dec 19, without passwords): email, name, role, department, teams. Every account in it
 * must come out of `npm run seed:test-accounts` exactly like this. Accounts added after the list are at the end.
 */
type Row = [email: string, fullName: string, role: string, department: string, teams: string];
const USER_LIST: Row[] = [
  ['costing.flow.1@energya.local', 'Dina Maher', 'COSTING_USER', 'Costing', 'ENGINEER @ Costing'],
  ['costing.flow.manager@energya.local', 'Ayman Shawky', 'COSTING_MANAGER', 'Costing', 'MANAGER @ Costing'],
  ['planning.flow.1@energya.local', 'Islam Fathy', 'PLANNING_USER', 'Planning', 'ENGINEER @ Planning'],
  ['procurement.flow.1@energya.local', 'Laila Hamdy', 'PROCUREMENT_USER', 'Procurement', 'ENGINEER @ Procurement'],
  ['procurement.flow.manager@energya.local', 'Sherif Badr', 'PROCUREMENT_MANAGER', 'Procurement', 'MANAGER @ Procurement'],
  ['sales.africa.1@energya.local', 'Sara Galal', 'SALES_REPRESENTATIVE', 'Sales', 'ENGINEER @ Sales: Export Africa [EXPORT_AFRICA]'],
  ['sales.africa.2@energya.local', 'Mahmoud Zaki', 'SALES_REPRESENTATIVE', 'Sales', 'ENGINEER @ Sales: Export Africa [EXPORT_AFRICA]'],
  ['sales.africa.manager@energya.local', 'Wael Tawfik', 'SALES_MANAGER', 'Sales', 'MANAGER @ Sales: Export Africa [EXPORT_AFRICA]'],
  ['sales.europe.1@energya.local', 'Khaled Mansour', 'SALES_REPRESENTATIVE', 'Sales', 'ENGINEER @ Sales: Export Europe [EXPORT_EUROPE]'],
  ['sales.europe.2@energya.local', 'Heba Lotfy', 'SALES_REPRESENTATIVE', 'Sales', 'ENGINEER @ Sales: Export Europe [EXPORT_EUROPE]'],
  ['sales.europe.manager@energya.local', 'Nadia Wagdy', 'SALES_MANAGER', 'Sales', 'MANAGER @ Sales: Export Europe [EXPORT_EUROPE]'],
  ['sales.local.1@energya.local', 'Mai Ezzat', 'SALES_REPRESENTATIVE', 'Sales', 'ENGINEER @ Sales: Local [LOCAL]'],
  ['sales.local.2@energya.local', 'Ahmed Samir', 'SALES_REPRESENTATIVE', 'Sales', 'ENGINEER @ Sales: Local [LOCAL]'],
  ['sales.local.manager@energya.local', 'Tamer Hosny Abdallah', 'SALES_MANAGER', 'Sales', 'MANAGER @ Sales: Local [LOCAL]'],
  ['to.africa.1@energya.local', 'Hesham Saber', 'TECHNICAL_OFFICE_ENGINEER', 'Technical Office', 'ENGINEER @ Technical Office: Export Africa [EXPORT_AFRICA]'],
  ['to.africa.2@energya.local', 'Reem Atef', 'TECHNICAL_OFFICE_ENGINEER', 'Technical Office', 'ENGINEER @ Technical Office: Export Africa [EXPORT_AFRICA]'],
  ['to.europe.1@energya.local', 'Youssef Abdelaziz', 'TECHNICAL_OFFICE_ENGINEER', 'Technical Office', 'ENGINEER @ Technical Office: Export Europe [EXPORT_EUROPE]'],
  ['to.europe.2@energya.local', 'Nouran Essam', 'TECHNICAL_OFFICE_ENGINEER', 'Technical Office', 'ENGINEER @ Technical Office: Export Europe [EXPORT_EUROPE]'],
  ['to.local.1@energya.local', 'Eslam Farouk', 'TECHNICAL_OFFICE_ENGINEER', 'Technical Office', 'ENGINEER @ Technical Office: Local [LOCAL]'],
  ['to.local.2@energya.local', 'Mona Ragab', 'TECHNICAL_OFFICE_ENGINEER', 'Technical Office', 'ENGINEER @ Technical Office: Local [LOCAL]'],
  ['to.mohamed.abdelsattar@energya.local', 'Mohamed Abdel Sattar', 'TECHNICAL_OFFICE_MANAGER', 'Technical Office', 'MANAGER @ Technical Office: Export Africa [EXPORT_AFRICA] | MANAGER @ Technical Office: Export Europe [EXPORT_EUROPE] | MANAGER @ Technical Office: Local [LOCAL]'],
  ['admin.test@energya.local', 'Sherif El-Naggar', 'SYSTEM_ADMINISTRATOR', 'Administration', '—'],
  ['admin@energya.com', 'Development Bootstrap Administrator', 'SYSTEM_ADMINISTRATOR', 'Administration', '—'],
  ['ehab.maher@energya.com', 'Ehab Maher', 'SYSTEM_ADMINISTRATOR', 'Administration', '—'],
  ['auditor@energya.local', 'Amr Soliman', 'AUDITOR', 'Audit', '—'],
  ['costing.manager@energya.local', 'Adel Rashad', 'COSTING_MANAGER', 'Costing', '—'],
  ['costing.user@energya.local', 'Salma Fathy', 'COSTING_USER', 'Costing', '—'],
  ['k.salem@energya.com', 'Khaled Salem', 'COSTING_MANAGER', 'Costing', '—'],
  ['finance.manager@energya.local', 'Hassan Ibrahim', 'FINANCE_MANAGER', 'Finance', '—'],
  ['finance.user@energya.local', 'Mostafa Adel', 'FINANCE_USER', 'Finance', '—'],
  ['reports.viewer@energya.local', 'Nourhan Hassan', 'REPORT_VIEWER', 'Management', '—'],
  ['n.nabil@energya.com', 'Nader Nabil', 'PROCUREMENT_MANAGER', 'Procurement', '—'],
  ['procurement.manager@energya.local', 'Omar Khalil', 'PROCUREMENT_MANAGER', 'Procurement', '—'],
  ['procurement.user@energya.local', 'Yara Nabil', 'PROCUREMENT_USER', 'Procurement', '—'],
  ['m.ahmed@energya.com', 'Mohamed Ahmed', 'SALES_MANAGER', 'Sales', '—'],
  ['sales.manager@energya.local', 'Rania Sobhy', 'SALES_MANAGER', 'Sales', '—'],
  ['sales.rep@energya.local', 'Dalia Fouad', 'SALES_REPRESENTATIVE', 'Sales', '—'],
  ['sales@energya.com', 'Eng. Mohamed Ahmed', 'SALES_MANAGER', 'Sales', '—'],
  ['technical@energya.com', 'Eng. Tarek Hasan', 'TECHNICAL_OFFICE_ENGINEER', 'Technical Office', '—'],
  ['to.engineer@energya.local', 'Karim El-Sayed', 'TECHNICAL_OFFICE_ENGINEER', 'Technical Office', 'ENGINEER @ Technical Office Design Team'],
  ['to.manager@energya.local', 'Hany Gamal', 'TECHNICAL_OFFICE_MANAGER', 'Technical Office', 'MANAGER @ Technical Office Design Team'],
  ['customer.std@energya.local', 'Hossam El-Din', 'CUSTOMER_USER', 'External Customer', '—'],
  ['customer.vip@energya.local', 'Eland', 'CUSTOMER_USER', 'External Customer', '—'],
  ['david.smith@elandcables.com', 'Eng. David Smith', 'CUSTOMER_USER', 'External Customer', '—'],
  ['standard.test@energya.local', 'Wael Mansour', 'CUSTOMER_USER', 'External Customer', '—'],
];
const ADDED_IN_ROUND_12: Row[] = [
  ['to.local.supervisor@energya.local', 'Amira Kamal', 'TECHNICAL_OFFICE_ENGINEER', 'Technical Office', 'SUPERVISOR @ Technical Office: Local [LOCAL]'],
];
// R13-3: the two Section Heads (Technical Office manager role), created once and never changed.
const ADDED_IN_R13_3: Row[] = [
  ['to.musab@energya.local', 'Musab', 'TECHNICAL_OFFICE_MANAGER', 'Technical Office', 'MANAGER @ Technical Office: Local [LOCAL]'],
  ['to.aya@energya.local', 'Aya', 'TECHNICAL_OFFICE_MANAGER', 'Technical Office', 'MANAGER @ Technical Office: Local [LOCAL]'],
];
// 27 December: a manager, a section head and two staff in every department (Sales and Technical Office per region).
const ADDED_27_DEC: Row[] = [
  ['sales.local.head@energya.local', 'Rania Fouad', 'SALES_REPRESENTATIVE', 'Sales', 'SUPERVISOR @ Sales: Local [LOCAL]'],
  ['sales.europe.head@energya.local', 'Karim Adel', 'SALES_REPRESENTATIVE', 'Sales', 'SUPERVISOR @ Sales: Export Europe [EXPORT_EUROPE]'],
  ['sales.africa.head@energya.local', 'Dalia Nabil', 'SALES_REPRESENTATIVE', 'Sales', 'SUPERVISOR @ Sales: Export Africa [EXPORT_AFRICA]'],
  ['to.europe.manager@energya.local', 'Ghada Salem', 'TECHNICAL_OFFICE_MANAGER', 'Technical Office', 'MANAGER @ Technical Office: Export Europe [EXPORT_EUROPE]'],
  ['to.africa.manager@energya.local', 'Tarek Helmy', 'TECHNICAL_OFFICE_MANAGER', 'Technical Office', 'MANAGER @ Technical Office: Export Africa [EXPORT_AFRICA]'],
  ['to.europe.head@energya.local', 'Sameh Roushdy', 'TECHNICAL_OFFICE_ENGINEER', 'Technical Office', 'SUPERVISOR @ Technical Office: Export Europe [EXPORT_EUROPE]'],
  ['to.africa.head@energya.local', 'Nermin Shaker', 'TECHNICAL_OFFICE_ENGINEER', 'Technical Office', 'SUPERVISOR @ Technical Office: Export Africa [EXPORT_AFRICA]'],
  ['costing.flow.head@energya.local', 'Hany Lotfy', 'COSTING_USER', 'Costing', 'SUPERVISOR @ Costing'],
  ['costing.flow.2@energya.local', 'Yara Sobhy', 'COSTING_USER', 'Costing', 'ENGINEER @ Costing'],
  ['procurement.flow.head@energya.local', 'Magdy Anwar', 'PROCUREMENT_USER', 'Procurement', 'SUPERVISOR @ Procurement'],
  ['procurement.flow.2@energya.local', 'Salma Tarek', 'PROCUREMENT_USER', 'Procurement', 'ENGINEER @ Procurement'],
  ['planning.flow.manager@energya.local', 'Ashraf Galal', 'PLANNING_USER', 'Planning', 'MANAGER @ Planning'],
  ['planning.flow.head@energya.local', 'Rasha Emad', 'PLANNING_USER', 'Planning', 'SUPERVISOR @ Planning'],
  ['planning.flow.2@energya.local', 'Menna Ashraf', 'PLANNING_USER', 'Planning', 'ENGINEER @ Planning'],
  ['finance.flow.manager@energya.local', 'Osama Kamel', 'FINANCE_MANAGER', 'Finance', 'MANAGER @ Finance'],
  ['finance.flow.head@energya.local', 'Noha Sami', 'FINANCE_USER', 'Finance', 'SUPERVISOR @ Finance'],
  ['finance.flow.1@energya.local', 'Amr Diab Fawzy', 'FINANCE_USER', 'Finance', 'ENGINEER @ Finance'],
  ['finance.flow.2@energya.local', 'Shaimaa Hassan', 'FINANCE_USER', 'Finance', 'ENGINEER @ Finance'],
];
const EXPECTED = [...USER_LIST, ...ADDED_IN_ROUND_12, ...ADDED_IN_R13_3, ...ADDED_27_DEC];

const teamByCode = new Map(FLOW_TEAMS.map((t) => [t.code, t]));
function seeded(): Row[] {
  const flow = FLOW_ACCOUNTS.map((a): Row => [
    a.email,
    a.fullName,
    a.role,
    a.department,
    a.teams
      .map((m) => {
        const team = teamByCode.get(m.code)!;
        return `${m.position} @ ${team.name}${team.marketRegion ? ` [${team.marketRegion}]` : ''}`;
      })
      .sort()
      .join(' | '),
  ]);
  const roles = TEST_ACCOUNTS.map((a): Row => [a.email, a.fullName, a.role, a.department, a.toPosition ? `${a.toPosition} @ Technical Office Design Team` : '—']);
  const personas = DEV_PERSONA_ACCOUNTS.map((p): Row => {
    const profile = devPersonaProfile(p.email);
    return [p.email, profile?.fullName ?? '', p.role, profile?.department ?? '', '—'];
  });
  return [...flow, ...roles, ...personas];
}
const byEmail = (rows: Row[]) => new Map(rows.map((r) => [r[0], r]));

describe('test accounts: the seed matches the account list', () => {
  it('the list has 45 accounts plus the ones added later, all distinct', () => {
    assert.equal(USER_LIST.length, 45);
    assert.equal(new Set(EXPECTED.map((r) => r[0])).size, EXPECTED.length);
  });

  it('every listed account is seeded with the same name, role, department and teams, and nothing else is', () => {
    const got = byEmail(seeded());
    for (const row of EXPECTED) assert.deepEqual(got.get(row[0]), row, row[0]);
    assert.deepEqual([...got.keys()].sort(), EXPECTED.map((r) => r[0]).sort());
  });

  it('every role of the role catalog is covered by an account that signs in with TEST_ACCOUNTS_PASSWORD', () => {
    const withTestPassword = new Set([...FLOW_ACCOUNTS.map((a) => a.role), ...TEST_ACCOUNTS.map((a) => a.role)]);
    assert.ok(INITIAL_ROLES.length > 0);
    for (const role of INITIAL_ROLES) assert.ok(withTestPassword.has(role.code), role.code);
    const catalog = new Set(INITIAL_ROLES.map((r) => r.code));
    for (const role of withTestPassword) assert.ok(catalog.has(role), `${role} is not in the role catalog`);
    assert.ok(TEST_ACCOUNTS.some((a) => a.customerCode === 'C-ELAND'), 'an Eland (VIP) customer');
    assert.ok(TEST_ACCOUNTS.some((a) => a.customerCode === 'C-TEST-STD'), 'a standard customer');
  });

  it('the e2e button test signs in with exactly the TEST_ACCOUNTS_PASSWORD accounts', () => {
    const expected = [...FLOW_ACCOUNTS, ...TEST_ACCOUNTS].map((a) => `${a.username} ${a.role}`).sort();
    const e2e = E2E_ACCOUNTS.map((a) => `${a.username} ${a.role}`).sort();
    assert.deepEqual(e2e, expected);
  });
});

describe('test accounts: personas the seed may touch', () => {
  it('users the development or demo seed created', () => {
    assert.equal(isDevSeededUser({ id: 'dev-admin-1', createdBy: 'dev-seed' }), true);
    assert.equal(isDevSeededUser({ id: 'demo-sales-1', createdBy: 'demo-seed' }), true);
    assert.equal(isDevSeededUser({ id: 'cuid123', createdBy: 'dev-seed' }), true);
    assert.equal(isDevSeededUser({ id: 'cuid456', createdBy: 'demo-seed' }), true);
    assert.equal(isDevSeededUser({ id: 'dev-cust-standard-test', createdBy: null }), true);
    assert.equal(isDevSeededUser({ id: 'demo-cust-eland', createdBy: null }), true);
  });

  it('never the production administrator or a real account with a persona email', () => {
    assert.equal(isDevSeededUser({ id: 'prod-admin-1', createdBy: 'prod-seed' }), false);
    assert.equal(isDevSeededUser({ id: 'clx0realuser', createdBy: 'admin@energya.com' }), false);
    assert.equal(isDevSeededUser({ id: 'clx0realuser', createdBy: null }), false);
    assert.equal(isDevSeededUser({ id: 'developer-1', createdBy: 'test-accounts-seed' }), false);
  });

  it('every persona has a profile, and other emails have none', () => {
    for (const p of DEV_PERSONA_ACCOUNTS) assert.ok(devPersonaProfile(p.email.toUpperCase()), p.email);
    assert.equal(devPersonaProfile('admin.test@energya.local'), null);
  });
});
