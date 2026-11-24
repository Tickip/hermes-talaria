import { expect, test } from '@playwright/test'
import { login, openChat, resetMock, send } from './helpers'

test.beforeEach(async ({ request }) => resetMock(request))

test('each chat shows its context against the limit, and it updates as the chat grows', async ({ page }) => {
  await login(page)
  await openChat(page, 'Welcome to the mock')
  const meter = page.getByTestId('context-meter')
  // From the chat's info when it opens: 2 messages → 9.6k of 32.8k.
  await expect(meter).toContainText('29%')
  await send(page, 'hello there')
  await expect(page.getByText('You said: "hello there"')).toBeVisible()
  // The finished reply carries new numbers.
  await expect(meter).toContainText('31%')
  // Hover/long-press text says where Hermes compacts (75% of a small window).
  await expect(meter).toHaveAttribute('title', /compacts at about 24,576 \(75%\)/)
  // The chat list shows it too.
  await page.getByRole('button', { name: 'Back to chats' }).click()
  await expect(page.getByTestId('session-row').filter({ hasText: 'Welcome to the mock' }).getByTestId('context-mini')).toContainText('31%')
})

test('a chat past the compaction point is shown in red', async ({ page, request }) => {
  await request.post('/__mock/seed?messages=60&title=Big%20one')
  await login(page)
  await openChat(page, 'Big one')
  const meter = page.getByTestId('context-meter')
  await expect(meter).toHaveClass(/over/)
  await expect(meter).toContainText('82%')
})

test.describe('wide screen', () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false })
  test('shows the token numbers', async ({ page }) => {
    await login(page)
    await openChat(page, 'Welcome to the mock')
    await expect(page.getByTestId('context-meter')).toContainText('9.6k/33k')
  })
})
