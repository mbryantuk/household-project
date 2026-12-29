const DataLoader = require('dataloader');
const { db } = require('../db/index');
const { users, userHouseholds } = require('../db/schema');
const { inArray, eq } = require('drizzle-orm');

/**
 * SECURITY: Safe user fields for client exposure
 * Excludes passwordHash, mfaSecret, currentChallenge, resetToken, resetTokenExpires, lastLoginIp
 */
const SAFE_USER_FIELDS = {
  id: users.id,
  email: users.email,
  username: users.username,
  systemRole: users.systemRole,
  defaultHouseholdId: users.defaultHouseholdId,
  lastHouseholdId: users.lastHouseholdId,
  isTest: users.isTest,
  isActive: users.isActive,
  isBeta: users.isBeta,
  mfaEnabled: users.mfaEnabled,
  allowedCountries: users.allowedCountries,
  version: users.version,
  firstName: users.firstName,
  lastName: users.lastName,
  avatar: users.avatar,
  dashboardLayout: users.dashboardLayout,
  stickyNote: users.stickyNote,
  budgetSettings: users.budgetSettings,
  theme: users.theme,
  customTheme: users.customTheme,
};

/**
 * Item 161: DataLoader Pattern
 * Standardizes batch fetching to solve N+1 query problems.
 */
class LoaderFactory {
  constructor() {
    this.loaders = new Map();
  }

  /**
   * Get or create a loader for users by ID
   * SECURITY: Returns only safe fields (no passwordHash, mfaSecret, etc.)
   */
  getUsersLoader() {
    if (!this.loaders.has('users')) {
      this.loaders.set(
        'users',
        new DataLoader(async (ids) => {
          const results = await db
            .select(SAFE_USER_FIELDS)
            .from(users)
            .where(inArray(users.id, ids));
          const map = new Map(results.map((u) => [u.id, u]));
          return ids.map((id) => map.get(id) || null);
        })
      );
    }
    return this.loaders.get('users');
  }

  /**
   * Get or create a loader for household members
   * SECURITY: Returns only safe user fields
   */
  getMembersLoader() {
    if (!this.loaders.has('members')) {
      this.loaders.set(
        'members',
        new DataLoader(async (hhIds) => {
          const results = await db
            .select({
              householdId: userHouseholds.householdId,
              user: users,
            })
            .from(userHouseholds)
            .innerJoin(users, eq(users.id, userHouseholds.userId))
            .where(inArray(userHouseholds.householdId, hhIds));

          // Group users by householdId, filtering to safe fields
          const map = hhIds.reduce((acc, id) => ({ ...acc, [id]: [] }), {});
          results.forEach((row) => {
            const safeUser = {
              id: row.user.id,
              email: row.user.email,
              username: row.user.username,
              systemRole: row.user.systemRole,
              isActive: row.user.isActive,
              isBeta: row.user.isBeta,
              mfaEnabled: row.user.mfaEnabled,
              firstName: row.user.firstName,
              lastName: row.user.lastName,
              avatar: row.user.avatar,
            };
            map[row.householdId].push(safeUser);
          });

          return hhIds.map((id) => map[id]);
        })
      );
    }
    return this.loaders.get('members');
  }
}

module.exports = LoaderFactory;
