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

  // The Technical Office quotation page has its own path back above the title ("← Technical Office"), as drawn.
  if (/^\/internal\/technical-office\/quotations\/[^/]+$/.test(location.pathname) || isBackHiddenForPath(location.pathname, platformMode, { search: location.search, roles })) {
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
        className="inline-flex items-center gap-1 text-[13px] font-medium text-brand-500 hover:underline"
      >
        <ArrowLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Back</span>
      </button>
    </div>
  );
};
