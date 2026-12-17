import React, { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { PAGE_NOT_FOUND_STATE_KEY } from '../../app/shellRoutes';

/**
 * One line on the overview after an address that is no page of the app redirected here,
 * so the redirect is not silent. It goes away on the next navigation. The address is taken
 * out of the history entry once shown, so a reload or Back does not bring the line back.
 */
export const PageNotFoundNotice: React.FC<{ className?: string }> = ({ className = '' }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const state = location.state as Record<string, unknown> | null;
  const from = state && typeof state[PAGE_NOT_FOUND_STATE_KEY] === 'string' ? (state[PAGE_NOT_FOUND_STATE_KEY] as string) : null;
  // Kept here so the line stays for this visit after the history entry is cleared.
  const [notice, setNotice] = useState<string | null>(from);
  const clearedKey = useRef<string | null>(null);
  const clearing = useRef(false);

  useEffect(() => {
    if (from) {
      setNotice(from);
      if (clearedKey.current !== location.key) {
        clearedKey.current = location.key;
        clearing.current = true;
        navigate({ pathname: location.pathname, search: location.search, hash: location.hash }, { replace: true, state: null });
      }
      return;
    }
    // The address change that cleared the entry keeps the line; any other navigation hides it.
    if (clearing.current) {
      clearing.current = false;
      return;
    }
    setNotice(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key]);

  if (!notice) return null;
  return (
    <div role="status" className={`border border-[#ccdcec] bg-[#f4f8fc] px-4 py-2.5 text-[13px] text-[#002f60] ${className}`} data-testid="page-not-found-notice">
      That page doesn't exist (<span className="font-mono text-[12px]">{notice}</span>). You're on the overview.
    </div>
  );
};
