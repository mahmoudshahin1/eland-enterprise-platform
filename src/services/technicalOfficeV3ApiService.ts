const API_BASE = '/api';

function authHeaders(token: string | null): HeadersInit {
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function readJson<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

/** Item 12: `scope: 'all'` lists every request sent to the Technical Office; the default lists the open ones. */
export async function fetchSectionHeadDashboard(token: string | null, options: { scope?: 'open' | 'all' } = {}) {
  const qs = options.scope === 'all' ? '?scope=all' : '';
  const res = await fetch(`${API_BASE}/technical-office/dashboard/section-head${qs}`, {
    headers: authHeaders(token),
  });
  return readJson<any>(res);
}

export async function fetchManagerOverviewDashboard(token: string | null) {
  const res = await fetch(`${API_BASE}/technical-office/dashboard/manager`, {
    headers: authHeaders(token),
  });
  return readJson<any>(res);
}

export async function fetchEngineerMyWork(token: string | null) {
  const res = await fetch(`${API_BASE}/technical-office/my-work`, {
    headers: authHeaders(token),
  });
  return readJson<any>(res);
}

export async function fetchDelegationsApi(token: string | null, activeOnly = false) {
  const qs = activeOnly ? '?activeOnly=true' : '';
  const res = await fetch(`${API_BASE}/technical-office/delegations${qs}`, {
    headers: authHeaders(token),
  });
  return readJson<{ delegations: any[] }>(res);
}

export async function createDelegationApi(
  token: string | null,
  input: {
    workOwnerUserId: string;
    delegateUserId: string;
    scopeType: 'ALL_OWNER_REQUESTS' | 'SINGLE_REQUEST';
    scopedRequestId?: string | null;
    startsAt: string;
    endsAt: string;
    reason: string;
  }
) {
  const res = await fetch(`${API_BASE}/technical-office/delegations`, {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify(input),
  });
  return readJson<{ delegation: any }>(res);
}

export async function revokeDelegationApi(token: string | null, id: string, reason: string) {
  const res = await fetch(`${API_BASE}/technical-office/delegations/${encodeURIComponent(id)}/revoke`, {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify({ reason }),
  });
  return readJson<{ delegation: any }>(res);
}

export async function chaseRequestApi(token: string | null, id: string, note?: string) {
  const res = await fetch(`${API_BASE}/custom-cable-requests/${encodeURIComponent(id)}/chase`, {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify({ note }),
  });
  return readJson<any>(res);
}

export async function escalateRequestApi(
  token: string | null,
  id: string,
  reason: string,
  escalatedToUserId?: string
) {
  const res = await fetch(`${API_BASE}/custom-cable-requests/${encodeURIComponent(id)}/escalate`, {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify({ reason, escalatedToUserId }),
  });
  return readJson<any>(res);
}

export async function resolveEscalationApi(
  token: string | null,
  id: string,
  outcome: 'REASSIGNED' | 'UNBLOCKED' | 'ACKNOWLEDGED' | 'CANCELLED',
  note: string,
  recoveryOverride = false
) {
  const res = await fetch(`${API_BASE}/custom-cable-requests/${encodeURIComponent(id)}/resolve-escalation`, {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify({ outcome, note, recoveryOverride }),
  });
  return readJson<any>(res);
}
