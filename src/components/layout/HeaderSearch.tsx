import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { flowActorRoles } from '../../domain/quotationFlow';
import { quotationFlowLinks } from '../../services/quotationFlowApiService';
import { NavIcon } from './navIcons';

type Row = { inquiryId?: string; quotationNumber?: string | null; inquiryNumber?: string | null; number?: string | null; customerName?: string | null };
type Hit = { inquiryId: string; number: string; customer: string };
type CableHit = { materialNumber: string; description: string };

/** The list this user may search and where a hit of it opens. The server limits every list to what the user may see. */
function sourceFor(roles: string[]): { url: string; link: (id: string) => string } | null {
  const flow = flowActorRoles({ roles });
  const api = '/api/quotation-flow';
  if (flow.sales || flow.admin) return { url: `${api}/sales/quotations?`, link: quotationFlowLinks.sales };
  if (flow.technicalOffice || flow.technicalOfficeManager) return { url: `${api}/technical-office/quotations?scope=all&`, link: quotationFlowLinks.technicalOffice };
  if (flow.costing) return { url: `${api}/departments/costing/quotations?`, link: quotationFlowLinks.costing };
  if (flow.procurement) return { url: `${api}/departments/procurement/quotations?`, link: quotationFlowLinks.procurement };
  if (flow.planning) return { url: `${api}/departments/planning/quotations?`, link: quotationFlowLinks.planning };
  return null;
}

/**
 * The search of the header: quotations by number or customer, from the user's own list; and cables by code or description,
 * for a user who may open the cable library (Master Data).
 */
export const HeaderSearch: React.FC = () => {
  const { currentUser, jwtToken, hasPermission } = useAuth();
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [cables, setCables] = useState<CableHit[]>([]);
  const findsCables = hasPermission('masterData');
  const box = useRef<HTMLDivElement>(null);
  const source = sourceFor([...(currentUser?.roles || []), currentUser?.role || ''].filter(Boolean));
  const url = source?.url;

  useEffect(() => {
    const q = text.trim();
    if (q.length < 2 || !url || !jwtToken) {
      setHits(null);
      setCables([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      fetch(`${url}pageSize=8&search=${encodeURIComponent(q)}`, { headers: { Authorization: `Bearer ${jwtToken}` } })
        .then((r) => (r.ok ? r.json() : null))
        .then((body: { rows?: Row[]; items?: Row[]; quotations?: Row[] } | null) => {
          if (cancelled) return;
          const rows = body?.rows || body?.items || body?.quotations || [];
          setHits(rows.slice(0, 8).flatMap((r) => (r.inquiryId ? [{ inquiryId: r.inquiryId, number: r.quotationNumber || r.number || r.inquiryNumber || r.inquiryId, customer: r.customerName || '' }] : [])));
        })
        .catch(() => { if (!cancelled) setHits([]); });
      if (findsCables) {
        fetch(`/api/master-data/cables?pageSize=5&q=${encodeURIComponent(q)}`, { headers: { Authorization: `Bearer ${jwtToken}` } })
          .then((r) => (r.ok ? r.json() : null))
          .then((body: { cables?: CableHit[] } | null) => { if (!cancelled) setCables((body?.cables ?? []).slice(0, 5)); })
          .catch(() => { if (!cancelled) setCables([]); });
      }
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [text, url, jwtToken, findsCables]);

  useEffect(() => {
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setHits(null); };
    window.addEventListener('mousedown', away);
    return () => window.removeEventListener('mousedown', away);
  }, []);

  if (!source) return null;
  return (
    <div ref={box} className="relative hidden md:block">
      <label className="flex h-10 w-[min(340px,26vw)] items-center gap-2 rounded-btn bg-brand-50 px-3 text-muted focus-within:ring-1 focus-within:ring-brand-500">
        <NavIcon name="search" className="h-[18px] w-[18px] flex-none" />
        <span className="sr-only">Search quotations</span>
        <input
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape') setText(''); }}
          placeholder={findsCables ? 'Search quotations, customers, cables' : 'Search quotations, customers'}
          className="w-full !border-0 bg-transparent p-0 text-[14px] text-ink outline-none"
        />
      </label>
      {hits && (
        <ul className="absolute end-0 top-full z-50 mt-2 w-full min-w-72 rounded-panel border border-line bg-white p-1.5 text-[14px] shadow-overlay" aria-label="Search results">
          {hits.length === 0 && <li className="px-2.5 py-2 text-muted">No quotation matches.</li>}
          {hits.map((h) => (
            <li key={h.inquiryId}>
              <button
                type="button"
                className="flex min-h-10 w-full items-center gap-2.5 rounded-field px-2.5 text-start hover:bg-tint"
                onClick={() => { setText(''); setHits(null); navigate(source.link(h.inquiryId)); }}
              >
                <b className="whitespace-nowrap text-brand-500">{h.number}</b>
                <span className="truncate text-muted">{h.customer}</span>
              </button>
            </li>
          ))}
          {cables.length > 0 && <li className="px-2.5 pt-2 text-[12px] font-semibold text-muted">Cables</li>}
          {cables.map((c) => (
            <li key={c.materialNumber}>
              <button
                type="button"
                className="flex min-h-10 w-full items-center gap-2.5 rounded-field px-2.5 text-start hover:bg-tint"
                onClick={() => { setText(''); setHits(null); navigate(`/internal/master-data?tab=cables&q=${encodeURIComponent(c.materialNumber)}`); }}
              >
                <b className="whitespace-nowrap text-brand-500">{c.materialNumber}</b>
                <span className="truncate text-muted">{c.description}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
