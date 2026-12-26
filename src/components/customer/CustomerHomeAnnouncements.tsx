import React from 'react';
import { Bell, Megaphone } from 'lucide-react';
import type { SystemNotification } from '../../types';
import { Card } from '../ui/Card';

type CustomerHomeAnnouncementsProps = {
  notifications?: SystemNotification[];
  onViewAll?: () => void;
};

function formatAnnouncementDate(value?: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

const IconBox = ({ icon: Icon }: { icon: React.ElementType }) => (
  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-field bg-tint text-brand-500" aria-hidden>
    <Icon className="h-4 w-4" />
  </span>
);

export function CustomerHomeAnnouncements({ notifications = [], onViewAll }: CustomerHomeAnnouncementsProps) {
  const items = notifications.slice(0, 5);

  return (
    <Card
      title="Announcements"
      action={
        onViewAll ? (
          <button type="button" onClick={onViewAll} className="eq-link text-[13px]">
            View All
          </button>
        ) : undefined
      }
    >
      {items.length === 0 ? (
        <div className="flex items-center gap-3">
          <IconBox icon={Megaphone} />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-ink">No announcements right now.</p>
            <p className="eq-muted">Updates from Energya will appear here.</p>
          </div>
        </div>
      ) : (
        <ul className="space-y-4">
          {items.map((item) => (
            <li key={item.id} className="flex items-start gap-3">
              <IconBox icon={Bell} />
              <div className="min-w-0">
                <p className="break-words text-sm font-semibold text-ink">{item.title}</p>
                <p className="eq-muted line-clamp-3 break-words">{item.message}</p>
                {item.timestamp ? <p className="text-[12px] text-muted">{formatAnnouncementDate(item.timestamp)}</p> : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
