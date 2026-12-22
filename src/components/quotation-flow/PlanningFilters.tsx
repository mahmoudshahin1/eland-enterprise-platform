import React from 'react';

export interface PlanningFilterValue {
  status: string;
  owningDepartment: '' | 'SALES' | 'TECHNICAL_OFFICE' | 'PROCUREMENT' | 'COSTING';
  hasSalesOrder: '' | 'yes' | 'no';
}
export const EMPTY_PLANNING_FILTER: PlanningFilterValue = { status: '', owningDepartment: '', hasSalesOrder: '' };

const STATUS: Array<[string, string]> = [
  ['IN_BOX', 'In the box'],
  ['IN_PROGRESS', 'In progress'],
  ['ON_HOLD', 'On hold'],
  ['AT_PROCUREMENT', 'At Procurement'],
  ['RETURNED_TO_SALES', 'Returned to Sales'],
  ['RELEASED', 'Released'],
  ['REJECTED', 'Rejected'],
];

/** Planning's list filters (R13-4): status, owning department and whether a Sales Order exists. Region and search come from the shared filters. */
export const PlanningFilters: React.FC<{ value: PlanningFilterValue; onChange: (next: PlanningFilterValue) => void }> = ({ value, onChange }) => (
  <div className="flex flex-wrap items-center gap-2 text-[12px]" data-testid="planning-filters">
    <label className="flex items-center gap-1">
      Status
      <select className="border border-[#ccdcec] bg-white px-1.5 py-1" value={value.status} onChange={(e) => onChange({ ...value, status: e.target.value })} aria-label="Status" data-testid="planning-filter-status">
        <option value="">All</option>
        {STATUS.map(([code, label]) => (
          <option key={code} value={code}>
            {label}
          </option>
        ))}
      </select>
    </label>
    <label className="flex items-center gap-1">
      Owning department
      <select
        className="border border-[#ccdcec] bg-white px-1.5 py-1"
        value={value.owningDepartment}
        onChange={(e) => onChange({ ...value, owningDepartment: e.target.value as PlanningFilterValue['owningDepartment'] })}
        aria-label="Owning department"
        data-testid="planning-filter-owner"
      >
        <option value="">All</option>
        <option value="SALES">Sales</option>
        <option value="TECHNICAL_OFFICE">Technical Office</option>
        <option value="PROCUREMENT">Procurement</option>
        <option value="COSTING">Costing</option>
      </select>
    </label>
    <label className="flex items-center gap-1">
      Sales Order
      <select
        className="border border-[#ccdcec] bg-white px-1.5 py-1"
        value={value.hasSalesOrder}
        onChange={(e) => onChange({ ...value, hasSalesOrder: e.target.value as PlanningFilterValue['hasSalesOrder'] })}
        aria-label="Has a Sales Order"
        data-testid="planning-filter-order"
      >
        <option value="">Any</option>
        <option value="yes">Has a Sales Order</option>
        <option value="no">No order yet</option>
      </select>
    </label>
  </div>
);
