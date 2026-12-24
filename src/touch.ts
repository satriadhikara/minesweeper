import type { Game } from './game'

/** How far the thumb travels from rest to full walking speed, in CSS pixels. */
const TRAVEL = 46
/** Pushing this much further than that breaks into a run. */
const RUN = 1.7
/** A finger covers less distance than a mouse, so it turns the view further. */
const TURN = 2.5

/** Where a finger is on the page, which lies on its side while a phone is held upright. */
const spot = (e: PointerEvent): [number, number] =>
  document.body.classList.contains('turned') ? [e.clientY, innerWidth - e.clientX] : [e.clientX, e.clientY]

type Finger = { role: 'walk' | 'look' | 'pick'; x: number; y: number }

/**
 * Fingers on the field. On the ground the left side walks and the rest looks
 * around; in the sky a finger highlights a plot and picks it on release.
 */
export class Touch {
  private fingers = new Map<number, Finger>()

  constructor(
    private game: Game, private canvas: HTMLElement, private stick: HTMLElement,
    private speed: () => number, private picked: () => void,
  ) {
    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') return
      const [x, y] = spot(e)
      if (game.mode !== 'ground') {
        if (this.has('pick')) return
        this.fingers.set(e.pointerId, { role: 'pick', x: 0, y: 0 })
        this.point(e)
      } else if (x < canvas.clientWidth * 0.42 && !this.has('walk')) {
        this.fingers.set(e.pointerId, { role: 'walk', x, y })
        this.push(0, 0)
        stick.style.left = x + 'px'
        stick.style.top = y + 'px'
        stick.classList.add('held')
      } else this.look(e)
    })
    window.addEventListener('pointermove', (e) => {
      const f = this.fingers.get(e.pointerId)
      if (!f) return
      const [x, y] = spot(e)
      if (f.role === 'pick') this.point(e)
      else if (f.role === 'walk') this.push(x - f.x, y - f.y)
      else {
        game.look((x - f.x) * TURN, (y - f.y) * TURN, this.speed())
        f.x = x
        f.y = y
      }
    })
    const lift = (e: PointerEvent) => {
      const f = this.fingers.get(e.pointerId)
      if (!f) return
      this.fingers.delete(e.pointerId)
      if (f.role === 'walk') this.rest()
      if (f.role !== 'pick') return
      if (e.type === 'pointerup') {
        this.point(e)
        if (game.pick()) this.picked()
      }
      game.point(null)
    }
    window.addEventListener('pointerup', lift)
    window.addEventListener('pointercancel', lift)
  }

  /** Lets a finger look around. Buttons use this too, so a thumb can act and keep aiming. */
  look(e: PointerEvent) {
    const [x, y] = spot(e)
    this.fingers.set(e.pointerId, { role: 'look', x, y })
  }

  /** Forgets every finger, for when the view changes under them. */
  reset() {
    if (this.has('pick')) this.game.point(null)
    this.fingers.clear()
    this.rest()
  }

  private has(role: Finger['role']) {
    return [...this.fingers.values()].some((f) => f.role === role)
  }

  private point(e: PointerEvent) {
    const [x, y] = spot(e)
    this.game.point([(x / this.canvas.clientWidth) * 2 - 1, 1 - (y / this.canvas.clientHeight) * 2])
  }

  private push(dx: number, dy: number) {
    const d = Math.hypot(dx, dy) / TRAVEL
    const k = 1 / (TRAVEL * Math.max(1, d))
    this.game.stick = { move: d < 0.12 ? [0, 0] : [dx * k, dy * k], run: d > RUN }
    this.stick.style.setProperty('--x', dx * k * TRAVEL + 'px')
    this.stick.style.setProperty('--y', dy * k * TRAVEL + 'px')
  }

  private rest() {
    this.push(0, 0)
    this.stick.removeAttribute('style')
    this.stick.classList.remove('held')
  }
}
