/**
 * One-off, idempotent (item 6): renumbers Sales quotations still numbered INQ… to QUO…, with every version,
 * and rewrites the places that name the old number. Eland / VIP customer inquiries are not touched.
 * Old numbers stay findable (search and old links). Running it again changes nothing.
 *
 * Usage:
 *   npx tsx scripts/renumberSalesQuotations.ts --dry-run
 *   npx tsx scripts/renumberSalesQuotations.ts
 *
 * Also runs at deploy start, before the web server starts (scripts/deployStartup.mjs, unless
 * APPLY_SALES_QUOTATION_RENUMBER=0). In a rolling deploy, run it once more after every old instance has
 * stopped (or let the next deploy do it): quotations or versions an old instance numbered INQ… meanwhile
 * are renumbered then.
 *
 * Intentionally kept (not renumbered):
 * - Technical Office request numbers made from the inquiry number, TCR-INQ…-L<n>
 *   (v2InquiryConfigurationRepository): a request's own number, already used in mails and links.
 * - CRM opportunity names "Inquiry INQ…" (crmModuleRoutes): the opportunity's name, editable by people.
 */
import dotenv from 'dotenv';
import { renumberSalesQuotations } from '../src/server/salesQuotationRenumber';
import { disconnectPrisma } from '../src/server/db';

dotenv.config();

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const report = await renumberSalesQuotations({ dryRun });
  console.log(
    JSON.stringify({
      label: 'SALES_QUOTATION_RENUMBER',
      dryRun,
      families: report.families,
      renumbered: report.renumbered.length,
      keptSerial: report.renumbered.filter((r) => r.keptSerial).length,
      lateVersions: report.lateVersions.length,
      skipped: report.skipped.length,
      keptOldStoredNumber: report.keptOldStoredNumber.length,
      ambiguousOldNumbers: report.ambiguousOldNumbers.length,
      references: report.references,
      timingsMs: report.timingsMs,
    })
  );
  for (const row of report.renumbered.slice(0, 50)) console.log(`  ${row.from} -> ${row.to} (${row.versions} version${row.versions === 1 ? '' : 's'})`);
  if (report.renumbered.length > 50) console.log(`  … and ${report.renumbered.length - 50} more`);
  for (const row of report.lateVersions) console.log(`  later version ${row.from} -> ${row.to}`);
  for (const row of report.skipped) console.log(`  skipped ${row.number}: ${row.reason}`);
  for (const number of report.ambiguousOldNumbers) console.log(`  references to ${number} left as they are (two new numbers)`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await disconnectPrisma();
  });
