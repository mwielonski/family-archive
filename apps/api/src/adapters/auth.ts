import crypto from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { OAuth2Client } from 'google-auth-library';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import type { UserRole } from '@familytree/schema';
import type { AppConfig } from '../config.js';
import { ApiError } from '../utils/errors.js';

/** Constant-time string comparison (hashes both inputs first so length never leaks). */
function safeSecretEqual(provided: string, expected: string): boolean {
  const a = crypto.createHash('sha256').update(provided).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

export interface VerifiedIdentity {
  uid: string;
  email: string;
  displayName: string;
  roleClaim?: UserRole;
  isAgent: false;
}

export interface VerifiedAgent {
  serviceAccount: string;
  agentId: string;
  isAgent: true;
}

export interface AuthAdapter {
  verifyUserToken(req: FastifyRequest): Promise<VerifiedIdentity>;
  verifyAgentRequest(req: FastifyRequest): Promise<VerifiedAgent>;
  setCustomRoleClaim(uid: string, role: UserRole | null): Promise<void>;
}

/**
 * DevAuthAdapter for local Phases 0–4 and automated tests.
 * Accepts:
 * - Authorization: Bearer dev:<uid>:<email>:<displayName>
 * - OR x-dev-user-email + optional x-dev-user-uid / x-dev-user-name headers
 * Agent requests require BOTH Authorization: Bearer agent:<saEmail> AND X-Agent-Key.
 */
export class DevAuthAdapter implements AuthAdapter {
  constructor(private readonly config: AppConfig) {}

  async verifyUserToken(req: FastifyRequest): Promise<VerifiedIdentity> {
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer dev:')) {
      const parts = authHeader.slice('Bearer dev:'.length).split(':');
      const [uid, email, ...nameParts] = parts;
      if (!uid || !email) {
        throw new ApiError(401, 'urn:familytree:auth:invalid-token', 'Unauthorized', 'Malformed dev bearer token.');
      }
      return {
        uid,
        email: email.toLowerCase(),
        displayName: nameParts.join(':') || email.split('@')[0],
        isAgent: false,
      };
    }

    const devEmail = req.headers['x-dev-user-email'];
    if (typeof devEmail === 'string' && devEmail.includes('@')) {
      const email = devEmail.toLowerCase().trim();
      const uid =
        (typeof req.headers['x-dev-user-uid'] === 'string' && req.headers['x-dev-user-uid']) ||
        `dev-${email.replace(/[^a-z0-9]/g, '-')}`;
      const displayName =
        (typeof req.headers['x-dev-user-name'] === 'string' && req.headers['x-dev-user-name']) ||
        email.split('@')[0];
      return { uid, email, displayName, isAgent: false };
    }

    throw new ApiError(401, 'urn:familytree:auth:missing-token', 'Unauthorized', 'Authentication required.');
  }

  async verifyAgentRequest(req: FastifyRequest): Promise<VerifiedAgent> {
    const apiKey = req.headers['x-agent-key'];
    const authHeader = req.headers.authorization;

    if (typeof apiKey !== 'string' || !safeSecretEqual(apiKey, this.config.agentApiKey)) {
      throw new ApiError(401, 'urn:familytree:auth:invalid-agent-key', 'Unauthorized', 'Missing or invalid X-Agent-Key.');
    }
    if (!authHeader?.startsWith('Bearer agent:')) {
      throw new ApiError(
        401,
        'urn:familytree:auth:invalid-agent-token',
        'Unauthorized',
        'Missing or invalid agent ID token.',
      );
    }
    const saEmail = authHeader.slice('Bearer agent:'.length).trim();
    if (saEmail !== this.config.agentServiceAccount) {
      throw new ApiError(
        403,
        'urn:familytree:auth:wrong-service-account',
        'Forbidden',
        'Service account email does not match AGENT_SERVICE_ACCOUNT.',
      );
    }
    return { serviceAccount: saEmail, agentId: 'claude', isAgent: true };
  }

  async setCustomRoleClaim(_uid: string, _role: UserRole | null): Promise<void> {
    // No-op in dev mode (DB role is authoritative)
  }
}

export class IdentityPlatformAuthAdapter implements AuthAdapter {
  private readonly oauthClient = new OAuth2Client();

  constructor(private readonly config: AppConfig) {
    if (getApps().length === 0) {
      initializeApp();
    }
  }

  async verifyUserToken(req: FastifyRequest): Promise<VerifiedIdentity> {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      throw new ApiError(401, 'urn:familytree:auth:missing-token', 'Unauthorized', 'Missing Bearer ID token.');
    }
    const token = authHeader.slice('Bearer '.length).trim();
    try {
      const decoded = await getAuth().verifyIdToken(token, true);
      if (!decoded.email) {
        throw new ApiError(401, 'urn:familytree:auth:no-email', 'Unauthorized', 'ID token does not contain an email.');
      }
      return {
        uid: decoded.uid,
        email: decoded.email.toLowerCase(),
        displayName: decoded.name || decoded.email.split('@')[0],
        roleClaim: decoded.role as UserRole | undefined,
        isAgent: false,
      };
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw new ApiError(401, 'urn:familytree:auth:invalid-token', 'Unauthorized', 'Invalid or expired ID token.');
    }
  }

  async verifyAgentRequest(req: FastifyRequest): Promise<VerifiedAgent> {
    const apiKey = req.headers['x-agent-key'];
    const authHeader = req.headers.authorization;

    if (typeof apiKey !== 'string' || !safeSecretEqual(apiKey, this.config.agentApiKey)) {
      throw new ApiError(401, 'urn:familytree:auth:invalid-agent-key', 'Unauthorized', 'Missing or invalid X-Agent-Key.');
    }
    if (!authHeader?.startsWith('Bearer ')) {
      throw new ApiError(401, 'urn:familytree:auth:missing-agent-token', 'Unauthorized', 'Missing Google ID token.');
    }
    const idToken = authHeader.slice('Bearer '.length).trim();
    try {
      const ticket = await this.oauthClient.verifyIdToken({
        idToken,
        audience: this.config.apiPublicUrl,
      });
      const payload = ticket.getPayload();
      if (!payload?.email || payload.email !== this.config.agentServiceAccount) {
        throw new ApiError(
          403,
          'urn:familytree:auth:wrong-service-account',
          'Forbidden',
          'Google ID token email does not match configured AGENT_SERVICE_ACCOUNT.',
        );
      }
      return { serviceAccount: payload.email, agentId: 'claude', isAgent: true };
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw new ApiError(401, 'urn:familytree:auth:invalid-agent-token', 'Unauthorized', 'Invalid Google SA ID token.');
    }
  }

  async setCustomRoleClaim(uid: string, role: UserRole | null): Promise<void> {
    await getAuth().setCustomUserClaims(uid, role ? { role } : {});
  }
}

export function createAuthAdapter(config: AppConfig): AuthAdapter {
  if (config.authMode === 'identity-platform') {
    return new IdentityPlatformAuthAdapter(config);
  }
  return new DevAuthAdapter(config);
}
