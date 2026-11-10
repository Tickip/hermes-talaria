import { expect, test } from '@playwright/test'
import { login, openChat, resetMock } from './helpers'

test.beforeEach(async ({ request }) => resetMock(request))

const storedIdOf = async (page: import('@playwright/test').Page) =>
  decodeURIComponent((await page.evaluate(() => location.hash)).replace('#/s/', ''))

test('commentary + tools + a mid-turn re-check never duplicates text, and the answer appears', async ({ page, request }) => {
  test.setTimeout(60_000)
  await login(page)
  await openChat(page, 'Welcome to the mock')
  const id = encodeURIComponent(await storedIdOf(page))
  await request.post(`/__mock/research?session=${id}&pause=8`)
  await expect(page.getByText('Fair hit on "clean"')).toBeVisible()
  // During the silent tool: the phone goes away and comes back (re-reads the chat).
  await page.waitForTimeout(1500)
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.evaluate(() => {
    // pretend we were away for a while
    const app = (window as unknown as { __talariaApp?: { hiddenAt: number } }).__talariaApp
    if (app) app.hiddenAt = Date.now() - 60_000
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.waitForTimeout(2000)
  await expect(page.getByText('Fair hit on "clean"')).toHaveCount(1)
  await expect(page.getByText('Final answer: the ceiling issue was real')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('.working')).toHaveCount(0)
  await page.waitForTimeout(1000)
  await expect(page.getByText('Fair hit on "clean"')).toHaveCount(1)
  await expect(page.getByTestId('tool-row')).toHaveCount(2)
})

test('a reconnect mid-turn does not duplicate the commentary', async ({ page, request }) => {
  test.setTimeout(60_000)
  await login(page)
  await openChat(page, 'Welcome to the mock')
  const id = encodeURIComponent(await storedIdOf(page))
  await request.post(`/__mock/research?session=${id}&pause=8`)
  await expect(page.getByTestId('tool-row')).toHaveCount(2)
  await request.post('/__mock/drop') // full re-read on reconnect, mid-turn
  await page.waitForTimeout(3000)
  await expect(page.getByText('Fair hit on "clean"')).toHaveCount(1)
  await expect(page.getByText('Final answer: the ceiling issue was real')).toBeVisible({ timeout: 25_000 })
  await expect(page.getByText('Fair hit on "clean"')).toHaveCount(1)
})

test('the final answer appears even if the first read after the turn fails', async ({ page, request }) => {
  test.setTimeout(90_000)
  await login(page)
  await openChat(page, 'Welcome to the mock')
  const id = encodeURIComponent(await storedIdOf(page))
  await request.post('/__mock/failhistory?count=1')
  await request.post(`/__mock/mute?session=${id}`) // and the live updates never arrive
  await request.post(`/__mock/research?session=${id}&pause=12`)
  // No user action: the app notices the turn ended and keeps retrying until the saved version loads.
  await expect(page.getByText('Final answer: the ceiling issue was real')).toBeVisible({ timeout: 60_000 })
  await expect(page.getByText('Fair hit on "clean"')).toHaveCount(1)
})

test('a tool call that is still running survives a mid-turn reconnect', async ({ page, request }) => {
  test.setTimeout(60_000)
  await login(page)
  await openChat(page, 'Welcome to the mock')
  const id = encodeURIComponent(await storedIdOf(page))
  await request.post(`/__mock/research?session=${id}&pause=10`)
  await expect(page.getByTestId('tool-row')).toHaveCount(2) // second tool is running (not saved yet)
  await request.post('/__mock/drop') // reconnect → full re-read mid-turn
  await page.waitForTimeout(3000)
  await expect(page.getByTestId('tool-row')).toHaveCount(2)
  await expect(page.getByText('Final answer: the ceiling issue was real')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('tool-row')).toHaveCount(2)
})

test('commentary sent again after the tool starts is not shown twice', async ({ page, request }) => {
  test.setTimeout(60_000)
  await login(page)
  await openChat(page, 'Welcome to the mock')
  const id = encodeURIComponent(await storedIdOf(page))
  await request.post(`/__mock/research?session=${id}&pause=4&late=1`)
  await expect(page.getByTestId('tool-row')).toHaveCount(2)
  await page.waitForTimeout(1500) // let the background check for this desktop-started turn land
  await expect(page.getByText('Fair hit on "clean"')).toHaveCount(1)
  // The desktop's prompt sits above the commentary it led to.
  const order = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('[data-item-id]')].map((r) => r.textContent ?? '')
    return [rows.findIndex((t) => t.includes('Is the night really clean')), rows.findIndex((t) => t.includes('Fair hit on'))]
  })
  expect(order[0]).toBeGreaterThanOrEqual(0)
  expect(order[0]).toBeLessThan(order[1])
  await expect(page.getByText('Final answer: the ceiling issue was real')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText('Fair hit on "clean"')).toHaveCount(1)
})

test('going back to the list and into the same chat refreshes it', async ({ page }) => {
  await login(page)
  await openChat(page, 'Welcome to the mock')
  await expect(page.getByTestId('msg-assistant').first()).toBeVisible()
  // Simulate a view that went wrong while the chat stayed loaded.
  await page.evaluate(() => {
    const a = (window as unknown as { __talariaApp: { chat: { transcript: { items: unknown[] } } } }).__talariaApp
    a.chat.transcript.items.push({ kind: 'assistant', id: 'bogus', text: 'GHOST DUPLICATE', reasoning: '', streaming: false })
  })
  await expect(page.getByText('GHOST DUPLICATE')).toBeVisible()
  await page.getByRole('button', { name: 'Back to chats' }).click()
  await openChat(page, 'Welcome to the mock')
  await expect(page.getByText('GHOST DUPLICATE')).toHaveCount(0)
})

test('a correction sent mid-turn does not make the turn appear twice', async ({ page, request }) => {
  test.setTimeout(60_000)
  await login(page)
  await openChat(page, 'Welcome to the mock')
  const id = encodeURIComponent(await storedIdOf(page))
  // A long turn started on the desktop.
  await request.post(`/__mock/research?session=${id}&pause=10&prompt=${encodeURIComponent('run it now')}`)
  await expect(page.getByText('Fair hit on "clean"')).toBeVisible()
  await expect(page.getByText('run it now')).toHaveCount(1)
  // A correction from the phone while it runs.
  await page.fill('textarea[aria-label=Message]', 'what are you waiting for?')
  await page.getByRole('button', { name: 'Steer' }).click()
  await expect(page.getByText('↪ correction')).toBeVisible()
  // The background checks that run during a long silent tool.
  for (let i = 0; i < 2; i++) {
    await page.evaluate(() => (window as unknown as { __talariaApp: { join(q: boolean): Promise<void> } }).__talariaApp.join(true))
    await page.waitForTimeout(300)
  }
  await expect(page.getByText('run it now')).toHaveCount(1)
  await expect(page.getByText('Fair hit on "clean"')).toHaveCount(1)
  await expect(page.getByText('Final answer: the ceiling issue was real')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('run it now')).toHaveCount(1)
  await expect(page.getByText('Fair hit on "clean"')).toHaveCount(1)
})

test('Hermes compacting mid-turn does not make the turn appear twice', async ({ page, request }) => {
  test.setTimeout(60_000)
  await login(page)
  await openChat(page, 'Welcome to the mock')
  const id = encodeURIComponent(await storedIdOf(page))
  await request.post(`/__mock/research?session=${id}&pause=12&prompt=${encodeURIComponent('Last night ran under you. Reevaluate')}`)
  await expect(page.getByText('Fair hit on "clean"')).toBeVisible()
  await request.post(`/__mock/compact?session=${id}`)
  // Re-reads during the long silent tool (full, then light).
  await page.evaluate(() => (window as unknown as { __talariaApp: { join(q: boolean, o?: object): Promise<void> } }).__talariaApp.join(true, { full: true }))
  for (let i = 0; i < 2; i++) {
    await page.evaluate(() => (window as unknown as { __talariaApp: { join(q: boolean): Promise<void> } }).__talariaApp.join(true))
    await page.waitForTimeout(300)
  }
  await expect(page.getByText('Last night ran under you. Reevaluate', { exact: true })).toHaveCount(1)
  await expect(page.getByText('Fair hit on "clean"')).toHaveCount(1)
  await expect(page.getByText(/STILL IN PROGRESS/)).toHaveCount(0)
  await expect(page.getByTestId('compacted-note')).toHaveCount(1)
  await expect(page.getByText('Final answer: the ceiling issue was real')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('Last night ran under you. Reevaluate', { exact: true })).toHaveCount(1)
  await expect(page.getByText('Fair hit on "clean"')).toHaveCount(1)
})
