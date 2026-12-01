import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { describe, it } from 'node:test'
import sharp from 'sharp'
import {
  LUME_CHIP,
  LUME_GLASS_WHITE,
  LUME_GROUND,
  LUME_SCRIM_ALPHA,
  LUME_SECONDARY,
  LUME_TEMP,
  bangkokDateKey,
  bangkokWallToDate,
  brightestRgb,
  contrastRatio,
  coverSourceRect,
  decideLume,
  lumeBackdrop,
  resolveIsNight,
  sunPhase,
  veilAlphaForPhoto,
  type Rgb,
} from '../src/lib/lume.ts'
function bangkokHourMinute(date: Date): [number, number] {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Bangkok',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '0'
  let hour = Number(get('hour'))
  if (hour === 24) hour = 0
  return [hour, Number(get('minute'))]
}

const RISE = '2026-12-01T06:15'
const SET = '2026-12-01T17:42'
const RISE_2 = '2026-12-02T06:15'
const SET_2 = '2026-12-02T17:42'

function at(wall: string): Date {
  return bangkokWallToDate(wall)
}

describe('lume night decision', () => {
  it('treats is_day 0 as night and is_day 1 as day, including numeric and boolean flags', () => {
    assert.equal(resolveIsNight({ isDay: 0, sunrise: RISE, sunset: SET, now: at('2026-12-01T12:00') }), true)
    assert.equal(resolveIsNight({ isDay: false, sunrise: RISE, sunset: SET, now: at('2026-12-01T12:00') }), true)
    assert.equal(resolveIsNight({ isDay: 1, sunrise: RISE, sunset: SET, now: at('2026-12-01T23:00') }), false)
    assert.equal(resolveIsNight({ isDay: true, sunrise: RISE, sunset: SET, now: at('2026-12-01T23:00') }), false)
  })

  it('does not open Lume from a fixed evening window when is_day is still 1', () => {
    const evening = at('2026-12-01T19:00')
    assert.equal(resolveIsNight({ isDay: 1, sunrise: RISE, sunset: SET, now: evening }), false)
    assert.equal(decideLume({ isDay: 1, sunrise: RISE, sunset: SET, now: evening }).lume, 'off')
    assert.equal(resolveIsNight({ isDay: 0, sunrise: RISE, sunset: SET, now: evening }), true)
  })

  it('closes at sunrise and opens at sunset when is_day is missing', () => {
    const sun = { sunrise: RISE, sunset: SET }
    assert.equal(sunPhase(at('2026-12-01T06:14'), RISE, SET), 'night')
    assert.equal(sunPhase(at('2026-12-01T06:15'), RISE, SET), 'day')
    assert.equal(sunPhase(at('2026-12-01T12:00'), RISE, SET), 'day')
    assert.equal(sunPhase(at('2026-12-01T17:41'), RISE, SET), 'day')
    assert.equal(sunPhase(at('2026-12-01T17:42'), RISE, SET), 'night')
    assert.equal(resolveIsNight({ ...sun, now: at('2026-12-01T06:14') }), true)
    assert.equal(resolveIsNight({ ...sun, now: at('2026-12-01T06:15') }), false)
    assert.equal(resolveIsNight({ ...sun, now: at('2026-12-01T17:41') }), false)
    assert.equal(resolveIsNight({ ...sun, now: at('2026-12-01T17:42') }), true)
  })

  it('keeps the day formula when is_day and sun times are both missing', () => {
    const decision = decideLume({ now: at('2026-12-01T23:30') })
    assert.equal(decision.isNight, false)
    assert.equal(decision.lume, 'off')
    assert.equal(decision.storm, 'off')
  })

  it('cross-checks a coarse hourly flag against sunrise and sunset', () => {
    assert.equal(
      resolveIsNight({ hourIsDay: 1, sunrise: RISE, sunset: SET, now: at('2026-12-01T17:50') }),
      true,
    )
    assert.equal(
      resolveIsNight({ hourIsDay: 0, sunrise: RISE, sunset: SET, now: at('2026-12-01T06:20') }),
      false,
    )
    assert.equal(resolveIsNight({ hourIsDay: 0, now: at('2026-12-01T22:00') }), true)
    assert.equal(resolveIsNight({ hourIsDay: 1, now: at('2026-12-01T22:00') }), false)
  })

  it('lets current is_day win when it disagrees with the sun times', () => {
    assert.equal(resolveIsNight({ isDay: 0, hourIsDay: 1, sunrise: RISE, sunset: SET, now: at('2026-12-01T12:00') }), true)
    assert.equal(resolveIsNight({ isDay: 1, hourIsDay: 0, sunrise: RISE, sunset: SET, now: at('2026-12-01T22:00') }), false)
  })

  it('judges the clock in Asia/Bangkok, not UTC', () => {
    const rise = RISE_2
    const set = SET_2
    const afterSunriseUtc = new Date('2026-12-01T23:30:00.000Z')
    const beforeSunriseUtc = new Date('2026-12-01T18:30:00.000Z')
    assert.equal(bangkokDateKey(afterSunriseUtc), '2026-12-02')
    assert.deepEqual(bangkokHourMinute(afterSunriseUtc), [6, 30])
    assert.equal(resolveIsNight({ sunrise: rise, sunset: set, now: afterSunriseUtc }), false)
    assert.deepEqual(bangkokHourMinute(beforeSunriseUtc), [1, 30])
    assert.equal(resolveIsNight({ sunrise: rise, sunset: set, now: beforeSunriseUtc }), true)
    const sunsetZulu = new Date('2026-12-01T10:42:00.000Z')
    const beforeZulu = new Date('2026-12-01T10:41:00.000Z')
    assert.equal(resolveIsNight({ sunrise: RISE, sunset: '2026-12-01T17:42:00+07:00', now: sunsetZulu }), true)
    assert.equal(resolveIsNight({ sunrise: RISE, sunset: SET, now: beforeZulu }), false)
  })

  it('turns Lume off for the whole storm, then back on when the storm ends at night', () => {
    const night = { isDay: 0 as const, sunrise: RISE, sunset: SET, now: at('2026-12-01T22:00') }
    const during = decideLume({ ...night, storm: true })
    assert.equal(during.isNight, true)
    assert.equal(during.lume, 'off')
    assert.equal(during.storm, 'on')
    const after = decideLume({ ...night, storm: false })
    assert.equal(after.lume, 'on')
    assert.equal(after.storm, 'off')
    const dayStorm = decideLume({ isDay: 1, storm: true, now: at('2026-12-01T12:00') })
    assert.equal(dayStorm.lume, 'off')
    assert.equal(dayStorm.isNight, false)
  })

  it('keeps the existing storm codes and does not treat ordinary rain as a storm', () => {
    const source = readFileSync('src/lib/weather.ts', 'utf8')
    assert.match(source, /STORM_CODES = \[65, 82, 95, 96, 99\]/)
    assert.match(source, /function isStormCode/)
  })
})

describe('lume contrast', () => {
  it('clears 4.5:1 for the spec colors on the night ground', () => {
    assert.ok(contrastRatio(LUME_SECONDARY, LUME_GROUND) >= 4.5)
    assert.ok(contrastRatio(LUME_TEMP, LUME_GROUND) >= 4.5)
    assert.ok(contrastRatio(LUME_CHIP, LUME_GROUND) >= 4.5)
    assert.ok(contrastRatio({ r: 0x3c, g: 0x48, b: 0x4e }, LUME_GROUND) < 4.5)
  })

  it('keeps secondary text at 4.5:1 on a dark plate with no extra veil and on a white plate with a veil', () => {
    const dark = { r: 6, g: 57, b: 116 }
    assert.equal(veilAlphaForPhoto(dark), 0)
    const darkBg = lumeBackdrop(dark, 0)
    assert.ok(contrastRatio(LUME_SECONDARY, darkBg) >= 4.5)
    assert.ok(contrastRatio(LUME_TEMP, darkBg) >= 4.5)

    const white = { r: 255, g: 255, b: 255 }
    const veil = veilAlphaForPhoto(white)
    assert.ok(veil > 0.5 && veil <= 0.92)
    const whiteBg = lumeBackdrop(white, veil)
    assert.ok(contrastRatio(LUME_SECONDARY, whiteBg) >= 4.5)
    assert.ok(contrastRatio(LUME_TEMP, whiteBg) >= 4.5)
    assert.ok(contrastRatio(LUME_CHIP, whiteBg) >= 4.5)
  })

  it('passes 4.5:1 on every non-storm night and sunset plate', async () => {
    const files = readdirSync('public/assets/bg').filter(
      (name) => /(night|sunset)/.test(name) && !name.startsWith('storm'),
    )
    assert.ok(files.length >= 8)
    const failures: string[] = []
    for (const name of files) {
      const meta = await sharp(`public/assets/bg/${name}`).metadata()
      const imageWidth = meta.width ?? 1
      const imageHeight = meta.height ?? 1
      const viewWidth = 390
      const viewHeight = 844
      const crop = coverSourceRect(imageWidth, imageHeight, viewWidth, viewHeight, 0.55, 0.65)
      const sampleWidth = 48
      const sampleHeight = Math.max(8, Math.round(sampleWidth * (viewHeight / viewWidth)))
      const { data, info } = await sharp(`public/assets/bg/${name}`)
        .extract({
          left: Math.max(0, Math.floor(crop.sx)),
          top: Math.max(0, Math.floor(crop.sy)),
          width: Math.max(1, Math.min(imageWidth - Math.floor(crop.sx), Math.round(crop.sw))),
          height: Math.max(1, Math.min(imageHeight - Math.floor(crop.sy), Math.round(crop.sh))),
        })
        .resize(sampleWidth, sampleHeight, { fit: 'fill' })
        .raw()
        .toBuffer({ resolveWithObject: true })
      const bright = brightestRgb(data, info.width, info.height, info.channels)
      assert.ok(bright, name)
      const photo = bright as Rgb
      const veil = veilAlphaForPhoto(photo)
      const bg = lumeBackdrop(photo, veil, LUME_SCRIM_ALPHA, LUME_GLASS_WHITE)
      const secondary = contrastRatio(LUME_SECONDARY, bg)
      const temp = contrastRatio(LUME_TEMP, bg)
      const chip = contrastRatio(LUME_CHIP, bg)
      if (secondary < 4.5 || temp < 4.5 || chip < 4.5) {
        failures.push(`${name} veil ${veil} secondary ${secondary.toFixed(2)} temp ${temp.toFixed(2)} chip ${chip.toFixed(2)}`)
      }
    }
    assert.deepEqual(failures, [])
  })
})

describe('lume stylesheet', () => {
  const css = readFileSync('src/index.css', 'utf8')
  const lumeAt = css.indexOf(':root[data-lume="on"]')
  const dayGlass = css.slice(0, lumeAt)

  it('keeps the shipped day glass blur and only adds night rules under data-lume', () => {
    assert.ok(lumeAt > 0)
    assert.match(dayGlass, /blur\(40px\) saturate\(165%\)/)
    assert.doesNotMatch(dayGlass, /--lume-temp/)
    assert.match(css, /--lume-secondary:\s*#8d9ba1/i)
    assert.match(css, /--lume-temp:\s*#d9ffe9/i)
    assert.match(css, /--lume-chip-text:\s*#c9ffe0/i)
    assert.match(css, /--lume-fade:\s*400ms ease/)
    const scrim = css.match(/--lume-glass-scrim:\s*rgba\(12,\s*17,\s*20,\s*([0-9.]+)\)/)
    assert.equal(Number(scrim?.[1]), LUME_SCRIM_ALPHA)
    assert.match(css, /prefers-reduced-motion:\s*reduce/)
    assert.match(css, /transition:\s*none !important/)
    assert.match(css, /prefers-reduced-transparency:\s*reduce[\s\S]*#0c1114/)
    assert.doesNotMatch(css.slice(lumeAt), /animation:|@keyframes|pulse/)
    assert.match(dayGlass, /\.tick-stack\.is-strong \.tick\.is-on \{\s*background: #1a4f86;/)
    assert.match(
      css.slice(lumeAt),
      /\.tick-stack\.is-strong \.tick\.is-on \{\s*background: var\(--lume-chip-text\);\s*box-shadow: none;/,
    )
  })
})
