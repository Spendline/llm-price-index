#!/usr/bin/env node
// Generates data/prices.json and data/prices.csv from a source model-catalog file.
//
// Usage:
//   node scripts/generate.mjs --source <path-to-model-catalog.json> [--out-dir <dir>]
//
// Deterministic by construction: no wall-clock timestamps, no Math.random, and the
// model list is explicitly sorted before serialization so key/row order never depends
// on source file iteration order.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));

/**
 * Transform one internal catalog record into the public schema.
 * Deliberately allow-lists fields rather than blocklisting them, so a new internal
 * field added to the source catalog later can't leak into the public output by default.
 */
function transformRecord(id, record) {
  const input = Number(record.input);
  const output = Number(record.output);
  const contextWindow = Number(record.contextWindow);

  return {
    id,
    provider: String(record.provider ?? ''),
    name: String(record.displayName ?? id),
    api_model_id: String(record.apiModelId ?? id),
    input_usd_per_million_tokens: input,
    output_usd_per_million_tokens: output,
    context_window: Number.isFinite(contextWindow) ? contextWindow : null,
    tier: record.tier ?? null,
  };
}

function compareModels(a, b) {
  if (a.provider !== b.provider) return a.provider < b.provider ? -1 : 1;
  if (a.id !== b.id) return a.id < b.id ? -1 : 1;
  return 0;
}

// A record with no id or no display name can't be identified by anyone reading the
// public dataset, so it's dropped rather than published as a blank/unidentifiable row.
function isIdentifiable(id, record) {
  return Boolean(id?.trim()) && Boolean(record?.displayName?.trim());
}

export function generate(sourceData) {
  if (!sourceData || typeof sourceData !== 'object' || !sourceData.models) {
    throw new Error('Source catalog is missing a top-level "models" object.');
  }

  const sourceLastUpdated = String(sourceData.last_updated ?? '');
  if (!sourceLastUpdated) {
    throw new Error('Source catalog is missing "last_updated".');
  }

  const entries = Object.entries(sourceData.models);
  const identifiable = entries.filter(([id, record]) => isIdentifiable(id, record));
  const excludedCount = entries.length - identifiable.length;

  const models = identifiable
    .map(([id, record]) => transformRecord(id, record))
    .sort(compareModels);

  if (models.length === 0) {
    throw new Error('Source catalog produced zero identifiable models — refusing to write an empty index.');
  }

  const json = {
    source_last_updated: sourceLastUpdated,
    model_count: models.length,
    models,
  };

  const csv = toCsv(models);

  return { json, csv, excludedCount };
}

function csvEscape(value) {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

const CSV_COLUMNS = [
  'id',
  'provider',
  'name',
  'api_model_id',
  'input_usd_per_million_tokens',
  'output_usd_per_million_tokens',
  'context_window',
  'tier',
];

function toCsv(models) {
  const lines = [CSV_COLUMNS.join(',')];
  for (const model of models) {
    lines.push(CSV_COLUMNS.map((col) => csvEscape(model[col])).join(','));
  }
  // Trailing newline so the file ends cleanly and diffs stay minimal on append-style tools.
  return lines.join('\n') + '\n';
}

function main() {
  const args = process.argv.slice(2);
  const getFlag = (name, fallback) => {
    const idx = args.indexOf(`--${name}`);
    return idx === -1 ? fallback : args[idx + 1];
  };

  const sourcePath = getFlag('source');
  if (!sourcePath) {
    console.error('Usage: node scripts/generate.mjs --source <path-to-model-catalog.json> [--out-dir <dir>]');
    process.exit(1);
  }
  const outDir = resolve(getFlag('out-dir', resolve(SCRIPT_DIR, '..', 'data')));

  const raw = readFileSync(resolve(sourcePath), 'utf8');
  const sourceData = JSON.parse(raw);

  const { json, csv, excludedCount } = generate(sourceData);

  mkdirSync(outDir, { recursive: true });
  const jsonPath = resolve(outDir, 'prices.json');
  const csvPath = resolve(outDir, 'prices.csv');

  // Stable, human-diffable JSON formatting: 2-space indent, trailing newline.
  writeFileSync(jsonPath, JSON.stringify(json, null, 2) + '\n');
  writeFileSync(csvPath, csv);

  console.log(`Wrote ${json.model_count} models to:`);
  console.log(`  ${jsonPath}`);
  console.log(`  ${csvPath}`);
  if (excludedCount > 0) {
    console.log(`Skipped ${excludedCount} source record(s) with no id or display name.`);
  }
}

const invokedDirectly = process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/generate.mjs');
if (invokedDirectly) {
  main();
}
