/** Administration > Overview and Security summary: the figures, the latest sign-ins and the latest changes. */
import React from 'react';
import { AlertTriangle, KeyRound, Lock, Pencil, Plus, ShieldCheck, Users, UserX } from 'lucide-react';
import { formatProfileDateTime } from '../../../domain/userProfileView';
import { DashboardStatCard, type DashboardStatCardProps } from '../../common/DashboardStatCard';
import { Card, type PictureName } from '../../ui';
import { Initials, Note } from './AdminParts';
import { codeInWords } from './adminTypes';

interface Figure extends Pick<DashboardStatCardProps, 'icon' | 'label' | 'tone' | 'onViewAll'> {
  picture: PictureName;
  value: number | undefined;
}

/** The six counted figures. The overview shows them with pictures and opens the list behind three of them. */
const Figures: React.FC<{ summary: any; pictures?: boolean; onOpenUsers?: (status: string) => void; onOpenRoles?: () => void }> = ({ summary, pictures, onOpenUsers, onOpenRoles }) => {
  const figures: Figure[] = [
    { label: 'Active users', value: summary.activeUsers, icon: Users, picture: 'team', tone: 'done' },
    { label: 'Locked users', value: summary.lockedUsers, icon: Lock, picture: 'lock', tone: 'honey', onViewAll: onOpenUsers && (() => onOpenUsers('LOCKED')) },
    { label: 'Inactive users', value: summary.inactiveUsers, icon: UserX, picture: 'user', tone: 'honey' },
    { label: 'Failed logins', value: summary.failedLoginAttempts, icon: AlertTriangle, picture: 'warn', tone: summary.failedLoginAttempts > 0 ? 'late' : 'info' },
    { label: 'Roles', value: summary.roleCount, icon: ShieldCheck, picture: 'doc', tone: 'info', onViewAll: onOpenRoles },
    { label: 'Permissions', value: summary.permissionCount, icon: KeyRound, picture: 'lock', tone: 'done', onViewAll: onOpenRoles },
  ];
  return (
    <div className="grid grid-cols-1 gap-3.5 min-[480px]:grid-cols-2 md:grid-cols-3 2xl:grid-cols-6">
      {figures.map(({ picture, value, ...figure }) => (
        <DashboardStatCard key={figure.label} {...figure} value={value ?? '—'} picture={pictures ? picture : undefined} />
      ))}
    </div>
  );
};

const ACTION_ICON: Record<string, React.ElementType> = {
  ASSIGN_ROLE: Users,
  LOCK_USER: Lock,
  RESET_PASSWORD: KeyRound,
  CREATE_USER: Plus,
  CREATE_ROLE: Plus,
};

const Line: React.FC<{ mark: React.ReactNode; name: string; detail: string }> = ({ mark, name, detail }) => (
  <li className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line py-2.5 first:border-t-0">
    {mark}
    <span className="min-w-0 flex-1 font-semibold text-ink">{name}</span>
    <span className="eq-muted break-all">{detail}</span>
  </li>
);

export const OverviewTab: React.FC<{ summary: any; onOpenUsers: (status: string) => void; onOpenRoles: () => void }> = ({ summary, onOpenUsers, onOpenRoles }) => {
  const logins: any[] = summary.recentLogins || [];
  const actions: any[] = summary.recentAdminActions || [];
  return (
    <div className="space-y-4">
      <Figures summary={summary} pictures onOpenUsers={onOpenUsers} onOpenRoles={onOpenRoles} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Recent logins">
          {logins.length === 0 && <p className="eq-muted">No logins recorded yet.</p>}
          <ul className="text-[14px]">
            {logins.map((u) => (
              <Line key={u.id} mark={<Initials name={u.fullName} />} name={u.fullName} detail={formatProfileDateTime(u.lastLoginAt)} />
            ))}
          </ul>
        </Card>
        <Card title="Recent administrative actions">
          {actions.length === 0 && <p className="eq-muted">No administrative actions yet.</p>}
          <ul className="text-[14px]">
            {actions.map((a) => {
              const Icon = ACTION_ICON[a.action] ?? Pencil;
              return (
                <Line
                  key={a.id}
                  mark={
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-field bg-tint text-brand-500" aria-hidden>
                      <Icon className="h-4 w-4" />
                    </span>
                  }
                  name={codeInWords(a.action)}
                  detail={a.entityId}
                />
              );
            })}
          </ul>
        </Card>
      </div>
    </div>
  );
};

export const SecurityTab: React.FC<{ summary: any }> = ({ summary }) => (
  <div className="space-y-4">
    <Figures summary={summary} />
    <Note>
      <p className="font-semibold">Figures above are counted from the database: the user accounts, the roles, the permissions and the audit trail. Nothing is fabricated.</p>
      <p>Passwords are stored as hashes only. A reset uses a hashed ticket; the ticket itself is never written to the audit trail.</p>
    </Note>
  </div>
);
