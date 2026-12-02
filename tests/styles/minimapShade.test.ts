// P9.1-T72 follow-up: the minimap's shade is clearly seen in every theme (ISC-938).
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseColor, toOklchString, type Rgb } from '@/lib/color'

const encode = (c: number): number =>
  c <= 0.0031308 ? 12.92 * c : 1.055 * Math.min(1, c) ** (1 / 2.4) - 0.055
const decode = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)

/** A translucent color laid over an opaque one, mixed in gamma-encoded sRGB as the page does. */
function over(top: Rgb, ground: Rgb): Rgb {
  const mix = (at: 0 | 1 | 2): number =>
    decode(encode(ground.linear[at]) * (1 - top.alpha) + encode(top.linear[at]) * top.alpha)
  return { linear: [mix(0), mix(1), mix(2)], alpha: 1 }
}

const lightness = (color: Rgb): number => Number(/oklch\(([\d.]+)/.exec(toOklchString(color))?.[1])

function token(theme: string, name: string): Rgb {
  const file = readFileSync(resolve('src/styles/themes', `${theme}.css`), 'utf8')
  const value = new RegExp(`--${name}:\\s*([^;]+);`).exec(file)?.[1]
  if (value === undefined) throw new Error(`${theme} has no --${name}`)
  return parseColor(value)
}

describe('the shade over the minimap (ISC-938)', () => {
  const change = (theme: string): number => {
    const ground = token(theme, 'background')
    return lightness(over(token(theme, 'minimap-shade'), ground)) - lightness(ground)
  }

  it.each(['dark', 'monochrome'])('is a clearly lighter patch in %s', (theme) => {
    expect(change(theme)).toBeGreaterThanOrEqual(0.28)
  })

  it.each(['light', 'sepia'])('is a clearly darker patch in %s', (theme) => {
    expect(change(theme)).toBeLessThanOrEqual(-0.1)
  })

  it.each(['dark', 'monochrome', 'light', 'sepia'])(
    'lets the text beneath show through in %s',
    (theme) => {
      expect(token(theme, 'minimap-shade').alpha).toBeLessThanOrEqual(0.4)
    },
  )
})
