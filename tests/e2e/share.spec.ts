import { expect, test, type Page } from '@playwright/test'
import { login, openChat, resetMock } from './helpers'

test.beforeEach(async ({ request }) => resetMock(request))

// What the Android app exposes to the page (MainActivity.ShellBridge).
const fakeShell = () =>
  (window as unknown as { TalariaNotify: unknown }).TalariaNotify = {
    pending: '',
    takeShare() {
      const s = (this as { pending: string }).pending
      ;(this as { pending: string }).pending = ''
      return s
    },
    chatOpened() {},
  }

const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

async function shareFromAndroid(page: Page, payload: object) {
  await page.evaluate((json) => {
    ;(window as unknown as { TalariaNotify: { pending: string } }).TalariaNotify.pending = json
    window.dispatchEvent(new Event('talaria-share'))
  }, JSON.stringify(payload))
}

test('share a link into an existing chat: it lands in the message box, not sent', async ({ page, request }) => {
  await page.addInitScript(fakeShell)
  await request.post('/__mock/seed?messages=4&title=Reading%20list')
  await login(page)
  await shareFromAndroid(page, { text: 'Look at this\n\nhttps://example.com/article', files: [], skipped: [] })
  const sheet = page.getByTestId('share-sheet')
  await expect(sheet).toContainText('https://example.com/article')
  await sheet.getByTestId('share-row').filter({ hasText: 'Reading list' }).click()
  await expect(page.locator('.topbar .title')).toHaveText('Reading list')
  await expect(page.locator('textarea[aria-label=Message]')).toHaveValue('Look at this\n\nhttps://example.com/article')
  await expect(page.getByText('You said:')).toHaveCount(0)
})

test('share a picture into a new chat and send it', async ({ page }) => {
  await page.addInitScript(fakeShell)
  await login(page)
  await openChat(page, 'Welcome to the mock')
  await shareFromAndroid(page, { text: '', files: [{ name: 'screenshot.png', mime: 'image/png', base64: PNG_1PX }], skipped: ['huge-video.mp4'] })
  const sheet = page.getByTestId('share-sheet')
  await expect(sheet).toContainText('screenshot.png')
  await expect(sheet).toContainText('huge-video.mp4')
  await sheet.getByTestId('share-new').click()
  await expect(page.locator('.topbar .title')).toHaveText('New chat')
  // The picture is attached in the new chat's box (and not in the chat we came from).
  await expect(page.locator('.composer img, [data-testid=composer] img').first()).toBeVisible()
  await page.fill('textarea[aria-label=Message]', 'what is this?')
  await page.click('button[aria-label=Send]')
  await expect(page.getByText('I received 1 image(s).')).toBeVisible({ timeout: 15_000 })
})
