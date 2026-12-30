import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load monorepo root .env first, then workspace-local .env if present
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config();

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  appOrigin: string;
  apiPublicUrl: string;
  databaseUrl: string;
  authMode: 'dev' | 'identity-platform';
  adminEmails: string[];
  agentServiceAccount: string;
  agentApiKey: string;
  localSigningSecret: string;
  storageMode: 'local' | 'gcs';
  localStorageDir: string;
  gcsMediaBucket: string;
  gcsExportsBucket: string;
  eventBusMode: 'local' | 'pubsub';
  pubsubTopicPrefix: string;
  emailMode: 'local' | 'resend' | 'sendgrid';
  emailFrom: string;
  resendApiKey: string;
  sendgridApiKey: string;
  aiMode: 'auto' | 'gemini' | 'mock';
  geminiApiKey: string;
  geminiChatModel: string;
  geminiEmbedModel: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const nodeEnv = (env.NODE_ENV as AppConfig['nodeEnv']) || 'development';
  const databaseUrl =
    nodeEnv === 'test'
      ? env.TEST_DATABASE_URL || 'pglite://memory'
      : env.DATABASE_URL || 'pglite://.local-storage/pgdata';

  const cfg: AppConfig = {
    nodeEnv,
    port: Number(env.PORT || 3001),
    appOrigin: env.APP_ORIGIN || 'http://localhost:5173',
    apiPublicUrl: env.API_PUBLIC_URL || `http://localhost:${env.PORT || 3001}`,
    databaseUrl,
    authMode: (env.AUTH_MODE as AppConfig['authMode']) || (nodeEnv === 'production' ? 'identity-platform' : 'dev'),
    adminEmails: (env.ADMIN_EMAILS || 'admin@example.com')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
    agentServiceAccount:
      env.AGENT_SERVICE_ACCOUNT || 'research-agent@familytree-prod.iam.gserviceaccount.com',
    agentApiKey: env.AGENT_API_KEY || 'dev-agent-key-change-in-prod',
    localSigningSecret: env.LOCAL_SIGNING_SECRET || 'dev-local-signing-secret-change-in-prod',
    storageMode: (env.STORAGE_MODE as AppConfig['storageMode']) || (nodeEnv === 'production' ? 'gcs' : 'local'),
    localStorageDir: env.LOCAL_STORAGE_DIR || '.local-storage',
    gcsMediaBucket: env.GCS_MEDIA_BUCKET || '',
    gcsExportsBucket: env.GCS_EXPORTS_BUCKET || '',
    eventBusMode: (env.EVENT_BUS_MODE as AppConfig['eventBusMode']) || (nodeEnv === 'production' ? 'pubsub' : 'local'),
    pubsubTopicPrefix: env.PUBSUB_TOPIC_PREFIX || 'familytree',
    emailMode: (env.EMAIL_MODE as AppConfig['emailMode']) || 'local',
    emailFrom: env.EMAIL_FROM || 'Family Archive <archive@example.com>',
    resendApiKey: env.RESEND_API_KEY || '',
    sendgridApiKey: env.SENDGRID_API_KEY || '',
    aiMode: (env.AI_MODE as AppConfig['aiMode']) || 'auto',
    geminiApiKey: env.GEMINI_API_KEY || '',
    geminiChatModel: env.GEMINI_CHAT_MODEL || 'gemini-2.5-flash',
    geminiEmbedModel: env.GEMINI_EMBED_MODEL || 'gemini-embedding-001',
  };

  // Fail-closed production guardrails
  if (cfg.nodeEnv === 'production') {
    if (cfg.authMode !== 'identity-platform') {
      throw new Error('SECURITY: AUTH_MODE must be "identity-platform" in production.');
    }
    if (cfg.agentApiKey === 'dev-agent-key-change-in-prod' || cfg.agentApiKey.length < 16) {
      throw new Error('SECURITY: AGENT_API_KEY must be a strong secret in production.');
    }
    if (cfg.localSigningSecret === 'dev-local-signing-secret-change-in-prod' || cfg.localSigningSecret.length < 16) {
      throw new Error('SECURITY: LOCAL_SIGNING_SECRET must be a strong secret in production.');
    }
  }

  return cfg;
}
