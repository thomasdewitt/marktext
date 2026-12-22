// The Element Plus components the templates use, and no others: the whole
// library is over a megabyte of script for every window to read. Registering
// one registers its parts too (ElSelect brings ElOption).

import {
  ElAutocomplete,
  ElButton,
  ElCol,
  ElDialog,
  ElInput,
  ElInputNumber,
  ElRadio,
  ElRow,
  ElSelect,
  ElSlider,
  ElSwitch,
  ElTable,
  ElTabs,
  ElTooltip
} from 'element-plus'
import 'element-plus/dist/index.css'

const COMPONENTS = [
  ElAutocomplete,
  ElButton,
  ElCol,
  ElDialog,
  ElInput,
  ElInputNumber,
  ElRadio,
  ElRow,
  ElSelect,
  ElSlider,
  ElSwitch,
  ElTable,
  ElTabs,
  ElTooltip
]

export default {
  install: (app) => {
    for (const component of COMPONENTS) app.use(component)
  }
}
