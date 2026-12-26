export function authHeaders(token: string | null) {
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

export async function costingApi(token: string | null, path: string, init?: RequestInit) {
  const res = await fetch(path, { ...init, headers: { ...authHeaders(token), ...(init?.headers || {}) } });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new Error(`Non-JSON from ${path}`);
    }
  }
  if (!res.ok) throw new Error(String(data.error || `Request failed (${res.status})`));
  return data;
}

export async function downloadCostingFile(token: string | null, path: string, fallbackName: string) {
  const res = await fetch(path, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') || '';
  const named = /filename="?([^"]+)"?/i.exec(disposition);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = named?.[1] || fallbackName;
  a.click();
  URL.revokeObjectURL(url);
}
