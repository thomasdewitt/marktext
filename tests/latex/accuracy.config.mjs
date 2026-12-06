// The sync accuracy harness (tests/latex/accuracy/): `npm run test:sync-accuracy`.
// Kept apart from `npm test` because it compiles real documents and takes minutes.
import { defineConfig } from 'vitest/config'
import base from '../../vitest.config.mjs'

export default defineConfig({
  ...base,
  test: {
    ...base.test,
    include: ['tests/latex/accuracy/*.harness.js'],
    testTimeout: 30 * 60 * 1000,
    hookTimeout: 30 * 60 * 1000
  }
})
