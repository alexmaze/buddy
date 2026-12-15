import type {
  AuditMessageDTO,
  CharacterPublicDTO,
  ChildProfileDTO,
  ParentDashboardDTO,
  SafetyAlertDTO,
  SubtitleMode,
} from '@buddy/shared';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({ error: `HTTP_${res.status}` }));
    throw new Error(errBody.error || `HTTP_${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  getAuthStatus: () => requestJson<{ authenticated: boolean }>('/api/auth/me'),

  login: (password: string) =>
    requestJson<{ ok: boolean }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),

  logout: () =>
    requestJson<{ ok: boolean }>('/api/auth/logout', {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  verifyParentPin: (pin: string) =>
    requestJson<{ ok: boolean; pinToken: string }>('/api/auth/parent-pin', {
      method: 'POST',
      body: JSON.stringify({ pin }),
    }),

  getChildren: () => requestJson<{ children: ChildProfileDTO[] }>('/api/children'),

  updateSubtitleMode: (childId: string, subtitleMode: SubtitleMode) =>
    requestJson<{ ok: boolean; subtitleMode: SubtitleMode }>(
      `/api/children/${childId}/subtitle-mode`,
      {
        method: 'PATCH',
        body: JSON.stringify({ subtitleMode }),
      },
    ),

  getChildCharacters: (childId: string) =>
    requestJson<{
      characters: CharacterPublicDTO[];
      guardrails: {
        bedtimeActive: boolean;
        dailyLimitReached: boolean;
        remainingSeconds: number;
      };
    }>(`/api/children/${childId}/characters`),

  getParentDashboard: (pinToken: string, childId?: string) =>
    requestJson<ParentDashboardDTO>(
      `/api/parent/dashboard${childId ? `?childId=${encodeURIComponent(childId)}` : ''}`,
      { headers: { 'x-parent-pin-token': pinToken } },
    ),

  getParentAlerts: (pinToken: string, childId?: string) =>
    requestJson<{ alerts: SafetyAlertDTO[] }>(
      `/api/parent/alerts${childId ? `?childId=${encodeURIComponent(childId)}` : ''}`,
      { headers: { 'x-parent-pin-token': pinToken } },
    ),

  resolveAlert: (pinToken: string, alertId: string) =>
    requestJson<{ ok: boolean }>(`/api/parent/alerts/${alertId}/resolve`, {
      method: 'POST',
      headers: { 'x-parent-pin-token': pinToken },
      body: JSON.stringify({}),
    }),

  getAuditSessionMessages: (pinToken: string, sessionId: string) =>
    requestJson<{ messages: AuditMessageDTO[] }>(
      `/api/parent/audit/sessions/${sessionId}/messages`,
      { headers: { 'x-parent-pin-token': pinToken } },
    ),

  updateChildSettings: (
    pinToken: string,
    childId: string,
    data: {
      name?: string;
      subtitleMode?: SubtitleMode;
      singleSessionReminderMin?: number;
      dailyLimitMin?: number;
      bedtimeStart?: string;
      bedtimeEnd?: string;
    },
  ) =>
    requestJson<{ ok: boolean }>(`/api/parent/children/${childId}`, {
      method: 'PUT',
      headers: { 'x-parent-pin-token': pinToken },
      body: JSON.stringify(data),
    }),

  extendChildTime: (pinToken: string, childId: string, minutes = 15) =>
    requestJson<{ ok: boolean; tempExtensionUntil: string }>(
      `/api/parent/children/${childId}/extend`,
      {
        method: 'POST',
        headers: { 'x-parent-pin-token': pinToken },
        body: JSON.stringify({ minutes }),
      },
    ),
};
