import type { Game } from './game'

/** How far the thumb travels from rest to full walking speed, in CSS pixels. */
const TRAVEL = 46
/** Pushing this much further than that breaks into a run. */
const RUN = 1.7
/** A finger covers less distance than a mouse, so it turns the view further. */
const TURN = 2.5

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
      if (game.mode !== 'ground') {
        if (this.has('pick')) return
        this.fingers.set(e.pointerId, { role: 'pick', x: 0, y: 0 })
        this.point(e)
      } else if (e.clientX < innerWidth * 0.42 && !this.has('walk')) {
        this.fingers.set(e.pointerId, { role: 'walk', x: e.clientX, y: e.clientY })
        this.push(0, 0)
        stick.style.left = e.clientX + 'px'
        stick.style.top = e.clientY + 'px'
        stick.classList.add('held')
      } else this.look(e)
    })
    addEventListener('pointermove', (e) => {
      const f = this.fingers.get(e.pointerId)
      if (!f) return
      if (f.role === 'pick') this.point(e)
      else if (f.role === 'walk') this.push(e.clientX - f.x, e.clientY - f.y)
      else {
        game.look((e.clientX - f.x) * TURN, (e.clientY - f.y) * TURN, this.speed())
        f.x = e.clientX
        f.y = e.clientY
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
    addEventListener('pointerup', lift)
    addEventListener('pointercancel', lift)
  }

  /** Lets a finger look around. Buttons use this too, so a thumb can act and keep aiming. */
  look(e: PointerEvent) {
    this.fingers.set(e.pointerId, { role: 'look', x: e.clientX, y: e.clientY })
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
    const r = this.canvas.getBoundingClientRect()
    this.game.point([((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2])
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
