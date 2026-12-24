import { spawn } from 'child_process';
import { readFileSync } from 'fs';

function readAppVersion() {
  try {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    return String(pkg.version || '0.0.0');
  } catch {
    return 'unknown';
  }
}

function runCommand(command, args = []) {
  return new Promise((resolve, reject) => {
    console.log(`▶ [Deploy] Running: ${command} ${args.join(' ')}`);
    const child = spawn(command, args, { stdio: 'inherit', shell: true });
    child.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`${command} failed with exit code ${code}`));
      }
    });
    child.on('error', (err) => reject(err));
  });
}

async function start() {
  const appVersion = readAppVersion();
  console.log(`🚀 [Deploy] Energya Connect v${appVersion}`);
  if (process.env.DATABASE_URL) {
    console.log('🔄 [Deploy] Applying database migrations (prisma migrate deploy)...');
    try {
      await runCommand('npx', ['prisma', 'migrate', 'deploy']);
      console.log('✅ [Deploy] Migrations applied.');
    } catch (err) {
      console.error('⚠️ [Deploy] Migration warning:', err.message);
    }

    if (process.env.APPLY_COSTING_SEED !== '0') {
      // rc6: first-boot costing data (no-op once a CostingEstimateSetting exists).
      try {
        await runCommand('node', ['docker/applyCostingSeed.cjs']);
      } catch (err) {
        console.error('⚠️ [Deploy] Costing seed warning:', err.message);
      }
    }

    if (process.env.APPLY_CABLE_CONSTRUCTION_BACKFILL !== '0') {
      // Idempotent: fills blank Cable Master construction columns from descriptions (no-op once filled).
      try {
        await runCommand('npx', ['tsx', 'scripts/backfillCableConstruction.ts']);
      } catch (err) {
        console.error('⚠️ [Deploy] Cable construction backfill warning:', err.message);
      }
    }

    if (process.env.APPLY_SALES_QUOTATION_RENUMBER !== '0') {
      // Item 6, idempotent: Sales quotations still numbered INQ… become QUO… (no-op once done).
      // Runs before this instance's web server starts. In a rolling deploy, instances of the previous release
      // may still create INQ-numbered Sales quotations (or INQ versions of renumbered ones) while and after it
      // runs; the next start picks those up (see src/server/salesQuotationRenumber.ts).
      try {
        await runCommand('npx', ['tsx', 'scripts/renumberSalesQuotations.ts']);
      } catch (err) {
        console.error('⚠️ [Deploy] Sales quotation renumber warning:', err.message);
      }
    }

    const allowDemo =
      process.env.ALLOW_DEMO_USERS === 'true' || process.env.DEMO_SEED === 'true';
    if (allowDemo) {
      console.log('👥 [Deploy] ALLOW_DEMO_USERS enabled. Seeding demo users and VIP data...');
      try {
        await runCommand('npx', ['tsx', 'scripts/seedDemoUsers.ts']);
        console.log('✅ [Deploy] Demo personas verified.');
      } catch (err) {
        console.error('⚠️ [Deploy] Demo seed warning:', err.message);
      }
    }
  } else {
    console.log('ℹ️ [Deploy] DATABASE_URL not set; skipping database migrations.');
  }

  console.log('⚡ [Deploy] Starting web server (node dist/server.cjs)...');
  const server = spawn('node', ['dist/server.cjs'], { stdio: 'inherit', shell: true });
  server.on('close', (code) => {
    process.exit(code || 0);
  });
}

start().catch((err) => {
  console.error('❌ [Deploy] Fatal startup error:', err);
  process.exit(1);
});
