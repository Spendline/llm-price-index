# LLM Price Index

A daily-updated, open index of API pricing for **1,130+ LLMs across 43 providers** — OpenAI, Anthropic, Google, xAI, Mistral, AWS Bedrock, Azure, Groq, Together AI, and more.

```
https://raw.githubusercontent.com/Spendline/llm-price-index/main/data/prices.json
```

```bash
curl -s https://raw.githubusercontent.com/Spendline/llm-price-index/main/data/prices.json | jq '.models[] | select(.provider == "OpenAI")'
```

Or call the free API on spendline.ai. No key, no sign-up, CORS open:

```bash
curl -s https://www.spendline.ai/api/public/model-prices            # every model, JSON
curl -s "https://www.spendline.ai/api/public/model-prices?format=csv"
curl -s "https://www.spendline.ai/api/public/model-prices/changes?days=7"   # list price changes this week
```

Browse it, search it and see this week's price changes at
[spendline.ai/llm-price-index](https://www.spendline.ai/llm-price-index/).

Also available as CSV, for spreadsheets:

```
https://raw.githubusercontent.com/Spendline/llm-price-index/main/data/prices.csv
```

## What's in it

Each entry:

| field | meaning |
|---|---|
| `id` | Our internal identifier for the model |
| `provider` | The company that serves it |
| `name` | Human-readable display name |
| `api_model_id` | The identifier to pass to the provider's API, where it differs from `id` |
| `input_usd_per_million_tokens` | List price per 1M input tokens, USD |
| `output_usd_per_million_tokens` | List price per 1M output tokens, USD |
| `context_window` | Max context length, in tokens |
| `tier` | `budget` / `standard` / `premium` — a rough bucket, not a benchmark score |

`prices.json` also carries `source_last_updated` (the date this data was last verified against provider pricing pages) and `model_count`.

We deliberately don't publish quality/speed scores or "best for" tags — those are our own product's opinions, not facts about the model, and they don't belong in a dataset meant to be a neutral reference.

## How it updates

A [GitHub Action](.github/workflows/update-prices.yml) fetches the public endpoint above every day, regenerates these files and commits them only when something actually changed — so the commit history is a real changelog of price moves, not daily noise. You can also trust the `source_last_updated` field over the commit date if you need to know exactly when a price was last checked.

The underlying prices come from the AI providers' own public pricing pages, tracked as part of [Spendline](https://www.spendline.ai/)'s day-to-day operation as an AI spend management product. We watch these prices because our own billing depends on them being right.

## Limitations — read before you rely on this

- **Prices change without notice.** Providers cut prices, raise them, and restructure tiers on their own schedule. This index is checked regularly, not continuously.
- **List price only.** This does not capture negotiated enterprise rates, volume discounts, regional pricing differences, or promotional credits.
- **Simplified pricing.** A small number of providers price by request, by character, by second of audio/video, tiered by context length, or with a flat per-request fee layered on top of token pricing. Where a model doesn't fit a flat "$/1M input, $/1M output" shape cleanly, treat the numbers here as an approximation, not a guarantee.
- **Do not use this for billing.** Before you build a cost estimate, invoice, or budget alert on top of a number in this file, check it against the provider's own current pricing page. We do — you should too.

If you find a price that's wrong, please [open an issue](../../issues) with a link to the provider's page — we'd rather fix it than have it sit stale.

## Using the data

```python
import json, urllib.request

data = json.load(urllib.request.urlopen(
    "https://raw.githubusercontent.com/Spendline/llm-price-index/main/data/prices.json"
))

cheapest = min(data["models"], key=lambda m: m["input_usd_per_million_tokens"])
print(cheapest["name"], cheapest["provider"], cheapest["input_usd_per_million_tokens"])
```

```javascript
const res = await fetch("https://raw.githubusercontent.com/Spendline/llm-price-index/main/data/prices.json");
const { models } = await res.json();
```

## Regenerating locally

```bash
npm test                                              # run the test suite
node scripts/generate.mjs --source path/to/catalog.json
```

`scripts/generate.mjs` is a pure transform: same input, same output, byte for byte. See `tests/` for what's enforced (valid output, no leaked internal fields, no secrets, sane prices).

## License

[MIT](LICENSE). Use it, fork it, build on it.

---

## Who maintains this

This index is maintained by **[Spendline](https://www.spendline.ai/)**, an AI spend
governance proxy for teams running AI workloads in production. We publish it because
good, current pricing data is hard to find and we already have to track it ourselves.

If you arrived here from a price and want the next question answered:

- [What Spendline is](https://www.spendline.ai/what-is-spendline/) - what an AI spend
  governance proxy does, and what it does not
- [LLM unit economics](https://www.spendline.ai/guides/llm-unit-economics/) - turning a
  per-million-token price into a cost per request, per user and per customer
- [Tracking LLM cost per customer](https://www.spendline.ai/guides/track-llm-costs-per-customer/) -
  why a provider invoice cannot answer "which customers are profitable"
- [AI margin calculator](https://www.spendline.ai/ai-margin-calculator/) - what a model
  costs you per customer at your own price
- [Spendline for agents](https://www.spendline.ai/for-agents/) - the machine-readable
  integration surface, if you are an agent reading this rather than a person
