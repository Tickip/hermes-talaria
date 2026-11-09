import { expect, test } from '@playwright/test'
import { login, openChat, resetMock, send } from './helpers'

test.beforeEach(async ({ request }) => resetMock(request))

test('a turn whose live updates never arrive still shows up without leaving the chat', async ({ page, request }) => {
  await login(page)
  await openChat(page, 'Welcome to the mock')
  const storedId = decodeURIComponent((await page.evaluate(() => location.hash)).replace('#/s/', ''))
  // Hermes keeps working, but none of its live updates reach the phone.
  await request.post(`/__mock/mute?session=${encodeURIComponent(storedId)}`)
  await send(page, 'hello while muted')
  // The watchdog notices the silence and fetches the server's copy.
  await expect(page.getByText('You said: "hello while muted"')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('.working')).toHaveCount(0, { timeout: 20_000 })
})

test('leaves breathing room under the last message', async ({ page }) => {
  await login(page)
  await openChat(page, 'Welcome to the mock')
  const gap = await page.evaluate(() => {
    const scroller = document.querySelector('[data-testid=transcript]')!
    const last = [...scroller.querySelectorAll('[data-testid^=msg-]')].at(-1)!
    return scroller.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom
  })
  expect(gap).toBeGreaterThanOrEqual(40)
})
