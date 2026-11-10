import { expect, test } from '@playwright/test'
import { login, openChat, resetMock } from './helpers'

test.beforeEach(async ({ request }) => resetMock(request))

test('the open chat shows its token use and how full the context is', async ({ page }) => {
  await login(page)
  await openChat(page, 'Welcome to the mock')
  await page.getByRole('button', { name: 'View options' }).click()
  await page.getByTestId('usage-button').click()
  const sheet = page.getByTestId('chat-usage')
  await expect(sheet.getByTestId('context-percent')).toHaveText(/\d+%/)
  await expect(sheet).toContainText('tokens read')
  await expect(sheet).toContainText('tokens / second')
  // Local models: no price, so no cost anywhere.
  await expect(sheet).not.toContainText('$')
})

test('usage per day: totals, a bar per day, ranges and day details', async ({ page }) => {
  await login(page)
  await page.getByRole('button', { name: 'Menu' }).click()
  await page.getByTestId('usage-link').click()
  const usage = page.getByTestId('usage-page')
  await expect(usage.getByTestId('usage-total')).not.toHaveText('0')
  await expect(usage.getByTestId('usage-chart').locator('.bar-slot')).toHaveCount(7)
  await expect(usage).toContainText('no cost is shown')

  await usage.getByRole('button', { name: '30 days' }).click()
  await expect(usage.getByTestId('usage-chart').locator('.bar-slot')).toHaveCount(30)

  // Tapping a day shows its numbers.
  const busy = usage.getByTestId('usage-chart').locator('.bar-slot').last()
  await busy.click()
  await expect(usage.locator('.readout')).toContainText('read')
  await expect(usage).toContainText('qwen3-32b')

  // The choice is remembered.
  await page.reload()
  await expect(page.getByTestId('usage-chart').locator('.bar-slot')).toHaveCount(30)
})
