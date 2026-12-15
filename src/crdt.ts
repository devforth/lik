/*
 * ScoreboardCRDT — PN-counter CRDT per-category, per-participant with LWW for name/vis
 * - addScore(categoryKey, participantId, delta)
 * - renameCategory(categoryKey, newName)
 * - setVisibility(categoryKey, vis)
 * - getState(): EndingState
 * - merge(otherState): returns merged EndingState
 *
 * Category structure:
 * { id: shortId(), name: string, state: { P: PNMap, N: PNMap }, vis: 1|0, order: number, nameTs: number, visTs: number, orderTs: number }
 * P/N map keys:
 * - "<participantId>:<editor>": taps by one editor (first 8 hex chars of their pubkey); only that editor's device increments it
 * - "<participantId>": the total, which is all that the UI and app versions before per-editor counters read
 * The legacy part of a participant is total minus the sum of its editor counts: in a snapshot from an old version it is the whole total.
 * Merge rule:
 * - For P/N maps: editor counts by max, legacy parts by max, then total = legacy part + sum of editor counts
 * - For name/vis/order: last-writer-wins by timestamp (createdAtUTC); ties resolved by lex id
 */

import { nowUtc } from '@/time-sync'
import shortId from '@/lib/utils'

export type ParticipantId = string
export type ScoreDelta = -1 | 1

export type PNMap = Record<string, number>

const EDITOR_SEP = ':'
const isEditorKey = (key: string) => key.includes(EDITOR_SEP)
const participantOf = (key: string) => key.split(EDITOR_SEP)[0]

function legacyParts(map: PNMap): PNMap {
  const out: PNMap = {}
  for (const [key, n] of Object.entries(map)) {
    const pid = participantOf(key)
    out[pid] = (out[pid] || 0) + (isEditorKey(key) ? -n : n)
  }
  return out
}

function mergeCounts(into: PNMap, other: PNMap) {
  const legacy = legacyParts(into)
  for (const [pid, n] of Object.entries(legacyParts(other))) legacy[pid] = Math.max(legacy[pid] ?? n, n)
  for (const [key, n] of Object.entries(other)) if (isEditorKey(key) && n > (into[key] || 0)) into[key] = n
  Object.assign(into, legacy)
  for (const [key, n] of Object.entries(into)) if (isEditorKey(key)) into[participantOf(key)] += n
}

export interface CategoryPN {
  id: string
  name: string
  state: { P: PNMap; N: PNMap }
  vis: 0 | 1
  order: number
  nameTs: number // last update ms for name
  visTs: number // last update ms for vis
  orderTs: number // last update ms for order
}

export type LogEntry = [string, string, number, string, string, string | null]

export interface EndingState {
  categories: Record<string, CategoryPN> // key is category key (string)
  // events log: [eventId, pubkey, tsSec, categoryId, action, participantId|null][]
  events?: LogEntry[]
}

export class ScoreboardCRDT {
  private editor: string
  private state: EndingState

  constructor(actorPubkey: string, initial?: Partial<EndingState>) {
    this.editor = actorPubkey.slice(0, 8)
    this.state = { categories: {}, events: [], ...(initial || {}) }
  }

  getState(): EndingState {
    return deepClone(this.state)
  }

  /** Ensure category exists (does not auto-create name; default empty). */
  private ensureCategory(key: string): CategoryPN {
    let c = this.state.categories[key]
    if (!c) {
      c = {
        id: shortId(),
        name: '',
        state: { P: {}, N: {} },
        vis: 1,
        order: 0,
        nameTs: 0,
        visTs: 0,
        orderTs: 0,
      }
      this.state.categories[key] = c
    }
    return c
  }

  /** Add +1/-1 for participant in category: this editor's count and the total both grow by one. */
  addScore(categoryKey: string, participantId: ParticipantId, delta: ScoreDelta): EndingState {
    if (delta !== 1 && delta !== -1) throw new Error('delta must be ±1')
    const c = this.ensureCategory(categoryKey)
    const map = delta === 1 ? c.state.P : c.state.N
    const key = participantId + EDITOR_SEP + this.editor
    map[key] = (map[key] || 0) + 1
    map[participantId] = (map[participantId] || 0) + 1
    return this.getState()
  }

  /** Remove all counters for a participant across all categories (irreversible). */
  removeParticipant(participantId: ParticipantId): EndingState {
    for (const c of Object.values(this.state.categories)) {
      if (!c || !c.state) continue
      for (const map of [c.state.P, c.state.N]) {
        for (const key of Object.keys(map)) if (participantOf(key) === participantId) delete map[key]
      }
    }
    return this.getState()
  }

  /** Rename category with LWW by nowUtc. */
  renameCategory(categoryKey: string, newName: string): EndingState {
    const c = this.ensureCategory(categoryKey)
    const ts = nowUtc()
    if (ts > c.nameTs) {
      c.name = String(newName || '')
      c.nameTs = ts
    }
    return this.getState()
  }

  /** Set visibility with LWW by nowUtc (1/0). */
  setVisibility(categoryKey: string, vis: 0 | 1): EndingState {
    const c = this.ensureCategory(categoryKey)
    const ts = nowUtc()
    if (ts > c.visTs) {
      c.vis = vis
      c.visTs = ts
    }
    return this.getState()
  }

  /** Set ordering index with LWW by nowUtc (number). */
  setOrder(categoryKey: string, order: number): EndingState {
    const c = this.ensureCategory(categoryKey)
    const ts = nowUtc()
    if (ts > c.orderTs) {
      c.order = Number.isFinite(order as any) ? Number(order) : 0
      c.orderTs = ts
    }
    return this.getState()
  }

  /** Remove a category entirely (hard delete). We model deletion by setting visibility to 0 and clearing its counters & name. */
  removeCategory(categoryKey: string): EndingState {
    const c = this.ensureCategory(categoryKey)
    const ts = nowUtc()
    // Mark invisible (LWW) and blank name so peers can GC from UI; keep id for tie-breakers.
    if (ts > c.visTs) { c.vis = 0; c.visTs = ts }
    if (ts > c.nameTs) { c.name = ''; c.nameTs = ts }
    // Optionally zero out order so it sinks.
    if (ts > c.orderTs) { c.order = 0; c.orderTs = ts }
    // Clear counters
    c.state.P = {}
    c.state.N = {}
    return this.getState()
  }

  /** Merge another EndingState into this, returning ending state. */
  merge(other: EndingState): EndingState {
    if (!other || typeof other !== 'object') return this.getState()
    for (const [key, oc] of Object.entries(other.categories || {})) {
      const c = this.ensureCategory(key)
      // id: keep existing if present, else take other
      if (!c.id) c.id = oc.id || shortId()
      mergeCounts(c.state.P, oc.state?.P || {})
      mergeCounts(c.state.N, oc.state?.N || {})
      // vis LWW
      const oVisTs = Number(oc.visTs || 0)
      if (oVisTs > c.visTs || (oVisTs === c.visTs && (oc.id || key) < (c.id || key))) {
        c.vis = oc.vis as any === 1 ? 1 : 0
        c.visTs = oVisTs
      }
      // name LWW
      const oNameTs = Number(oc.nameTs || 0)
      if (oNameTs > c.nameTs || (oNameTs === c.nameTs && (oc.id || key) < (c.id || key))) {
        c.name = String(oc.name || '')
        c.nameTs = oNameTs
      }
      // order LWW
      const oOrderTs = Number(oc.orderTs || 0)
      if (oOrderTs > c.orderTs || (oOrderTs === c.orderTs && (oc.id || key) < (c.id || key))) {
        c.order = Number(oc.order ?? 0)
        c.orderTs = oOrderTs
      }
    }
    // Merge events: union by eventId, cap to last 100 by ts then id
    try {
      const cur = Array.isArray(this.state.events) ? this.state.events.slice() : []
      const incoming = Array.isArray(other.events) ? other.events : []
      const map = new Map<string, LogEntry>()
      for (const e of cur) { if (e && e[0]) map.set(String(e[0]), e as LogEntry) }
      for (const e of incoming) { if (e && e[0] && !map.has(String(e[0]))) map.set(String(e[0]), e as LogEntry) }
      const list = Array.from(map.values())
      list.sort((a, b) => {
        const ta = Number(a[2] || 0), tb = Number(b[2] || 0)
        if (ta !== tb) return ta - tb
        return String(a[0]||'').localeCompare(String(b[0]||''))
      })
      this.state.events = list.slice(-100)
    } catch {}
    return this.getState()
  }
}

// ---------- Helpers ----------
function deepClone<T>(x: T): T { return JSON.parse(JSON.stringify(x)) }
