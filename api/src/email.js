// E-mail transacional pela API do Resend (https://resend.com), sem dependência: só fetch.
// Configuração no .env: RESEND_API_KEY (a chave) e RITO_EMAIL_REMETENTE (ex.: "Rito <nao-responda@seudominio.com.br>",
// com o domínio verificado no Resend). Sem as duas, nada é enviado: avisa no log e segue (o sistema não quebra).
// RESEND_URL troca o endereço da API (só para testes com um servidor falso).
const URL_PADRAO = 'https://api.resend.com/emails';

export const emailConfigurado = () => !!(process.env.RESEND_API_KEY && process.env.RITO_EMAIL_REMETENTE);

let avisou = false;
export async function enviarEmail({ para, assunto, texto, html }, { fetchFn = fetch } = {}) {
  if (!emailConfigurado()) {
    if (!avisou) { avisou = true; console.warn('[email] RESEND_API_KEY ou RITO_EMAIL_REMETENTE faltando no .env: e-mails (ex.: "esqueci minha senha") não são enviados.'); }
    return { enviado: false, motivo: 'sem_configuracao' };
  }
  try {
    const r = await fetchFn(process.env.RESEND_URL || URL_PADRAO, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: process.env.RITO_EMAIL_REMETENTE, to: [para], subject: assunto, text: texto, ...(html ? { html } : {}) }),
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) {
      // nunca a chave nem o destinatário no log: só o código e o começo da resposta do Resend
      const corpo = await r.text().catch(() => '');
      console.error(`[email] Resend recusou o envio (HTTP ${r.status}): ${corpo.slice(0, 200)}`);
      return { enviado: false, motivo: `http_${r.status}` };
    }
    return { enviado: true };
  } catch (e) {
    console.error(`[email] falha ao falar com o Resend: ${e.message}`);
    return { enviado: false, motivo: 'rede' };
  }
}
