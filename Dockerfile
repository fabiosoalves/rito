# Rito num contêiner só (API + painel + site do escritório), para Easypanel, Coolify, Docker Compose ou parecidos.
# Passo a passo do Easypanel no INSTALAR.md ("Opção C").
#
#   docker build -t rito .
#   docker run -p 3000:3000 -v rito-dados:/dados --env-file api/.env rito
#
# O que fica no volume /dados (monte um volume nele, senão some a cada atualização):
#   documentos/          arquivos enviados pelo painel (DOCS_PASTA)
#   whatsapp-sessoes/    sessão do WhatsApp por QR (WA_PASTA)
#   whatsapp-midias/     áudios, fotos e arquivos do WhatsApp (WA_MIDIA_PASTA)
#   backups/             backup diário cifrado (RITO_BACKUP_PASTA, RITO_BACKUP_DIARIO)

# ---------- 1. painel (React): gera painel/dist ----------
FROM node:24-alpine AS painel
WORKDIR /app/painel
COPY painel/package.json painel/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY painel/ ./
RUN npm run build

# ---------- 2. API: só as dependências de produção ----------
FROM node:24-alpine AS api
WORKDIR /app/api
COPY api/package.json api/package-lock.json ./
# --ignore-scripts: nenhum script de pacote roda no build; as opcionais (WhatsApp por QR, PDF, certificado A1) ficam
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

# ---------- 3. imagem final ----------
FROM node:24-alpine
# pg_dump e tar para o backup diário (o pg_dump 17 também copia bancos 13 a 16)
RUN apk add --no-cache postgresql17-client tar tini
WORKDIR /app
COPY --from=api /app/api/node_modules ./api/node_modules
COPY api/ ./api/
COPY landing/ ./landing/
COPY --from=painel /app/painel/dist ./painel/dist
RUN rm -rf api/testes api/.env api/.banco-local api/.documentos-privados api/.whatsapp-sessoes api/.whatsapp-midias api/backups \
  && mkdir -p /dados/documentos /dados/whatsapp-sessoes /dados/whatsapp-midias /dados/backups \
  && chown -R node:node /dados && chmod 700 /dados

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    TRUST_PROXY=1 \
    COOKIE_SECURE=1 \
    RITO_PAINEL_PASTA=/app/painel/dist \
    RITO_LANDING_PASTA=/app/landing \
    DOCS_PASTA=/dados/documentos \
    WA_PASTA=/dados/whatsapp-sessoes \
    WA_MIDIA_PASTA=/dados/whatsapp-midias \
    RITO_BACKUP_PASTA=/dados/backups \
    DB_PAPEL=rito_app \
    PG_MAX_CONEXOES=5 \
    NODE_OPTIONS=--max-old-space-size=384

USER node
WORKDIR /app/api
VOLUME ["/dados"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/saude').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "server.js"]
