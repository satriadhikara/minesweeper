// Raymarched cumulus, baked once into a panorama at load.
struct Bake { rect: vec4f }
@group(1) @binding(0) var<uniform> B: Bake;

fn hash3(p: vec3i) -> f32 {
  var h = (u32(p.x) * 374761393u) ^ (u32(p.y) * 668265263u) ^ (u32(p.z) * 2147483647u);
  h = (h ^ (h >> 13u)) * 1274126177u;
  return f32((h ^ (h >> 16u)) & 0xffffffu) / 16777215.0;
}
fn vn(p: vec3f) -> f32 {
  let i = vec3i(floor(p));
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = mix(mix(hash3(i), hash3(i + vec3i(1, 0, 0)), u.x), mix(hash3(i + vec3i(0, 1, 0)), hash3(i + vec3i(1, 1, 0)), u.x), u.y);
  let b = mix(mix(hash3(i + vec3i(0, 0, 1)), hash3(i + vec3i(1, 0, 1)), u.x), mix(hash3(i + vec3i(0, 1, 1)), hash3(i + vec3i(1, 1, 1)), u.x), u.y);
  return mix(a, b, u.z);
}
// Gradient noise, 0 to 1. Unlike value noise it leaves no blocky lattice in the clouds.
fn grad(p: vec3i, f: vec3f) -> f32 {
  let z = hash3(p) * 2.0 - 1.0;
  let a = hash3(p + vec3i(71, 13, 37)) * 2.0 * PI;
  return dot(vec3f(sqrt(1.0 - z * z) * vec2f(cos(a), sin(a)), z), f);
}
fn gn(p: vec3f) -> f32 {
  let i = vec3i(floor(p));
  let f = fract(p);
  let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  let o = vec2i(0, 1);
  let q = vec2f(0.0, 1.0);
  let a = mix(mix(grad(i, f), grad(i + o.yxx, f - q.yxx), u.x), mix(grad(i + o.xyx, f - q.xyx), grad(i + o.yyx, f - q.yyx), u.x), u.y);
  let b = mix(mix(grad(i + o.xxy, f - q.xxy), grad(i + o.yxy, f - q.yxy), u.x), mix(grad(i + o.xyy, f - q.xyy), grad(i + o.yyy, f - q.yyy), u.x), u.y);
  return sat(mix(a, b, u.z) * 0.85 + 0.5);
}
const BASE = 1050.0;
const THICK = 1500.0;

var<private> CLEAR: f32 = 0.0;
fn density(p: vec3f, oct: i32) -> f32 {
  let h = (p.y - BASE) / THICK;
  if (h < 0.0 || h > 1.0) { return 0.0; }
  let q = p / 1000.0;
  let r1 = vec2f(q.x * 0.8 - q.z * 0.6, q.x * 0.6 + q.z * 0.8);
  let r2 = vec2f(q.x * 0.28 + q.z * 0.96, -q.x * 0.96 + q.z * 0.28);
  let field = gn(vec3f(r1.x * 0.42 + 3.7, h * 0.5, r1.y * 0.42 + 8.1)) * 0.5 + gn(vec3f(r2.x * 1.05, 4.5 + h, r2.y * 1.05 + 2.0)) * 0.32
    + gn(vec3f(r1.y * 2.3, 9.5 + h * 2.0, r1.x * 2.3)) * 0.18;
  // Flat bases, domed tops that only the densest cells reach.
  let cover = smoothstep(0.5, 0.68, field);
  let profile = cover * 1.5 - h * 1.05 - 0.2;
  if (profile < -0.35) { return 0.0; }
  var n = 0.0;
  var a = 0.5;
  var s = q * 2.1;
  for (var i = 0; i < oct; i++) {
    n += a * (1.0 - 1.7 * abs(gn(s) * 2.0 - 1.0));
    s = vec3f(s.x * 0.8 - s.z * 0.6, s.y, s.x * 0.6 + s.z * 0.8) * 2.17 + vec3f(5.1, 1.3, 9.2);
    a *= 0.5;
  }
  let d = profile - CLEAR + (n - 0.62) * 1.1;
  return sat(d * 4.5) * smoothstep(0.0, 0.045, h);
}

@fragment fn bake(in: FullOut) -> @location(0) vec4f {
  let uv = B.rect.xy + in.uv * B.rect.zw;
  let az = (uv.x - 0.5) * 2.0 * PI;
  let el = uv.y * uv.y * PI * 0.5;
  let d = vec3f(sin(az) * cos(el), sin(el), -cos(az) * cos(el));
  var col = skyBase(d);

  // High thin cirrus, stretched along the wind.
  if (d.y > 0.02) {
    let c = d.xz / (d.y + 0.12) * 1.5;
    let w = vec2f(dot(c, WIND), dot(c, vec2f(-WIND.y, WIND.x)));
    var n = 0.0;
    var a = 0.55;
    var q = vec3f(w.x * 0.8, w.y * 3.4, 3.0);
    q.y += vn(vec3f(w * 1.2, 1.0)) * 2.2;
    for (var i = 0; i < 6; i++) { n += a * vn(q); q = vec3f(q.x * 0.9 - q.y * 0.44, q.x * 0.44 + q.y * 0.9, q.z) * 2.1 + 7.7; a *= 0.5; }
    let m = smoothstep(0.58, 1.0, n) * smoothstep(0.08, 0.35, d.y) * 0.4;
    let sd = max(dot(d, F.sun.xyz), 0.0);
    col = mix(col, vec3f(0.82, 0.86, 0.94) + vec3f(1.1, 0.75, 0.45) * pow(sd, 8.0), m * 0.8);
  }

  if (d.y > 0.004) {
    // Curved shells keep the far cloud deck finite near the horizon.
    let R = 640000.0;
    let b = R * d.y;
    let t0 = -b + sqrt(b * b + 2.0 * R * BASE + BASE * BASE);
    let top = BASE + THICK;
    let t1 = min(-b + sqrt(b * b + 2.0 * R * top + top * top), t0 + 14000.0);
    let STEPS = 190;
    let dt = (t1 - t0) / f32(STEPS);
    var t = t0 + dt * dither(in.pos.xy);
    var T = 1.0;
    var L = vec3f(0.0);
    let mu = dot(d, F.sun.xyz);
    // Keep the sky open around the sun.
    CLEAR = 2.2 * smoothstep(0.9, 0.985, mu);
    let phase = 0.55 + 0.6 * pow(sat(mu), 3.0) + 2.4 * pow(sat(mu), 24.0);
    for (var i = 0; i < STEPS; i++) {
      let p = d * t;
      let alt = p.y + t * t / (2.0 * R) * (1.0 - d.y * d.y);
      let q = vec3f(p.x, alt, p.z);
      let den = density(q, 6);
      if (den > 0.004) {
        var tau = 0.0;
        var s = 45.0;
        var lp = q;
        for (var j = 0; j < 6; j++) {
          lp += F.sun.xyz * s;
          tau += density(lp, 4) * s;
          s *= 1.65;
        }
        let h = sat((alt - BASE) / THICK);
        let beer = max(exp(-tau * 0.0065), 0.32 * exp(-tau * 0.0014));
        let powder = 1.0 - 0.55 * exp(-den * 3.0);
        let sun = vec3f(1.0, 0.86, 0.69) * 2.35 * beer * phase * powder;
        let amb = mix(vec3f(0.56, 0.62, 0.74), vec3f(0.74, 0.86, 1.05), h) * 0.95;
        let ext = den * 0.0115;
        let a = exp(-ext * dt);
        L += T * (1.0 - a) * mix(sun + amb, skyBase(normalize(vec3f(d.x, max(d.y, 0.03), d.z))), 1.0 - exp(-t * 0.000033));
        T *= a;
        if (T < 0.01) { break; }
      }
      t += dt;
    }
    col = col * T + L;
  }
  return vec4f(max(col, vec3f(0.0)), 1.0);
}
