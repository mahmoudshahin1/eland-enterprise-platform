import React from 'react';
import { FileCheck, FileText, FolderOpen } from 'lucide-react';
import type { CustomerPortalTab } from '../../types';
import { Button } from '../ui/Button';

type QuickAction = {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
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
      <span className="eq-muted me-1">Quick actions</span>
      {ACTIONS.map((action) => (
        <Button
          key={action.id}
          variant="secondary"
          size="sm"
          leadingIcon={action.icon}
          onClick={() => onNavigateTab(action.tab, action.status ? { status: action.status } : undefined)}
        >
          {action.label}
        </Button>
      ))}
    </nav>
  );
}
