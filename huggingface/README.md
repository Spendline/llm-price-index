---
license: mit
pretty_name: LLM Price Index
tags:
  - llm
  - pricing
  - api-pricing
  - tokens
  - cost
size_categories:
  - 1K<n<10K
configs:
  - config_name: default
    data_files:
      - split: train
        path: prices.csv
---

# LLM Price Index

List API prices for 1,100+ language models across 40+ providers, in USD per million input and output tokens, with context window. MIT licensed. Updated daily from the free endpoint at https://www.spendline.ai/api/public/model-prices and mirrored on GitHub at https://github.com/Spendline/llm-price-index.

Maintained by [Spendline](https://www.spendline.ai/), which tracks AI cost per customer for software companies. Browse the data and this week's price changes at https://www.spendline.ai/llm-price-index/.

## Columns

| column | meaning |
|---|---|
| id | Identifier for the model |
| provider | Company serving it |
| name | Display name |
| api_model_id | Identifier to pass to the provider's API |
| input_usd_per_million_tokens | List price per 1M input tokens, USD |
| output_usd_per_million_tokens | List price per 1M output tokens, USD |
| context_window | Max context length in tokens |
| tier | budget, standard or premium. A rough price bucket, not a quality score |

## Limitations

List prices only. No negotiated rates, volume discounts, regional prices or credits. Some providers price by request, character or second, or tier by context length; those rows are an approximation. Check the provider's own pricing page before you bill anyone from this data.
