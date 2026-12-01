/** Night glass (Lume). Day/night comes from Open-Meteo, never from a fixed hour table. */

interface BangkokParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
}

/** Asia/Bangkok wall clock. Hour 24 is normalized to 0. Mirrors weather.ts. */
function bangkokParts(date = new Date()): BangkokParts {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '0'
  let hour = Number(get('hour'))
  if (hour === 24) hour = 0
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    hour,
    minute: Number(get('minute')),
  }
}

function wallStamp(year: number, month: number, day: number, hour: number, minute: number): number {
  let h = hour
  if (h === 24) h = 0
  return Date.UTC(year, month - 1, day, h, minute)
}

function bangkokStamp(date = new Date()): number {
  const p = bangkokParts(date)
  return wallStamp(p.year, p.month, p.day, p.hour, p.minute)
}

function isoStamp(iso: string): number {
  const [date, time = '00:00'] = iso.split('T')
  const [y, m, d] = date.split('-').map(Number)
  const [hh = '0', mm = '0'] = time.split(':')
  return wallStamp(y, m, d, Number(hh), Number(mm))
}

export interface Rgb {
  r: number
  g: number
  b: number
}

/** Open-Meteo is_day: 0 night, 1 day. Null when the field is missing. */
export type DayFlag = 0 | 1 | boolean | null

export interface LumeInput {
  /** current.is_day. Wins when it is present. */
  isDay?: DayFlag
  /** hourly.is_day for the hour being shown. Used only when current.is_day is missing. */
  hourIsDay?: DayFlag
  sunrise?: string | null
  sunset?: string | null
  /** Instant being judged. Wall-clock comparison is Asia/Bangkok. */
  now?: Date
  /** Existing storm skin. Storm always turns Lume off. */
  storm?: boolean
}

export interface LumeDecision {
  isNight: boolean
  lume: 'on' | 'off'
  storm: 'on' | 'off'
}

export const LUME_GROUND: Rgb = { r: 12, g: 17, b: 20 }
export const LUME_SECONDARY: Rgb = { r: 0x8d, g: 0x9b, b: 0xa1 }
export const LUME_TEMP: Rgb = { r: 0xd9, g: 0xff, b: 0xe9 }
export const LUME_CHIP: Rgb = { r: 0xc9, g: 0xff, b: 0xe0 }
/** Top of the spec's 0.40–0.55 scrim band. 0.48 misses 4.5:1 once the white glass gradient is included. */
export const LUME_SCRIM_ALPHA = 0.55
/** Lightest stop of --lume-glass-bg. Text must clear this, not the darker end of the gradient. */
export const LUME_GLASS_WHITE = 0.07
/** Page veil cap. Keeps a little of a pure-white plate so the photo does not become a solid sheet. */
export const LUME_VEIL_CAP = 0.92

function dayFlag(value: DayFlag | undefined): boolean | null {
  if (value === true || value === 1) return true
  if (value === false || value === 0) return false
  return null
}

function hasZone(iso: string): boolean {
  return /(?:Z|[+-]\d{2}:?\d{2})$/i.test(iso.trim())
}

export function bangkokDateKey(date = new Date()): string {
  const p = bangkokParts(date)
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`
}

/** Zoneless timestamps are Bangkok wall time, matching Open-Meteo with timezone=Asia/Bangkok. */
export function sunStamp(iso: string): number | null {
  const trimmed = iso.trim()
  if (!trimmed) return null
  if (hasZone(trimmed)) {
    const date = new Date(trimmed)
    if (Number.isNaN(date.getTime())) return null
    return bangkokStamp(date)
  }
  const stamp = isoStamp(trimmed)
  return Number.isFinite(stamp) ? stamp : null
}

function sunDateKey(iso: string): string | null {
  if (hasZone(iso)) {
    const date = new Date(iso)
    if (Number.isNaN(date.getTime())) return null
    return bangkokDateKey(date)
  }
  const date = iso.slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null
}

/**
 * Night is before today's sunrise or at/after today's sunset.
 * Exact sunrise is day. Returns null when these are not today's Bangkok sun times.
 */
export function sunPhase(
  now: Date,
  sunrise: string | null | undefined,
  sunset: string | null | undefined,
): 'day' | 'night' | null {
  if (!sunrise || !sunset) return null
  const today = bangkokDateKey(now)
  const riseDate = sunDateKey(sunrise)
  const setDate = sunDateKey(sunset)
  if (riseDate !== today && setDate !== today) return null
  const nowStamp = bangkokStamp(now)
  const rise = sunStamp(sunrise)
  const set = sunStamp(sunset)
  if (rise == null || set == null || !Number.isFinite(nowStamp)) return null
  if (nowStamp < rise || nowStamp >= set) return 'night'
  return 'day'
}

/**
 * is_day is the primary signal.
 * Sunrise/sunset is the fallback when is_day is missing, and the minute cross-check
 * when the only flag is the coarse hourly value (that hour can still say "day" after sunset).
 * If both signals are missing, stay on the day formula.
 */
export function resolveIsNight(input: LumeInput, now = input.now ?? new Date()): boolean {
  const current = dayFlag(input.isDay)
  if (current === false) return true
  if (current === true) return false

  const phase = sunPhase(now, input.sunrise, input.sunset)
  const hourly = dayFlag(input.hourIsDay)
  if (hourly != null && phase) return phase === 'night'
  if (hourly === false) return true
  if (hourly === true) return false
  if (phase) return phase === 'night'
  return false
}

export function decideLume(input: LumeInput = {}): LumeDecision {
  const storm = input.storm === true
  const isNight = resolveIsNight(input)
  return {
    isNight,
    lume: isNight && !storm ? 'on' : 'off',
    storm: storm ? 'on' : 'off',
  }
}

/** Build a Date whose Asia/Bangkok wall clock matches a zoneless Open-Meteo timestamp. */
export function bangkokWallToDate(iso: string): Date {
  const [date, time = '00:00:00'] = iso.split('T')
  const [year, month, day] = date.split('-').map(Number)
  const [hour = '0', minute = '0', second = '0'] = time.split(':')
  let h = Number(hour)
  if (h === 24) h = 0
  return new Date(Date.UTC(year, month - 1, day, h - 7, Number(minute), Number(second)))
}

export function relativeLuminance({ r, g, b }: Rgb): number {
  const lin = (channel: number) => {
    const c = channel / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

export function contrastRatio(fg: Rgb, bg: Rgb): number {
  const a = relativeLuminance(fg)
  const b = relativeLuminance(bg)
  const [hi, lo] = a > b ? [a, b] : [b, a]
  return (hi + 0.05) / (lo + 0.05)
}

export function compositeOver(bg: Rgb, fg: Rgb, alpha: number): Rgb {
  const a = Math.min(1, Math.max(0, alpha))
  return {
    r: bg.r * (1 - a) + fg.r * a,
    g: bg.g * (1 - a) + fg.g * a,
    b: bg.b * (1 - a) + fg.b * a,
  }
}

/** Photo, then the page veil, then the glass scrim, then the lightest white gradient stop. */
export function lumeBackdrop(
  photo: Rgb,
  veilAlpha: number,
  scrimAlpha = LUME_SCRIM_ALPHA,
  whiteAlpha = LUME_GLASS_WHITE,
): Rgb {
  const veiled = compositeOver(photo, LUME_GROUND, veilAlpha)
  const scrimmed = compositeOver(veiled, LUME_GROUND, scrimAlpha)
  return compositeOver(scrimmed, { r: 255, g: 255, b: 255 }, whiteAlpha)
}

function secondaryClears(photo: Rgb, veilAlpha: number, scrimAlpha: number, whiteAlpha: number): boolean {
  return contrastRatio(LUME_SECONDARY, lumeBackdrop(photo, veilAlpha, scrimAlpha, whiteAlpha)) >= 4.5
}

/**
 * Smallest page-veil alpha that keeps #8d9ba1 at 4.5:1 on this photo pixel.
 * Dark plates stay at 0 so the night photograph still reads through the glass.
 */
export function veilAlphaForPhoto(
  photo: Rgb,
  scrimAlpha = LUME_SCRIM_ALPHA,
  whiteAlpha = LUME_GLASS_WHITE,
): number {
  if (secondaryClears(photo, 0, scrimAlpha, whiteAlpha)) return 0
  let lo = 0
  let hi = LUME_VEIL_CAP
  if (!secondaryClears(photo, hi, scrimAlpha, whiteAlpha)) return hi
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) / 2
    if (secondaryClears(photo, mid, scrimAlpha, whiteAlpha)) hi = mid
    else lo = mid
  }
  return Math.min(LUME_VEIL_CAP, Math.ceil(hi * 1000) / 1000)
}

export function coverSourceRect(
  imageWidth: number,
  imageHeight: number,
  viewWidth: number,
  viewHeight: number,
  posX: number,
  posY: number,
): { sx: number; sy: number; sw: number; sh: number } {
  const scale = Math.max(viewWidth / imageWidth, viewHeight / imageHeight)
  const sw = viewWidth / scale
  const sh = viewHeight / scale
  return {
    sx: (imageWidth - sw) * posX,
    sy: (imageHeight - sh) * posY,
    sw,
    sh,
  }
}

/** Brightest pixel in a cover sample. Backdrop blur flattens single-pixel specks at this size. */
export function brightestRgb(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  channels = 4,
): Rgb | null {
  let best: Rgb | null = null
  let bestL = -1
  const n = width * height
  for (let i = 0; i < n; i++) {
    const o = i * channels
    const rgb = { r: pixels[o], g: pixels[o + 1], b: pixels[o + 2] }
    const lum = relativeLuminance(rgb)
    if (lum > bestL) {
      bestL = lum
      best = rgb
    }
  }
  return best
}
