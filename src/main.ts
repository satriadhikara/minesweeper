import '@fontsource/saira-stencil-one/latin-400.css'
import '@fontsource-variable/saira'
import './style.css'
import { Sound } from './audio'
import { Game, type Mode } from './game'
import { PHONE_QUALITY, QUALITY, Renderer } from './renderer'
import { Touch } from './touch'

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const canvas = $<HTMLCanvasElement>('view')
const panel = $('panel'), hud = $('hud'), pause = $<HTMLDialogElement>('pause')

const store = {
  get: (k: string) => { try { return localStorage.getItem('minesweeper.' + k) } catch { return null } },
  set: (k: string, v: string) => { try { localStorage.setItem('minesweeper.' + k, v) } catch { /* private window */ } },
}
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

function stop(title: string, message: string) {
  $('title').textContent = title
  $('message').textContent = message
  $('load').hidden = true
  $('actions').hidden = true
  panel.classList.remove('away')
  document.body.classList.remove('notice')
}

type Action = 'play' | 'again' | 'home'
/** Fills the panel. `actions` are the buttons to show; the first one stands out. */
function say(title: string, message: string, score: [string, string][], actions: Action[]) {
  $('title').textContent = title
  $('message').textContent = message
  $('score').replaceChildren(...score.map(([label, value]) => {
    const box = document.createElement('div'), dt = document.createElement('dt'), dd = document.createElement('dd')
    dt.textContent = label
    dd.textContent = value
    box.append(dt, dd)
    return box
  }))
  $('score').hidden = false
  $('actions').hidden = false
  for (const id of ['play', 'again', 'home'] as const) {
    $(id).hidden = !actions.includes(id)
    $(id).classList.toggle('quiet', actions[0] !== id)
  }
  // The menu is signed. Results are not.
  const menu = actions[0] === 'play'
  for (const id of ['logo', 'by']) $(id).toggleAttribute('hidden', !menu)
  panel.classList.toggle('menu', menu)
  panel.classList.remove('away')
}
const bestTime = () => Number(store.get('best')) || Infinity
function showMenu(playing: boolean) {
  const best = bestTime()
  $('play').textContent = playing ? 'Continue' : 'Play'
  say('Minesweeper', playing
    ? 'Your field is waiting, and the clock is stopped.'
    : 'Ten bombs are hidden in the grass. Pick a plot to cut first and drop in. The first cut is always safe.',
  [['Best time', Number.isFinite(best) ? clock(best) : 'none yet']], playing ? ['play', 'again'] : ['play'])
}

function hints(list: [string, string][]) {
  $('keys').replaceChildren(...list.map(([key, what]) => {
    const s = document.createElement('span'), k = document.createElement('kbd')
    k.textContent = key
    s.append(k, ' ' + what)
    return s
  }))
  $('keys').classList.remove('faint')
}

/** How fast the arrow keys turn the view, in mouse pixels per second. */
const KEY_LOOK = 900

async function boot() {
  // Follows the last thing used, so a tablet with a mouse can switch at any time.
  let touch = matchMedia('(pointer: coarse)').matches
  // The game is always wide on a phone. While the browser is upright the page lies on
  // its side, so turning the phone works with the rotation locked too. A notice says so
  // once, and leaves by itself, on a tap, or when the browser turns.
  let noticed = false
  const upright = matchMedia('(orientation: portrait) and (max-width: 600px)')
  const arrange = () => {
    document.body.classList.toggle('touch', touch)
    const turned = touch && upright.matches
    if (!turned) noticed = true
    document.body.classList.toggle('turned', turned)
    document.body.classList.toggle('notice', !noticed)
  }
  arrange()
  upright.addEventListener('change', arrange)
  const dismiss = () => {
    noticed = true
    arrange()
  }
  $('turn').addEventListener('click', dismiss)
  const load = $<HTMLProgressElement>('load')
  let renderer: Renderer
  try {
    renderer = await Renderer.create(canvas, touch, (t) => (load.value = t))
  } catch (e) {
    console.error(e)
    // There is no game to turn the phone for, so keep the message upright.
    upright.removeEventListener('change', arrange)
    document.body.classList.remove('turned')
    const missing = e instanceof Error && e.message === 'no-graphics'
    return stop('Minesweeper', missing
      ? touch
        ? 'This browser has neither WebGPU nor WebGL 2. Try Safari on iOS 26 or later, or a current Chrome on Android.'
        : 'This browser has neither WebGPU nor WebGL 2. Try a current version of Chrome, Edge or Safari.'
      : 'The graphics failed to start. Reload the page to try again.')
  }
  load.hidden = true
  setTimeout(dismiss, 3000)

  const sound = new Sound()
  let sensitivity = Number(store.get('speed')) || 1
  const levels = touch ? PHONE_QUALITY : QUALITY
  let quality = store.get('quality') ?? ''
  if (!(quality in levels)) quality = touch ? 'low' : 'high'
  renderer.quality = levels[quality]
  sound.on = store.get('sound') !== 'off'

  // With a mouse, the game on the ground runs only while it holds that mouse. Browsers refuse to
  // hand the mouse back for about a second after Escape, so keep asking, and show
  // a prompt that a click can answer in the meantime.
  const grounded = () => game.mode === 'ground' || game.mode === 'dive'
  const sync = () => {
    const held = touch || document.pointerLockElement === canvas
    game.paused = pause.open || game.home || (game.mode === 'ground' && !held)
    $('prompt').hidden = pause.open || held
    if (game.paused) {
      game.keys.clear()
      fingers.reset()
    }
  }
  let attempt = 0
  const lock = async () => {
    if (touch) return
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
  const ended = () => game.board.status === 'won' || game.board.status === 'lost'
  const onMode = (mode: Mode) => {
    // Landing leaves the menu, whichever way it began.
    if (mode === 'dive' || mode === 'ground') game.home = false
    if (!game.home && !ended()) panel.classList.add('away')
    const live = game.board.status === 'live' && !game.home
    const fresh = game.board.status === 'ready' && !game.home
    hud.classList.toggle('ground', mode === 'ground')
    hud.classList.toggle('live', (live || fresh) && (mode === 'ground' || mode === 'sky'))
    hud.classList.toggle('fresh', fresh)
    hud.classList.toggle('home', game.home)
    $('view-switch').textContent = mode === 'sky' ? 'Land' : 'Sky'
    fingers.reset()
    if (mode === 'ground') {
      hints(touch
        ? [['Left thumb', 'walk'], ['Right thumb', 'look']]
        : [['Click', 'cut'], ['Right click', 'flag'], ['W A S D', 'walk'], ['Mouse or arrows', 'look'], ['Tab', 'view from the sky'], ['Esc', 'pause and menu']])
      if (cuts > 6) $('keys').classList.add('faint')
    } else if (mode === 'sky' && live) hints(touch
      ? [['Tap an open plot', 'to land there']]
      : [['Click an open plot', 'to land there'], ['Tab', 'drop back down'], ['Esc', 'pause and menu']])
    else if (mode === 'sky' && fresh) hints(touch
      ? [['Tap a plot', 'to cut it first']]
      : [['Click a plot', 'to cut it first'], ['Esc', 'pause and menu']])
    else hints([])
    // Browsers on iPhones have no pointer lock, so there the function itself is missing.
    if (mode === 'thrown' || mode === 'rise') document.exitPointerLock?.()
    sync()
  }

  const game = new Game(renderer, sound, {
    mode: onMode,
    ended(won, seconds) {
      const best = bestTime()
      if (won && seconds < best) store.set('best', String(seconds))
      const record = won ? Math.min(best, seconds) : best
      const score: [string, string][] = [['Time', clock(seconds)]]
      if (Number.isFinite(record)) score.push(['Best', clock(record)])
      if (won) say('Field cleared', seconds < best ? 'All ten bombs found, and that is your best time.' : 'All ten bombs found.', score, ['again', 'home'])
      else say('Boom', 'You cut a plot with a bomb in it.', score, ['again', 'home'])
      $('again').focus({ preventScroll: true })
    },
  })
  const fingers = new Touch(game, canvas, $('stick'), () => sensitivity, () => panel.classList.add('away'))
  /** Straight into a new field, seen from the sky. */
  const regrow = () => {
    game.regrow()
    cuts = 0
    game.home = false
    game.toSky()
    onMode(game.mode)
  }
  /** Back to the menu. A game in progress waits there. */
  const goHome = () => {
    if (ended()) {
      game.regrow()
      cuts = 0
    }
    game.home = true
    game.toSky()
    showMenu(game.board.status === 'live')
    onMode(game.mode)
  }

  showMenu(false)
  hud.hidden = false
  canvas.classList.add('ready')

  // ---- Input
  const follow = (e: PointerEvent) => {
    const now = e.pointerType !== 'mouse'
    if (now !== touch) setTouch(now)
  }
  const setTouch = (on: boolean) => {
    touch = game.touch = on
    arrange()
    onMode(game.mode)
  }
  setTouch(touch)
  upright.addEventListener('change', () => {
    fingers.reset()
    sync()
  })
  window.addEventListener('pointerdown', follow, true)
  window.addEventListener('pointermove', follow, true)
  // Phones allow sound only once a finger lifts.
  window.addEventListener('pointerup', () => sound.start())
  const strike = () => {
    game.strike()
    if (++cuts > 6) $('keys').classList.add('faint')
  }
  const press = (id: string, act: () => void) => $(id).addEventListener('pointerdown', (e) => {
    act()
    fingers.look(e)
  })
  press('cut', strike)
  press('flag', () => game.flag())
  $('menu').addEventListener('click', openMenu)
  $('view-switch').addEventListener('click', () => {
    if (game.mode === 'ground') game.rise()
    else if (game.dropBack()) void lock()
  })

  // Browsers replay a tap as mouse events. The fingers have already handled it.
  window.addEventListener('contextmenu', (e) => e.preventDefault())
  window.addEventListener('mousemove', (e) => {
    if (touch) return
    game.mouse = [(e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2]
    if (document.pointerLockElement === canvas) game.look(e.movementX, e.movementY, sensitivity)
  })
  document.addEventListener('mouseleave', () => (game.mouse = null))
  canvas.addEventListener('mousedown', (e) => {
    if (touch) return
    sound.start()
    if (game.mode === 'ground') {
      if (!document.pointerLockElement) return void lock()
      if (e.button === 0) strike()
      if (e.button === 2) game.flag()
    } else if (e.button === 0 && game.pick()) {
      panel.classList.add('away')
      void lock()
    }
  })
  window.addEventListener('keydown', (e) => {
    if (pause.open) return
    if (e.code === 'Tab' && (game.mode === 'ground' || (game.mode === 'sky' && game.board.status === 'live'))) {
      e.preventDefault()
      if (e.repeat) return
      if (game.mode === 'ground') game.rise()
      else if (game.dropBack()) void lock()
      return
    }
    if (e.code === 'Escape' && !document.pointerLockElement && !game.home && !ended()) {
      e.preventDefault()
      openMenu()
      return
    }
    if (game.mode === 'ground' && !e.metaKey && !e.ctrlKey) {
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault()
      game.keys.add(e.code)
    }
  })
  window.addEventListener('keyup', (e) => game.keys.delete(e.code))
  window.addEventListener('blur', () => game.keys.clear())
  document.addEventListener('pointerlockchange', () => {
    if (!touch && !document.pointerLockElement && game.mode === 'ground') openMenu()
    sync()
  })

  // ---- Pause menu and results
  $('again').addEventListener('click', regrow)
  $('home').addEventListener('click', goHome)
  $('play').addEventListener('click', () => {
    if (game.board.status === 'live') {
      if (game.dropBack()) void lock()
      return
    }
    game.home = false
    // Cuts the opening flight short.
    if (game.mode === 'intro') game.pick()
    onMode(game.mode)
  })
  $('resume').addEventListener('click', () => pause.close())
  // Covers every way out of the menu: Resume, Escape, or the browser closing it.
  pause.addEventListener('close', () => {
    sync()
    void lock()
  })
  $('restart').addEventListener('click', () => {
    regrow()
    pause.close()
  })
  $('leave').addEventListener('click', () => {
    goHome()
    pause.close()
  })
  const speed = $<HTMLInputElement>('speed'), qual = $<HTMLSelectElement>('quality'), snd = $<HTMLInputElement>('sound')
  speed.value = String(sensitivity)
  qual.value = quality
  snd.checked = sound.on
  speed.addEventListener('input', () => { sensitivity = Number(speed.value); store.set('speed', speed.value) })
  qual.addEventListener('change', () => { renderer.quality = levels[qual.value]; renderer.scale = 1; store.set('quality', qual.value) })
  snd.addEventListener('change', () => { sound.on = snd.checked; store.set('sound', snd.checked ? 'on' : 'off') })

  // ---- Loop
  let last = performance.now(), slow = 0, frames = 0, spent = 0
  let running = true
  void renderer.lost.then(() => {
    running = false
    stop('Minesweeper', 'The graphics device was reset. Reload the page to keep playing.')
  })
  const tick = (now: number) => {
    if (!running) return
    const gap = (now - last) / 1000
    last = now
    const dt = Math.min(gap, 0.05)
    // Windows and Linux ignore a touchpad while a key is held, so the arrows can look around as you walk.
    const held = (key: string) => Number(game.keys.has(key))
    const lx = held('ArrowRight') - held('ArrowLeft'), ly = held('ArrowDown') - held('ArrowUp')
    if (lx || ly) game.look(lx * KEY_LOOK * dt, ly * KEY_LOOK * dt, sensitivity)
    game.frame(dt)
    // Lower the resolution when frames keep arriving late. Longer gaps mean a hidden page.
    if (gap < 1) {
      frames++
      spent += gap
      if (gap > 1 / 45) slow++
    }
    if (frames >= 90 || (spent > 1.5 && frames > 4)) {
      const rate = frames / spent
      if (slow > frames * 0.45 && renderer.scale > 0.5) renderer.scale = Math.max(0.5, renderer.scale * (rate < 24 ? 0.7 : 0.86))
      frames = slow = spent = 0
    }
    const left = game.board.minesLeft
    $('mines').textContent = String(left)
    $('mines-label').textContent = left === 1 ? 'bomb left' : 'bombs left'
    $('clock').textContent = clock(game.clock)
    hud.classList.toggle('hot', game.mode === 'ground' && game.canAct)
    canvas.classList.toggle('point', game.mode === 'sky' && game.canAct)
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
  if (process.env.NODE_ENV !== 'production') Object.assign(window, { game, renderer })
}
void boot()
