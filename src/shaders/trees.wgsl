// Forest. A few tree portraits are grown leaf by leaf into an atlas at load. Every
// tree is then one quad that carries the portrait's leaves, normals and depth of shade.

// ---- Portraits

const KINDS = 16.0;
const LEAVES = 9000u;
struct LeafOut {
  @builtin(position) pos: vec4f,
  @location(0) normal: vec3f,
  @location(1) @interpolate(flat) look: vec3f, // light, hue, wood
}
fn turnTo(n: vec3f, spin: f32) -> mat3x3f {
  let a = normalize(cross(n, select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(n.y) > 0.9)));
  let b = cross(n, a);
  return mat3x3f(a * cos(spin) + b * sin(spin), b * cos(spin) - a * sin(spin), n);
}
fn ball(h: vec4f) -> vec3f {
  let z = h.x * 2.0 - 1.0;
  let a = h.y * 2.0 * PI;
  return vec3f(sqrt(1.0 - z * z) * vec2f(cos(a), sin(a)), z);
}

@vertex fn leafVS(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> LeafOut {
  let kind = ii / LEAVES;
  let k = ii % LEAVES;
  let K = pcg4(vec4u(kind, 1u, 2u, 3u));
  let h = pcg4(vec4u(k, kind, 11u, 12u));
  let g = pcg4(vec4u(k, kind, 21u, 22u));
  let quad = array<vec2f, 6>(vec2f(-1, 0), vec2f(0, -1), vec2f(0, 1), vec2f(0, 1), vec2f(0, -1), vec2f(1, 0))[vi];
  let shrub = kind == 13u;
  let tuft = kind == 14u;
  let palm = kind == 15u;
  let umbrella = kind >= 6u && kind < 10u;
  var center = vec3f(0.0, 0.54, 0.0);
  var half = vec3f(0.36, 0.36, 0.36) * vec3f(mix(0.85, 1.12, K.z), mix(0.85, 1.08, K.w), 1.0);
  if (umbrella) { center.y = 0.7; half = vec3f(0.45, 0.17, 0.45); }
  if (kind >= 10u && kind < 13u) { center.y = 0.55; half = vec3f(0.25, 0.38, 0.25); }
  if (shrub) { center.y = 0.24; half = vec3f(0.42, 0.26, 0.42); }
  let sway = (K.xy - 0.5) * 0.16;

  var o: LeafOut;
  var p: vec3f;
  if (tuft) {
    // A clump of long grass, for meadows too far away to draw blade by blade.
    let a = h.x * 2.0 * PI;
    let root = vec3f(cos(a), 0.0, sin(a)) * sqrt(h.y) * 0.4;
    let lean = (vec3f(g.x, 0.0, g.y) - 0.5) * 0.5 + root * 0.35;
    let c = array<vec2f, 6>(vec2f(-1, 0), vec2f(1, 0), vec2f(0, 1), vec2f(0, 1), vec2f(1, 0), vec2f(1, 1))[vi];
    let high = mix(0.2, 0.62, h.z * h.z) * (1.0 - 0.55 * h.y);
    p = root + vec3f(0.0, c.y * high, 0.0) + lean * c.y * c.y * high + vec3f(c.x * 0.0052 * (1.0 - c.y * 0.85), 0.0, 0.0);
    if (k > 650u) { p = vec3f(0.0); }
    o.normal = normalize(vec3f(lean.x * 2.0 + (g.z - 0.5), 0.9, 0.6 + g.w));
    o.look = vec3f(mix(0.35, 1.0, c.y), g.x, 0.0);
  } else if (k < 260u) {
    // Trunk and limbs: short overlapping strokes from the root into the crown.
    let limb = k % 13u;
    let l = pcg4(vec4u(limb, kind, 31u, 32u));
    let t = f32(k / 13u) / 20.0;
    let fork = select(0.32, 0.86, palm) * center.y * 1.35;
    let a = l.x * 2.0 * PI;
    let tip = vec3f(cos(a) * half.x * 0.75, center.y + (l.y - 0.35) * half.y, sin(a) * half.z * 0.75);
    var along = vec3f(sway.x * t * t, t * fork, 0.0);
    var next = vec3f(sway.x * (t + 0.05) * (t + 0.05), (t + 0.055) * fork, 0.0);
    var w = mix(0.02, 0.013, t) + 0.02 * exp(-t * 14.0);
    if (palm) { w *= 0.62; }
    if (limb > 0u) {
      if (palm || shrub || limb > 6u) { w = 0.0; }
      let root = vec3f(sway.x, fork, 0.0);
      along = mix(root, tip, t) - vec3f(0.0, sin(t * PI) * 0.05, 0.0);
      next = mix(root, tip, t + 0.055) - vec3f(0.0, sin((t + 0.055) * PI) * 0.05, 0.0);
      w = min(w, mix(0.0085, 0.002, t));
    }
    if (shrub) { w = 0.0; }
    let dir = normalize(next - along);
    let side = normalize(cross(dir, vec3f(0.0, 0.0, 1.0)));
    let c = array<vec2f, 6>(vec2f(-1, 0), vec2f(1, 0), vec2f(-1, 1), vec2f(-1, 1), vec2f(1, 0), vec2f(1, 1))[vi];
    p = mix(along, next, c.y) + side * c.x * w;
    o.normal = normalize(side * c.x + vec3f(0.0, 0.0, 0.7));
    o.look = vec3f(0.55, 0.5, 1.0);
  } else if (palm) {
    let frond = k % 21u;
    let f = pcg4(vec4u(frond, 5u, 41u, 42u));
    let a = f32(frond) * 2.399;
    let s = sqrt(h.x);
    let lift = f.y * 1.5 - 0.45;
    let out = vec3f(cos(a), 0.0, sin(a));
    let head = vec3f(sway.x, 0.72, 0.0);
    let R = 0.4;
    let spine = head + out * s * R * mix(1.0, 0.8, abs(lift)) + vec3f(0.0, (lift * s - (1.05 + 0.4 * lift) * s * s) * R * 0.85 + 0.03, 0.0);
    let across = cross(out, vec3f(0.0, 1.0, 0.0)) * select(-1.0, 1.0, h.y > 0.5);
    let blade = normalize(across + out * 0.5 - vec3f(0.0, 0.5 + 0.4 * h.z, 0.0));
    let long = 0.085 * sin(PI * clamp(s * 0.9 + 0.1, 0.0, 1.0));
    p = spine + blade * (quad.x * 0.5 + 0.5) * long + out * quad.y * 0.0045;
    o.normal = normalize(cross(blade, out) * select(-1.0, 1.0, h.y > 0.5) + vec3f(0.0, 0.6, 0.0));
    o.look = vec3f(mix(0.45, 1.0, s) * mix(0.55, 1.0, sat(lift + 0.6)), g.x, 0.0);
  } else {
    // Foliage gathers in clumps at the ends of the limbs.
    let clumps = 26u;
    let c = u32(h.w * f32(clumps));
    let q = pcg4(vec4u(c, kind, 51u, 52u));
    var at = ball(q);
    at.y = mix(at.y, abs(at.y), 0.45);
    let core = center + vec3f(sway.x, 0.0, 0.0) + at * half * mix(0.4, 0.86, sqrt(q.z));
    let R = mix(0.085, 0.155, q.w) * select(1.0, 0.82, umbrella);
    let n = ball(h);
    let off = n * vec3f(1.0, 0.72, 1.0) * R * (0.68 + 0.4 * pow(h.z, 0.7) + 0.16 * g.z * g.z);
    let crown = normalize((core + off - center) / half);
    let facing = normalize(n * 0.9 + crown * 0.55 + (g.xyz - 0.5) * 0.9 + vec3f(0.0, 0.2, 0.0));
    let M = turnTo(facing, g.w * 6.283);
    let size = mix(0.009, 0.0175, g.y);
    p = core + off + M * vec3f(quad.x * size, quad.y * size * 0.55, 0.0);
    o.normal = facing;
    // Shade collects under clumps and toward the heart of the crown.
    let depth = length((core + off - center) / half);
    let light = smoothstep(0.35, 1.1, depth) * mix(0.32, 1.0, smoothstep(-0.75, 0.55, n.y)) * mix(0.6, 1.0, smoothstep(-0.8, 0.5, crown.y));
    o.look = vec3f(light, fract(q.x * 7.0 + g.x * 0.35), 0.0);
  }
  p.y = max(p.y, 0.002);
  // One tile of the strip, seen from the side.
  let x = (f32(kind) + 0.5 + p.x * 0.96) / KINDS * 2.0 - 1.0;
  o.pos = vec4f(x, p.y * 1.92 - 0.97, 0.5 + p.z * 0.45, 1.0);
  return o;
}
struct LeafPaint { @location(0) normal: vec4f, @location(1) look: vec4f }
@fragment fn leafFS(in: LeafOut) -> LeafPaint {
  var n = normalize(in.normal);
  if (n.z < 0.0) { n = normalize(vec3f(n.xy, -n.z * 0.4)); }
  return LeafPaint(vec4f(n * 0.5 + 0.5, 1.0), vec4f(in.look, 1.0));
}

// ---- The forest

@group(1) @binding(0) var<storage, read> trees: array<Tree>;
@group(1) @binding(1) var normalT: texture_2d<f32>;
@group(1) @binding(2) var lookT: texture_2d<f32>;

struct TreeOut {
  @builtin(position) pos: vec4f,
  @location(0) world: vec3f,
  @location(1) uv: vec2f,
  @location(2) @interpolate(flat) id: u32,
}
@vertex fn treeVS(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> TreeOut {
  let T = trees[ii];
  let c = vec2f(f32(vi & 1u), f32(vi >> 1u));
  let to = F.cam.xz - T.pos.xz;
  let right = normalize(vec3f(to.y, 0.0, -to.x));
  let sway = sin(F.cam.w * (0.9 + T.tint * 0.6) + T.pos.x * 0.05 + T.tint * 40.0) * 0.012 + 0.012;
  var o: TreeOut;
  o.world = T.pos + right * ((c.x - 0.5) * T.size + sway * c.y * c.y * T.size) + vec3f(0.0, (c.y - 0.03) * T.size, 0.0);
  o.uv = vec2f((T.kind + 0.5 + (c.x - 0.5) * select(-0.96, 0.96, fract(T.tint * 57.0) > 0.5)) / KINDS, 1.0 - c.y);
  o.id = ii;
  o.pos = F.viewProj * vec4f(o.world, 1.0);
  return o;
}

/// `level` counts the samples covered, 0 to 4.
struct Painted { color: vec3f, level: u32 }
fn paint(in: TreeOut) -> Painted {
  let nt = textureSample(normalT, clampS, in.uv);
  let lt = textureSample(lookT, clampS, in.uv);
  let T = trees[in.id];
  // Leaves thin out in small mips. Boost them so far trees keep their size.
  let lod = log2(max(length(dpdx(in.uv)) * 4096.0, 1.0));
  let cover = sat((nt.a * (1.0 + lod * 0.22) - 0.12) * 1.25);
  let level = u32(cover * 4.0 + dither(in.pos.xy) * 0.9);
  if (level == 0u) { discard; }
  let look = lt.rgb / max(lt.a, 0.02);
  let v = F.cam.xyz - in.world;
  let back = normalize(vec3f(v.x, 0.0, v.z));
  let right = vec3f(back.z, 0.0, -back.x);
  var m = nt.rgb / max(nt.a, 0.02) * 2.0 - 1.0;
  if (fract(T.tint * 57.0) <= 0.5) { m.x = -m.x; }
  let n = normalize(right * m.x + vec3f(0.0, m.y, 0.0) + back * m.z);

  let hue = sat(T.tint * 0.75 + look.y * 0.35 - 0.05);
  var alb = mix(vec3f(0.028, 0.062, 0.014), vec3f(0.085, 0.13, 0.026), hue);
  // Now and then a pale kukui or a tree in new red leaf stands out.
  let rare = fract(T.tint * 313.0);
  if (rare > 0.95) { alb = mix(alb, vec3f(0.13, 0.16, 0.07), 0.6); }
  if (rare < 0.012) { alb = mix(alb, vec3f(0.14, 0.07, 0.03), 0.5); }
  alb = mix(alb, vec3f(0.085, 0.068, 0.052), look.z);
  if (T.kind == 14.0) {
    let patches = textureSampleLevel(noiseT, samp, T.pos.xz * 0.031 + 0.37, 0.0);
    alb = mix(vec3f(0.17, 0.27, 0.038), vec3f(0.46, 0.38, 0.12), sat(patches.g * 1.35 - 0.42 + (T.tint - 0.5) * 0.4 + look.y * 0.3)) * mix(0.6, 1.25, look.x);
  }
  let L = F.sun.xyz;
  let nl = dot(n, L);
  let sun = SUN * T.sun * cloudShade(T.pos) * mix(0.3, 1.0, look.x);
  let view = v / max(length(v), 1e-3);
  let through = (sat(-nl) * 0.3 + 0.55 * pow(sat(dot(-view, L)), 4.0) * look.x) * (1.0 - look.z);
  var c = alb * sun * (sat(nl * 0.88 + 0.12) + through * vec3f(1.35, 1.2, 0.5));
  c += alb * ambient(n) * T.sky * mix(0.22, 1.15, look.x);
  c += SUN * T.sun * pow(sat(dot(n, normalize(L + view))), 22.0) * 0.012 * look.x;
  return Painted(fog(c, in.world), min(level, 4u));
}
struct TreePaint { @location(0) color: vec4f, @builtin(sample_mask) mask: u32 }
@fragment fn treeFS(in: TreeOut) -> TreePaint {
  let q = paint(in);
  let mask = array<u32, 5>(0u, 1u, 9u, 11u, 15u)[q.level];
  return TreePaint(vec4f(q.color, dot(in.world - F.cam.xyz, F.fwd.xyz)), mask);
}
/// WebGL cannot set the mask, but turns alpha into coverage. That alpha is not stored.
@fragment fn treeGL(in: TreeOut) -> @location(0) vec4f {
  let q = paint(in);
  return vec4f(q.color, f32(q.level) / 4.0);
}
