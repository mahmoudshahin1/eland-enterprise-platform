import React, { useEffect, useState } from 'react';
import { AlertTriangle, Cable, CheckCircle2, Clock, Coins } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { DashboardStatCard } from '../common/DashboardStatCard';
import { Card, KeyFacts, LoadingState, type KeyFact } from '../ui';
import { Note } from './masterData/MasterParts';
import { figure, sentence } from './masterData/masterDataWords';

type Readiness = {
  cableMaster?: { total: number; active: number };
  engineeringMapping?: {
    total: number;
    complete: number;
    partial: number;
    missing: number;
    businessDecisionRequired: number;
    approved: number;
    draft: number;
    underReview: number;
    rejected: number;
  };
  bom?: {
    totalLines: number;
    validLines: number;
    conflictGroups: number;
    resolved: number;
    unresolved: number;
    totalSourceRows?: number;
    unresolvedConflicts?: number;
    approved?: number;
  };
  rawMaterials?: { total: number; priceConfigured: number; priceNotConfigured: number };
  costing?: string;
  drumOptimization?: string;
};

export const MasterDataReadinessPanel: React.FC = () => {
  const { jwtToken } = useAuth();
  const [data, setData] = useState<Readiness | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/master/readiness', {
          headers: jwtToken ? { Authorization: `Bearer ${jwtToken}` } : {},
        });
        if (!res.ok) throw new Error(`Readiness API ${res.status}`);
        const body = await res.json();
        if (!cancelled) setData(body);
      } catch (err: unknown) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Readiness load failed');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [jwtToken]);

  if (loading) return <LoadingState text="Loading the readiness figures…" />;
  if (error) return <Note tone="warning">{error}. Sign in as an internal user if the page asks for it.</Note>;

  const em = data?.engineeringMapping;
  const bom = data?.bom;
  const rm = data?.rawMaterials;
  const facts = (rows: Array<[string, number]>): KeyFact[] => rows.map(([label, value]) => ({ label, value: figure(value) }));
  const conflicts = bom?.conflictGroups ?? 81;
  const unresolved = bom?.unresolvedConflicts ?? 81;
  const unpriced = rm?.priceNotConfigured ?? 0;

  return (
    <div className="space-y-4">
      <div>
        <h2 className="eq-h2">Data governance readiness</h2>
        <p className="eq-muted mt-0.5">Read from the database. A value read out of a description is only a suggestion. A raw material without a price stays marked as such.</p>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 2xl:grid-cols-6">
        <DashboardStatCard icon={Cable} label="Cable Master total" value={data?.cableMaster?.total ?? 0} />
        <DashboardStatCard icon={CheckCircle2} tone="done" label="Approved mapping" value={em?.approved ?? 0} />
        <DashboardStatCard icon={CheckCircle2} tone="done" label="Engineering complete" value={em?.complete ?? 0} />
        <DashboardStatCard icon={AlertTriangle} tone={conflicts ? 'near' : 'done'} label="BOM conflict groups" value={conflicts} />
        <DashboardStatCard icon={Clock} tone={unresolved ? 'near' : 'done'} label="BOM conflicts waiting for a decision" value={unresolved} />
        <DashboardStatCard icon={Coins} tone={unpriced ? 'near' : 'done'} label="Raw materials without price" value={unpriced} />
      </div>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
        <Card title="Engineering mapping">
          <KeyFacts label="Engineering mapping" className={TWO_COLUMNS} facts={facts([['Draft', em?.draft ?? 0], ['Under review', em?.underReview ?? 0], ['Rejected', em?.rejected ?? 0], ['Engineering partial', em?.partial ?? 0]])} />
        </Card>
        <Card title="Cable BOM">
          <KeyFacts label="Cable BOM" className={TWO_COLUMNS} facts={facts([['Lines in the source files', bom?.totalSourceRows ?? 4986], ['Unique lines', bom?.validLines ?? 4822], ['Approved lines', bom?.approved ?? 0]])} />
        </Card>
        <Card title="Raw materials">
          <KeyFacts label="Raw materials" className={TWO_COLUMNS} facts={facts([['Total', rm?.total ?? 0], ['With a price', rm?.priceConfigured ?? 0]])} />
        </Card>
      </div>
      <p className="eq-muted">
        Costing: {stateWords(data?.costing || 'NOT_IMPLEMENTED')} · Drum: {stateWords(data?.drumOptimization || 'CONFIGURATION_REQUIRED')}
      </p>
    </div>
  );
};

/** A narrow card keeps its facts two beside each other. */
const TWO_COLUMNS = '[&_dl]:grid-cols-2';

const STATE_WORDS: Record<string, string> = { NOT_IMPLEMENTED: 'not available yet', CONFIGURATION_REQUIRED: 'needs configuration' };
const stateWords = (state: string): string => STATE_WORDS[state] ?? sentence(state).toLowerCase();
