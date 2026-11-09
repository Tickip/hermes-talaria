import { expect, test } from '@playwright/test'
import { login, openChat, resetMock, send } from './helpers'

test.beforeEach(async ({ request }) => resetMock(request))

// A big chat on a server that takes time to read it (1 ms per message → ~3 s per full read),
// processing one request at a time per connection like Hermes does.
async function bigChat(request: import('@playwright/test').APIRequestContext) {
  const { storedId } = await (await request.post('/__mock/seed?messages=3000&title=Huge%20chat')).json()
  await request.post('/__mock/cost?ms=1')
  return storedId as string
}
const reads = async (request: import('@playwright/test').APIRequestContext) =>
  (await (await request.get('/__mock/state')).json()).fullReads as number

test('a reply in a big chat reads the chat once, not repeatedly', async ({ page, request }) => {
  test.setTimeout(90_000)
  await bigChat(request)
  await login(page)
  await openChat(page, 'Huge chat')
  await expect(page.getByText('Answer number 1500.')).toBeVisible({ timeout: 20_000 })
  const afterOpen = await reads(request)
  await send(page, 'hello big chat')
  await expect(page.getByText('You said: "hello big chat"')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('.working')).toHaveCount(0)
  // Exactly one read per finished turn (to show the saved version) — not repeated re-reads.
  await page.waitForTimeout(5000)
  expect(await reads(request)).toBe(afterOpen + 1)
})

test('leaving and re-entering a big chat during a long reply loads promptly', async ({ page, request }) => {
  test.setTimeout(120_000)
  const storedId = await bigChat(request)
  await login(page)
  await openChat(page, 'Huge chat')
  await expect(page.getByText('Answer number 1500.')).toBeVisible({ timeout: 20_000 })
  // A long turn started from the desktop streams into the chat.
  await request.post(`/__mock/stream?session=${storedId}&paragraphs=40&chunk=20&interval=40`)
  await expect(page.locator('.working')).toBeVisible()
  await page.getByRole('button', { name: 'Back to chats' }).click()
  await openChat(page, 'Welcome to the mock')
  await expect(page.getByTestId('msg-assistant').first()).toBeVisible()
  await page.getByRole('button', { name: 'Back to chats' }).click()
  const started = Date.now()
  await openChat(page, 'Huge chat')
  // One full read (~3 s) — not stuck behind a pile of earlier ones.
  await expect(page.getByText('Answer number 1500.')).toBeVisible({ timeout: 15_000 })
  expect(Date.now() - started).toBeLessThan(10_000)
  // The desktop's prompt and the live reply both show up.
  await expect(page.getByText('Desktop question')).toBeVisible()
  await expect(page.getByText('Paragraph 40.')).toBeVisible({ timeout: 60_000 })
})

test('a big chat shows a "still loading" note instead of a bare spinner', async ({ page, request }) => {
  const { storedId } = await (await request.post('/__mock/seed?messages=3000&title=Slow%20chat')).json()
  void storedId
  await request.post('/__mock/cost?ms=3') // ~9 s read
  await login(page)
  await page.getByTestId('session-row').filter({ hasText: 'Slow chat' }).click()
  await expect(page.getByText('Big chat — still loading')).toBeVisible({ timeout: 8_000 })
  await expect(page.getByText('Answer number 1500.')).toBeVisible({ timeout: 30_000 })
})

test('a long silent tool run in a big chat does not pile up reads (re-entering stays quick)', async ({ page, request }) => {
  test.setTimeout(150_000)
  const { storedId } = await (await request.post('/__mock/seed?messages=2000&title=Heavy%20chat')).json()
  await login(page)
  await openChat(page, 'Heavy chat')
  await expect(page.getByText('Answer number 1000.')).toBeVisible({ timeout: 20_000 })
  // From now on a full read of this chat takes ~10 s — longer than the stall detector's interval.
  await request.post('/__mock/cost?ms=5')
  const before = await reads(request)
  await request.post(`/__mock/silent?session=${storedId}&seconds=35`)
  await expect(page.getByText('Run the big job')).toBeVisible({ timeout: 15_000 })
  // 25 s of silence while the tool runs.
  await page.waitForTimeout(25_000)
  // Leave and come back: must not be stuck behind a pile of earlier reads.
  await page.getByRole('button', { name: 'Back to chats' }).click()
  const started = Date.now()
  await openChat(page, 'Heavy chat')
  await expect(page.getByText('Answer number 1000.')).toBeVisible({ timeout: 20_000 })
  expect(Date.now() - started).toBeLessThan(16_000)
  await expect(page.getByText('The big job finished')).toBeVisible({ timeout: 30_000 })
  // At most the re-entry read happened (no stall-driven full reads).
  expect((await reads(request)) - before).toBeLessThanOrEqual(2)
})

test('the app stays responsive in a big chat during a long silent tool run', async ({ page, request }) => {
  test.setTimeout(150_000)
  // ~3 MB of history, on a phone-speed CPU (6x slower than this machine).
  const { storedId } = await (await request.post('/__mock/seed?messages=3000&size=1000&title=Busy%20chat')).json()
  await login(page)
  await openChat(page, 'Busy chat')
  await expect(page.getByText('Answer number 1500.')).toBeVisible({ timeout: 40_000 })
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 })
  await page.waitForTimeout(1000)
  // Measure how long the page is frozen (main-thread tasks over 50 ms) from now on.
  await page.evaluate(() => {
    ;(window as unknown as { __blocked: number }).__blocked = 0
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) (window as unknown as { __blocked: number }).__blocked += e.duration
    }).observe({ type: 'longtask', buffered: false })
  })
  await request.post(`/__mock/silent?session=${storedId}&seconds=30`)
  await page.waitForTimeout(32_000)
  const blocked = await page.evaluate(() => (window as unknown as { __blocked: number }).__blocked)
  console.log(`main thread blocked for ${Math.round(blocked)} ms during 32 s`)
  // The old app (full re-read every 8 s) froze ~1.3 s here; this one ~0.1 s.
  expect(blocked).toBeLessThan(500)
  await expect(page.getByText('The big job finished')).toBeVisible({ timeout: 30_000 })
})
