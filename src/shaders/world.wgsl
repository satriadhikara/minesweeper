// Sky, terrain and sea.
@fragment fn sky(in: FullOut) -> @location(0) vec4f {
  let ndc = vec2f(in.uv.x * 2.0 - 1.0, 1.0 - in.uv.y * 2.0);
  let d = normalize(F.fwd.xyz + F.right.xyz * ndc.x + F.up.xyz * ndc.y);
  var c = skyAt(vec3f(d.x, max(d.y, 0.0), d.z), 0.0);
  let s = dot(d, F.sun.xyz);
  c += vec3f(1.0, 0.8, 0.55) * 60.0 * smoothstep(0.99986, 0.99994, s);
  return vec4f(c, 12000.0);
}

struct TerrainOut { @builtin(position) pos: vec4f, @location(0) world: vec3f }
@vertex fn terrainVS(@location(0) p: vec2f) -> TerrainOut {
  var o: TerrainOut;
  o.world = vec3f(p.x, terrainY(p), p.y);
  if (dot(p, p) < 400.0) { o.world.y += scorch(p).y; }
  o.pos = F.viewProj * vec4f(o.world, 1.0);
  return o;
}

/// Treetops seen from afar, one rounded crown per cell. xy: normal, z: light, w: hue.
fn crowns(p: vec2f) -> vec4f {
  let i = floor(p);
  var best = 9.0;
  var o = vec4f(0.0);
  for (var a = -1; a <= 1; a++) { for (var b = -1; b <= 1; b++) {
    let c = i + vec2f(f32(a), f32(b));
    let h = pcg4(vec4u(bitcast<vec2u>(vec2i(c)), 3u, 8u));
    let v = p - c - h.xy;
    let d = dot(v, v) / mix(0.55, 1.25, h.z);
    if (d < best) { best = d; o = vec4f(v * 1.5, 0.0, h.w); }
  } }
  o.z = 1.0 - smoothstep(0.05, 0.75, best);
  return o;
}

/// Rock on a wall, seen along x or z. Two sizes and a slow warp keep the noise from
/// repeating across a face.
struct Rock { wall: vec4f, grain: vec4f, streak: vec4f, chip: vec4f }
fn rockAt(a: f32, y: f32, warp: vec2f) -> Rock {
  return Rock(
    textureSample(noiseT, samp, vec2f(a * 0.93 + y * 0.3, y * 0.6 - a * 0.35) * 0.0091 + warp),
    textureSample(noiseT, samp, vec2f(a * 0.8 + y * 0.36, y * 0.46 - a * 0.52) * 0.047 + warp * 1.3),
    textureSample(noiseT, samp, vec2f(a * 0.021, y * 0.0016) + warp * 0.25),
    textureSample(noiseT, samp, vec2f(a * 0.57 - y * 0.45, y * 0.4 + a * 0.76) * 0.113 - warp),
  );
}

/// Loose straw lying flat on the soil. x: cover, y: shade from straw above, z: hue.
fn litter(p: vec2f, px: f32) -> vec3f {
  var o = vec3f(0.0, 1.0, 0.5);
  let L = normalize(F.sun.xz);
  for (var i = 0; i < select(5, 3, LITE); i++) {
    let a = f32(i) * 1.94 + 0.4;
    let turn = mat2x2f(cos(a), sin(a), -sin(a), cos(a));
    let q = turn * p + vec2f(f32(i) * 3.7, f32(i) * 1.9);
    let row = floor(q.y / 0.034);
    let x = q.x / 0.3 + pcg4(vec4u(bitcast<u32>(i32(row)), u32(i), 5u, 2u)).x * 7.0;
    let h = pcg4(vec4u(bitcast<vec2u>(vec2i(vec2f(floor(x), row))), u32(i), 77u));
    if (h.w > 0.72) { continue; }
    let u = fract(x) - 0.5;
    let y = (fract(q.y / 0.034) - 0.5) * 0.034 - ((h.x - 0.5) * 0.034 * u + (h.y - 0.5) * 0.028 * (u * u - 0.1));
    let long = smoothstep(0.5, 0.42, abs(u) + h.z * 0.16);
    let half = 0.0012 + 0.0016 * h.y;
    // The shadow falls on the side away from the sun.
    let away = -sign((turn * L).y);
    o.y *= 1.0 - 0.5 * long * smoothstep(0.009 + px, 0.0, abs(y - away * 0.004));
    let c = long * smoothstep(half + px, max(half - px, 0.0), abs(y)) * min(1.0, half * 2.0 / px);
    o = mix(o, vec3f(max(o.x, c), 1.0, h.x), c);
  }
  return o;
}

@fragment fn terrainFS(in: TerrainOut) -> @location(0) vec4f {
  let p = in.world;
  let dist = distance(p, F.cam.xyz);
  let facet = normalize(cross(dpdy(p), dpdx(p)));
  let n1 = textureSample(noiseT, samp, mat2x2f(0.8, 0.6, -0.6, 0.8) * p.xz * 0.173);
  let n2 = textureSample(noiseT, samp, p.xz * 0.057);
  let n3 = textureSample(noiseT, samp, p.xz * 0.0068);
  let fine = textureSample(noiseT, samp, mat2x2f(0.28, 0.96, -0.96, 0.28) * p.xz * 0.71);
  // Rock is mapped onto its walls from both sides, so it never smears downhill.
  // Phones use only the side a wall faces most.
  let warp = (n3.rg - 0.5) * 0.3;
  let land = reliefAt(p.xz);
  let r = length(p.xz);
  let ny = sqrt(max(1.0 - dot(land.xy, land.xy), 0.0));
  let form = normalize(mix(vec3f(0.0, 1.0, 0.0), vec3f(land.x, ny, land.y), smoothstep(12.0, 30.0, r)));
  let side = land.x * land.x / max(dot(land.xy, land.xy), 1e-4);
  var rockX = rockAt(p.z, p.y, warp);
  if (LITE) { rockX = rockAt(select(p.x, p.z, side > 0.5), p.y, warp); }
  var rockZ = rockX;
  if (!LITE) { rockZ = rockAt(p.x, p.y, warp); }
  let wall = mix(rockZ.wall, rockX.wall, side);
  let grain = mix(rockZ.grain, rockX.grain, side);
  let streak = mix(rockZ.streak, rockX.streak, side);
  let chip = mix(rockZ.chip, rockX.chip, side);
  // Creases in the noise become cracks and overhangs in the rock.
  let crack = smoothstep(0.02, 0.3, grain.a) * mix(0.45, 1.0, smoothstep(0.0, 0.35, chip.a));
  let near = 1.0 - smoothstep(16.0, 60.0, dist);
  let away = smoothstep(60.0, 200.0, dist);
  let bump = vec3f(n3.r - n3.g + (n2.r - n2.g) * 0.7, 0.0, n3.b - n3.a * 0.6 + (n2.g - n2.a) * 0.7);
  var n = normalize(form + bump * mix(0.18, 0.3, away) + vec3f(fine.r - 0.5, 0.0, fine.g - 0.5) * 0.7 * near);
  let burn = scorch(p.xz);
  if (r < 20.0 && burn.x > 0.0) { n = normalize(mix(n, facet, 0.75)); }

  // Soil and straw under the grass.
  let soil = mix(vec3f(0.085, 0.055, 0.032), vec3f(0.2, 0.14, 0.075), n1.r * 0.6 + fine.b * 0.5);
  let straw = vec3f(0.33, 0.27, 0.12) * (0.6 + 0.7 * fine.r);
  var ground = mix(soil, straw, smoothstep(0.35, 0.8, n1.g * 0.55 + n2.a * 0.3 + fine.a * 0.25));
  // Up close the soil breaks into crumbs, with straw strewn over it.
  let crumb = textureSample(noiseT, samp, p.xz * 2.3);
  let grit = textureSample(noiseT, samp, mat2x2f(0.6, 0.8, -0.8, 0.6) * p.xz * 5.9);
  let foot = max(length(fwidth(p.xz)) * 0.7, 1e-4);
  let close = smoothstep(11.0, 4.0, dist) * step(max(abs(p.x), abs(p.z)), HALF + 1.0) * (1.0 - burn.x);
  if (close > 0.0) {
    let hay = litter(p.xz + (n1.rg - 0.5) * 0.25, foot);
    let dark = mix(0.5, 1.3, smoothstep(0.2, 0.7, crumb.a * 0.6 + grit.r * 0.5));
    let bare = mix(soil * 0.9, straw * 0.8, smoothstep(0.45, 0.85, n1.g * 0.55 + n2.a * 0.3 + fine.a * 0.25)) * dark;
    let stalk = mix(vec3f(0.24, 0.18, 0.075), vec3f(0.46, 0.37, 0.17), hay.z);
    ground = mix(ground, mix(bare * hay.y, stalk, hay.x), close);
    n = normalize(n + vec3f(crumb.r - 0.5 + (grit.r - 0.5) * 0.7, 0.0, crumb.g - 0.5 + (grit.g - 0.5) * 0.7) * 1.1 * close * (1.0 - hay.x));
  }
  // From a distance the ground takes the color of the grass that covers it.
  let turf = mix(vec3f(0.07, 0.125, 0.022), vec3f(0.19, 0.225, 0.055), n2.r * 0.7 + n3.g * 0.4) * (0.7 + 0.5 * n1.r);
  let field = max(abs(p.x), abs(p.z));
  let outside = smoothstep(HALF - 0.2, HALF + 1.0, field);
  var alb = mix(ground, turf, outside * mix(0.55, 1.0, smoothstep(14.0, 45.0, dist)));

  // Forest floor between the trees, and treetops where trees are too far to draw.
  let wood = forest(p.xz, p.y, ny) * smoothstep(50.0, 90.0, r);
  let few = smoothstep(1900.0, 2700.0, dist) * smoothstep(9.0, 3.0, dist * F.fwd.w * 0.115 * 10.0);
  var top = vec4f(0.0);
  if (few > 0.0) { top = crowns(p.xz * 0.115); }
  let leaf = mix(vec3f(0.026, 0.055, 0.013), vec3f(0.07, 0.115, 0.026), sat(top.w * 0.5 * few + n3.r * 0.6 + n2.g * 0.3 - 0.1));
  alb = mix(alb, leaf * mix(0.55, 0.35 + 0.85 * top.z, few), smoothstep(0.05, 0.5, wood));
  // Fern and moss hold on where trees cannot; the steepest faces are bare basalt.
  let high = smoothstep(75.0, 220.0, r);
  let steep = smoothstep(0.78, 0.5, ny + (wall.g - 0.5) * 0.3) * high;
  let fern = mix(vec3f(0.036, 0.066, 0.015), vec3f(0.082, 0.112, 0.029), sat(wall.r * 0.8 + grain.g * 0.5 - 0.15)) * (0.35 + 0.55 * crack + 0.75 * smoothstep(0.3, 0.75, chip.g));
  alb = mix(alb, fern, steep * (1.0 - wood * 0.6));
  // Old lava flows lie in bands, stained by the water that runs over them.
  let band = textureSample(noiseT, samp, vec2f(0.31 + side * 0.4 + (p.x + p.z) * 0.0004, p.y * 0.011 + warp.x * 0.35)).r;
  let stone = mix(vec3f(0.045, 0.04, 0.036), vec3f(0.15, 0.13, 0.108), sat(smoothstep(0.3, 0.7, grain.r) * 0.5 + chip.r * 0.35 + band * 0.5 - 0.25)) * mix(0.45, 1.25, smoothstep(0.25, 0.7, streak.r)) * mix(0.4, 1.1, crack);
  let bare = smoothstep(0.37, 0.28, ny + (streak.g - 0.5) * 0.75 + (wall.a - 0.4) * 0.35 + (grain.g - 0.5) * 0.22 + (chip.g - 0.5) * 0.2) * high;
  let shoreRock = smoothstep(0.8, 0.55, ny) * smoothstep(20.0, 40.0, r) * (1.0 - high);
  let rock = max(bare, shoreRock);
  alb = mix(alb, stone, rock);
  let beach = smoothstep(SEA + 6.0, SEA + 1.5, p.y + n2.r * 3.0);
  alb = mix(alb, mix(vec3f(0.5, 0.4, 0.27), stone * 0.7, smoothstep(0.85, 0.6, ny)), beach);
  alb = mix(alb, vec3f(0.018, 0.014, 0.012) * (0.7 + fine.r), burn.x * 0.92);
  let leafy = smoothstep(0.05, 0.5, wood) * few * (1.0 - rock);
  n = normalize(n + vec3f(top.x, 0.0, top.y) * 0.9 * leafy + vec3f(land.y, 0.0, -land.x) * ((grain.r - 0.5) * 1.8 + (chip.r - 0.5) * 1.6) * max(rock, steep * 0.6) + vec3f(0.0, (chip.a - 0.4) * 1.2 + (grain.a - 0.45) * 0.8, 0.0) * max(rock, steep * 0.4));

  let sh = shadow(p, form, 4.5, dither(in.pos.xy)) * cloudShade(p) * mix(1.0, land.z, smoothstep(40.0, 80.0, r));
  let L = F.sun.xyz;
  let nl = sat(dot(n, L));
  // Tall grass blocks most of the sky around a cut plot.
  let ao = mix(0.62, 1.0, outside) * mix(1.0, land.w, smoothstep(40.0, 80.0, r)) * mix(1.0, 0.45 + 0.55 * top.z, leafy);
  var c = alb * (SUN * nl * sh + ambient(n) * ao);
  let v = normalize(F.cam.xyz - p);
  c += alb * SUN * 0.3 * pow(sat(dot(-v, L)), 4.0) * sh * away * (1.0 - rock);
  c += alb * blastLight(p, n);
  if (field < HALF) {
    let cell = vec2i(floor((p.xz + HALF) / PLOT));
    let q = abs(fract((p.xz + HALF) / PLOT) - 0.5) * 2.0;
    let tint = plots[clamp(cell.y, 0, 8) * 9 + clamp(cell.x, 0, 8)].tint;
    c += vec3f(1.0, 0.74, 0.3) * tint * (0.05 + 0.75 * smoothstep(0.72, 0.98, max(q.x, q.y)));
  }
  // Embers glow in fresh craters.
  for (var i = 0u; i < u32(F.fx.z); i++) {
    let b = F.blasts[i];
    let age = F.cam.w - b.w;
    if (age < 0.0) { continue; }
    let d = distance(p.xz, b.xz);
    let hot = smoothstep(1.5, 0.2, d + n1.r * 0.9) * smoothstep(0.5, 0.8, fine.r + n1.g * 0.4);
    c += vec3f(3.4, 0.7, 0.08) * hot * exp(-age * 0.45);
  }
  return vec4f(fog(c, p), dot(p - F.cam.xyz, F.fwd.xyz));
}

struct SeaOut { @builtin(position) pos: vec4f, @location(0) world: vec3f }
@vertex fn seaVS(@builtin(vertex_index) i: u32) -> SeaOut {
  // A disc in two rings, so nearby triangles stay small.
  let seg = 64u;
  let quad = i / 6u;
  let corner = array<vec2u, 6>(vec2u(0, 0), vec2u(1, 0), vec2u(0, 1), vec2u(0, 1), vec2u(1, 0), vec2u(1, 1))[i % 6u];
  let a = f32(quad % seg + corner.x) / f32(seg) * 2.0 * PI;
  let r = array<f32, 4>(0.0, 300.0, 3000.0, 40000.0)[quad / seg + corner.y];
  let p = vec3f(sin(a) * r, SEA, cos(a) * r);
  return SeaOut(F.viewProj * vec4f(p, 1.0), p);
}
@fragment fn seaFS(in: SeaOut) -> @location(0) vec4f {
  let p = in.world;
  let t = F.fx2.x;
  let v0 = F.cam.xyz - p;
  let dist = length(v0);
  let v = v0 / dist;
  let w1 = textureSample(noiseT, samp, p.xz * 0.0042 + WIND * t * 0.0036);
  let w2 = textureSample(noiseT, samp, p.xz * 0.0113 + vec2f(-0.4, 0.9) * t * 0.0052);
  let w3 = textureSample(noiseT, samp, p.xz * 0.043 + vec2f(0.7, 0.6) * t * 0.012);
  let w4 = textureSample(noiseT, samp, p.xz * 0.16 + vec2f(-0.8, 0.5) * t * 0.031);
  let big = textureSample(noiseT, samp, p.xz * 0.0006 + t * 0.0002);
  let calm = 1.0 / (1.0 + dist * 0.0011);
  var s = (w1.rg - w1.ga) * 0.32 + (w2.rg - 0.5) * 0.3 + (w3.gr - 0.5) * 0.34 * calm + (w4.rg - 0.5) * 0.3 * calm;
  s *= mix(0.6, 1.1, big.r);
  let n = normalize(vec3f(s.x, 1.0, s.y));
  let R0 = reflect(-v, n);
  let R = normalize(vec3f(R0.x, abs(R0.y) + 0.015, R0.z));
  let fres = 0.02 + 0.98 * pow(1.0 - sat(dot(n, v)), 5.0) * 0.82;
  let depth = SEA - terrainY(p.xz);
  let inMap = step(max(abs(p.x), abs(p.z)), LAND * 0.98);
  let shallow = (1.0 - smoothstep(0.0, 19.0, depth)) * inMap;
  let deep = mix(vec3f(0.004, 0.062, 0.125), vec3f(0.008, 0.115, 0.17), big.g);
  var water = mix(deep, vec3f(0.03, 0.36, 0.36), shallow * 0.85);
  water *= 0.75 + 0.7 * w1.r;
  var c = mix(water, textureSampleLevel(skyT, clampS, skyUV(R), 2.5).rgb, fres);
  let h = normalize(v + F.sun.xyz);
  let rough = mix(420.0, 90.0, sat(dist * 0.0006));
  c += SUN * pow(sat(dot(n, h)), rough) * mix(3.2, 0.9, sat(dist * 0.0006)) * cloudShade(p);
  // Surf where the bottom comes up, plus scattered whitecaps.
  let swell = sin(depth * 0.55 + t * 0.9 + w2.r * 5.0);
  let surf = smoothstep(9.0, 0.0, depth + w2.g * 5.0 - swell * 2.2) * inMap;
  let caps = smoothstep(0.71, 0.86, w2.r * 0.55 + w3.r * 0.5) * 0.4 * calm;
  let foam = sat(surf * smoothstep(0.25, 0.7, w4.r + w3.g * 0.5) * 1.3 + caps);
  c = mix(c, vec3f(0.95, 0.93, 0.9) * (0.75 + SUN * 0.13), foam);
  return vec4f(fog(c, p), dot(p - F.cam.xyz, F.fwd.xyz));
}
