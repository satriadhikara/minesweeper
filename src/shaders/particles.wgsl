// Debris: every particle's path is a closed-form function of its event, so there
// is nothing to simulate or store per particle.
struct Event { pos: vec3f, time: f32, dir: vec3f, kind: f32, seed: f32, life: f32, pad: vec2f }
@group(1) @binding(0) var<storage, read> events: array<Event>;

struct BitOut {
  @builtin(position) pos: vec4f,
  @location(0) world: vec3f,
  @location(1) uv: vec2f,
  @location(2) color: vec3f,
  @location(3) @interpolate(flat) kind: f32,
  @location(4) normal: vec3f,
  @location(5) glow: f32,
}
const CORNER = array<vec2f, 6>(vec2f(-1, -1), vec2f(1, -1), vec2f(-1, 1), vec2f(-1, 1), vec2f(1, -1), vec2f(1, 1));

/// Throw, land, bounce once, rest.
fn toss(p0: vec3f, v0: vec3f, g: f32, age: f32, ground: f32) -> vec4f {
  let t1 = (v0.y + sqrt(max(v0.y * v0.y + 2.0 * g * (p0.y - ground), 0.0))) / g;
  if (age < t1) { return vec4f(p0 + v0 * age - vec3f(0.0, 0.5 * g * age * age, 0.0), 0.0); }
  let land = vec3f(p0.x + v0.x * t1, ground, p0.z + v0.z * t1);
  let vy = (g * t1 - v0.y) * 0.3;
  let t2 = 2.0 * vy / g;
  let a = min(age - t1, t2);
  return vec4f(land + vec3f(v0.x * 0.35 * a, vy * a - 0.5 * g * a * a, v0.z * 0.35 * a), select(0.0, 1.0, age - t1 >= t2));
}

@vertex fn bitVS(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> BitOut {
  var o: BitOut;
  o.pos = vec4f(0.0, 0.0, -1.0, 1.0);
  let e = events[ii / 4096u];
  let k = ii % 4096u;
  let age0 = F.cam.w - e.time;
  let h = pcg4(vec4u(k, u32(e.seed), 3u, 5u));
  let g = pcg4(vec4u(k, u32(e.seed), 23u, 41u));
  let c = CORNER[vi];
  o.uv = c;
  o.kind = e.kind;
  let phi = h.x * 6.283;
  let out = vec3f(cos(phi), 0.0, sin(phi));
  var age = age0;
  var p = vec3f(0.0);
  var size = vec2f(0.02);
  var axis = normalize(vec3f(h.y - 0.5, h.z - 0.5, h.w - 0.5) + 0.001);
  var spin = (g.x - 0.5) * 30.0;
  var streak = vec3f(0.0);
  o.glow = 0.0;

  if (e.kind < 0.5) {
    // Clippings off the scythe.
    age = age0 - h.y * 0.12;
    if (age < 0.0 || age > e.life) { return o; }
    let start = e.pos + vec3f((h.z - 0.5) * 2.0, 0.3 + h.w * 1.2, (g.y - 0.5) * 2.0);
    let v = e.dir * (1.2 + 3.4 * g.z) + out * 1.4 * g.w + vec3f(0.0, 1.2 + 3.2 * g.x, 0.0);
    let r = toss(start, v * vec3f(0.8, 1.0, 0.8), 6.5, age, 0.03);
    p = r.xyz + vec3f(WIND.x, 0.0, WIND.y) * 0.35 * min(age, 1.2) * (1.0 - r.w);
    size = vec2f(0.0065, 0.05 + 0.11 * g.y) * (1.0 - smoothstep(e.life * 0.6, e.life, age));
    spin *= select(1.0, 0.0, r.w > 0.5);
    o.color = mix(vec3f(0.14, 0.24, 0.035), vec3f(0.5, 0.42, 0.17), g.w);
  } else if (e.kind < 1.5) {
    // Clods of earth.
    if (age < 0.0 || age > e.life) { return o; }
    let up = 5.0 + 15.0 * h.z * h.z;
    let v = out * (1.0 + 7.5 * h.y) * (1.2 - 0.6 * h.z) + vec3f(0.0, up, 0.0);
    let r = toss(e.pos + out * 0.4 * h.w, v, 15.0, age, 0.02);
    p = r.xyz;
    let s = 0.022 + 0.1 * pow(g.y, 6.0) + 0.022 * g.w;
    size = vec2f(s, s * (0.7 + 0.5 * g.z)) * (1.0 - smoothstep(e.life - 1.5, e.life, age));
    spin *= select(0.6, 0.0, r.w > 0.5);
    o.color = mix(vec3f(0.05, 0.032, 0.02), vec3f(0.19, 0.12, 0.065), g.w);
    o.glow = exp(-age * 3.5) * step(0.75, g.z) * 1.6;
  } else if (e.kind < 2.5) {
    // Sparks and embers: fast streaks that turn into drifting motes.
    age = age0 - h.y * 0.06;
    let life = e.life * (0.25 + 0.75 * g.x * g.x);
    if (age < 0.0 || age > life) { return o; }
    let v = out * (2.0 + 13.0 * h.z) + vec3f(0.0, 3.0 + 17.0 * g.y, 0.0);
    let drag = 1.9;
    let d = (1.0 - exp(-drag * age)) / drag;
    let swirl = vec3f(sin(age * 3.0 + h.w * 20.0), 0.6, cos(age * 2.6 + h.x * 20.0)) * 0.3 * age;
    p = e.pos + v * d + swirl + vec3f(WIND.x, 0.0, WIND.y) * age * 0.9 - vec3f(0.0, 1.15 * age * age * 0.5, 0.0);
    streak = v * exp(-drag * age) * 0.011;
    let f = 1.0 - age / life;
    size = vec2f(0.0035 + 0.006 * g.w * g.w);
    o.glow = 26.0 * f * f * (0.6 + 0.4 * sin(age * 30.0 + h.x * 90.0));
    o.color = mix(vec3f(1.0, 0.2, 0.03), vec3f(1.0, 0.62, 0.22), f);
    if (p.y < 0.02) { p.y = 0.02; }
  } else if (e.kind < 3.5) {
    // Seed fluff rising in celebration.
    age = age0 - h.y * 3.0;
    if (age < 0.0 || age > e.life) { return o; }
    let start = vec3f((h.z - 0.5) * 20.0, 0.5 + h.w, (g.y - 0.5) * 20.0);
    p = start + vec3f(WIND.x * age * 1.1 + sin(age * 1.3 + h.x * 9.0) * 0.5, age * (0.9 + 1.2 * g.z), WIND.y * age * 1.1 + cos(age + h.w * 9.0) * 0.5);
    size = vec2f(0.03) * smoothstep(0.0, 0.5, age) * (1.0 - smoothstep(e.life * 0.7, e.life, age));
    o.color = vec3f(1.0, 0.9, 0.72);
    o.glow = 0.7;
  } else {
    // Pollen that always hangs in the air around the camera.
    let box = vec3f(14.0, 5.0, 14.0);
    let q = h.xyz * box + vec3f(WIND.x, 0.05, WIND.y) * F.cam.w * (0.2 + 0.3 * g.x) + vec3f(sin(F.cam.w * 0.7 + g.y * 30.0), sin(F.cam.w * 0.9 + g.z * 30.0), 0.0) * 0.25;
    p = F.cam.xyz + (fract((q - F.cam.xyz) / box) - 0.5) * box;
    let d = distance(p, F.cam.xyz);
    size = vec2f(0.0035 + 0.004 * g.w) * smoothstep(0.5, 1.6, d) * (1.0 - smoothstep(4.5, 6.8, d));
    let s = pow(sat(dot(normalize(p - F.cam.xyz), F.sun.xyz)), 4.0);
    o.color = vec3f(1.0, 0.82, 0.5);
    o.glow = 0.35 + 5.0 * s;
  }

  let toCam = normalize(F.cam.xyz - p);
  var a = normalize(cross(vec3f(0.0, 1.0, 0.0), toCam));
  var b = cross(toCam, a);
  if (e.kind < 1.5) {
    let q = age * spin + h.w * 6.283;
    a = normalize(cross(axis, vec3f(0.31, 0.9, 0.2)));
    b = cross(axis, a);
    let ca = cos(q);
    let sa = sin(q);
    let a2 = a * ca + axis * sa;
    a = mix(a2, normalize(cross(vec3f(0.0, 1.0, 0.0), toCam)), select(0.0, 0.75, e.kind > 0.5));
    b = mix(b, cross(toCam, normalize(cross(vec3f(0.0, 1.0, 0.0), toCam))), select(0.0, 0.75, e.kind > 0.5));
  } else if (dot(streak, streak) > 1e-6) {
    b = streak / size.y + normalize(streak);
    a = normalize(cross(b, toCam));
  }
  let px = distance(p, F.cam.xyz) * F.fwd.w * 0.6;
  let w = max(size, vec2f(px) * step(1e-5, size.x));
  o.world = p + a * c.x * w.x + b * c.y * w.y;
  o.normal = normalize(a * c.x + b * c.y + toCam * 0.8);
  o.pos = F.viewProj * vec4f(o.world, 1.0);
  return o;
}

@fragment fn bitFS(in: BitOut) -> @location(0) vec4f {
  let grain = textureSample(noiseT, samp, in.uv * 0.16 + in.color.xy * 19.0).r;
  let r = length(in.uv);
  if (in.kind > 0.5 && in.kind < 1.5 && r > 0.1 + grain * 1.05) { discard; }
  var c = in.color;
  if (in.kind < 1.5) {
    // Clods are lumps, with a dark side and a rough face.
    let rough = vec3f(grain - 0.5, in.color.r * 3.0 - grain, 0.5 - grain) * step(0.5, in.kind);
    let n = normalize(normalize(in.normal) + rough * 1.2);
    let sh = shadow(in.world, vec3f(0.0), 2.0, 0.3);
    c = in.color * (0.7 + 0.6 * grain) * (SUN * sh * (sat(dot(n, F.sun.xyz)) * 0.8 + select(0.0, 0.45, in.kind < 0.5)) + ambient(n) + blastLight(in.world, n));
    c += vec3f(1.0, 0.3, 0.05) * in.glow;
    return vec4f(fog(c, in.world), dot(in.world - F.cam.xyz, F.fwd.xyz));
  }
  let soft = pow(sat(1.0 - r), 1.5);
  return vec4f(c * in.glow * soft, 0.0);
}

// Smoke, dust and fireballs: soft sprites sorted back to front on the CPU.
struct Puff { pos: vec3f, size: f32, color: vec3f, alpha: f32, heat: f32, spin: f32, seed: f32, erode: f32 }
@group(1) @binding(1) var<storage, read> puffs: array<Puff>;
struct PuffOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) world: vec3f,
  @location(2) @interpolate(flat) id: u32,
  @location(3) light: vec4f,
}
@vertex fn puffVS(@builtin(vertex_index) vi: u32, @builtin(instance_index) id: u32) -> PuffOut {
  let q = puffs[id];
  let c = CORNER[vi];
  let s = sin(q.spin);
  let k = cos(q.spin);
  let r = vec2f(c.x * k - c.y * s, c.x * s + c.y * k);
  let right = normalize(F.right.xyz);
  let up = normalize(F.up.xyz);
  var o: PuffOut;
  o.uv = c;
  o.world = q.pos + (right * r.x + up * r.y) * q.size;
  o.id = id;
  o.light = vec4f(blastLight(q.pos, vec3f(0.0, 1.0, 0.0)), cloudShade(q.pos));
  o.pos = F.viewProj * vec4f(o.world, 1.0);
  return o;
}
@group(2) @binding(0) var sceneT: texture_depth_multisampled_2d;
@group(2) @binding(1) var sceneColorT: texture_2d<f32>;
/// Smoke that thins out where it meets solid things, so their outlines never cut it.
@fragment fn softPuffFS(in: PuffOut) -> @location(0) vec4f {
  // Depth is stored as the near plane, 0.05, over the distance.
  let behind = 0.05 / max(textureLoad(sceneT, vec2i(in.pos.xy), 0), 1e-6);
  return smoke(in, sat((behind - in.pos.w) / (0.12 + 0.35 * puffs[in.id].size)));
}
/// WebGL cannot read multisampled depth, but the alpha of the scene holds the distance too.
@fragment fn softPuffGL(in: PuffOut) -> @location(0) vec4f {
  let behind = textureLoad(sceneColorT, vec2i(in.pos.xy), 0).a;
  return smoke(in, sat((behind - in.pos.w) / (0.12 + 0.35 * puffs[in.id].size)));
}
@fragment fn puffFS(in: PuffOut) -> @location(0) vec4f { return smoke(in, 1.0); }
fn smoke(in: PuffOut, fade: f32) -> vec4f {
  let q = puffs[in.id];
  let off = vec2f(q.seed * 0.37, q.seed * 0.71);
  let n1 = textureSample(noiseT, samp, in.uv * 0.16 + off);
  let n2 = textureSample(noiseT, samp, in.uv * 0.42 + off.yx + n1.rg * 0.12);
  let r = length(in.uv);
  let shape = (1.0 - r) * 1.7 + (n1.r - 0.5) * 1.15 + (n2.a - 0.35) * 0.55 - q.erode * 1.15;
  var a = smoothstep(0.05, 0.75, shape) * smoothstep(1.0, 0.72, r) * q.alpha * fade;
  a *= smoothstep(-0.15, 0.6, in.world.y);
  a *= smoothstep(0.3, 2.2, distance(in.world, F.cam.xyz));
  if (a < 0.003) { discard; }
  let right = normalize(F.right.xyz);
  let up = normalize(F.up.xyz);
  let s = sin(q.spin);
  let k = cos(q.spin);
  let b = in.uv * 1.1 + (vec2f(n1.g, n2.r) - 0.5) * 1.5;
  let w = vec2f(b.x * k - b.y * s, b.x * s + b.y * k);
  let n = normalize(right * w.x + up * w.y - normalize(F.fwd.xyz) * 0.75);
  let view = normalize(in.world - F.cam.xyz);
  let L = F.sun.xyz;
  let edge = 1.0 - sat(shape);
  let rim = pow(sat(dot(view, L)), 4.0) * edge * 2.2;
  let wrap = sat(dot(n, L) * 0.6 + 0.4);
  let cavity = 0.55 + 0.75 * n2.r;
  var c = q.color * cavity * (SUN * in.light.w * (wrap * 0.62 + rim) + ambient(n) * 1.15 + in.light.rgb * 0.6);
  // Fire shows through the folds, and soot closes over it as it cools.
  let fold = n2.a * 0.75 + n1.a * 0.45 + (n2.r - 0.5) * 0.5;
  let heat = q.heat * sat(shape * 0.8 + 0.25) * smoothstep(0.75 - q.heat * 0.6, 1.15 - q.heat * 0.45, fold + 0.25);
  let fire = vec3f(1.0, 0.055 + 0.3 * sat(heat * 0.8), 0.004 + 0.09 * sat(heat - 0.5)) * heat * heat * 15.0;
  c = c * mix(1.0, 0.25, sat(q.heat)) * (1.0 - 0.8 * sat(heat)) + fire;
  return vec4f(fog(c, in.world) * a, a);
}
