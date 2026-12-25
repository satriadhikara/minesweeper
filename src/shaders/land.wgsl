// The shape of the land. Baked once at load: heights, then relief (normals, sun and
// sky visibility), then a list of trees that can be seen from the field.
struct Tile { rect: vec4f }
@group(1) @binding(0) var<uniform> B: Tile;

// ---- Heights. The plateau matches terrainHeight() in terrain.ts.

fn hash2(x: i32, y: i32) -> f32 {
  var h = (u32(x) * 374761393u) ^ (u32(y) * 668265263u);
  h = (h ^ (h >> 13u)) * 1274126177u;
  return f32(h ^ (h >> 16u)) / 4294967295.0;
}
fn vnoise(p: vec2f) -> f32 {
  let i = vec2i(floor(p));
  let f = p - floor(p);
  let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hash2(i.x, i.y), hash2(i.x + 1, i.y), u.x), mix(hash2(i.x, i.y + 1), hash2(i.x + 1, i.y + 1), u.x), u.y) * 2.0 - 1.0;
}
fn fbm(p0: vec2f, oct: i32) -> f32 {
  var p = p0;
  var s = 0.0;
  var a = 0.5;
  for (var i = 0; i < oct; i++) {
    s += a * vnoise(p);
    p = vec2f(1.6 * p.x + 1.2 * p.y, -1.2 * p.x + 1.6 * p.y + 17.3);
    a *= 0.5;
  }
  return s;
}
fn grad2(i: vec2i, f: vec2f) -> f32 {
  let a = hash2(i.x, i.y) * 2.0 * PI;
  return dot(vec2f(cos(a), sin(a)), f);
}
/// Gradient noise, about -1 to 1. No visible lattice, so it suits large forms.
fn gnoise(p: vec2f) -> f32 {
  let i = vec2i(floor(p));
  let f = p - floor(p);
  let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return 1.5 * mix(mix(grad2(i, f), grad2(i + vec2i(1, 0), f - vec2f(1.0, 0.0)), u.x), mix(grad2(i + vec2i(0, 1), f - vec2f(0.0, 1.0)), grad2(i + vec2i(1, 1), f - vec2f(1.0, 1.0)), u.x), u.y);
}
fn ridges(p0: vec2f) -> f32 {
  var p = p0;
  var s = 0.0;
  var a = 0.6;
  var w = 1.0;
  for (var i = 0; i < 4; i++) {
    let r = 1.0 - sqrt(gnoise(p) * gnoise(p) + 0.012);
    let n = r * r * w;
    s += a * n;
    w = sat(n * 1.5);
    p = vec2f(1.6 * p.x + 1.2 * p.y, -1.2 * p.x + 1.6 * p.y + 31.7);
    a *= 0.42;
  }
  return s;
}

fn coastline(p: vec2f) -> f32 {
  var c = p.y + 33.0 + 9.0 * vnoise(vec2f(p.x * 0.024, 3.1)) + 5.0 * vnoise(vec2f(p.x * 0.075, p.y * 0.06));
  c += max(0.0, -p.x - 42.0) * 1.05;
  c -= max(0.0, p.x - 34.0) * 0.85;
  let r = length(p);
  if (r > 120.0) { c += 30.0 * fbm(p * 0.006, 3) * smoothstep(120.0, 220.0, r); }
  return c;
}
/// How mountainous the land is, 0 on the plateau.
fn massif(p: vec2f, coast: f32) -> f32 {
  return smoothstep(110.0, 760.0, -p.x - p.y * 0.12 + 70.0 * gnoise(p * 0.004)) * smoothstep(-60.0, 330.0, coast);
}
const ISLANDS = array<vec4f, 5>(
  vec4f(520.0, -2300.0, 330.0, 170.0), vec4f(1050.0, -2050.0, 210.0, 95.0), vec4f(-260.0, -2900.0, 420.0, 230.0),
  vec4f(1900.0, -1500.0, 380.0, 190.0), vec4f(1350.0, -3300.0, 620.0, 330.0));

/// Large forms, before rain has cut into them.
fn uplift(p: vec2f) -> f32 {
  let r = length(p);
  let coast = coastline(p);
  var land = 1.6 * fbm(p * 0.03, 3) * smoothstep(13.0, 38.0, r);
  land += smoothstep(35.0, 420.0, p.y) * (40.0 + 60.0 * fbm(p * 0.004, 4));
  let m = massif(p, coast);
  if (m > 0.0) {
    let w = p + 90.0 * vec2f(gnoise(p * 0.0021), gnoise(p * 0.0021 + 9.0));
    let peaks = pow(ridges(w * 0.00125 + vec2f(4.2, 1.7)), 1.25);
    land += m * (50.0 + (560.0 + 240.0 * smoothstep(900.0, 2600.0, -p.x)) * peaks);
  }
  // Low land ends in a cliff. Mountains come down to the sea as a steep face.
  let cliff = smoothstep(-11.0 - 150.0 * m, 1.5 + 60.0 * m, coast + 3.5 * fbm(p * 0.16, 3) * (1.0 - m));
  var h = mix(SEA - 16.0 - 10.0 * smoothstep(0.0, 200.0, -coast), land, cliff);
  for (var i = 0; i < 5; i++) {
    let I = ISLANDS[i];
    let d = length((p - I.xy) * vec2f(1.0, 1.3)) / I.z;
    if (d < 1.2) { h = max(h, SEA - 14.0 + (I.w + 14.0) * smoothstep(1.05, 0.1, d) * (0.45 + 0.95 * ridges(p * 0.0024 + I.xy))); }
  }
  return h;
}

/// Stripes that run along `dir`, scattered so they never line up. x: value, yz: slope.
fn stripes(p: vec2f, dir: vec2f) -> vec3f {
  let ip = vec2i(floor(p));
  let fp = p - floor(p);
  var sum = vec3f(0.0);
  var wt = 0.0;
  for (var j = -2; j <= 2; j++) {
    for (var i = -2; i <= 2; i++) {
      let o = vec2i(i, j);
      let c = ip + o;
      let q = fp - vec2f(o) - vec2f(hash2(c.x, c.y), hash2(c.x + 71, c.y + 37));
      let w = exp(-dot(q, q) * 2.2);
      let a = dot(q, dir) * 2.0 * PI;
      sum += vec3f(cos(a), -sin(a) * dir * 2.0 * PI) * w;
      wt += w;
    }
  }
  return sum / wt;
}

/// Water runs downhill and cuts gullies, whose walls grow gullies of their own.
fn landHeight(p: vec2f) -> f32 {
  let h = uplift(p);
  let r = length(p);
  let amount = smoothstep(95.0, 260.0, r) * smoothstep(SEA - 14.0, SEA + 25.0, h);
  if (amount <= 0.0) { return h; }
  let e = 6.0;
  var g = vec2f(uplift(p + vec2f(e, 0.0)) - uplift(p - vec2f(e, 0.0)), uplift(p + vec2f(0.0, e)) - uplift(p - vec2f(0.0, e))) / (2.0 * e);
  let steep = smoothstep(0.06, 0.6, length(g));
  var freq = 1.0 / 190.0;
  // On a steep face a gully must be cut deeper to reach as far into the wall.
  var amp = 30.0 * steep * amount * (0.6 + 0.9 * min(length(g), 1.7));
  var cut = 0.0;
  for (var i = 0; i < 5; i++) {
    let along = vec2f(g.y, -g.x) / max(length(g), 0.02);
    let s = stripes(p * freq + f32(i) * 3.7, along * 0.95);
    // Knife-edge crests between rounded gullies.
    let t = clamp(s.x * 0.5 + 0.5, 0.0, 0.96);
    let k = sqrt(1.0 - t);
    cut += (0.5 - 1.45 * k) * amp;
    g += s.yz * freq * amp * min(0.39 / k, 1.6);
    freq *= 2.03;
    amp *= 0.47;
  }
  return h + cut;
}

@fragment fn heights(in: FullOut) -> @location(0) vec4f {
  return vec4f(landHeight(landAt(B.rect.xy + in.uv * B.rect.zw)), 0.0, 0.0, 1.0);
}

/// xy: normal.xz, z: how much of the sun is visible, w: how much of the sky.
@fragment fn relief(in: FullOut) -> @location(0) vec4f {
  let uv = B.rect.xy + in.uv * B.rect.zw;
  let p = landAt(uv);
  let y = terrainY(p);
  let r = length(p);
  let e = max(1.0, r * 0.0032);
  let n = normalize(vec3f(terrainY(p - vec2f(e, 0.0)) - terrainY(p + vec2f(e, 0.0)), 2.0 * e, terrainY(p - vec2f(0.0, e)) - terrainY(p + vec2f(0.0, e))));
  // The sun has a soft edge: nearly blocked rays count in part.
  var lit = 1.0;
  var t = e * 1.5;
  let start = vec3f(p.x, y + e * 0.4, p.y);
  for (var i = 0; i < 90; i++) {
    let q = start + F.sun.xyz * t;
    if (q.y > 1000.0) { break; }
    lit = min(lit, 0.5 + 28.0 * (q.y - terrainY(q.xz)) / t);
    t = t * 1.045 + 2.0;
  }
  var open = 0.0;
  for (var a = 0; a < 10; a++) {
    let w = (f32(a) + dither(in.pos.xy)) * 2.0 * PI / 10.0;
    var horizon = 0.0;
    var s = e * 2.0;
    for (var i = 0; i < 9; i++) {
      horizon = max(horizon, (terrainY(p + vec2f(cos(w), sin(w)) * s) - y) / s);
      s *= 1.75;
    }
    open += 1.0 - horizon / sqrt(1.0 + horizon * horizon);
  }
  return vec4f(n.xz, smoothstep(0.0, 1.0, lit), open / 10.0);
}

// ---- Trees

@group(1) @binding(1) var<storage, read_write> planted: array<Tree>;
struct Count { verts: u32, trees: atomic<u32>, firstVert: u32, firstTree: u32 }
@group(1) @binding(2) var<storage, read_write> count: Count;

/// The tree that grows in one cell of the grids. Its size is 0 where none can.
fn grow(id: vec3u) -> Tree {
  let none = Tree(vec3f(0.0), 0.0, 0.0, 0.0, 0.0, 0.0);
  // Rings of grids: tufts on the meadow, single trees, then small groups of trees.
  let gap = array<f32, 4>(1.9, 5.2, 9.0, 15.0)[id.z];
  let inner = array<f32, 4>(43.0, 60.0, 1240.0, 2150.0)[id.z];
  let outer = array<f32, 4>(330.0, 1240.0, 2150.0, 3590.0)[id.z];
  let h = pcg4(vec4u(id, 5u));
  let g = pcg4(vec4u(id, 77u));
  let p = (vec2f(id.xy) + h.xy - f32(TREE_GRID) * 0.5) * gap;
  let r = length(p);
  if (r < inner || r > outer) { return none; }
  let land = reliefAt(p);
  let y = terrainY(p);
  let ny = sqrt(max(0.0, 1.0 - dot(land.xy, land.xy)));
  if (y < SEA + 5.0) { return none; }
  let wood = forest(p, y, ny);
  let grassy = id.z == 0u;
  if (grassy) {
    if (wood > 0.25 + 0.5 * h.z || ny < 0.72 || h.w < smoothstep(150.0, 330.0, r)) { return none; }
  } else if (wood < h.z * 0.7 + 0.04) { return none; }

  let tall = mix(7.0, 14.0, g.x * g.x);
  var size = tall * mix(0.42, 1.0, smoothstep(0.1, 0.75, wood)) * mix(0.55, 1.0, smoothstep(0.45, 0.8, ny));
  size *= array<f32, 4>(1.0, 1.0, 1.3, 1.9)[id.z];
  if (grassy) { size = mix(1.7, 3.3, g.x); }
  // Skip trees hidden behind ridges from everywhere the camera goes.
  let eye = vec3f(0.0, 34.0, 0.0);
  let top = vec3f(p.x, y + size + 4.0, p.y);
  for (var i = 1; i < 40; i++) {
    let q = mix(top, eye, f32(i) / 41.0);
    if (terrainY(q.xz) > q.y + 3.0) { return none; }
  }
  // Round crowns fill the jungle. Umbrella crowns stand mostly in the open.
  var kind = floor(g.y * 6.0);
  if (g.z > mix(0.45, 0.9, wood)) { kind = 6.0 + floor(g.y * 7.0); }
  if (size < 4.2) { kind = 13.0; }
  if (id.z == 1u && h.w < smoothstep(120.0, 10.0, y) * 0.13 && size > 4.2) { kind = 15.0; size *= 1.2; }
  if (grassy) { kind = 14.0; }
  // In a closed canopy only the crowns show.
  // The terrain mesh rounds off sharp crests, so roots go down to where it passes.
  let e = r * select(0.008, 0.022, LITE);
  let crest = max(0.0, y - 0.25 * (terrainY(p + vec2f(e, 0.0)) + terrainY(p - vec2f(e, 0.0)) + terrainY(p + vec2f(0.0, e)) + terrainY(p - vec2f(0.0, e))));
  if (crest > size) { return none; }
  let sink = crest + size * select(0.3 * smoothstep(0.35, 0.8, wood), 0.0, grassy);
  return Tree(vec3f(p.x, y - sink, p.y), size, kind, g.w, reliefAt(p + F.sun.xz * size * 0.6).z, land.w);
}

@compute @workgroup_size(8, 8) fn plant(@builtin(global_invocation_id) id: vec3u) {
  let tree = grow(id);
  if (tree.size <= 0.0) { return; }
  let i = atomicAdd(&count.trees, 1u);
  if (i >= arrayLength(&planted)) {
    atomicSub(&count.trees, 1u);
    return;
  }
  planted[i] = tree;
}

/// The same for WebGL, which has no compute: a pixel per cell, with the grids stacked.
struct Seedling { @location(0) a: vec4f, @location(1) b: vec4f }
@fragment fn plantGL(in: FullOut) -> Seedling {
  let at = vec2u(in.pos.xy);
  let tree = grow(vec3u(at.x, at.y % TREE_GRID, at.y / TREE_GRID));
  return Seedling(vec4f(tree.pos, tree.size), vec4f(tree.kind, tree.tint, tree.sun, tree.sky));
}
