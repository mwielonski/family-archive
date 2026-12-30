export interface AuthPersona {
  id: string;
  email: string;
  displayName: string;
  label: string;
}

export const DEV_PERSONAS: AuthPersona[] = [
  { id: 'uid-admin', email: 'admin@example.com', displayName: 'Archive Admin', label: 'Archive Admin' },
  { id: 'uid-marilyn', email: 'marilyn@example.com', displayName: 'Marilyn Waterbury', label: 'Marilyn (Contributor)' },
  { id: 'uid-stranger', email: 'uninvited@example.com', displayName: 'Uninvited Visitor', label: 'Uninvited (Denied)' },
];

export interface CurrentUser {
  id: string;
  email: string;
  displayName: string;
  role: 'admin' | 'contributor' | 'viewer';
  status: 'invited' | 'active' | 'disabled';
  personId: string | null;
}

let activeDevPersona: AuthPersona = DEV_PERSONAS[0];
let activeFirebaseToken: string | null = null;

export function setDevPersona(persona: AuthPersona) {
  activeDevPersona = persona;
}

export function getDevPersona(): AuthPersona {
  return activeDevPersona;
}

export function setFirebaseToken(token: string | null) {
  activeFirebaseToken = token;
}

export function getAuthHeaders(): Record<string, string> {
  if (activeFirebaseToken) {
    return { Authorization: `Bearer ${activeFirebaseToken}` };
  }
  return {
    Authorization: `Bearer dev:${activeDevPersona.id}:${activeDevPersona.email}:${activeDevPersona.displayName}`,
  };
}

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly type: string,
    message: string,
  ) {
    super(message);
  }
}

export async function apiFetch<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    ...getAuthHeaders(),
    ...(init.body && !(init.body instanceof ArrayBuffer) && !(init.body instanceof Uint8Array)
      ? { 'Content-Type': 'application/json' }
      : {}),
    ...(init.headers as Record<string, string> | undefined),
  };

  const res = await fetch(path, { ...init, headers });
  if (!res.ok) {
    let type = 'error';
    let detail = `Request failed (${res.status})`;
    try {
      const err = await res.json();
      type = err.type || type;
      detail = err.detail || err.title || detail;
    } catch {
      // ignore
    }
    throw new ApiClientError(res.status, type, detail);
  }
  return res.json() as Promise<T>;
}

export interface AskCitation {
  index: number;
  entity_type: string;
  entity_id: string;
  title: string;
  tier: string | null;
  snippet: string;
  source_ids: string[];
}

export async function streamAskArchive(
  payload: { question: string; famous: boolean; history: Array<{ role: 'user' | 'assistant'; content: string }> },
  onDelta: (delta: string) => void,
  onDone: (meta: { citations: AskCitation[]; mode: string }) => void,
): Promise<void> {
  const res = await fetch('/api/v1/ask', {
    method: 'POST',
    headers: {
      ...getAuthHeaders(),
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok || !res.body) {
    throw new ApiClientError(res.status, 'ask_failed', 'Unable to query the archive right now.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split('\n\n');
    buffer = events.pop() || '';

    for (const raw of events) {
      const eventMatch = raw.match(/^event:\s*(.+)$/m);
      const dataMatch = raw.match(/^data:\s*(.+)$/m);
      if (!dataMatch) continue;
      const eventName = eventMatch?.[1]?.trim();
      const parsed = JSON.parse(dataMatch[1]);
      if (eventName === 'delta' && parsed.delta) {
        onDelta(parsed.delta);
      } else if (eventName === 'done') {
        onDone(parsed);
      }
    }
  }
}
