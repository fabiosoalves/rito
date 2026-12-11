// Escritórios clientes: a tela do administrador da instalação (RITO_ADMIN_EMAILS no .env da API). Lista os
// escritórios, cria um escritório novo com o responsável e uma senha provisória, e suspende ou reativa o acesso.
// A API confere tudo de novo (api/src/admin.js): esconder a tela é só conveniência.
import { useEffect, useState, type FormEvent } from 'react';
import { Building2, Check, Copy, Pause, Play, Plus, X } from 'lucide-react';
import { adminApi, ErroApi, type EscritorioCliente } from '../lib/api';
import { Botao, Busca, Campo, Modal, Pagina, Pilula, Tabela, Topo, dataBr, type Coluna } from '../ui/kit';

const mensagem = (e: unknown, padrao: string) => (e instanceof ErroApi ? e.message : padrao);

export function PaginaAdminEscritorios() {
  const [lista, setLista] = useState<EscritorioCliente[] | null>(null);
  const [cadastroPublico, setCadastroPublico] = useState(false);
  const [meu, setMeu] = useState<number | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [busca, setBusca] = useState('');
  const [novo, setNovo] = useState(false);
  const [confirmar, setConfirmar] = useState<EscritorioCliente | null>(null);
  const [mudando, setMudando] = useState(false);
  const [criado, setCriado] = useState<{ escritorio: string; email: string; senha: string } | null>(null);
  const [copiado, setCopiado] = useState(false);

  async function carregar() {
    setErro(null);
    try {
      const r = await adminApi.listar();
      setLista(r.escritorios);
      setCadastroPublico(r.cadastro_publico);
      setMeu(r.meu_escritorio);
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível carregar os escritórios.'));
    }
  }
  useEffect(() => { void carregar(); }, []);

  async function mudarAtivo(e: EscritorioCliente) {
    setMudando(true);
    setErro(null);
    try {
      await adminApi.ativo(e.id, !e.ativo);
      setConfirmar(null);
      await carregar();
    } catch (err) {
      setErro(mensagem(err, 'Não foi possível mudar o acesso do escritório.'));
      setConfirmar(null);
    } finally {
      setMudando(false);
    }
  }

  const termo = busca.trim().toLowerCase();
  const visiveis = (lista || []).filter((e) => !termo || `${e.nome} ${e.responsavel_nome ?? ''} ${e.responsavel_email ?? ''}`.toLowerCase().includes(termo));
  const ativos = (lista || []).filter((e) => e.ativo).length;

  const colunas: Coluna<EscritorioCliente>[] = [
    { id: 'nome', titulo: 'Escritório', ordem: (e) => e.nome, celula: (e) => (
      <div className="min-w-0">
        <div className="font-semibold truncate">{e.nome}{e.id === meu && <span className="text-neutral-500 font-normal"> (o seu)</span>}</div>
        <div className="text-xs text-neutral-500">desde {dataBr(e.criado_em)}</div>
      </div>
    ) },
    { id: 'responsavel', titulo: 'Responsável', ordem: (e) => e.responsavel_nome || '', celula: (e) => (
      <div className="min-w-0">
        <div className="truncate">{e.responsavel_nome || '—'}</div>
        <div className="text-xs text-neutral-500 truncate">{e.responsavel_email || ''}</div>
      </div>
    ) },
    { id: 'pessoas', titulo: 'Pessoas', ordem: (e) => e.pessoas, celula: (e) => e.pessoas },
    { id: 'acesso', titulo: 'Último acesso', ordem: (e) => e.ultimo_acesso || '', celula: (e) => dataBr(e.ultimo_acesso) },
    { id: 'situacao', titulo: 'Situação', ordem: (e) => (e.ativo ? 0 : 1), celula: (e) => (e.ativo ? <Pilula tom="ok">Ativo</Pilula> : <Pilula tom="urgente">Suspenso</Pilula>) },
    { id: 'acoes', titulo: '', classe: 'text-right', celula: (e) => (
      e.id === meu ? null : e.ativo
        ? <Botao icone={Pause} onClick={() => setConfirmar(e)}>Suspender</Botao>
        : <Botao icone={Play} onClick={() => setConfirmar(e)}>Reativar</Botao>
    ) },
  ];

  return (
    <Pagina>
      <Topo
        titulo="Escritórios clientes"
        sub={lista ? `${ativos} ativo(s) de ${lista.length}` : undefined}
        acoes={<Botao escuro icone={Plus} onClick={() => setNovo(true)}>Novo escritório</Botao>}
      />
      <div className="space-y-4">
        {cadastroPublico && (
          <div className="k-aviso-linha" data-tom="urgente">
            O cadastro público está aberto: qualquer pessoa consegue criar um escritório nesta instalação. Para os escritórios
            nascerem só por esta tela, deixe CADASTRO_ABERTO vazio (ou 0) no .env da API e reinicie.
          </div>
        )}
        {erro && <div className="k-aviso-linha" data-tom="urgente">{erro}</div>}

        {criado && (
          <div className="card-superficie rounded-[24px] p-5 space-y-2">
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-semibold">
                {criado.escritorio} criado. Copie o acesso agora: a senha provisória não aparece de novo.
              </span>
              <button type="button" className="sl-icone-btn" onClick={() => setCriado(null)} aria-label="Fechar"><X className="w-4 h-4" /></button>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span className="px-3 py-1.5 rounded-xl font-mono border border-black/[0.06]">
                {criado.email} · <strong>{criado.senha}</strong>
              </span>
              <Botao
                icone={copiado ? Check : Copy}
                onClick={() => {
                  void navigator.clipboard.writeText(`Acesso ao Rito\nE-mail: ${criado.email}\nSenha provisória: ${criado.senha}\nTroque a senha em Configurações › Minha conta.`);
                  setCopiado(true);
                }}
              >
                {copiado ? 'Copiado' : 'Copiar acesso'}
              </Botao>
            </div>
          </div>
        )}

        <div className="k-barra"><Busca valor={busca} onChange={setBusca} placeholder="Escritório, responsável ou e-mail" /></div>
        {lista && (
          <Tabela
            colunas={colunas}
            linhas={visiveis}
            chave={(e) => e.id}
            rotulo="escritórios"
            reiniciarCom={busca}
          />
        )}
      </div>

      {novo && (
        <ModalNovoEscritorio
          onFechar={() => setNovo(false)}
          onCriado={(r) => {
            setNovo(false);
            setCopiado(false);
            setCriado(r);
            void carregar();
          }}
        />
      )}

      {confirmar && (
        <Modal
          titulo={confirmar.ativo ? `Suspender ${confirmar.nome}?` : `Reativar ${confirmar.nome}?`}
          onFechar={() => setConfirmar(null)}
          largura={520}
          rodape={
            <>
              <Botao onClick={() => setConfirmar(null)}>Cancelar</Botao>
              <Botao escuro icone={confirmar.ativo ? Pause : Play} disabled={mudando} onClick={() => void mudarAtivo(confirmar)}>
                {mudando ? 'Salvando…' : confirmar.ativo ? 'Suspender acesso' : 'Reativar acesso'}
              </Botao>
            </>
          }
        >
          <p className="text-sm text-neutral-600 px-1">
            {confirmar.ativo
              ? 'Ninguém do escritório consegue entrar enquanto estiver suspenso, e as rotinas automáticas (tribunais, WhatsApp, lembretes) param. Nada é apagado: ao reativar, tudo volta como estava.'
              : 'A equipe volta a entrar com as mesmas senhas, e as rotinas automáticas voltam a rodar.'}
          </p>
        </Modal>
      )}
    </Pagina>
  );
}

function ModalNovoEscritorio({ onFechar, onCriado }: {
  onFechar: () => void;
  onCriado: (r: { escritorio: string; email: string; senha: string }) => void;
}) {
  const [escritorio, setEscritorio] = useState('');
  const [nome, setNome] = useState('');
  const [email, setEmail] = useState('');
  const [oab, setOab] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  async function criar(e?: FormEvent) {
    e?.preventDefault();
    setSalvando(true);
    setErro(null);
    try {
      const r = await adminApi.criar({ escritorio, nome, email, oab: oab.trim() || undefined });
      onCriado({ escritorio: r.escritorio.nome, email: r.escritorio.responsavel_email || email, senha: r.senha_provisoria });
    } catch (err) {
      setErro(mensagem(err, 'Não foi possível criar o escritório.'));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Modal
      titulo="Novo escritório"
      sub="O responsável recebe uma senha provisória e troca no primeiro acesso."
      onFechar={onFechar}
      largura={560}
      rodape={
        <>
          <Botao onClick={onFechar}>Cancelar</Botao>
          <Botao escuro icone={Building2} disabled={salvando || !escritorio.trim() || !nome.trim() || !email.trim()} onClick={() => void criar()}>
            {salvando ? 'Criando…' : 'Criar escritório'}
          </Botao>
        </>
      }
    >
      <form className="space-y-3" onSubmit={(e) => void criar(e)}>
        {erro && <div className="k-aviso-linha" data-tom="urgente">{erro}</div>}
        <Campo rotulo="Nome do escritório">
          <input className="k-input" value={escritorio} maxLength={120} onChange={(e) => setEscritorio(e.target.value)} autoFocus />
        </Campo>
        <Campo rotulo="Nome do advogado responsável">
          <input className="k-input" value={nome} maxLength={120} onChange={(e) => setNome(e.target.value)} />
        </Campo>
        <Campo rotulo="E-mail do responsável (é o login)">
          <input className="k-input" type="email" value={email} maxLength={200} onChange={(e) => setEmail(e.target.value)} />
        </Campo>
        <Campo rotulo="OAB (opcional)">
          <input className="k-input" value={oab} maxLength={20} onChange={(e) => setOab(e.target.value)} />
        </Campo>
        <button type="submit" hidden aria-hidden="true" />
      </form>
    </Modal>
  );
}
