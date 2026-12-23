import React, { useCallback, useEffect, useState } from 'react';
import { History, X } from 'lucide-react';
import { cableVersionApi, type CableVersionComparisonDto, type CableVersionDto } from '../../services/cableVersionApiService';
import { CABLE_VERSION_FIELDS } from '../../domain/cableVersions/cableVersionDiff';
import { CableVersionDifferences, formatVersionDate } from '../cable-versions/CableVersionDifferences';

/** R13-10A: the versions of one Cable Master cable (read only) and a comparison of any two. A version is never edited or deleted. */
export const CableVersionsPanel: React.FC<{ materialNumber: string; jwtToken?: string | null; onClose: () => void }> = ({ materialNumber, jwtToken, onClose }) => {
  const [versions, setVersions] = useState<CableVersionDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [from, setFrom] = useState<number | null>(null);
  const [to, setTo] = useState<number | null>(null);
  const [comparison, setComparison] = useState<CableVersionComparisonDto | null>(null);

  useEffect(() => {
    if (!jwtToken) return;
    let alive = true;
    cableVersionApi
      .list(jwtToken, materialNumber)
      .then((v) => {
        if (!alive) return;
        setVersions(v);
        if (v.length >= 2) {
          setFrom(v[1].versionNo);
          setTo(v[0].versionNo);
        }
      })
      .catch((e) => alive && setError(e instanceof Error ? e.message : 'The versions could not be loaded.'));
    return () => {
      alive = false;
    };
  }, [jwtToken, materialNumber]);

  const compare = useCallback(async () => {
    if (!jwtToken || from == null || to == null) return;
    setError(null);
    try {
      setComparison(await cableVersionApi.compare(jwtToken, materialNumber, from, to));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The comparison failed.');
    }
  }, [jwtToken, materialNumber, from, to]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-brand-900/40 p-4" data-testid="cable-versions-panel">
      <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-none border border-slate-200 bg-white p-4">
        <div className="flex items-start justify-between gap-3 mb-3">
          <div>
            <p className="text-sm font-bold text-slate-800">Cable {materialNumber}: versions</p>
            <p className="text-xs text-slate-500 mt-0.5">A change to the design or weight of a cable opens a new version. Earlier versions are kept as they were, and a quotation keeps costing with the version it was made with.</p>
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded-none hover:bg-slate-100" aria-label="Close versions">
            <X className="h-4 w-4" />
          </button>
        </div>
        {error && <p className="text-xs text-red-600 mb-2" role="alert">{error}</p>}
        {!versions && !error && <p className="text-xs text-slate-500">Loading…</p>}
        {versions && (
          <div className="overflow-x-auto">
            <table className="w-full text-[11px]" data-testid="cable-versions-table">
              <thead className="bg-slate-50">
                <tr>
                  <th className="p-2 text-left">Version</th>
                  <th className="p-2 text-left">Valid from</th>
                  <th className="p-2 text-left">Valid to</th>
                  <th className="p-2 text-left">Status</th>
                  <th className="p-2 text-right">Weight kg/km</th>
                  <th className="p-2 text-right">Ø mm</th>
                  <th className="p-2 text-left">BOM</th>
                  <th className="p-2 text-left">Changed by</th>
                  <th className="p-2 text-left">Reason</th>
                  <th className="p-2 text-right">Lines using it</th>
                </tr>
              </thead>
              <tbody>
                {versions.map((v) => (
                  <tr key={v.id} className="border-t border-slate-100" data-testid={`cable-version-row-${v.versionNo}`}>
                    <td className="p-2 font-bold">Version {v.versionNo}</td>
                    <td className="p-2">{formatVersionDate(v.validFrom)}</td>
                    <td className="p-2">{v.validTo ? formatVersionDate(v.validTo) : '—'}</td>
                    <td className="p-2">{v.status === 'CURRENT' ? 'Current' : 'Superseded'}</td>
                    <td className="p-2 text-right font-mono">{v.snapshot.weight ?? '—'}</td>
                    <td className="p-2 text-right font-mono">{v.snapshot.diameter ?? '—'}</td>
                    <td className="p-2">{v.bomVersionNo != null ? `BOM ${v.bomVersionNo}` : '—'}</td>
                    <td className="p-2">{v.createdBy ?? '—'}</td>
                    <td className="p-2 max-w-[220px]">{v.reason}{v.sourceBatch ? <span className="block text-slate-400">{v.sourceBatch}</span> : null}</td>
                    <td className="p-2 text-right">{v.usedByInquiryLines + v.usedByQuotationLines}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {versions && versions.length >= 2 && (
          <div className="mt-3 flex flex-wrap items-end gap-2" data-testid="cable-versions-compare">
            <label className="text-xs font-bold text-slate-600">
              Compare
              <select className="ml-1 border border-slate-300 px-1 py-1 text-xs" value={from ?? ''} onChange={(e) => setFrom(Number(e.target.value))} aria-label="Compare from version">
                {versions.map((v) => <option key={v.id} value={v.versionNo}>Version {v.versionNo}</option>)}
              </select>
            </label>
            <label className="text-xs font-bold text-slate-600">
              with
              <select className="ml-1 border border-slate-300 px-1 py-1 text-xs" value={to ?? ''} onChange={(e) => setTo(Number(e.target.value))} aria-label="Compare to version">
                {versions.map((v) => <option key={v.id} value={v.versionNo}>Version {v.versionNo}</option>)}
              </select>
            </label>
            <button type="button" className="border border-slate-300 px-3 py-1 text-xs font-bold hover:bg-slate-50" onClick={() => void compare()}>Compare</button>
          </div>
        )}
        {comparison && (
          <div className="mt-2" data-testid="cable-versions-comparison">
            <p className="text-xs font-bold text-slate-700">Version {comparison.from.versionNo} → Version {comparison.to.versionNo}</p>
            <CableVersionDifferences differences={comparison.differences} bomChanged={comparison.bomChanged} fieldCount={CABLE_VERSION_FIELDS.length} />
          </div>
        )}
      </div>
    </div>
  );
};

export const CableVersionsButton: React.FC<{ materialNumber: string; jwtToken?: string | null }> = ({ materialNumber, jwtToken }) => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1 rounded-none px-2 py-1 text-[10px] font-bold border border-slate-300 hover:bg-slate-50"
        title="Cable versions"
        aria-label={`Versions of ${materialNumber}`}
      >
        <History className="h-3 w-3" />
        Versions
      </button>
      {open && <CableVersionsPanel materialNumber={materialNumber} jwtToken={jwtToken} onClose={() => setOpen(false)} />}
    </>
  );
};
