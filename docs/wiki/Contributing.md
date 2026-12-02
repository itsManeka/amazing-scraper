# Contributing

For the full contributing guide, see [CONTRIBUTING.md](https://github.com/itsmaneka/amazing-scraper/blob/main/CONTRIBUTING.md) in the repository.

## Quick Reference

### Setup

```bash
git clone https://github.com/itsmaneka/amazing-scraper.git
cd amazing-scraper
npm install
```

### Commit Convention

This project uses [Conventional Commits](https://www.conventionalcommits.org/). Messages are validated automatically by commitlint.

| Type | Description |
|------|-------------|
| `feat` | A new feature |
| `fix` | A bug fix |
| `docs` | Documentation only changes |
| `refactor` | Code change that neither fixes a bug nor adds a feature |
| `test` | Adding or updating tests |
| `chore` | Build process, tooling, or auxiliary changes |
| `ci` | CI/CD configuration changes |

### Testing

```bash
npm test              # run all tests
npm run test:coverage # with coverage report
```

Minimum coverage: **80%** (lines, functions, branches).

### CI/CD

- CI runs on every PR (lint, test, build, typecheck, security audit)
- Releases are manual: the release PR bumps `version` in `package.json` and adds an entry to `CHANGELOG.md` (same PR); merge to `main` publishes via Trusted Publishing (OIDC)

### For Maintainers

Publishing uses npm Trusted Publishing (OIDC), so no npm token is stored in GitHub. The package's Trusted Publisher on npmjs.com (Settings -> Trusted Publisher -> GitHub Actions) must match the workflow exactly:

- Owner: `itsManeka`
- Repository: `amazing-scraper`
- Workflow: `release.yml`
- Environment: `npm-publish` (GitHub Environment restricted to the `main` branch)

If the publish succeeds but the tag or the GitHub Release step fails, re-running the workflow publishes nothing and creates neither. Create them by hand from the released commit:

```bash
git tag -a v<version> <commit> -m "Release v<version>"
git push origin v<version>
gh release create v<version> --verify-tag --title v<version> --notes "<CHANGELOG entry>"
```
