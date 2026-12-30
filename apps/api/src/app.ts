import fs from 'node:fs';
import path from 'node:path';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { ZodError } from 'zod';
import { loadConfig, type AppConfig } from './config.js';
import { createDb } from './db/index.js';
import { runMigrationsOnHandle } from './db/migrate.js';
import { createAuthAdapter } from './adapters/auth.js';
import { createStorageAdapter } from './adapters/storage.js';
import { createEventBusAdapter } from './adapters/eventBus.js';
import { createEmailAdapter } from './adapters/email.js';
import { createAiAdapter } from './adapters/ai.js';
import { AuthService } from './services/authService.js';
import { ArchiveIndexer } from './services/indexer.js';
import { RagService } from './services/ragService.js';
import type { AppContext } from './context.js';
import { ApiError, sendProblem } from './utils/errors.js';
import { registerIngestRoutes } from './routes/ingest.js';
import { registerReadRoutes } from './routes/read.js';
import { registerSubmissionRoutes } from './routes/submissions.js';
import { registerAgentRoutes } from './routes/agent.js';
import { registerAdminRoutes } from './routes/admin.js';

export async function buildApp(configOverrides?: Partial<AppConfig>) {
  const config: AppConfig = { ...loadConfig(), ...configOverrides };
  const dbHandle = await createDb(config.databaseUrl);
  await runMigrationsOnHandle(dbHandle);

  const authAdapter = createAuthAdapter(config);
  const authService = new AuthService(dbHandle.db, config, authAdapter);
  const storage = createStorageAdapter(config);
  const eventBus = createEventBusAdapter(config);
  const email = createEmailAdapter(config);
  const ai = createAiAdapter(config);
  const indexer = new ArchiveIndexer(dbHandle.db, ai);
  const ragService = new RagService(dbHandle, ai);

  const ctx: AppContext = {
    config,
    dbHandle,
    db: dbHandle.db,
    authAdapter,
    authService,
    storage,
    eventBus,
    email,
    ai,
    indexer,
    ragService,
  };

  const app = Fastify({
    bodyLimit: 2 * 1024 * 1024, // 2 MB default; bulk ingest overrides per-route to 50 MB
    trustProxy: config.nodeEnv === 'production',
    logger: config.nodeEnv === 'test' ? false : { level: 'info' },
  });

  if (config.nodeEnv !== 'test') {
    await app.register(rateLimit, {
      max: 120,
      timeWindow: '1 minute',
      errorResponseBuilder: (_req, context) => ({
        type: 'urn:familytree:rate-limit',
        title: 'Too Many Requests',
        status: 429,
        detail: `Rate limit exceeded. Try again in ${Math.ceil(context.ttl / 1000)} seconds.`,
      }),
    });
  }

  await app.register(cors, {
    origin: config.nodeEnv === 'production' ? config.appOrigin : true,
    credentials: true,
  });

  await app.register(helmet, {
    contentSecurityPolicy:
      config.nodeEnv === 'production'
        ? {
            directives: {
              defaultSrc: ["'self'"],
              scriptSrc: [
                "'self'",
                'https://apis.google.com',
                'https://*.firebaseapp.com',
              ],
              styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
              fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
              imgSrc: [
                "'self'",
                'data:',
                'blob:',
                'https://server.arcgisonline.com',
                'https://storage.googleapis.com',
                'https://lh3.googleusercontent.com',
              ],
              mediaSrc: ["'self'", 'https://storage.googleapis.com', 'blob:'],
              connectSrc: [
                "'self'",
                'https://identitytoolkit.googleapis.com',
                'https://securetoken.googleapis.com',
                'https://www.googleapis.com',
                'https://*.firebaseapp.com',
                'https://storage.googleapis.com',
                'https://server.arcgisonline.com',
              ],
              frameSrc: [
                "'self'",
                'https://*.firebaseapp.com',
                'https://accounts.google.com',
              ],
              frameAncestors: ["'none'"],
              objectSrc: ["'none'"],
              baseUri: ["'self'"],
              formAction: ["'self'"],
            },
          }
        : false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  });

  // §15: X-Robots-Tag: noindex on EVERY response
  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header('X-Robots-Tag', 'noindex, nofollow');
    return payload;
  });

  // RFC 9457 Problem Details error handler (§7)
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ApiError) {
      return sendProblem(reply, err);
    }
    if (err instanceof ZodError) {
      return sendProblem(reply, {
        type: 'urn:familytree:validation:schema',
        title: 'Validation Failed',
        status: 422,
        detail: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
        errors: err.issues,
      });
    }
    app.log.error(err);
    return sendProblem(reply, {
      type: 'urn:familytree:internal-error',
      title: 'Internal Server Error',
      status: 500,
      detail: config.nodeEnv === 'production' ? 'An unexpected error occurred.' : (err instanceof Error ? err.message : String(err)),
    });
  });

  // Public non-sensitive display labels loaded from archive.config.json / ARCHIVE_CONFIG_JSON
  app.get('/api/v1/public-config', async () => config.archiveConfig);

  // Health endpoint (§15 & Phase 0 acceptance)
  app.get('/healthz', async () => {
    const rows = await dbHandle.queryRaw<{ ok: number }>('SELECT 1 AS ok');
    return {
      status: rows[0]?.ok === 1 ? 'ok' : 'degraded',
      db_kind: dbHandle.kind,
      ai_mode: ai.mode,
      timestamp: new Date().toISOString(),
    };
  });

  // Encapsulated Fastify plugin scopes ensure agent preHandler hooks apply unconditionally
  // to every ingest/agent route regardless of URL percent-encoding.
  await app.register(async (ingestScope) => {
    await registerIngestRoutes(ingestScope, ctx);
  });
  await registerReadRoutes(app, ctx);
  await registerSubmissionRoutes(app, ctx);
  await app.register(async (agentScope) => {
    await registerAgentRoutes(agentScope, ctx);
  });
  await registerAdminRoutes(app, ctx);

  // Serve built SPA in production / single-container mode (§3.3)
  const spaDist = path.resolve(process.cwd(), '../../apps/web/dist');
  const altSpaDist = path.resolve(process.cwd(), 'apps/web/dist');
  const staticRoot = fs.existsSync(spaDist) ? spaDist : fs.existsSync(altSpaDist) ? altSpaDist : null;

  if (staticRoot) {
    await app.register(fastifyStatic, {
      root: staticRoot,
      prefix: '/',
      wildcard: false,
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) {
        return sendProblem(reply, {
          type: 'urn:familytree:not-found',
          title: 'Not Found',
          status: 404,
          detail: `Route ${req.method} ${req.url} not found.`,
        });
      }
      return reply.sendFile('index.html');
    });
  }

  app.addHook('onClose', async () => {
    await dbHandle.close();
  });

  return { app, ctx };
}
