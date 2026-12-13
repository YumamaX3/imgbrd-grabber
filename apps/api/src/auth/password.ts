/** Password hashing: bcryptjs at cost 12, minimum length 10. */
import bcrypt from 'bcryptjs';
import { AppError } from '@grabber/shared';

export const BCRYPT_COST = 12;
export const MIN_PASSWORD_LENGTH = 10;

export function assertPasswordPolicy(password: unknown): string {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    throw new AppError('VALIDATION', `Password must be at least ${MIN_PASSWORD_LENGTH} characters`, 422, {
      password: [`must be at least ${MIN_PASSWORD_LENGTH} characters`],
    });
  }
  return password;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = await bcrypt.genSalt(BCRYPT_COST);
  return bcrypt.hash(password, salt);
}

export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  if (!stored) return false;
  return bcrypt.compare(password, stored);
}
