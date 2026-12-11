// "Esqueci minha senha" (sem login) e a redefinição da senha de alguém da equipe pelo responsável do escritório.
//
//   POST /api/auth/esqueci   { email }          → sempre a mesma resposta (não revela quem tem conta); se a pessoa
//                                                  existe, está ativa e o escritório não está suspenso, manda o link
//   POST /api/auth/redefinir { token, senha }   → troca a senha, derruba as sessões e os tokens de API da pessoa
//   POST /api/equipe/:id/senha (responsável)    → senha provisória nova para alguém da equipe (sem e-mail)
//
// O link: RITO_URL_PUBLICA + "/#/redefinir-senha?token=...". O token vai no fragmento (#), que o navegador não manda ao
// servidor nem a outros sites; vale 30 minutos e uma vez só, e um pedido novo apaga os anteriores. O banco guarda só o
// SHA-256. O endereço do link vem do .env, nunca do cabeçalho Host da requisição (que qualquer um forja).
import crypto from 'node:crypto';
import { banco, linha, query } from './db.js';
import { falha } from './http.js';
import { excedeu, ipDe, hashSenha, validarSenha, senhaProvisoria, exigirDono } from './auth.js';
import { enviarEmail } from './email.js';

const MINUTOS = 30;
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const limparEmail = (e) => String(e || '').trim().toLowerCase().slice(0, 254);
const RESPOSTA = { ok: true, mensagem: 'Se este e-mail tiver acesso ao Rito, enviamos um link para criar uma senha nova. Ele vale 30 minutos.' };

// pedidos antigos saem do banco (a tabela não cresce para sempre)
setInterval(() => {
  banco().query("DELETE FROM senha_redefinicoes WHERE expira_em < LOCALTIMESTAMP(0) - interval '1 day'").catch(() => {});
}, 3600000).unref();

function enderecoDoLink(token) {
  const base = String(process.env.RITO_URL_PUBLICA || '').replace(/\/+$/, '');
  if (!/^https?:\/\/[^\s/]+/.test(base)) return null;
  return `${base}/#/redefinir-senha?token=${token}`;
}

async function mandarLink(u, ip) {
  const token = crypto.randomBytes(32).toString('base64url');
  const link = enderecoDoLink(token);
  if (!link) { console.warn('[senha] RITO_URL_PUBLICA faltando no .env: o link de "esqueci minha senha" não foi enviado.'); return; }
  // um pedido novo apaga os anteriores ainda não usados (só o último link vale)
  await banco().query('DELETE FROM senha_redefinicoes WHERE usuario_id = $1 AND usado_em IS NULL', [u.id]);
  await banco().query(`INSERT INTO senha_redefinicoes (usuario_id, token_hash, expira_em, ip)
    VALUES ($1, $2, LOCALTIMESTAMP(0) + make_interval(mins => $3), $4)`, [u.id, sha(token), MINUTOS, ip]);
  const primeiro = String(u.nome || '').trim().split(/\s+/)[0] || '';
  await enviarEmail({
    para: u.email,
    assunto: 'Criar uma senha nova no Rito',
    texto: [
      `Olá${primeiro ? `, ${primeiro}` : ''}.`,
      '',
      `Recebemos um pedido para criar uma senha nova para o seu acesso ao Rito (${u.conta_nome}).`,
      `Para criar a senha, abra este link em até ${MINUTOS} minutos:`,
      link,
      '',
      'O link funciona uma vez só. Se não foi você que pediu, ignore este e-mail: a sua senha atual continua valendo.',
    ].join('\n'),
  });
}

export async function rotasSenhaPublicas(req, caminho, corpo) {
  if (caminho === '/api/auth/esqueci' && req.method === 'POST') {
    const mail = limparEmail(corpo.email);
    if (!mail || !mail.includes('@')) falha(400, 'Informe o seu e-mail.');
    if (excedeu(`esqueci-ip:${ipDe(req)}`, 10, 15) || excedeu(`esqueci-email:${mail}`, 3, 15)) {
      falha(429, 'Muitos pedidos. Espere alguns minutos e tente de novo.');
    }
    const u = (await banco().query(`SELECT u.id, u.nome, u.email, c.nome AS conta_nome FROM usuarios u JOIN contas c ON c.id = u.conta_id
      WHERE lower(u.email) = $1 AND u.ativo AND c.ativo`, [mail])).rows[0];
    // o envio roda depois da resposta: o tempo de resposta não revela se o e-mail existe
    const ip = ipDe(req).slice(0, 60);
    if (u) setImmediate(() => { mandarLink(u, ip).catch((e) => console.error('[senha] falha ao preparar o link:', e.message)); });
    return [200, RESPOSTA];
  }

  if (caminho === '/api/auth/redefinir' && req.method === 'POST') {
    if (excedeu(`redefinir-ip:${ipDe(req)}`, 20, 15)) falha(429, 'Muitas tentativas. Espere alguns minutos e tente de novo.');
    const token = typeof corpo.token === 'string' ? corpo.token.trim() : '';
    if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) falha(400, 'Link inválido ou vencido. Peça um link novo em "Esqueci minha senha".');
    const senha = validarSenha(corpo.senha);
    const hash = await hashSenha(senha);
    const cliente = await banco().connect();
    try {
      await cliente.query('BEGIN');
      // FOR UPDATE: dois cliques ao mesmo tempo no mesmo link não trocam a senha duas vezes
      const r = (await cliente.query(`SELECT r.id, r.usuario_id FROM senha_redefinicoes r
        JOIN usuarios u ON u.id = r.usuario_id JOIN contas c ON c.id = u.conta_id
        WHERE r.token_hash = $1 AND r.usado_em IS NULL AND r.expira_em > LOCALTIMESTAMP(0) AND u.ativo AND c.ativo
        FOR UPDATE OF r`, [sha(token)])).rows[0];
      if (!r) falha(400, 'Link inválido ou vencido. Peça um link novo em "Esqueci minha senha".');
      await cliente.query('UPDATE usuarios SET senha_hash = $2 WHERE id = $1', [r.usuario_id, hash]);
      await cliente.query('UPDATE senha_redefinicoes SET usado_em = LOCALTIMESTAMP(0) WHERE id = $1', [r.id]);
      await cliente.query('DELETE FROM senha_redefinicoes WHERE usuario_id = $1 AND usado_em IS NULL', [r.usuario_id]);
      // quem tinha a senha antiga (ou um token de API vazado) sai
      await cliente.query('DELETE FROM sessoes WHERE usuario_id = $1', [r.usuario_id]);
      await cliente.query('UPDATE tokens_api SET revogado_em = now() WHERE usuario_id = $1 AND revogado_em IS NULL', [r.usuario_id]);
      await cliente.query('COMMIT');
    } catch (e) { await cliente.query('ROLLBACK').catch(() => {}); throw e; } finally { cliente.release(); }
    return [200, { ok: true, mensagem: 'Senha nova criada. Entre com ela.' }];
  }
  return null;
}

// com login: o responsável do escritório dá uma senha provisória nova a alguém da equipe (dentro de comConta)
export async function rotasSenhaEquipe(req, caminho, corpo, u) {
  const r = caminho.match(/^\/api\/equipe\/(\d+)\/senha$/);
  if (!r || req.method !== 'POST') return null;
  exigirDono(u);
  const alvo = await linha('SELECT id, nome, email, papel FROM usuarios WHERE id = $1 AND conta_id = $2', [Number(r[1]), u.conta_id]);
  if (!alvo) falha(404, 'Pessoa não encontrada na equipe.');
  if (alvo.id === u.id || alvo.papel === 'dono') falha(400, 'A sua própria senha você troca em Configurações › Minha conta.');
  const provisoria = senhaProvisoria();
  await query('UPDATE usuarios SET senha_hash = $2 WHERE id = $1', [alvo.id, await hashSenha(provisoria)]);
  await query('DELETE FROM sessoes WHERE usuario_id = $1', [alvo.id]);
  await query('UPDATE tokens_api SET revogado_em = now() WHERE usuario_id = $1 AND revogado_em IS NULL', [alvo.id]);
  await query('DELETE FROM senha_redefinicoes WHERE usuario_id = $1 AND usado_em IS NULL', [alvo.id]);
  // a senha provisória aparece só nesta resposta (o responsável repassa; a pessoa troca em Minha conta)
  return [200, { usuario: { id: alvo.id, nome: alvo.nome, email: alvo.email }, senha_provisoria: provisoria }];
}
