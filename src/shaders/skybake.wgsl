// The sky, baked once at load: noise for the clouds, then clear air, then clouds
// raymarched into a panorama.
struct Tile { rect: vec4f }
@group(1) @binding(0) var<uniform> B: Tile;
@group(1) @binding(1) var cloudT: texture_3d<f32>;
@group(1) @binding(2) var wrapS: sampler;
@group(1) @binding(3) var noiseOut: texture_storage_3d<rgba8unorm, write>;

// ---- Tileable noise volume

fn cell(p: vec3i, period: i32, seed: u32) -> vec3f {
  let q = ((p % period) + period) % period;
  return pcg4(vec4u(vec3u(q), seed)).xyz;
}
/// 1 at scattered points, falling to 0 between them: the bulges of a cumulus.
fn puffs(x: vec3f, period: i32) -> f32 {
  let p = x * f32(period);
  let i = vec3i(floor(p));
  var d = 1.0;
  for (var a = -1; a <= 1; a++) { for (var b = -1; b <= 1; b++) { for (var c = -1; c <= 1; c++) {
    let o = vec3i(a, b, c);
    let v = vec3f(o) + cell(i + o, period, 3u) - fract(p);
    d = min(d, dot(v, v));
  } } }
  return 1.0 - sqrt(d);
}
fn corner(i: vec3i, f: vec3f, period: i32) -> f32 {
  return dot(normalize(cell(i, period, 9u) * 2.0 - 1.0), f);
}
fn perlin(x: vec3f, period: i32) -> f32 {
  let p = x * f32(period);
  let i = vec3i(floor(p));
  let f = fract(p);
  let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  let o = vec2i(0, 1);
  let q = vec2f(0.0, 1.0);
  let a = mix(mix(corner(i, f, period), corner(i + o.yxx, f - q.yxx, period), u.x), mix(corner(i + o.xyx, f - q.xyx, period), corner(i + o.yyx, f - q.yyx, period), u.x), u.y);
  let b = mix(mix(corner(i + o.xxy, f - q.xxy, period), corner(i + o.yxy, f - q.yxy, period), u.x), mix(corner(i + o.xyy, f - q.xyy, period), corner(i + o.yyy, f - q.yyy, period), u.x), u.y);
  return mix(a, b, u.z);
}
fn billows(id: vec3u) -> vec4f {
  let x = (vec3f(id) + 0.5) / 128.0;
  let broad = perlin(x, 4) * 0.55 + perlin(x, 8) * 0.3 + perlin(x, 16) * 0.15;
  let big = puffs(x, 5) * 0.6 + puffs(x, 11) * 0.28 + puffs(x, 23) * 0.12;
  let small = puffs(x, 9) * 0.55 + puffs(x, 19) * 0.3 + puffs(x, 37) * 0.15;
  let fine = perlin(x, 12) * 0.5 + perlin(x, 25) * 0.3 + perlin(x, 50) * 0.2;
  return vec4f(sat(broad * 0.9 + 0.5), sat(big), sat(small), sat(fine * 0.9 + 0.5));
}
@compute @workgroup_size(4, 4, 4) fn volume(@builtin(global_invocation_id) id: vec3u) { textureStore(noiseOut, id, billows(id)); }
/// The same for WebGL, which has no compute: one slice per draw, picked by B.rect.x.
@fragment fn volumeGL(in: FullOut) -> @location(0) vec4f { return billows(vec3u(vec2u(in.pos.xy), u32(B.rect.x))); }

// ---- Clear air: single scattering through a curved atmosphere, plus an estimate
// of the light that scatters more than once.

const EARTH = 6360000.0;
const TOP = 6420000.0;
const RAYLEIGH = vec3f(5.8, 13.56, 33.1) * 1e-6;
const HAZE = 4.2e-6;
const OZONE = vec3f(0.65, 1.88, 0.085) * 1e-6;

fn toShell(o: vec3f, d: vec3f, radius: f32) -> f32 {
  let b = dot(o, d);
  return -b + sqrt(max(b * b - dot(o, o) + radius * radius, 0.0));
}
fn thickness(alt: f32) -> vec3f {
  return vec3f(exp(-alt / 8000.0), exp(-alt / 1200.0), max(0.0, 1.0 - abs(alt - 25000.0) / 15000.0));
}
fn extinct(depth: vec3f) -> vec3f { return exp(-(RAYLEIGH * depth.x + vec3f(HAZE * 1.11 * depth.y) + OZONE * depth.z)); }
fn henyey(mu: f32, g: f32) -> f32 {
  return (1.0 - g * g) / (4.0 * PI * pow(max(1.0 + g * g - 2.0 * g * mu, 1e-4), 1.5));
}

@fragment fn air(in: FullOut) -> @location(0) vec4f {
  let d = viewDir(in.uv);
  let o = vec3f(0.0, EARTH + 60.0, 0.0);
  let end = toShell(o, d, TOP);
  let mu = dot(d, F.sun.xyz);
  let pr = 3.0 / (16.0 * PI) * (1.0 + mu * mu);
  let pm = henyey(mu, 0.74) * 0.95 + henyey(mu, 0.95) * 0.05;
  var depth = vec3f(0.0);
  var once = vec3f(0.0);
  var again = vec3f(0.0);
  let N = 48;
  var t = 0.0;
  for (var i = 0; i < N; i++) {
    let t1 = end * pow(f32(i + 1) / f32(N), 2.0);
    let dt = t1 - t;
    let p = o + d * (t + dt * 0.5);
    t = t1;
    let k = thickness(length(p) - EARTH);
    let here = extinct(depth + k * dt * 0.5);
    depth += k * dt;
    var ds = vec3f(0.0);
    let sEnd = toShell(p, F.sun.xyz, TOP);
    for (var j = 0; j < 12; j++) { ds += thickness(length(p + F.sun.xyz * sEnd * (f32(j) + 0.5) / 12.0) - EARTH) * sEnd / 12.0; }
    let sun = extinct(ds);
    once += here * sun * (RAYLEIGH * k.x * pr + vec3f(HAZE * k.y * pm)) * dt;
    again += here * sqrt(sun) * (RAYLEIGH * k.x + vec3f(HAZE * k.y)) * dt / (4.0 * PI) * 0.3;
  }
  return vec4f((once + again) * 27.0, 1.0);
}

// ---- Clouds

const BASE = 950.0;
const THICK = 1700.0;
const DENSE = 0.034;

fn viewDir(uv: vec2f) -> vec3f {
  let az = (uv.x - 0.5) * 2.0 * PI;
  let el = uv.y * uv.y * PI * 0.5;
  return vec3f(sin(az) * cos(el), sin(el), -cos(az) * cos(el));
}
fn vol(p: vec3f) -> vec4f { return textureSampleLevel(cloudT, wrapS, p, 0.0); }

var<private> CLEAR: f32 = 0.0;
/// Cumulus: flat bases where rising air condenses, heaped tops, frayed edges.
fn density(p: vec3f, detail: bool) -> f32 {
  let h = (p.y - BASE) / THICK;
  if (h < 0.0 || h > 1.0) { return 0.0; }
  let area = vol(vec3f(p.x + 5200.0, 9200.0, p.z) / 16000.0).r * 0.55 + vol(vec3f(p.z, 900.0, -p.x) / 6100.0).r * 0.45;
  let cover = smoothstep(0.485, 0.65, area) - CLEAR;
  if (cover <= 0.0) { return 0.0; }
  let top = 0.16 + 0.84 * cover * cover;
  let form = smoothstep(0.0, 0.05, h) * (1.0 - smoothstep(top * 0.35, top, h));
  let s = vol(p / 5100.0);
  let shape = s.r * 0.4 + s.g * 0.75;
  var d = shape * form - (1.0 - cover * 0.8) * 0.62;
  if (d <= 0.0) { return 0.0; }
  if (detail) {
    let a = vol(p / 2750.0 + 0.31);
    let b = vol(p / 1010.0 + 0.77);
    let c = vol(p / 390.0 + 0.13);
    // Billows on top, wisps below.
    let heap = a.b * 0.5 + b.b * 0.32 + c.b * 0.18;
    let wisp = b.a * 0.55 + c.a * 0.45;
    let rough = mix(wisp, 1.0 - heap, smoothstep(0.02, 0.2, h));
    d -= (smoothstep(0.2, 0.8, rough) - 0.12) * 0.5 * (1.0 - smoothstep(0.25, 0.7, d) * 0.6);
  } else { d -= 0.03; }
  return sat(d * 5.5);
}

@fragment fn bake(in: FullOut) -> @location(0) vec4f {
  let d = viewDir(B.rect.xy + in.uv * B.rect.zw);
  var col = skyBase(d);
  let mu = dot(d, F.sun.xyz);
  let sunlight = SUN * vec3f(0.98, 1.08, 1.3);

  // Ice clouds far above, combed out by the wind.
  if (d.y > 0.02) {
    let c = d.xz / (d.y + 0.1);
    let w = vec2f(dot(c, WIND), dot(c, vec2f(-WIND.y, WIND.x)));
    let bend = vol(vec3f(w * 0.05, 0.2)).ra - 0.5;
    let q = w + bend * vec2f(1.2, 2.4);
    let fibre = vol(vec3f(q.x * 0.035, q.y * 0.21, 0.6)).a * 0.5 + vol(vec3f(q.x * 0.11, q.y * 0.8, 0.1)).a * 0.32 + vol(vec3f(q.x * 0.35, q.y * 2.1, 0.9)).a * 0.18;
    let area = smoothstep(0.4, 0.62, vol(vec3f(w * 0.028 + 0.13, 0.4)).r);
    let m = smoothstep(0.4, 0.78, fibre) * area * smoothstep(0.05, 0.3, d.y) * 0.55;
    col = mix(col, sunlight * (0.12 + 0.55 * henyey(mu, 0.7)) + vec3f(0.42, 0.52, 0.66), m);
  }

  if (d.y > 0.003) {
    let R = EARTH;
    let b = R * d.y;
    let t0 = -b + sqrt(b * b + 2.0 * R * BASE + BASE * BASE);
    let t1 = min(-b + sqrt(b * b + 2.0 * R * (BASE + THICK) + (BASE + THICK) * (BASE + THICK)), 95000.0);
    // Keep the sky open around the sun.
    CLEAR = 1.6 * smoothstep(0.9, 0.99, mu);
    let coarse = max(70.0, t0 * 0.011);
    let small = max(11.0, t0 * 0.0022);
    var t = t0 + coarse * dither(in.pos.xy);
    var T = 1.0;
    var L = vec3f(0.0);
    var inside = 0;
    var seen = 0.0;
    var weight = 0.0;
    let zenith = skyBase(vec3f(0.0, 1.0, 0.0));
    for (var i = 0; i < 420; i++) {
      if (t > t1) { break; }
      let p = vec3f(d.x * t, d.y * t + t * t / (2.0 * R) * (1.0 - d.y * d.y), d.z * t);
      if (inside <= 0) {
        if (density(p, false) > 0.0) {
          inside = 9;
          t -= coarse * 0.9;
        }
        t += coarse;
        continue;
      }
      let den = density(p, true);
      if (den < 0.004) {
        inside -= 1;
        t += small * 1.6;
        continue;
      }
      inside = 9;
      var tau = 0.0;
      var s = 18.0;
      var at = 0.0;
      for (var j = 0; j < 7; j++) {
        tau += density(p + F.sun.xyz * (at + s * 0.5), j < 5) * s;
        at += s;
        s *= 1.8;
      }
      tau *= DENSE;
      // Light that scattered more often travels deeper and loses its direction.
      var sun = 0.0;
      var k = 1.0;
      for (var o = 0; o < 4; o++) {
        sun += k * exp(-tau * k * k) * (henyey(mu, 0.78 * k) * 0.45 + henyey(mu, -0.18 * k) * 0.55);
        k *= 0.44;
      }
      let h = sat((p.y - BASE) / THICK);
      let powder = 1.0 - 0.6 * exp(-(den * 40.0 + tau) * 1.1) * (0.5 - 0.5 * mu);
      let sky = (zenith * 0.9 + vec3f(0.27, 0.31, 0.33)) * mix(0.7, 1.3, sqrt(h)) * (1.0 - 0.35 * den);
      let a = 1.0 - exp(-den * DENSE * small);
      L += T * a * (sunlight * sun * powder * 3.5 + sky);
      seen += T * a * t;
      weight += T * a;
      T *= 1.0 - a;
      if (T < 0.012) { break; }
      t += small;
    }
    // Distant clouds sink into the haze.
    let clear = exp(-seen / max(weight, 1e-4) * vec3f(1.6, 2.1, 3.0) * 1.35e-5);
    col = col * T + L * clear + skyBase(normalize(vec3f(d.x, max(d.y, 0.04), d.z))) * (1.0 - clear) * (1.0 - T);
  }
  return vec4f(max(col, vec3f(0.0)), 1.0);
}
