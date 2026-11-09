import { expect, test, type Page } from '@playwright/test'
import { login, openChat, resetMock, send } from './helpers'

test.beforeEach(async ({ request }) => resetMock(request))

const storedIdOf = async (page: Page) => decodeURIComponent((await page.evaluate(() => location.hash)).replace('#/s/', ''))

test('rename and delete a chat from the list', async ({ page, request }) => {
  await request.post('/__mock/seed?messages=4&title=Old%20name')
  await login(page)
  const row = page.getByTestId('session-row').filter({ hasText: 'Old name' })
  await row.getByTestId('row-menu').click()
  await page.getByRole('button', { name: /Rename/ }).click()
  await page.getByLabel('Chat name').fill('New name')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByTestId('session-row').filter({ hasText: 'New name' })).toBeVisible()

  await page.getByTestId('session-row').filter({ hasText: 'New name' }).getByTestId('row-menu').click()
  await page.getByRole('button', { name: /Delete/ }).click()
  await page.getByRole('button', { name: 'Delete chat' }).click()
  await expect(page.getByTestId('session-row').filter({ hasText: 'New name' })).toHaveCount(0)
  await page.reload()
  await expect(page.getByTestId('session-row').first()).toBeVisible()
  await expect(page.getByTestId('session-row').filter({ hasText: 'New name' })).toHaveCount(0)
})

test('retry the last message rewinds and runs it again', async ({ page, request }) => {
  await login(page)
  await openChat(page, 'Welcome to the mock')
  await send(page, 'first try')
  await expect(page.getByText('You said: "first try"')).toBeVisible()
  await page.getByTestId('retry-last').click()
  await expect(page.locator('.working')).toHaveCount(0, { timeout: 10_000 })
  await expect(page.getByText('You said: "first try"')).toHaveCount(1)
  const state = await (await request.get(`/__mock/state?session=${encodeURIComponent(await storedIdOf(page))}`)).json()
  expect(state.truncations).toBe(1)
  expect(state.session.messages.filter((m: { text: string }) => m.text === 'first try')).toHaveLength(1)
})

test('edit the last message replaces it', async ({ page, request }) => {
  await login(page)
  await openChat(page, 'Welcome to the mock')
  await send(page, 'typo mesage')
  await expect(page.getByText('You said: "typo mesage"')).toBeVisible()
  await page.getByTestId('edit-last').click()
  await expect(page.getByTestId('editing-banner')).toBeVisible()
  await expect(page.locator('textarea[aria-label=Message]')).toHaveValue('typo mesage')
  await page.fill('textarea[aria-label=Message]', 'fixed message')
  await page.click('button[aria-label=Send]')
  await expect(page.getByText('You said: "fixed message"')).toBeVisible()
  await expect(page.getByText('typo mesage')).toHaveCount(0)
  const state = await (await request.get(`/__mock/state?session=${encodeURIComponent(await storedIdOf(page))}`)).json()
  expect(state.session.messages.some((m: { text: string }) => m.text.includes('typo'))).toBe(false)
})

test('pick a model and reasoning effort for the chat', async ({ page, request }) => {
  await login(page)
  await openChat(page, 'Welcome to the mock')
  await page.getByRole('button', { name: 'View options' }).click()
  await page.getByTestId('model-button').click()
  await expect(page.getByRole('button', { name: 'Qwen3.8-Flash' })).toBeVisible()
  await expect(page.getByText('hidden-model')).toHaveCount(0) // provider without a key is hidden
  await page.getByRole('button', { name: 'high', exact: true }).click()
  await page.getByRole('button', { name: 'Qwen3.8-Flash' }).click()
  await expect(page.getByTestId('sheet')).toHaveCount(0)
  await page.getByRole('button', { name: 'View options' }).click()
  await expect(page.getByTestId('model-button')).toContainText('Qwen3.8-Flash')
  await expect(page.getByTestId('model-button')).toContainText('high')
  const state = await (await request.get(`/__mock/state?session=${encodeURIComponent(await storedIdOf(page))}`)).json()
  expect(state.session).toMatchObject({ model: 'Qwen3.8-Flash', provider: 'local', reasoning: 'high' })
})

test('an expensive model asks for confirmation first', async ({ page, request }) => {
  await login(page)
  await openChat(page, 'Welcome to the mock')
  await page.getByRole('button', { name: 'View options' }).click()
  await page.getByTestId('model-button').click()
  page.once('dialog', (d) => d.accept())
  await page.getByRole('button', { name: 'big-expensive-model' }).click()
  await expect(page.getByTestId('sheet')).toHaveCount(0)
  const state = await (await request.get(`/__mock/state?session=${encodeURIComponent(await storedIdOf(page))}`)).json()
  expect(state.session.model).toBe('big-expensive-model')
})

test('steer a running turn', async ({ page }) => {
  test.setTimeout(90_000)
  await login(page)
  await openChat(page, 'Welcome to the mock')
  await send(page, 'long answer please')
  await expect(page.locator('.working')).toBeVisible()
  await page.fill('textarea[aria-label=Message]', 'use bullet points')
  await expect(page.getByRole('button', { name: 'Steer' })).toBeVisible()
  await page.getByRole('button', { name: 'Steer' }).click()
  await expect(page.getByText('↪ correction')).toBeVisible()
  await expect(page.getByText('Noted your correction: "use bullet points"')).toBeVisible({ timeout: 60_000 })
  // After the turn the saved history still marks it as a correction.
  await expect(page.getByText('↪ correction')).toBeVisible()
})
