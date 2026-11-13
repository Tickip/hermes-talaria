import { expect, test, type Page } from '@playwright/test'
import { login, openChat, resetMock } from './helpers'

test.beforeEach(async ({ request }) => resetMock(request))

const storedIdOf = async (page: Page) => decodeURIComponent((await page.evaluate(() => location.hash)).replace('#/s/', ''))
const backdate = (page: Page, minutes: number) =>
  page.evaluate((m) => {
    const app = (window as unknown as { __talariaApp: { chat: { lastEventAt: number; transcript: { items: { kind: string; startedAt?: number }[] } } } }).__talariaApp
    app.chat.lastEventAt = Date.now() - m * 60_000
    for (const i of app.chat.transcript.items) if (i.kind === 'tool' && i.startedAt) i.startedAt = Date.now() - m * 60_000
  }, minutes)

test('a long quiet turn says how long, and Check now asks Hermes', async ({ page, request }) => {
  test.setTimeout(90_000)
  await login(page)
  await openChat(page, 'Welcome to the mock')
  await request.post(`/__mock/silent?session=${encodeURIComponent(await storedIdOf(page))}&seconds=60`)
  await expect(page.locator('.working')).toBeVisible()
  await expect(page.getByTestId('quiet-note')).toHaveCount(0)
  // Pretend the last update was 7 minutes ago (the screen re-checks every 20 s).
  await backdate(page, 7)
  const note = page.getByTestId('quiet-note')
  await expect(note).toContainText('terminal running for 7 min, no output yet', { timeout: 25_000 })
  await page.getByTestId('check-now').click()
  await expect(page.locator('.toast')).toContainText('still working')
})
