// The sync accuracy harnesses, LaTeX (tests/latex/accuracy/) and blog posts
// (tests/blogSync/accuracy/): `npm run test:sync-accuracy`. Kept apart from
// `npm test` because they compile real documents and take minutes.
import { defineConfig } from 'vitest/config'
import base from '../../vitest.config.mjs'

export default defineConfig({
  ...base,
  test: {
    ...base.test,
    include: ['tests/latex/accuracy/*.harness.js', 'tests/blogSync/accuracy/*.harness.js'],
    testTimeout: 30 * 60 * 1000,
    hookTimeout: 30 * 60 * 1000
  }
})
