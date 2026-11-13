import { expect, test, type Page } from '@playwright/test'
import { login, openChat, resetMock, send } from './helpers'

test.beforeEach(async ({ request }) => resetMock(request))

const storedIdOf = async (page: Page) => decodeURIComponent((await page.evaluate(() => location.hash)).replace('#/s/', ''))

test('what Hermes learned after a reply shows in the chat, after that reply, and survives a reload', async ({ page, request }) => {
  await login(page)
  await openChat(page, 'Welcome to the mock')
  await send(page, 'remember how the nightly works')
  await expect(page.getByText('You said: "remember how the nightly works"')).toBeVisible()
  const id = encodeURIComponent(await storedIdOf(page))
  await page.waitForTimeout(1200)
  await request.post(`/__mock/review?session=${id}`)
  const note = page.getByTestId('review-note')
  await expect(note).toContainText("Skill 'nightly-checks' created · Memory updated")
  await expect(note).toContainText('Hermes learned from this')
  // It sits after the reply it came from.
  const order = await page.evaluate(() => [...document.querySelectorAll('[data-testid=transcript] .row')].map((r) => r.textContent ?? ''))
  const reply = order.findIndex((t) => t.includes('You said: "remember how the nightly works"'))
  const learned = order.findIndex((t) => t.includes('Hermes learned from this'))
  expect(learned).toBeGreaterThan(reply)
  await page.reload()
  await expect(page.getByTestId('review-note')).toContainText("Skill 'nightly-checks' created")
})

test("Hermes's status notices show and clear", async ({ page, request }) => {
  await login(page)
  await openChat(page, 'Welcome to the mock')
  const id = encodeURIComponent(await storedIdOf(page))
  await request.post(`/__mock/notice?session=${id}&text=${encodeURIComponent('Still starting the agent (tool discovery)')}`)
  await expect(page.getByTestId('hermes-notice')).toContainText('Still starting the agent')
  await request.post(`/__mock/notice?session=${id}&clear=1`)
  await expect(page.getByTestId('hermes-notice')).toHaveCount(0)
  await request.post(`/__mock/notice?session=${id}&text=${encodeURIComponent('Model switched')}&level=warn&ttl=800&key=k2`)
  await expect(page.getByTestId('hermes-notice')).toContainText('Model switched')
  await expect(page.getByTestId('hermes-notice')).toHaveCount(0, { timeout: 3000 })
})
