import dotenv from 'dotenv';
dotenv.config();
import { getPrisma, disconnectPrisma } from '../src/server/db';
import {
  createCommercialPricingRule,
  processPricingRuleWorkflowAction,
} from '../src/server/commercialPricingRepository';

async function seedRules() {
  const prisma = getPrisma()!;
  const actor = { id: 'admin-seed', name: 'Admin Seed', email: 'pricing@energya.com' };
  const currencies = ['USD', 'EUR', 'GBP', 'LE'];

  for (const currency of currencies) {
    const existing = await prisma.commercialPricingRule.findFirst({
      where: {
        scope: 'GLOBAL',
        currency,
        workflowStatus: 'APPROVED',
      },
    });

    if (existing) {
      console.log(`Global rule for ${currency} already exists (${existing.ruleCode})`);
      continue;
    }

    console.log(`Creating global pricing rule for ${currency}...`);
    const rule = await createCommercialPricingRule(
      {
        ruleName: `Standard Global Margin ${currency}`,
        scope: 'GLOBAL',
        ruleType: 'GROSS_MARGIN',
        percentageValue: 15.0,
        currency,
        priority: 100,
        effectiveFrom: new Date('2024-01-01'),
        comment: 'Default commercial pricing rule seeded for automated quotation generation',
      },
      actor
    );

    await processPricingRuleWorkflowAction(rule.id, 'SUBMIT', { comment: 'Seed submission' }, actor);
    await processPricingRuleWorkflowAction(rule.id, 'APPROVE', { comment: 'Seed approval' }, actor);
    console.log(`Approved global pricing rule for ${currency}: ${rule.ruleCode}`);
  }

  const allApproved = await prisma.commercialPricingRule.findMany({
    where: { workflowStatus: 'APPROVED' },
    select: { id: true, ruleCode: true, scope: true, currency: true, percentageValue: true, workflowStatus: true },
  });
  console.log('Approved pricing rules:', allApproved);
}

seedRules().finally(disconnectPrisma);
