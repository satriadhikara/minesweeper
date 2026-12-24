import '@fontsource/saira-stencil-one/latin-400.css'
import '@fontsource-variable/saira'
import './style.css'
import { Sound } from './audio'
import { Game, type Mode } from './game'
import { QUALITY, Renderer } from './renderer'

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const canvas = $<HTMLCanvasElement>('view')
const panel = $('panel'), hud = $('hud'), pause = $<HTMLDialogElement>('pause')
const again = $<HTMLButtonElement>('again')

const store = {
  get: (k: string) => { try { return localStorage.getItem('minesweeper.' + k) } catch { return null } },
  set: (k: string, v: string) => { try { localStorage.setItem('minesweeper.' + k, v) } catch { /* private window */ } },
}
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

function stop(title: string, message: string) {
  $('title').textContent = title
  $('message').textContent = message
  $('load').hidden = true
  panel.classList.remove('away')
}

function say(title: string, message: string, score: [string, string][] = []) {
  $('title').textContent = title
  $('message').textContent = message
  $('score').replaceChildren(...score.map(([label, value]) => {
    const box = document.createElement('div'), dt = document.createElement('dt'), dd = document.createElement('dd')
    dt.textContent = label
    dd.textContent = value
    box.append(dt, dd)
    return box
  }))
  $('score').hidden = !score.length
  again.hidden = !score.length
  panel.classList.remove('away')
}
const welcome = () =>
  say('Minesweeper', 'Ten bombs are hidden in the grass. Pick a plot to cut first and drop in. The first cut is always safe.')

function hints(list: [string, string][]) {
  $('keys').replaceChildren(...list.map(([key, what]) => {
    const s = document.createElement('span'), k = document.createElement('kbd')
    k.textContent = key
    s.append(k, ' ' + what)
    return s
  }))
  $('keys').classList.remove('faint')
}

async function boot() {
  if (matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches)
    return stop('Minesweeper', 'This game needs a mouse and keyboard. Open it on a computer.')

  const load = $<HTMLProgressElement>('load')
  let renderer: Renderer
  try {
    renderer = await Renderer.create(canvas, (t) => (load.value = t))
  } catch (e) {
    console.error(e)
    const missing = e instanceof Error && e.message === 'no-webgpu'
    return stop('Minesweeper', missing
      ? 'This browser cannot run WebGPU. Try a current version of Chrome, Edge or Safari.'
      : 'The graphics failed to start. Reload the page to try again.')
  }
  load.hidden = true

  const sound = new Sound()
  let sensitivity = Number(store.get('speed')) || 1
  let quality = store.get('quality') ?? 'high'
  if (!(quality in QUALITY)) quality = 'high'
  renderer.quality = QUALITY[quality]
  sound.on = store.get('sound') !== 'off'

  // On the ground the game runs only while it holds the mouse. Browsers refuse to
  // hand the mouse back for about a second after Escape, so keep asking, and show
  // a prompt that a click can answer in the meantime.
  const grounded = () => game.mode === 'ground' || game.mode === 'dive'
  const sync = () => {
    const held = document.pointerLockElement === canvas
    game.paused = pause.open || (game.mode === 'ground' && !held)
    $('prompt').hidden = pause.open || !game.paused
    if (game.paused) game.keys.clear()
  }
  let attempt = 0
  const lock = async () => {
    const mine = ++attempt
    for (let i = 0; i < 12 && mine === attempt && grounded() && !pause.open && !document.pointerLockElement; i++) {
      try {
        await canvas.requestPointerLock({ unadjustedMovement: true })
      } catch {
        try { await canvas.requestPointerLock() } catch { /* still cooling down */ }
      }
      await new Promise((r) => setTimeout(r, 150))
    }
  }
  const openMenu = () => {
    if (!pause.open) pause.showModal()
    sync()
  }

  let cuts = 0
  const onMode = (mode: Mode) => {
    hud.classList.toggle('ground', mode === 'ground')
    const live = game.board.status === 'live'
    if (mode === 'ground') {
      panel.classList.add('away')
      hints([['Click', 'cut'], ['Right click', 'flag'], ['W A S D', 'walk'], ['Tab', 'view from the sky']])
      if (cuts > 6) $('keys').classList.add('faint')
    } else if (mode === 'sky' && live) hints([['Click an open plot', 'to land there'], ['Tab', 'drop back down']])
    else hints([])
    if (mode === 'thrown' || mode === 'rise') document.exitPointerLock()
    sync()
  }

  const game = new Game(renderer, sound, {
    mode: onMode,
    ended(won, seconds) {
      const best = Number(store.get('best')) || Infinity
      if (won && seconds < best) store.set('best', String(seconds))
      const record = won ? Math.min(best, seconds) : best
      const score: [string, string][] = [['Time', clock(seconds)]]
      if (Number.isFinite(record)) score.push(['Best', clock(record)])
      if (won) say('Field cleared', seconds < best ? 'All ten bombs found, and that is your best time.' : 'All ten bombs found.', score)
      else say('Boom', 'You cut a plot with a bomb in it.', score)
      again.focus({ preventScroll: true })
    },
  })
  const regrow = () => {
    game.regrow()
    cuts = 0
    welcome()
    hints([])
  }

  welcome()
  hud.hidden = false
  canvas.classList.add('ready')

  // ---- Input
  canvas.addEventListener('contextmenu', (e) => e.preventDefault())
  addEventListener('mousemove', (e) => {
    game.mouse = [(e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2]
    if (document.pointerLockElement === canvas) game.look(e.movementX, e.movementY, sensitivity)
  })
  document.addEventListener('mouseleave', () => (game.mouse = null))
  canvas.addEventListener('mousedown', (e) => {
    sound.start()
    if (game.mode === 'ground') {
      if (!document.pointerLockElement) return void lock()
      if (e.button === 0) {
        game.strike()
        if (++cuts > 6) $('keys').classList.add('faint')
      }
      if (e.button === 2) game.flag()
    } else if (e.button === 0 && game.pick()) {
      panel.classList.add('away')
      void lock()
    }
  })
  addEventListener('keydown', (e) => {
    if (pause.open) return
    if (e.code === 'Tab' && (game.mode === 'ground' || (game.mode === 'sky' && game.board.status === 'live'))) {
      e.preventDefault()
      if (e.repeat) return
      if (game.mode === 'ground') game.rise()
      else if (game.dropBack()) void lock()
      return
    }
    if (e.code === 'Escape' && !document.pointerLockElement && game.board.status === 'live') {
      e.preventDefault()
      openMenu()
      return
    }
    if (game.mode === 'ground' && !e.metaKey && !e.ctrlKey) {
      if (['Space', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault()
      game.keys.add(e.code)
    }
  })
  addEventListener('keyup', (e) => game.keys.delete(e.code))
  addEventListener('blur', () => game.keys.clear())
  document.addEventListener('pointerlockchange', () => {
    if (!document.pointerLockElement && game.mode === 'ground') openMenu()
    sync()
  })

  // ---- Pause menu and results
  again.addEventListener('click', regrow)
  $('resume').addEventListener('click', () => pause.close())
  // Covers every way out of the menu: Resume, Escape, or the browser closing it.
  pause.addEventListener('close', () => {
    sync()
    void lock()
  })
  $('restart').addEventListener('click', () => {
    regrow()
    game.toSky()
    pause.close()
  })
  const speed = $<HTMLInputElement>('speed'), qual = $<HTMLSelectElement>('quality'), snd = $<HTMLInputElement>('sound')
  speed.value = String(sensitivity)
  qual.value = quality
  snd.checked = sound.on
  speed.addEventListener('input', () => { sensitivity = Number(speed.value); store.set('speed', speed.value) })
  qual.addEventListener('change', () => { renderer.quality = QUALITY[qual.value]; renderer.scale = 1; store.set('quality', qual.value) })
  snd.addEventListener('change', () => { sound.on = snd.checked; store.set('sound', snd.checked ? 'on' : 'off') })

  // ---- Loop
  let last = performance.now(), slow = 0, frames = 0
  let running = true
  void renderer.lost.then(() => {
    running = false
    stop('Minesweeper', 'The graphics device was reset. Reload the page to keep playing.')
  })
  const tick = (now: number) => {
    if (!running) return
    const gap = (now - last) / 1000
    last = now
    game.frame(Math.min(gap, 0.05))
    // Lower the resolution when frames keep arriving late.
    if (gap < 0.25) {
      frames++
      if (gap > 1 / 45) slow++
    }
    if (frames >= 90) {
      if (slow > 40 && renderer.scale > 0.5) renderer.scale *= 0.86
      frames = slow = 0
    }
    const left = game.board.minesLeft
    $('mines').textContent = String(left)
    $('mines-label').textContent = left === 1 ? 'bomb left' : 'bombs left'
    $('clock').textContent = clock(game.clock)
    $('dot').classList.toggle('hot', game.canAct)
    canvas.classList.toggle('point', game.mode === 'sky' && game.canAct)
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
  if (import.meta.env.DEV) Object.assign(window, { game, renderer })
}
void boot()
