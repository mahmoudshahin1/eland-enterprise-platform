/** The drums of one import: the "Drums" table and the "Cable drums" table under its cables, 50 rows a page. R13-14.6. */
import React, { useState } from 'react';
import type { CableImportBatchView, ImportCableDrumReview, ImportDrumReview } from '../../../services/cableImportApiService';
import { CableImportCableDrumReview, CableImportDrumReview } from './CableImportDrumReview';
import { QUIET_LINK, STATUS_LABEL } from './cableImportLabels';

const PER_PAGE = 50;
const HEAD = 'bg-[#eef4fa] text-left uppercase tracking-wide text-[#003d7c]';

export interface DrumSectionProps {
  b: CableImportBatchView;
  picked: ReadonlySet<string>;
  onPick: (id: string) => void;
  open: ReadonlySet<string>;
  /** Opens these rows and closes those. */
  onShow: (opened: string[], closed: string[]) => void;
  drumReviews: ReadonlyMap<string, ImportDrumReview> | null;
  listReviews: ReadonlyMap<string, ImportCableDrumReview> | null;
}

interface Row {
  id: string;
  status: string;
  decisionReason: string | null;
  cannotApprove?: string[];
}

interface TableProps<T extends Row> extends Pick<DrumSectionProps, 'picked' | 'onPick' | 'open' | 'onShow'> {
  testId: string;
  title: string;
  rows: T[];
  canDecide: boolean;
  headings: string[];
  cells: (row: T) => React.ReactNode;
  pickLabel: (row: T) => string;
  showText: [string, string];
  detail: (row: T) => React.ReactNode;
}

function DrumTable<T extends Row>({ testId, title, rows, canDecide, headings, cells, pickLabel, showText, detail, picked, onPick, open, onShow }: TableProps<T>) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(rows.length / PER_PAGE));
  const pageNo = Math.min(page, pages - 1);
  const pageRows = rows.slice(pageNo * PER_PAGE, (pageNo + 1) * PER_PAGE);
  const ids = pageRows.map((r) => r.id);
  const allOpen = ids.every((id) => open.has(id));
  const columns = headings.length + (canDecide ? 3 : 2);
  return (
    <div className="space-y-1" data-testid={testId}>
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="font-bold text-[#002f60] text-[13px]">{title}</h4>
        <button type="button" className={`text-[12px] ${QUIET_LINK}`} data-testid={`${testId}-show-all`} onClick={() => onShow(allOpen ? [] : ids, allOpen ? ids : [])}>
          {allOpen ? 'Hide all' : 'Show all'}
        </button>
        {pages > 1 && (
          <span className="flex items-center gap-2 text-[12px]">
            <button type="button" className="eq-btn3" data-testid={`${testId}-previous`} disabled={pageNo === 0} onClick={() => setPage(pageNo - 1)}>Previous</button>
            Rows {pageNo * PER_PAGE + 1}-{pageNo * PER_PAGE + pageRows.length} of {rows.length}
            <button type="button" className="eq-btn3" data-testid={`${testId}-next`} disabled={pageNo >= pages - 1} onClick={() => setPage(pageNo + 1)}>Next</button>
          </span>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-[12px]" aria-label={title}>
          <thead>
            <tr className={HEAD}>
              {canDecide && <th className="p-2">Pick</th>}
              {headings.map((h) => <th key={h} className="p-2">{h}</th>)}
              <th className="p-2">State</th>
              <th className="p-2">Details</th>
            </tr>
          </thead>
          <tbody>
            {pageRows.map((r) => (
              <React.Fragment key={r.id}>
                <tr className="border-t border-[#ccdcec] align-top" data-testid={`${testId}-row`} data-row={pickLabel(r)}>
                  {canDecide && (
                    <td className="p-2">
                      {r.status === 'PENDING_APPROVAL' && <input type="checkbox" aria-label={`Pick ${pickLabel(r)}`} checked={picked.has(r.id)} onChange={() => onPick(r.id)} />}
                    </td>
                  )}
                  {cells(r)}
                  <td className="p-2">
                    {r.cannotApprove?.length ? <div className="font-semibold text-red-700" data-testid={`${testId}-blocked`}>Cannot be approved (open the row to see why)</div> : null}
                    {STATUS_LABEL[r.status] ?? r.status}
                    {r.decisionReason && r.status === 'REJECTED' ? <div className="text-slate-500">{r.decisionReason}</div> : null}
                  </td>
                  <td className="p-2">
                    <button type="button" className={QUIET_LINK} data-testid={`${testId}-show`} aria-expanded={open.has(r.id)} onClick={() => onShow(open.has(r.id) ? [] : [r.id], open.has(r.id) ? [r.id] : [])}>
                      {open.has(r.id) ? showText[1] : showText[0]}
                    </button>
                  </td>
                </tr>
                {open.has(r.id) && (
                  <tr>
                    <td className="p-2" colSpan={columns}>{detail(r)}</td>
                  </tr>
                )}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export const CableImportDrums: React.FC<DrumSectionProps> = ({ b, drumReviews, listReviews, ...table }) => {
  const applied = (status: string, text: string) => (status === 'APPROVED_APPLIED' ? <div className="text-slate-500">{text}</div> : null);
  return (
    <>
      {b.drums?.length ? (
        <DrumTable
          {...table}
          testId="cable-import-drums"
          title="Drums"
          rows={b.drums}
          canDecide={b.canDecide}
          headings={['Row', 'Drum code', 'Is it new?', 'What changes']}
          pickLabel={(d) => d.drumCode}
          showText={['Show all fields', 'Hide fields']}
          cells={(d) => (
            <>
              <td className="p-2">{d.sheetRow}</td>
              <td className="p-2 font-semibold">{d.drumCode}</td>
              <td className="p-2">{d.isNew ? 'New drum' : 'Already a drum'}{applied(d.status, 'In the Drum Master')}</td>
              <td className="p-2">
                {d.proposedChange && Object.keys(d.proposedChange).length ? (
                  <ul className="m-0 list-disc pl-4">
                    {Object.entries(d.proposedChange).map(([field, c]) => <li key={field}>{field}: {c.from || '—'} → {c.to}</li>)}
                  </ul>
                ) : (
                  <span className="text-slate-500">{d.proposedChange && !d.cannotApprove?.length ? 'The file changes nothing on it.' : '—'}</span>
                )}
              </td>
            </>
          )}
          detail={(d) => (drumReviews?.get(d.id) ? <CableImportDrumReview review={drumReviews.get(d.id)!} /> : null)}
        />
      ) : null}
      {b.cableDrums?.length ? (
        <DrumTable
          {...table}
          testId="cable-import-cable-drums"
          title="Cable drums"
          rows={b.cableDrums}
          canDecide={b.canDecide}
          headings={['Material no.', 'Drums in the file']}
          pickLabel={(c) => c.materialNumber}
          showText={['Show the drum list', 'Hide the drum list']}
          cells={(c) => (
            <>
              <td className="p-2 font-semibold">{c.materialNumber}</td>
              <td className="p-2">
                <ul className="m-0 list-none p-0">
                  {c.drums.map((d) => <li key={`${d.drumCode}|${d.lengthM}`}>{d.drumCode} · {d.lengthM} m{d.isDefault ? ' · default' : ''}</li>)}
                </ul>
              </td>
            </>
          )}
          detail={(c) => (listReviews?.get(c.id) ? <CableImportCableDrumReview review={listReviews.get(c.id)!} /> : null)}
        />
      ) : null}
    </>
  );
};
