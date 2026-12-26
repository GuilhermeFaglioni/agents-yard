# Passo 8 — Conexões externas e time dev

Separado do passo 7 em 2026-11-18. Decisões já aprovadas (ver `passo-7.md` e `docs/specs/passo-7/00-contratos.md`):

- **MCPs** http/stdio com auth nenhuma | cabeçalho | OAuth 2.1 + PKCE; segredos cifrados (`SECRETS_KEY`);
  status conectado/expirado só em OAuth; aprovação por padrão, "confiável" dispensa.
- **CLIs** autenticadas por org; credencial entregue só ao processo da CLI (não visível no Bash do agente);
  "confiável" dispensa aprovação só para comando simples `<cmd> …` sem `&&`, `;`, `|` ou redirecionamento.
- **Time dev:** tipo imutável após criar; repo privado usa CLI cadastrada (ex.: `gh`) como credencial do git;
  mudar repo/branch vale só para tarefas novas; clone único + worktree por tarefa raiz.
