import {
  test,
  expect,
  openSignupPage,
  signedIn,
  alias,
  email,
  addyLog,
  storage,
  SIGNUP_URL,
} from './fixtures.js'

// The background and content scripts run together on https://github.com/signup.

const PICKER = '.addy-io-extension-picker'

/** Centre of the icon on a field, found from the page's light DOM or a shadow root */
async function iconCentre(page, fieldId) {
  return page.evaluate((id) => {
    const field =
      document.getElementById(id) || document.getElementById('host').shadowRoot.getElementById(id)
    const rect = field._addyWrapper.getBoundingClientRect()
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  }, fieldId)
}

async function clickIcon(page, fieldId = 'email') {
  const { x, y } = await iconCentre(page, fieldId)
  await page.mouse.click(x, y)
}

/**
 * Labels of the options on the page. The picker's shadow root is closed, so
 * they are read from Chromium's accessibility tree, as a screen reader would.
 */
async function pickerOptions(page) {
  const client = await page.context().newCDPSession(page)
  const { nodes } = await client.send('Accessibility.getFullAXTree')
  await client.detach()
  return nodes.filter((n) => !n.ignored && n.role?.value === 'option').map((n) => n.name?.value)
}

const fieldValue = (page, id = 'email') => page.locator(`#${id}`).inputValue()
const aliasPosts = (api) =>
  api.requests.filter((r) => r.method === 'POST' && r.path === '/api/v1/aliases')
const aliasSearches = (api) =>
  api.requests.filter((r) => r.method === 'GET' && r.path === '/api/v1/aliases')
const pressShortcut = (page, times = 1) =>
  page.evaluate((n) => {
    for (let i = 0; i < n; i++) {
      window.browser.commands.onCommand._listeners.forEach((l) => l('create_and_copy_alias'))
    }
  }, times)

test('adds the icon to fields in the page, a shadow root, a dialog and later fields', async ({
  page,
  api,
}) => {
  await openSignupPage(page)

  const hasIcon = (selector) =>
    page.evaluate((s) => {
      const field =
        document.querySelector(s) || document.getElementById('host').shadowRoot.querySelector(s)
      return Boolean(field && field._addyWrapper)
    }, selector)

  expect(await hasIcon('#email')).toBe(true)
  await expect.poll(() => hasIcon('#shadow-email')).toBe(true)

  await page.evaluate(() => document.getElementById('dialog').showModal())
  await expect
    .poll(() =>
      page.evaluate(() => Boolean(document.querySelector('#dialog .addy-io-extension-wrapper')))
    )
    .toBe(true)
  await page.evaluate(() => document.getElementById('dialog').close())

  await page.evaluate(() => {
    const input = document.createElement('input')
    input.id = 'late-email'
    input.type = 'email'
    document.getElementById('later').appendChild(input)
  })
  await expect.poll(() => hasIcon('#late-email')).toBe(true)
})

test('hides the icon while its field is hidden in place, e.g. a closed modal', async ({
  page,
  api,
}) => {
  await openSignupPage(page)
  const modalIconVisible = () =>
    page.evaluate(() => {
      const wrapper = document.getElementById('modal-email')._addyWrapper
      return Boolean(wrapper) && wrapper.style.visibility === 'visible'
    })
  const setModal = (style) =>
    page.evaluate((s) => Object.assign(document.getElementById('modal').style, s), style)

  await expect.poll(modalIconVisible).toBe(true)

  await setModal({ visibility: 'hidden' })
  await expect.poll(modalIconVisible).toBe(false)
  await setModal({ visibility: '' })
  await expect.poll(modalIconVisible).toBe(true)

  await setModal({ opacity: '0' })
  await expect.poll(modalIconVisible).toBe(false)
  await setModal({ opacity: '' })
  await expect.poll(modalIconVisible).toBe(true)

  // Other fields keep theirs
  expect(
    await page.evaluate(() => document.getElementById('email')._addyWrapper.style.visibility)
  ).toBe('visible')
})

test('works without context menus or commands, as on Firefox for Android', async ({
  page,
  api,
}) => {
  // Filling the field needs the background script, which must have loaded without them
  await openSignupPage(page, { missingApis: ['contextMenus', 'commands'] })
  await clickIcon(page)
  await expect.poll(() => fieldValue(page)).toBe('new1@addy.io')
})

test('reports a missing alias domain instead of failing silently', async ({ page, api }) => {
  await openSignupPage(page, { local: signedIn({ domain: '' }) })
  await clickIcon(page)

  await expect
    .poll(async () => (await addyLog(page)).notifications)
    .toEqual(['Not logged in or missing settings. Open the addy.io extension to sign in.'])
  expect(await fieldValue(page)).toBe('')
  expect(aliasPosts(api)).toHaveLength(0)
})

test('ignores clicks made by page scripts', async ({ page, api }) => {
  api.aliases = [alias({ description: 'github.com' })]
  await openSignupPage(page)

  await page.evaluate(() => document.querySelector('.addy-io-extension-icon').click())
  await page.waitForTimeout(300)

  expect((await addyLog(page)).sentMessages).not.toContain('FIND_ALIASES_FOR_INPUT')
  expect(await fieldValue(page)).toBe('')
  await expect(page.locator(PICKER)).toHaveCount(0)
})

test('creates and fills an alias when the site has none', async ({ page, api }) => {
  await openSignupPage(page)
  await clickIcon(page)

  await expect.poll(() => fieldValue(page)).toBe('new1@addy.io')
  // Filled through the native setter, so React-style value tracking sees it
  expect(await page.evaluate(() => window.__reactChanges)).toEqual(['new1@addy.io'])
  expect(aliasPosts(api)[0].body).toMatchObject({ description: 'github.com' })
  await expect(page.locator(PICKER)).toHaveCount(0)
})

test.describe('picker', () => {
  const newest = alias({ description: 'github.com' })
  const lookalike = alias({ description: 'notes about github.com' })
  // Made with the "domain" custom local part option, so it has no description
  const older = alias({ local_part: 'github.com' })

  test("lists only this site's aliases and fills the one picked", async ({ page, api }) => {
    api.aliases = [newest, lookalike, older]
    await openSignupPage(page)
    await clickIcon(page)

    await expect(page.locator(PICKER)).toBeVisible()
    expect(await pickerOptions(page)).toEqual([email(newest), email(older), 'Create new alias'])

    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')

    await expect.poll(() => fieldValue(page)).toBe(email(older))
    await expect(page.locator(PICKER)).toHaveCount(0)
    expect(aliasPosts(api)).toHaveLength(0)
  })

  test('shows a description only when it says more than the site name', async ({ page, api }) => {
    const work = alias({ description: 'github.com work account' })
    const www = alias({ description: 'www.github.com' })
    api.aliases = [work, newest, www]
    await openSignupPage(page)
    await clickIcon(page)

    await expect(page.locator(PICKER)).toBeVisible()
    expect(await pickerOptions(page)).toEqual([
      `${email(work)}, github.com work account`,
      email(newest),
      email(www),
      'Create new alias',
    ])

    // Picking the row with a description still fills just the address
    await page.keyboard.press('Enter')
    await expect.poll(() => fieldValue(page)).toBe(email(work))
  })

  test('"Create new alias" makes a new alias even though some exist', async ({ page, api }) => {
    api.aliases = [newest]
    await openSignupPage(page)
    await clickIcon(page)
    await expect(page.locator(PICKER)).toBeVisible()

    // The last row of the list
    const box = await page.locator(PICKER).boundingBox()
    await page.mouse.click(box.x + 40, box.y + box.height - 15)

    await expect.poll(() => fieldValue(page)).toBe('new1@addy.io')
    expect(aliasPosts(api)).toHaveLength(1)
  })

  test('opens from the keyboard and Escape returns focus to the field', async ({ page, api }) => {
    api.aliases = [newest]
    await openSignupPage(page)

    await page.evaluate(() => document.getElementById('email')._addyWrapper.firstChild.focus())
    await page.keyboard.press('Enter')
    await expect(page.locator(PICKER)).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(page.locator(PICKER)).toHaveCount(0)
    await expect(page.locator('#email')).toBeFocused()
    expect(await fieldValue(page)).toBe('')
  })

  test('closes when the icon is clicked again or the page is clicked', async ({ page, api }) => {
    api.aliases = [newest]
    await openSignupPage(page)

    await clickIcon(page)
    await expect(page.locator(PICKER)).toBeVisible()
    await clickIcon(page)
    await expect(page.locator(PICKER)).toHaveCount(0)

    await clickIcon(page)
    await expect(page.locator(PICKER)).toBeVisible()
    await page.mouse.click(350, 20)
    await expect(page.locator(PICKER)).toHaveCount(0)
    expect(await fieldValue(page)).toBe('')
  })

  test('remembers an alias just created on this page', async ({ page, api }) => {
    await openSignupPage(page)
    await clickIcon(page)
    await expect.poll(() => fieldValue(page)).toBe('new1@addy.io')

    // New aliases can take a moment to appear in search, so hide it there
    api.aliases = []
    await clickIcon(page, 'shadow-email')
    await expect(page.locator(PICKER)).toBeVisible()
    expect(await pickerOptions(page)).toEqual(['new1@addy.io', 'Create new alias'])
  })

  test('is skipped when alias reuse is turned off', async ({ page, api }) => {
    api.aliases = [newest]
    await openSignupPage(page, {
      local: signedIn(),
      sync: { reuseExistingAlias: false },
    })
    await clickIcon(page)

    await expect.poll(() => fieldValue(page)).toBe('new1@addy.io')
    await expect(page.locator(PICKER)).toHaveCount(0)
  })
})

test('turning the icon off and on brings it back in a shadow root', async ({ page, api }) => {
  await openSignupPage(page)
  const shadowHasIcon = () =>
    page.evaluate(() =>
      Boolean(
        document.getElementById('host').shadowRoot.getElementById('shadow-email')._addyWrapper
      )
    )
  await expect.poll(shadowHasIcon).toBe(true)

  await page.evaluate(() => window.browser.storage.sync.set({ showIconInEmailFields: false }))
  await expect(page.locator('.addy-io-extension-wrapper')).toHaveCount(0)

  await page.evaluate(() => window.browser.storage.sync.set({ showIconInEmailFields: true }))
  await expect.poll(shadowHasIcon).toBe(true)
})

test('the shortcut copies the newest site alias in the top frame only', async ({ page, api }) => {
  const site = alias({ description: 'github.com' })
  api.aliases = [site]
  await openSignupPage(page)

  await pressShortcut(page)

  await expect.poll(async () => (await addyLog(page)).tabMessages.length).toBe(1)
  const { tabMessages, notifications } = await addyLog(page)
  expect(tabMessages[0]).toMatchObject({
    message: { type: 'COPY_TO_CLIPBOARD', text: email(site) },
    options: { frameId: 0 },
  })
  await expect
    .poll(async () => (await addyLog(page)).notifications)
    .toEqual([`Existing alias copied: ${email(site)}`])
  expect(aliasPosts(api)).toHaveLength(0)
})

test('the shortcut says so when the page could not copy the alias', async ({ page, api }) => {
  const site = alias({ description: 'github.com' })
  api.aliases = [site]
  // Notifications are off, but a failed copy is still reported
  await openSignupPage(page, { sync: { showAliasCreatedNotification: false } })
  await page.evaluate(() => (document.execCommand = () => false))

  await pressShortcut(page)

  await expect
    .poll(async () => (await addyLog(page)).notifications)
    .toEqual([`Could not copy ${email(site)} on this page. Open the addy.io extension to copy it.`])
})

test('the shortcut says so when a new alias could not be copied', async ({ page, api }) => {
  await openSignupPage(page)
  await page.evaluate(() => (document.execCommand = () => false))

  await pressShortcut(page)

  await expect
    .poll(async () => (await addyLog(page)).notifications)
    .toEqual(['Alias created but not copied: new1@addy.io. Open the addy.io extension to copy it.'])
})

test('the shortcut puts focus back where it was after copying', async ({ page, api }) => {
  api.aliases = [alias({ description: 'github.com' })]
  await openSignupPage(page)
  await page.locator('#email').focus()

  await pressShortcut(page)

  await expect.poll(async () => (await addyLog(page)).notifications.length).toBe(1)
  await expect(page.locator('#email')).toBeFocused()
  await expect(page.locator('textarea')).toHaveCount(0)
})

test('pressing the shortcut twice creates one alias and one notification', async ({
  page,
  api,
}) => {
  await openSignupPage(page)

  await pressShortcut(page, 2)

  await expect
    .poll(async () => (await addyLog(page)).notifications)
    .toEqual(['Alias created: new1@addy.io'])
  await page.waitForTimeout(300)
  expect(aliasPosts(api)).toHaveLength(1)
  expect((await addyLog(page)).notifications).toHaveLength(1)
})

test('loading a page does not message the background script', async ({ page, api }) => {
  await openSignupPage(page)
  await expect(page.locator('.addy-io-extension-icon').first()).toHaveAttribute(
    'src',
    /^data:image\/svg\+xml;base64,/
  )
  expect((await addyLog(page)).sentMessages).toEqual([])
  expect(api.requests).toEqual([])
})

test.describe('site memory', () => {
  const site = alias({ description: 'github.com' })

  test("reuses a site's alias search for a second field", async ({ page, api }) => {
    api.aliases = [site]
    await openSignupPage(page)

    await clickIcon(page)
    await expect(page.locator(PICKER)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator(PICKER)).toHaveCount(0)

    await clickIcon(page, 'shadow-email')
    await expect(page.locator(PICKER)).toBeVisible()
    expect(await pickerOptions(page)).toEqual([email(site), 'Create new alias'])
    expect(aliasSearches(api)).toHaveLength(1)
  })

  test('does not keep a search that failed', async ({ page, api }) => {
    api.aliases = [site]
    const search = api.handlers.get('GET /api/v1/aliases')
    let fail = true
    api.on('GET /api/v1/aliases', (route, ...rest) =>
      fail ? route.fulfill({ status: 500, body: '' }) : search(route, ...rest)
    )
    await openSignupPage(page)

    // The lookup failed, so a new alias is made
    await clickIcon(page)
    await expect.poll(() => fieldValue(page)).toBe('new1@addy.io')

    fail = false
    await clickIcon(page, 'shadow-email')
    await expect(page.locator(PICKER)).toBeVisible()
    expect(await pickerOptions(page)).toEqual(['new1@addy.io', email(site), 'Create new alias'])
  })

  test('keeps a new alias in session storage, outside the background script', async ({
    page,
    api,
  }) => {
    await openSignupPage(page)
    await clickIcon(page)
    await expect.poll(() => fieldValue(page)).toBe('new1@addy.io')

    const session = await storage(page, 'session')
    expect(session.recentAliases['github.com'].value).toBe('new1@addy.io')
    expect(session.siteAliases['github.com'].value).toEqual([])
  })

  test('is forgotten when the account changes', async ({ page, api }) => {
    api.aliases = [site]
    await openSignupPage(page)
    await clickIcon(page)
    await expect(page.locator(PICKER)).toBeVisible()
    expect(Object.keys(await storage(page, 'session'))).toEqual(['siteAliases'])

    await page.evaluate(() => window.browser.storage.local.set({ apiToken: 'b'.repeat(44) }))
    await expect.poll(async () => Object.keys(await storage(page, 'session'))).toEqual([])
  })

  test('works in a browser without session storage', async ({ page, api }) => {
    await openSignupPage(page, { missingStorageAreas: ['session'] })
    await clickIcon(page)
    await expect.poll(() => fieldValue(page)).toBe('new1@addy.io')

    api.aliases = []
    await clickIcon(page, 'shadow-email')
    await expect(page.locator(PICKER)).toBeVisible()
    expect(await pickerOptions(page)).toEqual(['new1@addy.io', 'Create new alias'])
  })
})

test('a tab in the background is left alone until it is shown', async ({ page, api }) => {
  await page.addInitScript(
    (config) => {
      window.__addyTest = config
      window.__hidden = true
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__hidden })
    },
    { local: signedIn() }
  )
  await page.goto(SIGNUP_URL)

  // Fields added while hidden are not scanned either
  await page.evaluate(() => {
    const input = document.createElement('input')
    input.id = 'late-email'
    input.type = 'email'
    document.getElementById('later').appendChild(input)
  })
  await page.waitForTimeout(500)
  await expect(page.locator('.addy-io-extension-wrapper')).toHaveCount(0)

  await page.evaluate(() => {
    window.__hidden = false
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(page.locator('.addy-io-extension-icon').first()).toBeVisible()
  await expect
    .poll(() => page.evaluate(() => Boolean(document.getElementById('late-email')._addyWrapper)))
    .toBe(true)
})
