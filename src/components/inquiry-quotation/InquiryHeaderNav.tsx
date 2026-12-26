import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, History } from 'lucide-react';
import { VersionLabel } from '../ui/VersionLabel';
import { inquiryVersionState, inquiryVersionStateLabel } from '../../domain/inquiryVersioning';
import type { CommercialInquiryDto } from '../../services/commercialInquiryApiService';
import { inquiryHeaderNavLinks, inquiryVersionMenuEntries, versionMenuPlacement } from './inquiryHeaderNavModel';
import type { InquiryWorkspaceTab } from './inquiryWorkspaceTabs';

function versionDate(version: CommercialInquiryDto): string {
  const raw = version.updatedAt || version.createdAt || version.inquiryDate;
  if (!raw) return '—';
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** The visible horizontal span for the popover: the viewport, narrowed by any ancestor that clips or scrolls sideways. */
function visibleHorizontalBounds(element: HTMLElement): { left: number; right: number } {
  let left = 0;
  let right = window.innerWidth || document.documentElement.clientWidth;
  for (let node = element.parentElement; node && node !== document.body; node = node.parentElement) {
    const overflowX = window.getComputedStyle(node).overflowX;
    if (overflowX === 'visible') continue;
    const rect = node.getBoundingClientRect();
    left = Math.max(left, rect.left);
    right = Math.min(right, rect.right);
  }
  return { left, right };
}

const buttonClass =
  'inline-flex items-center gap-1.5 px-3 py-2 rounded-panel text-[13px] font-semibold border border-slate-200 text-slate-700 bg-white hover:bg-slate-50 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500';

/**
 * Item 7: the Version control and the header shortcuts. Versions are listed newest first with state,
 * date and owner; Open shows that version (an older one read-only) and Compare puts it beside the
 * shown version on the Versions tab. Activity, Documents, Container study and the commercial offer
 * open the existing tabs, so the header reaches them without scrolling to the tab strip.
 */
export const InquiryHeaderNav: React.FC<{
  versions: CommercialInquiryDto[];
  shownId: string | null | undefined;
  allowedTabs: InquiryWorkspaceTab[];
  activeTab: InquiryWorkspaceTab;
  /** Internal users see who made each version; the customer does not see staff names. */
  showOwner: boolean;
  /** The shortcuts to tabs (Activity, Documents, ...). Off on a Sales quotation, where they only repeat the tab strip. */
  showTabLinks?: boolean;
  /** Tabs the page's own tab strip already shows: they get no shortcut here. */
  tabsInStrip?: InquiryWorkspaceTab[];
  onOpenVersion: (versionId: string) => void;
  onCompareVersion: (versionId: string) => void;
  onOpenTab: (tab: InquiryWorkspaceTab) => void;
}> = ({ versions, shownId, allowedTabs, activeTab, showOwner, showTabLinks = true, tabsInStrip = [], onOpenVersion, onCompareVersion, onOpenTab }) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const [placement, setPlacement] = useState<{ offset: number; width: number } | null>(null);
  const entries = inquiryVersionMenuEntries(versions, shownId);
  const links = showTabLinks ? inquiryHeaderNavLinks(allowedTabs).filter((link) => !tabsInStrip.includes(link.tab)) : [];

  const place = useCallback(() => {
    const toggle = toggleRef.current;
    if (!toggle) return;
    const rect = toggle.getBoundingClientRect();
    const bounds = visibleHorizontalBounds(toggle);
    setPlacement(
      versionMenuPlacement({ triggerLeft: rect.left, triggerRight: rect.right, boundaryLeft: bounds.left, boundaryRight: bounds.right })
    );
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      setPlacement(null);
      return;
    }
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        toggleRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const goToTab = (tab: InquiryWorkspaceTab) => {
    onOpenTab(tab);
    document.getElementById('inquiry-workspace')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="inquiry-header-nav">
      <div className="relative" ref={rootRef}>
        <button
          ref={toggleRef}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls="inquiry-version-menu"
          onClick={() => setOpen((value) => !value)}
          className={buttonClass}
        >
          <History className="h-3.5 w-3.5" />
          <span>Versions ({versions.length || 1})</span>
          <ChevronDown className="h-3.5 w-3.5" />
        </button>
        {open && (
          <div
            id="inquiry-version-menu"
            role="dialog"
            aria-label="Versions of this inquiry"
            className="absolute left-0 top-full z-50 mt-1.5 w-[22rem] max-w-[calc(100vw-1rem)] border border-slate-200 bg-white py-1.5 text-[13px] shadow-xl"
            style={placement ? { left: placement.offset, width: placement.width, maxWidth: 'none' } : { visibility: 'hidden' }}
          >
            <ul className="max-h-80 overflow-y-auto">
              {entries.map(({ version, shown, canOpen, canCompare }) => (
                <li key={version.id} className="flex items-center justify-between gap-3 px-3 py-2 border-b border-slate-100 last:border-b-0">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <VersionLabel version={version} />
                      {shown && <span className="text-[12px] font-semibold text-muted">Shown</span>}
                    </div>
                    <p className="mt-0.5 text-[12px] text-muted">
                      {inquiryVersionStateLabel(inquiryVersionState(version))} · {versionDate(version)}
                      {showOwner && (version.modifiedBy || version.createdBy) ? ` · ${version.modifiedBy || version.createdBy}` : ''}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    <button
                      type="button"
                      disabled={!canOpen}
                      onClick={() => {
                        setOpen(false);
                        onOpenVersion(version.id);
                      }}
                      className="eq-btn2 min-h-[34px] px-3 text-[13px]"
                    >
                      Open
                    </button>
                    <button
                      type="button"
                      disabled={!canCompare}
                      onClick={() => {
                        setOpen(false);
                        onCompareVersion(version.id);
                      }}
                      className="eq-btn2 min-h-[34px] px-3 text-[13px]"
                    >
                      Compare
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            {allowedTabs.includes('history') && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  goToTab('history');
                }}
                className="w-full px-3 py-2 text-left font-semibold text-brand-700 hover:bg-slate-50"
              >
                All versions
              </button>
            )}
          </div>
        )}
      </div>
      {links.map((link) => (
        <button
          key={link.tab}
          type="button"
          aria-current={activeTab === link.tab ? 'page' : undefined}
          onClick={() => goToTab(link.tab)}
          className={`${buttonClass} ${activeTab === link.tab ? 'border-brand-300 bg-brand-50 text-brand-800' : ''}`}
        >
          {link.label}
        </button>
      ))}
    </div>
  );
};
