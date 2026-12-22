# AI System Guide

*Related Documentation: [Game Rules](game_rules.md) | [AGENTS.md](../AGENTS.md)*

## Overview

Tractor uses a four-layer hybrid AI under `src/ai/`:

1. **Perception** (`perception/`) — builds a public-information snapshot of the game state once per turn.
2. **Unified EV Scoring** (`evScoring.ts`) — evaluates leading and following options on a shared expected-value scale.
3. **Belief-Consistent Search** (`search/`) — refines rule-based picks using determinized endgame minimax and selective mid-game rollouts.
4. **Optional LLM Layer** (`llm/`) — disabled by default; consults an OpenRouter model at ambiguous trick-play and Kitty Swap decisions, falling back cleanly to the deterministic engine.

---

## Core Engine

- **Public-Information Perception (`perception/`)**: Tracks played cards, confirmed suit/trump/pair/tractor voids, declaration pins, unseen points, live suit/trump bosses, and teammate win safety. Never peeks at other players' hands; the buried kitty is visible only to the banker during play. Pure card-tracking helpers live in `src/game/publicCardTracking.ts` so rules validation and AI share them cleanly.
- **Unified EV Scoring (`evScoring.ts`)**: Scores decisions using `E[ΔPoints] + tempo - conservation + bottom control`. Point swings are scaled around Shengji upgrade boundaries (`40 / 80 / 120 / 160`), with endgame weight on controlling the final-trick kitty multiplier.
- **Decision Pipelines**:
  - **Leading (`leading/`)**: Scores all legal multi-combos, tractors, pairs, and singles (both trump and non-trump) directly on the unified EV scale.
  - **Following (`following/`)**: Handles multi-combos via dedicated structure matching, otherwise classifies the hand into `valid_combos`, `enough_remaining`, `insufficient`, or `void` and applies seat-aware coordination, blocking, ruffing, and pair-preserving disposal. All selections are validated against game legality rules.
  - **Kitty Swap (`kittySwap/`)**: Protects trumps, bosses, tractors, and high pairs while voiding short low-point off-suits and managing final-trick multiplier risk.
  - **Trump Declaration (`trumpDeclaration/`)**: Balances suit length, pair/joker strength, dealing progress, and override timing.

---

## Belief-Consistent Search

On valid 4-player states obeying exact 108-card conservation (`played + 4 hands + 8 kitty = 108`), `search/` refines the EV engine strictly from public information:

- **Belief sampling**: Generates deterministic, void- and pin-consistent deals from a public-state seed, including an 8-card hidden kitty bucket when the observer is not the banker.
- **Endgame alpha-beta**: Runs determinized team minimax over the final tricks with the exact `2^(pairs + 1)` final-trick kitty multiplier.
- **Selective mid-game PIMC**: Runs short-horizon rollouts only at contested or close-EV decisions (skipping 4th seat and forced disposals) under a tight on-device latency budget.

Partial or synthetic states automatically fall back to the rule-based EV pick.

---

## Optional LLM Layer

Disabled by default and configured in-app via an OpenRouter API key (default model: `google/gemini-3.5-flash-lite`, persisted in `localStorage` with a memory cache).

- **Scope**: Handles genuinely ambiguous **Playing** (lead/follow) and **Kitty Swap** decisions; trump declaration stays rule-based.
- **Neutral diagnosis**: Prompts present concise static rules alongside factual point/cost consequences of legal options (including banker-only buried kitty visibility, ruff risks, bosses, and pair/tractor breaks) without pre-baked rule scores.
- **Shortcuts & lazy fallbacks**: Predetermined, identical, or interchangeable plays skip the API call, and rule-based/search fallbacks are computed lazily only when needed.
- **Resilience**: Validates JSON output (with one corrective retry and compatibility fallback for unsupported API parameters), strips `<think>` blocks and markdown fences, and automatically disables LLM mode back to the deterministic engine after 3 consecutive failures.

---

## Benchmarking & Testing

- `npm run qualitycheck` — TypeScript check, ESLint, and full Jest test suite (including self-play symmetry checks).
- `npm run test:benchmark` — Paired 2v2 duplicate-deal AI benchmark reporting win rate, net point delta, kitty metrics, and rule violations.
- `npm run test:simulation` — Full unattended multi-round AI game simulations (`TARGET_GAMES=N npm run test:simulation`).
