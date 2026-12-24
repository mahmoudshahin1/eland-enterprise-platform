import React from 'react';
import type { UiPilotAccent } from '../../../domain/uiPilot';

/**
 * R13-2 (D9): wraps a subtree with the pilot's scoped tokens; `enabled={false}` renders the children with none
 * of it (no wrapper, no pilot classes) — the caller decides `enabled` from `useUiPilotR13()`, this component only
 * draws the look.
 */
export const PilotProvider: React.FC<{ enabled: boolean; accent?: UiPilotAccent; children: React.ReactNode }> = ({ enabled, accent = 'energya', children }) => {
  if (!enabled) return <>{children}</>;
  return (
    <div data-ui-pilot="" data-ui-pilot-accent={accent}>
      {children}
    </div>
  );
};
