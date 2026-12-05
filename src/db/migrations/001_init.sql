-- Schema inicial da Catraca.
-- Todas as instrucoes sao idempotentes para permitir reexecucao segura.

CREATE TABLE IF NOT EXISTS users (
  id            text PRIMARY KEY,
  role          text NOT NULL CHECK (role IN ('organizer', 'participant')),
  name          text NOT NULL,
  email         text NOT NULL,
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- E-mail unico independente de caixa.
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_key ON users (lower(email));

CREATE TABLE IF NOT EXISTS events (
  id           text PRIMARY KEY,
  organizer_id text NOT NULL REFERENCES users (id),
  name         text NOT NULL,
  starts_at    timestamptz NOT NULL,
  venue        text NOT NULL,
  -- R01: lotacao inteira com minimo 1 e preco em centavos maior que zero.
  capacity     integer NOT NULL CHECK (capacity >= 1),
  price_cents  integer NOT NULL CHECK (price_cents > 0),
  -- R02/R11: rascunho -> publicado -> cancelado (cancelamento irreversivel).
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'cancelled')),
  published_at timestamptz,
  cancelled_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS events_organizer_idx ON events (organizer_id);
CREATE INDEX IF NOT EXISTS events_status_idx ON events (status);

CREATE TABLE IF NOT EXISTS tickets (
  id                      text PRIMARY KEY,
  -- R09: codigo unico usado no check-in.
  code                    text NOT NULL,
  event_id                text NOT NULL REFERENCES events (id),
  -- Compras pela API de parceiros nao ficam vinculadas a conta de participante.
  participant_id          text REFERENCES users (id),
  buyer_email             text NOT NULL,
  channel                 text NOT NULL CHECK (channel IN ('storefront', 'partner')),
  status                  text NOT NULL CHECK (status IN ('pending', 'confirmed', 'declined', 'cancelled', 'refunded')),
  -- R03/R12: preco vigente no momento da compra, congelado no ticket.
  price_cents_at_purchase integer NOT NULL CHECK (price_cents_at_purchase > 0),
  -- R10/R12: check-in nao e status, e informacao a parte.
  checked_in              boolean NOT NULL DEFAULT false,
  checked_in_at           timestamptz,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS tickets_code_key ON tickets (code);
CREATE INDEX IF NOT EXISTS tickets_event_idx ON tickets (event_id);
-- R05: contagem de vagas ocupadas por evento (pending + confirmed).
CREATE INDEX IF NOT EXISTS tickets_event_status_idx ON tickets (event_id, status);
CREATE INDEX IF NOT EXISTS tickets_participant_idx ON tickets (participant_id);

CREATE TABLE IF NOT EXISTS payment_jobs (
  id             bigserial PRIMARY KEY,
  ticket_id      text NOT NULL UNIQUE REFERENCES tickets (id),
  -- Token mascarado (12 asteriscos + 4 digitos finais). O PAN completo nunca e persistido;
  -- o gateway simulado decide pelo final do cartao, conforme o brief.
  card_token     text NOT NULL CHECK (card_token ~ '^\*{12}[0-9]{4}$'),
  status         text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'done', 'failed')),
  attempts       integer NOT NULL DEFAULT 0,
  -- Resposta crua do gateway: approved | declined.
  gateway_result text CHECK (gateway_result IN ('approved', 'declined')),
  -- Efeito aplicado ao ticket: confirmed | declined | ignored_late.
  applied_effect text CHECK (applied_effect IN ('confirmed', 'declined', 'ignored_late')),
  claimed_at     timestamptz,
  finished_at    timestamptz,
  last_error     text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS payment_jobs_pending_idx ON payment_jobs (status, id);

CREATE TABLE IF NOT EXISTS partner_api_keys (
  id         text PRIMARY KEY,
  name       text NOT NULL,
  api_key    text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
