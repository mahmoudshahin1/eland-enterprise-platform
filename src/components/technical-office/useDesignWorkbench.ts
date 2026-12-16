import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  getCustomCableDetailApi,
  listCustomCableWorkbench,
  type CustomCableDetailDto,
  type CustomCableRequestDto,
} from '../../services/customCableRequestApiService';
import { CUSTOM_CABLE_BOM_STAGES } from '../../domain/customCableBom';
import type { CustomCableMatchPrefill } from '../../domain/designBomCableMatch';
import { requestedParameters } from './designWorkbenchPresentation';

/**
 * Item 16: the design workbench's state and loading, kept out of the page so the page only lays out its
 * sections. The API calls are the same as before.
 */
export function useDesignWorkbench(token: string, requestId: string | null, viewerId: string | null | undefined) {
  const [list, setList] = useState<CustomCableRequestDto[]>([]);
  const [detail, setDetail] = useState<CustomCableDetailDto | null>(null);
  const [editing, setEditing] = useState(false);
  const [matchPrefill, setMatchPrefill] = useState<CustomCableMatchPrefill | null>(null);
  const [viewMode, setViewMode] = useState<'ticket' | 'uploaded'>('ticket');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    listCustomCableWorkbench(token, 'technical_office')
      .then((r) => setList(r.requests.filter((x) => x.state === 'TO_IN_REVIEW' || x.state === 'CABLE_CREATED')))
      .catch((e) => setError((e as Error).message));
  }, [token]);

  const load = useCallback(async () => {
    if (!token || !requestId) return setDetail(null);
    try {
      setDetail(await getCustomCableDetailApi(token, requestId));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [token, requestId]);

  useEffect(() => {
    setEditing(false);
    setMatchPrefill(null);
    void load();
  }, [load]);

  const run = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
      setNotice(label);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const params = useMemo(() => requestedParameters(detail?.request.configuration), [detail]);
  const bomByStage = useMemo(() => {
    const order = [...CUSTOM_CABLE_BOM_STAGES, ''] as string[];
    return [...(detail?.bom || [])].sort((a, b) => order.indexOf(a.processStage) - order.indexOf(b.processStage));
  }, [detail]);

  const mine = list.filter((r) => r.holderUserId === viewerId);

  return {
    list,
    pickable: mine.length ? mine : list,
    detail,
    editing,
    setEditing,
    matchPrefill,
    setMatchPrefill,
    viewMode,
    setViewMode,
    busy,
    error,
    setError,
    notice,
    setNotice,
    load,
    run,
    params,
    bomByStage,
  };
}
