import type {
  OpeningReview,
  OpeningSettings,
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
  CharacterVoicePreviewDTO,
  ChildProfileDTO,
  ConfigImportOptions,
  ConfigImportResultDTO,
  ExplorationCardDTO,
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
  SessionSummaryDTO,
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

export function debugHeaders(): Record<string, string> {
  return activeParentPinToken ? { [PARENT_PIN_HEADER]: activeParentPinToken } : {};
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

const enc = encodeURIComponent;

function requestParentJson<T>(
  pinToken: string,
  url: string,
  init: RequestInit = {},
): Promise<T> {
  return requestJson<T>(url, {
    ...init,
    headers: {
      ...(init.headers as Record<string, string> | undefined),
      'x-parent-pin-token': pinToken,
    },
  });
}

export const api = {
  openings: (pinToken: string, update?: { settings: OpeningSettings } | { id: string; status: 'approved' | 'rejected' }) =>
    requestParentJson<OpeningReview>(pinToken, '/api/parent/openings',
      update ? { method: 'POST', body: JSON.stringify(update) } : {}),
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
    requestJson<{ ok: boolean }>(`/api/children/${enc(childId)}/verify-pin`, {
      method: 'POST',
      body: JSON.stringify({ pin }),
    }),

  updateSubtitleMode: (childId: string, subtitleMode: SubtitleMode) =>
    requestJson<{ ok: boolean; subtitleMode: SubtitleMode }>(
      `/api/children/${enc(childId)}/subtitle-mode`,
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
    }>(`/api/children/${enc(childId)}/characters`),

  retryReviews: (pinToken: string, childId: string) =>
    requestParentJson<{ queued: number }>(pinToken, `/api/parent/children/${enc(childId)}/retry-reviews`, { method: 'POST' }),

  getParentDashboard: (pinToken: string, childId?: string) =>
    requestParentJson<ParentDashboardDTO>(
      pinToken,
      `/api/parent/dashboard${childId ? `?childId=${enc(childId)}` : ''}`,
    ),

  getParentSessions: (
    pinToken: string,
    childId: string,
    opts?: { limit?: number; cursor?: string },
  ) => {
    const params = new URLSearchParams({ childId });
    if (opts?.limit) params.set('limit', String(opts.limit));
    if (opts?.cursor) params.set('cursor', opts.cursor);
    return requestParentJson<{
      sessions: SessionSummaryDTO[];
      hasMore: boolean;
      nextCursor: string | null;
    }>(pinToken, `/api/parent/sessions?${params.toString()}`);
  },

  getParentAlerts: (
    pinToken: string,
    childId?: string,
    opts?: { status?: 'all' | 'unresolved' | 'resolved'; limit?: number; cursor?: string },
  ) => {
    const params = new URLSearchParams();
    if (childId) params.set('childId', childId);
    if (opts?.status && opts.status !== 'all') params.set('status', opts.status);
    if (opts?.limit) params.set('limit', String(opts.limit));
    if (opts?.cursor) params.set('cursor', opts.cursor);
    const qs = params.toString();
    return requestParentJson<{
      alerts: SafetyAlertDTO[];
      hasMore: boolean;
      nextCursor: string | null;
    }>(pinToken, `/api/parent/alerts${qs ? `?${qs}` : ''}`);
  },

  resolveAlert: (pinToken: string, alertId: string) =>
    requestParentJson<{ ok: boolean }>(pinToken, `/api/parent/alerts/${enc(alertId)}/resolve`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  getAuditSessionMessages: (
    pinToken: string,
    sessionId: string,
    opts?: { limit?: number; cursor?: string },
  ) => {
    const params = new URLSearchParams();
    if (opts?.limit) params.set('limit', String(opts.limit));
    if (opts?.cursor) params.set('cursor', opts.cursor);
    const qs = params.toString();
    return requestParentJson<{
      messages: AuditMessageDTO[];
      hasMore: boolean;
      nextCursor: string | null;
    }>(pinToken, `/api/parent/audit/sessions/${enc(sessionId)}/messages${qs ? `?${qs}` : ''}`);
  },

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
    requestParentJson<{ child: ChildProfileDTO }>(pinToken, '/api/parent/children', {
      method: 'POST',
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
    requestParentJson<{ ok: boolean; child?: ChildProfileDTO; familyTimezone?: string }>(
      pinToken,
      `/api/parent/children/${enc(childId)}`,
      {
        method: 'PUT',
        body: JSON.stringify(data),
      },
    ),

  deleteChild: (pinToken: string, childId: string) =>
    requestParentJson<{ ok: boolean; deletedId: string }>(
      pinToken,
      `/api/parent/children/${enc(childId)}`,
      { method: 'DELETE' },
    ),

  setChildCharacterVisibility: (
    pinToken: string,
    childId: string,
    characterId: string,
    visible: boolean,
  ) =>
    requestParentJson<{ ok: boolean; visible: boolean; hiddenCharacterIds: string[] }>(
      pinToken,
      `/api/parent/children/${enc(childId)}/characters/${enc(characterId)}/visibility`,
      {
        method: 'PUT',
        body: JSON.stringify({ visible }),
      },
    ),

  extendChildTime: (pinToken: string, childId: string, minutes = 15) =>
    requestParentJson<{ ok: boolean; tempExtensionUntil: string }>(
      pinToken,
      `/api/parent/children/${enc(childId)}/extend`,
      {
        method: 'POST',
        body: JSON.stringify({ minutes }),
      },
    ),

  // Child Exploration Archive
  getCharacterArchive: (
    childId: string,
    characterId: string,
    opts?: { limit?: number; cursor?: string },
  ) => {
    const params = new URLSearchParams();
    if (opts?.limit) params.set('limit', String(opts.limit));
    if (opts?.cursor) params.set('cursor', opts.cursor);
    const qs = params.toString();
    return requestJson<{ archive: CharacterArchiveDTO }>(
      `/api/children/${enc(childId)}/characters/${enc(characterId)}/archive${qs ? `?${qs}` : ''}`,
    );
  },

  getExplorationCard: (childId: string, cardId: string) =>
    requestJson<{ card: ExplorationCardDTO }>(
      `/api/children/${enc(childId)}/cards/${enc(cardId)}`,
    ),

  deleteExplorationCard: (childId: string, cardId: string) =>
    requestJson<{ ok: boolean }>(`/api/children/${enc(childId)}/cards/${enc(cardId)}`, {
      method: 'DELETE',
    }),

  // Parent Manager AI
  getManagerMessages: (
    pinToken: string,
    childId: string,
    opts?: { limit?: number; before?: string },
  ) => {
    const params = new URLSearchParams({ childId });
    if (opts?.limit) params.set('limit', String(opts.limit));
    if (opts?.before) params.set('before', opts.before);
    return requestParentJson<{
      messages: ManagerMessageDTO[];
      hasMore: boolean;
      nextCursor: string | null;
    }>(pinToken, `/api/parent/manager/messages?${params.toString()}`);
  },

  sendManagerMessage: (pinToken: string, childId: string, message: string) =>
    requestParentJson<{ userMessage: ManagerMessageDTO; replyMessage: ManagerMessageDTO }>(
      pinToken,
      '/api/parent/manager/chat',
      {
        method: 'POST',
        body: JSON.stringify({ childId, message }),
      },
    ),

  clearManagerMessages: (pinToken: string, childId: string) =>
    requestParentJson<{ ok: boolean }>(
      pinToken,
      `/api/parent/manager/messages?childId=${enc(childId)}`,
      { method: 'DELETE' },
    ),

  // Parent Whispers Board
  getWhispers: (
    pinToken: string,
    childId: string,
    opts?: { status?: 'all' | 'active' | 'archived'; limit?: number; cursor?: string },
  ) => {
    const params = new URLSearchParams({ childId });
    if (opts?.status && opts.status !== 'all') params.set('status', opts.status);
    if (opts?.limit) params.set('limit', String(opts.limit));
    if (opts?.cursor) params.set('cursor', opts.cursor);
    return requestParentJson<{
      whispers: WhisperTaskDTO[];
      hasMore: boolean;
      nextCursor: string | null;
    }>(pinToken, `/api/parent/whispers?${params.toString()}`);
  },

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
    requestParentJson<{ whisper: WhisperTaskDTO }>(pinToken, '/api/parent/whispers', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateWhisper: (
    pinToken: string,
    whisperId: string,
    patch: { goal?: string; status?: WhisperStatus; expiresAt?: string | null },
  ) =>
    requestParentJson<{ whisper: WhisperTaskDTO }>(
      pinToken,
      `/api/parent/whispers/${enc(whisperId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      },
    ),

  deleteWhisper: (pinToken: string, whisperId: string) =>
    requestParentJson<{ ok: boolean }>(pinToken, `/api/parent/whispers/${enc(whisperId)}`, {
      method: 'DELETE',
    }),

  // Parent Character Workshop
  getParentCharacters: (pinToken: string, childId?: string) =>
    requestParentJson<{ characters: ParentCharacterDTO[] }>(
      pinToken,
      `/api/parent/characters${childId ? `?childId=${enc(childId)}` : ''}`,
    ),

  generateCharacterDraft: (
    pinToken: string,
    payload: {
      prompt?: string;
      revisionInstruction?: string;
      currentDraft?: Partial<Omit<CharacterDraftDTO, 'lore'>> & { lore?: Partial<CharacterLore> };
    },
  ) =>
    requestParentJson<{ result: CharacterGenerationResultDTO }>(
      pinToken,
      '/api/parent/characters/generate-draft',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),

  previewCharacterVoice: (
    pinToken: string,
    payload: {
      voiceId: string;
      text?: string;
    },
    signal?: AbortSignal,
  ) =>
    requestParentJson<CharacterVoicePreviewDTO>(
      pinToken,
      '/api/parent/characters/voice-preview',
      {
        method: 'POST',
        body: JSON.stringify(payload),
        signal,
      },
    ),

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
    requestParentJson<{ character: ParentCharacterDTO }>(pinToken, '/api/parent/characters', {
      method: 'POST',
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
    requestParentJson<{ character: ParentCharacterDTO }>(
      pinToken,
      `/api/parent/characters/${enc(characterId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      },
    ),

  deleteCharacter: (pinToken: string, characterId: string) =>
    requestParentJson<{ ok: boolean; deletedId: string }>(
      pinToken,
      `/api/parent/characters/${enc(characterId)}`,
      { method: 'DELETE' },
    ),

  resetCharacterMemory: (pinToken: string, characterId: string, childId?: string) =>
    requestParentJson<ResetCharacterMemoryResultDTO>(
      pinToken,
      `/api/parent/characters/${enc(characterId)}/reset-memory`,
      {
        method: 'POST',
        body: JSON.stringify(childId ? { childId } : {}),
      },
    ),

  generateCharacterAvatars: (pinToken: string, characterId: string) =>
    requestParentJson<{ character: ParentCharacterDTO }>(
      pinToken,
      `/api/parent/characters/${enc(characterId)}/generate-avatars`,
      {
        method: 'POST',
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
    requestParentJson<{ preview: AvatarGenerationPreviewDTO }>(
      pinToken,
      `/api/parent/characters/${enc(characterId)}/avatars/preview`,
      {
        method: 'POST',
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
    requestParentJson<{ character: ParentCharacterDTO }>(
      pinToken,
      `/api/parent/characters/${enc(characterId)}/avatars/apply`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),

  resetBuiltinCharacterAvatars: (pinToken: string, characterId: string) =>
    requestParentJson<{ character: ParentCharacterDTO }>(
      pinToken,
      `/api/parent/characters/${enc(characterId)}/avatars/reset-builtin`,
      {
        method: 'POST',
        body: JSON.stringify({}),
      },
    ),

  uploadCharacterAvatar: (
    pinToken: string,
    characterId: string,
    expression: CharacterExpression,
    dataUrl: string,
  ) =>
    requestParentJson<{ character: ParentCharacterDTO }>(
      pinToken,
      `/api/parent/characters/${enc(characterId)}/avatar`,
      {
        method: 'POST',
        body: JSON.stringify({ expression, dataUrl }),
      },
    ),

  // Model & Voice Configuration Center
  getModelSettings: (pinToken: string) =>
    requestParentJson<ModelSettingsPublicDTO>(pinToken, '/api/parent/model-settings'),

  updateModelSettings: (pinToken: string, payload: ModelSettingsUpdateInput) =>
    requestParentJson<ModelSettingsPublicDTO>(pinToken, '/api/parent/model-settings', {
      method: 'PUT',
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
    requestParentJson<ModelConnectionTestResultDTO>(pinToken, '/api/parent/model-settings/test', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  testVoiceConnection: (pinToken: string) =>
    requestParentJson<VoiceConnectionTestResultDTO>(
      pinToken,
      '/api/parent/model-settings/test-voice',
      {
        method: 'POST',
        body: JSON.stringify({}),
      },
    ),

  // Remote MCP Tools Configuration
  getMcpSettings: (pinToken: string) =>
    requestParentJson<McpSettingsPublicDTO>(pinToken, '/api/parent/mcp-settings'),

  saveMcpSettings: (pinToken: string, payload: McpSettingsUpdateInput) =>
    requestParentJson<McpSettingsPublicDTO>(pinToken, '/api/parent/mcp-settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  testMcpServer: (
    pinToken: string,
    payload: { serverId?: string; server?: McpServerInput },
  ) =>
    requestParentJson<{ result: McpConnectionTestResultDTO; settings: McpSettingsPublicDTO }>(
      pinToken,
      '/api/parent/mcp-settings/test',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),

  // Full System Config Export / Import
  exportFullConfig: (pinToken: string, includeSecrets = false) =>
    requestParentJson<BuddyConfigBundle>(pinToken, `/api/parent/config/export?includeSecrets=${includeSecrets}`),

  importFullConfig: (
    pinToken: string,
    bundle: BuddyConfigBundle,
    options: ConfigImportOptions,
  ) =>
    requestParentJson<ConfigImportResultDTO>(pinToken, '/api/parent/config/import', {
      method: 'POST',
      body: JSON.stringify({ bundle, options }),
    }),

  // Security Credentials (Family Password & Parent PIN)
  updateSecurityCredentials: (
    pinToken: string,
    payload: {
      currentPin: string;
      newPin?: string;
      newFamilyPassword?: string;
    },
  ) =>
    requestParentJson<{ ok: boolean; updatedPin: boolean; updatedFamilyPassword: boolean }>(
      pinToken,
      '/api/parent/security/credentials',
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      },
    ),

  updateDebugPanelEnabled: (pinToken: string, enabled: boolean) =>
    requestParentJson<{ ok: boolean; enabled: boolean }>(pinToken, '/api/parent/debug-panel', {
      method: 'PUT',
      body: JSON.stringify({ enabled }),
    }),
};
