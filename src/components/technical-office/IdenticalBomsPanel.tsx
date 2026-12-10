import React, { useEffect, useState } from 'react';
import { Copy } from 'lucide-react';
import { httpClient } from '../../api/httpClient';

/** Governance section: pairs of different cables whose BOM is identical (informational, never blocking). */
export const IdenticalBomsPanel: React.FC<{ token: string | null }> = ({ token }) => {
  const [pairs, setPairs] = useState<Array<{ a: string; b: string }> | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    httpClient
      .get<{ pairs: Array<{ a: string; b: string }> }>('/api/master/bom-identical-pairs', { token })
      .then((data) => !cancelled && setPairs(data.pairs))
      .catch((err) => !cancelled && setError(err instanceof Error ? err.message : 'Could not load identical BOMs.'));
    return () => {
      cancelled = true;
    };
  }, [token]);

  return (
    <section aria-label="Identical BOMs" className="space-y-2 rounded-none border border-slate-200 bg-white p-4">
      <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
        <Copy className="h-4 w-4 text-amber-600" />
        Identical BOMs
      </h3>
      <p className="text-[11px] text-slate-500">Two different cables with the same materials, stages and quantities. This is a warning only.</p>
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
      {pairs && pairs.length === 0 && <p className="text-xs text-slate-500">No identical BOMs found.</p>}
      {pairs && pairs.length > 0 && (
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-slate-200 text-left text-[11px] text-slate-500">
              <th className="py-1 font-semibold">Cable A</th>
              <th className="py-1 font-semibold">Cable B</th>
            </tr>
          </thead>
          <tbody>
            {pairs.map((p) => (
              <tr key={`${p.a}|${p.b}`} className="border-b border-slate-100">
                <td className="py-1.5 font-mono tabular-nums">{p.a}</td>
                <td className="py-1.5 font-mono tabular-nums">{p.b}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
};
