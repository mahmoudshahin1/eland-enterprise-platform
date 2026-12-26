import React, { useState } from 'react';
import { Lock } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { createCommercialInquiryVersion } from '../../services/commercialInquiryApiService';
import type { QuotationFlowDetail } from '../../services/quotationFlowApiService';

type BannerDetail = Pick<
  QuotationFlowDetail,
  'inquiryId' | 'versionNo' | 'isCurrent' | 'versions' | 'newestVersion' | 'canCopyToNewVersion' | 'copyBlockedReason'
>;

/** The newest version of the family: from the server when it sent it, else the current row of the versions list. */
export function newestOf(detail: BannerDetail): { id: string; versionNo: number } | null {
  if (detail.newestVersion) return detail.newestVersion;
  const current = detail.versions.find((v) => v.isCurrent);
  return current ? { id: current.id, versionNo: current.versionNo } : null;
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : 'The new version was not created.');

/**
 * Shown when an older version is open: it is read-only. To change it, the Sales owner or a Sales manager copies it
 * to a new version, which becomes the newest. The server decides who may copy (canCopyToNewVersion) and refuses
 * every change to an older version, so this only explains and offers the two ways on.
 */
export const OlderVersionBanner: React.FC<{
  detail: BannerDetail;
  onOpenVersion: (inquiryId: string) => void;
  /** Called with the new version's id after Copy to new version; leave out to hide the copy button. */
  onCopied?: (newInquiryId: string) => void;
  testId?: string;
}> = ({ detail, onOpenVersion, onCopied, testId = 'older-version-banner' }) => {
  const { jwtToken } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (detail.isCurrent) return null;
  const newest = newestOf(detail);
  // canCopyToNewVersion: this user may copy; copyBlockedReason: why the copy would be refused right now.
  const showCopy = Boolean(onCopied && detail.canCopyToNewVersion);
  const blocked = detail.copyBlockedReason ?? null;
  const copy = async () => {
    if (!jwtToken || !onCopied) return;
    setBusy(true);
    setError(null);
    try {
      const created = await createCommercialInquiryVersion(jwtToken, detail.inquiryId, `Copied from V${detail.versionNo}`);
      onCopied(created.id);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-1 break-words rounded-panel border border-warning-100 bg-near-tint px-[18px] py-3.5 text-[14px] text-ink" role="status" data-testid={testId}>
      <div className="flex flex-wrap items-center gap-3">
        <Lock className="h-4 w-4 shrink-0 text-near" aria-hidden />
        <span className="font-semibold">
          You're viewing V{detail.versionNo}
          {newest ? `; V${newest.versionNo} is the newest.` : '.'}
        </span>
        <span>This version is read-only. To change it, copy it to a new version, which becomes the newest.</span>
        {newest && (
          <button type="button" className="eq-btn2" onClick={() => onOpenVersion(newest.id)}>
            Open V{newest.versionNo}
          </button>
        )}
        {showCopy && (
          <button
            type="button"
            className="eq-btn"
            onClick={() => void copy()}
            disabled={busy || Boolean(blocked)}
            title={blocked ?? undefined}
            data-testid="copy-to-new-version"
          >
            {busy ? 'Copying…' : 'Copy to new version'}
          </button>
        )}
      </div>
      {showCopy && blocked && (
        <p className="text-[13px] text-muted">{blocked}</p>
      )}
      {error && (
        <p className="text-[13px] text-error-600" role="alert">
          {error}
        </p>
      )}
    </div>
  );
};
