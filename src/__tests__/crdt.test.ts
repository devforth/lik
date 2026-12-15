import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ScoreboardCRDT, type EndingState } from '../crdt.ts'
import { ScoreboardCRDT as OldCRDT } from './crdt-old.ts'

const A = 'a'.repeat(64)
const B = 'b'.repeat(64)
const C = 'c'.repeat(64)
const CAT = 'cat1'

const clone = (s: EndingState): EndingState => JSON.parse(JSON.stringify(s))

function legacyBoard(P: Record<string, number>, N: Record<string, number>): EndingState {
  return {
    categories: {
      [CAT]: { id: 'x', name: 'Wins', state: { P, N }, vis: 1, order: 1, nameTs: 1, visTs: 1, orderTs: 1 },
      [`${CAT}::prio`]: { id: 'y', name: '', state: { P: { bob: 1 }, N: {} }, vis: 1, order: 0, nameTs: 1, visTs: 1, orderTs: 1 },
    },
    events: [['e1', A, 1, CAT, '+5', 'bob']],
  }
}

// What the UI shows, in this and in old app versions: total ups minus total downs
function score(s: EndingState, pid: string, cat = CAT): number {
  const c = s.categories[cat]
  return Number(c?.state.P[pid] || 0) - Number(c?.state.N[pid] || 0)
}

function tap(me: string, s: EndingState, pid: string, delta: 1 | -1, cat = CAT): EndingState {
  return new ScoreboardCRDT(me, clone(s)).addScore(cat, pid, delta)
}

const merge = (me: string, a: EndingState, b: EndingState) => new ScoreboardCRDT(me, clone(a)).merge(clone(b))
const oldMerge = (a: EndingState, b: EndingState) => new OldCRDT('old', clone(a) as any).merge(clone(b) as any) as EndingState
const oldTap = (s: EndingState, pid: string, delta: 1 | -1) => new OldCRDT('old', clone(s) as any).addScore(CAT, pid, delta) as EndingState
const counters = (s: EndingState) => Object.fromEntries(Object.entries(s.categories).map(([k, c]) => [k, c.state]))

const base = legacyBoard({ bob: 7, alice: 2 }, { bob: 2 })

test('legacy-only board shows the same scores after the update', () => {
  assert.equal(score(new ScoreboardCRDT(A, clone(base)).getState(), 'bob'), 5)
  const merged = merge(A, base, base)
  assert.equal(score(merged, 'bob'), 5)
  assert.equal(score(merged, 'alice'), 2)
  assert.equal(score(merge(A, { categories: {} }, base), 'bob'), 5)
  assert.deepEqual(counters(merged), counters(base))
})

test('legacy parts from several snapshots merge by max, never summed', () => {
  const older = legacyBoard({ bob: 6, alice: 2 }, { bob: 2 })
  assert.equal(score(merge(A, base, older), 'bob'), 5)
  assert.equal(score(merge(B, older, base), 'bob'), 5)
  assert.equal(score(merge(A, older, older), 'bob'), 4)
})

test('legacy + new taps', () => {
  let s = tap(A, base, 'bob', 1)
  s = tap(A, s, 'bob', 1)
  s = tap(A, s, 'bob', -1)
  assert.equal(score(s, 'bob'), 6)
  assert.equal(score(merge(B, base, s), 'bob'), 6)
  assert.equal(score(merge(B, s, base), 'bob'), 6)
  assert.equal(score(s, 'alice'), 2)
})

test('two editors +1 at the same time = +2', () => {
  const a = tap(A, base, 'bob', 1)
  const b = tap(B, base, 'bob', 1)
  assert.equal(score(merge(A, a, b), 'bob'), 7)
  assert.equal(score(merge(B, b, a), 'bob'), 7)
  const fresh = { categories: {} }
  assert.equal(score(merge(A, tap(A, fresh, 'bob', 1), tap(B, fresh, 'bob', 1)), 'bob'), 2)
})

test('merge is order independent and idempotent', () => {
  let a = tap(A, base, 'bob', 1)
  a = tap(A, a, 'alice', -1)
  let b = tap(B, base, 'bob', 1)
  b = tap(B, b, 'bob', 1)
  let c = tap(C, merge(C, base, a), 'alice', 1)
  const legacy = legacyBoard({ bob: 9, carol: 1 }, { bob: 2 })
  const snaps = [a, b, c, legacy]
  const perms = (xs: EndingState[]): EndingState[][] =>
    xs.length <= 1 ? [xs] : xs.flatMap((x, i) => perms([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p]))
  const results = perms(snaps).map((order) => order.reduce((acc, s) => merge(A, acc, s), { categories: {} } as EndingState))
  for (const r of results) assert.deepEqual(counters(r), counters(results[0]))
  const r = results[0]
  assert.equal(score(r, 'bob'), 7 + 3)
  assert.equal(score(r, 'alice'), 2)
  assert.equal(score(r, 'carol'), 1)
  assert.deepEqual(counters(merge(A, r, r)), counters(r))
  assert.deepEqual(counters(merge(A, merge(A, r, a), a)), counters(merge(A, r, a)))
})

test('star twin and activity log still merge', () => {
  const a = tap(A, base, 'alice', 1, `${CAT}::prio`)
  const b = new ScoreboardCRDT(B, clone(base)).merge({ categories: {}, events: [['e2', B, 2, CAT, '+1', 'bob']] })
  const m = merge(A, a, b)
  assert.equal(score(m, 'bob', `${CAT}::prio`), 1)
  assert.equal(score(m, 'alice', `${CAT}::prio`), 1)
  assert.deepEqual(m.events?.map((e) => e[0]), ['e1', 'e2'])
})

test('removeParticipant drops the total and the editor counts', () => {
  const s = new ScoreboardCRDT(A, clone(tap(A, base, 'bob', 1))).removeParticipant('bob')
  assert.deepEqual(Object.keys(s.categories[CAT].state.P), ['alice'])
})

test('old app version merges a new snapshot: no crash, shows the new total', () => {
  const a = tap(A, tap(A, base, 'bob', 1), 'bob', 1)
  const old = oldMerge(base, a)
  assert.equal(score(old, 'bob'), 7)
  assert.equal(old.categories[CAT].state.P[`bob:${A.slice(0, 8)}`], 2)
  assert.equal(score(merge(B, a, old), 'bob'), 7)
})

test('a tap on an old version counts on new versions', () => {
  const a = tap(A, base, 'bob', 1)
  const o = oldTap(oldMerge(base, a), 'bob', 1)
  assert.equal(score(o, 'bob'), 7)
  assert.equal(score(merge(A, a, o), 'bob'), 7)
  const concurrent = oldTap(base, 'bob', 1)
  assert.equal(score(merge(A, a, concurrent), 'bob'), 7)
  assert.equal(score(merge(A, concurrent, a), 'bob'), 7)
})

test('old version lags on concurrent new taps and catches up from the next merged snapshot', () => {
  const a = tap(A, base, 'bob', 1)
  const b = tap(B, base, 'bob', 1)
  const old = oldMerge(oldMerge(base, a), b)
  assert.equal(score(old, 'bob'), 6)
  const full = merge(A, a, b)
  assert.equal(score(oldMerge(old, full), 'bob'), 7)
  // Known trade-off: a tap on the old version in that lagging state is absorbed by the gap
  const oldTapped = oldTap(old, 'bob', 1)
  assert.equal(score(merge(A, full, oldTapped), 'bob'), 7)
})
