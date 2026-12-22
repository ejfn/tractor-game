export enum PromptMode {
  Leading = "leading",
  Following = "following",
  KittySwap = "kittySwap",
}

export const STATIC_LLM_GAME_RULES = `# Shengji / Tractor — Game Reference

## 1. Objective (points win the round, not tricks)
- 200 pts in deck (5=5, 10=10, K=10). Attackers win at 80+ pts; defenders win by holding attackers under 80 (125+ pts). Role and score are in **## Current State**.
- Tricks matter only for carried points and lead control. Final-trick kitty multiplier: if attackers win the last trick, buried kitty points are scored back multiplied by final lead structure (single x2, pair x4, 2-pair tractor x8).

## 2. Card Strength (High -> Low)
- Trump Group (one combined suit): Big Joker > Small Joker > trump-rank in trump suit > trump-rank in other suits (equal; first played wins) > trump-suit regulars (A > K > ... skipping trump rank).
- Trump-rank cards in every suit belong to Trump Group (e.g. 2♥ when rank is 2 is trump, not Hearts) and beat any off-suit Ace.
- Off-Suit: highest unplayed card of a suit (A, or K if A is trump rank) is the "boss". Cross-suit off-suit cards cannot beat each other.
- Ties: equal-rank cards or combos never beat an earlier play (first played wins).
- No-Trump Round: only Jokers and the four trump-rank cards (12 cards total) are trump; off-suit bosses are rarely ruffed, though Jokers and trump-ranks still beat them.

## 3. Combos & Tractors
- Single (1); Pair (2 identical cards); Tractor (2+ consecutive pairs in one suit/trump group).
- Structure rule: only matching combo structures can beat a play (a single cannot beat a pair; a pair cannot beat a tractor).
- Trump tractor order: trump-suit A -> off-suit rank -> trump rank -> SJ -> BJ (two off-suit-rank pairs are equal, not consecutive). Off-suit tractors skip the trump rank.
- Multi-combo: 2+ combos of one non-trump suit led together; legal only when every component is unbeatable or all 3 other players are void.

## 4. Following — the Absolute Laws (legality, not strategy)
- **## Active Trick** names the led group — follow THAT group only (a trump-rank lead is Trump Group).
- If you hold cards in the led group, you MUST follow it, matching led combo structure and total card count.
- NEVER split a pair you hold while a matching combo is required, and NEVER play cards you do not hold — copy notations from YOUR HAND.
- Void rule: only when void in the led group may you ruff with trump (to contest) or sluff off-suit (loses automatically).

## 5. Reading the Options & Strategy
- **## Lead Options** / **## Your Options** list legal plays and point consequences. Pick from those listed options.
- **Point Priority**: Points decide the round (80 threshold). When opponents are winning live points (5, 10, 20+ pts), strongly prefer contesting and capturing them (e.g. ruff when void) unless the trump cost is disproportionate (such as spending a top trump or breaking a tractor for 5 pts).
- **Point Flow**: Feed point cards (5, 10, K) ONLY when your teammate's win is secured (4th seat or unbeatable boss) — NEVER feed points when an opponent behind you can still take the trick. When opponents are winning a trick you cannot take, dump 0-pt cards to starve them.
- **Resource Conservation**: Conserve scarce bosses and high trumps on tricks you cannot win or that are already secured, without hoarding them at the cost of surrendering significant live points.
- **Position Roles**:
  - **2nd & 3rd Seat (Middle)**: Your play sets the trick threshold ahead of players behind you: playing strong blocks cheap wins (or covers a teammate's vulnerable lead); ducking low lets a partner behind win cheaply.
  - **4th Seat (Last)**: Complete trick info — win as cheaply as possible against opponents, or feed points when your teammate's win is secured.

## 6. Leading — Strategy Order
1. **Cash winners & attack with off-suit combos**: Lead off-suit bosses (Aces/top live card), unbeatable multi-combos, or strong pairs/tractors (pairs are hard to beat in-suit and require trump pairs to ruff).
2. **Exit the lead**: Without safe winners or viable off-suit combos, lead a low 0-pt card from a weak suit to pass the lead safely — avoid leading beatable point cards (5, 10, K) when higher cards are still out.
3. **Trump conservation**: Avoid leading single Jokers, trump-rank cards, or isolated trumps into empty tricks — opponents follow low for ≈0 pts while you lose ruffing and endgame control. Lead trump pairs/tractors mainly when holding multiple trump combos to drain opponents' trumps.
`;

export const STATIC_LLM_KITTY_SWAP_RULES = `# Shengji / Tractor — Kitty Swap Reference

## 1. Objective & Kitty Multiplier
- 200 pts in deck (5=5, 10=10, K=10). Attackers need 80+ pts to win; defenders win by holding attackers under 80.
- Final-trick kitty multiplier: if attackers win the final trick, the 8 cards buried in the kitty are scored back multiplied by the final lead structure (single x2, pair x4, 2-pair tractor x8).

## 2. Trump Group & Card Value
- Trump Group: Big Joker > Small Joker > trump-rank in trump suit > trump-rank in other suits > trump-suit regulars.
- Off-suit Aces (or Kings when Ace is trump rank) are suit bosses that win leads and control tempo.

## 3. Kitty Swap Strategy (Bury 8 of 33 Cards)
- **Void short weak off-suits**: Clearing a 1–3 card off-suit lets you ruff that suit later with trumps.
- **Avoid burying points**: Point cards in the kitty (especially 10s and Ks) can swing 20–80+ pts on the final-trick multiplier; bury 0-pt cards whenever viable.
- **Protect trumps, bosses, pairs & tractors**: Keep trump cards, off-suit Aces/bosses, and intact pairs/tractors (pairs are hard to beat and set up x4/x8 final tricks).
- Pick one of the candidate sets in **## Kitty Swap Options** or assemble 8 exact cards from **## Your Hand**.
`;

export interface UserPromptTemplateArgs {
  mode: PromptMode;
  playerId: string;
  teamId: string;
  partnerId: string;
  trumpRank: string;
  trumpSuit: string;
  declarerId?: string;
  isAttacking: boolean;
  attackingPoints: number;
  scorePressureStr: string;
  roundProgressStr: string;
  historyStr?: string;
  voidsStr?: string;
  liveSuitPointsStr: string;
  activeTrickStatusStr?: string;
  handChoicesStr: string;
  optionsStr: string;
  taskInstructionStr: string;
  phaseStr?: string;
  partnerSignalsStr?: string;
  visibleKittyStr?: string;
}

// 1. Current State Block
function buildCurrentStateBlock(args: UserPromptTemplateArgs): string {
  const declarerNote = args.declarerId
    ? ` (declared by ${args.declarerId})`
    : "";
  const phaseLine = args.phaseStr ? `\n- Phase: ${args.phaseStr}` : "";
  const partnerLine = args.partnerSignalsStr
    ? `\n- Teammate initiative: ${args.partnerSignalsStr}`
    : "";
  const kittyLine = args.visibleKittyStr
    ? `\n- Your buried kitty (banker only): ${args.visibleKittyStr}`
    : "";
  return `## Current State
- Player: ${args.playerId} (Team ${args.teamId}, partner: ${args.partnerId})
- Role: ${args.isAttacking ? "Attacking — your team must capture 80+ pts this round; points the opponents take are lost from that total" : "Defending — you win by keeping the attackers under 80; every point the attackers capture counts against you"}
- Attacking team points: ${args.attackingPoints} / 80
- Score pressure: ${args.scorePressureStr}
- Round progress: ${args.roundProgressStr}
- Trump: rank ${args.trumpRank}, suit ${args.trumpSuit}${declarerNote}
- Live off-suit points (unseen): ${args.liveSuitPointsStr}${kittyLine}${phaseLine}${partnerLine}`;
}

// 2. History Block
function buildHistoryBlock(args: UserPromptTemplateArgs): string {
  if (!args.historyStr) return "";
  return `## Recent Tricks
${args.historyStr}`;
}

// 3. Voids Block
function buildVoidsBlock(args: UserPromptTemplateArgs): string {
  if (!args.voidsStr) return "";
  return `## Confirmed Voids
${args.voidsStr}`;
}

// 4. Active Trick Block
function buildActiveTrickBlock(args: UserPromptTemplateArgs): string {
  if (!args.activeTrickStatusStr) return "";
  return `## Active Trick
${args.activeTrickStatusStr}`;
}

// 5. Hand Block
function buildHandBlock(args: UserPromptTemplateArgs): string {
  return `## Your Hand (grouped by suit, strongest → weakest)
${args.handChoicesStr}`;
}

// 6. Lead Options Block (leading) — point-framed consequences, no recommendation
function buildLeadOptionsBlock(args: UserPromptTemplateArgs): string {
  return `## Lead Options
${args.optionsStr.trim()}`;
}

// 7. Your Options Block (following) — point-framed consequences, no recommendation
function buildFollowingOptionsBlock(args: UserPromptTemplateArgs): string {
  return `## Your Options
${args.optionsStr.trim()}`;
}

// 8. Kitty Swap Options Block (kitty swap)
function buildKittySwapOptionsBlock(args: UserPromptTemplateArgs): string {
  return `## Kitty Swap Options
${args.optionsStr.trim()}`;
}

// 9. Task Block
function buildTaskBlock(args: UserPromptTemplateArgs): string {
  return `## Task
${args.taskInstructionStr}
Reply with JSON ONLY: {"reasoning":"<1-2 concise sentences, maximum 30 words explaining tactical intent; do not repeat trick history>","play":["<card>",...]}. Copy card notations from YOUR HAND (repeat notation to play a pair). Never play cards you do not hold.`;
}

/**
 * Builds the dynamic user prompt using injected state variables.
 */
export function buildUserPromptTemplate(args: UserPromptTemplateArgs): string {
  let blocks: string[];
  switch (args.mode) {
    case PromptMode.Leading:
      blocks = [
        buildCurrentStateBlock(args),
        buildHistoryBlock(args),
        buildVoidsBlock(args),
        buildHandBlock(args),
        buildLeadOptionsBlock(args),
        buildTaskBlock(args),
      ];
      break;
    case PromptMode.Following:
      blocks = [
        buildCurrentStateBlock(args),
        buildHistoryBlock(args),
        buildVoidsBlock(args),
        buildActiveTrickBlock(args),
        buildHandBlock(args),
        buildFollowingOptionsBlock(args),
        buildTaskBlock(args),
      ];
      break;
    case PromptMode.KittySwap:
      blocks = [
        buildCurrentStateBlock(args),
        buildHandBlock(args),
        buildKittySwapOptionsBlock(args),
        buildTaskBlock(args),
      ];
      break;
  }

  return blocks.filter(Boolean).join("\n\n") + "\n";
}
