import type { FastifyInstance } from 'fastify';
import { changePasswordSchema, loginSchema, registerSchema, updateProfileSchema } from '@katha/shared';
import { config } from '../config.js';
import { hashPassword, signToken, verifyPassword } from '../lib/crypto.js';
import { prisma } from '../lib/db.js';
import { conflict, forbidden, notFound, unauthorized } from '../lib/errors.js';
import { parse } from '../lib/http.js';
import { toPublicUser } from '../lib/serialize.js';

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    '/auth/register',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const input = parse(registerSchema, req.body);
      const email = input.email.toLowerCase();

      const existing = await prisma.user.findUnique({ where: { email } });
      if (existing) throw conflict('email_taken', 'This email is already registered');

      const role = config.adminEmails.includes(email) ? 'ADMIN' : input.role;
      const user = await prisma.user.create({
        data: {
          email,
          passwordHash: hashPassword(input.password),
          displayName: input.displayName,
          role,
          locale: input.locale,
          wallet: { create: {} },
        },
      });

      reply.code(201);
      return { token: signToken(user.id, user.role), user: toPublicUser(user) };
    },
  );

  app.post(
    '/auth/login',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req) => {
      const input = parse(loginSchema, req.body);
      const user = await prisma.user.findUnique({ where: { email: input.email.toLowerCase() } });
      if (!user || !verifyPassword(input.password, user.passwordHash)) {
        throw unauthorized('Email or password is incorrect');
      }
      if (user.banned) throw forbidden('This account has been suspended');
      return { token: signToken(user.id, user.role), user: toPublicUser(user) };
    },
  );

  app.get('/me', async (req) => {
    const auth = await app.authenticate(req);
    const user = await prisma.user.findUnique({ where: { id: auth.id } });
    if (!user) throw notFound('User not found');
    return toPublicUser(user);
  });

  app.post('/me/password', async (req) => {
    const auth = await app.authenticate(req);
    const input = parse(changePasswordSchema, req.body);
    const user = await prisma.user.findUnique({ where: { id: auth.id } });
    if (!user) throw notFound('User not found');
    if (!verifyPassword(input.currentPassword, user.passwordHash)) {
      throw unauthorized('Current password is incorrect');
    }
    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: hashPassword(input.newPassword) },
    });
    return { updated: true };
  });

  app.patch('/me', async (req) => {
    const auth = await app.authenticate(req);
    const input = parse(updateProfileSchema, req.body);
    const user = await prisma.user.update({
      where: { id: auth.id },
      data: {
        ...(input.displayName ? { displayName: input.displayName } : {}),
        ...(input.locale ? { locale: input.locale } : {}),
        ...(input.avatarUrl !== undefined ? { avatarUrl: input.avatarUrl } : {}),
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
        ...(input.birthDate !== undefined ? { birthDate: input.birthDate } : {}),
        ...(input.gender !== undefined ? { gender: input.gender } : {}),
      },
    });
    return toPublicUser(user);
  });
}
