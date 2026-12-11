// "Esqueci minha senha" pelo e-mail (Resend simulado por um servidor local) e a senha provisória nova dada pelo
// responsável do escritório. Dados fictícios; nenhum e-mail sai da máquina.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, fecharBanco, resendFalso;
const emails = []; // o que o "Resend" recebeu: { auth, corpo }

async function req(metodo, caminho, { corpo, cookie } = {}) {
  const res = await fetch(`${base}${caminho}`, {
    method: metodo,
    headers: { ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  return { status: res.status, dados: await res.json().catch(() => null), cookie: setCookie ? setCookie.split(';')[0] : cookie };
}

// o envio roda depois da resposta: espera o e-mail chegar ao Resend falso
async function esperarEmail(quantos) {
  for (let i = 0; i < 100 && emails.length < quantos; i++) await new Promise((ok) => setTimeout(ok, 30));
  assert.equal(emails.length, quantos, 'o e-mail não chegou ao Resend');
  return emails[quantos - 1];
}
const tokenDo = (email) => {
  const m = email.corpo.text.match(/https:\/\/painel\.exemplo\.test\/#\/redefinir-senha\?token=([A-Za-z0-9_-]+)/);
  assert.ok(m, `link fora do e-mail: ${email.corpo.text}`);
  return m[1];
};

before(async () => {
  resendFalso = http.createServer((rq, rs) => {
    let b = '';
    rq.on('data', (c) => { b += c; });
    rq.on('end', () => {
      emails.push({ auth: rq.headers.authorization, corpo: JSON.parse(b) });
      rs.writeHead(200, { 'Content-Type': 'application/json' });
      rs.end('{"id":"falso"}');
    });
  });
  await new Promise((ok) => resendFalso.listen(0, '127.0.0.1', ok));
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app', PG_MAX_CONEXOES: '1', MONITOR: '0', WHATSAPP_PROVEDOR: 'simulador', WA_SIMULADOR_MS: '0', IA_PROVEDOR: 'nenhum',
    RITO_CHAVE_SEGREDOS: 'chave-mestra-de-teste-com-mais-de-32-caracteres-seguros', DATAJUD_URL: 'http://127.0.0.1:9', DATAJUD_TENTATIVAS: '1',
    RESEND_API_KEY: 'chave-falsa-de-teste', RITO_EMAIL_REMETENTE: 'Rito <nao-responda@exemplo.test>',
    RESEND_URL: `http://127.0.0.1:${resendFalso.address().port}/emails`, RITO_URL_PUBLICA: 'https://painel.exemplo.test/',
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
  if (resendFalso) await new Promise((ok) => resendFalso.close(ok));
});

test('esqueci minha senha: link por e-mail, uso único, validade curta e sem revelar quem tem conta', async () => {
  const dona = await req('POST', '/api/auth/cadastro', { corpo: { escritorio: 'Escritório Exemplo', nome: 'Dora Dona', email: 'dora@senha.test', senha: 'SenhaForte123' } });
  assert.equal(dona.status, 201, JSON.stringify(dona.dados));
  const adv = await req('POST', '/api/equipe', { cookie: dona.cookie, corpo: { nome: 'Caio Advogado', email: 'caio@senha.test', papel: 'advogado' } });
  assert.equal(adv.status, 201);
  const caioAntes = await req('POST', '/api/auth/entrar', { corpo: { email: 'caio@senha.test', senha: adv.dados.senha_provisoria } });
  assert.equal(caioAntes.status, 200);

  // e-mail sem conta: a mesma resposta, e nada é enviado
  const ninguem = await req('POST', '/api/auth/esqueci', { corpo: { email: 'ninguem@senha.test' } });
  const caio = await req('POST', '/api/auth/esqueci', { corpo: { email: 'Caio@Senha.test' } });
  assert.equal(ninguem.status, 200);
  assert.deepEqual(ninguem.dados, caio.dados);
  assert.equal((await req('POST', '/api/auth/esqueci', { corpo: {} })).status, 400);

  // o e-mail vai para a pessoa, pelo Resend, com a chave do .env e o link do endereço público
  const mail = await esperarEmail(1);
  assert.equal(mail.auth, 'Bearer chave-falsa-de-teste');
  assert.deepEqual(mail.corpo.to, ['caio@senha.test']);
  assert.equal(mail.corpo.from, 'Rito <nao-responda@exemplo.test>');
  assert.match(mail.corpo.text, /Escritório Exemplo/);
  const token = tokenDo(mail);

  // senha fraca, link torto ou inventado: recusa
  assert.equal((await req('POST', '/api/auth/redefinir', { corpo: { token, senha: 'curta' } })).status, 400);
  assert.equal((await req('POST', '/api/auth/redefinir', { corpo: { token: 'x', senha: 'SenhaNova456' } })).status, 400);
  assert.equal((await req('POST', '/api/auth/redefinir', { corpo: { token: 'a'.repeat(43), senha: 'SenhaNova456' } })).status, 400);

  // link certo: troca a senha e derruba a sessão que estava aberta
  const ok = await req('POST', '/api/auth/redefinir', { corpo: { token, senha: 'SenhaNova456' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.dados));
  assert.equal((await req('GET', '/api/eu', { cookie: caioAntes.cookie })).status, 401);
  assert.equal((await req('POST', '/api/auth/entrar', { corpo: { email: 'caio@senha.test', senha: adv.dados.senha_provisoria } })).status, 401);
  assert.equal((await req('POST', '/api/auth/entrar', { corpo: { email: 'caio@senha.test', senha: 'SenhaNova456' } })).status, 200);
  // uso único
  assert.equal((await req('POST', '/api/auth/redefinir', { corpo: { token, senha: 'OutraSenha789' } })).status, 400);

  // dois pedidos seguidos: só o último link vale
  await req('POST', '/api/auth/esqueci', { corpo: { email: 'dora@senha.test' } });
  const primeiro = tokenDo(await esperarEmail(2));
  await req('POST', '/api/auth/esqueci', { corpo: { email: 'dora@senha.test' } });
  const segundo = tokenDo(await esperarEmail(3));
  assert.equal((await req('POST', '/api/auth/redefinir', { corpo: { token: primeiro, senha: 'SenhaNova456' } })).status, 400);

  // vencido (passou dos 30 minutos): recusa
  await pglite.query("UPDATE senha_redefinicoes SET expira_em = LOCALTIMESTAMP(0) - interval '1 minute' WHERE usado_em IS NULL");
  assert.equal((await req('POST', '/api/auth/redefinir', { corpo: { token: segundo, senha: 'SenhaNova456' } })).status, 400);
  assert.equal((await req('POST', '/api/auth/entrar', { corpo: { email: 'dora@senha.test', senha: 'SenhaForte123' } })).status, 200);

  // trocar a senha (ou o e-mail) em Minha conta cancela o link pedido antes
  const caioLogado = await req('POST', '/api/auth/entrar', { corpo: { email: 'caio@senha.test', senha: 'SenhaNova456' } });
  await req('POST', '/api/auth/esqueci', { corpo: { email: 'caio@senha.test' } });
  const antesDaTroca = tokenDo(await esperarEmail(4));
  assert.equal((await req('POST', '/api/eu/senha', { cookie: caioLogado.cookie, corpo: { atual: 'SenhaNova456', nova: 'SenhaNova789' } })).status, 200);
  assert.equal((await req('POST', '/api/auth/redefinir', { corpo: { token: antesDaTroca, senha: 'OutraSenha321' } })).status, 400);
  await req('POST', '/api/auth/esqueci', { corpo: { email: 'caio@senha.test' } });
  const antesDoEmail = tokenDo(await esperarEmail(5));
  assert.equal((await req('PATCH', '/api/eu', { cookie: caioLogado.cookie, corpo: { email: 'caio.novo@senha.test', senha_atual: 'SenhaNova789' } })).status, 200);
  assert.equal((await req('POST', '/api/auth/redefinir', { corpo: { token: antesDoEmail, senha: 'OutraSenha321' } })).status, 400);
  assert.equal((await req('PATCH', '/api/eu', { cookie: caioLogado.cookie, corpo: { email: 'caio@senha.test', senha_atual: 'SenhaNova789' } })).status, 200);

  // sem a chave do Resend: responde igual, não envia e não quebra
  delete process.env.RESEND_API_KEY;
  assert.equal((await req('POST', '/api/auth/esqueci', { corpo: { email: 'dora@senha.test' } })).status, 200);
  await new Promise((ok) => setTimeout(ok, 300));
  assert.equal(emails.length, 5);
  process.env.RESEND_API_KEY = 'chave-falsa-de-teste';
});

test('o responsável dá uma senha provisória nova a alguém da equipe', async () => {
  const dona = await req('POST', '/api/auth/entrar', { corpo: { email: 'dora@senha.test', senha: 'SenhaForte123' } });
  const caio = await req('POST', '/api/auth/entrar', { corpo: { email: 'caio@senha.test', senha: 'SenhaNova789' } });
  const eqp = (await req('GET', '/api/equipe', { cookie: dona.cookie })).dados.equipe;
  const idCaio = eqp.find((p) => p.email === 'caio@senha.test').id;

  const r = await req('POST', `/api/equipe/${idCaio}/senha`, { cookie: dona.cookie, corpo: {} });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.match(r.dados.senha_provisoria, /^[A-Za-z]+\d{2}$/);
  assert.equal((await req('GET', '/api/eu', { cookie: caio.cookie })).status, 401, 'a sessão antiga cai');
  assert.equal((await req('POST', '/api/auth/entrar', { corpo: { email: 'caio@senha.test', senha: 'SenhaNova789' } })).status, 401);
  const caio2 = await req('POST', '/api/auth/entrar', { corpo: { email: 'caio@senha.test', senha: r.dados.senha_provisoria } });
  assert.equal(caio2.status, 200);

  // quem não é responsável não usa; o responsável não usa em si mesmo; outro escritório não alcança
  assert.equal((await req('POST', `/api/equipe/${dona.dados.usuario.id}/senha`, { cookie: caio2.cookie, corpo: {} })).status, 403);
  assert.equal((await req('POST', `/api/equipe/${dona.dados.usuario.id}/senha`, { cookie: dona.cookie, corpo: {} })).status, 400);
  const outro = await req('POST', '/api/auth/cadastro', { corpo: { escritorio: 'Outro Exemplo', nome: 'Otto Dono', email: 'otto@senha.test', senha: 'SenhaForte123' } });
  assert.equal(outro.status, 201);
  assert.equal((await req('POST', `/api/equipe/${idCaio}/senha`, { cookie: outro.cookie, corpo: {} })).status, 404);

  // fica na auditoria, sem a senha
  const aud = JSON.stringify((await req('GET', '/api/auditoria', { cookie: dona.cookie })).dados);
  assert.ok(aud.includes('equipe.redefinir_senha'));
  assert.ok(!aud.includes(r.dados.senha_provisoria), 'a senha provisória foi para a auditoria');
});
