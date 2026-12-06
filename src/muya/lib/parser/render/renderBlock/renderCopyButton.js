import { h, iconVNode } from '../snabbdom'
import copyIcon from '../../../assets/pngicon/copy/2.png'

const renderCopyButton = (t) => {
  const selector = 'a.ag-code-copy'
  return h(selector, {
    attrs: {
      title: t('editor.copyContent'),
      contenteditable: 'false'
    }
  }, iconVNode(copyIcon))
}

export default renderCopyButton
