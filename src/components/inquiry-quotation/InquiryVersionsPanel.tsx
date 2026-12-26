import React, { useMemo } from 'react';
import { StatusBadge } from '../ui/Badge';
import { VersionLabel } from '../ui/VersionLabel';
import { inquiryVersionState, sortInquiryVersionsNewestFirst } from '../../domain/inquiryVersioning';
import { formatInquiryStatus, type CommercialInquiryDto } from '../../services/commercialInquiryApiService';
import { inquiryVersionValue, inquiryVersionValueLabel } from './inquiryVersionValue';

/**
 * Item 7: the Versions tab. Every version newest first with its label, state, value and date;
 * internal users also see who made it. Open shows that version (an older one read-only, decision A)
 * and Compare puts it beside the version on screen. Customer and staff share this one panel.
 */
export const InquiryVersionsPanel: React.FC<{
  versions: CommercialInquiryDto[];
  inquiry: CommercialInquiryDto | null | undefined;
  isCustomer: boolean;
  compareVersionA: string;
  compareVersionB: string;
  setCompareVersionA: (id: string) => void;
  setCompareVersionB: (id: string) => void;
  setInquiryId: (id: string) => void;
  compareWithShownVersion: (id: string) => void;
}> = ({
  versions,
  inquiry,
  isCustomer,
  compareVersionA,
  compareVersionB,
  setCompareVersionA,
  setCompareVersionB,
  setInquiryId,
  compareWithShownVersion,
}) => {
  const versionCompare = useMemo(() => {
    const a = versions.find((v) => v.id === compareVersionA);
    const b = versions.find((v) => v.id === compareVersionB);
    if (!a || !b) return null;
    const valueA = inquiryVersionValue(a);
    const valueB = inquiryVersionValue(b);
    const diff = valueA != null && valueB != null ? valueB - valueA : null;
    return { a, b, valueA, valueB, diff };
  }, [versions, compareVersionA, compareVersionB]);

  return (
    <div className="p-4 sm:p-5 space-y-4 text-[13px]">
      <h3 className="font-semibold text-slate-800">Versions</h3>
      <div className="space-y-2.5">
        {sortInquiryVersionsNewestFirst(versions).map((version) => (
          <div
            key={version.id}
            className="p-3.5 rounded-field border border-slate-200 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div>
              <div className="flex items-center gap-2">
                <VersionLabel version={version} />
                <StatusBadge status={version.status} label={formatInquiryStatus(version.status, version.commercialMetadata)} />
                {version.id === inquiry?.id && (
                  <span className="px-2 py-0.5 rounded-chip bg-slate-100 text-slate-600 text-[12px] font-semibold">
                    Shown
                  </span>
                )}
              </div>
              <p className="text-muted tabular-nums text-[12px] mt-0.5">{version.inquiryNumber}</p>
              <p className="text-slate-600 mt-1">
                Value: <span className="font-semibold">{inquiryVersionValueLabel(version)}</span>
              </p>
            </div>
            <div className="flex items-center gap-3 sm:text-right text-muted text-[12px]">
              <div>
                {!isCustomer && <p>{version.modifiedBy || version.createdBy}</p>}
                <p>{version.updatedAt ? new Date(version.updatedAt).toLocaleString() : '—'}</p>
              </div>
              {version.id !== inquiry?.id && (
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => setInquiryId(version.id)}
                    className="eq-btn2 min-h-[34px] px-3 text-[13px]"
                  >
                    Open
                  </button>
                  {inquiryVersionState(version) !== 'CANCELED' && (
                  <button
                    type="button"
                    onClick={() => compareWithShownVersion(version.id)}
                    className="eq-btn2 min-h-[34px] px-3 text-[13px]"
                  >
                    Compare
                  </button>
                  )}
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Version Diff Tool */}
      {versions.length >= 2 && (
        <div className="p-4 rounded-panel border border-blue-200 bg-blue-50/50 space-y-3 mt-4">
          <p className="font-semibold text-blue-900">Compare versions (offer value)</p>
          <div className="flex flex-wrap gap-2">
            <select
              value={compareVersionA}
              onChange={(e) => setCompareVersionA(e.target.value)}
              className="rounded-field border border-slate-300 px-2 py-1.5 bg-white text-[13px]"
            >
              <option value="">Version A</option>
              {versions.map((v) => (
                <option key={v.id} value={v.id}>
                  V{v.versionNo} — {formatInquiryStatus(v.status, v.commercialMetadata)}
                </option>
              ))}
            </select>
            <select
              value={compareVersionB}
              onChange={(e) => setCompareVersionB(e.target.value)}
              className="rounded-field border border-slate-300 px-2 py-1.5 bg-white text-[13px]"
            >
              <option value="">Version B</option>
              {versions.map((v) => (
                <option key={v.id} value={v.id}>
                  V{v.versionNo} — {formatInquiryStatus(v.status, v.commercialMetadata)}
                </option>
              ))}
            </select>
          </div>
          {versionCompare && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="p-3 rounded-panel bg-white border border-slate-200">
                <p className="text-muted">V{versionCompare.a.versionNo}</p>
                <p className="font-semibold text-lg text-slate-900">
                  {versionCompare.valueA != null
                    ? `${versionCompare.valueA.toLocaleString()} ${versionCompare.a.currency}`
                    : '—'}
                </p>
              </div>
              <div className="p-3 rounded-panel bg-white border border-slate-200">
                <p className="text-muted">V{versionCompare.b.versionNo}</p>
                <p className="font-semibold text-lg text-slate-900">
                  {versionCompare.valueB != null
                    ? `${versionCompare.valueB.toLocaleString()} ${versionCompare.b.currency}`
                    : '—'}
                </p>
              </div>
              <div className="p-3 rounded-panel bg-white border border-slate-200">
                <p className="text-muted">Difference (B − A)</p>
                <p
                  className={`font-semibold text-lg ${
                    versionCompare.diff != null && versionCompare.diff > 0
                      ? 'text-red-600'
                      : versionCompare.diff != null && versionCompare.diff < 0
                        ? 'text-emerald-600'
                        : 'text-slate-900'
                  }`}
                >
                  {versionCompare.diff != null
                    ? `${versionCompare.diff >= 0 ? '+' : ''}${versionCompare.diff.toLocaleString()} ${versionCompare.b.currency}`
                    : '—'}
                </p>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
