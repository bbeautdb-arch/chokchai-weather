import { chromium } from 'playwright'
import sharp from 'sharp'
import { mkdirSync, writeFileSync } from 'node:fs'

const base = process.env.PREVIEW_URL ?? 'http://127.0.0.1:4173/chokchai-weather/'
const out = process.env.SHOT_DIR ?? '/tmp/lume-shots'
mkdirSync(out, { recursive: true })

function relL(r, g, b) {
  const lin = (c) => {
    c /= 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}
function ratio(fg, bg) {
  const a = relL(...fg)
  const b = relL(...bg)
  const [hi, lo] = a > b ? [a, b] : [b, a]
  return (hi + 0.05) / (lo + 0.05)
}
function parseCssColor(str) {
  const m = String(str).match(/rgba?\((\d+),\s*(\d+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/)
  if (!m) return { r: 0, g: 0, b: 0, a: 1 }
  return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] == null ? 1 : Number(m[4]) }
}

function pad(n) {
  return String(n).padStart(2, '0')
}

function forecast(nowWall, current) {
  const hourly = {
    time: [],
    temperature_2m: [],
    apparent_temperature: [],
    relative_humidity_2m: [],
    precipitation: [],
    precipitation_probability: [],
    weather_code: [],
    cloud_cover: [],
    wind_speed_10m: [],
    is_day: [],
    uv_index: [],
    shortwave_radiation: [],
  }
  for (let day = 1; day <= 2; day++) {
    for (let hour = 0; hour < 24; hour++) {
      const time = `2026-12-0${day}T${pad(hour)}:00`
      const mins = hour * 60
      const dayFlag = mins >= 6 * 60 + 15 && mins < 17 * 60 + 42 ? 1 : 0
      const prob = current.probs?.[time] ?? current.prob ?? 5
      hourly.time.push(time)
      hourly.temperature_2m.push(current.temp)
      hourly.apparent_temperature.push(current.temp + 1)
      hourly.relative_humidity_2m.push(current.humidity)
      hourly.precipitation.push(current.code === 95 || current.code === 61 ? 1.2 : 0)
      hourly.precipitation_probability.push(prob)
      hourly.weather_code.push(current.code)
      hourly.cloud_cover.push(current.cloud)
      hourly.wind_speed_10m.push(current.wind)
      hourly.is_day.push(dayFlag)
      hourly.uv_index.push(dayFlag ? 3 : 0)
      hourly.shortwave_radiation.push(dayFlag ? 280 : 0)
    }
  }
  return {
    current: {
      time: nowWall.slice(0, 13) + ':00',
      temperature_2m: current.temp,
      relative_humidity_2m: current.humidity,
      apparent_temperature: current.temp + 1,
      precipitation: current.code === 95 || current.code === 61 ? 1.2 : 0,
      weather_code: current.code,
      cloud_cover: current.cloud,
      wind_speed_10m: current.wind,
      is_day: current.isDay,
      uv_index: current.isDay ? 3 : 0,
      shortwave_radiation: current.isDay ? 280 : 0,
    },
    hourly,
    daily: {
      time: ['2026-12-01', '2026-12-02'],
      temperature_2m_max: [32, 31],
      temperature_2m_min: [22, 21],
      precipitation_probability_max: [current.prob ?? 10, 10],
      weather_code: [current.code, 1],
      sunrise: ['2026-12-01T06:15', '2026-12-02T06:16'],
      sunset: ['2026-12-01T17:42', '2026-12-02T17:42'],
    },
  }
}

const scenes = [
  {
    name: 'day',
    file: 'lume-day-390.png',
    wall: '2026-12-01T10:30',
    plate: 'partly-day-2',
    expect: { lume: 'off', storm: 'off' },
    current: { temp: 31, humidity: 62, wind: 9, code: 2, cloud: 45, isDay: 1, prob: 10 },
  },
  {
    name: 'night',
    file: 'lume-night-390.png',
    wall: '2026-12-01T22:00',
    plate: 'sunny-night-1',
    expect: { lume: 'on', storm: 'off' },
    current: { temp: 24, humidity: 81, wind: 4, code: 0, cloud: 8, isDay: 0, prob: 8 },
  },
  {
    name: 'night-rain',
    file: 'lume-night-rain-390.png',
    wall: '2026-12-01T22:00',
    plate: 'rain-night-2',
    expect: { lume: 'on', storm: 'off' },
    current: {
      temp: 23,
      humidity: 88,
      wind: 12,
      code: 61,
      cloud: 92,
      isDay: 0,
      prob: 20,
      probs: {
        '2026-12-01T22:00': 40,
        '2026-12-01T23:00': 80,
        '2026-12-02T00:00': 74,
        '2026-12-02T01:00': 62,
      },
    },
  },
  {
    name: 'storm-night',
    file: 'lume-storm-night-390.png',
    wall: '2026-12-01T22:00',
    plate: 'storm-night-2',
    expect: { lume: 'off', storm: 'on' },
    current: { temp: 22, humidity: 90, wind: 28, code: 95, cloud: 100, isDay: 0, prob: 90 },
  },
]

const worstPlates = ['cloudy-night-1', 'rain-night-1', 'sunny-night-2', 'partly-sunset-2', 'sunny-sunset-2']

async function contrastOf(page, locator) {
  if (!(await locator.count())) return null
  await locator.scrollIntoViewIfNeeded()
  const box = await locator.boundingBox()
  if (!box || box.width < 1 || box.height < 1) return null
  const spec = await locator.evaluate((el) => {
    const cs = getComputedStyle(el)
    return { color: cs.color, opacity: cs.opacity, shadow: cs.textShadow }
  })
  const fgSpec = parseCssColor(spec.color)
  fgSpec.a *= Number(spec.opacity) || 1
  const kill = await page.addStyleTag({
    content: '* { text-shadow: none !important; transition: none !important; }',
  })
  const prev = await locator.evaluate((el) => {
    const snap = { color: el.style.color }
    el.style.color = 'transparent'
    return snap
  })
  const width = Math.max(2, Math.min(12, box.width))
  const height = Math.max(2, Math.min(8, box.height))
  const buf = await page.screenshot({
    clip: {
      x: Math.max(0, box.x + (box.width - width) / 2),
      y: Math.max(0, box.y + (box.height - height) / 2),
      width,
      height,
    },
  })
  await locator.evaluate((el, snap) => {
    el.style.color = snap.color
  }, prev)
  await kill.evaluate((el) => el.remove())
  const { data, info } = await sharp(buf).raw().toBuffer({ resolveWithObject: true })
  let r = 0
  let g = 0
  let b = 0
  let n = 0
  for (let i = 0; i < data.length; i += info.channels) {
    r += data[i]
    g += data[i + 1]
    b += data[i + 2]
    n += 1
  }
  const bg = [Math.round(r / n), Math.round(g / n), Math.round(b / n)]
  const fg = [
    Math.round(fgSpec.r * fgSpec.a + bg[0] * (1 - fgSpec.a)),
    Math.round(fgSpec.g * fgSpec.a + bg[1] * (1 - fgSpec.a)),
    Math.round(fgSpec.b * fgSpec.a + bg[2] * (1 - fgSpec.a)),
  ]
  return {
    fg: fg.join(','),
    bg: bg.join(','),
    ratio: Number(ratio(fg, bg).toFixed(2)),
    color: spec.color,
    shadow: spec.shadow,
  }
}

async function readBars(page) {
  await page.locator('.hour-scroll').scrollIntoViewIfNeeded()
  return page.evaluate(() =>
    [...document.querySelectorAll('.hour-col')].slice(0, 6).map((col) => {
      const labels = [...col.querySelectorAll('.font-label')].map((el) => el.textContent ?? '')
      const on = col.querySelector('.tick.is-on')
      const cs = on ? getComputedStyle(on) : null
      return {
        pct: labels[0] ?? '',
        strong: col.querySelector('.tick-stack')?.classList.contains('is-strong') ?? false,
        fill: cs?.backgroundColor ?? '',
        shadow: cs?.boxShadow ?? '',
      }
    }),
  )
}

function installClock(page, wall) {
  const utc = new Date(`${wall}:00+07:00`).toISOString()
  return page.addInitScript((iso) => {
    const fixed = new Date(iso).getTime()
    const Original = Date
    function FakeDate(...args) {
      if (args.length === 0) return new Original(fixed)
      return new Original(...args)
    }
    FakeDate.prototype = Original.prototype
    FakeDate.now = () => fixed
    FakeDate.parse = Original.parse
    FakeDate.UTC = Original.UTC
    window.Date = FakeDate
  }, utc)
}

const browser = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
})
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  locale: 'th-TH',
  timezoneId: 'Asia/Bangkok',
  deviceScaleFactor: 1,
  serviceWorkers: 'block',
})
const page = await context.newPage()
const report = []

async function openScene(scene) {
  await context.unroute('**/api.open-meteo.com/**').catch(() => {})
  await context.route('**/api.open-meteo.com/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(forecast(scene.wall, scene.current)),
    }),
  )
  await installClock(page, scene.wall)
  await page.goto(`${base}?plate=${scene.plate}`, { waitUntil: 'networkidle', timeout: 40000 })
  await page.locator('[data-measure="hero"]').first().waitFor({ state: 'visible' })
  await page.evaluate(() => document.fonts.ready)
  await page.waitForFunction(() => document.querySelector('.page')?.getAttribute('data-lum'))
  await page.waitForTimeout(500)
}

for (const scene of scenes) {
  await openScene(scene)
  const state = await page.evaluate(() => {
    const root = document.documentElement
    const hero = document.querySelector('[data-sticky] [data-measure="hero"]')
    const glass = document.querySelector('[data-sticky]')
    const cs = glass ? getComputedStyle(glass) : null
    const heroCs = hero ? getComputedStyle(hero) : null
    return {
      lume: root.dataset.lume,
      storm: root.dataset.storm,
      text: document.body.innerText.slice(0, 500),
      blur: cs?.backdropFilter ?? '',
      heroColor: heroCs?.color ?? '',
      heroShadow: heroCs?.textShadow ?? '',
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }
  })
  const targets = [
    ['[data-sticky] [data-measure="meta"]', 'meta'],
    ['[data-sticky] [data-measure="hero"]', 'temp'],
    ['[data-sticky] [data-measure="condition"]', 'condition'],
    ['[data-sticky] [data-measure="body"]', 'summary'],
    ['[data-sticky] [data-measure="badge"]', 'badge'],
    ['[data-measure="glass"]', 'details'],
  ]
  await page.screenshot({ path: `${out}/${scene.file}` })
  const header = await contrastOf(page, page.locator('[data-measure="glass"]').first())
  const contrast = [{ label: 'header', ...header }]
  for (const [sel, label] of targets) {
    if (label === 'details') continue
    const hit = await contrastOf(page, page.locator(sel).first())
    if (hit) contrast.push({ label, ...hit })
  }
  const row = { ...scene, state, contrast }
  report.push(row)
  console.log(scene.name, state.lume, state.storm, state.heroColor, state.blur)
  for (const hit of contrast) console.log(' ', hit.label, hit.ratio, hit.fg, 'on', hit.bg)
  if (state.lume !== scene.expect.lume || state.storm !== scene.expect.storm) {
    throw new Error(`${scene.name} attributes ${state.lume}/${state.storm}`)
  }
  if (!header || header.ratio < 4.5) throw new Error(`${scene.name} header contrast ${header?.ratio}`)
  if (scene.name === 'night-rain') {
    row.bars = await readBars(page)
    console.log('night bars', JSON.stringify(row.bars))
  }
}

await openScene({
  name: 'day-threshold',
  file: 'day-threshold-unused.png',
  wall: '2026-12-01T10:30',
  plate: 'partly-day-2',
  expect: { lume: 'off', storm: 'off' },
  current: {
    temp: 31,
    humidity: 62,
    wind: 9,
    code: 2,
    cloud: 45,
    isDay: 1,
    prob: 10,
    probs: { '2026-12-01T10:00': 59, '2026-12-01T11:00': 60 },
  },
})
const dayBars = await readBars(page)
console.log('day bars', JSON.stringify(dayBars))

await openScene({
  ...scenes[1],
  plate: 'sunny-night-1',
})
const worst = []
for (const plate of worstPlates) {
  await page.goto(`${base}?plate=${plate}`, { waitUntil: 'networkidle', timeout: 40000 })
  await page.waitForFunction(() => document.querySelector('.page')?.getAttribute('data-lum'))
  await page.waitForTimeout(400)
  const meta = await contrastOf(page, page.locator('[data-sticky] [data-measure="condition"]').first())
  const temp = await contrastOf(page, page.locator('[data-sticky] [data-measure="hero"]').first())
  const lume = await page.evaluate(() => document.documentElement.dataset.lume)
  worst.push({ plate, lume, meta, temp })
  console.log('worst', plate, lume, 'condition', meta?.ratio, 'temp', temp?.ratio)
}

const client = await context.newCDPSession(page)
await client.send('Emulation.setEmulatedMedia', {
  features: [
    { name: 'prefers-reduced-transparency', value: 'reduce' },
    { name: 'prefers-reduced-motion', value: 'reduce' },
  ],
})
await page.reload({ waitUntil: 'networkidle' })
await page.waitForTimeout(300)
const reduced = await page.evaluate(() => {
  const glass = document.querySelector('[data-sticky]')
  const cs = glass ? getComputedStyle(glass) : null
  const hero = document.querySelector('[data-measure="hero"]')
  const heroCs = hero ? getComputedStyle(hero) : null
  return {
    background: cs?.backgroundColor ?? '',
    blur: cs?.backdropFilter ?? '',
    transition: heroCs?.transitionDuration ?? '',
    color: getComputedStyle(document.querySelector('[data-measure="condition"]')).color,
  }
})
console.log('reduced', JSON.stringify(reduced))
const reducedContrast = await contrastOf(page, page.locator('[data-sticky] [data-measure="condition"]').first())
console.log('reduced contrast', reducedContrast)

writeFileSync(`${out}/contrast.json`, JSON.stringify({ report, worst, reduced, reducedContrast }, null, 2))
await browser.close()

const failures = []
for (const row of report) {
  for (const hit of row.contrast) {
    if (hit.ratio < 4.5) failures.push(`${row.name} ${hit.label} ${hit.ratio}`)
  }
  if (row.name === 'night' || row.name === 'night-rain') {
    if (!row.state.heroShadow.includes('rgb')) failures.push(`${row.name} temp has no glow`)
    if (!row.state.blur.includes('blur')) failures.push(`${row.name} glass has no blur`)
  }
  if (row.name === 'day' && row.state.blur.includes('blur(28px)')) failures.push('day glass used lume blur')
  if (row.name === 'storm-night' && row.state.heroColor.replace(/\s/g, '') === 'rgb(217,255,233)') {
    failures.push('storm used mint temperature')
  }
  if (/Lume|is_day|EXAMPLE|data-lume/.test(row.state.text)) failures.push(`${row.name} technical filler`)
}
for (const row of worst) {
  if (row.lume !== 'on') failures.push(`${row.plate} lume off`)
  if ((row.meta?.ratio ?? 0) < 4.5) failures.push(`${row.plate} condition ${row.meta?.ratio}`)
  if ((row.temp?.ratio ?? 0) < 4.5) failures.push(`${row.plate} temp ${row.temp?.ratio}`)
}
const nightBars = report.find((row) => row.name === 'night-rain')?.bars ?? []
for (const bar of nightBars) {
  const pct = Number.parseInt(bar.pct, 10)
  if (!Number.isFinite(pct)) continue
  if (pct >= 60 && bar.fill.replace(/\s/g, '') !== 'rgb(201,255,224)') {
    failures.push(`night ${bar.pct} fill ${bar.fill}`)
  }
  if (pct >= 60 && bar.shadow !== 'none') failures.push(`night ${bar.pct} glows`)
  if (pct < 60 && bar.strong) failures.push(`night ${bar.pct} marked warning`)
  if (pct < 60 && bar.fill.replace(/\s/g, '') === 'rgb(201,255,224)') failures.push(`night ${bar.pct} is mint`)
}
for (const bar of dayBars) {
  const pct = Number.parseInt(bar.pct, 10)
  const fill = bar.fill.replace(/\s/g, '')
  if (pct === 59 && (bar.strong || fill === 'rgb(26,79,134)')) failures.push(`day 59 used warning ${bar.fill}`)
  if (pct === 60 && fill !== 'rgb(26,79,134)') failures.push(`day 60 fill ${bar.fill}`)
}
if ((reducedContrast?.ratio ?? 0) < 4.5) failures.push(`reduced transparency ${reducedContrast?.ratio}`)
if (reduced.blur && reduced.blur !== 'none') failures.push(`reduced transparency still blurs ${reduced.blur}`)
if (failures.length) {
  console.error(failures.join('\n'))
  process.exit(1)
}
console.log('shots ok', out)
