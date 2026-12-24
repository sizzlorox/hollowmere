/**
 * Agent knowledge: what a villager knows, and how they learned it.
 *
 * Implements the "no telepathy" rule from the design brief: an agent knows
 * only what they have seen, been told, or what is posted at the town board.
 * Information spreads through gossip at gathering places and homes — there is
 * no shared global mind.
 *
 * Every fact carries a source ('seen' | 'told' | 'town-board') so the scorer
 * can weight information by reliability, and every entry is stamped with the
 * tick it was learned so knowledge can age or be forgotten.
 *
 * Deterministic: pure functions of inputs, no Math.random, no Date.now.
 */

export type KnowledgeSource = 'seen' | 'told' | 'town-board';

export interface KnowledgeEntry {
  readonly value: unknown;
  readonly source: KnowledgeSource;
  /** Game tick at which this fact was learned. */
  readonly learnedAt: number;
}

export class KnowledgeComponent {
  /** fact key -> { value, source, learnedAt }. String-keyed static table. */
  readonly knownFacts: Record<string, KnowledgeEntry> = {};
  /** Last tick this component's gossip was refreshed (for staggered gossip). */
  lastGossipTick = 0;
}

export function createKnowledge(): KnowledgeComponent {
  return new KnowledgeComponent();
}

/** Learn a fact through direct observation. */
export function observe(
  knowledge: KnowledgeComponent,
  fact: string,
  value: unknown,
  tick: number,
): void {
  knowledge.knownFacts[fact] = { value, source: 'seen', learnedAt: tick };
}

/** Learn a fact from another agent or the town board. */
export function tell(
  knowledge: KnowledgeComponent,
  fact: string,
  value: unknown,
  source: 'told' | 'town-board',
  tick: number,
): void {
  knowledge.knownFacts[fact] = { value, source, learnedAt: tick };
}

/** Read a fact the agent knows. Returns undefined when the agent has no
 * knowledge of the fact — never telepathy into another agent's mind. */
export function know(
  knowledge: KnowledgeComponent,
  fact: string,
): KnowledgeEntry | undefined {
  return knowledge.knownFacts[fact];
}

/** Merge gossip from a gathering place: another agent's known facts become
 * 'told' facts for this agent, but only facts the other agent actually knows. */
export function gossipFrom(
  knowledge: KnowledgeComponent,
  other: KnowledgeComponent,
  tick: number,
): void {
  // for...in, not Object.entries: company gossips every game minute.
  for (const fact in other.knownFacts) {
    // Gossip degrades reliability: even a directly observed fact becomes
    // 'told' when passed through gossip.
    knowledge.knownFacts[fact] = {
      value: other.knownFacts[fact].value,
      source: 'told',
      learnedAt: tick,
    };
  }
  knowledge.lastGossipTick = tick;
}
