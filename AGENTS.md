# AGENTS.md

This file provides guidance to coding agents when working with this repository.

## Core Agent Rules

- **CRITICAL AGENT RULE**: Do NOT run redundant `qualitycheck`, `typecheck`, or test commands before making code changes. The `main` branch is already fully quality-checked. Trust the baseline and proceed directly to making edits.

## Project Overview

**Tractor** is a React Native Expo app implementing the Chinese card game Shengji (升级/Tractor) with AI opponents.

- **Platform**: Mobile-only (iOS and Android)
- **Stack**: React Native, Expo, TypeScript, React i18next, Jest

## Documentation

- [README.md](README.md) - Project overview, features, and quick start
- [docs/ai_system.md](docs/ai_system.md) - AI intelligence system documentation
- [docs/game_rules.md](docs/game_rules.md) - Complete game rules and strategy
- [docs/versioning.md](docs/versioning.md) - Versioning strategy and OTA compatibility

## Setup Commands

```bash
# Install and run
npm install
npx expo start

# Quality checks
npm run qualitycheck  # Runs typecheck, lint, and test
npm run test:benchmark  # Runs 2v2 duplicate-deal AI benchmark
npm run test:simulation # Runs full-game AI simulations
npm run android       # Android platform
npm run ios           # iOS platform

# Analysis
uv run analysis/bigquery_main.py setup   # Setup BigQuery infrastructure
uv run analysis/bigquery_main.py upload  # Upload logs to BigQuery
uv run analysis/bigquery_main.py analyse # Run analysis
```

## Code Style

### Type Safety (Strict)
- Zero tolerance for unsafe TypeScript patterns
- Mandatory parameters: never make optional when always provided
- Use defined interfaces, not inline object types
- Always use enums instead of magic strings
- Filter `Suit.None` and `Rank.None` in iterations
- No type assertions: fix root type mismatches with proper type guards

### Key Enums
```typescript
enum PlayerId { Human = 'human', Bot1 = 'bot1', Bot2 = 'bot2', Bot3 = 'bot3' }
enum GamePhase { Dealing = 'dealing', KittySwap = 'kittySwap', Playing = 'playing', Scoring = 'scoring', RoundEnd = 'roundEnd', GameOver = 'gameOver' }
enum TrickPosition { First = 'first', Second = 'second', Third = 'third', Fourth = 'fourth' }
enum PointPressure { LOW = 'low', MEDIUM = 'medium', HIGH = 'high' }
```

### File Organization
- `src/ai/` - AI strategic decision-making (`evScoring.ts`, `perception/`, `search/`, `following/`, `leading/`, `kittySwap/`, `trumpDeclaration/`, `llm/`)
- `src/game/` - Core game logic and rules
- `src/types/` - Type definitions with clean re-exports
- `src/utils/` - Shared utilities (game-agnostic helpers, sharedStyles, gameLogger, persistence)
- `src/components/` - React Native UI components
- `src/screens/` - Screen-level controller/view split
- `src/hooks/` - React hooks (game state, AI turns, animations, persistence)
- `src/locales/` - i18n translation files (en/, zh/)

#### Test directory structure (`__tests__/`)
Most test directories mirror `src/`, but the following are intentional exceptions:
- `__tests__/helpers/` - Shared test utilities (not production code)
- `__tests__/followingRulesValidation/` - Rule-validation suite for following logic
- `__tests__/integration/` - Cross-layer integration tests
- `__tests__/simulation/` - Full-game simulation tests (run separately via `npm run test:simulation`)


### Logging
Use `gameLogger` instead of `console.log()`

## Git Workflow

> **IMPORTANT**: Never commit to main branch. Never commit automatically, and never commit code until the user explicitly asks.

```bash
# 1. Create feature branch
git checkout -b ejfn/feature-name

# 2. Make changes and commit
git add . && git commit -m "Description"

# 3. Push and create PR
git push origin ejfn/feature-name -u
GITHUB_TOKEN= gh pr create --title "Title" --body "Description"
```

- **GitHub CLI Note**: In some agent environments, `GITHUB_TOKEN` is set to an invalid placeholder which causes the `gh` command to fail. Prepend `gh` commands with `GITHUB_TOKEN= ` (e.g., `GITHUB_TOKEN= gh pr create ...`) or run `unset GITHUB_TOKEN` before using `gh`.
- Main branch is protected - requires PR approval
- Use descriptive branch names: `ejfn/fix-scoring`, `ejfn/add-tests`
- Always use `npx eas` for EAS CLI commands
- **Release Automation**: Releases marked as `Latest` automatically trigger `build-apk.yml` to compile an Android APK binary. Non-latest releases (e.g., patch releases within the same runtime version) and pre-releases trigger `ota-update.yml` to publish EAS updates without building APKs.
- **Baseline Versioning**: Always start with `0.1.0` (runtime `v0.1.0`) as the initial baseline across `app.json`, `package.json`, and CI fallback calculations.

## Testing

- Read existing tests first before writing new ones
- Always import enums at top of test files
- Use real initialization + targeted mocking
- No magic strings in test assertions
- Run typecheck before running tests

## Critical Domain Rules

### Multi-Combo Validation
Multi-combo validation involves **ALL OTHER THREE PLAYERS** (teammates + opponents combined):
- Multi-combo: Multiple combos from same suit played simultaneously
- Unbeatable: When ALL OTHER THREE PLAYERS cannot beat it with available cards
- Available cards = Total cards (108) - playedCards - currentPlayer'sHand
- Exhaustion Rule: Mixed-suit plays valid when player exhausts relevant suit

See [docs/game_rules.md#multi-combos](docs/game_rules.md#multi-combos) for complete documentation.

### Game Rules
- Unified Trick Structure: Access leading cards via `trick.plays[0].cards`
- Real-time Winner Tracking: Use `winningPlayerId` field (don't recalculate)
- Trump Group Unity: ALL trump cards treated as same suit for combinations
- Pure Computation: Separate calculations from state mutations

### Card Comparison
- `compareCards(cardA, cardB, trumpInfo)` - Direct card comparison (same suit/trump only)
- `evaluateTrickPlay(cards, trick, trumpInfo, hand)` - Trick context evaluation with cross-suit support

## Duplicate Function Prevention

Before writing ANY new function:
1. Search existing: `rg "functionName" --type ts`
2. Try importing first: `import { getComboType } from "./comboDetection"`
3. Use specific names for local helpers: `analyzeLocalComboStructure`

Generic names (`getComboType`, `validatePlay`) → **MUST be imports**
Local helpers → Use prefixes (`local`, `internal`, `analyze`)
