-- R13-2 (D9): a per-user override of the UI_PILOT_R13 pilot switch. Additive, nullable: existing rows get no
-- override (null), so every user follows the admin-wide 'ui.pilotR13Enabled' setting (its own default is on).

ALTER TABLE "UserAccount" ADD COLUMN IF NOT EXISTS "uiPilotR13Enabled" BOOLEAN;
