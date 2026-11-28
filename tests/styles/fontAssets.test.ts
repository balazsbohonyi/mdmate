// The CSP allows fonts and images from the app's own files only, so the build must not turn a
// small one into a `data:` address (ISC-868). Vite does that under 4 KiB unless told not to.
import { describe, expect, it } from 'vitest'
import config from '../../vite.config'

describe('ISC-868: bundled assets stay files', () => {
  it('inlines no asset into the stylesheets or scripts', () => {
    expect(config.build?.assetsInlineLimit).toBe(0)
  })
})
