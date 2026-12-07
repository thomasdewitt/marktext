import { isUtf8 } from 'buffer'

// Byte Order Mark's to detect endianness and encoding.
const BOM_ENCODINGS = {
  utf8: [0xef, 0xbb, 0xbf],
  utf16be: [0xfe, 0xff],
  utf16le: [0xff, 0xfe]
}

const checkSequence = (buffer, sequence) => {
  if (buffer.length < sequence.length) {
    return false
  }
  return sequence.every((v, i) => v === buffer[i])
}

// What a file's bytes are written in. A byte order mark says; without one the
// file is UTF-8 if its bytes are valid UTF-8, and otherwise read as Latin-1
// (older LaTeX papers with inputenc's latin1). Latin-1 maps every byte to one
// character, so such a file is saved with the bytes it had, whatever one-byte
// encoding it was really in.
export const guessEncoding = (buffer) => {
  for (const [key, value] of Object.entries(BOM_ENCODINGS)) {
    if (checkSequence(buffer, value)) {
      return { encoding: key, isBom: true }
    }
  }
  return { encoding: isUtf8(buffer) ? 'utf8' : 'latin1', isBom: false }
}
