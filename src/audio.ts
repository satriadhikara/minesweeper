/** Every sound is synthesized. Nothing is loaded. */
export class Sound {
  private ctx?: AudioContext
  private out!: GainNode
  private wet!: ConvolverNode
  private noise!: AudioBuffer
  private wind!: GainNode
  private _on = true

  get on() {
    return this._on
  }
  set on(v: boolean) {
    this._on = v
    if (this.ctx) this.out.gain.setTargetAtTime(v ? 0.8 : 0, this.ctx.currentTime, 0.05)
  }

  /** Browsers only allow audio after a click or key press. */
  start() {
    if (this.ctx) return void this.ctx.resume()
    const c = (this.ctx = new AudioContext())
    const comp = c.createDynamicsCompressor()
    comp.threshold.value = -14
    comp.ratio.value = 5
    this.out = c.createGain()
    this.out.gain.value = this._on ? 0.8 : 0
    this.out.connect(comp).connect(c.destination)

    this.noise = c.createBuffer(1, c.sampleRate * 3, c.sampleRate)
    const d = this.noise.getChannelData(0)
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
    const ir = c.createBuffer(2, c.sampleRate * 2.6, c.sampleRate)
    for (let ch = 0; ch < 2; ch++) {
      const x = ir.getChannelData(ch)
      for (let i = 0; i < x.length; i++) x[i] = (Math.random() * 2 - 1) * (1 - i / x.length) ** 3.2
    }
    this.wet = c.createConvolver()
    this.wet.buffer = ir
    const wetGain = c.createGain()
    wetGain.gain.value = 0.35
    this.wet.connect(wetGain).connect(this.out)

    // Wind through grass, with the sea far below it.
    this.wind = c.createGain()
    this.wind.gain.value = 0.05
    this.wind.connect(this.out)
    this.loop(1900, 0.5, 0.8, 0.13)
    this.loop(420, 0.4, 1.5, 0.07)
  }

  private loop(freq: number, q: number, level: number, rate: number) {
    const c = this.ctx!
    const s = c.createBufferSource()
    s.buffer = this.noise
    s.loop = true
    const f = c.createBiquadFilter()
    f.type = 'bandpass'
    f.frequency.value = freq
    f.Q.value = q
    const g = c.createGain()
    g.gain.value = level
    const lfo = c.createOscillator()
    lfo.frequency.value = rate
    const depth = c.createGain()
    depth.gain.value = level * 0.6
    lfo.connect(depth).connect(g.gain)
    s.connect(f).connect(g).connect(this.wind)
    s.start(0, Math.random() * 2)
    lfo.start()
  }

  /** Louder wind high above the field. */
  altitude(k: number) {
    if (this.ctx) this.wind.gain.setTargetAtTime(0.05 + k * 0.06, this.ctx.currentTime, 0.4)
  }

  private hiss(o: { at?: number; dur: number; from: number; to: number; q?: number; gain: number; type?: BiquadFilterType; attack?: number; wet?: boolean }) {
    if (!this.ctx) return
    const c = this.ctx, t = c.currentTime + (o.at ?? 0)
    const s = c.createBufferSource()
    s.buffer = this.noise
    const f = c.createBiquadFilter()
    f.type = o.type ?? 'bandpass'
    f.Q.value = o.q ?? 1
    f.frequency.setValueAtTime(o.from, t)
    f.frequency.exponentialRampToValueAtTime(o.to, t + o.dur)
    const g = c.createGain()
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(o.gain, t + (o.attack ?? 0.005))
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur)
    s.connect(f).connect(g).connect(this.out)
    if (o.wet) g.connect(this.wet)
    s.start(t, Math.random() * 1.5, o.dur + 0.1)
  }

  private tone(o: { at?: number; dur: number; from: number; to?: number; gain: number; type?: OscillatorType; attack?: number; wet?: boolean }) {
    if (!this.ctx) return
    const c = this.ctx, t = c.currentTime + (o.at ?? 0)
    const s = c.createOscillator()
    s.type = o.type ?? 'sine'
    s.frequency.setValueAtTime(o.from, t)
    if (o.to) s.frequency.exponentialRampToValueAtTime(o.to, t + o.dur)
    const g = c.createGain()
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(o.gain, t + (o.attack ?? 0.004))
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur)
    s.connect(g).connect(this.out)
    if (o.wet) g.connect(this.wet)
    s.start(t)
    s.stop(t + o.dur + 0.05)
  }

  swing() {
    this.hiss({ dur: 0.34, from: 500, to: 3200, q: 1.6, gain: 0.32, attack: 0.16 })
    for (const [f, g] of [[2310, 0.018], [3870, 0.012], [5640, 0.007]]) this.tone({ at: 0.1, dur: 0.7, from: f, gain: g, wet: true })
  }
  cut(plots: number) {
    this.hiss({ dur: 0.2, from: 5200, to: 1500, q: 0.7, gain: 0.55 })
    this.hiss({ at: 0.03, dur: 0.38, from: 2600, to: 700, q: 0.8, gain: 0.3 })
    // The wave keeps rustling for as long as it spreads.
    const waves = Math.min(12, Math.ceil(plots / 3))
    for (let i = 1; i < waves; i++)
      this.hiss({ at: i * 0.075, dur: 0.3, from: 4200 - i * 120, to: 1300, q: 0.8, gain: 0.24 * (1 - i / (waves + 3)) })
  }
  thud() {
    this.tone({ dur: 0.24, from: 105, to: 42, gain: 0.55 })
    this.hiss({ dur: 0.25, from: 1600, to: 400, gain: 0.2 })
  }
  flag(planted: boolean) {
    this.tone({ dur: 0.13, from: planted ? 190 : 260, to: planted ? 90 : 340, gain: 0.4, type: 'triangle' })
    this.hiss({ at: 0.05, dur: 0.22, from: 900, to: 1700, q: 1.2, gain: 0.16, attack: 0.05 })
  }
  step() {
    this.hiss({ dur: 0.13, from: 2100 + Math.random() * 900, to: 900, q: 0.8, gain: 0.06 + Math.random() * 0.03, attack: 0.03 })
  }
  whoosh(dur: number) {
    this.hiss({ dur, from: 260, to: 1500, q: 0.8, gain: 0.42, attack: dur * 0.7 })
  }
  boom(near: number) {
    this.tone({ dur: 1.9, from: 88, to: 21, gain: 0.95 * near, wet: true })
    this.tone({ dur: 0.4, from: 190, to: 38, gain: 0.7 * near, type: 'triangle' })
    this.hiss({ dur: 0.1, from: 7000, to: 2000, q: 0.3, gain: 0.9 * near, type: 'lowpass' })
    this.hiss({ dur: 2.3, from: 2600, to: 70, q: 0.4, gain: 0.85 * near, type: 'lowpass', wet: true })
    for (let i = 0; i < 9; i++) this.hiss({ at: 0.5 + Math.random() * 1.5, dur: 0.07, from: 1500, to: 500, gain: 0.08 * near })
  }
  ring() {
    this.tone({ dur: 3.4, from: 5900, gain: 0.05, attack: 0.05 })
  }
  win() {
    ;[392, 493.9, 587.3, 784, 987.8].forEach((f, i) => {
      this.tone({ at: i * 0.13, dur: 2.4, from: f, gain: 0.13, type: 'triangle', attack: 0.02, wet: true })
      this.tone({ at: i * 0.13, dur: 1.6, from: f * 2, gain: 0.03, wet: true })
    })
  }
}
