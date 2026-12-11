// Escritórios clientes (administrador da instalação, RITO_ADMIN_EMAILS): com o cadastro público fechado, o
// administrador cria o escritório com o responsável, suspende (ninguém entra, sessão aberta cai) e reativa.
// Quem não é administrador, e token de API, não abre a tela. Dados fictícios.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, fecharBanco;

async function req(metodo, caminho, { corpo, cookie, bearer } = {}) {
  const res = await fetch(`${base}${caminho}`, {
    method: metodo,
    headers: {
      ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
    },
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
  delete process.env.CADASTRO_ABERTO; // padrão: só o primeiro escritório se cadastra sozinho
  Object.assign(process.env, {
    DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app', PG_MAX_CONEXOES: '1', MONITOR: '0', WHATSAPP_PROVEDOR: 'simulador', WA_SIMULADOR_MS: '0', IA_PROVEDOR: 'nenhum',
    RITO_CHAVE_SEGREDOS: 'chave-mestra-de-teste-com-mais-de-32-caracteres-seguros', DATAJUD_URL: 'http://127.0.0.1:9', DATAJUD_TENTATIVAS: '1',
    RITO_ADMIN_EMAILS: ' Admin@Plataforma.test , outro@plataforma.test',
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

test('escritórios clientes: o administrador cria, suspende e reativa; o resto não abre a tela', async () => {
  // o primeiro escritório (o do administrador) nasce pelo passo a passo
  const adm = await req('POST', '/api/auth/cadastro', { corpo: { escritorio: 'Central Exemplo', nome: 'Ana Admin', email: 'admin@plataforma.test', senha: 'SenhaForte123' } });
  assert.equal(adm.status, 201, JSON.stringify(adm.dados));
  assert.equal(adm.dados.plataforma.admin, true);
  assert.equal((await req('GET', '/api/eu', { cookie: adm.cookie })).dados.plataforma.admin, true);

  // depois dele, o cadastro público fica fechado
  const publico = await req('POST', '/api/auth/cadastro', { corpo: { escritorio: 'Intruso', nome: 'Ivo Intruso', email: 'ivo@fora.test', senha: 'SenhaForte123' } });
  assert.equal(publico.status, 403);

  // o administrador cria o escritório do cliente, com o responsável e a senha provisória
  const novo = await req('POST', '/api/admin/escritorios', { cookie: adm.cookie, corpo: { escritorio: 'Silva Advocacia Exemplo', nome: 'Beto Silva', email: 'Beto@Cliente.test', oab: 'SP 123' } });
  assert.equal(novo.status, 201, JSON.stringify(novo.dados));
  assert.equal(novo.dados.escritorio.nome, 'Silva Advocacia Exemplo');
  assert.equal(novo.dados.escritorio.responsavel_email, 'beto@cliente.test');
  assert.equal(novo.dados.escritorio.ativo, true);
  assert.match(novo.dados.senha_provisoria, /^[A-Za-z]+\d{2}$/);
  const clienteId = novo.dados.escritorio.id;

  // e-mail repetido e campos faltando
  assert.equal((await req('POST', '/api/admin/escritorios', { cookie: adm.cookie, corpo: { escritorio: 'Outro', nome: 'Outro', email: 'beto@cliente.test' } })).status, 409);
  assert.equal((await req('POST', '/api/admin/escritorios', { cookie: adm.cookie, corpo: { escritorio: '', nome: 'Sem Nome', email: 'x@cliente.test' } })).status, 400);

  // o responsável entra com a senha provisória, é dono do escritório dele e não é administrador da instalação
  const beto = await req('POST', '/api/auth/entrar', { corpo: { email: 'beto@cliente.test', senha: novo.dados.senha_provisoria } });
  assert.equal(beto.status, 200, JSON.stringify(beto.dados));
  assert.equal(beto.dados.usuario.papel, 'dono');
  assert.equal(beto.dados.conta.id, clienteId);
  assert.equal(beto.dados.plataforma.admin, false);
  for (const [m, c, corpo] of [['GET', '/api/admin/escritorios'], ['POST', '/api/admin/escritorios', { escritorio: 'X', nome: 'X', email: 'x@x.test' }], ['PATCH', `/api/admin/escritorios/${adm.dados.conta.id}`, { ativo: false }]]) {
    assert.equal((await req(m, c, { cookie: beto.cookie, corpo })).status, 403, `${m} ${c} aberto para quem não é administrador`);
  }
  assert.equal((await req('GET', '/api/admin/escritorios')).status, 401);

  // a lista mostra os dois escritórios, com o responsável de cada um
  const lista = await req('GET', '/api/admin/escritorios', { cookie: adm.cookie });
  assert.equal(lista.status, 200);
  assert.equal(lista.dados.cadastro_publico, false);
  assert.equal(lista.dados.meu_escritorio, adm.dados.conta.id);
  assert.deepEqual(lista.dados.escritorios.map((e) => e.nome).sort(), ['Central Exemplo', 'Silva Advocacia Exemplo']);
  assert.equal(lista.dados.escritorios.find((e) => e.id === clienteId).responsavel_nome, 'Beto Silva');

  // o administrador não suspende o próprio escritório
  assert.equal((await req('PATCH', `/api/admin/escritorios/${adm.dados.conta.id}`, { cookie: adm.cookie, corpo: { ativo: false } })).status, 400);
  assert.equal((await req('PATCH', `/api/admin/escritorios/${clienteId}`, { cookie: adm.cookie, corpo: { ativo: 'nao' } })).status, 400);
  assert.equal((await req('PATCH', '/api/admin/escritorios/999999', { cookie: adm.cookie, corpo: { ativo: false } })).status, 404);

  // suspenso: a sessão aberta cai e o login avisa (só com a senha certa)
  const susp = await req('PATCH', `/api/admin/escritorios/${clienteId}`, { cookie: adm.cookie, corpo: { ativo: false } });
  assert.equal(susp.status, 200, JSON.stringify(susp.dados));
  assert.equal(susp.dados.escritorio.ativo, false);
  assert.equal((await req('GET', '/api/eu', { cookie: beto.cookie })).status, 401);
  const barrado = await req('POST', '/api/auth/entrar', { corpo: { email: 'beto@cliente.test', senha: novo.dados.senha_provisoria } });
  assert.equal(barrado.status, 403);
  assert.match(barrado.dados.erro, /suspenso/);
  const senhaErrada = await req('POST', '/api/auth/entrar', { corpo: { email: 'beto@cliente.test', senha: 'SenhaErrada999' } });
  assert.equal(senhaErrada.status, 401, 'senha errada não revela que o escritório existe');
  // WhatsApp por QR ainda ligado: a mensagem que chega ao escritório suspenso é ignorada (nada gravado nem respondido)
  const { receber } = await import('../src/atendimento.js');
  const msg = await receber(clienteId, { jid: '5521977770001@s.whatsapp.net', numero: '5521977770001', nome: 'Contato Exemplo', texto: 'Oi, preciso de um advogado' });
  assert.deepEqual(msg, { ignorada: true, motivo: 'escritorio_suspenso' });

  // reativado: entra de novo com a mesma senha
  const reat = await req('PATCH', `/api/admin/escritorios/${clienteId}`, { cookie: adm.cookie, corpo: { ativo: true } });
  assert.equal(reat.dados.escritorio.ativo, true);
  assert.equal((await req('POST', '/api/auth/entrar', { corpo: { email: 'beto@cliente.test', senha: novo.dados.senha_provisoria } })).status, 200);

  // token de API do administrador não abre a tela (só com login)
  const tok = await req('POST', '/api/tokens', { cookie: adm.cookie, corpo: { nome: 'Teste', escopo: 'escrita' } });
  assert.equal(tok.status, 201, JSON.stringify(tok.dados));
  assert.equal((await req('GET', '/api/admin/escritorios', { bearer: tok.dados.token })).status, 403);

  // e-mail da lista não basta: quem é de outro escritório e troca o próprio e-mail para um endereço livre da lista
  // continua sem acesso (administrador é só o responsável pelo primeiro escritório)
  const beto2 = await req('POST', '/api/auth/entrar', { corpo: { email: 'beto@cliente.test', senha: novo.dados.senha_provisoria } });
  const troca = await req('PATCH', '/api/eu', { cookie: beto2.cookie, corpo: { email: 'outro@plataforma.test', senha_atual: novo.dados.senha_provisoria } });
  assert.equal(troca.status, 200, JSON.stringify(troca.dados));
  assert.equal(troca.dados.plataforma.admin, false);
  assert.equal((await req('GET', '/api/admin/escritorios', { cookie: beto2.cookie })).status, 403);
  assert.equal((await req('PATCH', `/api/admin/escritorios/${adm.dados.conta.id}`, { cookie: beto2.cookie, corpo: { ativo: false } })).status, 403);

  // tudo fica na auditoria do escritório do administrador
  const aud = await req('GET', '/api/auditoria', { cookie: adm.cookie });
  assert.equal(aud.status, 200, JSON.stringify(aud.dados));
  const acoes = JSON.stringify(aud.dados);
  for (const a of ['admin.escritorio.criar', 'admin.escritorio.suspender', 'admin.escritorio.reativar']) assert.ok(acoes.includes(a), `${a} fora da auditoria`);
});
