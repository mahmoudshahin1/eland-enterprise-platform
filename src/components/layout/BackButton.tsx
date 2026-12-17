import React, { useContext } from 'react';
import { ArrowLeft } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { PlatformMode } from '../../types';
import { AuthContext } from '../../context/AuthContext';
import {
  isBackHiddenForPath,
  resolveBackFallbackPath,
  shouldUseHistoryBack,
} from '../../app/backNavigation';

interface BackButtonProps {
  platformMode: PlatformMode;
  className?: string;
}

export const BackButton: React.FC<BackButtonProps> = ({ platformMode, className = '' }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const currentUser = useContext(AuthContext)?.currentUser;
  // Internal users also land on their role's own page (their box or dashboard): no Back there.
  const roles = platformMode === 'internal' && currentUser ? [...(currentUser.roles || []), currentUser.role || ''].filter(Boolean) : [];

  if (isBackHiddenForPath(location.pathname, platformMode, { search: location.search, roles })) {
    return null;
  }

  const handleBack = () => {
    const historyState =
      typeof window !== 'undefined'
        ? (window.history.state as { idx?: unknown } | null)
        : null;
    if (shouldUseHistoryBack(location.key, historyState?.idx)) {
      navigate(-1);
      return;
    }
    navigate(resolveBackFallbackPath(location.pathname, platformMode));
  };

  return (
    <div dir="ltr" className={`flex items-center ${className}`}>
      <button
        type="button"
        aria-label="Back"
        onClick={handleBack}
        className="inline-flex items-center gap-1.5 rounded-none border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
      >
        <ArrowLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Back</span>
      </button>
    </div>
  );
};
