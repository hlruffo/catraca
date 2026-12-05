import type { User } from '../../services/users.ts';

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Marca um trecho como HTML ja seguro (nao sera escapado pelo template). */
export class SafeHtml {
  constructor(readonly value: string) {}
  toString(): string {
    return this.value;
  }
}

export function raw(value: string): SafeHtml {
  return new SafeHtml(value);
}

/** Template tag que escapa tudo, exceto `SafeHtml` e arrays de `SafeHtml`. */
export function html(strings: TemplateStringsArray, ...values: unknown[]): SafeHtml {
  let out = strings[0] ?? '';
  for (let i = 0; i < values.length; i += 1) {
    out += render(values[i]) + (strings[i + 1] ?? '');
  }
  return new SafeHtml(out);
}

function render(value: unknown): string {
  if (value === null || value === undefined || value === false) return '';
  if (value instanceof SafeHtml) return value.value;
  if (Array.isArray(value)) return value.map(render).join('');
  return escapeHtml(value);
}

const STYLES = `
:root { color-scheme: light dark; }
* { box-sizing: border-box; }
body { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; margin: 0; line-height: 1.5; }
header { border-bottom: 1px solid #8884; padding: 0.75rem 1rem; display: flex; gap: 1rem;
         align-items: baseline; flex-wrap: wrap; }
header .brand { font-weight: 700; text-decoration: none; }
header nav { display: flex; gap: 0.9rem; flex-wrap: wrap; margin-left: auto; align-items: baseline; }
main { max-width: 56rem; margin: 0 auto; padding: 1.25rem 1rem 4rem; }
h1 { font-size: 1.4rem; } h2 { font-size: 1.1rem; margin-top: 2rem; }
table { border-collapse: collapse; width: 100%; margin: 0.5rem 0 1rem; }
th, td { border: 1px solid #8884; padding: 0.4rem 0.55rem; text-align: left; font-size: 0.93rem; }
th { background: #8881; }
form { margin: 0; }
label { display: block; margin: 0.6rem 0 0.15rem; font-size: 0.9rem; }
input, select { padding: 0.35rem 0.45rem; font: inherit; max-width: 22rem; width: 100%; }
button { padding: 0.4rem 0.8rem; font: inherit; cursor: pointer; }
.card { border: 1px solid #8884; border-radius: 6px; padding: 0.9rem 1rem; margin: 0.75rem 0; }
.row { display: flex; gap: 0.5rem; align-items: flex-end; flex-wrap: wrap; }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr)); gap: 0.6rem; }
.metric { border: 1px solid #8884; border-radius: 6px; padding: 0.6rem 0.75rem; }
.metric .label { font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.04em; opacity: 0.75; }
.metric .value { font-size: 1.3rem; font-weight: 700; }
.flash { border-left: 4px solid currentColor; padding: 0.55rem 0.8rem; margin: 0.75rem 0; }
.flash.ok { color: #1a7f37; } .flash.err { color: #b3261e; } .flash.info { color: #0b5cad; }
.error { color: #b3261e; font-size: 0.85rem; }
.muted { opacity: 0.72; font-size: 0.9rem; }
.pill { display: inline-block; border: 1px solid #8886; border-radius: 999px;
        padding: 0.05rem 0.5rem; font-size: 0.8rem; }
code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.soldout { font-weight: 700; color: #b3261e; }
`;

export type FlashKind = 'ok' | 'err' | 'info';
export type Flash = { kind: FlashKind; message: string };

export function page(options: {
  title: string;
  user: User | null;
  body: SafeHtml;
  flash?: Flash | null;
}): string {
  const { title, user, body, flash } = options;
  const nav = user
    ? html`
        ${user.role === 'organizer'
          ? html`<a href="/organizer">Meus eventos</a>`
          : html`<a href="/my-tickets">Meus ingressos</a>`}
        <span class="muted">${user.name} (${user.role === 'organizer' ? 'organizador' : 'participante'})</span>
        <form method="post" action="/logout"><button type="submit">Sair</button></form>
      `
    : html`<a href="/login">Entrar</a><a href="/signup">Criar conta</a>`;

  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} — Catraca</title>
<style>${STYLES}</style>
</head>
<body>
<header>
  <a class="brand" href="/">Catraca</a>
  <nav>${nav}</nav>
</header>
<main>
${flash ? `<div class="flash ${flash.kind}">${escapeHtml(flash.message)}</div>` : ''}
${body}
</main>
</body>
</html>`;
}
