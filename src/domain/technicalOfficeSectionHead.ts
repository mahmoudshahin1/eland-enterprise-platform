/**
 * A Technical Office Section Head on ordinary quotations (pure). The right has one source: the mark on the account ("TO Section Head"), read
 * from the database. It counts for the own team only: the people of the Technical Office teams the Section Head is a member of
 * (Administration, Organization). A Section Head may give a quotation to an engineer of the team, follow the team's work, and decide the
 * cables the team brought, the own ones included. Nothing else a manager does. The VIP flow has its own rules and is not decided here.
 */
import { REGION_LABEL, type QuotationMarketRegion } from './quotationFlow';

export interface SectionHeadTeam {
  teamIds: readonly string[];
  /** Everyone in the team, the Section Head included. */
  memberUserIds: readonly string[];
  /** The market regions the team serves: whose quotations in the box are the team's. */
  regions: readonly QuotationMarketRegion[];
}

export const SECTION_HEAD_NEEDS_TEAM = 'You are a Section Head without a Technical Office team. An administrator has to set your team in Administration, Organization.';

type Team = SectionHeadTeam | null;

/** Why this quotation is not the team's, or null: it is held by someone of the team, or waits in the box for the team's region. */
export function sectionHeadQuotationRefusal(team: Team, quotation: { holderUserId: string | null; marketRegion: string | null | undefined }): string | null {
  if (!team) return SECTION_HEAD_NEEDS_TEAM;
  if (quotation.holderUserId) return team.memberUserIds.includes(quotation.holderUserId) ? null : 'This quotation is with an engineer of another team.';
  if ((team.regions as readonly string[]).includes(quotation.marketRegion ?? '')) return null;
  return team.regions.length ? `This quotation is of another team: yours is ${team.regions.map((r) => REGION_LABEL[r]).join(' and ')}.` : 'Your team has no market region. An administrator has to set it.';
}

/** Why the Section Head may not give this quotation to this engineer, or null. Without an engineer: whether they may assign it at all. */
export function sectionHeadAssignRefusal(team: Team, quotation: { holderUserId: string | null; marketRegion: string | null | undefined }, targetUserId?: string | null): string | null {
  const refused = sectionHeadQuotationRefusal(team, quotation);
  if (refused || !targetUserId) return refused;
  return team!.memberUserIds.includes(targetUserId) ? null : 'Choose an engineer of your own team.';
}

/** Why the Section Head may not decide a cable this person brought, or null. */
export function sectionHeadCableRefusal(team: Team, broughtByUserId: string | null): string | null {
  if (!team) return SECTION_HEAD_NEEDS_TEAM;
  return broughtByUserId && team.memberUserIds.includes(broughtByUserId) ? null : 'An engineer of another team brought it, so the Section Head of that team or a Technical Office manager decides it.';
}
