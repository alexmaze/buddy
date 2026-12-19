import { registerOpeningRoutes } from './parent/openings.js';
import type { FastifyInstance } from 'fastify';
import type { ModelRuntimeResolver } from '../agent/modelFactory.js';
import type { AppConfig } from '../config.js';
import type { BuddyDB } from '../db/client.js';
import type { DebugRuntimeController } from '../debug/debugController.js';
import { requireParentPin } from '../services/authService.js';
import { registerParentCharacterRoutes } from './parent/characterRoutes.js';
import { registerParentChildRoutes } from './parent/childRoutes.js';
import { registerParentDashboardRoutes } from './parent/dashboardRoutes.js';
import { registerParentSettingsRoutes } from './parent/settingsRoutes.js';
import type { ParentRouteContext } from './parent/shared.js';
import { registerParentWhisperAndManagerRoutes } from './parent/whisperManagerRoutes.js';

export function registerParentRoutes(
  app: FastifyInstance,
  db: BuddyDB,
  config: AppConfig,
  modelResolver: ModelRuntimeResolver,
  forceMockAi = false,
  debugController?: DebugRuntimeController,
  wakeReviews?: () => void,
): void {
  const ctx: ParentRouteContext = {
    app,
    db,
    config,
    modelResolver,
    forceMockAi,
    debugController,
    wakeReviews,
    pinGuard: { preHandler: requireParentPin(db, config) },
  };

  registerOpeningRoutes(ctx);
  registerParentDashboardRoutes(ctx);
  registerParentChildRoutes(ctx);
  registerParentWhisperAndManagerRoutes(ctx);
  registerParentCharacterRoutes(ctx);
  registerParentSettingsRoutes(ctx);
}
