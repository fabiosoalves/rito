// Sobre o Rito: a licença (MIT) e o crédito de quem fez o projeto. Só informa; não pede nada a quem usa.
import { ArrowUpRight } from 'lucide-react';
import { AUTOR, CONTRIBUIDORES, linkPerfil } from '../lib/creditos';
import { Grupo, Pagina, Topo } from '../ui/kit';

export function PaginaSobre() {
  return (
    <Pagina>
      <Topo titulo="Sobre o Rito" />
      <Grupo titulo="Licença">
        <div className="k-sobre-texto">
          <p>
            Este sistema é baseado no Rito, software livre distribuído sob a licença MIT.
            Copyright © 2026 {AUTOR.nome} e contribuidores do Rito.
          </p>
          <p>
            <a href={AUTOR.repositorio} target="_blank" rel="noopener noreferrer">
              Repositório original <ArrowUpRight className="inline w-3.5 h-3.5" />
            </a>
          </p>
        </div>
      </Grupo>
      <Grupo titulo="Quem fez o Rito">
        <div className="k-sobre-texto">
          <p>
            Criado por{' '}
            <a href={linkPerfil(AUTOR.x)} target="_blank" rel="noopener noreferrer">{AUTOR.nome} (@{AUTOR.x})</a>
            , com a turma que construiu o projeto num desafio aberto no X:
          </p>
          <ul className="k-sobre-lista">
            {CONTRIBUIDORES.map((c) => (
              <li key={c.x}>
                <a href={linkPerfil(c.x)} target="_blank" rel="noopener noreferrer">{c.nome || `@${c.x}`}</a>
                {c.nome && <span> · @{c.x}</span>}
                {c.papel && <span> · {c.papel}</span>}
              </li>
            ))}
          </ul>
        </div>
      </Grupo>
    </Pagina>
  );
}
