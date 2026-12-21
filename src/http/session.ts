import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { config } from '../config.ts';
import { findUserById, type User } from '../services/users.ts';

type Payload = { uid: string; exp: number };

function sign(data: string): string {
  return createHmac('sha256', config.sessionSecret).update(data).digest('base64url');
}

function encode(payload: Payload): string {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `${body}.${sign(body)}`;
}

function decode(raw: string): Payload | null {
  const dot = raw.lastIndexOf('.');
  if (dot <= 0) return null;
  const body = raw.slice(0, dot);
  const signature = raw.slice(dot + 1);
  const expected = sign(body);
  if (signature.length !== expected.length) return null;
  if (!timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Payload;
    if (typeof payload.uid !== 'string' || typeof payload.exp !== 'number') return null;
    if (payload.exp * 1000 <= Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

export function setSession(reply: FastifyReply, userId: string): void {
  const exp = Math.floor(Date.now() / 1000) + config.sessionTtlSeconds;
  reply.setCookie(config.sessionCookieName, encode({ uid: userId, exp }), {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    maxAge: config.sessionTtlSeconds,
  });
}

export function clearSession(reply: FastifyReply): void {
  reply.clearCookie(config.sessionCookieName, { path: '/' });
}

/**
 * Resolve o usuario da sessao. Cookie assinado com HMAC: sem assinatura valida
 * nao ha sessao. O usuario e carregado do banco a cada requisicao, entao papel e
 * identidade nunca vem do cliente.
 */
export async function currentUser(request: FastifyRequest): Promise<User | null> {
  const raw = request.cookies[config.sessionCookieName];
  if (!raw) return null;
  const payload = decode(raw);
  if (!payload) return null;
  return findUserById(payload.uid);
}
