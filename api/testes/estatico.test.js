// Painel e site servidos pela própria API (Docker/Easypanel, src/estatico.js) e as contas do backup diário
// (src/backup-diario.js). Sem banco: pastas temporárias com arquivos de exemplo.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

let raiz, servidor, base;

before(async () => {
  raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-estatico-'));
  const painel = path.join(raiz, 'painel');
  const landing = path.join(raiz, 'landing');
  fs.mkdirSync(path.join(painel, 'assets'), { recursive: true });
  fs.mkdirSync(landing);
  fs.writeFileSync(path.join(painel, 'index.html'), '<div id="root"></div>');
  fs.writeFileSync(path.join(painel, 'assets', 'app-abc123.js'), 'console.log(1)');
  fs.writeFileSync(path.join(painel, 'favicon.svg'), '<svg/>');
  fs.writeFileSync(path.join(painel, '.env'), 'SEGREDO=1');
  fs.writeFileSync(path.join(landing, 'index.html'), '<html>site</html>');
  fs.writeFileSync(path.join(raiz, 'segredo.txt'), 'nao pode sair');
  Object.assign(process.env, { RITO_PAINEL_PASTA: painel, RITO_LANDING_PASTA: landing });
  const { servirEstatico } = await import('../src/estatico.js');
  servidor = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://local');
    const caminho = url.pathname.replace(/\/+$/, '') || '/';
    if (!(await servirEstatico(req, res, caminho, url))) { res.writeHead(404); res.end('404'); }
  });
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${servidor.address().port}`;
});

after(async () => {
  if (servidor) await new Promise((ok) => servidor.close(ok));
  fs.rmSync(raiz, { recursive: true, force: true });
  delete process.env.RITO_PAINEL_PASTA;
  delete process.env.RITO_LANDING_PASTA;
});

// http.get não normaliza o caminho (o fetch normaliza ../): manda exatamente o que um atacante mandaria
const pegar = (caminho, metodo = 'GET') => new Promise((ok, erro) => {
  const r = http.request(`${base}${caminho}`, { method: metodo }, (res) => {
    let corpo = '';
    res.on('data', (c) => { corpo += c; });
    res.on('end', () => ok({ status: res.statusCode, corpo, cab: res.headers }));
  });
  r.on('error', erro);
  r.end();
});

test('painel: arquivos, tela pelo index.html e cache certo', async () => {
  const inicio = await pegar('/');
  assert.equal(inicio.status, 200);
  assert.equal(inicio.corpo, '<div id="root"></div>');
  assert.equal(inicio.cab['cache-control'], 'no-cache');
  assert.equal(inicio.cab['x-frame-options'], 'DENY');
  assert.match(inicio.cab['permissions-policy'], /microphone=\(self\)/, 'o painel grava áudio do WhatsApp');
  assert.match(inicio.cab['permissions-policy'], /camera=\(\)/);
  assert.equal((await pegar('/clientes')).corpo, '<div id="root"></div>', 'tela sem arquivo cai no index.html');
  const js = await pegar('/assets/app-abc123.js');
  assert.equal(js.status, 200);
  assert.match(js.cab['content-type'], /javascript/);
  assert.match(js.cab['cache-control'], /immutable/);
  assert.equal((await pegar('/favicon.svg')).cab['content-type'], 'image/svg+xml');
  assert.equal((await pegar('/assets/nao-existe.js')).status, 404, 'arquivo que não existe não vira index.html');
  const head = await pegar('/', 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(head.corpo, '');
  assert.equal((await pegar('/', 'POST')).status, 404);
  assert.equal((await pegar('/api/eu')).status, 404, '/api fica com a API');
});

test('site do escritório em /landing/', async () => {
  assert.equal((await pegar('/landing/')).corpo, '<html>site</html>');
  const semBarra = await pegar('/landing?conta=3');
  assert.equal(semBarra.status, 301, 'sem a barra, os endereços relativos do site quebram');
  assert.equal(semBarra.cab.location, '/landing/?conta=3');
  assert.equal((await pegar('/landing/?conta=3')).corpo, '<html>site</html>');
  assert.match((await pegar('/landing/')).cab['permissions-policy'], /microphone=\(\)/, 'o site não usa microfone');
  assert.equal((await pegar('/landing/index.html')).status, 200);
});

test('nada sai de fora das pastas', async () => {
  for (const c of ['/../segredo.txt', '/%2e%2e/segredo.txt', '/..%2fsegredo.txt', '/%2e%2e%2fsegredo.txt', '/landing/../segredo.txt',
    '/landing/..%2fsegredo.txt', '/assets/..%2f..%2fsegredo.txt', '/..%5csegredo.txt', '/.env', '/%2eenv', '/x%00.js', '/%E0%A4%A']) {
    const r = await pegar(c);
    assert.ok(!r.corpo.includes('nao pode sair') && !r.corpo.includes('SEGREDO'), `${c} vazou: ${r.corpo}`);
    assert.ok(r.status === 404 || r.corpo === '<div id="root"></div>', `${c} -> ${r.status}`);
  }
});

test('backup diário: hora, arquivo do dia e quantos guardar', async () => {
  const { horaConfigurada, precisaHoje, paraApagar, agoraNoFuso } = await import('../src/backup-diario.js');
  assert.equal(horaConfigurada('3:00'), '03:00');
  assert.equal(horaConfigurada('23:59'), '23:59');
  for (const ruim of ['', '24:00', '12:60', '3h', 'meia-noite']) assert.equal(horaConfigurada(ruim), null);
  const hoje = { dia: '2026-12-11', hora: '03:10' };
  assert.equal(precisaHoje([], hoje, '03:00'), true);
  assert.equal(precisaHoje(['rito-2026-12-11.ritobkp'], hoje, '03:00'), false, 'já tem o de hoje');
  assert.equal(precisaHoje([], { ...hoje, hora: '02:59' }, '03:00'), false, 'ainda não deu a hora');
  const arquivos = ['rito-2026-12-01.ritobkp', 'rito-2026-12-03.ritobkp', 'rito-2026-12-02.ritobkp', 'manual.ritobkp', 'rito-2026-12-04.ritobkp'];
  assert.deepEqual(paraApagar(arquivos, 2), ['rito-2026-12-01.ritobkp', 'rito-2026-12-02.ritobkp']);
  assert.deepEqual(paraApagar(arquivos, 10), []);
  assert.deepEqual(paraApagar(arquivos, 0), ['rito-2026-12-01.ritobkp', 'rito-2026-12-02.ritobkp', 'rito-2026-12-03.ritobkp'], 'guarda pelo menos 1');
  // 11/12/2026 01:30 UTC ainda é 10/12 em Fortaleza (UTC-3)
  assert.deepEqual(agoraNoFuso(new Date('2026-12-11T01:30:00Z'), 'America/Fortaleza'), { dia: '2026-12-10', hora: '22:30' });
});
