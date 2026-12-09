#!/usr/bin/env node
/* global console */

/**
 * Parser: reads CHANGELOG.md version and decides tag action
 * Extracts first valid SemVer `## [X.Y.Z]` (skipping `[Unreleased]`)
 *
 * Usage (CLI):
 *   node scripts/read-changelog-version.mjs [<changelog-path>]
 *   Prints: version=X.Y.Z (GITHUB_OUTPUT format)
 *   Exit: 0 on success, 1 on error
 *
 *   Decide mode:
 *   node scripts/read-changelog-version.mjs [<changelog-path>] --existing-tag-sha <sha|''>  --head-sha <sha>
 *   Prints: version=X.Y.Z and action=create|skip (GITHUB_OUTPUT format)
 *   Exit: 0 on success, 1 on conflict
 *
 * Exports (API):
 *   parseChangelogVersion(text) => { ok: true, version } | { ok: false, reason }
 *   decideTag({ version, existingTagSha, headSha }) => { ok: true, action } | { ok: false, reason }
 */

import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';

/**
 * Parses CHANGELOG.md text and extracts the first valid version
 * @param {string} text - CHANGELOG.md content
 * @returns {Object} { ok: true, version } or { ok: false, reason }
 */
export function parseChangelogVersion(text) {
  // Fail closed: validate input
  if (text === null || text === undefined || typeof text !== 'string') {
    return {
      ok: false,
      reason: 'CHANGELOG.md texto vazio ou inválido; forneça conteúdo',
    };
  }

  // Trim and check if empty or only whitespace
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return {
      ok: false,
      reason: 'CHANGELOG.md sem conteúdo; corte `## [X.Y.Z]` antes de publicar',
    };
  }

  // Split by lines, normalize CRLF to LF
  const lines = text.split(/\r?\n/);

  // Regex for a heading line: `## [version]` or `## [version] - date`
  // Capture version inside brackets
  const headingRegex = /^##\s*\[([^\]]+)\]/;

  // SemVer regex: exactly `\d+.\d+.\d+` (no pre-release, no build, no prefix)
  const semverRegex = /^\d+\.\d+\.\d+$/;

  for (const line of lines) {
    const match = line.match(headingRegex);
    if (!match) continue; // Not a heading

    const captured = match[1].trim();

    // Skip [Unreleased]
    if (captured === 'Unreleased') {
      continue;
    }

    // Validate SemVer strictly
    if (!semverRegex.test(captured)) {
      return {
        ok: false,
        reason: `CHANGELOG.md formato de versão inválido: [${captured}]. Use [X.Y.Z] (ex: [0.1.0])`,
      };
    }

    // Found valid version
    return {
      ok: true,
      version: captured,
    };
  }

  // No valid version found
  return {
    ok: false,
    reason: 'CHANGELOG.md sem versão; corte `## [X.Y.Z]` antes de publicar',
  };
}

/**
 * Decides tag action based on existing tag state
 * @param {Object} config
 * @param {string} config.version - semantic version (X.Y.Z)
 * @param {string | null | undefined} config.existingTagSha - SHA of existing tag, or null/undefined if not found
 * @param {string} config.headSha - SHA of HEAD commit
 * @returns {Object} { ok: true, action } or { ok: false, reason }
 *   action: 'create' (tag does not exist), 'skip' (already on same SHA)
 */
export function decideTag({ version, existingTagSha, headSha }) {
  // Tag does not exist or is empty
  if (!existingTagSha || existingTagSha.trim() === '') {
    return {
      ok: true,
      action: 'create',
    };
  }

  // Tag exists: compare SHAs (exact match, case-sensitive)
  if (existingTagSha === headSha) {
    return {
      ok: true,
      action: 'skip',
    };
  }

  // Tag exists on different SHA
  return {
    ok: false,
    reason: `Tag v${version} já existe em outro commit. Falha: idempotência violada.`,
  };
}

/**
 * Parses CLI arguments for two modes:
 * 1. Simple mode (no args or just path): prints `version=X.Y.Z`
 * 2. Decide mode: `--existing-tag-sha <sha|''> --head-sha <sha>` prints `version=X.Y.Z` and `action=create|skip`
 *
 * Validation: if either --existing-tag-sha or --head-sha is present, both must be present
 */
function parseCliArgs() {
  const args = process.argv.slice(2);
  const config = {
    changelogPath: 'CHANGELOG.md',
    existingTagSha: null,
    headSha: null,
  };

  let hasExistingTagSha = false;
  let hasHeadSha = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (
      (arg === '--existing-tag-sha' || arg === '--head-sha') &&
      (i + 1 >= args.length || args[i + 1].startsWith('--'))
    ) {
      throw new Error(`Valor ausente para a flag ${arg}. Passe o valor (use '' para vazio).`);
    }
    if (arg === '--existing-tag-sha') {
      config.existingTagSha = args[++i] || null;
      hasExistingTagSha = true;
    } else if (arg === '--head-sha') {
      config.headSha = args[++i];
      hasHeadSha = true;
    } else if (!arg.startsWith('--')) {
      // Positional argument: changelog path
      config.changelogPath = arg;
    }
  }

  // Validate: if one flag is present, both must be present
  if ((hasExistingTagSha && !hasHeadSha) || (!hasExistingTagSha && hasHeadSha)) {
    const missing = hasExistingTagSha ? '--head-sha' : '--existing-tag-sha';
    throw new Error(`Flag obrigatória ausente: ${missing}. Use ambos ou nenhum.`);
  }

  return config;
}

// CLI mode: detect if executed directly by comparing module URL
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  let config;
  try {
    config = parseCliArgs();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }

  let content;
  try {
    content = readFileSync(config.changelogPath, 'utf-8');
  } catch (error) {
    console.error(`Erro ao ler ${config.changelogPath}: ${error.message}`);
    process.exit(1);
  }

  // Parse version
  const parseResult = parseChangelogVersion(content);
  if (!parseResult.ok) {
    console.error(parseResult.reason);
    process.exit(1);
  }

  const { version } = parseResult;

  // Mode 1: Simple (no --existing-tag-sha/--head-sha)
  if (config.headSha === null) {
    console.log(`version=${version}`);
    process.exit(0);
  }

  // Mode 2: Decide (with --existing-tag-sha and --head-sha)
  const decideResult = decideTag({
    version,
    existingTagSha: config.existingTagSha,
    headSha: config.headSha,
  });

  if (!decideResult.ok) {
    console.error(decideResult.reason);
    process.exit(1);
  }

  console.log(`version=${version}`);
  console.log(`action=${decideResult.action}`);
  process.exit(0);
}
