import { expect, test } from '@playwright/test'
import { login, openChat, resetMock, send } from './helpers'

test.beforeEach(async ({ request }) => resetMock(request))

test('approval card appears and the answer reaches Hermes', async ({ page, request }) => {
  await login(page)
  await openChat(page, 'Welcome to the mock')
  await send(page, 'approve it')
  await page.getByRole('button', { name: 'Allow once' }).click()
  await expect(page.getByText('The build finished')).toBeVisible()
  const state = await (await request.get('/__mock/state')).json()
  expect(state.answers).toEqual([{ method: 'approval', result: { choice: 'once' } }])
})

test('an ask made while the phone was disconnected shows up on reconnect', async ({ page, request }) => {
  await login(page)
  await openChat(page, 'Welcome to the mock')
  await expect(page.getByTestId('msg-assistant').first()).toBeVisible()

  // Phone goes to sleep: socket dropped and kept down.
  await request.post('/__mock/block')
  await request.post('/__mock/drop')
  await expect(page.locator('.conn-bar')).toBeVisible()

  // Meanwhile the agent asks for approval (e.g. a turn started on the desktop).
  const sessions = await page.evaluate(() => location.hash)
  const storedId = decodeURIComponent(sessions.replace('#/s/', ''))
  await request.post(`/__mock/ask?session=${encodeURIComponent(storedId)}&kind=approval`)

  // Phone wakes up: no user action besides being there.
  await request.post('/__mock/unblock')
  await expect(page.getByTestId('prompt-approval')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText('shutdown -r now')).toBeVisible()
  await page.getByRole('button', { name: 'Allow once' }).click()
  await expect(page.getByTestId('prompt-approval')).toHaveCount(0)
  const state = await (await request.get('/__mock/state')).json()
  expect(state.answers.at(-1)).toEqual({ method: 'approval', result: { choice: 'once' } })
})

test('returning to the foreground re-fetches asks even if the socket stayed up', async ({ page, request }) => {
  await login(page)
  await openChat(page, 'Welcome to the mock')
  const storedId = decodeURIComponent((await page.evaluate(() => location.hash)).replace('#/s/', ''))
  // Simulate an ask whose live frame the phone never received:
  // drop the socket so the ask is only available via the session snapshot.
  await request.post('/__mock/drop')
  await request.post(`/__mock/ask?session=${encodeURIComponent(storedId)}&kind=sudo`)
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(page.getByTestId('prompt-secret')).toBeVisible({ timeout: 20_000 })
})

test('clarify answers and sudo passwords are sent', async ({ page, request }) => {
  await login(page)
  await openChat(page, 'Welcome to the mock')
  await send(page, 'clarify')
  await page.getByRole('button', { name: 'production' }).click()
  await page.getByRole('button', { name: 'Send answer' }).click()
  await expect(page.getByText('Deploying to')).toBeVisible()
  await expect(page.locator('.working')).toHaveCount(0)

  await send(page, 'sudo please')
  const input = page.getByTestId('secret-input')
  await expect(input).toHaveAttribute('type', 'password')
  await input.fill('hunter22')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.getByText('8 characters')).toBeVisible()
  const state = await (await request.get('/__mock/state')).json()
  expect(state.answers.map((a: { method: string }) => a.method)).toEqual(['clarify', 'sudo'])
  // The password never lands in browser storage.
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }))
  expect(stored).not.toContain('hunter22')
})

test('a waiting ask in another chat is flagged', async ({ page, request }) => {
  const { storedId } = await (await request.post('/__mock/seed?messages=4&title=Other%20chat')).json()
  await login(page)
  await openChat(page, 'Welcome to the mock')
  await request.post(`/__mock/ask?session=${storedId}&kind=approval`)
  const banner = page.getByTestId('other-waiting')
  await expect(banner).toBeVisible({ timeout: 20_000 })
  await banner.click()
  await expect(page.locator('.topbar .title')).toHaveText('Other chat')
  await expect(page.getByTestId('prompt-approval')).toBeVisible()
})

test('a question answered on the desktop disappears from the phone', async ({ page, request }) => {
  test.setTimeout(60_000)
  await login(page)
  await openChat(page, 'Welcome to the mock')
  const id = decodeURIComponent((await page.evaluate(() => location.hash)).replace('#/s/', ''))
  // A long turn that stops for an approval.
  await request.post(`/__mock/research?session=${encodeURIComponent(id)}&pause=20`)
  await expect(page.getByText('Fair hit on "clean"')).toBeVisible()
  await request.post(`/__mock/ask?session=${encodeURIComponent(id)}&kind=approval`)
  await expect(page.getByTestId('prompt-dock')).toBeVisible()
  // Answered on the desktop: Hermes tells the phone nothing.
  await page.waitForTimeout(2000)
  await request.post(`/__mock/answer?session=${encodeURIComponent(id)}`)
  // The 10 s check sees the chat is no longer waiting.
  await expect(page.getByTestId('prompt-dock')).toHaveCount(0, { timeout: 15_000 })
})

test('a card goes away when its turn ends', async ({ page, request }) => {
  test.setTimeout(60_000)
  await login(page)
  await openChat(page, 'Welcome to the mock')
  const id = encodeURIComponent(decodeURIComponent((await page.evaluate(() => location.hash)).replace('#/s/', '')))
  await request.post(`/__mock/ask?session=${id}&kind=approval`)
  await expect(page.getByTestId('prompt-dock')).toBeVisible()
  await page.waitForTimeout(2000)
  await request.post(`/__mock/answer?session=${id}`)
  // The mock finishes the turn right after the answer ("Answer received…" + message.complete).
  await expect(page.getByTestId('prompt-dock')).toHaveCount(0, { timeout: 5_000 })
})
