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

const PUBLIC_FIELDS = [
  'id',
  'provider',
  'name',
  'api_model_id',
  'input_usd_per_million_tokens',
  'output_usd_per_million_tokens',
  'context_window',
  'tier',
];

/**
 * Re-shape the already-public JSON served by https://www.spendline.ai/api/public/model-prices
 * into this repo's prices.json / prices.csv. Allow-lists the same fields as transformRecord,
 * so an extra field the endpoint adds later can't slip into the dataset, and refuses obviously
 * broken input rather than overwriting good data with it.
 */
/** A plain public value: a string, a finite number, or null. Never an object. */
function plainValue(value) {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return null;
}

/**
 * Build the dataset from the public endpoint's JSON. `previousCount` is the
 * model count of the dataset being replaced: a drop of more than 20% means the
 * endpoint is broken, not that a fifth of the models died, so it is refused.
 */
export function fromPublic(publicData, { previousCount = 0 } = {}) {
  if (!publicData || typeof publicData !== 'object' || !Array.isArray(publicData.models)) {
    throw new Error('Public index is missing a "models" array.');
  }
  const sourceLastUpdated = String(publicData.source_last_updated ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(sourceLastUpdated)) {
    throw new Error('Public index is missing a YYYY-MM-DD "source_last_updated".');
  }
  const isBlank = (v) => v === null || v === undefined || v === '';
  const seen = new Set();
  const models = publicData.models
    .filter((m) => m && typeof m.id === 'string' && m.id.trim() && typeof m.name === 'string' && m.name.trim())
    // An unknown price is left out, never written as 0 (which reads as free).
    .filter((m) => !isBlank(m.input_usd_per_million_tokens) && !isBlank(m.output_usd_per_million_tokens))
    .map((m) => {
      const out = {};
      for (const key of PUBLIC_FIELDS) out[key] = plainValue(m[key]);
      for (const key of ['input_usd_per_million_tokens', 'output_usd_per_million_tokens']) {
        const n = Number(m[key]);
        if (typeof m[key] === 'object' || !Number.isFinite(n) || n < 0) throw new Error(`Bad ${key} for ${out.id}`);
        out[key] = n;
      }
      const cw = Number(out.context_window);
      out.context_window = out.context_window === null || !Number.isFinite(cw) ? null : cw;
      if (seen.has(out.id)) throw new Error(`Public index has a duplicate id ${out.id}; refusing to overwrite the dataset.`);
      seen.add(out.id);
      return out;
    })
    .sort(compareModels);
  // A sudden collapse in model count means the endpoint is broken, not that 1,000 models died.
  if (models.length < 100) {
    throw new Error(`Public index has only ${models.length} models; refusing to overwrite the dataset.`);
  }
  if (previousCount > 0 && models.length < previousCount * 0.8) {
    throw new Error(`Public index has ${models.length} models against ${previousCount} last time; refusing to overwrite the dataset.`);
  }
  const json = { source_last_updated: sourceLastUpdated, model_count: models.length, models };
  return { json, csv: toCsv(models), excludedCount: publicData.models.length - models.length };
}

function csvEscape(value) {
  if (typeof value === 'number') return String(value);
  let str = value === null || value === undefined ? '' : String(value);
  // A text cell starting with = + - @ tab or CR is run as a formula by
  // spreadsheet apps. Model names come partly from third-party catalogs, so
  // neutralise them with a leading apostrophe. Numbers are never touched.
  if (/^[=+\-@\t\r]/.test(str)) str = `'${str}`;
  if (/[",\n\r]/.test(str)) {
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
  const publicPath = getFlag('public');
  if (!sourcePath && !publicPath) {
    console.error('Usage: node scripts/generate.mjs (--source <model-catalog.json> | --public <public-index.json>) [--out-dir <dir>]');
    process.exit(1);
  }
  const outDir = resolve(getFlag('out-dir', resolve(SCRIPT_DIR, '..', 'data')));

  const raw = readFileSync(resolve(publicPath || sourcePath), 'utf8');
  const sourceData = JSON.parse(raw);

  let previousCount = 0;
  try {
    previousCount = Number(JSON.parse(readFileSync(resolve(outDir, 'prices.json'), 'utf8')).model_count) || 0;
  } catch {
    // No earlier dataset (first run): only the absolute floor applies.
  }
  const { json, csv, excludedCount } = publicPath ? fromPublic(sourceData, { previousCount }) : generate(sourceData);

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
    console.log(`Skipped ${excludedCount} source record(s) with no id, display name or known price.`);
  }
}

const invokedDirectly = process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/generate.mjs');
if (invokedDirectly) {
  main();
}
