/**
 * What the server works out itself when a person binds a cable (R13-9). The browser shows candidates and their numbers, but it only
 * sends WHICH cable was chosen (source and id); the server loads that cable with the quotation's own visibility and approval rules
 * and works the match out again. A number or an outcome sent by the browser is never stored.
 */
import { issue } from '../../platform/errors/domainError';
import { getPrisma } from '../db';
import { cableVisibilityWhere } from '../../domain/cableVisibility';
import { isQuotableCableApproval } from '../../domain/cableLibrary/lineNewCable';
import { evaluateCandidate, type CableCandidateView, type CableItemInput } from '../../domain/cableLibrary/cableCandidates';
import type { CableParams } from '../../domain/cableLibrary/cableParameters';
import { CABLE_SOURCE_LABEL, type CableLibrarySourceKind, type LibraryCable } from '../../domain/cableLibrary/cableRematch';
import type { Prisma } from '@prisma/client';
import { findLibraryCable, type CableLibraryContext } from './cableLibraryRepository';

/** Why a Cable Master cable cannot be bound, in words (another customer's cable answers like a number that does not exist). */
async function unusableCableReason(id: string, ctx: CableLibraryContext): Promise<string> {
  const prisma = getPrisma();
  const visibility = cableVisibilityWhere(ctx.customerMasterIds ?? []);
  const known = prisma
    ? await prisma.cableMaster.findFirst({
        where: { AND: [{ materialNumber: id }, ...(visibility ? [visibility as Prisma.CableMasterWhereInput] : [])] },
        select: { approvalStatus: true, status: true },
      })
    : null;
  if (known && known.status !== 'ACTIVE') return `Cable ${id} is not active in the Cable Master, so it cannot be used on a quotation.`;
  if (known && !isQuotableCableApproval(known.approvalStatus)) {
    return `Cable ${id} is ${known.approvalStatus === 'REJECTED' ? 'rejected' : 'not approved yet'} in the Cable Master, so it cannot be used on a quotation.`;
  }
  return 'That cable is no longer in the library. Rematch again.';
}

export interface RecomputedMatch {
  cable: LibraryCable;
  view: CableCandidateView;
}

/**
 * The chosen cable, looked up with the quotation's rules (ACTIVE, approved, shared or the customer's own: `ctx` must carry
 * `approvedCableMasterOnly` and the customer), and its match to the item worked out from the server's own data.
 * Refuses a cable that is not usable, saying why.
 */
export async function recomputeCableMatch(
  chosen: { source: unknown; id: unknown },
  item: CableItemInput,
  ctx: CableLibraryContext,
  params?: CableParams | null
): Promise<RecomputedMatch> {
  const source = String(chosen.source || '') as CableLibrarySourceKind;
  const id = String(chosen.id || '');
  if (!CABLE_SOURCE_LABEL[source] || !id) throw issue('VALIDATION_FAILED', 'Choose a cable from the proposals.');
  if (!ctx.approvedCableMasterOnly) throw issue('VALIDATION_FAILED', 'A match is only bound with the approval rule on.');
  const cable = await findLibraryCable(source, id, ctx);
  if (!cable) throw issue(source === 'CABLE_MASTER' ? 'VALIDATION_FAILED' : 'NOT_FOUND', source === 'CABLE_MASTER' ? await unusableCableReason(id, ctx) : 'That cable is no longer in the library. Rematch again.');
  return { cable, view: evaluateCandidate(item, cable, params) };
}
