import { THEME_STYLE_ID, COMMON_STYLE_ID, DEFAULT_CODE_FONT_FAMILY } from '../config'
import siennaLight from '../assets/themes/sienna-light.theme.css?inline'
import siennaDark from '../assets/themes/sienna-dark.theme.css?inline'
import darkPrism from '../assets/themes/prismjs/dark.theme.css?inline'

// The colours follow the system's light or dark setting: Sienna Light or
// Sienna Dark. Electron answers prefers-color-scheme from nativeTheme, so the
// Appearance preference (src/main/app) decides it when it is not "system",
// and every window changes over by itself when the setting does. Neither
// applies to printing, which keeps the plain light look.
const themeCss = () =>
  `@media screen and (prefers-color-scheme: light) {\n${siennaLight}\n}\n` +
  `@media screen and (prefers-color-scheme: dark) {\n${siennaDark}\n${darkPrism}\n}\n`

export const addThemeStyle = () => {
  let themeStyleEle = document.querySelector(`#${THEME_STYLE_ID}`)
  if (!themeStyleEle) {
    themeStyleEle = document.createElement('style')
    themeStyleEle.id = THEME_STYLE_ID
    document.head.appendChild(themeStyleEle)
  }
  themeStyleEle.innerHTML = themeCss()
}

export const addCommonStyle = (options) => {
  const { codeFontFamily, codeFontSize, hideScrollbar } = options
  let sheet = document.querySelector(`#${COMMON_STYLE_ID}`)
  if (!sheet) {
    sheet = document.createElement('style')
    sheet.id = COMMON_STYLE_ID
    document.head.appendChild(sheet)
  }

  let scrollbarStyle = ''
  if (hideScrollbar) {
    scrollbarStyle = '::-webkit-scrollbar {display: none;}'
  }

  sheet.innerHTML = `${scrollbarStyle}
span code,
td code,
th code,
code,
code[class*="language-"] {
font-family: ${codeFontFamily}, ${DEFAULT_CODE_FONT_FAMILY};
font-size: ${codeFontSize}px;
}
`
}

export const addCustomStyle = (options) => {
  const { customCss } = options
  if (!customCss) return

  let customStyleEle = document.querySelector('#custom-styles')
  if (!customStyleEle) {
    customStyleEle = document.createElement('style')
    customStyleEle.id = 'custom-styles'
    document.head.appendChild(customStyleEle)
  }
  customStyleEle.innerHTML = customCss
}

// Append common sheet and theme at the end of head - order is important.
export const addStyles = (options) => {
  addThemeStyle()
  addCommonStyle(options)
}
