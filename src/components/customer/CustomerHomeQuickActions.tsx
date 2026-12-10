import React from 'react';
import { FileCheck, FileText, FolderOpen } from 'lucide-react';
import type { CustomerPortalTab } from '../../types';

type QuickAction = {
  id: string;
  label: string;
  icon: React.ElementType;
  tab: CustomerPortalTab;
  status?: string;
};

// New Inquiry lives in the page header; these are the secondary shortcuts.
const ACTIONS: QuickAction[] = [
  { id: 'inquiries', label: 'My Inquiries', icon: FolderOpen, tab: 'price_estimation' },
  { id: 'quotations', label: 'Quotations', icon: FileCheck, tab: 'price_estimation', status: 'QUOTED' },
  { id: 'documents', label: 'Documents', icon: FileText, tab: 'tds_library' },
];

type CustomerHomeQuickActionsProps = {
  onNavigateTab: (tab: CustomerPortalTab, options?: { status?: string }) => void;
};

export function CustomerHomeQuickActions({ onNavigateTab }: CustomerHomeQuickActionsProps) {
  return (
    <nav aria-label="Quick actions" className="flex flex-wrap items-center gap-2">
      <span className="me-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Quick Actions</span>
      {ACTIONS.map((action) => {
        const Icon = action.icon;
        return (
          <button
            key={action.id}
            type="button"
            onClick={() => onNavigateTab(action.tab, action.status ? { status: action.status } : undefined)}
            className="inline-flex h-8 items-center gap-1.5 rounded-none border border-slate-200/80 bg-white px-3 text-[13px] font-medium text-slate-700 transition-colors hover:border-brand-300 hover:text-brand-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/30"
          >
            <Icon className="h-4 w-4 text-brand-600" />
            {action.label}
          </button>
        );
      })}
    </nav>
  );
}
