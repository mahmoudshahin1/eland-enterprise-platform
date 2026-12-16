import { useCallback, useEffect, useState } from 'react';
import {
  fetchRequestCableMatchesApi,
  linkRequestCableMatchApi,
  rejectRequestCableMatchApi,
  suggestRequestCableMatchesApi,
  uploadSingleTicketWorkbookApi,
  type RequestCableMatchDto,
} from '../../services/customCableRequestApiService';

/**
 * Item 16: the matching logic of the design workbench (suggest, link, dismiss, single-ticket upload),
 * moved out of the panel so the panel only lays out the candidates. API calls unchanged.
 */
export function useTicketMatching({
  token,
  requestId,
  busy: parentBusy,
  matches: controlledMatches,
  onNotice,
  onError,
  onUploaded,
}: {
  token: string;
  requestId: string;
  busy?: boolean;
  matches?: RequestCableMatchDto[];
  onNotice: (msg: string) => void;
  onError: (msg: string) => void;
  onUploaded?: () => Promise<void> | void;
}) {
  const [matches, setMatches] = useState<RequestCableMatchDto[]>(controlledMatches ?? []);
  const [loading, setLoading] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (controlledMatches !== undefined) {
      setMatches(controlledMatches);
      return;
    }
    if (!token || !requestId) return setMatches([]);
    setLoading(true);
    try {
      setMatches(await fetchRequestCableMatchesApi(token, requestId));
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to load candidate matches.');
    } finally {
      setLoading(false);
    }
  }, [controlledMatches, onError, requestId, token]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const busy = Boolean(parentBusy || loading);

  const handleSuggest = async () => {
    if (!token || !requestId) return;
    setLoading(true);
    try {
      const res = await suggestRequestCableMatchesApi(token, requestId, 10);
      setMatches(res.matches);
      onNotice(
        res.matches.length
          ? `Found ${res.matches.length} candidate cable match(es) scored against uploaded DesignBOMs.`
          : 'No matching uploaded DesignBOM candidates found yet.'
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not score DesignBOM matches.');
    } finally {
      setLoading(false);
    }
  };

  const handleLink = async (matchId: string) => {
    if (!token || !requestId) return;
    setLoading(true);
    try {
      const linked = await linkRequestCableMatchApi(token, requestId, matchId);
      setMatches((prev) =>
        prev.map((m) =>
          m.id === linked.id
            ? linked
            : m.status === 'LINKED'
              ? { ...m, status: 'SUGGESTED', linkedByUserId: null, linkedAt: null }
              : m
        )
      );
      onNotice(`Linked match ${linked.materialNumber || linked.id} to this inquiry line.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not link match.');
    } finally {
      setLoading(false);
    }
  };

  const handleReject = async (matchId: string) => {
    if (!token || !requestId) return;
    setLoading(true);
    try {
      const rejected = await rejectRequestCableMatchApi(token, requestId, matchId);
      setMatches((prev) => prev.map((m) => (m.id === rejected.id ? rejected : m)));
      onNotice(`Dismissed candidate ${rejected.materialNumber || rejected.id}.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not dismiss candidate.');
    } finally {
      setLoading(false);
    }
  };

  const handleSingleUpload = async (file: File) => {
    if (!token || !requestId) return;
    setLoading(true);
    try {
      const res = await uploadSingleTicketWorkbookApi(token, requestId, file);
      const createdCount = res.promotedDesignBoms.length;
      if (res.linkedMatch) {
        setMatches((prev) => [res.linkedMatch!, ...prev.filter((m) => m.id !== res.linkedMatch!.id)]);
      } else {
        await refresh();
      }
      onNotice(
        `Uploaded ${file.name} (${res.detectedTypes.join(', ')}): promoted ${createdCount} DesignBOM candidate(s) into batch ${res.batch.batchNumber}. Review and send for TO Manager approval.`
      );
      await onUploaded?.();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Single-ticket upload failed.');
    } finally {
      setLoading(false);
    }
  };

  return {
    matches,
    busy,
    expandedId,
    toggleExpanded: (id: string) => setExpandedId((cur) => (cur === id ? null : id)),
    suggest: handleSuggest,
    link: handleLink,
    reject: handleReject,
    uploadSingle: handleSingleUpload,
  };
}
