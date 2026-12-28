/**
 * A villager's key memories for the inspector, newest first: the wedding, the
 * birth of each child, the death of kin and friends, the disasters they lived
 * through, the buildings they helped finish, and their latest festival or
 * gathering.
 *
 * Most are read from durable state at the moment of asking (genealogy births
 * and deaths, the disaster logs, the marriage log), so a loaded game remembers
 * them too. Finished buildings have no dated record in the sim, so a
 * WorkerSystem notes, once a game day, which sites became active and who was
 * building them; like the marriage log, that list goes into the save file.
 */
import type { Entity, World } from '../sim/ecs.js';
import type { VillagerRecord } from '../sim/genealogy.js';
import { Villager } from '../sim/villager.js';
import { MoodComponent, RelationshipsComponent, relationshipKind } from '../sim/skills-social.js';
import { TICKS_PER_DAY } from '../sim/config.js';
import { registerSystem } from './lifecycle.js';
import { townEvents } from './town-events.js';
import { ww } from './state.js';

export interface Memory {
  readonly tick: number;
  readonly text: string;
}

/** How a villager remembers each kind of disaster. */
const DISASTER_MEMORY: Readonly<Record<string, string>> = {
  storm: 'Weathered the storm',
  famine: 'Went hungry in the famine',
  fire: 'Saw the fire',
  flood: 'Saw the river flood',
  cold: 'Shivered through the cold snap',
  disease: 'Lived through the sickness',
  wolf: 'Heard of the wolf attack',
  blight: 'Saw the crops blighted',
  livestock: 'Saw the herd sicken',
  accident: 'Saw a work accident',
};

const MOOD_MEMORY: Readonly<Record<string, string>> = {
  festival: 'Enjoyed the festival',
  gathering: 'Gathered with the neighbours',
  tavern: 'Drank with neighbours at the tavern',
};

/** States of a site still being built. */
const UNFINISHED: ReadonlySet<string> = new Set(['planned', 'cleared', 'materials delivered', 'under construction']);

// ---- finished buildings, noted once a game day ------------------------------

/** Genealogy id -> buildings that villager helped finish. */
const finished = new Map<number, Memory[]>();
/** Unfinished site entity -> genealogy ids building it at the last check. */
let builders = new Map<Entity, number[]>();
let lastSettlement: unknown = null;
let lastTick = -1;

function sitesNow(): Array<{ entity: Entity; typeId: string; state: string }> {
  return (ww.settlement?.getBuildingSites() ?? []).filter((s) => s.typeId !== 'field');
}

/** Genealogy ids of the living villagers whose workplace is each site. */
function crewsNow(): Map<Entity, number[]> {
  const out = new Map<Entity, number[]>();
  if (!ww.settlement) return out;
  const { world, genealogyOf } = ww.settlement.agentView();
  for (const [e, v] of world.query(Villager)) {
    if (v.dead || v.workplace === null) continue;
    const gid = genealogyOf(e);
    if (gid === null) continue;
    const crew = out.get(v.workplace);
    if (crew) crew.push(gid);
    else out.set(v.workplace, [gid]);
  }
  return out;
}

function snapshotBuilders(crews: Map<Entity, number[]>): void {
  builders = new Map();
  for (const s of sitesNow()) {
    if (UNFINISHED.has(s.state)) builders.set(s.entity, crews.get(s.entity) ?? []);
  }
}

function resync(): void {
  finished.clear();
  snapshotBuilders(crewsNow());
}

/** Every site unfinished at the last check and active now was finished today
 *  by whoever was building it then or works it now. */
function noteFinished(tick: number): void {
  const crews = crewsNow();
  for (const s of sitesNow()) {
    if (s.state !== 'active' || !builders.has(s.entity)) continue;
    const who = new Set([...builders.get(s.entity)!, ...(crews.get(s.entity) ?? [])]);
    for (const gid of who) {
      const list = finished.get(gid) ?? [];
      list.push({ tick, text: `Helped finish the ${s.typeId}` });
      finished.set(gid, list);
    }
  }
  snapshotBuilders(crews);
}

registerSystem({
  name: 'villager-memories',
  onInit(ctx): void {
    resync();
    lastSettlement = ww.settlement;
    lastTick = ctx.tick;
  },
  onDay(ctx): void {
    // A load swaps the world without onInit (see town-events.ts).
    if (ww.settlement !== lastSettlement || ctx.tick < lastTick || ctx.tick - lastTick > 2 * TICKS_PER_DAY) {
      resync();
      lastSettlement = ww.settlement;
    }
    lastTick = ctx.tick;
    noteFinished(ctx.tick);
  },
  onSave(): SavedMemories {
    return {
      finished: [...finished].map(([id, list]) => [id, list.map((m) => ({ ...m }))]),
      builders: [...builders].map(([site, crew]) => [site, [...crew]]),
    };
  },
  onLoad(saved): void {
    const kept = saved === undefined ? null : readMemories(saved);
    resync();
    lastSettlement = ww.settlement;
    lastTick = ww.settlement?.getTickCount() ?? -1;
    if (!kept) return;
    for (const [id, list] of kept.finished) finished.set(id, list);
    builders = new Map(kept.builders);
  },
});

interface SavedMemories {
  /** Genealogy id -> buildings that villager helped finish. */
  finished: Array<[number, Memory[]]>;
  /** Unfinished site entity -> its builders' genealogy ids, last midnight. */
  builders: Array<[Entity, number[]]>;
}

function readMemories(saved: unknown): SavedMemories {
  const { finished: done, builders: crews } = (saved ?? {}) as Partial<SavedMemories>;
  const lists = (v: unknown, item: (x: unknown) => boolean): boolean =>
    Array.isArray(v) &&
    v.every((e) => Array.isArray(e) && Number.isInteger(e[0]) && Array.isArray(e[1]) && e[1].every(item));
  const isMemory = (m: unknown): boolean =>
    typeof m === 'object' &&
    m !== null &&
    Number.isFinite((m as Memory).tick) &&
    typeof (m as Memory).text === 'string';
  if (!lists(done, isMemory) || !lists(crews, Number.isInteger)) {
    throw new RangeError('load: the finished-building memories are malformed');
  }
  return { finished: done!, builders: crews! };
}

// ---- reading one villager's memories ----------------------------------------

/** Every disaster on record, natural and debug-triggered, oldest first. */
function disasters(): Array<{ type: string; tick: number }> {
  const natural = (ww.settlement?.getDisasterEvents() ?? []).map((d) => ({ type: d.type as string, tick: d.tick }));
  const debug = ww.disasterEventLog.map((d) => ({ type: d.type as string, tick: d.tick }));
  return [...natural, ...debug].sort((a, b) => a.tick - b.tick);
}

/** Living or dead record by genealogy id. */
function rec(records: ReadonlyArray<VillagerRecord>, id: number | null): VillagerRecord | null {
  return id === null ? null : (records[id] ?? null);
}

/** Kin of a villager, by how they are related. */
export function kinOf(
  records: ReadonlyArray<VillagerRecord>,
  me: VillagerRecord,
): Array<{ tie: 'spouse' | 'parent' | 'child' | 'sibling'; record: VillagerRecord }> {
  const out: Array<{ tie: 'spouse' | 'parent' | 'child' | 'sibling'; record: VillagerRecord }> = [];
  const spouse = rec(records, me.spouse);
  if (spouse) out.push({ tie: 'spouse', record: spouse });
  for (const p of [me.mother, me.father]) {
    const r = rec(records, p);
    if (r) out.push({ tie: 'parent', record: r });
  }
  for (const c of me.children) {
    const r = rec(records, c);
    if (r) out.push({ tie: 'child', record: r });
  }
  const siblings = new Set<number>();
  for (const p of [me.mother, me.father]) {
    for (const c of rec(records, p)?.children ?? []) if (c !== me.id) siblings.add(c);
  }
  for (const s of [...siblings].sort((a, b) => a - b)) {
    const r = rec(records, s);
    if (r) out.push({ tie: 'sibling', record: r });
  }
  return out;
}

/** One villager's key memories, newest first. */
export function memoriesOf(
  world: World,
  entity: Entity,
  me: VillagerRecord,
  records: ReadonlyArray<VillagerRecord>,
  genealogyOf: (e: Entity) => number | null,
): Memory[] {
  const out: Memory[] = [];
  // In town since birth, or since arriving (a founder or migrant's bornTick
  // is the tick they arrived).
  const since = Math.max(0, me.bornTick);

  const spouse = rec(records, me.spouse);
  if (spouse) {
    const wedding = townEvents().find((e) => e.kind === 'marriage' && (e.subject === me.id || e.subject === spouse.id));
    out.push(
      wedding
        ? { tick: wedding.tick, text: `Wed ${spouse.name}` }
        : { tick: Math.max(since, spouse.bornTick), text: `Married to ${spouse.name}` },
    );
  }
  for (const k of kinOf(records, me)) {
    const r = k.record;
    if (k.tie === 'child') {
      out.push({ tick: r.bornTick, text: `Welcomed a ${r.sex === 'female' ? 'daughter' : 'son'}, ${r.name}` });
    }
    if (r.dead && r.deathTick !== null && r.deathTick !== undefined && r.deathTick >= since) {
      out.push({ tick: r.deathTick, text: `Mourned ${k.tie} ${r.name}` });
    }
  }

  // Friends who died.
  const kin = new Set(kinOf(records, me).map((k) => k.record.id));
  const rel = world.getComponent(entity, RelationshipsComponent);
  for (const [other, affinity] of Object.entries(rel?.affinity ?? {})) {
    if (relationshipKind(affinity, null) !== 'friend') continue;
    const r = rec(records, genealogyOf(Number(other)));
    if (!r || kin.has(r.id) || !r.dead || r.deathTick === null || r.deathTick === undefined) continue;
    out.push({ tick: r.deathTick, text: `Mourned friend ${r.name}` });
  }

  // The latest disaster of each kind lived through: storms come most months,
  // and a list of them would bury the wedding and the births.
  const lastDisaster = new Map<string, number>();
  for (const d of disasters()) {
    if (DISASTER_MEMORY[d.type] && d.tick >= since) lastDisaster.set(d.type, d.tick);
  }
  for (const [type, tick] of lastDisaster) out.push({ tick, text: DISASTER_MEMORY[type]! });

  out.push(...(finished.get(me.id) ?? []));

  // The latest festival and gathering, not every one.
  const mood = world.getComponent(entity, MoodComponent);
  const latest = new Map<string, number>();
  for (const e of mood?.events ?? []) {
    if (MOOD_MEMORY[e.kind] && e.intensity > 0) latest.set(e.kind, Math.max(latest.get(e.kind) ?? -1, e.tick));
  }
  for (const [kind, tick] of latest) out.push({ tick, text: MOOD_MEMORY[kind]! });

  return out.sort((a, b) => b.tick - a.tick);
}
