import { h, iconVNode } from '../snabbdom'
import { CLASS_OR_ID } from '../../../config'
import htmlIcon from '../../../assets/pngicon/html/2.png'

export const renderEditIcon = () => {
  const selector = `a.${CLASS_OR_ID.AG_CONTAINER_ICON}`
  return h(selector, {
    attrs: {
      contenteditable: 'false'
    }
  }, iconVNode(htmlIcon))
}
