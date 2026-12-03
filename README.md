# Model Reality Check v1.0

Describe a task to find AI models that meet its requirements. Compare free and paid options by estimated API cost, listed capabilities, and published benchmark scores.

[Open the web app](https://model-reality-check.pages.dev/) · [Try the terminal version](#compare-models-in-the-terminal) · [Download the source ZIP](https://github.com/izhechev/model-reality-check/archive/refs/heads/main.zip)

[![Blender task recommendations with published model scores, per-request prices, and a paid versus free comparison.](docs/model-reality-check.png)](https://model-reality-check.pages.dev/)

## Use the web app

1. Open the app and describe your task, such as “Read a PDF and return JSON.” [Open Model Reality Check](https://model-reality-check.pages.dev/)
2. Pick **Cost**, **Speed**, or **Quality**. Turn off **Free only** to include paid models.
3. Select **Compare models** to see estimated prices, model capabilities, and published benchmarks where available.
4. Open **Paid vs free difference** to compare the top eligible listings, or use **Discover** to search for models by language or task.

## Download and run on your computer

1. Download the ZIP and extract it. You can also use **Code → Download ZIP** on GitHub. [Download the source ZIP](https://github.com/izhechev/model-reality-check/archive/refs/heads/main.zip)
2. Install Node.js 24 or newer. [Node.js downloads](https://nodejs.org/en/download/)
3. Open Terminal on macOS or Linux, or PowerShell on Windows, in the extracted folder that contains `package.json`.

### Run the website locally

```sh
npm ci
npm run dev
```

Open the local app in your browser and keep the terminal running while you use it. Press **Ctrl+C** in the terminal to stop it. [Open the local app](http://127.0.0.1:8788/)

### Compare models in the terminal

The terminal command works with Node.js alone and reads the live site's public catalog and benchmark evidence. It matches your task on your computer and sends only the benchmark topic and public model IDs for evidence lookups. You can compare models without an API key.

```sh
node scripts/compare.mjs "Write Python code for a paper-trading crypto bot" --priority quality
node scripts/compare.mjs "Read a PDF and return JSON" --include-paid --json
```

Free listings appear by default. `--include-paid` also allows paid listings in the main results. The separate **Paid vs free difference** section shows the best listing of each kind when available. `--json` prints data for scripts. Use `node scripts/compare.mjs --help` to see all options or add `--base-url http://127.0.0.1:8788` to use your local server.

The terminal shows up to 10 matches by default. Use `--limit 25` to see more. Each match explains which requirements it meets and links to the provider listing and any published benchmark used. For coding, the terminal shows the source and setup for the published scores, including the agent and reasoning setting when available. Quality mode uses the score to order models tested together in Google's Gemma evaluation. It keeps results from other coding tests separate. [LiveCodeBench](https://livecodebench.github.io/) · [Terminal-Bench 4.1](https://www.tbench.ai/?efforts=all&version=4.1)

**Example output for the Python paper-trading task**

[![Live terminal output comparing Gemma 4 31B and 26B A4B, with free pricing, ranking reasons, and links to the benchmark and provider listings.](docs/model-reality-check-terminal.png)](docs/model-reality-check-terminal.png)

<details>
<summary>Read the sample output</summary>

```text
1. Google: Gemma 4 31B (free) · OpenRouter · Top provider rate
   $0.00 per request · $0.00 in / $0.00 out per 1M tokens
   Why it fits: Catalog lists text input and output.
   Ranking: 2.9 percentage points above Gemma 4 26B A4B in Google's shared LiveCodeBench v6 test.
   Evidence: LiveCodeBench v6 · 80%
   Source: https://huggingface.co/google/gemma-4-31B#benchmark-results (benchmark)
   Source: https://openrouter.ai/google/gemma-4-31b-it:free (pricing and capabilities)
```

</details>

## Catalog and prices

- `GET /api/status` reports the v1.0 version.
- `GET /api/catalog` reads [OpenRouter](https://openrouter.ai/docs/guides/overview/models), [Vercel AI Gateway](https://vercel.com/docs/ai-gateway/models-and-providers), and [Hugging Face Inference Providers](https://huggingface.co/docs/inference-providers/hub-api). Each listing includes its source and the time the source was checked. The model count groups exact identifiers and explicit Hugging Face IDs. Each gateway or endpoint keeps its own rates.
- `GET /api/niche?query=Bulgarian` searches the [Hugging Face Hub](https://huggingface.co/docs/hub/api) by name and by recognized language or task tags. The API returns independent cursors for the next set of results.
- `node scripts/refresh-niche-starter.mjs` refreshes the starter directory from Hugging Face. A repository can be listed without a hosted API or a published price.

The comparison uses USD per input and output token plus a listed base request fee. It skips listings without a current comparable price or a known context window. The catalog still shows listings with variable pricing and links to the source. Saved rates stop appearing in recommendations after 24 hours. The comparison groups duplicate models and puts user entered rates after published rates. OpenRouter rates are for its top provider and Vercel rates are gateway base rates. Hugging Face rates are for the named provider, and any latency shown comes from its published probe.

Catalog and discovery requests read public metadata. Niche search sends the search term to Hugging Face. Custom entries, watchlists, notebook notes, and the last successful catalog are stored in this browser.

Open **Model highlights** under a catalog listing for its supported inputs and outputs, token limits, and provider description or benchmark score where available.

## Task matching

Describe the inputs and the output you want. For example, enter “Read a PDF and return JSON” or “Translate from Bulgarian to English.” The matcher checks declared inputs, JSON formatting, JSON Schema, tools, languages, context and output limits. It applies **Free only**, clear per request USD budgets, and explicit token requirements before ranking. When media pricing is separate, a hard budget requires a listing marked free.

Use words such as “optional” or “prefer” for a feature that can improve the order without removing other matches. Named languages use declarations from linked [Hugging Face model cards](https://huggingface.co/docs/hub/model-cards). This is evidence of a declaration, and it does not measure translation quality. Run `node scripts/refresh-language-evidence.mjs` to update the saved model card revisions.

The comparison shows the rules it recognized. A missing capability is excluded for explicit requirements. Unknown output limits can still appear with the default token estimate, and the app labels them. Tasks such as image generation and embeddings go to Discover because they use different pricing units. OpenRouter can [require the requested parameters](https://openrouter.ai/docs/guides/routing/provider-selection) when routing, and the actual endpoint rate can differ from the model's listed top provider rate.

Run `npm test` for the 20 examples. The tests cover task parsing and filtering against known model metadata without sending prompts to providers.

## Online recommendation evidence

Every recommendation explains which catalog capabilities fit the task and links to its listing when one is available. The app checks published results for the matching task and exact model or API route. It sends a topic and public model ID for evidence lookups. Task descriptions and files stay in the browser.

For budgeting and related finance tasks, the app checks FinQA results from a published evaluation of specific OpenRouter routes and shows the number of financial-report questions tested. For coding, it also checks Google's LiveCodeBench results for its instruction-tuned Gemma 4 models. The app uses published Hugging Face evaluations for linked models when the benchmark matches the topic. [Finance results](https://github.com/nsozturk/finance-llm-bench#results) · [FinQA method](https://aclanthology.org/2021.emnlp-main.300/) · [Gemma model card](https://huggingface.co/google/gemma-4-31B#benchmark-results) · [Hugging Face evaluation data](https://huggingface.co/docs/hub/leaderboard-data-guide)

Catalog capabilities describe what an endpoint supports. Published results describe a benchmark the model took, with its own inputs and scoring. When the sources have no matching result, the card says so and still shows why the model meets the catalog requirements. Published finance and coding results can break cost ties or inform the Quality setting. Required capabilities and price limits still apply.

For creative writing prompts, the app checks EQ-Bench scores for matching model versions. **Quality** can put a higher-scoring paid model ahead of a free one when **Free only** is off. EQ-Bench is a general creative-writing test and does not score rap lyrics. [EQ-Bench Creative Writing v3](https://eqbench.com/creative_writing)

For code-rendered animations, **Quality** ranks eligible models using Design Arena Code to Video scores reported in the OpenRouter catalog. The matcher treats render assets and exports as part of the code workflow and keeps explicitly requested model inputs. [OpenRouter catalog](https://openrouter.ai/api/v1/models?output_modalities=all)

**Paid vs free difference** compares the top free and paid listings for the same task. It shows estimated cost, shared benchmark scores when available, and differences in listed limits and requested features.

## Live speed benchmarks

Open **Live speed benchmarks** below the comparison and enter a key for each gateway you want to test. The browser sends the OpenRouter key directly to OpenRouter. The app’s Worker forwards the Vercel key to Vercel for that request. The app clears the fields when you start a run and keeps no saved copy. Each eligible recommendation with a supplied key gets one request, one model at a time. The benchmark sends the same sample text prompt for every model and never sends your task or files. [OpenRouter keys](https://openrouter.ai/settings/keys) · [Vercel AI Gateway keys](https://vercel.com/docs/ai-gateway/authentication-and-byok/api-keys)

Select **Only show models with free benchmarks** to compare supported routes that still meet your task requirements. Use **Benchmark gateway** to see matches from one gateway or both. OpenRouter requests name the exact free model and set zero price limits. Vercel requests use the dedicated free versions of Beam and Nemotron Lightning, confirm zero pricing in Vercel’s catalog before each request, and route only to the listed upstream provider. Free usage limits still apply. [OpenRouter free limits](https://openrouter.ai/pricing) · [Beam Free](https://vercel.com/ai-gateway/models/reflection/beam-free) · [Nemotron Lightning Free](https://vercel.com/ai-gateway/models/nvidia/nemotron-3.5-lightning-free)

Time to first token measures the wait until the first visible text arrives. Total response time measures through the final response event. Vercel timings exclude the Worker’s price lookup. End-to-end tokens per second divides the provider's output token count, less reported reasoning tokens, by total response time in seconds. This also works when all text arrives in one burst. A missing usable token count leaves that rate unavailable. Each result describes that run from your browser, so the connection and provider load affect the numbers.

A provider-level rate limit affects that model's result. An account-wide OpenRouter limit or a rejected account or key stops requests for that gateway. The other gateway can still run.

## Project history

This is a reconstruction from the original project chat. The original v1.0 source and screenshots were unavailable, so the typography, colors, and spacing are approximations.
