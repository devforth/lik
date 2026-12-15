// Fake relay only. Two editors tap the same tile at the same moment (both taps must count),
// then the joiner's key is restored on a third device: the joined board and the nickname come back.
import { chromium } from 'playwright'
import { nip19 } from 'nostr-tools'
import { hexToBytes } from 'nostr-tools/utils'
import { fakeRelay, storedEvents } from './fake-relay.mjs'

const BASE = process.env.BASE || 'http://localhost:5391'
const t0 = Date.now()
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a)
const fails = []
const check = (ok, what) => { log(ok ? 'PASS' : 'FAIL', what); if (!ok) fails.push(what) }

const browser = await chromium.launch()
async function phone(name) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } })
  await fakeRelay(ctx)
  const page = await ctx.newPage()
  page.on('pageerror', (e) => log(name, 'PAGEERROR', e.message))
  await page.goto(BASE + '/profile')
  if (name) {
    await page.locator('main input').first().fill(name)
    await page.keyboard.press('Enter')
    await page.waitForTimeout(1500)
  }
  return { ctx, page }
}
async function waitFor(page, fn, ms = 20000) {
  const start = Date.now()
  while (Date.now() - start < ms) {
    try { if (await fn()) return true } catch {}
    await page.waitForTimeout(300)
  }
  return false
}
const score = (page, i) => page.locator('main section .tabular-nums').nth(i).innerText().then((t) => t.replace(/\D+/g, ''))

const A = await phone('Anna')
await A.page.goto(BASE + '/')
await A.page.getByPlaceholder('Enter name').fill('Family')
await A.page.getByRole('button', { name: 'Create' }).click()
await A.page.waitForURL(/\/scoreboard\//)
await A.page.getByRole('button', { name: 'Add category' }).click()
await A.page.getByPlaceholder('e.g., Bugs fixed').fill('Dishes')
await A.page.getByRole('button', { name: 'Create' }).click()
await A.page.getByRole('button', { name: 'Open menu' }).click()
await A.page.getByRole('menuitem', { name: 'Invite to board' }).click()
const code = await A.page.locator('[role=dialog] input').inputValue()
await A.page.keyboard.press('Escape')

const B = await phone('Boris')
await B.page.goto(BASE + '/join-board')
await B.page.getByRole('button', { name: /Enter manually/i }).click()
await B.page.getByPlaceholder(/Enter share code/).fill(code)
await B.page.getByRole('button', { name: 'Join' }).click()
await B.page.waitForURL(/\/scoreboard\//, { timeout: 30000 })
check(await waitFor(A.page, async () => (await A.page.getByRole('button', { name: 'Approve' }).count()) > 0), 'A gets join request')
await A.page.getByRole('button', { name: 'Approve' }).click()
check(await waitFor(B.page, async () => (await B.page.getByText('Read-only').count()) === 0 && await B.page.getByRole('button', { name: 'Increment' }).first().isEnabled()), 'B becomes editor')

await Promise.all([A.page, B.page].map((p) => p.getByRole('button', { name: 'Increment' }).first().click()))
check(await waitFor(A.page, async () => (await score(A.page, 0)) === '2'), 'A shows 2 after simultaneous +1 on both phones')
check(await waitFor(B.page, async () => (await score(B.page, 0)) === '2'), 'B shows 2 after simultaneous +1 on both phones')

const stars = (page) => Promise.all([0, 1].map((i) => page.getByRole('button', { name: 'Toggle priority' }).nth(i).locator('svg').getAttribute('fill')))
  .then((f) => f.map((x) => (x === 'currentColor' ? '*' : '-')).join(''))
await A.page.getByRole('button', { name: 'Toggle priority' }).nth(0).click()
check(await waitFor(B.page, async () => (await stars(B.page)) === '*-'), 'B sees the star A set')
await B.page.getByRole('button', { name: 'Toggle priority' }).nth(1).click()
check(await waitFor(A.page, async () => (await stars(A.page)) === '-*'), 'A sees the star moved by B')
await B.page.getByRole('button', { name: 'Toggle priority' }).nth(1).click()
check(await waitFor(A.page, async () => (await stars(A.page)) === '--'), 'A sees the star cleared by B')

const secret = code.split('::')[2]
const joined = storedEvents().filter((e) => e.tags.some((t) => t[0] === 'd' && t[1] === 'lik::joined'))
check(joined.length === 1 && !joined[0].content.includes(secret), 'joined list published, secret not in plaintext')

const privHex = await B.page.evaluate(() => new Promise((resolve) => {
  indexedDB.open('appdb').onsuccess = (ev) => {
    const req = ev.target.result.transaction('user').objectStore('user').getAll()
    req.onsuccess = () => resolve(req.result[0].privkeyHex)
  }
}))
await B.ctx.close()

const C = await phone('')
await C.page.getByRole('button', { name: 'Restore from private key' }).click()
await C.page.getByPlaceholder('nsec1…').fill(nip19.nsecEncode(hexToBytes(privHex)))
await C.page.getByRole('button', { name: 'Import' }).click()
check(await waitFor(C.page, async () => (await C.page.getByText('1 boards recovered').count()) > 0), 'restore recovers the joined board')
check(await C.page.locator('main input').first().inputValue() === 'Boris', 'restored nickname shown without restart')
await C.page.goto(BASE + '/')
check(await waitFor(C.page, async () => (await score(C.page, 0)) === '2'), 'restored joined board shows 2')
check(await waitFor(C.page, async () => await C.page.getByRole('button', { name: 'Increment' }).first().isEnabled()), 'restored device can edit the joined board')

await browser.close()
console.log(fails.length ? `FAILED: ${fails.join('; ')}` : 'ALL PASSED')
