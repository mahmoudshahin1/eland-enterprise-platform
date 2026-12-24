-- Replace timestamp/random fallbacks with auditable, concurrency-safe sequences.
INSERT INTO "NumberSequence" ("id", "code", "name", "prefix", "format", "nextSerial", "active", "resetPolicy", "periodTimeZone", "moduleId", "description", "updatedAt")
VALUES
  (md5('sequence:COMMERCIAL_COMMITMENT'), 'COMMERCIAL_COMMITMENT', 'Commercial commitment', 'CMT', '{PREFIX}{YY}-{#####}', 1, true, 'YEARLY', 'Africa/Cairo', 'QUOTE_TO_CASH', 'Server-generated commercial commitment numbers.', NOW()),
  (md5('sequence:SALES_AGREEMENT'), 'SALES_AGREEMENT', 'Sales agreement', 'SA', '{PREFIX}{YY}-{#####}', 1, true, 'YEARLY', 'Africa/Cairo', 'QUOTE_TO_CASH', 'Server-generated sales agreement numbers.', NOW()),
  (md5('sequence:AGREEMENT_RELEASE'), 'AGREEMENT_RELEASE', 'Agreement release', 'REL', '{PREFIX}{YY}-{#####}', 1, true, 'YEARLY', 'Africa/Cairo', 'QUOTE_TO_CASH', 'Server-generated agreement release numbers.', NOW()),
  (md5('sequence:COSTING_CALCULATION'), 'COSTING_CALCULATION', 'Costing calculation', 'CC', '{PREFIX}{YY}-{######}', 1, true, 'YEARLY', 'Africa/Cairo', 'COSTING', 'Server-generated costing calculation numbers.', NOW()),
  (md5('sequence:COSTING_RUN'), 'COSTING_RUN', 'Costing run', 'CR', '{PREFIX}{YY}-{######}', 1, true, 'YEARLY', 'Africa/Cairo', 'COSTING', 'Server-generated costing run numbers.', NOW()),
  (md5('sequence:PRICING_RULE'), 'PRICING_RULE', 'Commercial pricing rule', 'PR-RULE', '{PREFIX}-{YYYY}-{#####}', 1, true, 'NEVER', 'Africa/Cairo', 'PRICING', 'Server-generated pricing rule revision numbers.', NOW())
ON CONFLICT ("code") DO NOTHING;
