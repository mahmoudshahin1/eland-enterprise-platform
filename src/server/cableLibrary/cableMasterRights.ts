/** Who adds cables to the Cable Master: Technical Office managers and Section Heads. One rule for the import and for a cable built on a quotation. */
import type { RequestActor } from '../auth';
import { cableImportDecisionGate } from '../../domain/cableLibrary/cableImport';

export const mayAddCablesToMaster = (actor: RequestActor): boolean =>
  cableImportDecisionGate({ roleCodes: [...(actor.roles ?? []), ...(actor.role ? [actor.role] : [])], isSectionHead: actor.technicalOfficeSectionHead }).allowed;
