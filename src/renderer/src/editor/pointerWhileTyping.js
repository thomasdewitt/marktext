// The mouse pointer is hidden while typing and comes back when the mouse moves,
// as macOS does for its own text views. Chromium does that on macOS already;
// on Linux nothing does, so the editor does it for the whole window by a class
// on the root element (the rule is in assets/styles/index.css).
//
// A key with Ctrl, Cmd or Alt held is a shortcut, not typing, and a modifier
// alone is neither: those leave the pointer as it is. Only a mousemove that
// changes the pointer's place on the screen brings it back, since Chromium can
// send one with no movement when the page under a still pointer changes.

import { ViewPlugin } from '@codemirror/view'

const HIDDEN = 'mt-pointer-hidden'
const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'AltGraph', 'Fn', 'OS'])

export const pointerWhileTyping = ViewPlugin.fromClass(
  class {
    constructor(view) {
      this.root = view.dom.ownerDocument.documentElement
      this.document = view.dom.ownerDocument
      this.last = null // { x, y } on the screen at the last mousemove
      this.onMouseMove = (event) => {
        const moved = !this.last || this.last.x !== event.screenX || this.last.y !== event.screenY
        this.last = { x: event.screenX, y: event.screenY }
        if (moved) this.show()
      }
      this.onShow = () => this.show()
      this.document.addEventListener('mousemove', this.onMouseMove, true)
      this.document.addEventListener('mousedown', this.onShow, true)
    }

    show() {
      this.root.classList.remove(HIDDEN)
    }

    keyDown(event) {
      if (event.ctrlKey || event.metaKey || event.altKey || MODIFIERS.has(event.key)) return
      this.root.classList.add(HIDDEN)
    }

    destroy() {
      this.show()
      this.document.removeEventListener('mousemove', this.onMouseMove, true)
      this.document.removeEventListener('mousedown', this.onShow, true)
    }
  },
  {
    eventObservers: {
      keydown(event) {
        this.keyDown(event)
      }
    }
  }
)
