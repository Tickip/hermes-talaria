import { expect, test } from '@playwright/test'
import { login, openChat, resetMock, send, GATEWAY } from './helpers'

test.beforeEach(async ({ request }) => resetMock(request))

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

test('pasting a picture into the message box attaches it', async ({ page, request }) => {
  await login(page)
  await openChat(page, 'Welcome to the mock')
  const box = page.locator('textarea[aria-label=Message]')
  await box.click()
  await box.evaluate((el, b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
    const dt = new DataTransfer()
    dt.items.add(new File([bytes], '', { type: 'image/png' })) // screenshots arrive unnamed
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  }, PNG)
  await expect(page.getByTestId('pending-files').locator('img')).toHaveCount(1)
  await expect(box).toHaveValue('') // the picture is not pasted as text
  await box.fill('what is this')
  await page.click('button[aria-label=Send]')
  await expect(page.getByText('I received 1 image(s).')).toBeVisible()
  const state = await (await request.get('/__mock/state')).json()
  expect(state.attachments[0].filename).toMatch(/^pasted-.*\.png$/)
})

test('plain text still pastes normally', async ({ page }) => {
  await login(page)
  await openChat(page, 'Welcome to the mock')
  const box = page.locator('textarea[aria-label=Message]')
  await box.click()
  await box.evaluate((el) => {
    const dt = new DataTransfer()
    dt.setData('text/plain', 'hello')
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  })
  await expect(page.getByTestId('pending-files')).toHaveCount(0)
})

test('send a text file and a PDF', async ({ page, request }) => {
  await login(page)
  await openChat(page, 'Welcome to the mock')
  await page.getByTestId('file-input').setInputFiles([
    { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('some notes') },
    { name: 'paper.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 fake') },
  ])
  await expect(page.getByTestId('pending-files')).toContainText('notes.txt')
  await expect(page.getByTestId('pending-files')).toContainText('paper.pdf')
  await send(page, 'read these')
  // The session gateway has no pdf.attach: a PDF goes up like any other file there.
  const refs = GATEWAY ? '[files: /home/hermes/uploads/notes.txt, /home/hermes/uploads/paper.pdf]' : '[files: /home/hermes/uploads/notes.txt]'
  await expect(page.getByText(refs).first()).toBeVisible()
  await expect(page.locator('.working')).toHaveCount(0)
  // After the chat reloads from Hermes, the sent file shows as a label, not a raw @file: path.
  const lastUser = page.getByTestId('msg-user').last()
  await expect(lastUser).toContainText('notes.txt')
  await expect(lastUser).not.toContainText('@file:')
  const state = await (await request.get('/__mock/state')).json()
  expect(state.attachments.map((a: { kind?: string; filename: string }) => [a.kind, a.filename])).toEqual([
    ['file', 'notes.txt'],
    [GATEWAY ? 'file' : 'pdf', 'paper.pdf'],
  ])
})

test('drafts survive switching chats and reloading', async ({ page, request }) => {
  await request.post('/__mock/seed?messages=2&title=Other')
  await login(page)
  await openChat(page, 'Welcome to the mock')
  await page.fill('textarea[aria-label=Message]', 'half-typed thought')
  await page.waitForTimeout(500)
  await page.getByRole('button', { name: 'Back to chats' }).click()
  await openChat(page, 'Other')
  await expect(page.locator('textarea[aria-label=Message]')).toHaveValue('')
  await page.getByRole('button', { name: 'Back to chats' }).click()
  await openChat(page, 'Welcome to the mock')
  await expect(page.locator('textarea[aria-label=Message]')).toHaveValue('half-typed thought')
  await page.reload()
  await expect(page.locator('textarea[aria-label=Message]')).toHaveValue('half-typed thought')
  await page.click('button[aria-label=Send]')
  await expect(page.getByText('You said: "half-typed thought"')).toBeVisible()
  await page.reload()
  await expect(page.locator('textarea[aria-label=Message]')).toHaveValue('')
})

test('timestamps and copying a reply', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await login(page)
  await openChat(page, 'Welcome to the mock')
  await expect(page.getByTestId('msg-time').first()).toBeVisible()
  await send(page, 'copy me')
  await expect(page.getByText('You said: "copy me"')).toBeVisible()
  await expect(page.locator('.working')).toHaveCount(0)
  await page.getByTestId('copy-reply').last().click()
  await expect(page.getByTestId('copy-reply').last()).toHaveText('Copied')
  const clip = await page.evaluate(() => navigator.clipboard.readText())
  expect(clip).toContain('You said: "copy me"')
})

test('a new chat starts empty after the last new chat was sent', async ({ page }) => {
  await login(page)
  await page.getByRole('button', { name: /New chat/ }).click()
  const box = page.locator('textarea[aria-label=Message]')
  await box.fill('first new chat message')
  await page.waitForTimeout(600) // the draft has been saved by now
  await page.click('button[aria-label=Send]')
  await expect(page.getByText('You said: "first new chat message"')).toBeVisible()
  await page.waitForTimeout(600)
  await page.getByRole('button', { name: 'Back to chats' }).click()
  await page.getByRole('button', { name: /New chat/ }).click()
  await expect(page.locator('.topbar .title')).toHaveText('New chat')
  await expect(box).toHaveValue('')
  // And after a reload too (drafts are stored on the device).
  await page.reload()
  await expect(page.locator('textarea[aria-label=Message]')).toHaveValue('')
})
