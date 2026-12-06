import { filter } from 'fuzzaldrin'
import 'codemirror/addon/edit/closebrackets'
import 'codemirror/addon/edit/closetag'
import 'codemirror/addon/selection/active-line'
import 'codemirror/mode/meta'
import codeMirror from 'codemirror/lib/codemirror'

import loadmode from './loadmode'
import overlayMode from './overlayMode'
import multiplexMode from './mltiplexMode'
import languages from './modes'
import 'codemirror/lib/codemirror.css'
import './index.css'
import 'codemirror/theme/railscasts.css'

loadmode(codeMirror)
overlayMode(codeMirror)
multiplexMode(codeMirror)
window.CodeMirror = codeMirror

const modes = codeMirror.modeInfo
codeMirror.modeURL = '../../../../node_modules/codemirror/mode/%N/%N.js'

const getModeFromName = (name) => {
  let result = null
  const lang = languages.filter((lang) => lang.name === name)[0]
  if (lang) {
    const { name, mode, mime } = lang
    const matched = modes.filter((m) => {
      if (m.mime) {
        if (Array.isArray(m.mime) && m.mime.indexOf(mime) > -1 && m.mode === mode) {
          return true
        } else if (typeof m.mime === 'string' && m.mime === mime && m.mode === mode) {
          return true
        }
      }
      if (Array.isArray(m.mimes) && m.mimes.indexOf(mime) > -1 && m.mode === mode) {
        return true
      }
      return false
    })
    if (matched.length && typeof matched[0] === 'object') {
      result = {
        name,
        mode: matched[0]
      }
    }
  }
  return result
}

export const search = (text) => {
  const matchedLangs = filter(languages, text, { key: 'name' })
  return matchedLangs.map(({ name }) => getModeFromName(name)).filter((lang) => !!lang)
}

export const setCursorAtFirstLine = (cm) => {
  cm.focus()
  cm.setCursor(0, 0)
}

export const setMode = (doc, text) => {
  const m = getModeFromName(text)

  if (!m) {
    const errMsg = !text
      ? "You'd better provided a language mode when you create code block"
      : `${text} is not a valid language mode!`
    return Promise.reject(errMsg)
  }

  const { mode, mime } = m.mode
  return new Promise((resolve) => {
    codeMirror.requireMode(mode, () => {
      doc.setOption('mode', mime || mode)
      codeMirror.autoLoadMode(doc, mode)
      resolve(m)
    })
  })
}

export const setTextDirection = (cm, textDirection) => {
  cm.setOption('direction', textDirection)
}

export default codeMirror
