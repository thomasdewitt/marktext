import darkTheme from '../assets/themes/dark.theme.css?inline'
import graphiteTheme from '../assets/themes/graphite.theme.css?inline'
import materialDarkTheme from '../assets/themes/material-dark.theme.css?inline'
import oneDarkTheme from '../assets/themes/one-dark.theme.css?inline'
import siennaDarkTheme from '../assets/themes/sienna-dark.theme.css?inline'
import siennaLightTheme from '../assets/themes/sienna-light.theme.css?inline'
import ulyssesTheme from '../assets/themes/ulysses.theme.css?inline'

import darkPrismTheme from '../assets/themes/prismjs/dark.theme.css?inline'
import oneDarkPrismTheme from '../assets/themes/prismjs/one-dark.theme.css?inline'

export const dark = () => {
  return darkTheme + '\n' + darkPrismTheme
}

export const graphite = () => {
  return graphiteTheme
}

export const materialDark = () => {
  return materialDarkTheme + '\n' + darkPrismTheme
}

export const oneDark = () => {
  return oneDarkTheme + '\n' + oneDarkPrismTheme
}

export const siennaDark = () => {
  return siennaDarkTheme + '\n' + darkPrismTheme
}

export const siennaLight = () => {
  return siennaLightTheme
}

export const ulysses = () => {
  return ulyssesTheme
}
