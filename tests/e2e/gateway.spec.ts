import { expect, test } from '@playwright/test'
import { login, openChat, send } from './helpers'

// Always against the mock's session-gateway mode (Hermes's `dashboard.sessions: gateway`, the
// default since late 2026), whichever way the rest of the suite runs.
test.beforeEach(async ({ request }) => {
  await request.post('/__mock/reset')
  await request.post('/__mock/gateway')
})

test('chats open and answer on the session gateway (no invalid_params)', async ({ page }) => {
  await login(page)
  await openChat(page, 'Welcome to the mock')
  await expect(page.getByTestId('msg-assistant').first()).toBeVisible()
  await expect(page.getByText('invalid_params')).toHaveCount(0)
  await send(page, 'hello there')
  await expect(page.getByText('You said: "hello there"')).toBeVisible()
})

test('approvals and questions come as gateway events and are answered with the turn number', async ({ page, request }) => {
  await login(page)
  await openChat(page, 'Welcome to the mock')
  await send(page, 'approve it')
  await page.getByRole('button', { name: 'Allow once' }).click()
  await expect(page.getByText('The build finished')).toBeVisible()
  await expect(page.getByTestId('prompt-approval')).toHaveCount(0)
  await send(page, 'clarify')
  await page.getByRole('button', { name: 'production' }).click()
  await page.getByRole('button', { name: 'Send answer' }).click()
  await expect(page.getByText('Deploying to')).toBeVisible()
  const state = await (await request.get('/__mock/state')).json()
  expect(state.answers.map((a: { method: string }) => a.method)).toEqual(['approval', 'clarify'])
})

test('Stop keeps queued messages; the next send runs them first', async ({ page }) => {
  test.setTimeout(90_000)
  await login(page)
  await openChat(page, 'Welcome to the mock')
  await send(page, 'long answer please')
  await expect(page.locator('.working')).toBeVisible()
  await page.fill('textarea[aria-label=Message]', 'first queued')
  await page.getByTestId('busy-mode').getByRole('button', { name: /Send after/ }).click()
  await page.getByRole('button', { name: 'Send after', exact: true }).click()
  await expect(page.getByTestId('queued-msg')).toContainText('first queued')

  await page.getByRole('button', { name: 'Stop' }).click()
  await expect(page.locator('.working')).toHaveCount(0, { timeout: 20_000 })
  // Held, not thrown away and not run.
  await page.waitForTimeout(1500)
  await expect(page.getByTestId('queued-msg')).toContainText('first queued')
  await expect(page.getByText('You said: "first queued"')).toHaveCount(0)

  await send(page, 'then this')
  await expect(page.getByText('You said: "then this"')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('You said: "first queued"')).toHaveCount(1)
  const users = await page.getByTestId('msg-user').allTextContents()
  const a = users.findIndex((t) => t.includes('first queued'))
  const b = users.findIndex((t) => t.includes('then this'))
  expect(a).toBeGreaterThan(-1)
  expect(b).toBeGreaterThan(a)
  await expect(page.getByTestId('queued-msg')).toHaveCount(0)
})
