import type {
  AuditMessageDTO,
  AvatarGenerationPreviewDTO,
  AvatarSvgDraft,
  BuddyConfigBundle,
  CharacterArchiveDTO,
  CharacterDraftDTO,
  CharacterExpression,
  CharacterGenerationResultDTO,
  CharacterLore,
  CharacterModelOverrideConfig,
  CharacterPublicDTO,
  ChildProfileDTO,
  ConfigImportOptions,
  ConfigImportResultDTO,
  ManagerMessageDTO,
  McpConnectionTestResultDTO,
  McpServerInput,
  McpSettingsPublicDTO,
  McpSettingsUpdateInput,
  ModelConnectionTestResultDTO,
  ModelSettingsPublicDTO,
  ModelSettingsUpdateInput,
  ModelSlotId,
  ModelThinkingLevel,
  ParentCharacterDTO,
  ParentDashboardDTO,
  ResetCharacterMemoryResultDTO,
  SafetyAlertDTO,
  SubtitleMode,
  VoiceConnectionTestResultDTO,
  WhisperScope,
  WhisperStatus,
  WhisperTaskDTO,
} from '@buddy/shared';

const PARENT_PIN_HEADER = 'x-parent-pin-token';
const PARENT_PIN_REFRESH_HEADER = 'x-parent-pin-token-refresh';

let activeParentPinToken: string | null = null;
let onPinTokenRefreshedHandler: ((token: string) => void) | null = null;
let onPinReauthRequiredHandler: (() => Promise<string | null>) | null = null;
let pendingPinReauthPromise: Promise<string | null> | null = null;

function getTokenExp(token: string | null | undefined): number {
  if (!token) return 0;
  const idx = token.lastIndexOf('.');
  if (idx === -1) return 0;
  try {
    const base64 = token.slice(0, idx).replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const parsed = JSON.parse(atob(padded)) as { exp?: unknown };
    return typeof parsed.exp === 'number' ? parsed.exp : 0;
  } catch {
    return 0;
  }
}

export function setActiveParentPinToken(token: string | null): void {
  activeParentPinToken = token;
}

export function registerParentPinHandlers(handlers: {
  onRefreshed: (token: string) => void;
  onReauthRequired: () => Promise<string | null>;
}): () => void {
  onPinTokenRefreshedHandler = handlers.onRefreshed;
  onPinReauthRequiredHandler = handlers.onReauthRequired;
  return () => {
    if (onPinTokenRefreshedHandler === handlers.onRefreshed) {
      onPinTokenRefreshedHandler = null;
    }
    if (onPinReauthRequiredHandler === handlers.onReauthRequired) {
      onPinReauthRequiredHandler = null;
    }
  };
}

async function requestJson<T>(
  url: string,
  init?: RequestInit,
  retriedForPin = false,
): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const hasParentPinHeader = headers.has(PARENT_PIN_HEADER);
  if (hasParentPinHeader && activeParentPinToken) {
    const providedToken = headers.get(PARENT_PIN_HEADER);
    if (getTokenExp(activeParentPinToken) > getTokenExp(providedToken)) {
      headers.set(PARENT_PIN_HEADER, activeParentPinToken);
    }
  }

  const res = await fetch(url, {
    ...init,
    credentials: 'include',
    headers,
  });

  if (res.ok) {
    const refreshedPinToken = res.headers.get(PARENT_PIN_REFRESH_HEADER);
    if (
      refreshedPinToken &&
      activeParentPinToken &&
      getTokenExp(refreshedPinToken) > getTokenExp(activeParentPinToken)
    ) {
      activeParentPinToken = refreshedPinToken;
      onPinTokenRefreshedHandler?.(refreshedPinToken);
    }
    return res.json() as Promise<T>;
  }

  const errBody = await res.json().catch(() => ({ error: `HTTP_${res.status}` }));
  if (
    !retriedForPin &&
    res.status === 403 &&
    errBody?.error === 'PARENT_PIN_REQUIRED' &&
    hasParentPinHeader &&
    onPinReauthRequiredHandler
  ) {
    if (!pendingPinReauthPromise) {
      pendingPinReauthPromise = onPinReauthRequiredHandler().finally(() => {
        pendingPinReauthPromise = null;
      });
    }
    const freshPinToken = await pendingPinReauthPromise;
    if (freshPinToken) {
      const retryHeaders = new Headers(headers);
      retryHeaders.set(PARENT_PIN_HEADER, freshPinToken);
      return requestJson<T>(url, { ...init, headers: retryHeaders }, true);
    }
  }

  throw new Error(errBody.message || errBody.error || `HTTP_${res.status}`);
}

export const api = {
  getAuthStatus: () =>
    requestJson<{ authenticated: boolean; debugPanelEnabled?: boolean }>('/api/auth/me'),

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

  verifyChildPin: (childId: string, pin: string) =>
    requestJson<{ ok: boolean }>(`/api/children/${encodeURIComponent(childId)}/verify-pin`, {
      method: 'POST',
      body: JSON.stringify({ pin }),
    }),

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

  createChild: (
    pinToken: string,
    data: {
      name: string;
      avatar?: string;
      themeColor?: string;
      pin?: string | null;
      subtitleMode?: SubtitleMode;
      singleSessionReminderMin?: number;
      dailyLimitMin?: number;
      bedtimeStart?: string;
      bedtimeEnd?: string;
      hiddenCharacterIds?: string[];
    },
  ) =>
    requestJson<{ child: ChildProfileDTO }>('/api/parent/children', {
      method: 'POST',
      headers: { 'x-parent-pin-token': pinToken },
      body: JSON.stringify(data),
    }),

  updateChildSettings: (
    pinToken: string,
    childId: string,
    data: {
      name?: string;
      avatar?: string;
      themeColor?: string;
      pin?: string | null;
      clearPin?: boolean;
      hiddenCharacterIds?: string[];
      subtitleMode?: SubtitleMode;
      singleSessionReminderMin?: number;
      dailyLimitMin?: number;
      bedtimeStart?: string;
      bedtimeEnd?: string;
      familyTimezone?: string;
    },
  ) =>
    requestJson<{ ok: boolean; child?: ChildProfileDTO; familyTimezone?: string }>(
      `/api/parent/children/${childId}`,
      {
        method: 'PUT',
        headers: { 'x-parent-pin-token': pinToken },
        body: JSON.stringify(data),
      },
    ),

  deleteChild: (pinToken: string, childId: string) =>
    requestJson<{ ok: boolean; deletedId: string }>(`/api/parent/children/${childId}`, {
      method: 'DELETE',
      headers: { 'x-parent-pin-token': pinToken },
    }),

  setChildCharacterVisibility: (
    pinToken: string,
    childId: string,
    characterId: string,
    visible: boolean,
  ) =>
    requestJson<{ ok: boolean; visible: boolean; hiddenCharacterIds: string[] }>(
      `/api/parent/children/${childId}/characters/${characterId}/visibility`,
      {
        method: 'PUT',
        headers: { 'x-parent-pin-token': pinToken },
        body: JSON.stringify({ visible }),
      },
    ),

  extendChildTime: (pinToken: string, childId: string, minutes = 15) =>
    requestJson<{ ok: boolean; tempExtensionUntil: string }>(
      `/api/parent/children/${childId}/extend`,
      {
        method: 'POST',
        headers: { 'x-parent-pin-token': pinToken },
        body: JSON.stringify({ minutes }),
      },
    ),

  // ==========================================
  // Phase 1b: Child Exploration Archive
  // ==========================================
  getCharacterArchive: (childId: string, characterId: string) =>
    requestJson<{ archive: CharacterArchiveDTO }>(
      `/api/children/${childId}/characters/${characterId}/archive`,
    ),

  deleteExplorationCard: (childId: string, cardId: string) =>
    requestJson<{ ok: boolean }>(`/api/children/${childId}/cards/${cardId}`, {
      method: 'DELETE',
    }),

  // ==========================================
  // Phase 1b: Parent Manager AI
  // ==========================================
  getManagerMessages: (pinToken: string, childId = 'child_dabao') =>
    requestJson<{ messages: ManagerMessageDTO[] }>(
      `/api/parent/manager/messages?childId=${encodeURIComponent(childId)}`,
      { headers: { 'x-parent-pin-token': pinToken } },
    ),

  sendManagerMessage: (pinToken: string, childId: string, message: string) =>
    requestJson<{ userMessage: ManagerMessageDTO; replyMessage: ManagerMessageDTO }>(
      '/api/parent/manager/chat',
      {
        method: 'POST',
        headers: { 'x-parent-pin-token': pinToken },
        body: JSON.stringify({ childId, message }),
      },
    ),

  clearManagerMessages: (pinToken: string, childId = 'child_dabao') =>
    requestJson<{ ok: boolean }>(
      `/api/parent/manager/messages?childId=${encodeURIComponent(childId)}`,
      {
        method: 'DELETE',
        headers: { 'x-parent-pin-token': pinToken },
      },
    ),

  // ==========================================
  // Phase 1b: Parent Whispers Board
  // ==========================================
  getWhispers: (pinToken: string, childId = 'child_dabao') =>
    requestJson<{ whispers: WhisperTaskDTO[] }>(
      `/api/parent/whispers?childId=${encodeURIComponent(childId)}`,
      { headers: { 'x-parent-pin-token': pinToken } },
    ),

  createWhisper: (
    pinToken: string,
    payload: {
      childId: string;
      scope: WhisperScope;
      characterId?: string | null;
      goal: string;
      expiresAt?: string | null;
    },
  ) =>
    requestJson<{ whisper: WhisperTaskDTO }>('/api/parent/whispers', {
      method: 'POST',
      headers: { 'x-parent-pin-token': pinToken },
      body: JSON.stringify(payload),
    }),

  updateWhisper: (
    pinToken: string,
    whisperId: string,
    patch: { goal?: string; status?: WhisperStatus; expiresAt?: string | null },
  ) =>
    requestJson<{ whisper: WhisperTaskDTO }>(`/api/parent/whispers/${whisperId}`, {
      method: 'PATCH',
      headers: { 'x-parent-pin-token': pinToken },
      body: JSON.stringify(patch),
    }),

  deleteWhisper: (pinToken: string, whisperId: string) =>
    requestJson<{ ok: boolean }>(`/api/parent/whispers/${whisperId}`, {
      method: 'DELETE',
      headers: { 'x-parent-pin-token': pinToken },
    }),

  // ==========================================
  // Phase 1b: Parent Character Workshop
  // ==========================================
  getParentCharacters: (pinToken: string, childId?: string) =>
    requestJson<{ characters: ParentCharacterDTO[] }>(
      `/api/parent/characters${childId ? `?childId=${encodeURIComponent(childId)}` : ''}`,
      {
        headers: { 'x-parent-pin-token': pinToken },
      },
    ),

  generateCharacterDraft: (
    pinToken: string,
    payload: {
      prompt?: string;
      revisionInstruction?: string;
      currentDraft?: Partial<Omit<CharacterDraftDTO, 'lore'>> & { lore?: Partial<CharacterLore> };
    },
  ) =>
    requestJson<{ result: CharacterGenerationResultDTO }>('/api/parent/characters/generate-draft', {
      method: 'POST',
      headers: { 'x-parent-pin-token': pinToken },
      body: JSON.stringify(payload),
    }),

  createCharacter: (
    pinToken: string,
    payload: {
      name: string;
      slug?: string;
      voiceId: string;
      lore: CharacterLore;
      modelOverride?: CharacterModelOverrideConfig | null;
    },
  ) =>
    requestJson<{ character: ParentCharacterDTO }>('/api/parent/characters', {
      method: 'POST',
      headers: { 'x-parent-pin-token': pinToken },
      body: JSON.stringify(payload),
    }),

  updateCharacter: (
    pinToken: string,
    characterId: string,
    patch: {
      name?: string;
      voiceId?: string;
      lore?: CharacterLore;
      modelOverride?: CharacterModelOverrideConfig | null;
      isActive?: boolean;
    },
  ) =>
    requestJson<{ character: ParentCharacterDTO }>(`/api/parent/characters/${characterId}`, {
      method: 'PATCH',
      headers: { 'x-parent-pin-token': pinToken },
      body: JSON.stringify(patch),
    }),

  deleteCharacter: (pinToken: string, characterId: string) =>
    requestJson<{ ok: boolean; deletedId: string }>(`/api/parent/characters/${characterId}`, {
      method: 'DELETE',
      headers: { 'x-parent-pin-token': pinToken },
    }),

  resetCharacterMemory: (pinToken: string, characterId: string, childId?: string) =>
    requestJson<ResetCharacterMemoryResultDTO>(
      `/api/parent/characters/${characterId}/reset-memory`,
      {
        method: 'POST',
        headers: { 'x-parent-pin-token': pinToken },
        body: JSON.stringify(childId ? { childId } : {}),
      },
    ),

  generateCharacterAvatars: (pinToken: string, characterId: string) =>
    requestJson<{ character: ParentCharacterDTO }>(
      `/api/parent/characters/${characterId}/generate-avatars`,
      {
        method: 'POST',
        headers: { 'x-parent-pin-token': pinToken },
        body: JSON.stringify({}),
      },
    ),

  previewCharacterAvatars: (
    pinToken: string,
    characterId: string,
    payload: {
      appearancePrompt?: string;
      styleTags?: string[];
      currentDraft?: AvatarSvgDraft;
      revisionInstruction?: string;
      targetExpression?: CharacterExpression | 'all';
      useFallbackTemplate?: boolean;
    },
  ) =>
    requestJson<{ preview: AvatarGenerationPreviewDTO }>(
      `/api/parent/characters/${characterId}/avatars/preview`,
      {
        method: 'POST',
        headers: { 'x-parent-pin-token': pinToken },
        body: JSON.stringify(payload),
      },
    ),

  applyCharacterAvatars: (
    pinToken: string,
    characterId: string,
    payload: {
      draft: AvatarSvgDraft;
      appearancePrompt?: string;
    },
  ) =>
    requestJson<{ character: ParentCharacterDTO }>(
      `/api/parent/characters/${characterId}/avatars/apply`,
      {
        method: 'POST',
        headers: { 'x-parent-pin-token': pinToken },
        body: JSON.stringify(payload),
      },
    ),

  resetBuiltinCharacterAvatars: (pinToken: string, characterId: string) =>
    requestJson<{ character: ParentCharacterDTO }>(
      `/api/parent/characters/${characterId}/avatars/reset-builtin`,
      {
        method: 'POST',
        headers: { 'x-parent-pin-token': pinToken },
        body: JSON.stringify({}),
      },
    ),

  uploadCharacterAvatar: (
    pinToken: string,
    characterId: string,
    expression: CharacterExpression,
    dataUrl: string,
  ) =>
    requestJson<{ character: ParentCharacterDTO }>(
      `/api/parent/characters/${characterId}/avatar`,
      {
        method: 'POST',
        headers: { 'x-parent-pin-token': pinToken },
        body: JSON.stringify({ expression, dataUrl }),
      },
    ),

  // ==========================================
  // Model & Voice Configuration Center
  // ==========================================
  getModelSettings: (pinToken: string) =>
    requestJson<ModelSettingsPublicDTO>('/api/parent/model-settings', {
      headers: { 'x-parent-pin-token': pinToken },
    }),

  updateModelSettings: (pinToken: string, payload: ModelSettingsUpdateInput) =>
    requestJson<ModelSettingsPublicDTO>('/api/parent/model-settings', {
      method: 'PUT',
      headers: { 'x-parent-pin-token': pinToken },
      body: JSON.stringify(payload),
    }),

  testModelConnection: (
    pinToken: string,
    payload: {
      slotId?: ModelSlotId;
      providerId?: string;
      modelId?: string;
      thinkingLevel?: ModelThinkingLevel;
    },
  ) =>
    requestJson<ModelConnectionTestResultDTO>('/api/parent/model-settings/test', {
      method: 'POST',
      headers: { 'x-parent-pin-token': pinToken },
      body: JSON.stringify(payload),
    }),

  testVoiceConnection: (pinToken: string) =>
    requestJson<VoiceConnectionTestResultDTO>('/api/parent/model-settings/test-voice', {
      method: 'POST',
      headers: { 'x-parent-pin-token': pinToken },
      body: JSON.stringify({}),
    }),

  // ==========================================
  // Remote MCP Tools Configuration
  // ==========================================
  getMcpSettings: (pinToken: string) =>
    requestJson<McpSettingsPublicDTO>('/api/parent/mcp-settings', {
      headers: { 'x-parent-pin-token': pinToken },
    }),

  saveMcpSettings: (pinToken: string, payload: McpSettingsUpdateInput) =>
    requestJson<McpSettingsPublicDTO>('/api/parent/mcp-settings', {
      method: 'PUT',
      headers: { 'x-parent-pin-token': pinToken },
      body: JSON.stringify(payload),
    }),

  testMcpServer: (
    pinToken: string,
    payload: { serverId?: string; server?: McpServerInput },
  ) =>
    requestJson<{ result: McpConnectionTestResultDTO; settings: McpSettingsPublicDTO }>(
      '/api/parent/mcp-settings/test',
      {
        method: 'POST',
        headers: { 'x-parent-pin-token': pinToken },
        body: JSON.stringify(payload),
      },
    ),

  // ==========================================
  // Full System Config Export / Import
  // ==========================================
  exportFullConfig: (pinToken: string) =>
    requestJson<BuddyConfigBundle>('/api/parent/config/export', {
      headers: { 'x-parent-pin-token': pinToken },
    }),

  importFullConfig: (
    pinToken: string,
    bundle: BuddyConfigBundle,
    options: ConfigImportOptions,
  ) =>
    requestJson<ConfigImportResultDTO>('/api/parent/config/import', {
      method: 'POST',
      headers: { 'x-parent-pin-token': pinToken },
      body: JSON.stringify({ bundle, options }),
    }),

  // ==========================================
  // Security Credentials (Family Password & Parent PIN)
  // ==========================================
  updateSecurityCredentials: (
    pinToken: string,
    payload: {
      currentPin: string;
      newPin?: string;
      newFamilyPassword?: string;
    },
  ) =>
    requestJson<{ ok: boolean; updatedPin: boolean; updatedFamilyPassword: boolean }>(
      '/api/parent/security/credentials',
      {
        method: 'PUT',
        headers: { 'x-parent-pin-token': pinToken },
        body: JSON.stringify(payload),
      },
    ),

  updateDebugPanelEnabled: (pinToken: string, enabled: boolean) =>
    requestJson<{ ok: boolean; enabled: boolean }>('/api/parent/debug-panel', {
      method: 'PUT',
      headers: { 'x-parent-pin-token': pinToken },
      body: JSON.stringify({ enabled }),
    }),
};
