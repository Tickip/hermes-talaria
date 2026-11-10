import { expect, test, type Page } from '@playwright/test'
import { login, openChat, resetMock, send } from './helpers'

test.beforeEach(async ({ request }) => resetMock(request))

const storedIdOf = async (page: Page) => decodeURIComponent((await page.evaluate(() => location.hash)).replace('#/s/', ''))

test('queue a message while Hermes is busy; it runs after the turn', async ({ page }) => {
  test.setTimeout(90_000)
  await login(page)
  await openChat(page, 'Welcome to the mock')
  await send(page, 'long answer please')
  await expect(page.locator('.working')).toBeVisible()
  await page.fill('textarea[aria-label=Message]', 'and then this')
  await page.getByTestId('busy-mode').getByRole('button', { name: /Send after/ }).click()
  await page.getByRole('button', { name: 'Send after', exact: true }).click()
  await expect(page.getByTestId('queued-msg')).toContainText('and then this')
  // When the long turn ends, the queued message runs and moves into the chat.
  await expect(page.getByText('You said: "and then this"')).toBeVisible({ timeout: 60_000 })
  await expect(page.getByTestId('queued-msg')).toHaveCount(0)
  // The choice is remembered.
  const stored = await page.evaluate(() => localStorage.getItem('talaria.settings'))
  expect(stored).toContain('"busyMode":"queue"')
})

test('slash commands: suggestions, output, send and prefill', async ({ page, request }) => {
  await login(page)
  await openChat(page, 'Welcome to the mock')
  const box = page.locator('textarea[aria-label=Message]')
  await box.pressSequentially('/he')
  await expect(page.getByTestId('slash-suggestions')).toContainText('/help')
  await page.getByTestId('slash-suggestions').getByRole('option', { name: /\/help/ }).click()
  await expect(box).toHaveValue('/help ')
  await page.click('button[aria-label=Send]')
  await expect(page.getByTestId('command-output').last()).toContainText('list commands')

  await send(page, '/title Renamed by command')
  await expect(page.getByTestId('command-output').last()).toContainText('Title set: Renamed by command')
  const state = await (await request.get(`/__mock/state?session=${encodeURIComponent(await storedIdOf(page))}`)).json()
  expect(state.session.title).toBe('Renamed by command')

  // A command that turns into a message.
  await send(page, '/joke')
  await expect(page.getByText('You said: "Tell me a short joke please"')).toBeVisible()
  await expect(page.locator('.working')).toHaveCount(0)

  // A command that fills the box.
  await send(page, '/draft')
  await expect(box).toHaveValue('Dear Hermes, ')

  // Unknown command shows an error, not a chat message.
  await box.fill('/nope')
  await page.click('button[aria-label=Send]')
  await expect(page.getByTestId('command-output').last()).toContainText('failed')
})

test('approval mode for the profile and skipping approvals in one chat', async ({ page, request }) => {
  await login(page)
  await openChat(page, 'Welcome to the mock')
  await page.getByRole('button', { name: 'View options' }).click()
  await page.getByTestId('approvals-button').click()
  await page.getByRole('button', { name: /Smart/ }).click()
  await expect(page.getByRole('button', { name: /Smart/ })).toHaveAttribute('aria-pressed', 'true')
  await page.getByTestId('chat-yolo').check()
  await page.getByRole('button', { name: 'Close' }).click()
  const state = await (await request.get(`/__mock/state?session=${encodeURIComponent(await storedIdOf(page))}`)).json()
  expect(state.session).toBeTruthy()
  await page.getByRole('button', { name: 'View options' }).click()
  await expect(page.getByTestId('approvals-button')).toContainText('skipped in this chat')
})

test('search inside a chat jumps to matches', async ({ page, request }) => {
  await request.post('/__mock/seed?messages=300&title=Long%20chat')
  await login(page)
  await openChat(page, 'Long chat')
  await expect(page.getByText('Answer number 150.')).toBeVisible()
  await page.getByRole('button', { name: 'Search in chat' }).click()
  await page.getByLabel('Search this chat').fill('Question number 7')
  // Matches 7, 70-79 → 11; the newest is shown first.
  await expect(page.getByTestId('search-count')).toHaveText('11/11')
  await page.getByRole('button', { name: 'Previous match' }).click()
  await page.getByRole('button', { name: 'Previous match' }).click()
  await expect(page.getByTestId('search-count')).toHaveText('9/11')
  // Go to the very first match, far above the initially loaded rows.
  for (let i = 0; i < 8; i++) await page.getByRole('button', { name: 'Previous match' }).click()
  await expect(page.getByTestId('search-count')).toHaveText('1/11')
  await expect(page.getByText('Question number 7', { exact: true })).toBeInViewport()
  // Following the bottom stops while browsing results.
  await expect(page.getByTestId('jump-latest')).toBeVisible()
})

test('pin a chat to the top of the list', async ({ page, request }) => {
  await request.post('/__mock/seed?messages=2&title=Pin%20me')
  await request.post('/__mock/seed?messages=2&title=Newest')
  await login(page)
  const rows = page.getByTestId('session-row')
  await expect(rows.first()).toContainText('Newest')
  await rows.filter({ hasText: 'Pin me' }).getByTestId('row-menu').click()
  await page.getByTestId('pin-toggle').click()
  await expect(rows.first()).toContainText('Pin me')
  await expect(rows.first()).toContainText('📌')
  await page.reload()
  await expect(page.getByTestId('session-row').first()).toContainText('Pin me')
  // Unpin again.
  await page.getByTestId('session-row').first().getByTestId('row-menu').click()
  await expect(page.getByTestId('pin-toggle')).toContainText('Unpin')
  await page.getByTestId('pin-toggle').click()
  await expect(page.getByTestId('session-row').first()).toContainText('Newest')
})

test('tap a queued message to stop the turn and send it now (it does not run twice)', async ({ page, request }) => {
  test.setTimeout(90_000)
  await login(page)
  await openChat(page, 'Welcome to the mock')
  await send(page, 'long answer please')
  await expect(page.locator('.working')).toBeVisible()
  await page.fill('textarea[aria-label=Message]', 'look at the nameless cards')
  await page.getByTestId('busy-mode').getByRole('button', { name: /Send after/ }).click()
  await page.getByRole('button', { name: 'Send after', exact: true }).click()
  await expect(page.getByTestId('queued-msg')).toContainText('look at the nameless cards')

  await page.getByTestId('queued-msg').click()
  await expect(page.getByTestId('queued-sheet')).toContainText('stops what it is doing')
  await page.getByTestId('send-queued-now').click()
  await expect(page.getByText('You said: "look at the nameless cards"')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('queued-msg')).toHaveCount(0)
  // The long answer was cut short, and the message ran once only.
  await page.waitForTimeout(3000)
  await expect(page.getByText('You said: "look at the nameless cards"')).toHaveCount(1)
  const state = await (await request.get('/__mock/state')).json()
  expect(JSON.stringify(state)).not.toContain('Paragraph 40.')
})
