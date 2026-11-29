const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { JSDOM } = require('../../frontend/node_modules/jsdom')

const root = path.resolve(__dirname, '..')
const html = readFileSync(path.join(root, 'index.html'), 'utf8')
const scripts = ['i18n.js', 'ribbons.js', 'usage.js', 'main.js'].map(file => readFileSync(path.join(root, file), 'utf8'))

test('release metadata, downloads, official logo and commercial licensing stay consistent', () => {
  const version = require('../../desktop/package.json').version
  assert.equal(require('../../frontend/package.json').version, version)
  assert.equal(require('../../desktop/package.json').license, 'Apache-2.0')
  assert.equal(require('../../frontend/package.json').license, 'Apache-2.0')
  assert.match(readFileSync(path.join(root, '..', 'LICENSE'), 'utf8'), /Apache License\s+Version 2\.0/)
  for (const name of ['LICENSE', 'NOTICE', 'COMMERCIAL_USE.md']) {
    assert.equal(readFileSync(path.join(root, name), 'utf8'), readFileSync(path.join(root, '..', name), 'utf8'))
  }
  for (const name of ['README.md', 'README.zh-CN.md', 'COMMERCIAL_USE.md']) {
    const source = readFileSync(path.join(root, '..', name), 'utf8')
    assert.match(source, /Apache/)
    assert.doesNotMatch(source, /Non-Commercial|non-commercial purposes|Commercial use requires prior|禁止商用/)
  }
  assert.deepEqual(readFileSync(path.join(root, 'assets/agents/zcode.png')), readFileSync(path.join(root, '../frontend/public/agent-logos/zcode.png')))
  for (const language of ['en', 'zh-CN']) {
    const p = page({ language })
    try {
      const schema = JSON.parse(p.doc.querySelector('script[type="application/ld+json"]').textContent)['@graph'][0]
      assert.equal(schema.softwareVersion, version)
      assert.equal(schema.license, 'https://www.apache.org/licenses/LICENSE-2.0')
      assert.match(p.doc.querySelector('.foot-meta').textContent, /Commercial use permitted|允许商用/)
      assert.doesNotMatch(p.doc.body.textContent, /Non-Commercial|non-commercial purposes|Commercial use requires prior|禁止商用/)
      for (const link of p.doc.querySelectorAll('a[href*="/releases/"]')) {
        assert.ok(link.href.includes(`https://github.com/xuilen/multiwork/releases/${link.href.includes("/download/") ? "download" : "tag"}/v${version}`), link.href)
        if (link.href.includes('/download/')) assert.ok(link.href.endsWith(`multiwork-${version}-windows-x64.zip`), link.href)
      }
      const logos = [...p.doc.querySelectorAll('.logo-chip img')].map(el => el.getAttribute('src'))
      assert.ok(logos.indexOf('assets/agents/zcode.png') >= 0)
      assert.ok(logos.indexOf('assets/agents/zcode.png') < logos.indexOf('assets/agents/pi.svg'))
    } finally { p.dom.window.close() }
  }
})

test('published product page links to its live URL, screenshot and upstream credits', () => {
  const p = page()
  try {
    const { doc } = p
    assert.equal(doc.querySelector('link[rel=canonical]').href, 'https://xuilen.github.io/multiwork/')
    const imagePath = doc.querySelector('#product figure img').getAttribute('src')
    assert.equal(doc.querySelector('#product figure a').getAttribute('href'), imagePath)
    assert.ok(readFileSync(path.join(root, imagePath)).length > 0)
    for (const language of ['en', 'zh']) {
      p.window.meldworkI18n.setLocale(language)
      assert.ok(doc.querySelector('footer a[href="https://github.com/Ryder-Sun/Meldwork"]'))
      assert.ok(doc.querySelector('.hero a[href="#product"]'))
    }
  } finally { p.dom.window.close() }
})

function page({ language = 'en', saved, reduced = false, blockedStorage = false } = {}) {
  const dom = new JSDOM(html, { url: 'https://meldwork.test/', runScripts: 'outside-only', pretendToBeVisual: true })
  const { window } = dom
  const observers = []
  const timers = new Map()
  const frames = new Map()
  const mediaQueries = []
  let frameId = 0
  let ribbonStrokes = 0
  let timerId = 0
  Object.defineProperty(window.navigator, 'language', { value: language })
  if (saved) window.localStorage.setItem('meldwork-landing-locale', saved)
  if (blockedStorage) Object.defineProperty(window, 'localStorage', { get() { throw new Error('unavailable') } })
  window.matchMedia = () => {
    const query = { matches: reduced, addEventListener(name, callback) { this.onChange = callback } }
    mediaQueries.push(query)
    return query
  }
  window.requestAnimationFrame = callback => { frames.set(++frameId, callback); return frameId }
  window.cancelAnimationFrame = id => frames.delete(id)
  window.setTimeout = (callback, delay) => { timers.set(++timerId, { callback, delay }); return timerId }
  window.clearTimeout = id => timers.delete(id)
  window.setInterval = window.setTimeout
  window.clearInterval = window.clearTimeout
  window.HTMLCanvasElement.prototype.getBoundingClientRect = () => ({ width: 500, height: 260 })
  window.HTMLCanvasElement.prototype.getContext = () => ({
    setTransform() {}, clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {},
    createLinearGradient() { return { addColorStop() {} } },
    stroke() { ribbonStrokes++ },
  })
  window.HTMLMediaElement.prototype.pause = () => {}
  window.IntersectionObserver = class {
    constructor(callback) { this.callback = callback; this.targets = []; observers.push(this) }
    observe(target) { this.targets.push(target) }
    unobserve() {}
    disconnect() {}
  }
  window.ResizeObserver = class { observe() {} }
  scripts.forEach(source => window.eval(source))
  const doc = window.document
  const scenario = doc.querySelector('[data-scenario]')
  function inView(value) {
    const observer = observers.findLast(entry => entry.targets.includes(scenario))
    observer.callback([{ target: scenario, isIntersecting: value }])
  }
  function pulse() {
    const timer = [...timers.entries()].find(([, value]) => value.delay === 35) ||
      [...timers.entries()].find(([, value]) => [1300, 1600, 1800, 4200].includes(value.delay))
    assert.ok(timer, 'a playback timer should exist')
    timers.delete(timer[0])
    timer[1].callback()
  }
  function tick() {
    const initial = scenario.querySelector('[aria-current="step"]').dataset.step
    let guard = 0
    do { pulse(); assert.ok(++guard < 300) } while (scenario.querySelector('[aria-current="step"]').dataset.step === initial)
  }
  function runFrame(now) {
    const pending = [...frames.values()]
    frames.clear()
    pending.forEach(callback => callback(now))
  }
  function setMotion(value) {
    mediaQueries.forEach(query => { query.matches = value; query.onChange?.() })
  }
  return { dom, window, doc, scenario, inView, tick, pulse, timers, runFrame, setMotion,
    ribbonStrokes: () => ribbonStrokes, ribbonVisible: value => {
      const canvas = doc.getElementById("ribbons")
      observers.find(entry => entry.targets.includes(canvas)).callback([{target: canvas, isIntersecting: value}])
    } }
}

test('browser language, saved preference, repeated switching and metadata stay synchronized', () => {
  const p = page({ language: 'zh-CN' })
  try {
    assert.equal(p.doc.documentElement.lang, 'zh-CN')
    assert.match(p.doc.querySelector('h1').textContent, /多位 Agent/)
    assert.match(p.doc.title, /协作工作台/)
    assert.equal(p.doc.querySelector('[data-pause]').textContent, '暂停播放')
    const toggle = p.doc.getElementById('languageToggle')
    toggle.click()
    assert.equal(p.doc.documentElement.lang, 'en')
    assert.equal(p.window.localStorage.getItem('meldwork-landing-locale'), 'en')
    assert.match(p.doc.querySelector('h1').textContent, /Many agents/)
    toggle.click()
    toggle.click()
    toggle.click()
    assert.equal(p.doc.querySelectorAll('#headline .hl-line').length, 2)
    assert.match(p.doc.querySelector('a[href*="README.zh-CN.md"]').textContent, /中文/)
    assert.equal(p.doc.querySelector('[data-next]').getAttribute('aria-label'), '下一步')
    const faq = JSON.parse(p.doc.querySelector('script[type="application/ld+json"]').textContent)['@graph'][1]
    assert.ok(faq.mainEntity.some(item => item.name === '我还需要介入吗？'))
    const savedPage = page({ language: 'zh', saved: 'en' })
    assert.equal(savedPage.doc.documentElement.lang, 'en')
    savedPage.dom.window.close()
  } finally { p.dom.window.close() }
})

test('unavailable storage still permits language switching', () => {
  const p = page({ blockedStorage: true, language: 'zh' })
  try {
    p.doc.getElementById('languageToggle').click()
    assert.equal(p.doc.documentElement.lang, 'en')
  } finally { p.dom.window.close() }
})

test('full-page copy has Chinese alternatives while links and emphasis survive switching', () => {
  const p = page()
  try {
    for (const el of p.doc.querySelectorAll('h1 .hl-line,h2,h3,p:not([data-run-status]),.cta-ghost,.nav-link span,.m-link span,.stat-label,.meta-pill,.meta-name,.seg-btn,.t-time,.t-role,.cs-caption,.cmp-row > div,.bnd-col li,.acc-trigger > span:first-child,.foot-meta > span')) {
      assert.ok(el.hasAttribute('data-zh') || el.closest('[data-zh]'), el.outerHTML)
    }
    const linkCount = p.doc.querySelectorAll('a').length
    p.window.meldworkI18n.setLocale('zh')
    assert.equal(p.doc.querySelectorAll('a').length, linkCount)
    assert.ok(p.doc.querySelector('.t-bubble p strong'))
    p.doc.querySelector('.acc-trigger').click()
    assert.equal(p.doc.querySelector('.acc-trigger').getAttribute('aria-expanded'), 'true')
  } finally { p.dom.window.close() }
})

test('manual playback pauses and language switches preserve the current contribution', () => {
  const p = page()
  try {
    p.inView(true)
    assert.equal(p.scenario.dataset.playback, 'playing')
    p.tick()
    assert.equal(p.scenario.querySelector('[aria-current="step"]').dataset.step, '1')
    p.doc.querySelector('[data-next]').click()
    assert.equal(p.scenario.dataset.playback, 'paused')
    p.window.meldworkI18n.setLocale('zh')
    assert.equal(p.scenario.querySelector('[aria-current="step"]').dataset.step, '2')
    assert.equal(p.doc.querySelector('[data-round]').textContent, '第 1 轮 · 分析')
    assert.equal(p.doc.querySelector('[data-pause]').textContent, '继续播放')
    p.doc.querySelector('[data-pause]').click()
    assert.equal(p.scenario.dataset.playback, 'playing')
    p.inView(false)
    assert.equal(p.scenario.dataset.playback, 'paused')
  } finally { p.dom.window.close() }
})

test('autoplay types each contribution and loops after the synthesis', () => {
  const p = page()
  try {
    p.inView(true)
    const first = p.scenario.querySelector('[data-step="0"] p')
    assert.equal(first.textContent, '')
    p.pulse()
    assert.ok(first.textContent.length > 0 && first.textContent.length < 20)
    for (let i = 0; i < 4; i++) p.tick()
    assert.equal(p.doc.querySelector('[data-status]').textContent, '5 / 5')
    assert.equal(p.scenario.dataset.playback, 'playing')
    p.tick()
    assert.equal(p.doc.querySelector('[data-status]').textContent, '1 / 5')
    assert.equal(first.textContent, '')
  } finally { p.dom.window.close() }
})

test('mentions precede thinking and both Agents respond in order', () => {
  const p = page()
  try {
    p.inView(true)
    const steps = [...p.scenario.querySelectorAll('.t-step')]
    const seats = [...p.scenario.querySelectorAll('[data-agent]')]
    p.tick()
    assert.deepEqual(seats.map(seat => seat.dataset.state), ['working', 'waiting', 'waiting'])
    assert.equal(steps[1].querySelector('p').textContent, '')
    while (p.scenario.dataset.phase === 'typing') p.pulse()
    assert.match(steps[1].textContent, /@Hermes/)
    assert.match(steps[1].textContent, /@OpenCodeReview/)
    assert.deepEqual(seats.map(seat => seat.dataset.state), ['waiting', 'thinking', 'thinking'])
    p.pulse()
    assert.deepEqual(seats.map(seat => seat.dataset.state), ['waiting', 'working', 'working'])
    p.tick()
    assert.deepEqual(steps.map(step => step.hidden), [false, false, false, true, true])
    assert.match(steps[2].textContent, /Hermes/)
    p.tick()
    assert.deepEqual(seats.map(seat => seat.dataset.state), ['waiting', 'done', 'working'])
    assert.match(steps[3].textContent, /OpenCodeReview/)
    p.doc.querySelector('[data-mode="order"]').click()
    assert.ok(steps.every(step => !step.hidden))
    p.window.meldworkI18n.setLocale('zh')
    assert.match(steps[1].textContent, /@Hermes/)
    assert.doesNotMatch(p.doc.body.textContent, /自动讨论\s*V4|Auto Discussion\s*V4/)
    assert.equal(p.doc.querySelector('#capabilities'), null)
    assert.equal(p.doc.querySelector('a[href="#capabilities"]'), null)
  } finally { p.dom.window.close() }
})

test('hover keeps playback running while document visibility suspends it', () => {
  const p = page()
  try {
    p.inView(true)
    p.tick()
    p.scenario.dispatchEvent(new p.window.MouseEvent('mouseenter'))
    assert.equal(p.scenario.dataset.playback, 'playing')
    p.scenario.dispatchEvent(new p.window.MouseEvent('mouseleave'))
    assert.equal(p.scenario.dataset.playback, 'playing')
    Object.defineProperty(p.doc, 'hidden', { value: true, configurable: true })
    p.doc.dispatchEvent(new p.window.Event('visibilitychange'))
    assert.equal(p.scenario.dataset.playback, 'paused')
    Object.defineProperty(p.doc, 'hidden', { value: false, configurable: true })
    p.doc.dispatchEvent(new p.window.Event('visibilitychange'))
    assert.equal(p.scenario.dataset.playback, 'playing')
    assert.equal(p.doc.querySelector('[data-status]').textContent, '2 / 5')
  } finally { p.dom.window.close() }
})

test('keyboard navigation, focus and transcript mode keep playback under user control', () => {
  const p = page()
  try {
    p.inView(true)
    p.doc.querySelector('[data-next]').focus()
    assert.equal(p.scenario.dataset.playback, 'playing')
    p.scenario.dispatchEvent(new p.window.KeyboardEvent('keydown', { key: 'End', bubbles: true }))
    assert.equal(p.doc.querySelector('[data-status]').textContent, '5 / 5')
    p.doc.querySelector('[data-mode="order"]').click()
    assert.ok(p.scenario.classList.contains('is-order'))
    assert.equal(p.doc.querySelector('[data-mode="order"]').getAttribute('aria-pressed'), 'true')
    assert.equal(p.scenario.dataset.playback, 'paused')
  } finally { p.dom.window.close() }
})

test('reduced motion defaults to a readable transcript without automatic playback', () => {
  const p = page({ reduced: true })
  try {
    p.inView(true)
    assert.ok(p.scenario.classList.contains('is-order'))
    p.doc.querySelector('[data-mode="auto"]').click()
    assert.equal(p.scenario.dataset.playback, 'paused')
    assert.equal([...p.timers.values()].some(value => value.delay >= 2800), false)
  } finally { p.dom.window.close() }
})

test('usage selection survives playback and locale changes, with missing fields kept unknown', () => {
  const p = page()
  try {
    const select = id => p.doc.querySelector('[data-usage-agent="' + id + '"]').click()
    const value = id => p.doc.getElementById(id).textContent
    assert.equal(value('total'), '12,840')
    assert.equal(value('quota'), '72%')
    select('claude')
    assert.equal(value('total'), '10,330')
    p.window.meldworkI18n.setLocale('zh')
    assert.equal(value('quota'), '本例未报告')
    assert.equal(p.doc.querySelectorAll('#chart .bar').length, 8)
    select('gemini')
    p.inView(true)
    p.tick()
    assert.equal(value('total'), '—')
    assert.equal(p.doc.querySelectorAll('#chart .bar').length, 0)
    select('codex')
    assert.equal(value('input'), '10,240')
    assert.equal(value('output'), '2,600')
  } finally { p.dom.window.close() }
})

test('ribbons stay still for reduced motion and stop scheduling draws outside the viewport', () => {
  const p = page({ reduced: true })
  try {
    const first = p.ribbonStrokes()
    assert.ok(first > 0)
    p.runFrame(1000)
    assert.equal(p.ribbonStrokes(), first)
    p.setMotion(false)
    const resumed = p.ribbonStrokes()
    p.runFrame(p.window.performance.now() + 200)
    assert.ok(p.ribbonStrokes() > resumed)
    p.ribbonVisible(false)
    const offscreen = p.ribbonStrokes()
    p.runFrame(p.window.performance.now() + 400)
    assert.equal(p.ribbonStrokes(), offscreen)
  } finally { p.dom.window.close() }
})

test('Swarm 2.0 workbench showcase tabs switch panels, support keyboard navigation and translate cleanly', () => {
  const p = page()
  try {
    const boardTab = p.doc.querySelector('[data-swarm-tab="board"]')
    const diffTab = p.doc.querySelector('[data-swarm-tab="diff"]')
    const gateTab = p.doc.querySelector('[data-swarm-tab="gate"]')
    const boardPanel = p.doc.querySelector('[data-swarm-panel="board"]')
    const diffPanel = p.doc.querySelector('[data-swarm-panel="diff"]')
    const gatePanel = p.doc.querySelector('[data-swarm-panel="gate"]')

    assert.equal(boardTab.getAttribute('aria-selected'), 'true')
    assert.equal(boardPanel.hidden, false)
    assert.equal(diffPanel.hidden, true)
    assert.equal(gatePanel.hidden, true)

    diffTab.click()
    assert.equal(diffTab.getAttribute('aria-selected'), 'true')
    assert.equal(boardPanel.hidden, true)
    assert.equal(diffPanel.hidden, false)

    diffTab.dispatchEvent(new p.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    assert.equal(gateTab.getAttribute('aria-selected'), 'true')
    assert.equal(gatePanel.hidden, false)

    p.window.meldworkI18n.setLocale('zh')
    assert.match(boardTab.textContent, /DAG 任务板/)
    assert.match(diffTab.textContent, /Worktree Diff/)
    assert.match(gateTab.textContent, /独立验证/)
  } finally { p.dom.window.close() }
})
