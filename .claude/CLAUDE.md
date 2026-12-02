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

- Versionamento manual: o PR que publica traz o bump de `version` no `package.json` e a entrada nova no
  `CHANGELOG.md` (`## [x.y.z] - AAAA-MM-DD`, Keep a Changelog, acima das entradas antigas). Merge na `main` publica.
- Publicacao no npm por Trusted Publishing (OIDC), sem token. O workflow `release.yml` e idempotente: versao ja
  publicada no npm = no-op; tag ou Release ja existentes sao puladas.
- Commits seguem conventional commits (commitlint + husky); o tipo do commit nao define a versao.
- Bump major (quebra de API) e decisao manual, registrada no PR e no `CHANGELOG.md`.
- O pacote publica so `dist/`, README e LICENSE.

## Comandos

Node 22+ (`.nvmrc`). Lint com ESLint 9 em flat config (`eslint.config.mjs`).

```bash
npm test               # Jest
npm run test:coverage  # com limiar de 80%
npm run lint
npm run typecheck      # tsc --noEmit em src/ e tests/
npm run build          # tsc (limpa dist antes)
npm run example-product  # exemplos em examples/ via tsx (rede real)
```
