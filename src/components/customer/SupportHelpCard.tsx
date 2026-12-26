import React from 'react';
import { Button, Card } from '../ui';

/** Beside a case: the two ways to talk to Energya without leaving the page. */
export function SupportHelpCard({ onOpenChat }: { onOpenChat: (channel: 'AI_ASSISTANT' | 'ENGINEER') => void }) {
  return (
    <Card title="Need assistance?" subtitle="Open the support chat, or speak with a Technical Office engineer.">
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" onClick={() => onOpenChat('AI_ASSISTANT')}>
          Support chat
        </Button>
        <Button variant="secondary" size="sm" onClick={() => onOpenChat('ENGINEER')}>
          Talk to an engineer
        </Button>
      </div>
    </Card>
  );
}
