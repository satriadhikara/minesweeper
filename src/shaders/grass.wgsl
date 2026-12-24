struct Chunk {
  origin: vec2f,
  size: f32,
  plot: f32,  // plot index, or -1 outside the field
  segs: f32,
  total: f32, // blades at full density
  dead: f32,  // 1 once every loose blade in a cut plot has settled
  seed: f32,
}
@group(1) @binding(0) var<storage, read> chunks: array<Chunk>;

struct Blade {
  pos: vec3f,
  normal: vec3f,
  t: f32,     // 0 at the root, 1 at the tip
  side: f32,
  color: vec3f,
  ao: f32,
  plume: f32,
  tint: f32,
  burn: f32,
  ok: bool,
}
const MAXB = 4096u;

fn bez(a: vec3f, b: vec3f, c: vec3f, t: f32) -> vec3f { return mix(mix(a, b, t), mix(b, c, t), t); }

fn blade(vi: u32, ii: u32, inShadow: bool) -> Blade {
  var o: Blade;
  o.ok = false;
  let c = chunks[ii / MAXB];
  let k = ii % MAXB;
  let h = pcg4(vec4u(k, u32(c.seed), 7u, 91u));
  let g = pcg4(vec4u(k, u32(c.seed), 13u, 17u));
  // The R2 sequence stays evenly spread for any number of blades, so distant
  // grass can drop blades without leaving holes.
  let r2 = fract(vec2f(f32(k) * 0.7548776662, f32(k) * 0.5698402909) + vec2f(c.seed * 0.137, c.seed * 0.311) + (h.xy - 0.5) * 0.45);
  let xz = c.origin + r2 * c.size;
  let base = vec3f(xz.x, terrainY(xz), xz.y);
  let toCam = F.cam.xyz - base;
  let dist = length(toCam);
  let keep = mix(1.0, 0.26, smoothstep(4.0, 30.0, dist)) * F.fx.w;
  let rank = (f32(k) + 0.5) / c.total;
  if (rank > keep) { return o; }
  var width = pow(1.0 / keep, 0.72) * smoothstep(0.0, 0.12, (keep - rank) / keep + 0.02);

  let inField = c.plot >= 0.0;
  let field = max(abs(xz.x), abs(xz.y));
  let clump = textureSampleLevel(noiseT, samp, xz * 0.21, 0.0);
  let patches = textureSampleLevel(noiseT, samp, xz * 0.031 + 0.37, 0.0);

  // Neighboring plots grow slightly different grass, like a mown checkerboard.
  let check = f32((u32(max(c.plot, 0.0)) + 0u) % 2u);
  var tall = 0.0;
  if (inField) {
    tall = 1.42 + 0.6 * clump.r + 0.42 * h.z;
    // Thin low paths between plots draw the grid without drawing lines.
    let q = r2 * c.size;
    let e = min(min(q.x, c.size - q.x), min(q.y, c.size - q.y));
    tall *= mix(0.12, 1.0, smoothstep(0.03, 0.3, e)) * mix(0.9, 1.04, check);
  } else {
    if (field < HALF + 0.05) { return o; }
    if (base.y < -3.5) { return o; }
    tall = 0.34 + 0.42 * clump.g + 0.3 * patches.r * h.z;
    tall *= mix(0.7, 1.0, smoothstep(HALF + 0.1, HALF + 1.9, field));
  }
  let isPlume = g.w > 0.966 && tall > 0.55;
  o.plume = select(0.0, 1.0, isPlume);
  if (isPlume) { tall *= 1.24; }

  let S = c.segs;
  let row = f32(vi / 2u);
  var t = row / S;
  o.side = select(-1.0, 1.0, (vi & 1u) == 1u);
  if (vi == u32(S) * 2u) { t = 1.0; o.side = 0.0; }
  if (isPlume) { t = pow(t, 0.62); }
  o.t = t;

  let ang = (h.w + clump.g * 0.9) * 6.283;
  let dir = vec3f(cos(ang), 0.0, sin(ang));
  let lean = (0.1 + 0.42 * g.x * g.x) * select(1.0, 0.35, isPlume);

  // Wind: slow rolling gusts plus a quick personal flutter.
  let tm = F.cam.w;
  let gust = textureSampleLevel(noiseT, samp, xz * 0.017 - WIND * tm * 0.052, 0.0).r;
  let ripple = textureSampleLevel(noiseT, samp, xz * 0.085 - WIND * tm * 0.16, 0.0).g;
  let push = 0.05 + 0.62 * smoothstep(0.3, 0.8, gust) + 0.24 * (ripple - 0.4);
  let w3 = vec3f(WIND.x, 0.0, WIND.y);
  var bend = w3 * push * 0.72 + vec3f(-WIND.y, 0.0, WIND.x) * sin(tm * (2.3 + h.x * 2.0) + h.y * 40.0 + xz.x) * 0.045;

  // The player parts the grass.
  let away = xz - F.player.xz;
  let pd = length(away);
  let part = smoothstep(F.player.w, 0.12, pd);
  bend += vec3f(away.x, 0.0, away.y) / max(pd, 0.05) * part * 1.15;

  // Shockwaves roll outward, and grass near a crater stays blown over.
  var burn = 0.0;
  for (var i = 0u; i < u32(F.fx.z); i++) {
    let b = F.blasts[i];
    let age = tm - b.w;
    if (age < 0.0) { continue; }
    let d = xz - b.xz;
    let dd = length(d);
    let ring = age * 24.0;
    let hit = exp(-pow((dd - ring) / 2.6, 2.0)) * exp(-age * 1.5) * 1.9;
    let stay = smoothstep(4.6, 1.2, dd) * smoothstep(dd, dd + 1.5, ring) * 0.85;
    bend += vec3f(d.x, 0.0, d.y) / max(dd, 0.05) * (hit + stay);
    burn = max(burn, smoothstep(4.4, 1.3, dd + h.x) * smoothstep(dd, dd + 1.0, ring));
  }

  var high = tall;
  var fall = 0.0;
  var fallDir = vec3f(1.0, 0.0, 0.0);
  var settle = 1.0;
  if (inField) {
    let plot = plots[u32(c.plot)];
    let grow = smoothstep(0.0, 1.0, (tm - plot.growT - h.x * 0.35 - length(xz) * 0.035) / 0.95);
    high *= grow;
    width *= grow;
    o.tint = plot.tint;
    let rel = xz - plot.origin;
    let fd = length(rel);
    let blown = plot.kind > 0.5;
    let ct = tm - plot.cutT - fd * select(0.062, 0.02, blown);
    if (ct > 0.0) {
      let cls = rank * 1.0;
      let stub = fract(cls * 97.13 + h.x);
      if (stub < 0.3) {
        high = min(high, 0.05 + 0.13 * g.y * g.y + 0.03 * h.z);
        o.plume = 0.0;
        if (blown) { high *= smoothstep(0.9, 1.9, fd); }
      } else {
        fall = 1.0;
        let a2 = atan2(rel.y, rel.x) + (g.z - 0.5) * 1.7;
        fallDir = vec3f(cos(a2), 0.0, sin(a2));
        let stay = stub < 0.36 && !blown;
        settle = select(1.0 - smoothstep(1.1, 2.7, ct + g.y * 0.6), 1.0, stay);
        if (blown) { settle = 1.0 - smoothstep(0.1, 0.5, ct); }
        if (settle <= 0.0) { return o; }
        bend *= 1.0 - smoothstep(0.0, 0.3, ct);
        high *= 0.55 + 0.45 * settle;
      }
      if (c.dead > 0.5 && fall > 0.5 && settle < 1.0) { return o; }
      burn = max(burn, select(0.0, 1.0, blown));
      if (fall > 0.5) {
        // Topple about the cut, slide out, and come to rest as hay.
        let e = smoothstep(0.0, 0.62, ct);
        let angle = e * (1.38 + 0.16 * g.y);
        let hop = sin(PI * sat(ct / 0.55)) * (0.16 + 0.3 * h.y) * select(1.0, 5.0, blown);
        let slide = e * (0.12 + 0.5 * g.x) * select(1.0, 7.0, blown);
        let lx = dot(dir, fallDir) * lean;
        let along = t * high;
        let curl = vec3f(-fallDir.z, 0.0, fallDir.x) * (lean * (h.w - 0.5) * 2.0) * t * t * high;
        var p = fallDir * sin(angle) * along + vec3f(0.0, cos(angle) * along, 0.0) + curl;
        p += vec3f(0.0, lx * 0.12 * t * high * e, 0.0);
        let root = base + fallDir * slide + vec3f(0.0, hop + 0.02 + 0.07 * h.z * e, 0.0);
        let tang = normalize(fallDir * sin(angle) + vec3f(0.0, cos(angle), 0.0));
        let s = normalize(vec3f(-fallDir.z, 0.0, fallDir.x) + vec3f(0.0, 0.2 * (g.y - 0.5), 0.0));
        let half = (0.0024 + 0.0026 * g.y) * width * settle * (1.0 - pow(t, 2.2));
        o.pos = root + p + s * o.side * max(half, dist * F.fwd.w * 0.45 * settle * (1.0 - t * 0.7));
        o.normal = normalize(cross(tang, s) + s * o.side * 0.4);
        if (o.normal.y < 0.0) { o.normal = -o.normal; }
        o.ao = mix(0.25 + 0.75 * t, 0.85, e);
        o.plume *= 1.0 - e;
        o.burn = burn;
        o.color = mix(vec3f(0.2, 0.23, 0.05), vec3f(0.5, 0.42, 0.18), 0.3 + 0.6 * h.x * e);
        o.ok = true;
        return o;
      }
    }
  }
  if (high < 0.015) { return o; }

  // Stay close to the original length while bending.
  let bl = length(bend);
  let b2 = bend / (1.0 + bl * 0.55);
  let drop = 1.0 / sqrt(1.0 + dot(b2, b2) * 0.85);
  let droop = 0.5 * lean + 0.1 * g.y;
  let p1 = base + (vec3f(0.0, 0.62 * drop, 0.0) + dir * lean * 0.16 + b2 * 0.2) * high;
  let p2 = base + (vec3f(0.0, (1.0 - droop) * drop, 0.0) + dir * lean + b2) * high;
  var p = bez(base, p1, p2, t);
  let tang = normalize(mix(p1 - base, p2 - p1, t) + 1e-5);

  let face = g.z * 6.283;
  let view = normalize(vec3f(toCam.x, 0.0, toCam.z) + 1e-5);
  var s = vec3f(cos(face), 0.0, sin(face));
  let perp = vec3f(-view.z, 0.0, view.x);
  s = normalize(mix(s, perp * sign(dot(s, perp) + 1e-4), 0.45));
  var half = (0.0066 + 0.0052 * g.y) * width * (1.0 - 0.96 * pow(t, 2.4)) * mix(0.75, 1.0, min(high, 1.0));
  if (o.plume > 0.5) {
    let head = smoothstep(0.66, 0.8, t) * (1.0 - smoothstep(0.86, 1.0, t));
    half = 0.0026 * width + (0.017 + 0.014 * h.y) * head;
  }
  let px = dist * F.fwd.w;
  half = max(half, px * 0.42 * (1.0 - t * 0.6));
  if (inShadow) { half = max(half * select(1.35, 1.9, LITE), 0.011 * (1.0 - t * 0.7)); }
  p += s * o.side * half;

  o.pos = p;
  o.normal = normalize(cross(s, tang) + s * o.side * 0.55);
  let depthAO = select(0.62, 0.34, inField) ;
  o.ao = mix(depthAO * 0.28, 1.0, pow(sat(t * high / max(tall, 0.2)), select(1.0, 1.5, inField)));
  if (inField && high < 0.3) { o.ao = 0.55 + 0.4 * t; }

  // Color drifts between lush green and sun-dried gold.
  let dry = sat(patches.g * 1.35 - 0.42 + (h.x - 0.5) * 0.55 + (clump.b - 0.5) * 0.4 + select(0.0, mix(-0.24, 0.3, check), inField));
  let root = mix(vec3f(0.035, 0.075, 0.012), vec3f(0.12, 0.11, 0.03), dry);
  let mid = mix(vec3f(0.085, 0.19, 0.022), vec3f(0.27, 0.25, 0.062), dry);
  let tip = mix(vec3f(0.2, 0.31, 0.045), vec3f(0.52, 0.42, 0.15), sat(dry * 1.1 + 0.1 * h.y));
  o.color = mix(mix(root, mid, smoothstep(0.0, 0.45, t)), tip, smoothstep(0.45, 1.0, t));
  if (inField && high < 0.3) { o.color = mix(vec3f(0.17, 0.2, 0.045), vec3f(0.42, 0.36, 0.14), h.x); }
  if (o.plume > 0.5) { o.color = mix(o.color, mix(vec3f(0.5, 0.36, 0.17), vec3f(0.52, 0.29, 0.17), h.x), smoothstep(0.6, 0.74, t)); }
  o.burn = burn;
  o.ok = true;
  return o;
}

struct GrassOut {
  @builtin(position) pos: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) color: vec3f,
  @location(3) uv: vec4f,   // side, t, ao, plume
  @location(4) light: vec4f, // blast light, cloud shade
  @location(5) @interpolate(flat) tint: f32,
}
@vertex fn grassVS(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> GrassOut {
  let b = blade(vi, ii, false);
  var o: GrassOut;
  if (!b.ok) { o.pos = vec4f(0.0, 0.0, -1.0, 1.0); return o; }
  o.world = b.pos;
  o.normal = b.normal;
  o.color = mix(b.color, vec3f(0.02, 0.015, 0.012), b.burn * 0.9);
  o.uv = vec4f(b.side, b.t, b.ao, b.plume);
  o.light = vec4f(blastLight(b.pos, vec3f(0.0, 1.0, 0.0)), cloudShade(b.pos));
  o.tint = b.tint;
  o.pos = F.viewProj * vec4f(b.pos, 1.0);
  return o;
}

@fragment fn grassFS(in: GrassOut, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  // Seed heads: rows of bristles that sweep up from the stalk.
  let bristle = textureSample(noiseT, samp, vec2f(in.color.r * 7.0 + in.uv.x * 0.05, (in.uv.y - abs(in.uv.x) * 0.045) * 3.1)).b;
  let head = in.uv.w > 0.5 && in.uv.y > 0.67;
  if (head && abs(in.uv.x) > 0.12 + smoothstep(0.3, 0.72, bristle) * 0.95) { discard; }
  let view = normalize(in.world - F.cam.xyz);
  var n = normalize(in.normal);
  if (dot(n, view) > 0.0) { n = -n; }
  let L = F.sun.xyz;
  let sh = shadow(in.world, vec3f(0.0), 2.2, 0.0) * in.light.w;
  let ao = in.uv.z;
  let nl = dot(n, L);
  // A darker midrib and paler edges give each blade some body.
  let rib = mix(0.82, 1.08, smoothstep(0.0, 0.5, abs(in.uv.x)));
  var alb = in.color * mix(rib, 1.0, in.uv.w);
  if (head) { alb *= 0.45 + 1.1 * bristle; }
  let through = sat(-nl) * 0.75 + 0.18;
  let facing = pow(sat(dot(view, L)), 5.0);
  let glow = alb * vec3f(1.3, 1.22, 0.62) * (through * 0.62 + facing * 0.85) * mix(1.0, 0.8, in.uv.w);
  var c = SUN * sh * mix(0.35, 1.0, ao) * (alb * sat(nl) * 0.8 + glow);
  c += alb * ambient(normalize(n + vec3f(0.0, 0.9, 0.0))) * ao * 1.25;
  let H = normalize(L - view);
  c += SUN * sh * ao * pow(sat(dot(n, H)), 38.0) * 0.075;
  c += alb * in.light.rgb * 1.4;
  c += in.tint * (vec3f(1.0, 0.74, 0.3) * (0.06 + 0.5 * in.uv.y * in.uv.y) * ao + alb * 1.2);
  return vec4f(fog(c, in.world), dot(in.world - F.cam.xyz, F.fwd.xyz));
}

@vertex fn grassShadowVS(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> @builtin(position) vec4f {
  let b = blade(vi, ii, true);
  if (!b.ok) { return vec4f(0.0, 0.0, -1.0, 1.0); }
  return F.sunViewProj * vec4f(b.pos, 1.0);
}
