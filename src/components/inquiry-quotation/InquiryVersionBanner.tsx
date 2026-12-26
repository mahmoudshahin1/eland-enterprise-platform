import React from 'react';
import { Lock, History } from 'lucide-react';
import { VersionLabel } from '../ui/VersionLabel';
import type { InquiryVersionView } from './inquiryVersionPresentation';
import type { InquiryVersionRow } from '../../domain/inquiryVersioning';

/**
 * Items 4 and 8: the line under the inquiry header on every tab. It names the version you are on,
 * says when it is locked, and on an older version names the current one with a link to it.
 */
export const InquiryVersionBanner: React.FC<{
  inquiry: InquiryVersionRow;
  view: InquiryVersionView | null;
  onOpenVersion?: (inquiryId: string) => void;
  /**
   * Staff pages (16 Dec decision): an older version says which one is the newest and offers Copy to new version
   * to those allowed. Left out on the customer (VIP) portal, which keeps its own wording.
   */
  staff?: { onCopy?: () => void; copyDisabledReason?: string | null };
}> = ({ inquiry, view, onOpenVersion, staff }) => {
  if (!view) return null;
  if (staff && view.isSuperseded && view.currentVersion && view.versionNo < view.currentVersion.versionNo) {
    const newest = view.currentVersion;
    return (
      <div
        role="status"
        data-testid="inquiry-version-banner"
        className="flex flex-wrap items-center gap-2 rounded-panel border border-accent-500 bg-orange-50 px-4 py-2.5 text-xs text-brand-900"
      >
        <Lock className="h-3.5 w-3.5 text-accent-700" aria-hidden="true" />
        <span className="font-bold">
          You're viewing V{view.versionNo}; V{newest.versionNo} is the newest.
        </span>
        <span>This version is read-only. To change it, copy it to a new version, which becomes the newest.</span>
        <button
          type="button"
          className="font-bold text-brand-700 underline underline-offset-2 hover:text-brand-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500"
          onClick={() => onOpenVersion?.(newest.id)}
        >
          Open V{newest.versionNo}
        </button>
        {staff.onCopy && (
          <button
            type="button"
            className="ml-auto inline-flex items-center px-3 py-1.5 text-xs font-bold bg-brand-500 text-white hover:bg-brand-600 disabled:cursor-not-allowed disabled:opacity-50"
            onClick={staff.onCopy}
            disabled={Boolean(staff.copyDisabledReason)}
            title={staff.copyDisabledReason || undefined}
            data-testid="inquiry-version-banner-copy"
          >
            Copy to new version
          </button>
        )}
      </div>
    );
  }
  const showLocked = view.state === 'APPROVED' || view.state === 'SUBMITTED';
  if (!view.isSuperseded && !showLocked) return null;
  return (
    <div
      role="status"
      data-testid="inquiry-version-banner"
      className="flex flex-wrap items-center gap-2 rounded-panel border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-700"
    >
      {view.isSuperseded ? <History className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" /> : <Lock className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />}
      <VersionLabel version={inquiry} />
      {view.isSuperseded ? (
        <span>
          {view.currentVersion && view.versionNo > view.currentVersion.versionNo
            ? 'This version was discarded and is read-only.'
            : 'This is an earlier version and is read-only.'}
          {view.currentVersion ? (
            <>
              {' '}The current version is{' '}
              <button
                type="button"
                className="font-bold text-brand-700 underline underline-offset-2 hover:text-brand-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500"
                onClick={() => view.currentVersion && onOpenVersion?.(view.currentVersion.id)}
              >
                V{view.currentVersion.versionNo}
              </button>
              .
            </>
          ) : null}
        </span>
      ) : (
        <span>{view.lockedLine}</span>
      )}
    </div>
  );
};
