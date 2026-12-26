/** The workspace page of a module: its figures (live or marked not available), what it owns and its surfaces. */
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BarChart3, Database, Lock } from 'lucide-react';
import type { ModuleWorkspaceContract, WorkspaceKpiSpec } from '../../platform/moduleIa';
import { useAuth } from '../../context/AuthContext';
import { DashboardStatCard } from '../common/DashboardStatCard';
import { Card } from '../ui';
import { readKpi, type KpiReading } from './kpiValue';
import { ModuleHeader } from './ModuleHeader';
import { V2Navigator } from './V2Navigator';
import { Note, StatusChip } from './v2Parts';

const NOT_AVAILABLE = 'NOT AVAILABLE';

function KpiTile({ kpi, token, turn }: { kpi: WorkspaceKpiSpec; token: string | null; turn: number }): React.ReactElement {
  const [reading, setReading] = useState<KpiReading>({ value: '…' });
  const [failure, setFailure] = useState<string | null>(null);
  const live = kpi.availability === 'LIVE';

  useEffect(() => {
    setFailure(null);
    if (kpi.availability !== 'LIVE' || !kpi.sourceApi) {
      setReading({ value: NOT_AVAILABLE });
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(kpi.sourceApi!, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        const answer = res.ok ? await res.json() : null;
        if (cancelled) return;
        if (answer) {
          setReading(readKpi(kpi.id, answer));
        } else {
          setFailure(`Could not be read (${res.status}).`);
          setReading({ value: NOT_AVAILABLE });
        }
      } catch {
        if (cancelled) return;
        setFailure('Could not be read.');
        setReading({ value: NOT_AVAILABLE });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [kpi, token]);

  return (
    <DashboardStatCard
      icon={live ? BarChart3 : Lock}
      turn={turn}
      label={kpi.label}
      value={reading.value}
      subtitle={
        <>
          {reading.note && <p>{reading.note}</p>}
          <p>{live ? 'KPIs (live sources only)' : kpi.notes || 'No live source'}</p>
          {failure && <p className="text-error-600">{failure}</p>}
        </>
      }
    />
  );
}

export function ModuleWorkspaceView({ contract }: { contract: ModuleWorkspaceContract }) {
  const { jwtToken } = useAuth();
  const token = jwtToken || (typeof localStorage !== 'undefined' ? localStorage.getItem('jwt_access_token') : null);
  const { kpis, masterEntities, surfaces, invariants, recentActivity } = contract;

  return (
    <>
      <ModuleHeader contract={contract} onWorkspace />
      <div className="space-y-5">
        {kpis.length > 0 && (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {kpis.map((kpi, i) => (
              <KpiTile key={kpi.id} kpi={kpi} token={token} turn={i} />
            ))}
          </div>
        )}

        <div className="grid items-start gap-5 lg:grid-cols-2">
          {masterEntities.length > 0 && (
            <Card title="Master data (owned)">
              <ul className="divide-y divide-line">
                {masterEntities.map((entity) => (
                  <li key={entity.entityCode} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-field bg-tint text-brand-500" aria-hidden>
                      <Database className="h-[18px] w-[18px]" />
                    </span>
                    <span className="min-w-0">
                      <Link to={entity.path} className="eq-link text-[14px]">
                        {entity.label}
                      </Link>
                      <span className="block break-words text-[13px] text-muted">
                        Owner {entity.ownerModuleId} · {entity.scope}
                        {entity.permissions[0] ? ` · ${entity.permissions[0]}` : ''}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <div className="min-w-0 space-y-5">
            {surfaces.length > 0 && (
              <Card title="Module surfaces">
                <ul className="divide-y divide-line">
                  {surfaces.map((surface) => (
                    <li key={surface.surface} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                      <Link to={surface.path} className="eq-link text-[14px]">
                        {surface.label}
                      </Link>
                      <StatusChip status={surface.availability} />
                    </li>
                  ))}
                </ul>
              </Card>
            )}
            {invariants.length > 0 && (
              <Note title="Invariants">
                <ul className="list-disc space-y-0.5 ps-4">
                  {invariants.map((invariant) => (
                    <li key={invariant}>{invariant}</li>
                  ))}
                </ul>
              </Note>
            )}
          </div>
        </div>

        {recentActivity.availability === 'NOT_AVAILABLE' && (
          <p className="eq-muted">
            Recent activity: {NOT_AVAILABLE}
            {recentActivity.notes ? ` — ${recentActivity.notes}` : ''}
          </p>
        )}
        <V2Navigator wide home />
      </div>
    </>
  );
}
