# amazing-scraper

Biblioteca npm publica (`amazing-scraper`) de scraping da Amazon Brasil: pagina de produto, cupons e pre-vendas de
HQ/manga. Uso e API publica: [README](../README.md).

## Arquitetura

Clean Architecture, dependencia sempre para dentro:

- `domain/` — entidades, erros e mappers; sem I/O.
- `application/` — use cases e portas (HTTP, parser HTML, logger, retry, user agent).
- `infrastructure/` — adapters das portas (axios, cheerio, backoff, logger de console).
- `index.ts` — unica superficie publica; a factory monta os adapters.

Use case novo depende so de porta; adapter novo implementa uma porta existente ou uma nova em `application/ports/`.
Logs pela porta `Logger`, nunca `console.*` fora do adapter de console.

## Testes

- Jest em `tests/` (unit e integracao), com paginas HTML salvas como fixture; HTTP sempre mockado nos testes.
- Cobertura minima de 80% (branches, functions, lines, statements) no `jest.config.js`; o CI (`test:ci`) reprova abaixo.
- `maxWorkers: 1` no config: testes sempre sequenciais.

## Release

- Versao vem do `## [x.y.z]` do `CHANGELOG.md` (Keep a Changelog; `## [Unreleased]` no topo e ignorado). O
  `package.json.version` deve igualar essa versao. Tag `v<versao>` no mesmo commit = skip; em outro commit = falha.
- Branch de trabalho nasce de `dev`; o release e o PR `dev` -> `main`, que publica ao entrar na `main`.
- PR para `main` so de `dev` ou `hotfix/*` do mesmo repo: o check `pr-source-guard` (`pull_request_target`, script da base) reprova o resto.
- Publicacao no npm por Trusted Publishing (OIDC), sem token, no environment `npm-publish`. A decisao de publicar sai
  do CHANGELOG e da tag `v<versao>`, nao do npm.
- Recuperacao: se o publish passou e a tag/Release falhou, o re-run falha no publish (versao ja existe no npm). Crie
  a tag no commit publicado (`git tag -a v<versao> <commit> -m "Release v<versao>"` + `git push origin v<versao>`) e o
  Release com `gh release create v<versao> --verify-tag`; com a tag no commit, os runs seguintes fazem skip.
- Commits seguem conventional commits (commitlint + husky); o tipo do commit nao define a versao.
- Bump major (quebra de API) e decisao manual, registrada no PR e no `CHANGELOG.md`.
- O pacote publica so `dist/`, README e LICENSE.

## Comandos

Node 22.12+ (`.nvmrc`). Lint com ESLint 9 em flat config (`eslint.config.mjs`).

```bash
npm test               # Jest
npm run test:coverage  # com limiar de 80%
npm run lint
npm run typecheck      # tsc --noEmit em src/ e tests/
npm run build          # tsc (limpa dist antes)
npm run example-product  # exemplos em examples/ via tsx (rede real)
```
