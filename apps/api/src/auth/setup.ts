/** First-run setup: until an admin exists, setup is open; afterwards it is sealed with 403. */
import { count, eq } from 'drizzle-orm';
import { users, type AppDb } from '@grabber/storage';
import { hashPassword } from './password.js';

export function userCount(db: AppDb): number {
  const rows = db.select({ value: count() }).from(users).all();
  return rows[0]?.value ?? 0;
}

export function findUserByUsername(db: AppDb, username: string) {
  const rows = db.select().from(users).where(eq(users.username, username)).limit(1).all();
  return rows[0] ?? null;
}

export async function createFirstAdmin(
  db: AppDb,
  input: { username: string; password: string; displayName?: string | null; email?: string | null },
): Promise<{ id: number; username: string; role: string }> {
  const passwordHash = await hashPassword(input.password);
  const rows = db
    .insert(users)
    .values({
      username: input.username,
      displayName: input.displayName ?? null,
      email: input.email ?? null,
      passwordHash,
      role: 'admin',
    })
    .returning({ id: users.id, username: users.username, role: users.role })
    .all();
  return rows[0]!;
}
