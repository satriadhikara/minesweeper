// Sky, terrain and sea.
@fragment fn sky(in: FullOut) -> @location(0) vec4f {
  let ndc = vec2f(in.uv.x * 2.0 - 1.0, 1.0 - in.uv.y * 2.0);
  let d = normalize(F.fwd.xyz + F.right.xyz * ndc.x + F.up.xyz * ndc.y);
  var c = skyAt(vec3f(d.x, max(d.y, 0.0), d.z), 0.0);
  let s = dot(d, F.sun.xyz);
  c += vec3f(1.0, 0.8, 0.55) * 60.0 * smoothstep(0.99986, 0.99994, s);
  return vec4f(c, 12000.0);
}

struct TerrainOut {
  @builtin(position) pos: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
}
@vertex fn terrainVS(@location(0) p: vec3f, @location(1) n: vec3f) -> TerrainOut {
  var o: TerrainOut;
  o.world = p;
  if (dot(p.xz, p.xz) < 400.0) { o.world.y += scorch(p.xz).y; }
  o.normal = n;
  o.pos = F.viewProj * vec4f(o.world, 1.0);
  return o;
}

@fragment fn terrainFS(in: TerrainOut) -> @location(0) vec4f {
  let p = in.world;
  let dist = distance(p, F.cam.xyz);
  let dx = dpdx(p);
  let dy = dpdy(p);
  let flat = normalize(cross(dy, dx));
  let n1 = textureSample(noiseT, samp, mat2x2f(0.8, 0.6, -0.6, 0.8) * p.xz * 0.173);
  let n2 = textureSample(noiseT, samp, p.xz * 0.057);
  let n3 = textureSample(noiseT, samp, p.xz * 0.0068);
  let fine = textureSample(noiseT, samp, mat2x2f(0.28, 0.96, -0.96, 0.28) * p.xz * 0.71);
  let side = textureSample(noiseT, samp, vec2f(p.x + p.z, p.y * 0.55) * 0.05);
  let sideFine = textureSample(noiseT, samp, vec2f(p.x - p.z, p.y * 0.8) * 0.21);
  let crown = textureSample(noiseT, samp, (p.xz + vec2f(p.y * 0.7, -p.y * 0.5)) * 0.021);
  let leafy = textureSample(noiseT, samp, (p.xz + vec2f(-p.y * 0.6, p.y * 0.8)) * 0.083);

  var n = normalize(in.normal);
  let near = 1.0 - smoothstep(16.0, 60.0, dist);
  // Bump from the noise slopes: coarse for mountains, fine for soil.
  let far = smoothstep(80.0, 400.0, dist);
  let bump = vec3f(n3.r - n3.g + (n2.r - n2.g) * 0.7, 0.0, n3.b - n3.a * 0.6 + (n2.g - n2.a) * 0.7);
  n = normalize(n + bump * mix(0.18, 0.55, far) + vec3f(crown.r - crown.g, 0.0, crown.b - crown.r) * 0.85 * far + vec3f(fine.r - 0.5, 0.0, fine.g - 0.5) * 0.7 * near);

  let slope = 1.0 - in.normal.y;
  let burn = scorch(p.xz);
  if (dot(p.xz, p.xz) < 400.0 && burn.x > 0.0) { n = normalize(mix(n, flat, 0.75)); }

  // Soil and straw under the grass.
  let soil = mix(vec3f(0.085, 0.055, 0.032), vec3f(0.2, 0.14, 0.075), n1.r * 0.6 + fine.b * 0.5);
  let straw = vec3f(0.33, 0.27, 0.12) * (0.6 + 0.7 * fine.r);
  let ground = mix(soil, straw, smoothstep(0.35, 0.8, n1.g * 0.55 + n2.a * 0.3 + fine.a * 0.25));
  // From a distance the ground takes the color of the grass that covers it.
  let turf = mix(vec3f(0.07, 0.125, 0.022), vec3f(0.19, 0.225, 0.055), n2.r * 0.7 + n3.g * 0.4) * (0.7 + 0.5 * n1.r);
  let field = max(abs(p.x), abs(p.z));
  let outside = smoothstep(HALF - 0.2, HALF + 1.0, field);
  var alb = mix(ground, turf, outside * mix(0.55, 1.0, smoothstep(14.0, 45.0, dist)));

  // Mountains: jungle green with bare streaks on the steepest walls.
  let jungle = mix(vec3f(0.022, 0.06, 0.014), vec3f(0.1, 0.16, 0.03), sat(n3.r * 0.9 + n2.g * 0.6 - 0.35 + n.y * 0.25));
  // Tree crowns: billowed noise reads as canopy from a distance.
  let canopy = jungle * (0.3 + 1.15 * crown.a) * (0.55 + 0.8 * leafy.a);
  alb = mix(alb, canopy, smoothstep(60.0, 200.0, length(p.xz)));
  let rock = mix(vec3f(0.07, 0.05, 0.04), vec3f(0.27, 0.19, 0.135), side.r * 0.75 + sideFine.g * 0.4);
  let mossy = mix(rock, vec3f(0.06, 0.09, 0.025), smoothstep(0.5, 0.75, n2.g + n.y * 0.25) * 0.7);
  let isRock = smoothstep(0.34, 0.6, slope + (side.g - 0.5) * 0.35);
  alb = mix(alb, mossy, isRock * mix(1.0, 0.62, far));
  let beach = smoothstep(SEA + 6.0, SEA + 1.5, p.y + n2.r * 3.0);
  alb = mix(alb, vec3f(0.5, 0.4, 0.27), beach);
  alb = mix(alb, vec3f(0.018, 0.014, 0.012) * (0.7 + fine.r), burn.x * 0.92);

  let sh = shadow(p, in.normal, 4.5, dither(in.pos.xy)) * cloudShade(p);
  let L = F.sun.xyz;
  let nl = sat(dot(n, L));
  // Tall grass blocks most of the sky around a cut plot.
  let ao = mix(0.62, 1.0, outside) * mix(1.0, 0.6 + 0.6 * n2.r, far);
  var c = alb * (SUN * nl * sh + ambient(n) * ao);
  let v = normalize(F.cam.xyz - p);
  c += alb * SUN * 0.3 * pow(sat(dot(-v, L)), 4.0) * sh * far * (1.0 - isRock);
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
  let inMap = step(max(abs(p.x), abs(p.z)), 880.0);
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
