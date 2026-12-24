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
  document.body.classList.remove('notice')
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
  // The title is a result now, and nobody signs those.
  $('by').hidden = !!score.length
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
    const missing = e instanceof Error && e.message === 'no-webgpu'
    return stop('Minesweeper', missing
      ? touch
        ? 'This browser cannot run WebGPU. Try Safari on iOS 26 or later, or a current Chrome on Android.'
        : 'This browser cannot run WebGPU. Try a current version of Chrome, Edge or Safari.'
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
    game.paused = pause.open || (game.mode === 'ground' && !held)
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
  const onMode = (mode: Mode) => {
    const live = game.board.status === 'live'
    hud.classList.toggle('ground', mode === 'ground')
    hud.classList.toggle('live', live && (mode === 'ground' || mode === 'sky'))
    $('view-switch').textContent = mode === 'sky' ? 'Land' : 'Sky'
    fingers.reset()
    if (mode === 'ground') {
      panel.classList.add('away')
      hints(touch
        ? [['Left thumb', 'walk'], ['Right thumb', 'look']]
        : [['Click', 'cut'], ['Right click', 'flag'], ['W A S D', 'walk'], ['Tab', 'view from the sky']])
      if (cuts > 6) $('keys').classList.add('faint')
    } else if (mode === 'sky' && live) hints(touch
      ? [['Tap an open plot', 'to land there']]
      : [['Click an open plot', 'to land there'], ['Tab', 'drop back down']])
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
  const fingers = new Touch(game, canvas, $('stick'), () => sensitivity, () => panel.classList.add('away'))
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
  addEventListener('pointerdown', follow, true)
  addEventListener('pointermove', follow, true)
  // Phones allow sound only once a finger lifts.
  addEventListener('pointerup', () => sound.start())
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
  addEventListener('contextmenu', (e) => e.preventDefault())
  addEventListener('mousemove', (e) => {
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
    if (!touch && !document.pointerLockElement && game.mode === 'ground') openMenu()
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
    game.frame(Math.min(gap, 0.05))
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
  if (import.meta.env.DEV) Object.assign(window, { game, renderer })
}
void boot()
