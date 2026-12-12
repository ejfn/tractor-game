---
name: model-evaluation
description: Instructions, templates, and scripts for evaluating, benchmarking, and running simulations on different LLM models for Shengji strategic AI decision-making.
version: 1.0.0
license: UNLICENSED
---

## Overview

The Model Evaluation skill provides structured tools, instructions, and scripts to benchmark, evaluate, and run game simulations on different Large Language Models (LLMs) against the Tractor (Shengji) AI decision engine.

Evaluating models helps ensure:
1. **Rule Compliance**: Selecting models that consistently generate valid plays (0% rule violations).
2. **API/Connection Reliability**: Detecting sensitivity to rate limits (HTTP 429) or high latency timeouts.
3. **Strategic Reasoning**: Evaluating the model's textual `reasoning` logs for elite positional play, defense protection, and trump management.
4. **Performance Efficiency**: Benchmarking tokens-per-second, API request cost, and average turn duration.

---

## 1. Automated Multi-Model Benchmarking

We provide a unified runner script (`run.sh`) to automatically run sequential game simulations across different models and compile a comparative evaluation report.

### A. Run Command (Default Models)
To benchmark the standard model list (`google/gemini-3.5-flash-lite`, `anthropic/claude-haiku-5.5`, `deepseek/deepseek-v4.1-flash`, `qwen/qwen3.8-flash`, `openai/gpt-5.4-nano`), run:
```bash
./.agents/skills/model-evaluation/scripts/run.sh --eval
```

### B. Run Command (Custom Models)
To evaluate specific models (e.g. Gemini 3.1 Pro and Grok 4.5):
```bash
./.agents/skills/model-evaluation/scripts/run.sh "google/gemini-3.1-pro-preview" "x-ai/grok-4.5"
```

### C. Options and Customization
You can customize the evaluation length and tolerances:
```bash
# Run 1 game of 2 rounds per model with a high API error tolerance
./.agents/skills/model-evaluation/scripts/run.sh --eval -g 1 -r 2 --max-api-errors 30 "deepseek/deepseek-chat"
```

---

## 2. Running Individual Simulation Tests

You can also use the unified runner script (`run.sh`) to execute individual Shengji game simulations, supporting both the fast, local rule-based AI engine and live LLM models:

### A. Without LLM (Local Rule-Based AI)
Runs complete games using the local rule-based AI engine (defaults to 3 games, max 60 rounds):
```bash
./.agents/skills/model-evaluation/scripts/run.sh
```

### B. With LLM (Live OpenRouter AI)
Runs simulations using active LLM strategizer bots:
* **Default Limits**: Runs exactly **1 round max** per game to conserve tokens and prevent long runs.
* **Strict Error Detection**: Immediately aborts and fails if API errors/timeouts exceed **3**, or invalid plays exceed **10**.
```bash
./.agents/skills/model-evaluation/scripts/run.sh --llm
```

### C. CLI Customization
You can override default limits directly:
```bash
# Run 2 games of 2 rounds max using a custom model
./.agents/skills/model-evaluation/scripts/run.sh --llm --games 2 --rounds 2 --model google/gemini-2.5-flash
```

---

## 3. Environment & Local Overrides

The simulation script and the underlying test suites support a robust environment-loading hierarchy to manage API keys and configurations securely:

### A. Automatic .env Loading
If a `.env` file exists at the project root, it automatically loads environment variables (such as `OPENROUTER_API_KEY`, `OPENROUTER_MODEL`, and `OPENROUTER_API_URL`).

### B. Priority & Overrides Hierarchy
To allow flexible execution setups (e.g. CI/CD vs. local testing), variables are loaded in the following strict priority:
1. **Command Line Arguments / Inline Exports** (Highest Priority): Direct CLI parameters (e.g., `-m google/gemini-2.5-flash`) or inline environment variable prefixes (e.g., `OPENROUTER_API_KEY=override_key ...`) always override any other configurations.
2. **Pre-existing Shell Variables**: Any variable already exported in the active shell environment.
3. **.env File**: Defined values inside the local `.env` file at the root.
4. **Script / Test Defaults** (Lowest Priority): Hardcoded sensible defaults in the script/test environment.

---

## 4. Model Evaluation Checklist

When benchmarking a new model, evaluate it across the following four key pillars:

### 1. Rules Compliance Rate (Gold Standard)
* **Goal**: **100% compliance** (0 invalid plays).
* **Metric**: `LLM Invalid Card Rule Violations Retried` and `LLM Invalid Card Retries Exhausted Fallbacks`.
* **Verdict**: Models that frequently select cards not in their hand or fail to follow suit are unusable in production. DeepSeek V3 excels here.

### 2. Error Fallback Resilience
* **Goal**: Low fallback rate.
* **Metric**: `LLM Plays API / Timeout Fallbacks`.
* **Verdict**: Compares how often the model hits concurrency limits or upstream timeouts. If a model has a high fallback rate due to HTTP 429, a retry mechanism with exponential backoff or high-quota dedicated API keys should be utilized.

### 3. Positional Strategic Play
Review individual game logs in `logs/` to verify:
* **Teammate Points Protection**: Does the player play low non-points when the teammate is winning?
* **Trump Bleeding**: Does the leader force opponents' trumps out early?
* **Void Setup**: Does the AI actively dump high non-points to exhaust a suit and set up truffs?

### 4. Duration and Latency
* **Goal**: Prompt completion < 3.0 seconds.
* **Metric**: `Total Duration` and average turn duration.
* **Verdict**: Faster models deliver a responsive player experience in-app.

---

## 5. Reference Table of Previously Evaluated Models

> Current built-in default in `src/ai/llm/llmModels.ts` is `google/gemini-3.5-flash-lite`. OpenRouter pricing, throughput, and model behavior change over time, so benchmark entries are date-stamped; run `./.agents/skills/model-evaluation/scripts/run.sh --eval` to refresh measurements.

### 2026-12-12 Benchmark
- **Config**: 1 game × 2 rounds per model (except Qwen stopped mid-Round 1), `reasoning: { effort: "minimal" }`, 25s wall-clock timeout, Kitty Swap LLM enabled (`getAIKittySwapAsync`), OpenRouter live pricing/latency as of **2026-12-12**.

| Model | Calls OK / Timeouts | Rule Retries | Avg Latency (p95 / max) | Avg Out (Reason) Tok | Cost (2 rounds / per call) | Kitty Swap & Verdict |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| **`google/gemini-3.5-flash-lite`** *(Current Default)* | **88 / 0** (100%) | **0** | **`1.07s`** (`1.60s` / `1.77s`) | `47` (`0`) | `$0.0634` (`$0.00072`) | 2/2 OK, 0 pts buried — **Best mobile UX**: 2.3× faster than Haiku, 0 retries across 2 consecutive runs |
| **`anthropic/claude-haiku-5.5`** *(#1 Runner-Up)* | **81 / 0** (100%) | **0** | `2.43s` (`5.34s` / `6.33s`) | `304` (`212`) | **`$0.0364`** (`$0.00045`) | 1/1 OK, 0 pts buried — **Best value (38% cheaper)** & sharpest tactical reasoning; slightly slower per turn |
| **`openai/gpt-5.4-nano`** | **89 / 0** (100%) | **0** | `3.40s` (`6.51s` / `7.05s`) | `286` (`233`) | `$0.0667` (`$0.00075`) | 1/1 OK, 0 pts + void — Solid tactical play, but slower and pricier than Gemini and Haiku |
| **`deepseek/deepseek-v4.1-flash`** | `75 / 4` (4 fallbacks) | `0` | `7.17s` (`19.54s` / `21.09s`) | `1,330` (`1,299`) | `$0.0547` (`$0.00073`) | 2/2 OK, 0 pts buried — Still burns ~1.3k reasoning tokens under `minimal`, causing 25s timeouts and higher effective cost |
| **`qwen/qwen3.8-flash`** | `3 / 8` *(stopped early)* | `0` | `11.38s` (+ 8× 25s timeouts) | `499` (`462`) | `$0.0016` (3 calls) | Timed out — Unusable for real-time mobile play under `effort: "minimal"` due to 25s thinking timeouts |

### Prior Benchmark Archive (Pre-2026-12-12)

| Model | Success Rate | Rule Compliance | Latency | Strategic Verdict |
| :--- | :--- | :--- | :--- | :--- |
| **`google/gemini-3.1-flash-lite`** (prior default) | **100%** | **100%** | **Low (~2.1s)** | **Best Overall (prior)**: Flawless formatting, perfect compliance, and matches real-time gameplay speeds. |
| **`deepseek/deepseek-v4-flash`** | **100%** | **100%** | High (~15.8s) | **Excellent Strategy**: Very high strategic depth, but currently too slow for real-time play. |
| **`qwen/qwen3-next-80b-a3b-instruct`** | High | **100%** | Medium (~3s) | **Elite Tactical**: Great combo play and rules compliance, very responsive. |
| **`x-ai/grok-4.5`** | High | High | Very High (~17s) | **State-of-the-Art**: Elite card coordination, but extremely high latency. |
