import browser from 'webextension-polyfill'

/**
 * Short-lived notes about sites, kept in storage.session. That area is held in
 * memory, cleared when the browser closes, and closed to content scripts. A
 * variable in the background script would be lost each time the browser stops
 * the idle worker, which Chrome does after about 30 seconds.
 */

/** The alias last used or created for a site: { [hostname]: email } */
export const RECENT_ALIASES = 'recentAliases'
/** The last search for a site's aliases: { [hostname]: [{ email, description }] } */
export const SITE_ALIASES = 'siteAliases'

/** For browsers without storage.session. Lasts as long as the script that holds it. */
const fallback = new Map()

function sessionArea() {
  try {
    return browser.storage.session || null
  } catch (_) {
    return null
  }
}

async function readStore(name) {
  const area = sessionArea()
  if (!area) return fallback.get(name) || {}
  try {
    const stored = await area.get(name)
    return (stored && stored[name]) || {}
  } catch (_) {
    return {}
  }
}

async function writeStore(name, entries) {
  const area = sessionArea()
  if (!area) {
    fallback.set(name, entries)
    return
  }
  try {
    await area.set({ [name]: entries })
  } catch (_) {}
}

/** The value saved for this site, or undefined when there is none or it is older than maxAgeMs. */
export async function readSiteEntry(name, hostname, maxAgeMs) {
  if (!hostname) return undefined
  const entries = await readStore(name)
  const entry = Object.hasOwn(entries, hostname) ? entries[hostname] : null
  if (!entry || Date.now() - entry.at > maxAgeMs) return undefined
  return entry.value
}

/** Save a value for this site. Entries older than maxAgeMs are dropped on the way. */
export async function writeSiteEntry(name, hostname, value, maxAgeMs) {
  if (!hostname) return
  const now = Date.now()
  const entries = await readStore(name)
  for (const [key, entry] of Object.entries(entries)) {
    if (!entry || now - entry.at > maxAgeMs) delete entries[key]
  }
  entries[hostname] = { value, at: now }
  await writeStore(name, entries)
}

/** Forget everything saved under these names, e.g. when the account changes. */
export async function clearSiteEntries(names) {
  names.forEach((name) => fallback.delete(name))
  const area = sessionArea()
  if (!area) return
  try {
    await area.remove(names)
  } catch (_) {}
}
