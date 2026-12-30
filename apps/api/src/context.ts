import type { AppConfig } from './config.js';
import type { Db, DbHandle } from './db/index.js';
import type { AuthAdapter } from './adapters/auth.js';
import type { StorageAdapter } from './adapters/storage.js';
import type { EventBusAdapter } from './adapters/eventBus.js';
import type { EmailAdapter } from './adapters/email.js';
import type { AiAdapter } from './adapters/ai.js';
import type { AuthService } from './services/authService.js';
import type { ArchiveIndexer } from './services/indexer.js';
import type { RagService } from './services/ragService.js';

export interface AppContext {
  config: AppConfig;
  dbHandle: DbHandle;
  db: Db;
  authAdapter: AuthAdapter;
  authService: AuthService;
  storage: StorageAdapter;
  eventBus: EventBusAdapter;
  email: EmailAdapter;
  ai: AiAdapter;
  indexer: ArchiveIndexer;
  ragService: RagService;
}
