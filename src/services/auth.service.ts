import bcrypt from 'bcryptjs';
import { prisma } from '../lib/prisma.js';
import type { RegisterInput, LoginInput } from '../schemas/auth.schema.js';

const SALT_ROUNDS = 10;

function toPublicUser(user: { id: string; email: string; fullName: string | null }) {
  return { id: user.id, email: user.email, fullName: user.fullName };
}

export async function register(input: RegisterInput) {
  const existing = await prisma.user.findUnique({ where: { email: input.email } });
  if (existing) {
    throw Object.assign(new Error('An account with this email already exists'), { statusCode: 409 });
  }

  const passwordHash = await bcrypt.hash(input.password, SALT_ROUNDS);
  const user = await prisma.user.create({
    data: {
      email: input.email,
      passwordHash,
      fullName: input.fullName,
    },
  });

  return toPublicUser(user);
}

export async function login(input: LoginInput) {
  const user = await prisma.user.findUnique({ where: { email: input.email } });
  if (!user) {
    throw Object.assign(new Error('Invalid email or password'), { statusCode: 401 });
  }

  const passwordMatches = await bcrypt.compare(input.password, user.passwordHash);
  if (!passwordMatches) {
    throw Object.assign(new Error('Invalid email or password'), { statusCode: 401 });
  }

  return toPublicUser(user);
}
