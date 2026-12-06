import { renderMath } from './displayMath'

export default function inlineMath (h, cursor, block, token, outerClass) {
  return renderMath.call(this, h, cursor, block, token, outerClass, false)
}
