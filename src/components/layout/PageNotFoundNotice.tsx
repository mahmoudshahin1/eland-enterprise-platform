import React from 'react';
import { useLocation } from 'react-router-dom';
import { PAGE_NOT_FOUND_STATE_KEY } from '../../app/shellRoutes';

/**
 * One line on the overview after an address that is no page of the app redirected here,
 * so the redirect is not silent. It goes away on the next navigation.
 */
export const PageNotFoundNotice: React.FC<{ className?: string }> = ({ className = '' }) => {
  const location = useLocation();
  const state = location.state as Record<string, unknown> | null;
  const from = state && typeof state[PAGE_NOT_FOUND_STATE_KEY] === 'string' ? (state[PAGE_NOT_FOUND_STATE_KEY] as string) : null;
  if (!from) return null;
  return (
    <div role="status" className={`border border-[#ccdcec] bg-[#f4f8fc] px-4 py-2.5 text-[13px] text-[#002f60] ${className}`} data-testid="page-not-found-notice">
      That page doesn't exist (<span className="font-mono text-[12px]">{from}</span>). You're on the overview.
    </div>
  );
};
