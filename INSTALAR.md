# Instalar o Rito no escritório

Este guia põe o Rito no ar num servidor seu, com endereço próprio e HTTPS, para a equipe usar de qualquer lugar.
Para só testar no computador, siga o "Rodar no seu computador" do [README](README.md): é mais rápido.

Leva uns 30 minutos para quem já mexeu num servidor Linux. Os exemplos usam Ubuntu 24.04 e o endereço
`painel.seuescritorio.com.br`: troque pelo seu.

## O que você precisa

- **Um servidor Linux** (VPS de qualquer provedor, ou o computador do escritório com a [Opção B](#opção-b-no-computador-do-escritório-com-cloudflare-tunnel)). Sem IA local, 2 GB de memória bastam. Com a IA rodando no próprio
  servidor (Ollama), comece com 8 GB.
- **Um domínio** com um endereço apontando para o IP do servidor (registro `A` de `painel.seuescritorio.com.br`).
- **Node.js 24+** e **PostgreSQL 15+**. O banco pode ser no próprio servidor ou gerenciado (Supabase, Neon, RDS).

## 1. Prepare o servidor

```sh
# Node.js 24
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs git postgresql caddy

# usuário só para o Rito
sudo useradd --system --create-home --home-dir /opt/rito --shell /usr/sbin/nologin rito
```

## 2. Crie o banco

O Rito separa os escritórios no próprio banco (Row Level Security). Para isso a aplicação usa um papel sem privilégios,
o `rito_app`, que o usuário dono do banco assume a cada conexão:

```sh
sudo -u postgres psql <<'SQL'
CREATE USER rito WITH PASSWORD 'troque-por-uma-senha-forte' BYPASSRLS;
CREATE DATABASE rito OWNER rito;
CREATE ROLE rito_app NOLOGIN;
GRANT rito_app TO rito;
SQL
```

As tabelas e as permissões do `rito_app` são criadas sozinhas quando a API sobe. O `BYPASSRLS` do `rito` serve só
para essas migrações: no dia a dia a API troca para o `rito_app`, que não tem esse poder. Sem ele, a API recusa as
migrações e não sobe.

> **Banco gerenciado (Supabase, Neon…)?** Rode só as duas últimas linhas no editor SQL do provedor, trocando `rito` pelo
> usuário da conexão, e use o endereço de conexão que ele fornece.

## 3. Baixe o Rito e configure a API

```sh
sudo -u rito git clone https://github.com/matheusmongarde/rito.git /opt/rito/app
cd /opt/rito/app/api
sudo -u rito npm ci
sudo -u rito cp .env.example .env
sudo -u rito chmod 600 .env     # o .env guarda a senha do banco e as chaves: só o usuário rito lê
sudo -u rito nano .env
```

No `.env`, preencha pelo menos:

```ini
DATABASE_URL=postgres://rito:troque-por-uma-senha-forte@127.0.0.1:5432/rito
DB_PAPEL=rito_app
HOST=127.0.0.1
PORT=3000
COOKIE_SECURE=1
TRUST_PROXY=1
# endereço do painel com https: o webhook da Meta e o Rito Coletor usam esse endereço
RITO_URL_PUBLICA=https://painel.seuescritorio.com.br
# chaves geradas com: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
RITO_CHAVE_SEGREDOS=
RITO_CHAVE_BACKUP=
# chave pública do DataJud: https://datajud-wiki.cnj.jus.br/api-publica/acesso
DATAJUD_API_KEY=
```

Guarde o `RITO_CHAVE_BACKUP` também **fora do servidor** (num cofre de senhas): sem ele ninguém abre os backups.
As outras opções (WhatsApp, IA, monitoramento) estão explicadas no próprio `.env.example`.

## 4. Gere o painel

```sh
cd /opt/rito/app/painel
sudo -u rito npm ci
sudo -u rito npm run build      # gera painel/dist
```

## 5. Deixe a API sempre ligada

Crie `/etc/systemd/system/rito.service`:

```ini
[Unit]
Description=Rito API
After=network.target postgresql.service

[Service]
User=rito
WorkingDirectory=/opt/rito/app/api
ExecStart=/usr/bin/node --env-file-if-exists=.env server.js
Restart=always
RestartSec=5
Environment=NODE_ENV=production
UMask=0077

[Install]
WantedBy=multi-user.target
```

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now rito
journalctl -u rito -f           # deve mostrar as migrações e a API ouvindo na porta 3000
```

## 6. Ponha no ar com HTTPS

O Caddy serve o painel, manda `/api` para a API e tira o certificado HTTPS sozinho. Troque o `/etc/caddy/Caddyfile` por:

```caddy
painel.seuescritorio.com.br {
	encode zstd gzip
	header {
		Strict-Transport-Security "max-age=31536000"
		X-Frame-Options "DENY"
		Referrer-Policy "no-referrer"
		-Server
	}

	handle /api/* {
		reverse_proxy 127.0.0.1:3000
	}

	handle_path /landing/* {
		root * /opt/rito/app/landing
		file_server
	}

	handle {
		root * /opt/rito/app/painel/dist
		try_files {path} /index.html
		file_server
	}
}
```

```sh
sudo systemctl reload caddy
```

### Opção B: no computador do escritório, com Cloudflare Tunnel

Sem VPS e sem abrir porta no roteador: o Cloudflare dá o endereço com HTTPS e leva os acessos até o computador do
escritório. Siga os passos 1 a 5 normalmente (num computador com Linux) e troque o passo 6 por este.

Precisa de:

- **Conta grátis no Cloudflare** com o seu domínio nele.
- **PostgreSQL de verdade** (passo 2). O `npm run banco-local` é só para teste.
- **Computador sempre ligado.** Desligado, ficam fora do ar o painel, o site do escritório e o WhatsApp. Para 24 horas
  sem depender do computador, use a VPS (passo 6 acima).

1. No Caddy, o painel fica só no próprio computador, sem HTTPS (o HTTPS é do Cloudflare). Troque o
   `/etc/caddy/Caddyfile` por:

```caddy
{
	servers {
		trusted_proxies static 127.0.0.1/32 ::1/128
	}
}

http://:8080 {
	bind 127.0.0.1
	encode zstd gzip
	header {
		Strict-Transport-Security "max-age=31536000"
		X-Frame-Options "DENY"
		Referrer-Policy "no-referrer"
		-Server
	}

	handle /api/* {
		reverse_proxy 127.0.0.1:3000
	}

	handle_path /landing/* {
		root * /opt/rito/app/landing
		file_server
	}

	handle {
		root * /opt/rito/app/painel/dist
		try_files {path} /index.html
		file_server
	}
}
```

```sh
sudo systemctl reload caddy
```

2. No `/opt/rito/app/api/.env`, troque `TRUST_PROXY=1` por `TRUST_PROXY=2` (o Cloudflare e o Caddy ficam na frente
   da API) e reinicie: `sudo systemctl restart rito`.

3. Instale o `cloudflared`:

```sh
curl -L -o cloudflared.deb https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64.deb
sudo dpkg -i cloudflared.deb
```

4. No painel do Cloudflare, abra **Zero Trust › Networks › Tunnels › Create a tunnel**, escolha **Cloudflared** e dê
   um nome (ex.: `rito`). A tela mostra um comando com o token. Rode no computador:

```sh
sudo cloudflared service install SEU_TOKEN
```

5. Ainda no tunnel, cadastre o endereço público: `painel.seuescritorio.com.br`, tipo **HTTP**, URL `localhost:8080`.

Pronto: `https://painel.seuescritorio.com.br` abre o painel. O `cloudflared` sobe sozinho junto com o computador.

### Opção C: no Easypanel (pela tela, sem terminal)

O `Dockerfile` da raiz põe a API, o painel e o site num serviço só. O Easypanel constrói a imagem direto do GitHub,
tira o HTTPS sozinho e guarda os arquivos num volume. As migrações rodam sozinhas e criam o papel `rito_app` no banco.

1. **Banco:** num projeto do Easypanel, **+ Service › Postgres**, nome `rito-db` (versão 17 ou anterior). Copie o
   endereço interno de conexão (`postgres://postgres:...@<projeto>_rito-db:5432/...`).
2. **App:** no mesmo projeto, **+ Service › App**, nome `rito`.
   - **Source:** GitHub, o seu repositório do Rito, branch `main`, caminho `/`.
   - **Build:** Dockerfile, arquivo `Dockerfile`.
   - **Mounts:** um **Volume** chamado `rito-dados` no caminho `/dados` (documentos, WhatsApp e backups ficam aí).
   - **Domains:** o endereço do painel (ex.: `rito.seudominio.com.br`) na porta `3000`, com HTTPS.
3. **Environment:** cole e preencha:

```ini
DATABASE_URL=postgres://postgres:SENHA@PROJETO_rito-db:5432/PROJETO
RITO_URL_PUBLICA=https://rito.seudominio.com.br
APP_TIMEZONE=America/Sao_Paulo
# duas chaves longas e diferentes (gerador de senha, 40 caracteres); guarde a de backup fora do servidor
RITO_CHAVE_SEGREDOS=
RITO_CHAVE_BACKUP=
RITO_BACKUP_DIARIO=03:00
# e-mail do responsável pelo primeiro escritório (o que você vai criar no passo a passo)
RITO_ADMIN_EMAILS=
# "esqueci minha senha" (Resend)
RESEND_API_KEY=
RITO_EMAIL_REMETENTE=Rito <nao-responda@seudominio.com.br>
# opcional: acompanhar processos pelo DataJud
DATAJUD_API_KEY=
```

4. **DNS:** no painel do domínio, um registro **A** com o nome do subdomínio (ex.: `rito`) apontando para o IP do
   servidor.
5. **Deploy.** Quando o registro mostrar `Rito API em http://0.0.0.0:3000`, abra o endereço e siga para o passo 7.

O Dockerfile já liga o modo produção, o proxy confiável (`TRUST_PROXY=1`), o cookie seguro, o `DB_PAPEL=rito_app` e
um limite de memória enxuto (`NODE_OPTIONS=--max-old-space-size=384`, 5 conexões com o banco). Para atualizar, clique
em **Deploy** de novo: o volume `/dados` e o banco continuam.

O backup diário fica no mesmo servidor. Baixe uma cópia de `/dados/backups` de vez em quando, porque um backup que só
existe no servidor some junto com ele.

## 7. Crie o escritório

Abra `https://painel.seuescritorio.com.br`. Na primeira vez, o painel mostra o passo a passo para criar o escritório e a
sua conta de responsável. Depois disso o cadastro se fecha sozinho; você cadastra a equipe em **Escritório › Equipe**.

## Depois de instalar

- **WhatsApp:** o padrão é o simulador (nada sai do servidor). Para atender de verdade, veja as opções em
  `WHATSAPP_PROVEDOR` no `.env.example`. O assistente de atendimento vem desligado: ligue no botão **Ligar assistente**,
  na tela do WhatsApp.
- **IA (opcional):** cada escritório escolhe em **Configurações › WhatsApp › IA**: Ollama no próprio servidor, Claude,
  ChatGPT, Gemini ou nenhuma. Sem IA, o Rito funciona com textos-modelo.
- **Site do escritório:** edite em **Configurações › Site**. Para publicar no domínio principal, veja o
  [`landing/README.md`](landing/README.md).
- **Backup:** `npm run backup` (na pasta `api`) gera um arquivo `.ritobkp` cifrado com o banco e os documentos.
  Agende todo dia e copie o arquivo para fora do servidor. Detalhes e restauração no [`api/README.md`](api/README.md#backup-e-restauração).

## Atualizar

```sh
cd /opt/rito/app
sudo -u rito git pull
cd api && sudo -u rito npm ci
cd ../painel && sudo -u rito npm ci && sudo -u rito npm run build
sudo systemctl restart rito     # as migrações novas rodam ao subir
```

Faça um backup antes de cada atualização.

## Deu problema?

- **A API não sobe e fala em "passa por cima da RLS":** falta `DB_PAPEL=rito_app` no `.env` ou o `GRANT rito_app TO rito`.
- **Entra e cai fora logo em seguida:** sem HTTPS, o `COOKIE_SECURE=1` impede o login. Confira se o Caddy tirou o
  certificado (`journalctl -u caddy`).
- **Outros erros:** veja o fim do [`painel/README.md`](painel/README.md) ou abra uma issue com o trecho do
  `journalctl -u rito` (sem senhas nem dados de clientes).
