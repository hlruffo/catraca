import { pool, type Queryable } from '../db/pool.ts';
import { newUserId } from '../domain/ids.ts';
import { isValidEmail } from '../domain/cards.ts';
import { hashPassword, verifyPassword } from './passwords.ts';

export type UserRole = 'organizer' | 'participant';

export type User = {
  id: string;
  role: UserRole;
  name: string;
  email: string;
};

type UserRow = {
  id: string;
  role: UserRole;
  name: string;
  email: string;
  password_hash: string;
};

function toUser(row: UserRow): User {
  return { id: row.id, role: row.role, name: row.name, email: row.email };
}

/** Normaliza a borda de identidade sem alterar a grafia armazenada do e-mail. */
export function normalizeEmail(email: string): string {
  return email.trim();
}

export async function findUserById(id: string, db: Queryable = pool): Promise<User | null> {
  const { rows } = await db.query<UserRow>(
    'SELECT id, role, name, email, password_hash FROM users WHERE id = $1',
    [id],
  );
  return rows[0] ? toUser(rows[0]) : null;
}

export async function findUserByEmail(email: string, db: Queryable = pool): Promise<UserRow | null> {
  const { rows } = await db.query<UserRow>(
    'SELECT id, role, name, email, password_hash FROM users WHERE lower(email) = lower($1)',
    [normalizeEmail(email)],
  );
  return rows[0] ?? null;
}

export type SignupErrors = Partial<Record<'name' | 'email' | 'password', string>>;

/**
 * Cadastro de participante. Organizador nao se cadastra pelo produto: as contas
 * de organizador vem da seed (brief, secao "Quem usa").
 */
export async function signUpParticipant(input: {
  name: string;
  email: string;
  password: string;
}): Promise<{ ok: true; user: User } | { ok: false; errors: SignupErrors }> {
  const errors: SignupErrors = {};
  const name = input.name.trim();
  const email = normalizeEmail(input.email);

  if (name.length === 0) errors.name = 'Informe seu nome.';
  if (!isValidEmail(email)) errors.email = 'Informe um e-mail valido.';
  if (input.password.length < 8) errors.password = 'A senha deve ter pelo menos 8 caracteres.';

  if (Object.keys(errors).length > 0) return { ok: false, errors };

  if (await findUserByEmail(email)) {
    return { ok: false, errors: { email: 'Ja existe uma conta com esse e-mail.' } };
  }

  const id = newUserId();
  const passwordHash = await hashPassword(input.password);
  try {
    await pool.query(
      'INSERT INTO users (id, role, name, email, password_hash) VALUES ($1, $2, $3, $4, $5)',
      [id, 'participant', name, email, passwordHash],
    );
  } catch (error) {
    if ((error as { code?: string }).code === '23505') {
      return { ok: false, errors: { email: 'Ja existe uma conta com esse e-mail.' } };
    }
    throw error;
  }
  return { ok: true, user: { id, role: 'participant', name, email } };
}

export async function authenticate(email: string, password: string): Promise<User | null> {
  const row = await findUserByEmail(email);
  if (!row) return null;
  if (!(await verifyPassword(password, row.password_hash))) return null;
  return toUser(row);
}
