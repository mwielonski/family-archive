import crypto from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { invites, users, type UserRole, type UserStatus } from '@familytree/schema';
import type { FastifyRequest } from 'fastify';
import type { Db } from '../db/index.js';
import type { AppConfig } from '../config.js';
import type { AuthAdapter, VerifiedAgent } from '../adapters/auth.js';
import { ApiError } from '../utils/errors.js';
import { sha256Hex } from '../utils/hash.js';
import { writeAuditEvent } from './audit.js';

export interface AuthenticatedUser {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  status: UserStatus;
  betaFeatures: boolean;
  personId: string | null;
}

interface CachedUser {
  user: AuthenticatedUser;
  cachedAt: number;
}

const USER_CACHE_TTL_MS = 30_000; // <= 60s requirement (§5.6)

export class AuthService {
  private readonly userCache = new Map<string, CachedUser>();

  constructor(
    private readonly db: Db,
    private readonly config: AppConfig,
    private readonly authAdapter: AuthAdapter,
  ) {}

  invalidateUserCache(userId?: string): void {
    if (userId) {
      this.userCache.delete(userId);
    } else {
      this.userCache.clear();
    }
  }

  async authenticateUser(req: FastifyRequest): Promise<AuthenticatedUser> {
    const identity = await this.authAdapter.verifyUserToken(req);
    const email = identity.email.toLowerCase();

    // Check short-lived cache for active users (<= 60s enforcement on disable)
    const cached = this.userCache.get(identity.uid);
    if (cached && Date.now() - cached.cachedAt < USER_CACHE_TTL_MS) {
      if (cached.user.status === 'disabled') {
        throw new ApiError(403, 'urn:familytree:auth:disabled', 'Account Disabled', 'This account has been disabled.');
      }
      return cached.user;
    }

    // Look up existing user by UID or email
    let [existing] = await this.db.select().from(users).where(eq(users.id, identity.uid)).limit(1);
    if (!existing) {
      [existing] = await this.db.select().from(users).where(eq(users.email, email)).limit(1);
    }

    if (existing) {
      if (existing.status === 'disabled') {
        throw new ApiError(403, 'urn:familytree:auth:disabled', 'Account Disabled', 'This account has been disabled.');
      }
      const now = new Date();
      try {
        await this.db.update(users).set({ lastSeenAt: now }).where(eq(users.id, existing.id));
      } catch {
        // Non-fatal: keep authentication available even if lastSeenAt update fails
      }
      const user: AuthenticatedUser = {
        id: existing.id,
        email: existing.email,
        displayName: existing.displayName,
        role: existing.role,
        status: existing.status,
        betaFeatures: Boolean(existing.betaFeatures),
        personId: existing.personId,
      };
      this.userCache.set(identity.uid, { user, cachedAt: Date.now() });
      return user;
    }

    // Admin bootstrap (§5.3)
    if (this.config.adminEmails.includes(email)) {
      const [created] = await this.db
        .insert(users)
        .values({
          id: identity.uid,
          email,
          displayName: identity.displayName || 'Archive Admin',
          role: 'admin',
          status: 'active',
          lastSeenAt: new Date(),
        })
        .returning();
      await this.authAdapter.setCustomRoleClaim(created.id, 'admin');
      await writeAuditEvent(this.db, {
        actorType: 'system',
        actorId: 'bootstrap',
        action: 'user.bootstrap_admin',
        entityType: 'user',
        entityId: created.id,
        detail: { email },
      });
      const user: AuthenticatedUser = {
        id: created.id,
        email: created.email,
        displayName: created.displayName,
        role: created.role,
        status: created.status,
        betaFeatures: Boolean(created.betaFeatures),
        personId: created.personId,
      };
      this.userCache.set(identity.uid, { user, cachedAt: Date.now() });
      return user;
    }

    // Invite-only enrollment (§5.2): check for a pending non-expired invite matching email
    const [pendingInvite] = await this.db
      .select()
      .from(invites)
      .where(and(eq(invites.email, email), eq(invites.status, 'pending')))
      .limit(1);

    if (pendingInvite) {
      if (pendingInvite.expiresAt.getTime() < Date.now()) {
        await this.db
          .update(invites)
          .set({ status: 'expired', updatedAt: new Date() })
          .where(eq(invites.id, pendingInvite.id));
        throw new ApiError(
          403,
          'urn:familytree:auth:invite-expired',
          'Invite Expired',
          'Your invitation has expired. Please ask an archive admin for a new invite link.',
        );
      }

      const [created] = await this.db
        .insert(users)
        .values({
          id: identity.uid,
          email,
          displayName: identity.displayName || email.split('@')[0],
          role: pendingInvite.role,
          status: 'active',
          invitedBy: pendingInvite.createdBy,
          lastSeenAt: new Date(),
        })
        .returning();

      await this.db
        .update(invites)
        .set({
          status: 'consumed',
          consumedBy: created.id,
          updatedAt: new Date(),
        })
        .where(eq(invites.id, pendingInvite.id));

      await this.authAdapter.setCustomRoleClaim(created.id, created.role);
      await writeAuditEvent(this.db, {
        actorType: 'user',
        actorId: created.id,
        action: 'invite.consume',
        entityType: 'invite',
        entityId: pendingInvite.id,
        detail: { email, role: created.role },
      });

      const user: AuthenticatedUser = {
        id: created.id,
        email: created.email,
        displayName: created.displayName,
        role: created.role,
        status: created.status,
        betaFeatures: Boolean(created.betaFeatures),
        personId: created.personId,
      };
      this.userCache.set(identity.uid, { user, cachedAt: Date.now() });
      return user;
    }

    // Uninvited identity — strictly denied (§5.2)
    throw new ApiError(
      403,
      'enrollment_required',
      'Invite Required',
      'This family archive is invite-only. Your email address does not match an active invitation.',
    );
  }

  async authenticateAgent(req: FastifyRequest): Promise<VerifiedAgent> {
    return this.authAdapter.verifyAgentRequest(req);
  }

  requireRole(user: AuthenticatedUser, allowed: UserRole[]): void {
    if (!allowed.includes(user.role)) {
      throw new ApiError(
        403,
        'urn:familytree:auth:forbidden',
        'Forbidden',
        `This action requires one of the following roles: ${allowed.join(', ')}.`,
      );
    }
  }

  async createInvite(adminUser: AuthenticatedUser, email: string, role: UserRole) {
    const normalizedEmail = email.toLowerCase().trim();
    const rawToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = sha256Hex(rawToken);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    const [invite] = await this.db
      .insert(invites)
      .values({
        email: normalizedEmail,
        role,
        tokenHash,
        status: 'pending',
        expiresAt,
        createdBy: adminUser.id,
      })
      .returning();

    await writeAuditEvent(this.db, {
      actorType: 'admin',
      actorId: adminUser.id,
      action: 'invite.create',
      entityType: 'invite',
      entityId: invite.id,
      detail: { email: normalizedEmail, role },
    });

    return { invite, rawToken };
  }

  async disableUser(adminUser: AuthenticatedUser, targetUserId: string) {
    const [updated] = await this.db
      .update(users)
      .set({ status: 'disabled', updatedAt: new Date() })
      .where(eq(users.id, targetUserId))
      .returning();

    if (!updated) {
      throw new ApiError(404, 'urn:familytree:not-found', 'Not Found', 'User not found.');
    }

    await this.authAdapter.setCustomRoleClaim(updated.id, null);
    this.invalidateUserCache(updated.id);

    await writeAuditEvent(this.db, {
      actorType: 'admin',
      actorId: adminUser.id,
      action: 'user.disable',
      entityType: 'user',
      entityId: updated.id,
      detail: { email: updated.email },
    });

    return updated;
  }
}
