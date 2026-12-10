import { DomainError } from '../../platform/errors/domainError';
import { canViewTds } from '../../domain/tds/tdsAccess';
import { buildTdsSheet, type TdsCableInput, type TdsSheet } from '../../domain/tds/tdsSheetModel';

/**
 * Technical Data Sheet access + data for one cable. Product data only: the cable is mapped through an explicit
 * allow-list of engineering attributes, so no BOM, cost, price or customer field can ever reach a TDS response.
 */

export interface TdsCableRow {
  materialNumber: string;
  description: string;
  family: string | null;
  voltage: string | null;
  conductor: string | null;
  conductorSize: string | null;
  cores: string | null;
  insulation: string | null;
  screen: string | null;
  armour: string | null;
  sheath: string | null;
  sheathColour: string | null;
  standard: string | null;
  diameter: unknown;
  weight: unknown;
  approvalStatus: string | null;
  status?: string | null;
  visibilityScope?: string | null;
  ownerCustomerId?: string | null;
}

export interface TdsActor {
  id?: string;
  userType?: string;
  customerMasterIds?: string[];
}

export interface TdsCustomerScope {
  matchKeys: string[];
  masterIds: string[];
}

export interface TdsServiceDeps {
  findCable(materialNumber: string): Promise<TdsCableRow | null>;
  hasApprovedMapping(materialNumber: string): Promise<boolean>;
  resolveScope(actor: TdsActor): Promise<TdsCustomerScope>;
  materialOnCustomerInquiry(materialNumber: string, scope: TdsCustomerScope): Promise<boolean>;
}

const positive = (value: unknown): number | null => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** Explicit allow-list mapping. Add a field here only if it is product data. */
export function tdsCableInputFromRow(row: TdsCableRow, approvalStatus: string | null): TdsCableInput {
  return {
    materialNumber: row.materialNumber,
    description: row.description,
    family: row.family,
    voltage: row.voltage,
    conductor: row.conductor,
    conductorSize: row.conductorSize,
    cores: row.cores,
    insulation: row.insulation,
    screen: row.screen,
    armour: row.armour,
    sheath: row.sheath,
    sheathColour: row.sheathColour,
    standard: row.standard,
    diameterMm: positive(row.diameter),
    weightKgKm: positive(row.weight),
    approvalStatus,
  };
}

/** Loads the cable for the actor. 404 when the cable does not exist, 403 when the actor may not open it. */
export async function loadTdsCableInputForActor(
  actor: TdsActor,
  materialNumber: string,
  deps: TdsServiceDeps
): Promise<TdsCableInput> {
  const wanted = materialNumber.trim();
  const row = wanted ? await deps.findCable(wanted) : null;
  if (!row) throw new DomainError('NOT_FOUND', 'Cable not found.');

  const isCustomer = actor.userType === 'customer';
  let customerMasterIds: string[] | null = null;
  let onOwnInquiryLine = false;
  if (isCustomer) {
    const scope = await deps.resolveScope(actor);
    customerMasterIds = scope.masterIds;
    onOwnInquiryLine = await deps.materialOnCustomerInquiry(row.materialNumber, scope);
  }
  if (canViewTds({ cable: row, customerMasterIds, onOwnInquiryLine }) === 'FORBIDDEN') {
    throw new DomainError('UNAUTHORIZED', 'You do not have access to this Technical Data Sheet.');
  }

  const approvedMapping = row.approvalStatus === 'APPROVED' || row.approvalStatus === 'APPROVED_MAPPING'
    ? false
    : await deps.hasApprovedMapping(row.materialNumber);
  const approvalStatus = approvedMapping ? 'APPROVED_MAPPING' : row.approvalStatus;
  return tdsCableInputFromRow(row, approvalStatus);
}

export async function loadTdsSheetForActor(actor: TdsActor, materialNumber: string, deps: TdsServiceDeps): Promise<TdsSheet> {
  return buildTdsSheet(await loadTdsCableInputForActor(actor, materialNumber, deps));
}
