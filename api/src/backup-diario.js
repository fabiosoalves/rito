// Backup diário automático, dentro da própria API (sem cron no servidor: serve para Docker/Easypanel).
// Liga com RITO_BACKUP_DIARIO=HH:MM (hora no fuso do escritório, APP_TIMEZONE) e precisa de RITO_CHAVE_BACKUP.
// Grava em RITO_BACKUP_PASTA (padrão: api/backups) um arquivo cifrado por dia, rito-AAAA-MM-DD.ritobkp, e mantém os
// RITO_BACKUP_MANTER mais novos (padrão 7). Se a API estava desligada na hora, faz assim que ligar no mesmo dia.
// O arquivo é o mesmo do `npm run backup` e volta com `npm run restaurar` (README, "Backup e restauração").
//
// Atenção: backup no mesmo disco do servidor não protege contra perder o servidor. Baixe uma cópia de vez em quando
// (ou sincronize a pasta com outro lugar) e guarde a RITO_CHAVE_BACKUP fora do servidor.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { criarBackup } from './backup.js';
import { FUSO } from './db.js';

const PASTA_API = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NOME = /^rito-(\d{4}-\d{2}-\d{2})\.ritobkp$/;

export const pastaBackups = (env = process.env) => path.resolve(env.RITO_BACKUP_PASTA || path.join(PASTA_API, 'backups'));

// data e hora "de parede" no fuso do escritório
export function agoraNoFuso(d = new Date(), fuso = FUSO) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: fuso, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return { dia: `${p.year}-${p.month}-${p.day}`, hora: `${p.hour}:${p.minute}` };
}

export function horaConfigurada(v) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(v || '').trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

// já passou da hora de hoje e ainda não tem o arquivo de hoje?
export function precisaHoje(arquivos, { dia, hora }, alvo) {
  return hora >= alvo && !arquivos.includes(`rito-${dia}.ritobkp`);
}

// os nomes a apagar para ficar só com os `manter` mais novos (só arquivos do backup diário)
export function paraApagar(arquivos, manter) {
  const diarios = arquivos.filter((f) => NOME.test(f)).sort();
  return diarios.slice(0, Math.max(0, diarios.length - Math.max(1, manter)));
}

let rodando = false;
async function rodada(alvo, env) {
  if (rodando) return;
  const pasta = pastaBackups(env);
  await fs.promises.mkdir(pasta, { recursive: true, mode: 0o700 });
  const arquivos = await fs.promises.readdir(pasta);
  const agora = agoraNoFuso();
  if (!precisaHoje(arquivos, agora, alvo)) return;
  rodando = true;
  try {
    const r = await criarBackup({ url: env.BACKUP_DATABASE_URL || env.DATABASE_URL, destino: path.join(pasta, `rito-${agora.dia}.ritobkp`), senha: env.RITO_CHAVE_BACKUP });
    console.log(`[backup] backup diário gravado: ${path.basename(r.destino)} (${r.total} documento(s) conferido(s)).`);
    if (r.problemas.length) console.error(`[backup] ATENÇÃO, documentos com problema no backup:\n- ${r.problemas.join('\n- ')}`);
    const manter = Math.max(1, Number(env.RITO_BACKUP_MANTER) || 7);
    for (const f of paraApagar(await fs.promises.readdir(pasta), manter)) await fs.promises.rm(path.join(pasta, f), { force: true });
  } finally {
    rodando = false;
  }
}

let timer = null;
export function iniciarBackupDiario(env = process.env) {
  if (!env.RITO_BACKUP_DIARIO) return false;
  const alvo = horaConfigurada(env.RITO_BACKUP_DIARIO);
  if (!alvo) { console.error('[backup] RITO_BACKUP_DIARIO inválido: use a hora no formato HH:MM (ex.: 03:00). Backup diário desligado.'); return false; }
  if (!env.RITO_CHAVE_BACKUP || env.RITO_CHAVE_BACKUP.length < 16) {
    console.error('[backup] RITO_BACKUP_DIARIO ligado, mas falta RITO_CHAVE_BACKUP (16 caracteres ou mais). Backup diário desligado.');
    return false;
  }
  const tentar = () => rodada(alvo, env).catch((e) => console.error(`[backup] backup diário falhou: ${e.message}`));
  console.log(`[backup] backup diário ligado: ${alvo} (${FUSO}), em ${pastaBackups(env)}.`);
  setTimeout(tentar, 60000).unref(); // primeira conferência um minuto depois de subir
  timer = setInterval(tentar, 10 * 60000);
  timer.unref();
  return true;
}
export function pararBackupDiario() { if (timer) clearInterval(timer); timer = null; }
