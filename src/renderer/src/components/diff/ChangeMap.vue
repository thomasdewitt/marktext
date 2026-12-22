<template>
  <div ref="rootRef" class="change-map" data-testid="change-map" @mousedown.prevent="startDrag">
    <canvas ref="canvasRef"></canvas>
    <div class="change-map-view" :style="{ top: `${box.top}px`, height: `${box.height}px` }"></div>
  </div>
</template>

<script setup>
// The whole document in small, with what differs marked: a click goes there,
// a drag scrolls. A long document is squeezed into the height there is.

import { onBeforeUnmount, onMounted, reactive, ref } from 'vue'

const props = defineProps({
  // () => { editor, places, scrollTo }: the editor to draw, the differences as
  // `compare().places()` gives them, and what scrolls it. Null while there is none.
  source: { type: Function, required: true }
})

const LARGEST_SCALE = 0.13
const rootRef = ref(null)
const canvasRef = ref(null)
const box = reactive({ top: 0, height: 0 })
let scale = LARGEST_SCALE
let drawTimer = null

const colour = (name) => getComputedStyle(rootRef.value).getPropertyValue(name).trim()

const draw = () => {
  drawTimer = null
  const root = rootRef.value
  const source = props.source()
  if (!root || !source) return
  const { view } = source.editor
  const { clientWidth: width, clientHeight: height } = root
  if (!width || !height) return
  const canvas = canvasRef.value
  const ratio = window.devicePixelRatio || 1
  canvas.width = width * ratio
  canvas.height = height * ratio
  const paint = canvas.getContext('2d')
  paint.scale(ratio, ratio)
  paint.clearRect(0, 0, width, height)

  // The room below the last line is not part of the document.
  const { doc } = view.state
  const length = Math.max(1, view.lineBlockAt(doc.length).bottom)
  scale = Math.min(LARGEST_SCALE, height / length)

  // Each row of text as a faint bar as long as the row.
  const rowHeight = view.defaultLineHeight
  const perRow = Math.max(20, view.contentDOM.clientWidth / view.defaultCharacterWidth)
  const left = 7
  const room = width - left - 5
  paint.fillStyle = colour('--editorColor30')
  let drawnTo = -1
  for (let pos = 0; pos <= doc.length; ) {
    const { from, to, length: letters } = doc.lineAt(pos)
    pos = to + 1
    if (!letters) continue
    const { top } = view.lineBlockAt(from)
    for (let row = 0; row * perRow < letters; row++) {
      const y = (top + row * rowHeight) * scale
      if (y < drawnTo + 1) continue // squeezed: one bar for several rows
      paint.fillRect(left, y, Math.min(1, (letters - row * perRow) / perRow) * room, Math.max(0.7, rowHeight * scale * 0.45))
      drawnTo = y
    }
  }
  for (const { top, bottom, added, removed } of source.places) {
    const y = top * scale
    const size = Math.max(2, (bottom - top) * scale)
    // The old version's colour on one half, the new one's on the other.
    paint.fillStyle = colour('--diffOldMark')
    if (removed) paint.fillRect(added ? width / 2 : 0, y, added ? width / 2 : width, size)
    paint.fillStyle = colour('--diffNewMark')
    if (added) paint.fillRect(0, y, removed ? width / 2 : width, size)
  }
  frameView()
}

/** Draw anew, once things have been still for a moment. */
const redraw = () => {
  if (drawTimer === null) drawTimer = setTimeout(draw, 60)
}

/** Put the frame over the part of the document in view. */
const frameView = () => {
  const source = props.source()
  if (!source) return
  const { scrollDOM } = source.editor.view
  box.top = scrollDOM.scrollTop * scale
  box.height = Math.max(8, scrollDOM.clientHeight * scale)
}

const scrollTo = (clientY, grip) => {
  const source = props.source()
  if (!source) return
  const y = clientY - rootRef.value.getBoundingClientRect().top - grip
  source.scrollTo(y / scale)
}

let stopDrag = null
const startDrag = (event) => {
  const y = event.clientY - rootRef.value.getBoundingClientRect().top
  // Taken by the frame, it moves with the pointer; elsewhere it jumps to be centred there.
  const inside = y >= box.top && y <= box.top + box.height
  const grip = inside ? y - box.top : box.height / 2
  if (!inside) scrollTo(event.clientY, grip)
  const onMove = (move) => scrollTo(move.clientY, grip)
  stopDrag = () => {
    window.removeEventListener('mousemove', onMove)
    window.removeEventListener('mouseup', stopDrag)
    stopDrag = null
  }
  window.addEventListener('mousemove', onMove)
  window.addEventListener('mouseup', stopDrag)
}

const resized = new ResizeObserver(redraw)
const night = window.matchMedia('(prefers-color-scheme: dark)')
onMounted(() => {
  resized.observe(rootRef.value)
  night.addEventListener('change', redraw)
})
onBeforeUnmount(() => {
  clearTimeout(drawTimer)
  resized.disconnect()
  night.removeEventListener('change', redraw)
  if (stopDrag) stopDrag()
})

defineExpose({ redraw, frameView })
</script>

<style scoped>
.change-map {
  position: relative;
  flex: none;
  height: 100%;
  overflow: hidden;
  border-left: 1px solid var(--editorColor10);
  cursor: default;
}
.change-map canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.change-map-view {
  position: absolute;
  left: 0;
  right: 0;
  background: var(--editorColor10);
}
.change-map:hover .change-map-view {
  background: var(--editorColor10);
  box-shadow: inset 0 0 0 1px var(--editorColor30);
}
</style>
