import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

import { generate } from '../scripts/generate.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..');
const FIXTURE_PATH = resolve(__dirname, 'fixtures/sample-catalog.json');
const PRICES_JSON_PATH = resolve(REPO_ROOT, 'data/prices.json');
const PRICES_CSV_PATH = resolve(REPO_ROOT, 'data/prices.csv');

const FIXTURE_DATA = JSON.parse(readFileSync(FIXTURE_PATH, 'utf8'));

// Strings that only exist in the fixture's internal-commentary fields (rates[].note,
// pricingNote). If these ever show up in generated output, an internal field leaked.
const FIXTURE_SECRETS = [
  'Internal commentary',
  'internal/test paths',
];

test('generate() strips internal-only fields from the fixture', () => {
  const { json, csv } = generate(FIXTURE_DATA);
  const jsonText = JSON.stringify(json);

  for (const secret of FIXTURE_SECRETS) {
    assert.ok(!jsonText.includes(secret), `prices.json leaked internal text: "${secret}"`);
    assert.ok(!csv.includes(secret), `prices.csv leaked internal text: "${secret}"`);
  }

  for (const model of json.models) {
    for (const forbiddenKey of ['quality', 'speed', 'bestFor', 'rates', 'pricingNote', 'autoAdded', 'addedAt']) {
      assert.ok(!(forbiddenKey in model), `public model record should not contain "${forbiddenKey}"`);
    }
  }
});

test('generate() is deterministic across repeated runs', () => {
  const first = generate(FIXTURE_DATA);
  const second = generate(FIXTURE_DATA);
  assert.equal(JSON.stringify(first.json), JSON.stringify(second.json));
  assert.equal(first.csv, second.csv);
});

test('generate() drops records with an empty id or empty display name', () => {
  const { json, excludedCount } = generate(FIXTURE_DATA);
  assert.equal(excludedCount, 1);
  assert.ok(!json.models.some((m) => !m.id || !m.name));
  assert.ok(!json.models.some((m) => m.provider === 'BrokenProvider'));
});

test('generate() sorts models by provider then id', () => {
  const { json } = generate(FIXTURE_DATA);
  const ids = json.models.map((m) => `${m.provider}/${m.id}`);
  const sorted = [...ids].sort();
  assert.deepEqual(ids, sorted);
});

test('generate() throws on a catalog with zero models instead of writing an empty index', () => {
  assert.throws(() => generate({ last_updated: '2026-01-01', models: {} }));
});

test('generate() throws when last_updated is missing', () => {
  assert.throws(() => generate({ models: { x: { provider: 'P', displayName: 'X', input: 1, output: 1, contextWindow: 1000 } } }));
});

test('CLI exits non-zero and writes nothing when the source file does not exist', () => {
  assert.throws(() => {
    execFileSync('node', [resolve(REPO_ROOT, 'scripts/generate.mjs'), '--source', resolve(__dirname, 'fixtures/does-not-exist.json')], {
      stdio: 'pipe',
    });
  });
});

// --- The following tests validate the actual committed data/ output, per the repo's
// acceptance criteria (valid, no secrets, sane prices, plausible row count). ---

test('data/prices.json exists and parses', () => {
  assert.ok(existsSync(PRICES_JSON_PATH), 'data/prices.json is missing — run scripts/generate.mjs');
  const data = JSON.parse(readFileSync(PRICES_JSON_PATH, 'utf8'));
  assert.ok(Array.isArray(data.models));
  assert.ok(typeof data.source_last_updated === 'string' && data.source_last_updated.length > 0);
  assert.equal(data.model_count, data.models.length);
  assert.ok(!data.models.some((m) => !m.id || !m.name), 'a model with no id/name was published');
});

test('data/prices.csv has a consistent column count on every row', () => {
  assert.ok(existsSync(PRICES_CSV_PATH), 'data/prices.csv is missing — run scripts/generate.mjs');
  const text = readFileSync(PRICES_CSV_PATH, 'utf8');
  const lines = text.trim().split('\n');
  assert.ok(lines.length > 1, 'CSV has no data rows');
  const headerCols = lines[0].split(',').length;
  for (const line of lines.slice(1)) {
    assert.equal(line.split(',').length, headerCols, `row has wrong column count: ${line}`);
  }
});

test('data/prices.json row count is above the plausibility floor', () => {
  const data = JSON.parse(readFileSync(PRICES_JSON_PATH, 'utf8'));
  assert.ok(data.model_count >= 500, `expected at least 500 models, got ${data.model_count}`);
});

test('every model has a non-negative numeric input and output price', () => {
  const data = JSON.parse(readFileSync(PRICES_JSON_PATH, 'utf8'));
  for (const model of data.models) {
    assert.equal(typeof model.input_usd_per_million_tokens, 'number', `${model.id}: input price is not a number`);
    assert.equal(typeof model.output_usd_per_million_tokens, 'number', `${model.id}: output price is not a number`);
    assert.ok(Number.isFinite(model.input_usd_per_million_tokens), `${model.id}: input price is not finite`);
    assert.ok(Number.isFinite(model.output_usd_per_million_tokens), `${model.id}: output price is not finite`);
    assert.ok(model.input_usd_per_million_tokens >= 0, `${model.id}: negative input price`);
    assert.ok(model.output_usd_per_million_tokens >= 0, `${model.id}: negative output price`);
  }
});

// The feeds this index is refreshed from publish some rates per token and some per
// million, and both carry rows where the number is in the wrong unit. Multiplied by
// 1e6, such a row lands a million times too dear (W&B GLM-4.5 at $55,000/M, Phi-4-mini
// at $8,000/M, jais-13b-chat at $500/M). $1,000/M sits above the dearest real rate
// (o1-pro output, $600/M) and below every mis-scaled row we have seen, so it separates
// the two without judgement calls. A row above it is dropped, never rescaled.
const MAX_PLAUSIBLE_USD_PER_MILLION = 1000;

test(`no published rate is above $${MAX_PLAUSIBLE_USD_PER_MILLION}/M, the sign of a per-token number read as per-million`, () => {
  const data = JSON.parse(readFileSync(PRICES_JSON_PATH, 'utf8'));
  for (const model of data.models) {
    for (const field of ['input_usd_per_million_tokens', 'output_usd_per_million_tokens']) {
      assert.ok(
        model[field] <= MAX_PLAUSIBLE_USD_PER_MILLION,
        `${model.provider}/${model.id}: ${field} is ${model[field]}, over the $${MAX_PLAUSIBLE_USD_PER_MILLION}/M ceiling. Almost certainly a unit slip upstream; drop the row.`,
      );
    }
  }
});

test('generated output contains no key-shaped secrets or internal hostnames', () => {
  const jsonText = readFileSync(PRICES_JSON_PATH, 'utf8');
  const csvText = readFileSync(PRICES_CSV_PATH, 'utf8');

  const secretPatterns = [
    /sk-[A-Za-z0-9_-]{16,}/, // OpenAI-style secret keys
    /ac_[A-Za-z0-9_-]{12,}/, // internal Spendline API key prefix
    /\b[0-9a-f]{32,}\b/i, // long hex strings (raw hashes/tokens)
    /spendline/i,
    /agentcost/i,
    /\.internal\b/i,
    /localhost/i,
    /railway\.app/i,
  ];

  for (const text of [jsonText, csvText]) {
    for (const pattern of secretPatterns) {
      const match = text.match(pattern);
      assert.equal(match, null, `found a key-shaped or internal string matching ${pattern}: ${match?.[0]}`);
    }
  }
});

import { fromPublic } from '../scripts/generate.mjs';

test('fromPublic() round-trips the committed dataset byte for byte', () => {
  const committed = JSON.parse(readFileSync(PRICES_JSON_PATH, 'utf8'));
  const withExtras = { ...committed, license: 'MIT', source: 'x', models: committed.models.map((m) => ({ ...m, internal_note: 'nope' })) };
  const { json, csv } = fromPublic(withExtras);
  assert.equal(JSON.stringify(json, null, 2) + '\n', readFileSync(PRICES_JSON_PATH, 'utf8'));
  assert.equal(csv, readFileSync(PRICES_CSV_PATH, 'utf8'));
  assert.ok(!JSON.stringify(json).includes('internal_note'));
});

test('fromPublic() refuses a collapsed or malformed index', () => {
  assert.throws(() => fromPublic({ source_last_updated: '2026-12-16', models: [] }));
  assert.throws(() => fromPublic({ models: [] }));
  const committed = JSON.parse(readFileSync(PRICES_JSON_PATH, 'utf8'));
  const bad = { ...committed, models: committed.models.map((m, i) => (i === 0 ? { ...m, input_usd_per_million_tokens: 'x' } : m)) };
  assert.throws(() => fromPublic(bad));
});

// Break test, 16 Dec 2026: the daily job must never write a model as free when
// its price is unknown, never let a non-scalar field through, never keep a
// duplicate id, and never overwrite the dataset after a sudden collapse.
const committedIndex = () => JSON.parse(readFileSync(PRICES_JSON_PATH, 'utf8'));

test('fromPublic() leaves out a model whose price is unknown, never writes it as 0', () => {
  const c = committedIndex();
  const target = c.models[0].id;
  for (const blank of [null, '', undefined]) {
    const models = c.models.map((m, i) => (i === 0 ? { ...m, input_usd_per_million_tokens: blank } : m));
    const { json, excludedCount } = fromPublic({ ...c, models });
    assert.ok(!json.models.some((m) => m.id === target), `unknown price written for ${String(blank)}`);
    assert.equal(excludedCount, 1);
  }
});

test('fromPublic() keeps only plain values in every field', () => {
  const c = committedIndex();
  const models = c.models.map((m, i) => (i === 0 ? { ...m, tier: { secret: 'sk-internal' }, provider: ['x'] } : m));
  const { json, csv } = fromPublic({ ...c, models });
  const first = json.models.find((m) => m.id === c.models[0].id);
  assert.equal(first.tier, null);
  assert.equal(first.provider, null);
  assert.ok(!csv.includes('[object Object]') && !csv.includes('sk-internal'));
});

test('fromPublic() refuses duplicate ids', () => {
  const c = committedIndex();
  assert.throws(() => fromPublic({ ...c, models: [...c.models, c.models[0]] }), /duplicate/i);
});

test('fromPublic() refuses a drop of more than 20% against the last dataset', () => {
  const c = committedIndex();
  const keep = Math.floor(c.models.length * 0.7);
  assert.throws(() => fromPublic({ ...c, models: c.models.slice(0, keep) }, { previousCount: c.models.length }), /refusing/);
  assert.doesNotThrow(() => fromPublic({ ...c, models: c.models.slice(0, Math.ceil(c.models.length * 0.9)) }, { previousCount: c.models.length }));
});
