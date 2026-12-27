// Every account the e2e button test signs in with TEST_ACCOUNTS_PASSWORD: the Quotation Flow accounts
// (src/server/quotationFlowAccounts.ts) and the role test accounts (src/server/testAccounts.ts), created by
// `npm run seed:test-accounts` (or seedRoleAccounts.mts on the e2e database). Kept equal to those lists by
// src/server/testAccountsCatalog.test.ts. The Eland demo persona eland.cables has its own password (eland.mjs).
export const E2E_ACCOUNTS = [
  { username: 'sales.local.manager', role: 'SALES_MANAGER' },
  { username: 'sales.local.1', role: 'SALES_REPRESENTATIVE' },
  { username: 'sales.local.2', role: 'SALES_REPRESENTATIVE' },
  { username: 'sales.europe.manager', role: 'SALES_MANAGER' },
  { username: 'sales.europe.1', role: 'SALES_REPRESENTATIVE' },
  { username: 'sales.europe.2', role: 'SALES_REPRESENTATIVE' },
  { username: 'sales.africa.manager', role: 'SALES_MANAGER' },
  { username: 'sales.africa.1', role: 'SALES_REPRESENTATIVE' },
  { username: 'sales.africa.2', role: 'SALES_REPRESENTATIVE' },
  { username: 'to.mohamed.abdelsattar', role: 'TECHNICAL_OFFICE_MANAGER' },
  { username: 'to.musab', role: 'TECHNICAL_OFFICE_MANAGER' },
  { username: 'to.aya', role: 'TECHNICAL_OFFICE_MANAGER' },
  { username: 'to.local.1', role: 'TECHNICAL_OFFICE_ENGINEER' },
  { username: 'to.local.2', role: 'TECHNICAL_OFFICE_ENGINEER' },
  { username: 'to.local.supervisor', role: 'TECHNICAL_OFFICE_ENGINEER' },

  { username: 'sales.local.head', role: 'SALES_REPRESENTATIVE' },

  { username: 'sales.europe.head', role: 'SALES_REPRESENTATIVE' },

  { username: 'sales.africa.head', role: 'SALES_REPRESENTATIVE' },

  { username: 'to.europe.manager', role: 'TECHNICAL_OFFICE_MANAGER' },

  { username: 'to.africa.manager', role: 'TECHNICAL_OFFICE_MANAGER' },

  { username: 'to.europe.head', role: 'TECHNICAL_OFFICE_ENGINEER' },

  { username: 'to.africa.head', role: 'TECHNICAL_OFFICE_ENGINEER' },

  { username: 'costing.flow.head', role: 'COSTING_USER' },

  { username: 'costing.flow.2', role: 'COSTING_USER' },

  { username: 'procurement.flow.head', role: 'PROCUREMENT_USER' },

  { username: 'procurement.flow.2', role: 'PROCUREMENT_USER' },

  { username: 'planning.flow.manager', role: 'PLANNING_USER' },

  { username: 'planning.flow.head', role: 'PLANNING_USER' },

  { username: 'planning.flow.2', role: 'PLANNING_USER' },

  { username: 'finance.flow.manager', role: 'FINANCE_MANAGER' },

  { username: 'finance.flow.head', role: 'FINANCE_USER' },

  { username: 'finance.flow.1', role: 'FINANCE_USER' },

  { username: 'finance.flow.2', role: 'FINANCE_USER' },
  { username: 'to.europe.1', role: 'TECHNICAL_OFFICE_ENGINEER' },
  { username: 'to.europe.2', role: 'TECHNICAL_OFFICE_ENGINEER' },
  { username: 'to.africa.1', role: 'TECHNICAL_OFFICE_ENGINEER' },
  { username: 'to.africa.2', role: 'TECHNICAL_OFFICE_ENGINEER' },
  { username: 'costing.flow.manager', role: 'COSTING_MANAGER' },
  { username: 'costing.flow.1', role: 'COSTING_USER' },
  { username: 'procurement.flow.manager', role: 'PROCUREMENT_MANAGER' },
  { username: 'procurement.flow.1', role: 'PROCUREMENT_USER' },
  { username: 'planning.flow.1', role: 'PLANNING_USER' },
  { username: 'admin.test', role: 'SYSTEM_ADMINISTRATOR' },
  { username: 'sales.rep', role: 'SALES_REPRESENTATIVE' },
  { username: 'sales.manager', role: 'SALES_MANAGER' },
  { username: 'to.engineer', role: 'TECHNICAL_OFFICE_ENGINEER' },
  { username: 'to.manager', role: 'TECHNICAL_OFFICE_MANAGER' },
  { username: 'costing.user', role: 'COSTING_USER' },
  { username: 'costing.manager', role: 'COSTING_MANAGER' },
  { username: 'procurement.user', role: 'PROCUREMENT_USER' },
  { username: 'procurement.manager', role: 'PROCUREMENT_MANAGER' },
  { username: 'finance.user', role: 'FINANCE_USER' },
  { username: 'finance.manager', role: 'FINANCE_MANAGER' },
  { username: 'reports.viewer', role: 'REPORT_VIEWER' },
  { username: 'auditor', role: 'AUDITOR' },
  { username: 'customer.vip', role: 'CUSTOMER_USER' },
  { username: 'customer.std', role: 'CUSTOMER_USER' },
];
