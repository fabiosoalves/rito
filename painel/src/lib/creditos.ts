// Crédito de quem fez o Rito (licença MIT). Aparece só na tela "Sobre o Rito" (pages/Sobre.tsx); o cadastro não
// pede nada a ninguém. Para mudar a lista, edite só este arquivo.
export interface Contribuidor {
  /** @ no X, sem o @ */
  x: string;
  /** nome que aparece na lista (opcional) */
  nome?: string;
  /** o que fez no projeto, em poucas palavras (opcional) */
  papel?: string;
}

/** quem criou o Rito e o repositório original */
export const AUTOR = { nome: 'Matheus Mongarde', x: 'mongarde_', repositorio: 'https://github.com/matheusmongarde/rito' };

/** a turma que construiu o Rito junto, no desafio lançado no X */
export const CONTRIBUIDORES: Contribuidor[] = [
  { x: 'ulyssesvercosa' },
  { x: '_Anderson_kl' },
  { x: 'FelipeMolenda' },
  { x: 'euyuriadriel' },
  { x: 'lucashfelix47' },
  { x: 'Rakiidan' },
  { x: 'cavalcareadv' },
  { x: 'luizhfr9' },
  { x: 'alcymarjunior' },
];

export const linkPerfil = (x: string) => `https://x.com/${encodeURIComponent(x)}`;
