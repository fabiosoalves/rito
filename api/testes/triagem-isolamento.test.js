// Assistente do WhatsApp com dois escritórios na mesma instalação: a tela do assistente só lista os advogados do
// próprio escritório, e nenhum escritório consegue pôr um advogado de outro como responsável de uma área.
// A tabela usuarios não tem RLS (o login acha a pessoa antes de saber o escritório), então o filtro é na consulta.
// Dados fictícios.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, fecharBanco;

async function req(metodo, caminho, { corpo, cookie } = {}) {
  const res = await fetch(`${base}${caminho}`, {
    method: metodo,
    headers: { ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  return { status: res.status, dados: await res.json().catch(() => null), cookie: setCookie ? setCookie.split(';')[0] : cookie };
}

before(async () => {
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app', PG_MAX_CONEXOES: '1', MONITOR: '0', WHATSAPP_PROVEDOR: 'simulador', WA_SIMULADOR_MS: '0', IA_PROVEDOR: 'nenhum',
    RITO_CHAVE_SEGREDOS: 'chave-mestra-de-teste-com-mais-de-32-caracteres-seguros', DATAJUD_URL: 'http://127.0.0.1:9', DATAJUD_TENTATIVAS: '1',
  });
  const db = await import('../src/db.js');
  fecharBanco = db.fecharBanco;
  db.abrirBanco();
  const { migrar } = await import('../src/migrar.js');
  await migrar(path.join(AQUI, '..', 'migracoes'));
  const { criarServidor } = await import('../server.js');
  servidor = criarServidor();
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${servidor.address().port}`;
});

after(async () => {
  if (servidor) await new Promise((ok) => servidor.close(ok));
  if (fecharBanco) await fecharBanco();
  if (socket) await socket.stop();
  if (pglite) await pglite.close();
});

test('assistente do WhatsApp: o escritório A não vê nem usa os advogados do escritório B', async () => {
  const a = await req('POST', '/api/auth/cadastro', { corpo: { escritorio: 'Escritório A', nome: 'Alice Dona', email: 'alice@isolamento-a.test', senha: 'SenhaForte123' } });
  assert.equal(a.status, 201, JSON.stringify(a.dados));
  const b = await req('POST', '/api/auth/cadastro', { corpo: { escritorio: 'Escritório B', nome: 'Bruno Dono', email: 'bruno@isolamento-b.test', senha: 'SenhaForte123' } });
  assert.equal(b.status, 201, JSON.stringify(b.dados));
  const advB = await req('POST', '/api/equipe', { cookie: b.cookie, corpo: { nome: 'Bia Advogada', email: 'bia@isolamento-b.test', papel: 'advogado' } });
  assert.equal(advB.status, 201, JSON.stringify(advB.dados));
  const idsB = [b.dados.usuario.id, advB.dados.usuario.id];

  // a tela do assistente de A lista só a equipe de A
  const telaA = await req('GET', '/api/whatsapp/assistente', { cookie: a.cookie });
  assert.equal(telaA.status, 200, JSON.stringify(telaA.dados));
  assert.deepEqual(telaA.dados.equipe.map((p) => p.id), [a.dados.usuario.id]);
  for (const nome of ['Bruno Dono', 'Bia Advogada']) assert.ok(!JSON.stringify(telaA.dados).includes(nome), `${nome} apareceu para o escritório A`);

  // e a de B, só a equipe de B
  const telaB = await req('GET', '/api/whatsapp/assistente', { cookie: b.cookie });
  assert.deepEqual(telaB.dados.equipe.map((p) => p.id).sort((x, y) => x - y), [...idsB].sort((x, y) => x - y));

  // A não consegue pôr um advogado de B como responsável de uma área
  const areas = telaA.dados.config.areas;
  for (const idB of idsB) {
    const r = await req('PUT', '/api/whatsapp/assistente', { cookie: a.cookie, corpo: { areas: areas.map((x, i) => (i === 0 ? { ...x, responsavel_id: idB } : x)) } });
    assert.equal(r.status, 400, `advogado ${idB} de outro escritório aceito como responsável: ${JSON.stringify(r.dados)}`);
  }
  // com alguém da própria equipe, continua funcionando
  const ok = await req('PUT', '/api/whatsapp/assistente', { cookie: a.cookie, corpo: { areas: areas.map((x, i) => (i === 0 ? { ...x, responsavel_id: a.dados.usuario.id } : x)) } });
  assert.equal(ok.status, 200, JSON.stringify(ok.dados));
  assert.equal(ok.dados.config.areas[0].responsavel_id, a.dados.usuario.id);
});

test('valor-hora do caso: um id de outro escritório responde como pessoa que não existe', async () => {
  const a = await req('POST', '/api/auth/entrar', { corpo: { email: 'alice@isolamento-a.test', senha: 'SenhaForte123' } });
  const b = await req('POST', '/api/auth/entrar', { corpo: { email: 'bruno@isolamento-b.test', senha: 'SenhaForte123' } });
  assert.equal(a.status, 200, JSON.stringify(a.dados));
  assert.equal(b.status, 200, JSON.stringify(b.dados));
  const cli = await req('POST', '/api/clientes', { cookie: a.cookie, corpo: { nome: 'Cliente Exemplo', tipo_pessoa: 'PJ' } });
  assert.equal(cli.status, 201, JSON.stringify(cli.dados));
  const caso = await req('POST', '/api/casos', { cookie: a.cookie, corpo: { cliente_id: cli.dados.cliente.id, titulo: 'Caso Exemplo' } });
  assert.equal(caso.status, 201, JSON.stringify(caso.dados));
  const k = caso.dados.caso.id;
  // alguém da própria equipe: responde (sem categoria ainda)
  const proprio = await req('GET', `/api/casos/${k}/valor-hora?usuario=${a.dados.usuario.id}`, { cookie: a.cookie });
  assert.equal(proprio.status, 200, JSON.stringify(proprio.dados));
  // o dono do escritório B: mesma resposta de um id que não existe
  const deB = await req('GET', `/api/casos/${k}/valor-hora?usuario=${b.dados.usuario.id}`, { cookie: a.cookie });
  const inexistente = await req('GET', `/api/casos/${k}/valor-hora?usuario=999999`, { cookie: a.cookie });
  assert.equal(inexistente.status, 400);
  assert.equal(deB.status, inexistente.status, JSON.stringify(deB.dados));
  assert.deepEqual(deB.dados, inexistente.dados);
});
