import React from 'react';
import { resolveUserJobTitle } from '../../domain/roleJobTitles';

interface UserIdentityTextProps {
  fullName: string | null | undefined;
  jobTitle?: string | null;
  role?: string | null;
  roles?: readonly (string | null | undefined)[] | null;
  className?: string;
  nameClassName?: string;
  titleClassName?: string;
  inline?: boolean;
  suffix?: React.ReactNode;
}

/**
 * Displays a user's full name with their derived professional job title
 * directly underneath in smaller secondary text. Display-only.
 */
export const UserIdentityText: React.FC<UserIdentityTextProps> = ({
  fullName,
  jobTitle,
  role,
  roles,
  className = '',
  nameClassName = 'text-sm font-semibold text-slate-900',
  titleClassName = 'text-[11px] font-medium text-slate-500',
  suffix,
}) => {
  const name = String(fullName ?? '').trim() || 'Unknown User';
  const resolvedTitle = resolveUserJobTitle({ jobTitle, role, roles });

  return (
    <span dir="ltr" className={`inline-flex flex-col min-w-0 leading-tight ${className}`}>
      <span className={`inline-flex items-center gap-1.5 min-w-0 ${nameClassName}`}>
        <span className="truncate">{name}</span>
        {suffix}
      </span>
      <span className={`block truncate ${titleClassName}`}>{resolvedTitle}</span>
    </span>
  );
};
