import { config } from '../../config.ts';
import { formatHuman, toLocalInputValue } from '../../domain/datetime.ts';
import { EVENT_STATUS_LABELS } from '../../domain/events.ts';
import type { EventInputErrors } from '../../domain/events.ts';
import { TICKET_STATUS_LABELS } from '../../domain/tickets.ts';
import type { Dashboard } from '../../services/dashboard.ts';
import type { EventWithSeats } from '../../services/events.ts';
import type { ParticipantTicket, TicketView } from '../../services/purchases.ts';
import type { User } from '../../services/users.ts';
import { formatBrl } from '../../domain/money.ts';
import { html, type SafeHtml } from './layout.ts';

const TZ = config.timeZone;

/** Texto exato exigido por R07 na vitrine. */
export const SOLD_OUT_TEXT = 'Ingressos esgotados';

const CARD_HINT = html`
  <p class="muted">
    Gateway simulado: final <code>0001</code> aprova em 2–5s, <code>0002</code> recusa em 2–5s,
    <code>0003</code> aprova em 30–40s, <code>0004</code> recusa em 30–40s, outros finais recusam.
  </p>
`;

function fieldError(errors: EventInputErrors | undefined, field: keyof EventInputErrors): SafeHtml {
  const message = errors?.[field];
  return message ? html`<div class="error">${message}</div>` : html``;
}

/** R02: vitrine lista apenas eventos publicados e nao cancelados. */
export function showcasePage(input: { events: EventWithSeats[]; user: User | null }): SafeHtml {
  const { events, user } = input;
  if (events.length === 0) {
    return html`<h1>Eventos</h1>
      <p class="muted">Nenhum evento à venda neste momento.</p>`;
  }
  return html`
    <h1>Eventos</h1>
    ${events.map((event) => eventCard(event, user))}
  `;
}

function eventCard(event: EventWithSeats, user: User | null): SafeHtml {
  return html`
    <div class="card" data-event-id="${event.id}">
      <h2 style="margin-top:0"><a href="/events/${event.id}">${event.name}</a></h2>
      <p class="muted">
        ${formatHuman(event.startsAt, TZ)} · ${event.venue} · ${formatBrl(event.priceCents)}
      </p>
      <p>
        Vagas disponíveis: <strong data-available-seats>${event.availableSeats}</strong>
        de ${event.capacity}
      </p>
      ${event.availableSeats <= 0
        ? html`<p class="soldout" data-sold-out>${SOLD_OUT_TEXT}</p>`
        : buyForm(event, user)}
    </div>
  `;
}

function buyForm(event: EventWithSeats, user: User | null): SafeHtml {
  if (!user) {
    return html`<p class="muted">
      <a href="/login?next=/events/${event.id}">Entre</a> ou
      <a href="/signup?next=/events/${event.id}">crie sua conta</a> para comprar.
    </p>`;
  }
  if (user.role !== 'participant') {
    return html`<p class="muted">Compra pela vitrine disponível para participantes.</p>`;
  }
  return html`
    <form method="post" action="/events/${event.id}/purchases" class="row">
      <div>
        <label for="card-${event.id}">Número do cartão (16 dígitos)</label>
        <input id="card-${event.id}" name="cardNumber" inputmode="numeric" autocomplete="off"
               maxlength="16" placeholder="4000000000000001" required>
      </div>
      <button type="submit">Comprar 1 ingresso</button>
    </form>
    ${CARD_HINT}
  `;
}

export function eventDetailPage(input: { event: EventWithSeats; user: User | null }): SafeHtml {
  return html`<p><a href="/">&larr; Todos os eventos</a></p>${eventCard(input.event, input.user)}`;
}

export function signupPage(input: { errors?: Record<string, string>; values?: Record<string, string>; next?: string }): SafeHtml {
  const { errors, values, next } = input;
  return html`
    <h1>Criar conta de participante</h1>
    <form method="post" action="/signup">
      ${next ? html`<input type="hidden" name="next" value="${next}">` : html``}
      <label for="name">Nome</label>
      <input id="name" name="name" value="${values?.name ?? ''}" required>
      ${errors?.name ? html`<div class="error">${errors.name}</div>` : html``}
      <label for="email">E-mail</label>
      <input id="email" name="email" type="email" value="${values?.email ?? ''}" required>
      ${errors?.email ? html`<div class="error">${errors.email}</div>` : html``}
      <label for="password">Senha (mínimo 8 caracteres)</label>
      <input id="password" name="password" type="password" required>
      ${errors?.password ? html`<div class="error">${errors.password}</div>` : html``}
      <p><button type="submit">Criar conta</button></p>
    </form>
    <p class="muted">Contas de organizador não são criadas pelo produto; elas vêm da seed.</p>
  `;
}

export function loginPage(input: { error?: string; email?: string; next?: string }): SafeHtml {
  return html`
    <h1>Entrar</h1>
    ${input.error ? html`<div class="flash err">${input.error}</div>` : html``}
    <form method="post" action="/login">
      ${input.next ? html`<input type="hidden" name="next" value="${input.next}">` : html``}
      <label for="email">E-mail</label>
      <input id="email" name="email" type="email" value="${input.email ?? ''}" required>
      <label for="password">Senha</label>
      <input id="password" name="password" type="password" required>
      <p><button type="submit">Entrar</button></p>
    </form>
    <p class="muted">Não tem conta? <a href="/signup">Crie uma conta de participante</a>.</p>
  `;
}

/** R09: evento, status e código de cada ingresso comprado. */
export function myTicketsPage(input: { tickets: ParticipantTicket[] }): SafeHtml {
  if (input.tickets.length === 0) {
    return html`<h1>Meus ingressos</h1>
      <p class="muted">Você ainda não comprou ingressos. <a href="/">Ver eventos</a>.</p>`;
  }
  return html`
    <h1>Meus ingressos</h1>
    <p class="muted">Recarregue a página para ver o status atualizado.</p>
    <table>
      <thead>
        <tr><th>Evento</th><th>Data</th><th>Status</th><th>Código</th><th>Valor pago</th></tr>
      </thead>
      <tbody>
        ${input.tickets.map(
          (ticket) => html`
            <tr data-ticket-id="${ticket.id}">
              <td>${ticket.eventName}</td>
              <td>${formatHuman(ticket.eventStartsAt, TZ)}</td>
              <td data-ticket-status="${ticket.status}">${TICKET_STATUS_LABELS[ticket.status]}</td>
              <td><code data-ticket-code>${ticket.code}</code></td>
              <td>${formatBrl(ticket.priceCentsAtPurchase)}</td>
            </tr>
          `,
        )}
      </tbody>
    </table>
  `;
}

/** R13: lista somente os eventos do organizador autenticado. */
export function organizerEventsPage(input: { events: EventWithSeats[]; user: User }): SafeHtml {
  return html`
    <h1>Meus eventos</h1>
    <p class="muted">Organizador: ${input.user.email}</p>
    <p><a href="/organizer/events/new"><button type="button">Criar evento</button></a></p>
    ${input.events.length === 0
      ? html`<p class="muted">Você ainda não criou eventos.</p>`
      : html`
          <table>
            <thead>
              <tr><th>Evento</th><th>Data</th><th>Status</th><th>Lotação</th><th>Vagas</th><th></th></tr>
            </thead>
            <tbody>
              ${input.events.map(
                (event) => html`
                  <tr data-event-id="${event.id}">
                    <td>${event.name}</td>
                    <td>${formatHuman(event.startsAt, TZ)}</td>
                    <td><span class="pill">${EVENT_STATUS_LABELS[event.status]}</span></td>
                    <td>${event.capacity}</td>
                    <td>${event.availableSeats}</td>
                    <td><a href="/organizer/events/${event.id}">Gerenciar</a></td>
                  </tr>
                `,
              )}
            </tbody>
          </table>
        `}
  `;
}

export function newEventPage(input: {
  errors?: EventInputErrors;
  values?: { name?: string; startsAt?: string; venue?: string; capacity?: string; price?: string };
}): SafeHtml {
  const v = input.values ?? {};
  return html`
    <p><a href="/organizer">&larr; Meus eventos</a></p>
    <h1>Criar evento</h1>
    <form method="post" action="/organizer/events">
      ${eventFields(v, input.errors)}
      <p><button type="submit">Criar como rascunho</button></p>
    </form>
    <p class="muted">Todo evento nasce como rascunho e só aparece na vitrine depois de publicado.</p>
  `;
}

function eventFields(
  values: { name?: string; startsAt?: string; venue?: string; capacity?: string; price?: string },
  errors: EventInputErrors | undefined,
): SafeHtml {
  return html`
    <label for="name">Nome</label>
    <input id="name" name="name" value="${values.name ?? ''}" required>
    ${fieldError(errors, 'name')}

    <label for="startsAt">Data e hora de início</label>
    <input id="startsAt" name="startsAt" type="datetime-local" value="${values.startsAt ?? ''}" required>
    ${fieldError(errors, 'startsAt')}

    <label for="venue">Local</label>
    <input id="venue" name="venue" value="${values.venue ?? ''}" required>
    ${fieldError(errors, 'venue')}

    <label for="capacity">Lotação (inteiro, mínimo 1)</label>
    <input id="capacity" name="capacity" inputmode="numeric" value="${values.capacity ?? ''}" required>
    ${fieldError(errors, 'capacity')}

    <label for="price">Preço em reais (maior que zero)</label>
    <input id="price" name="price" inputmode="decimal" value="${values.price ?? ''}"
           placeholder="100,00" required>
    ${fieldError(errors, 'priceCents')}
  `;
}

/** R04: pagina de gestao com endereco proprio: edita, publica, cancela, check-in e painel. */
export function manageEventPage(input: {
  event: EventWithSeats;
  dashboard: Dashboard;
  tickets: TicketView[];
  errors?: EventInputErrors;
  values?: { name?: string; startsAt?: string; venue?: string; capacity?: string; price?: string };
  checkinMessage?: string | null;
}): SafeHtml {
  const { event, dashboard, tickets } = input;
  const cancelled = event.status === 'cancelled';
  const values = input.values ?? {
    name: event.name,
    startsAt: toLocalInputValue(event.startsAt, TZ),
    venue: event.venue,
    capacity: String(event.capacity),
    price: (event.priceCents / 100).toFixed(2).replace('.', ','),
  };

  return html`
    <p><a href="/organizer">&larr; Meus eventos</a></p>
    <h1>${event.name}</h1>
    <p class="muted">
      <span class="pill" data-event-status="${event.status}">${EVENT_STATUS_LABELS[event.status]}</span>
      · ${formatHuman(event.startsAt, TZ)} · ${event.venue} ·
      preço atual ${formatBrl(event.priceCents)} · id <code>${event.id}</code>
    </p>

    <h2>Painel</h2>
    <div class="grid">
      ${metric('Confirmados', String(dashboard.confirmed), 'confirmed')}
      ${metric('Pendentes', String(dashboard.pending), 'pending')}
      ${metric('Check-ins', String(dashboard.checkIns), 'check-ins')}
      ${metric('Vagas disponíveis', String(dashboard.availableSeats), 'available-seats')}
      ${metric('Receita', formatBrl(dashboard.revenueCents), 'revenue')}
      ${metric('Estornados', String(dashboard.refunded), 'refunded')}
    </div>

    <h2>Check-in</h2>
    ${cancelled
      ? html`<div class="flash err" data-checkin-message>Evento cancelado</div>`
      : html`
          ${input.checkinMessage
            ? html`<div class="flash info" data-checkin-message>${input.checkinMessage}</div>`
            : html``}
          <form method="post" action="/organizer/events/${event.id}/checkin" class="row">
            <div>
              <label for="code">Código do ingresso</label>
              <input id="code" name="code" autocomplete="off" required>
            </div>
            <button type="submit">Validar</button>
          </form>
        `}

    <h2>Operações</h2>
    ${cancelled
      ? html`<p class="muted" data-operations-locked>
          Evento cancelado: não é possível editar, publicar ou vender.
        </p>`
      : html`
          <div class="row">
            ${event.status === 'draft'
              ? html`<form method="post" action="/organizer/events/${event.id}/publish">
                  <button type="submit">Publicar</button>
                </form>`
              : html`<form method="post" action="/organizer/events/${event.id}/cancel"
                      onsubmit="return confirm('Cancelar o evento? A ação é irreversível.')">
                  <button type="submit">Cancelar evento</button>
                </form>`}
          </div>

          <h2>Editar</h2>
          <form method="post" action="/organizer/events/${event.id}">
            ${eventFields(values, input.errors)}
            <p><button type="submit">Salvar</button></p>
          </form>
          <p class="muted">A mudança de preço vale apenas para as compras feitas depois dela.</p>
        `}

    <h2>Ingressos (${tickets.length})</h2>
    ${tickets.length === 0
      ? html`<p class="muted">Nenhum ingresso vendido.</p>`
      : html`
          <table>
            <thead>
              <tr><th>Código</th><th>Status</th><th>Check-in</th><th>Canal</th><th>Comprador</th><th>Valor</th></tr>
            </thead>
            <tbody>
              ${tickets.map(
                (ticket) => html`
                  <tr data-ticket-id="${ticket.id}">
                    <td><code>${ticket.code}</code></td>
                    <td data-ticket-status="${ticket.status}">${TICKET_STATUS_LABELS[ticket.status]}</td>
                    <td>${ticket.checkedIn ? 'sim' : 'não'}</td>
                    <td>${ticket.channel === 'partner' ? 'API' : 'vitrine'}</td>
                    <td>${ticket.buyerEmail}</td>
                    <td>${formatBrl(ticket.priceCentsAtPurchase)}</td>
                  </tr>
                `,
              )}
            </tbody>
          </table>
        `}
  `;
}

function metric(label: string, value: string, key: string): SafeHtml {
  return html`
    <div class="metric">
      <div class="label">${label}</div>
      <div class="value" data-metric="${key}">${value}</div>
    </div>
  `;
}

export function messagePage(input: { title: string; message: string }): SafeHtml {
  return html`<h1>${input.title}</h1>
    <p>${input.message}</p>
    <p><a href="/">Voltar para a vitrine</a></p>`;
}
