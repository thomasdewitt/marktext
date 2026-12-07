import path from 'path'
import { URL_REG } from '../config'

/**
 * What a link written in a document points at.
 *
 * @param {string} href The link's target as written (`https://…`, `mailto:…`, `notes/other.md#part`, `my%20file.pdf`).
 * @param {string|null} dirname The folder of the document the link is in; null for a document not saved yet.
 * @returns {{ external: string } | { pathname: string, fragment: string } | null}
 *   An address for the system's browser or mail program; or a file on this
 *   machine, with the part after `#` (or ''); or null for a target that is
 *   not opened: another scheme (`file://`, `javascript:`…), or a relative
 *   path with no folder to start from.
 */
export const linkTarget = (href, dirname) => {
  const target = typeof href === 'string' ? href.trim() : ''
  if (!target) return null
  if (URL_REG.test(target) || /^mailto:[^\s]+@[^\s]+$/i.test(target)) return { external: target }
  // A drive letter (C:\notes) is a path, not a scheme.
  if (/^[a-z][a-z0-9+.-]+:/i.test(target) && !/^[a-z]:[\\/]/i.test(target)) return null

  const hash = target.indexOf('#')
  const written = hash < 0 ? target : target.slice(0, hash)
  const fragment = hash < 0 ? '' : target.slice(hash + 1)
  if (!written) return null
  let file = written
  try {
    file = decodeURI(written)
  } catch {
    // Not percent-encoded after all (a lone % in a file name): the name as written.
  }
  if (path.isAbsolute(file)) return { pathname: path.normalize(file), fragment }
  if (!dirname) return null
  return { pathname: path.normalize(path.join(dirname, file)), fragment }
}
