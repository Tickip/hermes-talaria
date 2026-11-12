import { expect, test, type Page } from '@playwright/test'
import { login, openChat, resetMock } from './helpers'

test.beforeEach(async ({ request }) => resetMock(request))

const storedIdOf = async (page: Page) => decodeURIComponent((await page.evaluate(() => location.hash)).replace('#/s/', ''))

test('select part of a reply and quote just that into the message box', async ({ page, request }) => {
  await request.post('/__mock/seed?messages=4&title=Quote%20me')
  await login(page)
  await openChat(page, 'Quote me')
  const box = page.locator('textarea[aria-label=Message]')
  await box.fill('My question:')
  // Select "a little taller" inside the first answer.
  await page.evaluate(() => {
    const p = [...document.querySelectorAll('[data-testid=msg-assistant] .md p')].find((el) => el.textContent?.includes('a little taller'))!
    const node = [...p.childNodes].find((n) => n.nodeType === 3 && n.textContent!.includes('a little taller'))!
    const start = node.textContent!.indexOf('a little taller')
    const range = document.createRange()
    range.setStart(node, start)
    range.setEnd(node, start + 'a little taller'.length)
    const sel = document.getSelection()!
    sel.removeAllRanges()
    sel.addRange(range)
  })
  await page.getByTestId('quote-selection').click()
  await expect(box).toHaveValue('My question:\n\n> a little taller\n\n')
  await expect(page.getByTestId('quote-selection')).toHaveCount(0)
})

test('a chat waiting on a background job says so until the job finishes', async ({ page, request }) => {
  test.setTimeout(60_000)
  await login(page)
  await openChat(page, 'Welcome to the mock')
  const id = encodeURIComponent(await storedIdOf(page))
  await request.post(`/__mock/proc?session=${id}&command=${encodeURIComponent('./nightly.sh --full')}&seconds=14`)
  const notice = page.getByTestId('waiting-job')
  await expect(notice).toBeVisible({ timeout: 15_000 })
  await expect(notice).toContainText('./nightly.sh --full')
  await expect(notice).toContainText('Hermes will pick this chat back up')
  // Tapping it shows the job.
  await notice.click()
  await expect(page.getByTestId('chat-processes')).toContainText('./nightly.sh --full')
  await page.keyboard.press('Escape')
  // When the job ends the notice goes away.
  await expect(page.getByTestId('waiting-job')).toHaveCount(0, { timeout: 30_000 })
})
