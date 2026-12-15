// In-process Nostr relay for Playwright: every wss:// socket of a context talks to it, nothing reaches public relays.
const events = new Map()
const subs = new Set()

const keyOf = (e) => e.kind === 0 ? `${e.pubkey}:0` : e.kind === 30078 ? `${e.pubkey}:30078:${e.tags.find((t) => t[0] === 'd')?.[1]}` : e.id
const matches = (f, e) =>
  (!f.ids || f.ids.includes(e.id)) && (!f.kinds || f.kinds.includes(e.kind)) && (!f.authors || f.authors.includes(e.pubkey)) &&
  (f.since == null || e.created_at >= f.since) && (f.until == null || e.created_at <= f.until) &&
  Object.entries(f).every(([k, v]) => k[0] !== '#' || e.tags.some((t) => t[0] === k.slice(1) && v.includes(t[1])))

export const storedEvents = () => [...events.values()]

export async function fakeRelay(ctx) {
  await ctx.route('**/worldtimeapi.org/**', (r) => r.abort())
  await ctx.routeWebSocket(/^wss:\/\//, (ws) => {
    const mine = new Map()
    const send = (msg) => { try { ws.send(JSON.stringify(msg)) } catch {} }
    ws.onMessage((raw) => {
      const [type, ...rest] = JSON.parse(String(raw))
      if (type === 'EVENT') {
        const e = rest[0]
        const prev = events.get(keyOf(e))
        if (!prev || prev.created_at <= e.created_at) events.set(keyOf(e), e)
        send(['OK', e.id, true, ''])
        for (const s of subs) if (s.filters.some((f) => matches(f, e))) s.send(['EVENT', s.id, e])
      } else if (type === 'REQ') {
        const [id, ...filters] = rest
        for (const f of filters) {
          const found = storedEvents().filter((e) => matches(f, e)).sort((a, b) => b.created_at - a.created_at)
          for (const e of found.slice(0, f.limit ?? found.length)) send(['EVENT', id, e])
        }
        send(['EOSE', id])
        const s = { id, filters, send }
        mine.set(id, s)
        subs.add(s)
      } else if (type === 'CLOSE') {
        subs.delete(mine.get(rest[0]))
        mine.delete(rest[0])
      }
    })
    ws.onClose(() => { for (const s of mine.values()) subs.delete(s) })
  })
}
