# Game Rules Reference

**Comprehensive Rules & Strategy Guide for Tractor (升级/Shengji)**

*For AI details, see **[AI System](ai_system.md)** | For development, see **[AGENTS.md](../AGENTS.md)***

---

## Quick Start (New Players)

**Never played Tractor?** Here's everything you need for your first game:

### **The Goal**
Work with your AI teammate to collect 80+ points per round and advance through card ranks from 2 to Ace. First team to Ace wins!

### **Your Team**
- **You + Bot 2** vs **Bot 1 + Bot 3**
- Play goes counter-clockwise: You → Bot 1 → Bot 2 → Bot 3

### **Key Points to Remember**
1. **Point Cards**: Only 5s (5pts), 10s (10pts), and Kings (10pts) are worth points
2. **Trump Cards**: Beat all non-trump cards. Jokers are always trump.
3. **Follow Suit**: Must play same suit as led if you have it
4. **Combinations**: Can play singles, pairs (identical cards), or tractors (consecutive pairs)
5. **80 Points**: Your team needs 80+ points to advance ranks

### **During Play**
- **Trump Declaration**: During dealing, you can declare trump with pairs or jokers
- **Smart Selection**: Tap cards - the game auto-selects good combinations
- **Kitty Cards**: If you win trump declaration, you get 8 bonus cards to manage
- **Final Trick**: Winning the last trick can give huge bonus points!

**That's it!** The AI will help guide you. For detailed rules, see sections below.

---

## Quick Lookup Tables

| **Topic** | **Key Rule** | **Details** |
|-----------|-------------|-------------|
| **Deck** | 2 decks + 4 jokers = 108 cards | [Game Setup](#game-setup) |
| **Card Distribution** | 25 per player + 8 kitty → 33 after pickup | [Kitty Management](#kitty-management) |
| **Trump Hierarchy** | BJ > SJ > Trump Rank > Trump Suit | [Trump System](#trump-system) |
| **Points** | 5s=5pts, 10s=10pts, Kings=10pts (200 total) | [Point Values](#point-values) |
| **Advancement** | 80+ points to advance ranks | [Scoring System](#scoring-system) |
| **Victory** | First team to Ace rank wins | [Victory Conditions](#victory-conditions) |

### **Trump Declaration Strength**
1. **Big Joker Pair** (strength 4) - Strongest
2. **Small Joker Pair** (strength 3)
3. **Regular Pair** (strength 2) - Two identical trump rank cards
4. **Single** (strength 1) - One trump rank card

### **Combination Types**
- **Singles**: Any individual card
- **Pairs**: Two identical cards (same rank AND suit)
- **Tractors**: 2+ consecutive pairs (same suit, trump cross-suit, or rank-skip)
  - **Same-Suit**: 7♥7♥-8♥8♥ (basic consecutive pairs)
  - **Trump Cross-Suit**: 2♠2♠-2♥2♥ (trump suit + off-suit rank)
  - **Rank-Skip**: 6♠6♠-8♠8♠ (trump rank bridges gap)
- **Multi-Combos**: Multiple combination types from same suit played simultaneously
  - **Leading**: Only when each combo unbeatable OR all other players void in that suit
  - **Following**: Must match lead structure exactly
  - **Examples**: K♠K♠ + Q♠ + 7♠ (pair + singles), A♠A♠-K♠K♠ + J♠ (tractor + single)

### **Following Priority (Multi-Combo & Tractor)**
1. **Multi-Combo**: Match structure (pairs/tractors/singles) + exact total length → 2. **Tractor**: (same # pairs) → 3. Same # pairs → 4. All pairs → 5. Singles → 6. Other suits

---

## Table of Contents

1. [Game Setup](#game-setup)
2. [Progressive Dealing & Trump Declaration](#progressive-dealing--trump-declaration)
3. [Kitty Management](#kitty-management)
4. [Trump System](#trump-system)
5. [Card Combinations](#card-combinations)
6. [Trick Play Rules](#trick-play-rules)
7. [Following Rules](#following-rules)
8. [Scoring System](#scoring-system)
9. [Victory Conditions](#victory-conditions)
10. [Special Rules & Edge Cases](#special-rules--edge-cases)
11. [Strategy Guidelines](#strategy-guidelines)

---

## Game Setup

### **Players & Teams**
- **4 Players**: Human + 3 AI bots
- **2 Teams**: 
  - **Team A**: You + Bot 2
  - **Team B**: Bot 1 + Bot 3
- **Play Order**: Counter-clockwise (Human → Bot 1 → Bot 2 → Bot 3)

### **Deck Composition**
- **2 Standard Decks**: 104 cards (52 × 2)
- **4 Jokers**: 2 Big Jokers + 2 Small Jokers
- **Total**: 108 cards

### **Point Values**
- **5s**: 5 points each (8 cards = 40 points)
- **10s**: 10 points each (8 cards = 80 points)
- **Kings**: 10 points each (8 cards = 80 points)
- **All others**: 0 points
- **Total Available**: 200 points

### **Starting Conditions**
- **Both teams start at rank 2**
- **Team roles determined by trump declaration** (first round only)
- **Goal**: Advance through ranks 2→3→4→5→6→7→8→9→10→J→Q→K→A

---

## Progressive Dealing & Trump Declaration

### **Dealing Process**
- **Cards dealt one-by-one** around the table
- **100 cards to players** (25 each), **8 cards to kitty**
- **Real-time trump opportunities** during dealing
- **AI automatic evaluation**, **Human can pause to declare**

### **Trump Declaration System**

#### **Declaration Types & Requirements**
| **Type** | **Requirement** | **Strength** | **Notes** |
|----------|----------------|--------------|-----------|
| **Single** | One trump rank card | 1 | NO jokers allowed |
| **Pair** | Two identical trump rank cards | 2 | Same rank + same suit |
| **Small Joker Pair** | Two Small Jokers | 3 | Must be identical |
| **Big Joker Pair** | Two Big Jokers | 4 | Strongest possible |

#### **Declaration Rules**
- **Available throughout dealing phase**
- **Stronger declarations override weaker ones**
- **Same player**: Can only strengthen in SAME suit
- **Different players**: Can override with ANY suit using higher strength
- **Final opportunity**: Human gets last chance at end of dealing

#### **Examples**
- ✅ **Valid Override**: Player A declares 2♠ (single), Player B overrides with 3♥-3♥ (pair)
- ✅ **Valid Strengthening**: Player A declares 2♠ (single), gets another 2♠, upgrades to 2♠-2♠ (pair)
- ❌ **Invalid**: Player A declares 2♠, then tries to declare 2♥ (same rank, different suit)

### **First Round Special Rules**
- **Trump declarer's team becomes DEFENDING team** (only round 1)
- **Other team becomes ATTACKING team** (only round 1)
- **Trump declarer leads first trick and manages kitty**
- **Subsequent rounds**: Roles alternate based on performance

---

## Kitty Management

### **Who Manages Kitty**
- **First Round**: Trump declarer (winner of final declaration)
- **Later Rounds**: Winner of previous round (round starting player)

### **Kitty Process**

#### **1. Pickup Phase**
- **Automatic**: 8 kitty cards added to hand
- **Total cards**: 25 (original) + 8 (kitty) = **33 cards**
- **Game enters kitty swap phase**

#### **2. Swap Phase**
- **Must select exactly 8 cards** to put back
- **Can choose any combination** of original + kitty cards
- **Strategic decision**: Balance hand optimization vs kitty scoring potential

#### **3. Scoring Rules**
- **Hidden during play**: Kitty cards not revealed
- **Critical endgame rule**: Only scored if attacking team wins FINAL trick
- **Multiplier system**: the final trick multiplies the kitty points by **2^(pairs + 1)**, where *pairs* is the number of pairs in that trick's leading combo:
  - **Singles (0 pairs)**: × 2
  - **One pair**: × 4
  - **Two pairs**: × 8
  - **Tractor of N pairs**: × 2^(N + 1)

#### **Kitty Bonus Examples**
- **Scenario**: Kitty contains 2 Kings + 1 Five = 25 points
- **Singles final win**: 25 × 2 = **+50 bonus points**
- **One-pair final win**: 25 × 4 = **+100 bonus points**
- **Two-pair final win**: 25 × 8 = **+200 bonus points** — a large swing

---

## Trump System

### **Trump Hierarchy** (Highest to Lowest)

#### **Complete Trump Order**
1. **Big Joker** - Always highest trump
2. **Small Joker** - Always second highest trump
3. **Trump Rank in Trump Suit** - (e.g., 2♠ when rank 2, Spades trump)
4. **Trump Rank in Off-Suits** - Equal strength, first played wins
5. **Trump Suit Cards** - A, K, Q, J, 10, 9, 8, 7, 6, 5, 4, 3 of trump suit

#### **Example: Rank 2, Spades Trump**
**BJ** > **SJ** > **2♠** > **2♥=2♣=2♦** > **A♠** > **K♠** > **Q♠** > **J♠** > **10♠** > **9♠** > **8♠** > **7♠** > **6♠** > **5♠** > **4♠** > **3♠**

#### **Special Tractor Formation Rule**
For **tractor formation only**, the highest cards follow a **consecutive ranking system**:
- **A♠** (1014) → **2♥/2♣/2♦** (1015) → **2♠** (1016) → **SJ** (1017) → **BJ** (1018)

This allows **consecutive tractor combinations**:
- ✅ **A♠-A♠ + 2♥-2♥** (Ace + off-suit trump rank)
- ✅ **2♥-2♥ + 2♠-2♠** (off-suit + trump suit rank)  
- ✅ **2♠-2♠ + SJ-SJ** (trump suit rank + Small Joker)
- ✅ **SJ-SJ + BJ-BJ** (Small Joker + Big Joker)

**Note**: This consecutive system applies **only to tractor detection**, not to general card strength comparisons.

### **Trump Properties**
- **All trump cards beat all non-trump cards**
- **Trump rank cards are trump regardless of suit**
- **Jokers are always trump regardless of declaration**
- **Equal strength rule**: Among equal trump rank off-suits, first played wins
- **No-Trump rounds**: When no trump suit is declared (e.g., Joker pair declaration), only the 4 jokers and 8 trump-rank cards (12 cards total) are trump. All four regular suits play as non-trump.

### **Non-Trump Cards**
- **Within suit ranking**: A > K > Q > J > 10 > 9 > 8 > 7 > 6 > 5 > 4 > 3
- **Cannot beat trump cards**
- **Cross-suit**: Different non-trump suits cannot beat each other

---

## Card Combinations

### **Singles**
- **Definition**: Any individual card
- **Rules**: Must follow suit if possible, trump beats non-trump
- **Usage**: Basic play, card disposal

### **Pairs**
- **Definition**: Two identical cards (same rank AND same suit)
- **Valid Examples**:
  - 8♥-8♥ (two 8 of Hearts)
  - Small Joker-Small Joker
  - Big Joker-Big Joker
- **Invalid Examples**:
  - 8♥-8♦ (different suits)
  - Small Joker + Big Joker (different joker types)

### **Tractors**
- **Definition**: Two or more consecutive pairs that can form valid tractors
- **Basic Same-Suit Tractors**:
  - 7♥7♥-8♥8♥ (two consecutive pairs, same suit)
  - 5♠5♠-6♠6♠-7♠7♠ (three consecutive pairs, same suit)
- **Advanced Tractor Types**:
  - **Joker Tractors**: Small Joker Pair + Big Joker Pair
  - **Trump Cross-Suit Tractors**: Trump suit rank pair + off-suit rank pair
  - **Rank-Skip Tractors**: Consecutive pairs with trump rank creating gaps
  - **Consecutive High-Card Tractors**: Ace + trump ranks + jokers (see Special Tractor Formation Rule above)

#### **Trump Cross-Suit Tractors**
- **Rule**: Trump suit rank pair can combine with off-suit rank pairs
- **Valid Examples** (when trump rank is 2, trump suit is Spades):
  - 2♠2♠-2♥2♥ (trump suit rank + off-suit rank)
  - 2♠2♠-2♣2♣ (trump suit rank + off-suit rank)
- **Invalid Examples**:
  - 2♥2♥-2♣2♣ (only off-suit rank pairs, no trump suit rank)

#### **Rank-Skip Tractors**
- **Rule**: When trump rank creates a gap, consecutive pairs can still form tractors
- **Valid Examples** (when trump rank is 7):
  - 6♠6♠-8♠8♠ (6-[7]-8, trump rank bridges the gap)
  - 5♥5♥-6♥6♥-8♥8♥ (5-6-[7]-8, trump rank creates valid bridge)
- **Invalid Examples**:
  - 6♠6♠-8♠8♠ (when trump rank is NOT 7, no valid bridge)

#### **Invalid Tractor Examples**:
  - 7♥7♥-8♦8♦ (different suits, not trump rank)
  - 7♥7♥-9♥9♥ (non-consecutive, no valid bridge)
  - 7♥7♥-8♥8♦ (mixed suit in second pair)

### **Combination Strength**
- **Trump combinations always beat non-trump** of same type
- **Higher combinations beat lower**: Tractors > Pairs > Singles
- **Within same type**: Higher cards beat lower cards

### **Multi-Combos**
- **Definition**: Multiple combos from the same suit played simultaneously
- **Leading Multi-Combos**: Available when each combo unbeatable OR all other players void in target non-trump suit
- **Following Multi-Combos**: Must match the lead's combination structure exactly
- **Trump Multi-Combos**: Can beat non-trump multi-combos regardless of strength

#### **🚨 CRITICAL Multi-Combo Rules**
- **All Other Three Players**: Multi-combo validation involves ALL OTHER THREE PLAYERS, not just opponents
- **Same Type Allowed**: Multiple combos of same type are valid (e.g., A♥ + K♥ + Q♥ = 3 singles)
- **Mixed Types Allowed**: Different combo types also valid (e.g., A♥A♥ + K♥ = pair + single)
- **Key Requirement**: Each component combo must be unbeatable by cards held by other players

#### **Multi-Combo Leading Rules**
**Available when each combo unbeatable OR all other three players are void in the target suit**

**Unbeatable Requirement**: Each individual combo within the multi-combo must be the strongest possible based on:
- All cards already played (visible to everyone)
- Player's own hand (excluding cards in own hand from "outside" competition)
- Only cards held by opponents can beat your combos

**Valid Leading Multi-Combo Examples**:
- **Q♠ + 9♠9♠ + 7♠7♠** (single + pair + pair from Spades)
- **A♠A♠ + K♠K♠ + J♠** (pair + pair + single from Spades)  
- **K♠K♠-Q♠Q♠ + 10♠ + 8♠** (tractor + singles from Spades)

**Unbeatable Analysis Example**:
```
Played Cards: A♠A♠K♠K♠Q♠J♠8♠
Your Hand: Q♠10♠9♠9♠7♠7♠
Analysis:
- Q♠ is biggest single (A♠K♠ played, J♠ played, you hold 10♠)
- 10♠ is NOT biggest (J♠ outside could beat it)  
- 9♠9♠ is unbeatable pair (A♠A♠K♠K♠ played, you hold 10♠)
- 7♠7♠ is unbeatable pair (you hold 8♠, so 8♠8♠ impossible outside)
Valid Multi-Combo: Q♠9♠9♠7♠7♠
```

**Tractor Unbeatable Rule**: If no bigger tractor exists outside your hand, the tractor is unbeatable even if individual pairs within it could be beaten by separate pairs.

#### **Multi-Combo Following Rules**
**Must match the leading multi-combo structure exactly**

**Step-by-Step Following Logic**:
1. **Has cards in led suit?** → Match types/length exactly, contribute best or dispose weakest based on teammate vs opponent strategy
2. **Void in led suit?** → **Trump opportunity!** Can beat non-trump multi-combo with trump cards that match the structure
3. **Trump vs Trump?** → Later trump players can beat earlier trump responses using trump comparison rules

**Combination Type Matching**:
- **Pairs Led**: Must follow with same number (or more) of pairs if available
- **Tractors Led**: Must follow with tractors if available, same number (or more) of pairs
- **Exact Total Length**: Must match the leading combo's total card count exactly

**Multi-Layer Trump Beating**:
- **Leading**: Always non-trump multi-combo (trump multi-combos cannot lead)
- **First Trump Response**: Can beat non-trump multi-combo with any trump structure match
- **Later Trump Responses**: Can beat earlier trump responses using trump vs trump comparison

**Following Multi-Combo Examples**:

**Basic Structure Matching**:
```
Lead: K♠K♠ + Q♠ + 8♠ (pair + singles, 4 cards total)
Scenario: A♠A♠, J♠, 10♠, and 9♠ already played, making this a valid unbeatable lead

Your Response Options:
✅ 7♠7♠ + 6♠ + 5♠ (pair + singles, 4 cards, same suit)
✅ 4♠4♠ + 3♠ + 2♠ (pair + singles, 4 cards, same suit)  
✅ 2♥2♥ + A♣ + K♦ (pair + singles, 4 cards, trump/other suits)
❌ 7♠7♠ + 6♠ (only 3 cards, wrong total length)
❌ 7♠ + 6♠ + 5♠ + 4♠ (4 singles, wrong combination types)
```

**Multi-Layer Trump Beating Scenario**:
```
Trump: 2♥ (Hearts trump)
Human leads: K♠K♠ + Q♠ + 8♠ (non-trump multi-combo, unbeatable in Spades)

Bot1 (opponent, void in Spades): 3♥3♥ + 4♥ + 5♥ (trump response, beats non-trump)
Bot2 (teammate, void in Spades): A♥A♥ + K♥ + Q♥ (higher trump response)
  → Comparison: A♥A♥ (highest pair) vs 3♥3♥ (Bot1's highest pair) → Bot2 wins

Bot3 (opponent, void in Spades): 🃏🃏 + Big Joker + Small Joker (joker response)
  → Comparison: 🃏🃏 (Big Joker pair) vs A♥A♥ (trump suit pair) → Bot3 wins final
```

#### **Trump Multi-Combo Rules**
**Trump multi-combos can beat non-trump multi-combos**

**Beating Requirements**:
- **Same combination structure**: Must match or exceed each combo type
- **Same total length**: Exact card count match required
- **Strength irrelevant**: Trump always beats non-trump regardless of ranks

**Trump vs Trump Multi-Combo Comparison**:
When trump multi-combo competes with trump multi-combo, compare by **highest combo type only**:
1. **Has tractors**: Compare the biggest tractor
2. **Has pairs (no tractors)**: Compare the biggest pair
3. **All singles**: Compare the biggest single

**Trump Multi-Combo Examples**:
```
Non-Trump Lead: K♠K♠ + Q♠ + 8♠ (Spades: pair + singles)
Trump Responses:
✅ 3♥3♥ + 2♦ + Small Joker (trump pair + singles, beats regardless of rank)
✅ 5♥5♥-4♥4♥ + Big Joker (trump tractor + single, exceeds requirements)
❌ 3♥3♥ + 2♦ (only 3 cards, wrong total length)
❌ A♥ + K♥ + Q♥ + J♥ (4 singles, wrong combination types)
```
#### **Multi-Combo Implementation & AI Integration**

* **Structure & Analysis** (`multiComboAnalysis.ts`): A play is a multi-combo when it contains more than one combo from a single suit. Analysis summarizes the structure (total length, pair count, and tractors) that following plays must match.
* **Leading Validation**: Checked in `playValidation.ts` (human plays) and proposed by `candidateLeadDetection.ts` (AI). A multi-combo lead is legal only when every component is unbeatable by the three other players' unseen cards, or all three other players are void in the suit.
* **Unbeatable Logic** (`isComboUnbeatable` in `multiComboValidation.ts`): A component is unbeatable when no stronger same-suit combo can exist in the unseen cards, derived from public played cards (`publicCardTracking.ts`) and the player's own hand.
* **Following Strategy** (`multiComboFollowingStrategy.ts`): Routes to `executeMultiComboFollowingAlgorithm` to match the led structure.
* **LLM Bypass**: On the optional LLM path, multi-combo following is short-circuited to `executeMultiComboFollowingAlgorithm` (logged as `llm_adaptive_shortcut_follow_multi_combo`) because the response is deterministic.

---

## Trick Play Rules

### **Basic Mechanics**
1. **Leader plays first**: Any valid combination
2. **Followers respond**: Must follow specific rules
3. **Highest wins**: Based on trump hierarchy and combination rules
4. **Winner leads next**: Trick winner leads subsequent trick

### **Leading Rules**
- **Can play any valid combination** from hand (singles, pairs, tractors, multi-combos)
- **Multi-combo leading**: Available when each combo unbeatable OR all other players void in target non-trump suit
- **Sets combination type** for all followers
- **Strategic choice**: Controls trick direction and information

### **General Following Rules**
1. **Follow suit if possible**: Must play same suit as led
2. **Match combination type**: Must match singles/pairs/tractors/multi-combos if able
3. **Multi-combo following**: Must match structure + exact total length
4. **Suit exhaustion rule**: If you run out of the led suit after your play, any combination is valid (even mixed suits)
5. **Trump when out of suit**: Can use trump if no cards of led suit
6. **Any suit last resort**: Play from other suits only when necessary

#### **🚨 CRITICAL: Suit Exhaustion Rule**
**If you will have NO cards of the led suit remaining after your play, you can play ANY cards to make up the required length.**

**Example:**
- Leading: A♥ K♥ Q♥ Q♥ (4 hearts required)
- Your hearts: J♥ 8♥ 6♥ (only 3 hearts total)
- **Valid play**: J♥ 8♥ 6♥ 4♦ (3 hearts + 1 diamond)
- **Result**: You have 0 hearts left - exhaustion rule applies

---

## Following Rules

### **Basic Following Priority**
When a card/combination is led, followers must:
1. **Follow suit + match type** (if possible)
2. **Follow suit + best available combination** (if exact match impossible)
3. **Use ALL remaining cards of led suit** (if insufficient for combination)
4. **Play trump cards** (if out of led suit entirely)
5. **Play any other suit** (if out of both led suit and trump)

### **Tractor Following Rules**
Complex priority system when tractor is led:

#### **Same Suit Response Priority**
1. **Tractors first**: Play tractor with same number of pairs
2. **Matching pairs**: Play same number of pairs (non-consecutive)
3. **All available pairs**: Use all pairs if insufficient for full response
4. **Fill with singles**: Complete response with singles from same suit
5. **Other suits**: Only when led suit completely exhausted

#### **🚨 CRITICAL: Trump Group Rules**
**ALL TRUMP CARDS ARE TREATED AS THE SAME SUIT when following trump leads:**

**Trump Group includes:**
- **Jokers**: Big Joker, Small Joker
- **Trump Rank Cards**: All cards of trump rank (e.g., all Kings when King is trump rank)
- **Trump Suit Cards**: All cards of trump suit (e.g., all Spades when Spades is trump suit)

**Key Rule**: When following trump tractors, ALL trump cards can form combinations together as if they were the same suit!

**Examples:**
- **Trump Rank K, Trump Suit ♠**: K♥-K♥ + 3♠-3♠ can form a 2-pair combination
- **Must use ALL trump pairs before ANY trump singles** (joker pairs + rank pairs + suit pairs)
- **Can mix**: BJ-BJ + 2♣-2♣ + 5♠-5♠ when following trump tractor

#### **Examples**

**Example 1: Hearts Tractor Response**
- **Led**: 9♥9♥-10♥10♥ (2 pairs)
- **Your Hearts**: J♥-J♥, Q♥-Q♥, K♥, A♥
- **Must play**: J♥-J♥ + Q♥-Q♥ (matching pairs)
- **Cannot play**: K♥ + A♥ + J♥ + Q♥ (breaks up pairs)

**Example 2: Insufficient Pairs**
- **Led**: 9♥9♥-10♥10♥ (2 pairs)
- **Your Hearts**: J♥-J♥, Q♥, K♥ (only 1 pair)
- **Must play**: J♥-J♥ + Q♥ + K♥ (all your Hearts)

**Example 3: Trump Tractor Response**
- **Led**: 3♠3♠-4♠4♠ (trump tractor, 2 pairs)
- **Your trump**: 2♥-2♥ + 5♠-5♠ (trump rank pair + trump suit pair)
- **Can play**: 2♥-2♥ + 5♠-5♠ (valid trump pairs response)

### **Cross-Suit Trump Victory**
**Special rule**: When completely out of led suit, can win with trump combination of same type:
- **Hearts tractor led**, you have no Hearts
- **Can win with trump tractor** of same size
- **Must match combination type** (singles/pairs/tractors)

---

## Scoring System

### **Point Collection**
Teams collect points from tricks they win:
- **5s**: 5 points each
- **10s**: 10 points each
- **Kings**: 10 points each
- **Running total** tracked throughout round

### **Round Advancement**
Based on attacking team's total points:

| **Points Collected (attacking team)** | **Result** |
|---------------------|------------|
| **120+ points** | Attacking team advances `floor((points − 80) / 40)` ranks and becomes defending (120–159 → +1, 160–199 → +2, 200 → +3) |
| **80-119 points** | No rank change; attacking team becomes defending |
| **40-79 points** | Defending team advances 1 rank |
| **1-39 points** | Defending team advances 2 ranks |
| **0 points (shutout)** | Defending team advances 3 ranks |

### **Team Role Changes**
- **80+ points**: Attacking team becomes defending team next round
- **<80 points**: Defending team remains defending team
- **Roles alternate** based on success/failure

### **Kitty Bonus Impact**
- **Can dramatically change outcomes**: 80 points → 180 points
- **Strategic importance**: Final trick becomes extremely valuable
- **Risk/reward**: Attacking team may sacrifice earlier tricks for final trick

---

## Victory Conditions

### **Game Victory**
- **Teams must successfully defend at Ace rank to win**
- **Rank progression**: 2→3→4→5→6→7→8→9→10→J→Q→K→**A**
- **Reaching Ace**: Teams advance to Ace and continue playing
- **Ace is final**: Cannot advance beyond Ace - it's the ultimate rank
- **Victory condition**: Successfully defend while at Ace rank (hold attackers under 80 points)
- **Multiple rounds required**: Typically 8-12 rounds
- **Average game time**: 30-45 minutes

### **Round Victory**
- **Attacking team**: Needs 80+ points to succeed
- **Defending team**: Needs to hold attackers under 80 points
- **Advancement varies** based on point margin

---

## Special Rules & Edge Cases

### **Equal Strength Trump Cards**
- **Trump rank off-suits have equal strength**
- **First played wins** among equal cards
- **Example**: 2♥ vs 2♣ (when Spades trump) - first played wins

### **Joker Pair Rules**
- **Small Jokers only pair with Small Jokers**
- **Big Jokers only pair with Big Jokers**
- **Never mix Small + Big** in a pair
- **Both types always trump** regardless of declared suit

### **Declaration Edge Cases**
- **Same player strengthening**: Must be same suit as original declaration
- **Override timing**: Can happen anytime during dealing
- **Final opportunity**: Human gets last chance even after dealing completes

### **Kitty Scoring Edge Cases**
- **Only attacking team benefits** from kitty bonus
- **Only if winning final trick** - defending team denial strategy
- **Multiplier based on final trick type** - not kitty contents

---

## Strategy Guidelines

### **Trump Declaration Strategy**
- **Suit length over high cards**: 7+ cards in suit recommended
- **Timing matters**: Peak window at 40-70% of dealing
- **Team coordination**: Consider teammate's likely holdings
- **Override potential**: Evaluate risk of being overridden

### **Kitty Management Strategy**
- **Hand optimization vs scoring potential**
- **Keep valuable combinations** (pairs, tractors)
- **Consider endgame scenarios** (final trick importance)
- **Balance point cards** in kitty vs hand

### **Trick Play Strategy**
- **Point collection focus**: Target 5s, 10s, Kings
- **Trump conservation**: Save high trump for critical moments
- **Team coordination**: Support teammate when winning
- **Endgame planning**: Final trick can change everything

### **Following Strategy**
- **Combination preservation**: Don't break pairs unnecessarily
- **Trump timing**: Use trump strategically, not wastefully
- **Information gathering**: Watch opponent plays for future planning
- **Defensive play**: Avoid giving points when opponent winning

---

## Index

### **By Game Phase**
- **Setup**: [Game Setup](#game-setup)
- **Dealing**: [Progressive Dealing](#progressive-dealing--trump-declaration)
- **Kitty**: [Kitty Management](#kitty-management)
- **Playing**: [Trick Play Rules](#trick-play-rules), [Following Rules](#following-rules)
- **Scoring**: [Scoring System](#scoring-system)

### **By Card Type**
- **Trump**: [Trump System](#trump-system), [Trump Declaration](#progressive-dealing--trump-declaration)
- **Combinations**: [Card Combinations](#card-combinations)
- **Points**: [Point Values](#point-values), [Scoring System](#scoring-system)

### **By Rule Type**
- **Basic Rules**: [Trick Play Rules](#trick-play-rules)
- **Complex Rules**: [Following Rules](#following-rules), [Tractor Following](#following-rules)
- **Special Cases**: [Special Rules & Edge Cases](#special-rules--edge-cases)

---

**Related Documentation:**
- **[AI System](ai_system.md)** - AI intelligence documentation
- **[AGENTS.md](../AGENTS.md)** - Development guidelines