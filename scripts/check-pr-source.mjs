#!/usr/bin/env node
/* global console */

/**
 * Guard script: validates PR source branch and repository
 * For base 'main': head must be 'dev' or 'hotfix/<name>' from same repo
 * For other bases: passes (workflow filters apply)
 *
 * Usage (CLI):
 *   HEAD_REF=dev BASE_REF=main HEAD_REPO=owner/repo BASE_REPO=owner/repo node scripts/check-pr-source.mjs
 *
 * Exports (API):
 *   checkPrSource({ headRef, baseRef, headRepo, baseRepo }) => { allowed, reason? }
 */

import process from 'node:process';
import { pathToFileURL } from 'node:url';

/**
 * Validates PR source: branch name and repository
 * @param {Object} config
 * @param {string} config.headRef - PR head reference (e.g., 'dev', 'hotfix/xyz')
 * @param {string} config.baseRef - PR base reference (e.g., 'main', 'dev')
 * @param {string} config.headRepo - PR head repo full_name (e.g., 'owner/repo')
 * @param {string} config.baseRepo - PR base repo full_name (e.g., 'owner/repo')
 * @returns {Object} { allowed: boolean, reason?: string }
 */
export function checkPrSource({ headRef, baseRef, headRepo, baseRepo }) {
  // Fail closed: missing or empty inputs
  if (!headRef || !baseRef || !headRepo || !baseRepo) {
    return {
      allowed: false,
      reason: 'Missing required environment variables: HEAD_REF, BASE_REF, HEAD_REPO, BASE_REPO',
    };
  }

  // If base is not 'main', allow (workflow filters apply)
  if (baseRef !== 'main') {
    return { allowed: true };
  }

  // Base is 'main': check repository equality
  if (headRepo !== baseRepo) {
    return {
      allowed: false,
      reason: 'Pull request from fork to main is not allowed',
    };
  }

  // Repository is same: check head reference
  // Must be exactly 'dev' or 'hotfix/<non-empty-non-whitespace>'
  if (headRef === 'dev') {
    return { allowed: true };
  }

  if (headRef.startsWith('hotfix/')) {
    const afterSlash = headRef.slice(7);
    if (afterSlash.length > 0 && afterSlash.trim().length > 0) {
      return { allowed: true };
    }
  }

  return {
    allowed: false,
    reason: `Invalid head reference: ${headRef}. For main, use 'dev' or 'hotfix/<name>'`,
  };
}

// CLI mode: detect if executed directly by comparing module URL
// Import has no side effects; execution as main script always evaluates
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const headRef = process.env.HEAD_REF;
  const baseRef = process.env.BASE_REF;
  const headRepo = process.env.HEAD_REPO;
  const baseRepo = process.env.BASE_REPO;

  const result = checkPrSource({ headRef, baseRef, headRepo, baseRepo });

  if (!result.allowed) {
    if (result.reason) {
      console.error(result.reason);
    }
    process.exit(1);
  }

  process.exit(0);
}
