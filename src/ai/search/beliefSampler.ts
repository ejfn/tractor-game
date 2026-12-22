import { isTrump } from "../../game/cardValue";
import { findPairsInCardList } from "../../game/publicCardTracking";
import { findAllTractors } from "../../game/tractorLogic";
import {
  Card,
  GameState,
  PlayableSuit,
  PlayerId,
  Suit,
  TrumpInfo,
} from "../../types";
import { AIPerception, PinnedCardInfo } from "../perception/types";

/**
 * Belief-consistent deal sampler operating strictly on `AIPerception`.
 *
 * Public-information contract:
 * - Never reads hidden opponent hands or hidden kitty contents.
 * - Includes an 8-card hidden kitty bucket whenever `!perception.isRoundStarter`.
 * - Honors certain pins, uncertain banker pins (banker hand OR hidden kitty),
 *   suit voids, trump voids, known minimum trumps, and pair/tractor voids.
 */

export interface SampledWorld {
  hands: Record<string, Card[]>;
  kittyCards: Card[];
}

interface SamplerSlot {
  id: string;
  playerId: PlayerId | null; // null represents hidden kitty
  targetSize: number;
  assigned: Card[];
  trumpCount: number;
  suitVoids: Set<PlayableSuit>;
  trumpVoid: boolean;
  pairVoidSuits: Set<PlayableSuit>;
  tractorVoidSuits: Set<PlayableSuit>;
  trumpPairVoid: boolean;
  trumpTractorVoid: boolean;
  knownMinTrumps: number;
}

const KITTY_SLOT_ID = "__kitty__";
const KITTY_SIZE = 8;

const PLAYABLE_SUITS: readonly PlayableSuit[] = [
  Suit.Spades,
  Suit.Hearts,
  Suit.Diamonds,
  Suit.Clubs,
];

function collectUnseenPool(perception: AIPerception): Card[] {
  const pool: Card[] = [...perception.unseenTrumps];
  for (const suit of PLAYABLE_SUITS) {
    if (suit === perception.trumpInfo.trumpSuit) continue;
    const suitCards = perception.unseenBySuit.get(suit);
    if (suitCards && suitCards.length > 0) {
      pool.push(...suitCards);
    }
  }
  return pool;
}

function isPlayableSuit(suit: Suit): suit is PlayableSuit {
  return (
    suit === Suit.Spades ||
    suit === Suit.Hearts ||
    suit === Suit.Diamonds ||
    suit === Suit.Clubs
  );
}

function canPlaceCardInSlot(
  card: Card,
  slot: SamplerSlot,
  trumpInfo: TrumpInfo,
): boolean {
  if (slot.assigned.length >= slot.targetSize) {
    return false;
  }
  if (slot.playerId === null) {
    return true; // Hidden kitty has no void constraints
  }
  if (isTrump(card, trumpInfo)) {
    return !slot.trumpVoid;
  }
  if (isPlayableSuit(card.suit)) {
    return !slot.suitVoids.has(card.suit);
  }
  return true;
}

function shuffleInPlace<T>(items: T[], rng: () => number): void {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = items[i];
    items[i] = items[j];
    items[j] = tmp;
  }
}

function countPairVoidViolations(
  slot: SamplerSlot,
  trumpInfo: TrumpInfo,
): number {
  if (slot.playerId === null) return 0;
  let violations = 0;

  if (slot.trumpPairVoid) {
    const trumps = slot.assigned.filter((c) => isTrump(c, trumpInfo));
    if (findPairsInCardList(trumps).length > 0) {
      violations++;
    }
  }
  if (slot.trumpTractorVoid) {
    const trumps = slot.assigned.filter((c) => isTrump(c, trumpInfo));
    if (findAllTractors(trumps, trumpInfo).length > 0) {
      violations++;
    }
  }

  for (const suit of slot.pairVoidSuits) {
    const suitCards = slot.assigned.filter(
      (c) => !isTrump(c, trumpInfo) && c.suit === suit,
    );
    if (findPairsInCardList(suitCards).length > 0) {
      violations++;
    }
  }

  for (const suit of slot.tractorVoidSuits) {
    const suitCards = slot.assigned.filter(
      (c) => !isTrump(c, trumpInfo) && c.suit === suit,
    );
    if (findAllTractors(suitCards, trumpInfo).length > 0) {
      violations++;
    }
  }

  return violations;
}

function slotHasSoftConstraints(slot: SamplerSlot): boolean {
  return (
    slot.playerId !== null &&
    (slot.knownMinTrumps > 0 ||
      slot.trumpPairVoid ||
      slot.trumpTractorVoid ||
      slot.pairVoidSuits.size > 0 ||
      slot.tractorVoidSuits.size > 0)
  );
}

function hasSoftViolations(
  slots: SamplerSlot[],
  trumpInfo: TrumpInfo,
): boolean {
  for (const slot of slots) {
    if (!slotHasSoftConstraints(slot)) continue;
    if (slot.trumpCount < slot.knownMinTrumps) {
      return true;
    }
    if (countPairVoidViolations(slot, trumpInfo) > 0) {
      return true;
    }
  }
  return false;
}

function totalSoftViolations(
  slots: SamplerSlot[],
  trumpInfo: TrumpInfo,
): number {
  let total = 0;
  for (const slot of slots) {
    if (!slotHasSoftConstraints(slot)) continue;
    if (slot.trumpCount < slot.knownMinTrumps) {
      total += slot.knownMinTrumps - slot.trumpCount;
    }
    total += countPairVoidViolations(slot, trumpInfo);
  }
  return total;
}

function assignCardToSlot(
  card: Card,
  slot: SamplerSlot,
  trumpInfo: TrumpInfo,
): void {
  slot.assigned.push(card);
  if (isTrump(card, trumpInfo)) {
    slot.trumpCount++;
  }
}

function trySwapRepair(
  slots: SamplerSlot[],
  pinnedCardIds: Set<string>,
  trumpInfo: TrumpInfo,
  rng: () => number,
  maxSwaps: number,
): boolean {
  let currentScore = totalSoftViolations(slots, trumpInfo);
  if (currentScore === 0) return true;

  for (let iter = 0; iter < maxSwaps && currentScore > 0; iter++) {
    const slotA = slots[Math.floor(rng() * slots.length)];
    const slotB = slots[Math.floor(rng() * slots.length)];
    if (
      slotA === slotB ||
      slotA.assigned.length === 0 ||
      slotB.assigned.length === 0
    ) {
      continue;
    }

    const idxA = Math.floor(rng() * slotA.assigned.length);
    const idxB = Math.floor(rng() * slotB.assigned.length);
    const cardA = slotA.assigned[idxA];
    const cardB = slotB.assigned[idxB];

    if (pinnedCardIds.has(cardA.id) || pinnedCardIds.has(cardB.id)) {
      continue;
    }

    const aIsTrump = isTrump(cardA, trumpInfo);
    const bIsTrump = isTrump(cardB, trumpInfo);

    // Check hard suit/trump void compatibility after swap
    if (slotB.playerId !== null) {
      if (aIsTrump && slotB.trumpVoid) continue;
      if (
        !aIsTrump &&
        isPlayableSuit(cardA.suit) &&
        slotB.suitVoids.has(cardA.suit)
      ) {
        continue;
      }
    }
    if (slotA.playerId !== null) {
      if (bIsTrump && slotA.trumpVoid) continue;
      if (
        !bIsTrump &&
        isPlayableSuit(cardB.suit) &&
        slotA.suitVoids.has(cardB.suit)
      ) {
        continue;
      }
    }

    // Apply trial swap
    slotA.assigned[idxA] = cardB;
    slotB.assigned[idxB] = cardA;
    if (aIsTrump !== bIsTrump) {
      slotA.trumpCount += bIsTrump ? 1 : -1;
      slotB.trumpCount += aIsTrump ? 1 : -1;
    }

    const nextScore = totalSoftViolations(slots, trumpInfo);
    if (nextScore <= currentScore) {
      currentScore = nextScore;
    } else {
      // Revert swap
      slotA.assigned[idxA] = cardA;
      slotB.assigned[idxB] = cardB;
      if (aIsTrump !== bIsTrump) {
        slotA.trumpCount += aIsTrump ? 1 : -1;
        slotB.trumpCount += bIsTrump ? 1 : -1;
      }
    }
  }

  return currentScore === 0;
}

function buildWorldFromSlots(
  slots: SamplerSlot[],
  perception: AIPerception,
  gameState: GameState,
): SampledWorld {
  const hands: Record<string, Card[]> = {};
  for (const player of gameState.players) {
    if (player.id === perception.observerId) {
      hands[player.id] = [...perception.observerHand];
    } else {
      const slot = slots.find((s) => s.playerId === player.id);
      hands[player.id] = slot ? [...slot.assigned] : [];
    }
  }

  const kittySlot = slots.find((s) => s.playerId === null);
  const kittyCards = perception.isRoundStarter
    ? [...perception.visibleKittyCards]
    : kittySlot
      ? [...kittySlot.assigned]
      : [];

  return { hands, kittyCards };
}

function createSlots(
  perception: AIPerception,
  gameState: GameState,
): SamplerSlot[] {
  const slots: SamplerSlot[] = [];
  for (const player of gameState.players) {
    if (player.id === perception.observerId) continue;
    const pp = perception.players[player.id];
    slots.push({
      id: player.id,
      playerId: player.id,
      targetSize: pp ? pp.publicHandLength : player.hand.length,
      assigned: [],
      trumpCount: 0,
      suitVoids: pp ? new Set(pp.suitVoids) : new Set(),
      trumpVoid: pp ? pp.trumpVoid : false,
      pairVoidSuits: pp ? new Set(pp.pairVoidSuits) : new Set(),
      tractorVoidSuits: pp ? new Set(pp.tractorVoidSuits) : new Set(),
      trumpPairVoid: pp ? pp.trumpPairVoid : false,
      trumpTractorVoid: pp ? pp.trumpTractorVoid : false,
      knownMinTrumps: pp ? pp.knownMinTrumps : 0,
    });
  }

  if (!perception.isRoundStarter) {
    slots.push({
      id: KITTY_SLOT_ID,
      playerId: null,
      targetSize: KITTY_SIZE,
      assigned: [],
      trumpCount: 0,
      suitVoids: new Set(),
      trumpVoid: false,
      pairVoidSuits: new Set(),
      tractorVoidSuits: new Set(),
      trumpPairVoid: false,
      trumpTractorVoid: false,
      knownMinTrumps: 0,
    });
  }

  return slots;
}

function collectPinnedCards(perception: AIPerception): PinnedCardInfo[] {
  const seen = new Set<string>();
  const pins: PinnedCardInfo[] = [];
  for (const pp of Object.values(perception.players)) {
    if (pp.playerId === perception.observerId) continue;
    for (const pin of pp.pinnedCards) {
      if (seen.has(pin.card.id)) continue;
      seen.add(pin.card.id);
      pins.push(pin);
    }
  }
  return pins;
}

/**
 * Sample a single deal consistent with `perception`.
 *
 * Returns `null` if no hard-constraint-consistent assignment is found within `maxAttempts`.
 */
export function sampleBeliefWorld(
  perception: AIPerception,
  gameState: GameState,
  rng: () => number,
  maxAttempts = 12,
): SampledWorld | null {
  const trumpInfo = perception.trumpInfo;
  const basePool = collectUnseenPool(perception);
  const pins = collectPinnedCards(perception);
  const poolById = new Map<string, Card>();
  for (const card of basePool) {
    poolById.set(card.id, card);
  }

  let bestHardValidWorld: SampledWorld | null = null;
  let bestSoftPenalty = Number.POSITIVE_INFINITY;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const slots = createSlots(perception, gameState);
    const slotByPlayer = new Map<PlayerId, SamplerSlot>();
    let kittySlot: SamplerSlot | null = null;
    for (const slot of slots) {
      if (slot.playerId === null) {
        kittySlot = slot;
      } else {
        slotByPlayer.set(slot.playerId, slot);
      }
    }

    const assignedCardIds = new Set<string>();
    const lockedPinIds = new Set<string>();
    let failed = false;

    // 1. Place certain pins strictly into their known owner's hand
    for (const pin of pins) {
      if (!pin.isCertain) continue;
      const card = poolById.get(pin.card.id);
      if (!card || assignedCardIds.has(card.id)) continue;
      const targetSlot = slotByPlayer.get(pin.ownerId);
      if (!targetSlot || !canPlaceCardInSlot(card, targetSlot, trumpInfo)) {
        failed = true;
        break;
      }
      assignCardToSlot(card, targetSlot, trumpInfo);
      assignedCardIds.add(card.id);
      lockedPinIds.add(card.id);
    }
    if (failed) continue;

    // 2. Place uncertain banker pins into either the banker's hand or hidden kitty
    for (const pin of pins) {
      if (pin.isCertain) continue;
      const card = poolById.get(pin.card.id);
      if (!card || assignedCardIds.has(card.id)) continue;
      const ownerSlot = slotByPlayer.get(pin.ownerId);
      const canOwner =
        ownerSlot !== undefined &&
        canPlaceCardInSlot(card, ownerSlot, trumpInfo);
      const canKitty =
        kittySlot !== null && canPlaceCardInSlot(card, kittySlot, trumpInfo);

      if (!canOwner && !canKitty) {
        failed = true;
        break;
      }
      let chosen: SamplerSlot;
      if (canOwner && canKitty && ownerSlot && kittySlot) {
        // Banker typically keeps declared cards/trumps; allow small chance buried in kitty
        chosen = rng() < 0.85 ? ownerSlot : kittySlot;
      } else if (canOwner && ownerSlot) {
        chosen = ownerSlot;
      } else if (kittySlot) {
        chosen = kittySlot;
      } else {
        failed = true;
        break;
      }
      assignCardToSlot(card, chosen, trumpInfo);
      assignedCardIds.add(card.id);
      // Allow banker uncertain pins to stay locked during pair-void swap repair
      lockedPinIds.add(card.id);
    }
    if (failed) continue;

    // 3. Assign remaining unseen cards (most-constrained cards first — MRV)
    const remaining = basePool.filter((c) => !assignedCardIds.has(c.id));
    shuffleInPlace(remaining, rng);

    // Precompute eligible slot count for sorting (fewest legal targets first)
    const cardFreedom = remaining.map((card) => {
      let eligible = 0;
      for (const slot of slots) {
        if (canPlaceCardInSlot(card, slot, trumpInfo)) eligible++;
      }
      return { card, eligible };
    });
    cardFreedom.sort((a, b) => a.eligible - b.eligible);

    for (const { card } of cardFreedom) {
      const eligibleSlots: SamplerSlot[] = [];
      for (const slot of slots) {
        if (canPlaceCardInSlot(card, slot, trumpInfo)) {
          eligibleSlots.push(slot);
        }
      }
      if (eligibleSlots.length === 0) {
        failed = true;
        break;
      }
      // Pick uniformly at random among eligible slots with capacity
      const chosenSlot =
        eligibleSlots[Math.floor(rng() * eligibleSlots.length)];
      assignCardToSlot(card, chosenSlot, trumpInfo);
    }
    if (failed) continue;

    // 4. Verify exact slot sizes
    if (!slots.every((s) => s.assigned.length === s.targetSize)) {
      continue;
    }

    // 5. Repair soft constraints (knownMinTrumps, pair/tractor voids)
    if (hasSoftViolations(slots, trumpInfo)) {
      trySwapRepair(slots, lockedPinIds, trumpInfo, rng, 16);
    }

    const penalty = totalSoftViolations(slots, trumpInfo);
    const candidateWorld = buildWorldFromSlots(slots, perception, gameState);
    if (penalty === 0) {
      return candidateWorld;
    }
    if (penalty < bestSoftPenalty) {
      bestSoftPenalty = penalty;
      bestHardValidWorld = candidateWorld;
    }
  }

  return bestHardValidWorld;
}

export interface WorldVerifyOptions {
  checkPairTractorVoids?: boolean;
}

export interface WorldVerifyResult {
  valid: boolean;
  reason?: string;
}

/**
 * Verify a sampled world honors 108-card conservation, exact seat sizes,
 * hard suit/trump voids, certain pins, and optional pair/tractor voids.
 */
export function verifySampledWorld(
  world: SampledWorld,
  perception: AIPerception,
  options: WorldVerifyOptions = {},
): WorldVerifyResult {
  const trumpInfo = perception.trumpInfo;
  const seenCardIds = new Set<string>(perception.playedCardIds);

  for (const id of perception.playedCardIds) {
    if (world.kittyCards.some((c) => c.id === id)) {
      return { valid: false, reason: "kitty_contains_played_card" };
    }
  }

  // Verify observer hand matches exactly
  const observerCards = world.hands[perception.observerId];
  if (
    !observerCards ||
    observerCards.length !== perception.observerHand.length
  ) {
    return { valid: false, reason: "observer_hand_size_mismatch" };
  }
  for (const card of observerCards) {
    if (seenCardIds.has(card.id)) {
      return { valid: false, reason: "duplicate_card_id_observer" };
    }
    seenCardIds.add(card.id);
  }

  // Verify kitty size and uniqueness
  if (world.kittyCards.length !== KITTY_SIZE) {
    return { valid: false, reason: "invalid_kitty_size" };
  }
  for (const card of world.kittyCards) {
    if (seenCardIds.has(card.id)) {
      return { valid: false, reason: "duplicate_card_id_kitty" };
    }
    seenCardIds.add(card.id);
  }

  // Verify every other player's hand size, voids, and pins
  for (const pp of Object.values(perception.players)) {
    if (pp.playerId === perception.observerId) continue;
    const hand = world.hands[pp.playerId];
    if (!hand || hand.length !== pp.publicHandLength) {
      return { valid: false, reason: `hand_size_mismatch_${pp.playerId}` };
    }
    const handIdSet = new Set<string>();
    for (const card of hand) {
      if (seenCardIds.has(card.id)) {
        return { valid: false, reason: `duplicate_card_id_${pp.playerId}` };
      }
      seenCardIds.add(card.id);
      handIdSet.add(card.id);

      if (isTrump(card, trumpInfo)) {
        if (pp.trumpVoid) {
          return { valid: false, reason: `trump_void_violated_${pp.playerId}` };
        }
      } else if (isPlayableSuit(card.suit) && pp.suitVoids.has(card.suit)) {
        return {
          valid: false,
          reason: `suit_void_violated_${pp.playerId}_${card.suit}`,
        };
      }
    }

    // Check certain pins belong to this player
    for (const pin of pp.pinnedCards) {
      if (pin.isCertain && !handIdSet.has(pin.card.id)) {
        return { valid: false, reason: `certain_pin_missing_${pp.playerId}` };
      }
      if (!pin.isCertain) {
        const inKitty = world.kittyCards.some((c) => c.id === pin.card.id);
        if (!handIdSet.has(pin.card.id) && !inKitty) {
          return {
            valid: false,
            reason: `uncertain_pin_missing_${pp.playerId}`,
          };
        }
      }
    }

    if (options.checkPairTractorVoids) {
      if (pp.trumpPairVoid) {
        const trumps = hand.filter((c) => isTrump(c, trumpInfo));
        if (findPairsInCardList(trumps).length > 0) {
          return {
            valid: false,
            reason: `trump_pair_void_violated_${pp.playerId}`,
          };
        }
      }
      if (pp.trumpTractorVoid) {
        const trumps = hand.filter((c) => isTrump(c, trumpInfo));
        if (findAllTractors(trumps, trumpInfo).length > 0) {
          return {
            valid: false,
            reason: `trump_tractor_void_violated_${pp.playerId}`,
          };
        }
      }
      for (const suit of pp.pairVoidSuits) {
        const suitCards = hand.filter(
          (c) => !isTrump(c, trumpInfo) && c.suit === suit,
        );
        if (findPairsInCardList(suitCards).length > 0) {
          return {
            valid: false,
            reason: `pair_void_violated_${pp.playerId}_${suit}`,
          };
        }
      }
      for (const suit of pp.tractorVoidSuits) {
        const suitCards = hand.filter(
          (c) => !isTrump(c, trumpInfo) && c.suit === suit,
        );
        if (findAllTractors(suitCards, trumpInfo).length > 0) {
          return {
            valid: false,
            reason: `tractor_void_violated_${pp.playerId}_${suit}`,
          };
        }
      }
    }
  }

  if (seenCardIds.size !== 108) {
    return { valid: false, reason: `card_count_${seenCardIds.size}` };
  }

  return { valid: true };
}
