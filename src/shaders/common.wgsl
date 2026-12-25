// LITE and SHADOW_SIZE come from renderer.ts. LITE is true on phones.
struct Frame {
  viewProj: mat4x4f,
  prevViewProj: mat4x4f,
  sunViewProj: mat4x4f,
  handViewProj: mat4x4f, // first-person scythe, drawn with its own lens
  cam: vec4f,    // xyz, w: simulation time
  right: vec4f,  // scaled to the image plane, w: width in pixels
  up: vec4f,     // scaled to the image plane, w: height in pixels
  fwd: vec4f,    // w: size of one pixel at distance 1
  sun: vec4f,    // direction to the sun, w: 1 in sky view, 0 on the ground
  player: vec4f, // feet, w: radius that parts the grass
  fx: vec4f,     // flash, motion blur, blast count, grass density
  fx2: vec4f,    // wall clock, desaturate, aspect, god ray strength
  blasts: array<vec4f, 12>, // xyz, w: time of detonation
}
struct Plot {
  origin: vec2f, // where the cut started; the wave runs outward from here
  cutT: f32,
  growT: f32,
  tint: f32,     // aim highlight
  kind: f32,     // 0: scythed, 1: blown away
  pad: vec2f,
}

@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var clampS: sampler;
@group(0) @binding(3) var shadowS: sampler_comparison;
@group(0) @binding(4) var shadowT: texture_depth_2d;
@group(0) @binding(5) var noiseT: texture_2d<f32>;
@group(0) @binding(6) var skyT: texture_2d<f32>;
@group(0) @binding(7) var heightT: texture_2d<f32>;
@group(0) @binding(8) var<storage, read> plots: array<Plot>;
@group(0) @binding(9) var reliefT: texture_2d<f32>;
@group(0) @binding(10) var airT: texture_2d<f32>;

const PI = 3.14159265;
const PLOT = 2.2;
const HALF = 9.9;
const SEA = -46.0;
const SUN = vec3f(1.0, 0.77, 0.5) * 6.2;
const WIND = vec2f(0.86, 0.5);

fn sat(x: f32) -> f32 { return clamp(x, 0.0, 1.0); }

fn pcg4(v0: vec4u) -> vec4f {
  var v = v0 * 1664525u + 1013904223u;
  v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
  v ^= v >> vec4u(16u);
  v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
  return vec4f(v) / 4294967295.0;
}

/// Clear-sky color without clouds, at the horizon or above.
fn skyBase(d: vec3f) -> vec3f { return textureSampleLevel(airT, clampS, skyUV(d), 0.0).rgb; }

fn skyUV(d: vec3f) -> vec2f {
  let e = asin(clamp(d.y, 0.0, 1.0)) / (PI * 0.5);
  return vec2f(atan2(d.x, -d.z) / (2.0 * PI) + 0.5, sqrt(e));
}
fn skyAt(d: vec3f, lod: f32) -> vec3f {
  return textureSampleLevel(skyT, clampS, skyUV(d), lod).rgb;
}

/// Air between the camera and a point. Blue light scatters most, so distance first
/// drains the blue out of what lies behind, then replaces it with the color of the sky.
fn fog(c: vec3f, p: vec3f) -> vec3f {
  let v = p - F.cam.xyz;
  let dist = length(v);
  let d = v / max(dist, 1e-4);
  // Humid air sits low over the sea.
  let thick = 1.0 / (1.0 + max(p.y + 20.0, 0.0) * 0.0028);
  let through = exp(-max(dist - 12.0, 0.0) * vec3f(0.8, 1.15, 1.9) * 1.35e-4 * thick);
  let glow = pow(max(dot(d, F.sun.xyz), 0.0), 5.0);
  let near = (1.0 - exp(-dist * 0.006)) * 0.07 * glow;
  return c * through + skyBase(normalize(vec3f(d.x, 0.05, d.z))) * vec3f(0.78, 0.86, 0.95) * (1.0 - through) + SUN * 0.12 * near;
}

fn ambient(n: vec3f) -> vec3f {
  let up = n.y * 0.5 + 0.5;
  let toSun = sat(dot(n, normalize(vec3f(F.sun.x, 0.25, F.sun.z))) * 0.5 + 0.5);
  return mix(vec3f(0.12, 0.15, 0.08), vec3f(0.3, 0.44, 0.68), up) + vec3f(0.26, 0.17, 0.09) * toSun;
}

fn cloudShade(p: vec3f) -> f32 {
  let n = textureSampleLevel(noiseT, samp, p.xz * 0.0035 - WIND * F.cam.w * 0.004, 0.0).r;
  return mix(0.55, 1.0, smoothstep(0.3, 0.52, n));
}

fn shadow(p: vec3f, n: vec3f, spread: f32, seed: f32) -> f32 {
  let q = F.sunViewProj * vec4f(p + n * 0.03 + F.sun.xyz * 0.03, 1.0);
  let uv = q.xy * vec2f(0.5, -0.5) + 0.5;
  let a = seed * 6.283;
  let r = mat2x2f(cos(a), sin(a), -sin(a), cos(a));
  let px = min(spread, SHADOW_SIZE / 512.0) / SHADOW_SIZE;
  let edge = smoothstep(17.0, 24.0, length(p.xz));
  var s = 0.0;
  // Wide soft edges on the ground need more samples, or the dither shows.
  if (!LITE && spread > 4.0) {
    for (var i = 0; i < 12; i++) {
      let t = f32(i) * 2.39996;
      s += textureSampleCompareLevel(shadowT, shadowS, uv + r * vec2f(cos(t), sin(t)) * sqrt((f32(i) + 0.5) / 12.0) * px, q.z - 0.0006);
    }
    return mix(s / 12.0, 1.0, edge);
  }
  s += textureSampleCompareLevel(shadowT, shadowS, uv + r * vec2f(0.7, 0.2) * px, q.z - 0.0006);
  s += textureSampleCompareLevel(shadowT, shadowS, uv + r * vec2f(-0.7, -0.4) * px, q.z - 0.0006);
  if (LITE) {
    s *= 2.0;
  } else {
    s += textureSampleCompareLevel(shadowT, shadowS, uv + r * vec2f(-0.3, 0.8) * px, q.z - 0.0006);
    s += textureSampleCompareLevel(shadowT, shadowS, uv + r * vec2f(0.3, -0.7) * px, q.z - 0.0006);
  }
  return mix(s * 0.25, 1.0, edge);
}

/// Firelight from recent explosions.
fn blastLight(p: vec3f, n: vec3f) -> vec3f {
  var c = vec3f(0.0);
  for (var i = 0u; i < u32(F.fx.z); i++) {
    let b = F.blasts[i];
    let age = F.cam.w - b.w;
    if (age < 0.0 || age > 1.6) { continue; }
    let v = b.xyz + vec3f(0.0, 1.6 + age * 2.0, 0.0) - p;
    let d2 = dot(v, v);
    c += vec3f(1.0, 0.42, 0.1) * 95.0 * exp(-age * 4.2) / (2.0 + d2) * (0.45 + 0.55 * sat(dot(n, v * inverseSqrt(d2))));
  }
  return c;
}

/// x: how scorched the ground is, y: crater depth.
fn scorch(p: vec2f) -> vec2f {
  var s = 0.0;
  var h = 0.0;
  for (var i = 0u; i < u32(F.fx.z); i++) {
    let b = F.blasts[i];
    if (F.cam.w < b.w) { continue; }
    let d = length(p - b.xz);
    s = max(s, smoothstep(3.4, 0.7, d));
    h += -0.55 * exp(-d * d * 1.5) + 0.2 * exp(-(d - 1.35) * (d - 1.35) * 7.0);
  }
  return vec2f(s, h);
}

// Land textures cover a square of LAND meters each way from the field. Texel size
// grows with distance, like the size of a pixel does.
const LAND = 4400.0;
const LAND_SIZE = 2048.0;
fn landUV(p: vec2f) -> vec2f { return sign(p) * sqrt(abs(p) / LAND) * 0.5 + 0.5; }
fn landAt(uv: vec2f) -> vec2f {
  let u = uv * 2.0 - 1.0;
  return u * abs(u) * LAND;
}
fn terrainY(p: vec2f) -> f32 {
  let t = clamp(landUV(p) * LAND_SIZE - 0.5, vec2f(0.0), vec2f(LAND_SIZE - 2.0));
  let i = vec2i(t);
  let f = fract(t);
  let a = mix(textureLoad(heightT, i, 0).r, textureLoad(heightT, i + vec2i(1, 0), 0).r, f.x);
  let b = mix(textureLoad(heightT, i + vec2i(0, 1), 0).r, textureLoad(heightT, i + vec2i(1, 1), 0).r, f.x);
  return mix(a, b, f.y);
}
/// xy: normal.xz, z: sun visibility, w: sky visibility.
fn reliefAt(p: vec2f) -> vec4f { return textureSampleLevel(reliefT, clampS, landUV(p), 0.0); }

struct Tree { pos: vec3f, size: f32, kind: f32, tint: f32, sun: f32, sky: f32 }
const TREE_GRID = 480u;
/// How densely trees grow, 0 to 1: jungle on the mountains, groves on the hills.
fn forest(p: vec2f, y: f32, ny: f32) -> f32 {
  let n = textureSampleLevel(noiseT, samp, p * 0.0031, 0.0);
  let m = textureSampleLevel(noiseT, samp, p * 0.017, 0.0);
  let west = smoothstep(60.0, 170.0, -p.x - p.y * 0.12 + (n.r - 0.5) * 130.0 + (m.g - 0.5) * 50.0);
  let grove = smoothstep(0.52, 0.66, n.g * 0.75 + m.r * 0.25) * smoothstep(60.0, 110.0, length(p));
  let isle = step(p.y, -900.0);
  // Too steep for roots; thinner on exposed crests.
  let hold = smoothstep(0.3, 0.66, ny + (m.b - 0.5) * 0.3);
  return max(max(west, grove), isle) * hold * mix(1.0, 0.55, smoothstep(260.0, 620.0, y + (n.b - 0.5) * 200.0));
}

fn dither(p: vec2f) -> f32 {
  return fract(52.9829189 * fract(dot(p, vec2f(0.06711056, 0.00583715))));
}

struct FullOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f }
@vertex fn fullscreen(@builtin(vertex_index) i: u32) -> FullOut {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return FullOut(vec4f(p * 2.0 - 1.0, 0.0, 1.0), vec2f(p.x, 1.0 - p.y));
}
