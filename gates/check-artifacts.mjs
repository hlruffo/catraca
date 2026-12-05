#!/usr/bin/env node
/**
 * Gate de artefatos: verifica mecanicamente, sem Docker, que a especificacao e o
 * estado do projeto batem com a realidade do repositorio.
 *
 * Checagens:
 *   1. PRD existe e cita R01..R13 em pelo menos um critério;
 *   2. PRD declara >= 5 features com ID, provides/consumes, grafo e waves;
 *   3. toda dependência do grafo tem pelo menos um critério cross-feature;
 *   4. cada critério cross-feature aparece no mapeamento de pelo menos um contrato;
 *   5. cada feature tem spec, plano, contrato e pelo menos um relatório;
 *   6. o contrato mapeia todos os critérios da feature declarados no PRD;
 *   7. project-state.json lista todas as features como concluídas e os caminhos existem;
 *   8. nenhum relatório de avaliação foi alterado depois do commit que o criou;
 *   9. o compose padrão mantém o gateway no perfil `default` e não tem segredo real.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const failures = [];
const notes = [];

function fail(message) {
  failures.push(message);
}

function read(relative) {
  return readFileSync(path.join(root, relative), 'utf8');
}

function exists(relative) {
  return existsSync(path.join(root, relative));
}

// ------------------------------------------------------------------ 1. PRD
const PRD_PATH = 'prd/PRD.md';
if (!exists(PRD_PATH)) {
  fail(`PRD ausente: ${PRD_PATH}`);
  report();
}
const prd = read(PRD_PATH);

const RULES = Array.from({ length: 13 }, (_, index) => `R${String(index + 1).padStart(2, '0')}`);

// Linhas de critério do PRD: as que carregam um identificador AC-... ou XF-...
const criterionLines = prd
  .split('\n')
  .filter((line) => /\b(AC|XF)-[A-Z0-9.\-]+\b/.test(line));

if (criterionLines.length === 0) fail('PRD sem nenhuma linha de critério (AC-* / XF-*)');

for (const rule of RULES) {
  const cited = criterionLines.some((line) => new RegExp(`\\b${rule}\\b`).test(line));
  if (!cited) fail(`regra ${rule} não é citada em nenhum critério do PRD`);
}
notes.push(`PRD: ${criterionLines.length} linhas de critério, R01..R13 citadas`);

// ------------------------------------------------------- 2. features do PRD
const featureDirs = exists('features')
  ? readdirSync(path.join(root, 'features'))
      .filter((entry) => statSync(path.join(root, 'features', entry)).isDirectory())
      .sort()
  : [];

if (featureDirs.length < 5) fail(`o PRD precisa de pelo menos 5 features; encontradas ${featureDirs.length}`);

const featureIds = featureDirs.map((dir) => dir.split('-')[0]);
for (const id of featureIds) {
  if (!new RegExp(`\\b${id}\\b`).test(prd)) fail(`feature ${id} não aparece no PRD`);
}

for (const section of ['Provê', 'Consome', 'Grafo de dependências', 'Waves', 'Fora de escopo']) {
  if (!prd.includes(section)) fail(`PRD sem a seção/rótulo obrigatório: "${section}"`);
}

// ------------------------------------------- 3. grafo e critérios cross-feature
/** Arestas declaradas como `FXX -> FYY` na seção do grafo. */
const edges = [...prd.matchAll(/\b(F\d{2})\s*->\s*(F\d{2})\b/g)].map((match) => [match[1], match[2]]);
const uniqueEdges = [...new Set(edges.map(([from, to]) => `${from}->${to}`))];
if (uniqueEdges.length === 0) fail('PRD sem arestas de dependência no formato "F01 -> F02"');

const crossLines = prd.split('\n').filter((line) => /\bXF-[A-Z0-9.\-]+\b/.test(line));
for (const edge of uniqueEdges) {
  const [from, to] = edge.split('->');
  const covered = crossLines.some((line) => line.includes(from) && line.includes(to));
  if (!covered) fail(`dependência ${edge} não tem critério cross-feature (XF-*) no PRD`);
}
notes.push(`grafo: ${uniqueEdges.length} dependências, todas com critério cross-feature`);

const crossIds = [...new Set([...prd.matchAll(/\b(XF-[A-Z0-9.\-]+)\b/g)].map((match) => match[1]))];
if (crossIds.length === 0) fail('PRD sem nenhum critério cross-feature identificado');

// -------------------------------- 4/5/6. spec, plano, contrato e relatórios
const contractsText = [];
const evaluationFiles = [];

for (const dir of featureDirs) {
  for (const file of ['spec.md', 'plan.md', 'contract.md']) {
    if (!exists(`features/${dir}/${file}`)) fail(`feature ${dir}: ${file} ausente`);
  }

  const evaluationsDir = path.join(root, 'features', dir, 'evaluations');
  const reports = existsSync(evaluationsDir)
    ? readdirSync(evaluationsDir).filter((file) => file.endsWith('.md'))
    : [];
  if (reports.length === 0) fail(`feature ${dir}: nenhum relatório em evaluations/`);
  for (const report of reports) evaluationFiles.push(`features/${dir}/evaluations/${report}`);

  if (!exists(`features/${dir}/contract.md`)) continue;
  const contract = read(`features/${dir}/contract.md`);
  contractsText.push(contract);

  const featureId = dir.split('-')[0];

  // Todo critério AC do PRD que pertence a esta feature precisa estar mapeado.
  const acIds = [
    ...new Set(
      [...prd.matchAll(new RegExp(`\\b(AC-${featureId}-[A-Z0-9.\\-]+)\\b`, 'g'))].map((m) => m[1]),
    ),
  ];
  if (acIds.length === 0) fail(`feature ${featureId}: nenhum critério AC-${featureId}-* no PRD`);
  for (const acId of acIds) {
    if (!contract.includes(acId)) {
      fail(`feature ${dir}: critério ${acId} do PRD não está no mapeamento do contrato`);
    }
  }

  // O contrato precisa ter itens verificáveis identificados.
  const items = [...new Set([...contract.matchAll(/\b(C-[A-Z0-9.\-]+)\b/g)].map((m) => m[1]))];
  if (items.length === 0) fail(`feature ${dir}: contrato sem itens verificáveis (C-*)`);
  if (!/Pr[ée]-requisitos/i.test(contract)) fail(`feature ${dir}: contrato sem pré-requisitos de ambiente`);
}

const allContracts = contractsText.join('\n');
for (const crossId of crossIds) {
  if (!allContracts.includes(crossId)) {
    fail(`critério cross-feature ${crossId} não aparece no mapeamento de nenhum contrato`);
  }
}
notes.push(`features: ${featureDirs.length} com spec, plano, contrato e relatório`);
notes.push(`cross-feature: ${crossIds.length} critérios, todos presentes em contratos`);

// ------------------------------------------------------- 7. project-state.json
const STATE_PATH = 'project-state.json';
if (!exists(STATE_PATH)) {
  fail('project-state.json ausente');
} else {
  const state = JSON.parse(read(STATE_PATH));
  const stateFeatures = state.features ?? {};
  for (const id of featureIds) {
    const entry = stateFeatures[id];
    if (!entry) {
      fail(`project-state.json não lista a feature ${id}`);
      continue;
    }
    if (entry.status !== 'done') {
      fail(`project-state.json: feature ${id} com status "${entry.status}" (esperado "done")`);
    }
    const reportPath = entry.latestEvaluation;
    if (!reportPath) {
      fail(`project-state.json: feature ${id} sem latestEvaluation`);
    } else if (!exists(reportPath)) {
      fail(`project-state.json: relatório inexistente para ${id}: ${reportPath}`);
    }
  }
  for (const id of Object.keys(stateFeatures)) {
    if (!featureIds.includes(id)) fail(`project-state.json cita feature inexistente: ${id}`);
  }
  notes.push(`estado: ${Object.keys(stateFeatures).length} features, todas "done" com relatório existente`);
}

// ------------------------------- 8. relatórios nunca alterados após o commit
let gitAvailable = true;
try {
  execFileSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: root, stdio: 'pipe' });
} catch {
  gitAvailable = false;
}

if (!gitAvailable) {
  notes.push('git indisponível: checagem de imutabilidade dos relatórios ignorada');
} else {
  let checked = 0;
  for (const file of evaluationFiles) {
    const log = execFileSync('git', ['log', '--format=%h', '--', file], { cwd: root, encoding: 'utf8' })
      .trim()
      .split('\n')
      .filter(Boolean);
    if (log.length === 0) {
      fail(`relatório não commitado: ${file}`);
      continue;
    }
    if (log.length > 1) {
      fail(`relatório alterado depois do commit que o criou (${log.length} commits): ${file}`);
      continue;
    }
    const status = execFileSync('git', ['status', '--porcelain', '--', file], {
      cwd: root,
      encoding: 'utf8',
    }).trim();
    if (status !== '') fail(`relatório com alteração não commitada: ${file}`);
    checked += 1;
  }
  notes.push(`relatórios: ${checked} verificados, cada um em um único commit`);
}

// ------------------------------------------ 9. modo padrão sem chave real
if (!exists('compose.yaml')) {
  fail('compose.yaml ausente');
} else {
  const compose = read('compose.yaml');
  if (!/GATEWAY_LATENCY_PROFILE:\s*default/.test(compose)) {
    fail('compose.yaml: o gateway do modo padrão precisa usar GATEWAY_LATENCY_PROFILE: default');
  }
  if (/GATEWAY_LATENCY_PROFILE:\s*fast/.test(compose)) {
    fail('compose.yaml: o modo padrão não pode usar o perfil de latência de teste');
  }
  const SECRET_PATTERNS = [
    /sk-[A-Za-z0-9]{16,}/,
    /AKIA[0-9A-Z]{16}/,
    /ghp_[A-Za-z0-9]{20,}/,
    /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  ];
  for (const file of ['compose.yaml', 'compose.test.yaml', '.env.example', 'README.md', 'AGENTS.md']) {
    if (!exists(file)) continue;
    const content = read(file);
    for (const pattern of SECRET_PATTERNS) {
      if (pattern.test(content)) fail(`possível segredo real em ${file}: ${pattern}`);
    }
  }
  notes.push('modo padrão: gateway simulado em perfil default, sem segredo real nos arquivos públicos');
}

// -------------------------------------------- AGENTS.md e README obrigatórios
for (const file of ['AGENTS.md', 'README.md']) {
  if (!exists(file)) fail(`${file} ausente na raiz`);
}
if (exists('AGENTS.md')) {
  const agents = read('AGENTS.md');
  for (const needle of ['./scripts/up.sh', './scripts/down.sh', './scripts/gates.sh', 'prd/PRD.md', 'project-state.json']) {
    if (!agents.includes(needle)) fail(`AGENTS.md não menciona "${needle}"`);
  }
}
if (exists('CLAUDE.md') && !read('CLAUDE.md').includes('AGENTS.md')) {
  fail('CLAUDE.md existe mas não aponta para o AGENTS.md');
}
if (exists('README.md')) {
  const readme = read('README.md');
  for (const section of ['Como rodar', 'Endereços', 'Credenciais', 'Mapa dos artefatos', 'Decisões']) {
    if (!readme.includes(section)) fail(`README sem a seção obrigatória: "${section}"`);
  }
}

report();

function report() {
  for (const note of notes) console.log(`  ok  ${note}`);
  if (failures.length > 0) {
    console.error(`\n${failures.length} problema(s) no gate de artefatos:`);
    for (const failure of failures) console.error(`  x   ${failure}`);
    process.exit(1);
  }
  console.log('\ngate de artefatos: ok');
  process.exit(0);
}
