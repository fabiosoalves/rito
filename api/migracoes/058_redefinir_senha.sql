-- "Esqueci minha senha": link por e-mail, de uso único e validade curta (src/senha.js).
-- Sem RLS, como sessoes: é lida antes de se saber o escritório (quem clica no link não está logado). O banco guarda só o
-- SHA-256 do token; o token em si vai só no e-mail.
CREATE TABLE senha_redefinicoes (
  id          serial PRIMARY KEY,
  usuario_id  integer NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  token_hash  text NOT NULL UNIQUE,
  criado_em   timestamp(0) NOT NULL DEFAULT LOCALTIMESTAMP(0),
  expira_em   timestamp(0) NOT NULL,
  usado_em    timestamp(0),
  ip          text
);
CREATE INDEX senha_redefinicoes_usuario ON senha_redefinicoes (usuario_id);
