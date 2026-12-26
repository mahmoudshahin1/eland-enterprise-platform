/** Which module owns which record, and where it is kept. */
import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ownershipSurfaceRows } from '../../platform/moduleIa';
import { Badge, PageHeader, Select } from '../ui';
import { ErpListPanel } from './ErpListPanel';
import { V1InternalLink } from './v2Parts';
import { V2Navigator } from './V2Navigator';

type OwnershipSurfaceRow = ReturnType<typeof ownershipSurfaceRows>[number];

export function MasterDataOwnershipPanel() {
  const rows = useMemo(() => ownershipSurfaceRows(), []);
  const [moduleFilter, setModuleFilter] = useState('all');

  const modules = useMemo(
    () => [...new Set(rows.map((r) => r.ownerModuleId))].sort(),
    [rows]
  );

  const filtered: OwnershipSurfaceRow[] = useMemo(
    () => (moduleFilter === 'all' ? rows : rows.filter((r) => r.ownerModuleId === moduleFilter)),
    [rows, moduleFilter]
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Ownership surfaces"
        description={
          <>
            Write ownership is exclusive to the owning module. Reads go through published APIs. Frozen rows stay frozen (fulfillment + CostingMetalCostComponent).
            <span className="mt-2 block">
              <Badge tone="info">Master Data IA</Badge>
            </span>
          </>
        }
        actions={<V1InternalLink />}
      />

      <ErpListPanel<OwnershipSurfaceRow>
        title="Owned entities"
        subtitle="From dataOwnershipMatrix — single authority per entity"
        rows={filtered}
        rowKey={(r) => r.entity}
        searchPlaceholder="Filter entity…"
        searchFilter={(r, q) =>
          r.entity.toLowerCase().includes(q) ||
          r.ownerModuleId.toLowerCase().includes(q) ||
          (r.notes || '').toLowerCase().includes(q)
        }
        toolbarExtra={
          <Select
            aria-label="Owner module"
            className="!w-auto"
            value={moduleFilter}
            onChange={(e) => setModuleFilter(e.target.value)}
          >
            <option value="all">All owners</option>
            {modules.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </Select>
        }
        columns={[
          { id: 'entity', header: 'Entity', accessor: (r) => <span className="font-semibold">{r.entity}</span> },
          { id: 'owner', header: 'Owner module', accessor: (r) => r.ownerModuleId },
          {
            id: 'apis',
            header: 'Write APIs',
            accessor: (r) => (
              <>
                {r.writeApiPrefixes.map((prefix, i) => (
                  <span key={prefix} className={`block ${i > 0 ? 'text-[13px] text-muted' : ''}`}>
                    {prefix}
                  </span>
                ))}
              </>
            ),
          },
          {
            id: 'perms',
            header: 'Permissions',
            accessor: (r) => r.permissions.slice(0, 2).join(', ') || '—',
          },
          {
            id: 'frozen',
            header: 'Frozen',
            accessor: (r) => (r.frozen ? <Badge tone="info">YES</Badge> : '—'),
          },
          {
            id: 'path',
            header: 'V2 surface',
            accessor: (r) =>
              r.displayPath ? (
                <Link to={r.displayPath} className="eq-link">
                  Open
                </Link>
              ) : (
                '—'
              ),
          },
        ]}
      />
      <V2Navigator wide />
    </div>
  );
}
