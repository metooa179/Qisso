import type { FastifyInstance } from 'fastify';
import {
  changePasswordSchema,
  loginSchema,
  phoneRequestSchema,
  phoneVerifySchema,
  privacySchema,
  registerSchema,
  socialAuthSchema,
  updateProfileSchema,
} from '@qisso/shared';
import { config } from '../config.js';
import { hashPassword, randomId, signToken, verifyPassword } from '../lib/crypto.js';
import { prisma } from '../lib/db.js';
import { conflict, forbidden, notFound, unauthorized } from '../lib/errors.js';
import { parse } from '../lib/http.js';
import { toPublicUser } from '../lib/serialize.js';

/** Brute-force guard for the auth endpoints; tests lift it so a suite can register freely. */
const authLimit = (max: number) => ({ max: config.isTest ? 10_000 : max, timeWindow: '1 minute' });

const DEMO_OTP = '123456';

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    '/auth/register',
    { config: { rateLimit: authLimit(20) } },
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
          contentLocale: input.contentLocale,
          wallet: { create: {} },
        },
        include: { membership: true },
      });

      reply.code(201);
      return {
        token: signToken(user.id, user.role),
        user: toPublicUser(user, user.membership),
      };
    },
  );

  app.post(
    '/auth/login',
    { config: { rateLimit: authLimit(10) } },
    async (req) => {
      const input = parse(loginSchema, req.body);
      const user = await prisma.user.findUnique({
        where: { email: input.email.toLowerCase() },
        include: { membership: true },
      });
      if (!user || !verifyPassword(input.password, user.passwordHash)) {
        throw unauthorized('Email or password is incorrect');
      }
      if (user.banned) throw forbidden('This account has been suspended');
      return {
        token: signToken(user.id, user.role),
        user: toPublicUser(user, user.membership),
      };
    },
  );

  /**
   * Phone sign-in. The OTP is fixed outside production so the demo flow works
   * without an SMS gateway; production swaps this for an MSG91/Twilio call.
   */
  app.post(
    '/auth/phone/request',
    { config: { rateLimit: authLimit(10) } },
    async (req) => {
      const input = parse(phoneRequestSchema, req.body);
      return {
        phone: input.phone,
        devCode: config.isProduction ? null : DEMO_OTP,
        expiresInSeconds: 300,
      };
    },
  );

  app.post(
    '/auth/phone/verify',
    { config: { rateLimit: authLimit(20) } },
    async (req) => {
      const input = parse(phoneVerifySchema, req.body);
      if (!config.isProduction && input.code !== DEMO_OTP) {
        throw unauthorized('OTP ग़लत है');
      }
      if (config.isProduction) {
        throw forbidden('Phone sign-in needs the SMS gateway configured');
      }

      const email = `${input.phone}@phone.qisso.app`;
      let user = await prisma.user.findUnique({ where: { email }, include: { membership: true } });
      if (!user) {
        user = await prisma.user.create({
          data: {
            email,
            passwordHash: hashPassword(randomId(24)),
            displayName: input.displayName ?? `पाठक ${input.phone.slice(-4)}`,
            phone: input.phone,
            wallet: { create: {} },
          },
          include: { membership: true },
        });
      }
      if (user.banned) throw forbidden('This account has been suspended');
      return {
        token: signToken(user.id, user.role),
        user: toPublicUser(user, user.membership),
      };
    },
  );

  /** Google / Facebook demo hand-off: the real build exchanges an OAuth code. */
  app.post(
    '/auth/social',
    { config: { rateLimit: authLimit(20) } },
    async (req) => {
      const input = parse(socialAuthSchema, req.body);
      const email =
        input.email?.toLowerCase() ?? `${input.provider}.demo@${input.provider}.qisso.app`;

      let user = await prisma.user.findUnique({ where: { email }, include: { membership: true } });
      if (!user) {
        user = await prisma.user.create({
          data: {
            email,
            passwordHash: hashPassword(randomId(24)),
            displayName:
              input.displayName ?? (input.provider === 'google' ? 'Google पाठक' : 'Facebook पाठक'),
            wallet: { create: {} },
          },
          include: { membership: true },
        });
      }
      if (user.banned) throw forbidden('This account has been suspended');
      return {
        token: signToken(user.id, user.role),
        user: toPublicUser(user, user.membership),
      };
    },
  );

  app.patch('/me/privacy', async (req) => {
    const auth = await app.authenticate(req);
    const input = parse(privacySchema, req.body);
    const user = await prisma.user.update({
      where: { id: auth.id },
      data: { messagePrivacy: input.messagePrivacy },
      include: { membership: true },
    });
    return toPublicUser(user, user.membership);
  });

  app.get('/me', async (req) => {
    const auth = await app.authenticate(req);
    const user = await prisma.user.findUnique({
      where: { id: auth.id },
      include: { membership: true },
    });
    if (!user) throw notFound('User not found');
    return toPublicUser(user, user.membership);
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
        ...(input.contentLocale ? { contentLocale: input.contentLocale } : {}),
        ...(input.avatarUrl !== undefined ? { avatarUrl: input.avatarUrl } : {}),
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
        ...(input.birthDate !== undefined ? { birthDate: input.birthDate } : {}),
        ...(input.gender !== undefined ? { gender: input.gender } : {}),
      },
      include: { membership: true },
    });
    return toPublicUser(user, user.membership);
  });
}
