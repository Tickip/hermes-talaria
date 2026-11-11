import { expect, test, type Page } from '@playwright/test'
import { login, openChat, resetMock } from './helpers'

test.beforeEach(async ({ request }) => resetMock(request))

const storedIdOf = async (page: Page) => decodeURIComponent((await page.evaluate(() => location.hash)).replace('#/s/', ''))

test('file edits show a collapsible diff; commands show their full command and output', async ({ page, request }) => {
  test.setTimeout(60_000)
  await login(page)
  await openChat(page, 'Welcome to the mock')
  await request.post(`/__mock/edit?session=${encodeURIComponent(await storedIdOf(page))}`)
  await expect(page.getByText('Patched the merge; one test still fails.')).toBeVisible()

  const patch = page.getByTestId('tool-row').filter({ hasText: 'patch' })
  // Collapsed: just the file and the counts.
  await expect(patch).toContainText('merge.py')
  await expect(patch.getByTestId('diff-counts')).toHaveText('+3')
  await expect(patch.getByTestId('diff-view')).toHaveCount(0)
  await patch.getByRole('button', { name: /patch/ }).click()
  const diff = patch.getByTestId('diff-view')
  await expect(diff.locator('[data-kind=add]')).toHaveCount(3)
  await expect(diff.locator('[data-kind=del]')).toHaveCount(1)
  await expect(diff.locator('[data-kind=hunk]')).toContainText('@@ -10,2 +10,4 @@')
  // Collapses again.
  await patch.getByRole('button', { name: /patch/ }).first().click()
  await expect(patch.getByTestId('diff-view')).toHaveCount(0)

  const term = page.getByTestId('tool-row').filter({ hasText: 'terminal' }).filter({ hasText: 'pytest' })
  await expect(term).toContainText('exit 1')
  await term.getByRole('button', { name: /terminal/ }).click()
  await expect(term.getByTestId('tool-command')).toHaveText('pytest -q tests/test_merge.py')
  await expect(term.getByTestId('tool-output')).toContainText('1 failed, 1 passed')

  // After the turn is saved and re-read, the live output is still there…
  await page.waitForTimeout(1500)
  await expect(term.getByTestId('tool-output')).toContainText('1 failed, 1 passed')

  // …and after a reload the diff survives (Hermes keeps edit results); command output does not.
  await page.reload()
  await expect(page.getByText('Patched the merge; one test still fails.')).toBeVisible()
  const patch2 = page.getByTestId('tool-row').filter({ hasText: 'patch' })
  await expect(patch2.getByTestId('diff-counts')).toHaveText('+3')
  await patch2.getByRole('button', { name: /patch/ }).click()
  await expect(patch2.getByTestId('diff-view').locator('[data-kind=add]')).toHaveCount(3)
  const term2 = page.getByTestId('tool-row').filter({ hasText: 'pytest' })
  await term2.getByRole('button', { name: /terminal/ }).click()
  await expect(term2.getByTestId('tool-command')).toHaveText('pytest -q tests/test_merge.py')
  await expect(term2).toContainText("Hermes doesn't keep this tool's output")
})
