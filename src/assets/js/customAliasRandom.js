import { SHARED_DOMAINS } from './constants.js'

/** Characters shared domain custom aliases always get from the server. */
export const SHARED_DOMAIN_RANDOM_LENGTH = 5

/**
 * The account's "Random Characters on Custom Aliases" setting, from /account-details.
 * The server only applies it to subscribed accounts.
 * @param {object} account `data` from /api/v1/account-details
 * @returns {{ enabled: boolean, length: number }}
 */
export function parseCustomAliasRandom(account) {
  const subscribed = Boolean(account?.subscription) && account.subscription !== 'free'
  const length = Number(account?.custom_alias_random_length)
  return {
    enabled: Boolean(account?.custom_alias_random_characters) && subscribed,
    length: Number.isInteger(length) ? Math.max(1, Math.min(10, length)) : 5,
  }
}

/**
 * How many random characters the server will add to a custom alias on this domain, or 0.
 * @param {string} domain
 * @param {{ enabled: boolean, length: number } | null} customAliasRandom
 */
export function serverRandomLength(domain, customAliasRandom) {
  if (SHARED_DOMAINS.includes(domain)) return SHARED_DOMAIN_RANDOM_LENGTH
  return customAliasRandom?.enabled ? customAliasRandom.length : 0
}

/**
 * Local part for the "Domain with random extension" autofill. When the server
 * adds its own random characters, the extension leaves them off so the alias
 * does not get two suffixes.
 */
export function randomAutoFill(sld, serverAddsRandom) {
  if (!sld) return ''
  return serverAddsRandom ? sld : `${sld}.${Math.random().toString(36).substring(2, 5)}`
}
