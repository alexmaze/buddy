import { z } from 'zod';

export const McpTransportSchema = z.enum(['auto', 'streamable-http', 'sse']);
export type McpTransport = z.infer<typeof McpTransportSchema>;

export const McpToolDefinitionSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(2000).default(''),
  inputSchema: z.record(z.string(), z.unknown()).default({ type: 'object', properties: {} }),
});
export type McpToolDefinition = z.infer<typeof McpToolDefinitionSchema>;

export const McpHeaderInputSchema = z.object({
  key: z.string().min(1).max(120),
  /** Empty/undefined when keepExisting is true preserves the stored header value. */
  value: z.string().max(4000).optional(),
  keepExisting: z.boolean().optional(),
});
export type McpHeaderInput = z.infer<typeof McpHeaderInputSchema>;

export interface McpHeaderPublicDTO {
  key: string;
  value: string;
  valueMasked: string;
  isSecret: boolean;
  hasValue: boolean;
}

const McpHttpUrlSchema = z
  .string()
  .min(1)
  .max(1000)
  .refine((v) => /^https?:\/\//i.test(v.trim()), {
    message: 'MCP 服务地址必须以 http:// 或 https:// 开头',
  });

export const McpServerInputSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(80),
  enabled: z.boolean().default(true),
  transport: McpTransportSchema.default('auto'),
  url: McpHttpUrlSchema,
  headers: z.array(McpHeaderInputSchema).default([]),
  timeoutMs: z.number().int().min(1000).max(120_000).default(15_000),
  lastSyncedAt: z.string().nullable().optional(),
  disabledTools: z.array(z.string().min(1).max(120)).default([]),
});
export type McpServerInput = z.infer<typeof McpServerInputSchema>;

export interface McpServerStoredConfig {
  id: string;
  name: string;
  enabled: boolean;
  transport: McpTransport;
  url: string;
  headers: Record<string, string>;
  timeoutMs: number;
  disabledTools: string[];
  cachedTools: McpToolDefinition[];
  lastSyncedAt: string | null;
  lastError: string | null;
}

export interface McpServerPublicDTO {
  id: string;
  name: string;
  enabled: boolean;
  transport: McpTransport;
  url: string;
  headers: McpHeaderPublicDTO[];
  timeoutMs: number;
  disabledTools: string[];
  cachedTools: McpToolDefinition[];
  lastSyncedAt: string | null;
  lastError: string | null;
}

export const McpSettingsUpdateSchema = z.object({
  servers: z
    .array(McpServerInputSchema)
    .max(30)
    .refine(
      (list) => new Set(list.map((s) => s.id.trim())).size === list.length,
      { message: 'MCP 服务 ID 不能重复' },
    ),
});
export type McpSettingsUpdateInput = z.infer<typeof McpSettingsUpdateSchema>;

export interface McpSettingsPublicDTO {
  servers: McpServerPublicDTO[];
}

export interface McpConnectionTestResultDTO {
  ok: boolean;
  latencyMs: number;
  resolvedTransport?: 'streamable-http' | 'sse';
  tools: McpToolDefinition[];
  error?: string;
}

export const ExportedMcpServerSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(80),
  enabled: z.boolean().default(true),
  transport: McpTransportSchema.default('auto'),
  url: McpHttpUrlSchema,
  headers: z.record(z.string(), z.string()).default({}),
  timeoutMs: z.number().int().min(1000).max(120_000).default(15_000),
  disabledTools: z.array(z.string()).default([]),
  cachedTools: z.array(McpToolDefinitionSchema).default([]),
});
export type ExportedMcpServer = z.infer<typeof ExportedMcpServerSchema>;
