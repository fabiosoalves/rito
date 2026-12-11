// Painel e site do escritório servidos pela própria API, para rodar tudo num serviço só (ex.: Easypanel, Docker),
// sem Caddy ou nginx na frente. Liga com RITO_PAINEL_PASTA (o painel/dist do build) e, opcional, RITO_LANDING_PASTA
// (a pasta landing/, servida em /landing/). Sem as variáveis, nada muda: o painel continua no Caddy (INSTALAR.md).
//
// - só GET e HEAD, só fora de /api/;
// - caminho decodificado e conferido: nada fora da pasta (../, %2e%2e, barra invertida, byte nulo) e nada que comece
//   com ponto;
// - painel é um app de uma página: caminho sem arquivo devolve o index.html (o roteamento é pelo #);
// - /assets/ do Vite tem o hash no nome: cache longo; o index.html, nunca em cache (pega a versão nova na hora).
import fs from 'node:fs';
import path from 'node:path';
import { cabecalhosSeguranca } from './http.js';

const TIPOS = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.txt': 'text/plain; charset=utf-8', '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

const pasta = (v) => (v ? path.resolve(v) : null);

// caminho do endereço → arquivo dentro de base, ou null se o caminho for torto ou sair da pasta
export function arquivoDentro(base, relativo) {
  let r;
  try { r = decodeURIComponent(relativo); } catch { return null; }
  if (r.includes('\0') || r.includes('\\')) return null;
  const partes = r.split('/').filter(Boolean);
  if (partes.some((p) => p === '..' || p.startsWith('.'))) return null;
  const alvo = path.resolve(base, ...partes);
  if (alvo !== base && !alvo.startsWith(base + path.sep)) return null;
  return alvo;
}

async function ehArquivo(f) {
  try { return (await fs.promises.stat(f)).isFile(); } catch { return false; }
}

// o painel grava áudio para o WhatsApp (MidiaWhatsapp.tsx): o microfone fica liberado só para a própria origem
const POLITICA_PAINEL = 'camera=(), microphone=(self), geolocation=(), payment=()';

function mandar(req, res, arquivo, cacheLongo, doPainel = false) {
  const cab = {
    ...cabecalhosSeguranca(),
    ...(doPainel ? { 'Permissions-Policy': POLITICA_PAINEL } : {}),
    'Content-Type': TIPOS[path.extname(arquivo).toLowerCase()] || 'application/octet-stream',
    'Cache-Control': cacheLongo ? 'public, max-age=31536000, immutable' : 'no-cache',
  };
  return fs.promises.stat(arquivo).then((s) => {
    res.writeHead(200, { ...cab, 'Content-Length': s.size });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(arquivo).on('error', () => res.destroy()).pipe(res);
  });
}

// devolve true se respondeu. caminho: sem a barra do fim (server.js); url: o endereço como veio (para /landing sem barra)
export async function servirEstatico(req, res, caminho, url = null) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  if (caminho === '/api' || caminho.startsWith('/api/')) return false;

  const landing = pasta(process.env.RITO_LANDING_PASTA);
  if (landing && (caminho === '/landing' || caminho.startsWith('/landing/'))) {
    // /landing sem a barra: os endereços relativos do site (estilo.css, pagina.js, fotos/) iriam para a raiz
    if (url && url.pathname === '/landing') {
      res.writeHead(301, { ...cabecalhosSeguranca(), Location: `/landing/${url.search}` });
      res.end();
      return true;
    }
    const rel = caminho.slice('/landing'.length).replace(/^\/+/, '') || 'index.html';
    const f = arquivoDentro(landing, rel);
    if (f && await ehArquivo(f)) { await mandar(req, res, f, false); return true; }
    if (f && await ehArquivo(path.join(f, 'index.html'))) { await mandar(req, res, path.join(f, 'index.html'), false); return true; }
    return false;
  }

  const painel = pasta(process.env.RITO_PAINEL_PASTA);
  if (!painel) return false;
  const rel = caminho.replace(/^\/+/, '');
  if (rel) {
    const f = arquivoDentro(painel, rel);
    if (!f) return false;
    if (await ehArquivo(f)) { await mandar(req, res, f, rel.startsWith('assets/'), true); return true; }
    // arquivo que não existe (com extensão) é 404 de verdade; só caminho "de tela" cai no index.html
    if (path.extname(rel)) return false;
  }
  const index = path.join(painel, 'index.html');
  if (!(await ehArquivo(index))) return false;
  await mandar(req, res, index, false, true);
  return true;
}
