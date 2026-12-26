/**
 * Who adds cables to the Cable Master: Technical Office managers, and Section Heads for the cables of their own team. One rule for every door a
 * cable comes through: the cable import, an upload on a quotation, a cable built on a line.
 */
import type { RequestActor } from '../auth';
import { cableImportDecisionGate, type ImportDecisionGate } from '../../domain/cableLibrary/cableImport';
import { SECTION_HEAD_NEEDS_TEAM, sectionHeadCableRefusal } from '../../domain/technicalOfficeSectionHead';
import { getAdminSetting } from '../platform/settingsRegistry';
import { sectionHeadTeamOf } from '../technicalOfficeSectionHead';

export interface CableMasterRights {
  /** Whether this person decides cables at all; when not, why. */
  any: ImportDecisionGate;
  /** A manager, or an account marked Section Head (whatever the team): the people the queue's reasons are for. */
  mayDecide: boolean;
  /** Whether they decide a cable this person brought. */
  of: (broughtByUserId: string | null) => ImportDecisionGate;
  /** They may add their own upload at once. */
  own: ImportDecisionGate;
}

export async function cableMasterRightsOf(actor: RequestActor): Promise<CableMasterRights> {
  const team = await sectionHeadTeamOf(actor);
  const ownAllowed = await getAdminSetting<boolean>('cables.approverMayAddOwnUpload');
  const base = { roleCodes: [...(actor.roles ?? []), ...(actor.role ? [actor.role] : [])], isSectionHead: actor.technicalOfficeSectionHead };
  const of = (broughtByUserId: string | null) =>
    cableImportDecisionGate({ ...base, ownUploadBlocked: !ownAllowed && broughtByUserId === actor.id, teamRefusal: team === undefined ? null : sectionHeadCableRefusal(team, broughtByUserId) });
  return { mayDecide: cableImportDecisionGate(base).allowed, any: cableImportDecisionGate({ ...base, teamRefusal: team === null ? SECTION_HEAD_NEEDS_TEAM : null }), of, own: of(actor.id ?? null) };
}
