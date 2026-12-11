// Escritórios clientes: a tela do administrador da instalação (quem oferece o Rito para vários escritórios, ex.: a
// Nexium). Lista os escritórios, cria um escritório novo com o responsável e uma senha provisória, e suspende ou
// reativa o acesso. Uma mensagem de WhatsApp que chega a um escritório suspenso (sessão por QR ainda ligada) é ignorada
// em src/atendimento.js (receber): nada é gravado nem respondido.
//
// Quem é administrador: o responsável pelo primeiro escritório da instalação, com o e-mail em RITO_ADMIN_EMAILS no .env
// (src/auth.js, ehAdminPlataforma), entrando com o login normal (cookie de sessão; token de API não serve).
// O cadastro público continua fechado depois do primeiro escritório (sem CADASTRO_ABERTO): os escritórios novos nascem
// aqui.
//
// Suspender: contas.ativo = false. O login avisa que o escritório está suspenso, as sessões, os tokens de API, as chaves
// de integração e os webhooks param de valer (todos conferem contas.ativo), e as rotinas em segundo plano (DataJud,
// DJEN, WhatsApp, lembretes) pulam o escritório. Nada é apagado: reativar devolve tudo como estava.
//
// contas e usuarios não têm RLS (o login precisa delas antes de saber o escritório): estas rotas leem as duas tabelas
// diretamente e só mostram dados de cadastro (nome do escritório, do responsável e e-mail), nunca processos ou clientes.
import { banco, comConta } from './db.js';
import { falha, texto } from './http.js';
import { ehAdminPlataforma, hashSenha, senhaProvisoria, validarEmail, cadastroLiberado } from './auth.js';
import { registrarAuditoria } from './auditoria.js';

const SELECT_ESCRITORIOS = `
  SELECT c.id, c.nome, c.ativo, c.criado_em,
    (SELECT count(*) FROM usuarios u WHERE u.conta_id = c.id AND u.ativo)::int AS pessoas,
    (SELECT max(u.ultimo_acesso) FROM usuarios u WHERE u.conta_id = c.id) AS ultimo_acesso,
    d.nome AS responsavel_nome, d.email AS responsavel_email
  FROM contas c
  LEFT JOIN LATERAL (SELECT nome, email FROM usuarios u WHERE u.conta_id = c.id AND u.papel = 'dono' ORDER BY u.id LIMIT 1) d ON true`;

async function escritorio(id) {
  const e = (await banco().query(`${SELECT_ESCRITORIOS} WHERE c.id = $1`, [id])).rows[0];
  if (!e) falha(404, 'Escritório não encontrado.');
  return e;
}

// registro na auditoria do escritório do próprio administrador (quem fez, o quê, em qual escritório)
const auditar = (u, req, acao, entidadeId, depois) =>
  comConta(u.conta_id, () => registrarAuditoria({ usuario: u, acao, entidade: 'escritorio', entidadeId, depois, req })).catch(() => {});

export async function rotasAdmin(req, caminho, corpo, u) {
  if (!(await ehAdminPlataforma(u))) falha(403, 'Só o administrador desta instalação abre a tela de escritórios.');
  const m = req.method;
  let r;

  if (caminho === '/api/admin/escritorios' && m === 'GET') {
    const escritorios = (await banco().query(`${SELECT_ESCRITORIOS} ORDER BY c.ativo DESC, lower(c.nome), c.id`)).rows;
    // aviso na tela: com o cadastro público aberto, qualquer pessoa cria escritório nesta instalação
    return [200, { escritorios, cadastro_publico: await cadastroLiberado(), meu_escritorio: u.conta_id }];
  }

  if (caminho === '/api/admin/escritorios' && m === 'POST') {
    const nomeEscritorio = texto(corpo.escritorio, { campo: 'o nome do escritório', max: 120, obrigatorio: true });
    const nome = texto(corpo.nome, { campo: 'o nome do responsável', max: 120, obrigatorio: true });
    const mail = validarEmail(corpo.email);
    const oab = texto(corpo.oab, { campo: 'a OAB', max: 20 });
    const provisoria = senhaProvisoria();
    const hash = await hashSenha(provisoria);
    const cliente = await banco().connect();
    let criado;
    try {
      await cliente.query('BEGIN');
      if ((await cliente.query('SELECT 1 FROM usuarios WHERE lower(email) = $1', [mail])).rowCount) falha(409, 'Já existe uma conta com este e-mail.');
      const conta = (await cliente.query('INSERT INTO contas (nome) VALUES ($1) RETURNING id', [nomeEscritorio])).rows[0];
      const dono = (await cliente.query(`INSERT INTO usuarios (conta_id, nome, email, senha_hash, papel, oab)
        VALUES ($1, $2, $3, $4, 'dono', $5) RETURNING id`, [conta.id, nome, mail, hash, oab])).rows[0];
      await cliente.query('COMMIT');
      criado = { contaId: conta.id, donoId: dono.id };
    } catch (e) { await cliente.query('ROLLBACK').catch(() => {}); throw e; } finally { cliente.release(); }
    await auditar(u, req, 'admin.escritorio.criar', criado.contaId, { escritorio_id: criado.contaId, responsavel_id: criado.donoId });
    // a senha provisória aparece só nesta resposta: o administrador repassa, e o responsável troca em Minha conta
    return [201, { escritorio: await escritorio(criado.contaId), senha_provisoria: provisoria }];
  }

  if ((r = caminho.match(/^\/api\/admin\/escritorios\/(\d+)$/)) && m === 'PATCH') {
    const id = Number(r[1]);
    if (typeof corpo.ativo !== 'boolean') falha(400, 'ativo: true para reativar ou false para suspender.');
    const antes = await escritorio(id);
    if (!corpo.ativo && id === u.conta_id) falha(400, 'Você não pode suspender o seu próprio escritório (perderia o acesso a esta tela).');
    await banco().query('UPDATE contas SET ativo = $2 WHERE id = $1', [id, corpo.ativo]);
    if (antes.ativo !== corpo.ativo) {
      await auditar(u, req, corpo.ativo ? 'admin.escritorio.reativar' : 'admin.escritorio.suspender', id, { escritorio_id: id, ativo: corpo.ativo });
    }
    return [200, { escritorio: await escritorio(id) }];
  }

  return [404, { erro: 'Rota não encontrada.' }];
}
