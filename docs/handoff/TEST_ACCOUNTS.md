# Test accounts

Every account below is created by one command, with the name, role, department and teams shown:

```
TEST_ACCOUNTS_PASSWORD='<your password>' npm run seed:test-accounts
```

(`scripts/seedAllTestAccounts.ts`; idempotent). Passwords are never in the repo: the column says which environment
variable each one comes from (set in the shell only). The development personas are created by the app's development
seed, so only outside production, and only when their variable is set (no password is kept in the code since the S1
cleanup; the seed prints one line naming a missing variable); an existing persona keeps its password. `src/server/testAccountsCatalog.test.ts` checks that the seed matches this list.

Safety: the seed refuses when `NODE_ENV=production`, and on any database whose name does not end in `_dev`, `_test`
or `_e2e` (energya_dev, eland_test, eland_e2e) unless `SEED_TEST_ACCOUNTS=1` (or `true`) is set. It renames a persona and gives
it its role only when the development seed is allowed and only if the development or demo seed created that user;
a production or real account with the same email is left as it is.

Kinds: **Quotation Flow** (`src/server/quotationFlowAccounts.ts`, teams by region), **Role test**
(`src/server/testAccounts.ts`, one per role, also run by the Docker entrypoint with `SEED_TEST_ACCOUNTS=1`),
**Development persona** (`src/server/identityService.ts` development seed; listed in
`src/server/devPersonaAccounts.ts` with the names and departments of `scripts/backfillOrgHierarchy.ts`).

Added in round 12 (not in the Dec 19 list): `to.local.supervisor@energya.local`, a Technical Office team supervisor,
so the supervisor scope (my team's requests, KPI, engineering mapping approval, delegation) has an account. There is
no Planning manager role in the app, so no Planning manager account.

| Name | Email | Role | Department | Team | Kind | Password |
|---|---|---|---|---|---|---|
| Dina Maher | costing.flow.1@energya.local | COSTING_USER | Costing | ENGINEER @ Costing | Quotation Flow | TEST_ACCOUNTS_PASSWORD |
| Ayman Shawky | costing.flow.manager@energya.local | COSTING_MANAGER | Costing | MANAGER @ Costing | Quotation Flow | TEST_ACCOUNTS_PASSWORD |
| Islam Fathy | planning.flow.1@energya.local | PLANNING_USER | Planning | ENGINEER @ Planning | Quotation Flow | TEST_ACCOUNTS_PASSWORD |
| Laila Hamdy | procurement.flow.1@energya.local | PROCUREMENT_USER | Procurement | ENGINEER @ Procurement | Quotation Flow | TEST_ACCOUNTS_PASSWORD |
| Sherif Badr | procurement.flow.manager@energya.local | PROCUREMENT_MANAGER | Procurement | MANAGER @ Procurement | Quotation Flow | TEST_ACCOUNTS_PASSWORD |
| Sara Galal | sales.africa.1@energya.local | SALES_REPRESENTATIVE | Sales | ENGINEER @ Sales: Export Africa [EXPORT_AFRICA] | Quotation Flow | TEST_ACCOUNTS_PASSWORD |
| Mahmoud Zaki | sales.africa.2@energya.local | SALES_REPRESENTATIVE | Sales | ENGINEER @ Sales: Export Africa [EXPORT_AFRICA] | Quotation Flow | TEST_ACCOUNTS_PASSWORD |
| Wael Tawfik | sales.africa.manager@energya.local | SALES_MANAGER | Sales | MANAGER @ Sales: Export Africa [EXPORT_AFRICA] | Quotation Flow | TEST_ACCOUNTS_PASSWORD |
| Khaled Mansour | sales.europe.1@energya.local | SALES_REPRESENTATIVE | Sales | ENGINEER @ Sales: Export Europe [EXPORT_EUROPE] | Quotation Flow | TEST_ACCOUNTS_PASSWORD |
| Heba Lotfy | sales.europe.2@energya.local | SALES_REPRESENTATIVE | Sales | ENGINEER @ Sales: Export Europe [EXPORT_EUROPE] | Quotation Flow | TEST_ACCOUNTS_PASSWORD |
| Nadia Wagdy | sales.europe.manager@energya.local | SALES_MANAGER | Sales | MANAGER @ Sales: Export Europe [EXPORT_EUROPE] | Quotation Flow | TEST_ACCOUNTS_PASSWORD |
| Mai Ezzat | sales.local.1@energya.local | SALES_REPRESENTATIVE | Sales | ENGINEER @ Sales: Local [LOCAL] | Quotation Flow | TEST_ACCOUNTS_PASSWORD |
| Ahmed Samir | sales.local.2@energya.local | SALES_REPRESENTATIVE | Sales | ENGINEER @ Sales: Local [LOCAL] | Quotation Flow | TEST_ACCOUNTS_PASSWORD |
| Tamer Hosny Abdallah | sales.local.manager@energya.local | SALES_MANAGER | Sales | MANAGER @ Sales: Local [LOCAL] | Quotation Flow | TEST_ACCOUNTS_PASSWORD |
| Hesham Saber | to.africa.1@energya.local | TECHNICAL_OFFICE_ENGINEER | Technical Office | ENGINEER @ Technical Office: Export Africa [EXPORT_AFRICA] | Quotation Flow | TEST_ACCOUNTS_PASSWORD |
| Reem Atef | to.africa.2@energya.local | TECHNICAL_OFFICE_ENGINEER | Technical Office | ENGINEER @ Technical Office: Export Africa [EXPORT_AFRICA] | Quotation Flow | TEST_ACCOUNTS_PASSWORD |
| Youssef Abdelaziz | to.europe.1@energya.local | TECHNICAL_OFFICE_ENGINEER | Technical Office | ENGINEER @ Technical Office: Export Europe [EXPORT_EUROPE] | Quotation Flow | TEST_ACCOUNTS_PASSWORD |
| Nouran Essam | to.europe.2@energya.local | TECHNICAL_OFFICE_ENGINEER | Technical Office | ENGINEER @ Technical Office: Export Europe [EXPORT_EUROPE] | Quotation Flow | TEST_ACCOUNTS_PASSWORD |
| Eslam Farouk | to.local.1@energya.local | TECHNICAL_OFFICE_ENGINEER | Technical Office | ENGINEER @ Technical Office: Local [LOCAL] | Quotation Flow | TEST_ACCOUNTS_PASSWORD |
| Mona Ragab | to.local.2@energya.local | TECHNICAL_OFFICE_ENGINEER | Technical Office | ENGINEER @ Technical Office: Local [LOCAL] | Quotation Flow | TEST_ACCOUNTS_PASSWORD |
| Amira Kamal | to.local.supervisor@energya.local | TECHNICAL_OFFICE_ENGINEER | Technical Office | SUPERVISOR @ Technical Office: Local [LOCAL] | Quotation Flow | TEST_ACCOUNTS_PASSWORD |
| Mohamed Abdel Sattar | to.mohamed.abdelsattar@energya.local | TECHNICAL_OFFICE_MANAGER | Technical Office | MANAGER @ Technical Office: Export Africa [EXPORT_AFRICA]; MANAGER @ Technical Office: Export Europe [EXPORT_EUROPE]; MANAGER @ Technical Office: Local [LOCAL] | Quotation Flow | TEST_ACCOUNTS_PASSWORD |
| Sherif El-Naggar | admin.test@energya.local | SYSTEM_ADMINISTRATOR | Administration | — | Role test | TEST_ACCOUNTS_PASSWORD |
| Amr Soliman | auditor@energya.local | AUDITOR | Audit | — | Role test | TEST_ACCOUNTS_PASSWORD |
| Adel Rashad | costing.manager@energya.local | COSTING_MANAGER | Costing | — | Role test | TEST_ACCOUNTS_PASSWORD |
| Salma Fathy | costing.user@energya.local | COSTING_USER | Costing | — | Role test | TEST_ACCOUNTS_PASSWORD |
| Hossam El-Din | customer.std@energya.local | CUSTOMER_USER | External Customer | — | Role test | TEST_ACCOUNTS_PASSWORD |
| Eland | customer.vip@energya.local | CUSTOMER_USER | External Customer | — | Role test | TEST_ACCOUNTS_PASSWORD |
| Hassan Ibrahim | finance.manager@energya.local | FINANCE_MANAGER | Finance | — | Role test | TEST_ACCOUNTS_PASSWORD |
| Mostafa Adel | finance.user@energya.local | FINANCE_USER | Finance | — | Role test | TEST_ACCOUNTS_PASSWORD |
| Nourhan Hassan | reports.viewer@energya.local | REPORT_VIEWER | Management | — | Role test | TEST_ACCOUNTS_PASSWORD |
| Omar Khalil | procurement.manager@energya.local | PROCUREMENT_MANAGER | Procurement | — | Role test | TEST_ACCOUNTS_PASSWORD |
| Yara Nabil | procurement.user@energya.local | PROCUREMENT_USER | Procurement | — | Role test | TEST_ACCOUNTS_PASSWORD |
| Rania Sobhy | sales.manager@energya.local | SALES_MANAGER | Sales | — | Role test | TEST_ACCOUNTS_PASSWORD |
| Dalia Fouad | sales.rep@energya.local | SALES_REPRESENTATIVE | Sales | — | Role test | TEST_ACCOUNTS_PASSWORD |
| Karim El-Sayed | to.engineer@energya.local | TECHNICAL_OFFICE_ENGINEER | Technical Office | ENGINEER @ Technical Office Design Team | Role test | TEST_ACCOUNTS_PASSWORD |
| Hany Gamal | to.manager@energya.local | TECHNICAL_OFFICE_MANAGER | Technical Office | MANAGER @ Technical Office Design Team | Role test | TEST_ACCOUNTS_PASSWORD |
| Development Bootstrap Administrator | admin@energya.com | SYSTEM_ADMINISTRATOR | Administration | — | Development persona | ADMIN_SEED_PASSWORD (created only when it is set) |
| Ehab Maher | ehab.maher@energya.com | SYSTEM_ADMINISTRATOR | Administration | — | Development persona | ADMIN_SEED_PASSWORD (created only when it is set) |
| Khaled Salem | k.salem@energya.com | COSTING_MANAGER | Costing | — | Development persona | DEMO_COSTING_PASSWORD, else TEST_ACCOUNTS_PASSWORD (created only when one is set) |
| Eng. David Smith | david.smith@elandcables.com | CUSTOMER_USER | External Customer | — | Development persona | DEMO_CUSTOMER_PASSWORD, else TEST_ACCOUNTS_PASSWORD (created only when one is set; username eland.cables) |
| Wael Mansour | standard.test@energya.local | CUSTOMER_USER | External Customer | — | Development persona | TEST_STANDARD_USER_PASSWORD (or a generated one, kept in logs/) |
| Nader Nabil | n.nabil@energya.com | PROCUREMENT_MANAGER | Procurement | — | Development persona | DEMO_PROCUREMENT_PASSWORD, else DEMO_COSTING_PASSWORD, else TEST_ACCOUNTS_PASSWORD (created only when one is set) |
| Mohamed Ahmed | m.ahmed@energya.com | SALES_MANAGER | Sales | — | Development persona | DEMO_SALES_PASSWORD, else TEST_ACCOUNTS_PASSWORD (created only when one is set) |
| Eng. Mohamed Ahmed | sales@energya.com | SALES_MANAGER | Sales | — | Development persona | DEMO_SALES_PASSWORD, else TEST_ACCOUNTS_PASSWORD (created only when one is set) |
| Eng. Tarek Hasan | technical@energya.com | TECHNICAL_OFFICE_ENGINEER | Technical Office | — | Development persona | DEMO_TECH_PASSWORD, else TEST_ACCOUNTS_PASSWORD (created only when one is set) |

## Added 27 December: a manager, a section head and two staff in every department

Sales and the Technical Office have them per region (Mohamed Abdel Sattar, Musab and Aya manage as before). A section head is the team's Supervisor.
All sign in with TEST_ACCOUNTS_PASSWORD.

| Name | Email | Role | Team and position |
|---|---|---|---|
| Rania Fouad | sales.local.head@energya.local | SALES_REPRESENTATIVE | SUPERVISOR @ Sales: Local [LOCAL] |
| Karim Adel | sales.europe.head@energya.local | SALES_REPRESENTATIVE | SUPERVISOR @ Sales: Export Europe [EXPORT_EUROPE] |
| Dalia Nabil | sales.africa.head@energya.local | SALES_REPRESENTATIVE | SUPERVISOR @ Sales: Export Africa [EXPORT_AFRICA] |
| Ghada Salem | to.europe.manager@energya.local | TECHNICAL_OFFICE_MANAGER | MANAGER @ Technical Office: Export Europe [EXPORT_EUROPE] |
| Tarek Helmy | to.africa.manager@energya.local | TECHNICAL_OFFICE_MANAGER | MANAGER @ Technical Office: Export Africa [EXPORT_AFRICA] |
| Sameh Roushdy | to.europe.head@energya.local | TECHNICAL_OFFICE_ENGINEER | SUPERVISOR @ Technical Office: Export Europe [EXPORT_EUROPE] |
| Nermin Shaker | to.africa.head@energya.local | TECHNICAL_OFFICE_ENGINEER | SUPERVISOR @ Technical Office: Export Africa [EXPORT_AFRICA] |
| Hany Lotfy | costing.flow.head@energya.local | COSTING_USER | SUPERVISOR @ Costing |
| Yara Sobhy | costing.flow.2@energya.local | COSTING_USER | ENGINEER @ Costing |
| Magdy Anwar | procurement.flow.head@energya.local | PROCUREMENT_USER | SUPERVISOR @ Procurement |
| Salma Tarek | procurement.flow.2@energya.local | PROCUREMENT_USER | ENGINEER @ Procurement |
| Ashraf Galal | planning.flow.manager@energya.local | PLANNING_USER | MANAGER @ Planning |
| Rasha Emad | planning.flow.head@energya.local | PLANNING_USER | SUPERVISOR @ Planning |
| Menna Ashraf | planning.flow.2@energya.local | PLANNING_USER | ENGINEER @ Planning |
| Osama Kamel | finance.flow.manager@energya.local | FINANCE_MANAGER | MANAGER @ Finance |
| Noha Sami | finance.flow.head@energya.local | FINANCE_USER | SUPERVISOR @ Finance |
| Amr Diab Fawzy | finance.flow.1@energya.local | FINANCE_USER | ENGINEER @ Finance |
| Shaimaa Hassan | finance.flow.2@energya.local | FINANCE_USER | ENGINEER @ Finance |
