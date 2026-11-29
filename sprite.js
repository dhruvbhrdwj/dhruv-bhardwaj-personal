/*
 * A blocky, voxel version of me that plays football, makes music and trains models.
 *
 * Rendered the sprite-stacking way: every body part and prop is a small voxel
 * model with its own hinge pivot. Each frame all parts are splatted into one
 * depth-buffered buffer at "art pixel" resolution, outlined once (never per part),
 * then scaled up by a whole number with nearest-neighbour filtering.
 *
 * Tweak LOOK below to change skin, hair or outfit colours.
 */
(() => {
  "use strict";

  const figure = document.querySelector(".sprite");
  const canvas = document.getElementById("sprite");
  if (!figure || !canvas || !canvas.getContext) return;
  figure.hidden = false;

  const LOOK = {
    skin: "#d9a47e", skinDark: "#c28a63", mouth: "#8f4b3b",
    hair: "#2a201a", hairLight: "#3b2d23",
    eyeWhite: "#f4f1ea", iris: "#3b2618",
    hoodie: "#2f5a9e", hoodieDark: "#244a83", logo: "#f3efe4",
    jeans: "#37445f", jeansDark: "#2b354b", shoe: "#ecebe5", sole: "#9e9d97",
    jersey: "#c9352f", jerseyDark: "#a82b27", trim: "#f5f2ea", badge: "#e8c14a",
    sock: "#c9352f", boot: "#1d1e22",
  };

  const MODES = ["football", "music", "ml"];
  const LOOK_FOR = 2.5;      // seconds he'll watch the cursor before losing interest
  const LOOK_COOLDOWN = 6;   // seconds before he can be distracted again
  const LABELS = {
    football: "playing football",
    music: "making music",
    ml: "training models",
  };

  /* ---------- small helpers ---------- */

  const DEG = Math.PI / 180;
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
  const rgb = (h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  const pack = (r, g, b, a = 255) => ((a << 24) | (b << 16) | (g << 8) | r) >>> 0;
  const packHex = (h) => pack(...rgb(h));

  function hash(x, y, z, s = 0) {
    let n = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) +
      Math.imul(z | 0, 1274126177) + Math.imul(s | 0, 1442695041)) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    n ^= n >>> 16;
    return (n >>> 0) / 4294967296;
  }

  // Minecraft-style per-texel colour noise.
  function vary(hex, amt, x, y, z, s = 0) {
    const c = rgb(hex);
    const k = 1 + (hash(x, y, z, s) - 0.5) * 2 * amt;
    return [clamp(Math.round(c[0] * k), 0, 255), clamp(Math.round(c[1] * k), 0, 255), clamp(Math.round(c[2] * k), 0, 255)];
  }

  /* ---------- voxel models ---------- */

  class Vox {
    constructor() { this.cells = new Map(); }
    static key(x, y, z) { return ((x + 512) * 1024 + (y + 512)) * 1024 + (z + 512); }
    has(x, y, z) { return this.cells.has(Vox.key(x, y, z)); }
    set(x, y, z, c, e = 0, tag = 0) {
      if (c == null) { this.cells.delete(Vox.key(x, y, z)); return; }
      this.cells.set(Vox.key(x, y, z), { x, y, z, c: typeof c === "string" ? rgb(c) : c, e, tag });
    }
    // Fills [x0,x1) × [y0,y1) × [z0,z1). paint may be a colour or fn(x,y,z) returning
    // a colour, {c, e, tag}, null (clear) or undefined (skip).
    box(x0, y0, z0, x1, y1, z1, paint) {
      for (let z = z0; z < z1; z++) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const p = typeof paint === "function" ? paint(x, y, z) : paint;
        if (p === undefined) continue;
        if (p === null || typeof p === "string" || Array.isArray(p)) this.set(x, y, z, p);
        else this.set(x, y, z, p.c, p.e || 0, p.tag || 0);
      }
    }
  }

  // Each exposed voxel face becomes SUB×SUB surface points; one texel = SUB art pixels.
  const SUB = 2;
  const DIRS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

  function bake(vox) {
    const pts = [];
    for (const v of vox.cells.values()) {
      const col = pack(v.c[0], v.c[1], v.c[2]);
      for (let d = 0; d < 6; d++) {
        const [dx, dy, dz] = DIRS[d];
        if (vox.has(v.x + dx, v.y + dy, v.z + dz)) continue;
        for (let i = 0; i < SUB; i++) for (let j = 0; j < SUB; j++) {
          const a = (i + 0.5) / SUB, b = (j + 0.5) / SUB;
          if (dx) pts.push(v.x + (dx > 0 ? 1 : 0), v.y + a, v.z + b, d, col, v.e, v.tag);
          else if (dy) pts.push(v.x + a, v.y + (dy > 0 ? 1 : 0), v.z + b, d, col, v.e, v.tag);
          else pts.push(v.x + a, v.y + b, v.z + (dz > 0 ? 1 : 0), d, col, v.e, v.tag);
        }
      }
    }
    const n = pts.length / 7;
    const part = {
      n, x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n),
      d: new Uint8Array(n), c: new Uint32Array(n), e: new Uint8Array(n), tag: new Uint16Array(n),
      zmin: Infinity, zmax: -Infinity,
    };
    for (let i = 0; i < n; i++) {
      const o = i * 7;
      part.x[i] = pts[o]; part.y[i] = pts[o + 1]; part.z[i] = pts[o + 2];
      part.d[i] = pts[o + 3]; part.c[i] = pts[o + 4]; part.e[i] = pts[o + 5]; part.tag[i] = pts[o + 6];
      part.zmin = Math.min(part.zmin, pts[o + 2]);
      part.zmax = Math.max(part.zmax, pts[o + 2]);
    }
    return part;
  }

  /* ---------- character ---------- */

  const FACE = [
    "HHHHHHHH",
    "HSSSSSSH",
    "SbbSSbbS",
    "SWISSIWS",
    "SSSnnSSS",
    "SSmSSmSS",
    "SSSmmSSS",
    "SSSSSSSS",
  ];

  function buildHead() {
    const L = LOOK, v = new Vox();
    const hair = (x, y, z) => vary(L.hair, 0.12, x, y, z, 1);
    v.box(-4, -4, 0, 4, 4, 8, (x, y, z) => {
      if (y === -4) {
        const ch = FACE[7 - z][x + 4];
        if (ch === "H" || ch === "b") return hair(x, y, z);
        if (ch === "W") return { c: L.eyeWhite, tag: 10 };
        if (ch === "I") return { c: L.iris, tag: 11 };
        if (ch === "n") return L.skinDark;
        if (ch === "m") return L.mouth;
        return vary(L.skin, 0.03, x, y, z);
      }
      if (z >= 6) return hair(x, y, z);
      if (y === 3 && z >= 1) return hair(x, y, z);
      if (x === -4 || x === 3) {
        if (z >= 5 || (y >= 1 && z >= 2)) return hair(x, y, z);
        if (y === 0 && (z === 3 || z === 4)) return L.skinDark;
      }
      return vary(L.skin, 0.03, x, y, z);
    });
    // fringe that overhangs the forehead, plus a small quiff
    v.box(-4, -5, 7, 4, -4, 8, (x, y, z) => (x === -1 ? undefined : hair(x, y, z)));
    v.box(-3, -4, 8, 3, -1, 9, hair);
    v.box(-2, -4, 9, 1, -2, 10, (x, y, z) => vary(L.hairLight, 0.1, x, y, z));
    return bake(v);
  }

  function buildHeadphones() {
    const v = new Vox(), band = "#efece4", cup = "#e2ded4";
    for (const sx of [-6, 4]) {
      v.box(sx, -1, 2, sx + 2, 2, 6, (x, y, z) => {
        const outer = (sx < 0 ? x === -6 : x === 5);
        if (outer && y === 0 && (z === 3 || z === 4)) return { c: "#ff7a3d", e: 1, tag: 20 };
        return cup;
      });
      const bx = sx < 0 ? -5 : 4;
      v.box(bx, 0, 6, bx + 1, 2, 9, band);
    }
    v.box(-5, 0, 9, 5, 2, 10, band);
    return bake(v);
  }

  function buildBody(outfit) {
    const L = LOOK, v = new Vox();
    if (outfit === "hoodie") {
      const logo = [".#..#.", "#.##.#", ".#..#."];
      v.box(-4, -2, 0, 4, 2, 12, (x, y, z) => {
        const base = vary(L.hoodie, 0.05, x, y, z, 2);
        if (z === 0) return L.hoodieDark;
        if (y === -2) {
          if (z === 11 && (x === -1 || x === 0)) return L.skin;
          if (z === 11 && (x === -2 || x === 1)) return L.hoodieDark;
          if ((z === 9 || z === 10) && (x === -2 || x === 1)) return L.logo;
          if (z >= 5 && z <= 7 && x >= -3 && x <= 2 && logo[7 - z][x + 3] === "#") return L.logo;
          if ((z === 1 || z === 2) && x >= -3 && x <= 2) return L.hoodieDark;
        }
        return base;
      });
      v.box(-3, 2, 7, 3, 3, 12, (x, y, z) => vary(L.hoodieDark, 0.05, x, y, z, 3)); // hood
    } else {
      const num = ["### ###", "..# #..", "### ###", "#.. ..#", "### ###"];
      v.box(-4, -2, 0, 4, 2, 12, (x, y, z) => {
        const base = vary(L.jersey, 0.05, x, y, z, 4);
        if (y === -2) {
          if (z === 11 && x >= -2 && x <= 1) return L.trim;
          if (z === 10 && (x === -1 || x === 0)) return L.trim;
          if (z === 8 && x === 2) return L.badge;
        }
        if (y === 1 && z >= 3 && z <= 7) {
          const c = 3 - x; // read left to right from behind
          if (c >= 0 && c < 7 && num[7 - z][c] === "#") return L.trim;
        }
        if (z === 0) return L.jerseyDark;
        return base;
      });
    }
    return bake(v);
  }

  function buildArm(outfit) {
    const L = LOOK, v = new Vox();
    v.box(-2, -2, -10, 2, 2, 2, (x, y, z) => {
      if (z <= -9) return vary(L.skin, 0.03, x, y, z);
      if (outfit === "hoodie") return z === -8 ? L.hoodieDark : vary(L.hoodie, 0.05, x, y, z, 5);
      if (z >= -1) return vary(L.jersey, 0.05, x, y, z, 6);
      if (z === -2) return L.trim;
      return vary(L.skin, 0.03, x, y, z);
    });
    return bake(v);
  }

  function buildLeg(outfit) {
    const L = LOOK, v = new Vox();
    v.box(-2, -2, -12, 2, 2, 0, (x, y, z) => {
      if (outfit === "hoodie") {
        if (z === -12) return L.sole;
        if (z <= -10) return (y === -2 && z === -10 && (x === -1 || x === 0)) ? L.sole : L.shoe;
        if (z === -9) return L.jeansDark;
        return vary(L.jeans, 0.06, x, y, z, 7);
      }
      if (z <= -11) return L.boot;
      if (z <= -8) return z === -9 ? L.trim : vary(L.sock, 0.04, x, y, z, 8);
      if (z <= -5) return vary(L.skin, 0.03, x, y, z);
      return vary(L.trim, 0.03, x, y, z, 9);
    });
    return bake(v);
  }

  function buildBall() {
    const v = new Vox();
    const t = (1 + Math.sqrt(5)) / 2;
    const ico = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]]
      .map(([a, b, c]) => { const l = Math.hypot(a, b, c); return [a / l, b / l, c / l]; });
    v.box(-3, -3, -3, 3, 3, 3, (x, y, z) => {
      const px = x + 0.5, py = y + 0.5, pz = z + 0.5, r = Math.hypot(px, py, pz);
      if (r * r > 6.8) return undefined;
      const black = ico.some(([a, b, c]) => (a * px + b * py + c * pz) / r > 0.955);
      return black ? "#1f2024" : "#f6f6f2";
    });
    return bake(v);
  }

  /* ---------- world + props (baked in world coordinates) ---------- */

  function buildIsland() {
    const v = new Vox();
    const inside = (x, y, shrink) => {
      const ax = Math.abs(x + 0.5), ay = Math.abs(y + 0.5);
      return ax <= 15 - shrink && ay <= 14 - shrink && (ax - 12 + shrink) + (ay - 11 + shrink) <= 2.5;
    };
    const line = (x, y) => (y === 3 && x >= -10 && x < 10) || ((x === -10 || x === 9) && y >= 3 && y < 13);
    for (let z = -13; z < 0; z++) {
      for (let y = -14; y < 14; y++) for (let x = -15; x < 15; x++) {
        let shrink = 0;
        if (z < -5) shrink = (-5 - z) * 1.55 + hash(x, y, 0, 11) * 2.2;
        if (!inside(x, y, shrink)) continue;
        if (z === -1) { v.set(x, y, z, vary("#62a23c", 0.09, x, y, z, 12), 0, line(x, y) ? 30 : 0); continue; }
        if (z === -2 && hash(x, y, z, 13) < 0.55) { v.set(x, y, z, vary("#58933a", 0.07, x, y, z)); continue; }
        if (z > -7) { v.set(x, y, z, vary("#8b5a3c", 0.13, x, y, z, 14)); continue; }
        const ore = hash(x, y, z, 15);
        if (ore < 0.012) v.set(x, y, z, "#5fe0d6", 1);
        else if (ore < 0.03) v.set(x, y, z, "#e0b454");
        else v.set(x, y, z, vary(z > -9 ? "#7a5238" : "#7c7d80", 0.12, x, y, z, 16));
      }
    }
    // flowers and tall grass
    const deco = [[-13, -11, "#d8322c"], [12, -12, "#f2d23a"], [-13, 10, "#5b7fe0"], [13, 11, "#f4f1ea"]];
    for (const [x, y, c] of deco) { v.set(x, y, 0, "#3f7f2a"); v.set(x, y, 1, c); }
    for (const [x, y, h] of [[-6, -13, 2], [5, -13, 1], [-14, 0, 2], [14, -6, 1], [-2, 12, 1], [8, 12, 2]]) {
      for (let z = 0; z < h; z++) v.set(x, y, z, vary("#4f9a33", 0.12, x, y, z));
    }
    return bake(v);
  }

  function buildGoal() {
    const v = new Vox(), post = "#f6f5f0", net = "#cfd0c6";
    const mesh = (a, b) => (a % 2 === 0 || b % 2 === 0) ? net : undefined;
    v.box(-8, 12, 0, 8, 13, 9, (x, y, z) => mesh(x, z));
    v.box(-8, 10, 9, 8, 13, 10, (x, y) => mesh(x, y));
    v.box(-8, 10, 0, -7, 12, 9, (x, y, z) => mesh(y, z));
    v.box(7, 10, 0, 8, 12, 9, (x, y, z) => mesh(y, z));
    v.box(-8, 9, 0, -7, 10, 10, post);
    v.box(7, 9, 0, 8, 10, 10, post);
    v.box(-8, 9, 9, 8, 10, 10, post);
    for (const cx of [-11, 10]) {
      v.box(cx - 1, -11, 0, cx + 2, -8, 1, "#ef6c2c");
      v.set(cx, -10, 1, "#f6f5f0");
      v.set(cx, -10, 2, "#ef6c2c");
    }
    return bake(v);
  }

  function buildBooth() {
    const v = new Vox(), panel = "#26282e";
    v.box(-9, -8, 0, 9, -7, 12, (x, y, z) => {
      if (z === 11) return { c: "#ffffff", e: 1, tag: 4000 + x + 9 };
      const bar = [-7, -4, -1, 2, 5].findIndex((b) => x === b || x === b + 1);
      if (bar >= 0 && z >= 2 && z < 10) return { c: "#30333a", e: 1, tag: 3000 + bar * 16 + (z - 2) };
      return vary(panel, 0.05, x, y, z);
    });
    v.box(-9, -7, 0, -8, 1, 12, panel);
    v.box(8, -7, 0, 9, 1, 12, panel);
    v.box(-9, -8, 12, 9, 1, 14, (x, y, z) => vary("#3a3d44", 0.05, x, y, z));
    // launchpad
    v.box(-8, -7, 14, -1, 0, 15, "#1b1c20");
    let pad = 0;
    for (const py of [-6, -4, -2]) for (const px of [-7, -5, -3]) v.set(px, py, 15, "#2b2d33", 1, 2000 + pad++);
    // synth: white keys nearest the player, black keys behind, then knobs
    v.box(1, -7, 14, 9, 0, 15, (x, y) => (y >= -3 ? (x % 2 ? "#f2f0ea" : "#e2dfd6") : "#2a2b31"));
    for (const x of [1, 2, 4, 5, 6, 8]) v.set(x, -3, 15, "#1a1a1e");
    [["#ff7a3d", 2], ["#3dd6ff", 4], ["#f2cf3a", 6], ["#ff5c8a", 8]].forEach(([c, x]) => v.set(x, -6, 15, c, 1));
    // speakers
    for (const sx of [-14, 10]) {
      v.box(sx, -3, 0, sx + 4, 1, 10, (x, y, z) => {
        if (y === -3) {
          const lx = x - sx;
          if (z >= 2 && z <= 5) {
            if ((lx === 1 || lx === 2) && (z === 3 || z === 4)) return "#141418";
            return { c: "#ff7a3d", e: 1, tag: 5000 };
          }
          if (z === 7 && (lx === 1 || lx === 2)) return "#141418";
        }
        return vary("#3b2f2a", 0.08, x, y, z, 17);
      });
    }
    return bake(v);
  }

  function buildDesk() {
    const v = new Vox();
    // log seat
    v.box(-3, 2, 0, 3, 8, 6, (x, y, z) => {
      if (z === 5) {
        const r = Math.max(Math.abs(x + 0.5), Math.abs(y - 4.5));
        return r < 1.5 ? "#9c7446" : r < 2.5 ? "#b48a57" : "#5d4529";
      }
      return vary(((x + y) & 1) ? "#6e5333" : "#5d4529", 0.08, x, y, z, 18);
    });
    // desk
    v.box(-9, -11, 10, 9, -1, 11, (x, y, z) => vary((y & 1) ? "#b98c5a" : "#a97d4f", 0.06, x, y, z, 19));
    for (const lx of [-9, 7]) for (const ly of [-11, -3]) v.box(lx, ly, 0, lx + 2, ly + 2, 10, "#8f6a43");
    // laptop base with keyboard
    v.box(-5, -9, 11, 5, -2, 12, (x, y) => {
      if (x >= -4 && x < 4 && y >= -8 && y < -4) return ((x + y) & 1) ? "#34373e" : "#2a2d33";
      if (y === -3 && (x === -1 || x === 0)) return "#aeb2b8";
      return "#c3c7cd";
    });
    // mug
    v.box(6, -7, 11, 9, -4, 14, (x, y, z) => (z === 13 && x === 7 && y === -6 ? "#5a3825" : "#efece6"));
    v.set(7, -8, 12, "#efece6"); v.set(7, -8, 13, "#efece6");
    // rubber duck for debugging
    v.box(-9, -8, 11, -6, -5, 13, "#f4cf3b");
    v.box(-8, -8, 13, -6, -6, 15, (x, y, z) => (y === -8 && z === 14 ? "#1b1b1b" : "#f4cf3b"));
    v.box(-8, -9, 13, -6, -8, 14, "#f28a2e");
    v.set(-8, -5, 13, "#f4cf3b");
    return bake(v);
  }

  function buildScreen() {
    const v = new Vox();
    const logo = [".#..#.", "#.##.#", ".#..#."];
    v.box(-5, 0, 0, 5, 2, 7, (x, y, z) => {
      if (y === 0) {
        if (z >= 2 && z <= 4 && x >= -3 && x <= 2 && logo[4 - z][x + 3] === "#") return { c: "#dce8ff", e: 1 };
        return "#c3c7cd";
      }
      if (x >= -4 && x < 4 && z >= 1 && z < 6) return { c: "#1a1f2b", e: 1, tag: 1000 + (5 - z) * 16 + (x + 4) };
      return "#2a2c31";
    });
    return bake(v);
  }

  /* ---------- glyphs ---------- */

  const GLYPHS = {
    note: ["..#..", "..##.", "..#.#", "..#..", "###..", "###.."],
    notes: [".#####", ".#...#", ".#...#", "##..##", "##..##"],
    "{": [".##", ".#.", "#..", ".#.", ".##"],
    "}": ["##.", ".#.", "..#", ".#.", "##."],
    "<": ["..#", ".#.", "#..", ".#.", "..#"],
    ">": ["#..", ".#.", "..#", ".#.", "#.."],
    "/": ["..#", "..#", ".#.", "#..", "#.."],
    ";": [".", "#", ".", "#", "#"],
    "0": ["###", "#.#", "#.#", "#.#", "###"],
    "1": [".#.", "##.", ".#.", ".#.", "###"],
    check: ["....##", "...##.", "##.##.", ".###..", "..#..."],
    sigma: ["###", "#..", ".#.", "#..", "###"],
    down: ["#....", ".#...", "..#.#", "...##", "..###"],
    dot: ["#"],
    spark: [".#.", "###", ".#."],
  };
  /* ---------- matrices (3×4, row-major) ---------- */

  const T = (x, y, z) => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z];
  const RX = (a) => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0]; };
  const RY = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0]; };
  const RZ = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0]; };
  const ID = T(0, 0, 0);
  function mul(a, b) {
    const o = new Array(12);
    for (let r = 0; r < 3; r++) {
      const i = r * 4;
      o[i] = a[i] * b[0] + a[i + 1] * b[4] + a[i + 2] * b[8];
      o[i + 1] = a[i] * b[1] + a[i + 1] * b[5] + a[i + 2] * b[9];
      o[i + 2] = a[i] * b[2] + a[i + 1] * b[6] + a[i + 2] * b[10];
      o[i + 3] = a[i] * b[3] + a[i + 1] * b[7] + a[i + 2] * b[11] + a[i + 3];
    }
    return o;
  }
  const chain = (...ms) => ms.reduce(mul);
  const apply = (m, x, y, z) => [
    m[0] * x + m[1] * y + m[2] * z + m[3],
    m[4] * x + m[5] * y + m[6] * z + m[7],
    m[8] * x + m[9] * y + m[10] * z + m[11],
  ];

  /* ---------- build everything once ---------- */

  const M = {
    head: buildHead(), headphones: buildHeadphones(),
    hoodie: { body: buildBody("hoodie"), arm: buildArm("hoodie"), leg: buildLeg("hoodie") },
    kit: { body: buildBody("kit"), arm: buildArm("kit"), leg: buildLeg("kit") },
    ball: buildBall(), island: buildIsland(),
    goal: buildGoal(), booth: buildBooth(), desk: buildDesk(), screen: buildScreen(),
  };

  /* ---------- poses ---------- */

  function basePose() {
    return {
      root: [0, 0, 0], heading: 0, hip: 12,
      body: { rx: 0, ry: 0, rz: 0 }, head: { rx: 0, rz: 0 },
      armR: { rx: 0, ry: 0, rz: 0 }, armL: { rx: 0, ry: 0, rz: 0 },
      legR: { rx: 0, ry: 0 }, legL: { rx: 0, ry: 0 },
    };
  }

  function rig(p) {
    const root = chain(T(...p.root), RZ(p.heading));
    const body = chain(root, T(0, 0, p.hip), RZ(p.body.rz), RX(p.body.rx), RY(p.body.ry));
    return {
      root, body,
      head: chain(body, T(0, 0, 12), RZ(p.head.rz), RX(p.head.rx)),
      armR: chain(body, T(-6, 0, 10), RZ(p.armR.rz), RY(p.armR.ry), RX(p.armR.rx)),
      armL: chain(body, T(6, 0, 10), RZ(p.armL.rz), RY(p.armL.ry), RX(p.armL.rx)),
      legR: chain(root, T(-2, 0, p.hip), RY(p.legR.ry), RX(p.legR.rx)),
      legL: chain(root, T(2, 0, p.hip), RY(p.legL.ry), RX(p.legL.rx)),
    };
  }

  // Keepy-uppy: right foot, left foot, right foot, header.
  const SEQ = [{ f: "R", d: 0.56, h: 5 }, { f: "L", d: 0.56, h: 5 }, { f: "R", d: 0.72, h: 14 }, { f: "H", d: 0.95, h: 10 }];
  let acc = 0;
  for (const s of SEQ) { s.t = acc; acc += s.d; }
  const CYCLE = acc;

  function bumpAt(tm, t0, w) {
    let k = 0;
    for (const off of [-CYCLE, 0, CYCLE]) {
      const s = (tm - t0 - off) / w;
      if (Math.abs(s) < 1) k = Math.max(k, Math.cos(s * Math.PI / 2) ** 2);
    }
    return k;
  }

  function footballBody(tm) {
    const p = basePose();
    const c = ((tm % CYCLE) + CYCLE) % CYCLE;
    let kR = 0, kL = 0;
    for (const s of SEQ) {
      if (s.f === "R") kR = Math.max(kR, bumpAt(c, s.t, 0.24));
      if (s.f === "L") kL = Math.max(kL, bumpAt(c, s.t, 0.24));
    }
    const h = bumpAt(c, SEQ[3].t, 0.3);
    p.root = [0, 2, 1.5 * h];
    p.legR.rx = -40 * DEG * kR;
    p.legL.rx = -40 * DEG * kL;
    p.body.rx = -5 * DEG * (kR + kL);
    const out = (16 + 12 * (kR + kL) + 14 * h) * DEG;
    p.armR.ry = out; p.armL.ry = -out;
    p.armR.rx = (-22 * kL + 10 * kR) * DEG;
    p.armL.rx = (-22 * kR + 10 * kL) * DEG;
    p.head.rx = -14 * DEG * h;
    return { p, c, h };
  }

  const CONTACTS = SEQ.map((s) => {
    const { p } = footballBody(s.t + 1e-4);
    const r = rig(p);
    if (s.f === "H") return apply(r.head, 0, -0.6, 11.6);
    return apply(s.f === "R" ? r.legR : r.legL, 0, -4.9, -10.8);
  });

  function ballAt(c) {
    let i = SEQ.length - 1;
    while (i > 0 && c < SEQ[i].t) i--;
    const s = SEQ[i], a = CONTACTS[i], b = CONTACTS[(i + 1) % SEQ.length];
    const u = clamp((c - s.t) / s.d, 0, 1);
    return { i, pos: [lerp(a[0], b[0], u), lerp(a[1], b[1], u), lerp(a[2], b[2], u) + 4 * s.h * u * (1 - u)] };
  }

  /* ---------- canvas + buffers ---------- */

  const ctx = canvas.getContext("2d");
  const art = document.createElement("canvas");
  const actx = art.getContext("2d");
  let AW = 0, AH = 0, img, buf, zb, idb, kb, eb;

  // On wide screens, leave room for everything else so the whole page fits without scrolling.
  function heightBudget() {
    if (window.innerWidth < 768) return Infinity;
    const px = (v) => parseFloat(v) || 0;
    let used = 0;
    const others = [document.querySelector("body > header"), document.querySelector("body > footer"),
      figure.querySelector("figcaption"), ...[...figure.parentElement.children].filter((el) => el !== figure)];
    for (const el of others) {
      if (!el) continue;
      const cs = getComputedStyle(el);
      used += el.offsetHeight + px(cs.marginTop) + px(cs.marginBottom);
    }
    const body = getComputedStyle(document.body), main = getComputedStyle(figure.parentElement);
    used += px(body.paddingTop) + px(body.paddingBottom) + px(main.paddingTop) + px(main.paddingBottom);
    used += px(getComputedStyle(figure).marginBottom) + 8;
    return Math.max(220, window.innerHeight - used);
  }

  function resize() {
    const dpr = window.devicePixelRatio || 1;
    const cssW = Math.min(figure.clientWidth || 360, 560);
    AH = 118;
    // S = device pixels per art pixel: always a whole number so pixels stay crisp
    const S = Math.max(Math.round(2 * dpr), Math.min(
      Math.floor(4 * dpr),
      Math.floor((heightBudget() * dpr) / (AH + 2)),
      Math.floor((cssW * dpr) / 112),
    ));
    AW = Math.floor((cssW * dpr) / S);
    art.width = AW; art.height = AH;
    img = actx.createImageData(AW, AH);
    buf = new Uint32Array(img.data.buffer);
    zb = new Float32Array(AW * AH);
    idb = new Uint8Array(AW * AH);
    kb = new Uint8Array(AW * AH);
    eb = new Uint8Array(AW * AH);
    canvas.width = AW * S;
    canvas.height = AH * S + S * 2;
    canvas.style.width = `${(AW * S) / dpr}px`;
    canvas.style.height = `${(AH * S + S * 2) / dpr}px`;
    canvas.dataset.s = String(S);
    requestFrame();
  }

  /* ---------- state ---------- */

  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const darkQuery = matchMedia("(prefers-color-scheme: dark)");
  const isNight = () => {
    const t = document.documentElement.dataset.theme;
    return t ? t === "dark" : darkQuery.matches;
  };

  const state = {
    mode: "football", pending: null, transT0: 0, modeT0: 0, reveal: 1,
    yawBase: -22, elev: 26, swing: 1, lastDrag: -99, autoplayAt: 0,
    pointer: null, pointerT: -99, look: 0, lookFrom: -1, lookAgainAt: 0, lastBeat: -1, lastTouch: -1, lastTrain: -1, lastRun: -1, lastSteam: -1,
  };
  let particles = [];
  let NOW = 0, MT = 0, NIGHT = false, BLINK = false, BEAT = 0;

  /* ---------- animated texels ---------- */

  const C = {
    chalk: packHex("#f1f1e8"), screenBg: packHex("#1a1f2b"), axis: packHex("#3a4357"), curve: packHex("#5cc8ff"), curveHead: packHex("#ffffff"), eqOff: packHex("#30333a"), padOff: packHex("#2b2d33"),
    skin: packHex(LOOK.skin),
  };
  const SYNTAX = ["#c792ea", "#82aaff", "#c3e88d", "#f78c6c", "#89ddff", "#ffcb6b"].map(packHex);
  const PADS = ["#ff7a3d", "#3dd6ff", "#ffd23f", "#ff5c8a", "#9b7bff", "#5cff9d"].map(rgb);
  const EQ = ["#5cff9d", "#5cff9d", "#5cff9d", "#b8ff5c", "#ffd23f", "#ffd23f", "#ff8a3d", "#ff4d4d"].map(packHex);

  function dyn(tag) {
    if (tag === 10 || tag === 11) return BLINK ? C.skin : -1;
    if (tag === 20) { const k = 0.55 + 0.45 * BEAT; return pack(255 * k | 0, 122 * k | 0, 61 * k | 0); }
    if (tag === 30) return state.mode === "football" && state.reveal > 0.5 ? C.chalk : -1;
    if (tag >= 5000) { const k = 0.35 + 0.65 * BEAT; return pack(255 * k | 0, 122 * k | 0, 61 * k | 0); }
    if (tag >= 4000) {
      const hue = ((tag - 4000) * 22 + MT * 160) % 360;
      return hsl(hue);
    }
    if (tag >= 3000) {
      const bar = (tag - 3000) >> 4, row = (tag - 3000) & 15;
      const lvl = 1 + 7 * BEAT * (0.55 + 0.45 * Math.abs(Math.sin(MT * (1.7 + bar * 0.9) + bar * 1.3)));
      return row < lvl ? EQ[row] : C.eqOff;
    }
    if (tag >= 2000) {
      const i = tag - 2000, beat = Math.floor(MT / 0.5);
      if ((i * 5 + beat * 2) % 9 < 3) {
        const c = PADS[(i + beat) % PADS.length], k = 0.6 + 0.4 * BEAT;
        return pack(c[0] * k | 0, c[1] * k | 0, c[2] * k | 0);
      }
      return C.padOff;
    }
    if (tag >= 1000) {
      // a loss curve that draws itself left to right on every training run
      const row = (tag - 1000) >> 4, col = (tag - 1000) & 15;
      const run = Math.floor(MT / RUN), shown = clamp((MT % RUN) / 4.2, 0, 1) * 7;
      if (col <= shown) {
        const r = lossRow(col, run), prev = col > 0 ? lossRow(col - 1, run) : r;
        if (row >= Math.min(r, prev + 1) && row <= Math.max(r, prev - 1) || row === r) {
          return col === Math.floor(shown) && shown < 7 ? C.curveHead : C.curve;
        }
      }
      if (row === 4 || col === 0) return C.axis;
      return C.screenBg;
    }
    return -1;
  }

  // Seconds per training run on the laptop screen.
  const RUN = 5.5;

  // Screen row (0 = top) of the loss at a given step: falls fast, then flattens.
  function lossRow(col, run) {
    const v = clamp(0.08 + 0.92 * Math.exp(-col * 0.55) + (hash(col, run, 9) - 0.5) * 0.18, 0, 1);
    return Math.round((1 - v) * 4);
  }

  function hsl(h) {
    const f = (n) => { const k = (n + h / 30) % 12; return 0.55 - 0.45 * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
    return pack(f(0) * 255 | 0, f(8) * 255 | 0, f(4) * 255 | 0);
  }

  /* ---------- rendering ---------- */

  let CAM, CT, ST, SQ, LF, CX, CY;
  const LIGHT = [-0.42, -0.48, 0.77];
  const vis = new Uint8Array(6), fr = new Float32Array(6), fg = new Float32Array(6), fb = new Float32Array(6);

  function setCamera(yaw, elev) {
    CT = Math.cos(yaw); ST = Math.sin(yaw);
    SQ = Math.sin(elev); LF = Math.cos(elev);
    const K = SUB;
    CAM = [
      K * CT, -K * ST, 0, CX,
      -K * SQ * ST, -K * SQ * CT, -K * LF, CY,
      -LF * ST, -LF * CT, SQ, 0,
    ];
  }

  function project(x, y, z) {
    return [CAM[0] * x + CAM[1] * y + CAM[3], CAM[4] * x + CAM[5] * y + CAM[6] * z + CAM[7], CAM[8] * x + CAM[9] * y + CAM[10] * z];
  }

  function drawPart(part, m, id, opt = {}) {
    const F = mul(CAM, m);
    const reveal = opt.reveal ?? Infinity;
    const ground = opt.ground || false;
    const tint = NIGHT ? [0.52, 0.58, 0.78] : [1, 1, 1];
    for (let d = 0; d < 6; d++) {
      const [nx, ny, nz] = DIRS[d];
      const wx = m[0] * nx + m[1] * ny + m[2] * nz;
      const wy = m[4] * nx + m[5] * ny + m[6] * nz;
      const wz = m[8] * nx + m[9] * ny + m[10] * nz;
      const rx = CT * wx - ST * wy, ry = ST * wx + CT * wy;
      vis[d] = (-ry * LF + wz * SQ) > 0.01 ? 1 : 0;
      const b = 0.6 + 0.5 * Math.max(0, LIGHT[0] * rx + LIGHT[1] * ry + LIGHT[2] * wz);
      fr[d] = b * tint[0]; fg[d] = b * tint[1]; fb[d] = b * tint[2];
    }
    const { n, x: X, y: Y, z: Z, d: D, c: COL, e: E, tag: TAG } = part;
    const f0 = F[0], f1 = F[1], f2 = F[2], f3 = F[3], f4 = F[4], f5 = F[5], f6 = F[6], f7 = F[7];
    const f8 = F[8], f9 = F[9], f10 = F[10], f11 = F[11];
    const W = AW;
    for (let i = 0; i < n; i++) {
      const d = D[i];
      if (!vis[d]) continue;
      const x = X[i], y = Y[i], z = Z[i];
      if (z > reveal) continue;
      const sx = (f0 * x + f1 * y + f2 * z + f3 + 0.5) | 0;
      const sy = (f4 * x + f5 * y + f6 * z + f7 + 0.5) | 0;
      if (sx < 1 || sx >= W - 1 || sy < 1 || sy >= AH - 1) continue;
      const dp = f8 * x + f9 * y + f10 * z + f11;
      const idx = sy * W + sx;
      const df = dp - 0.6;
      if (dp <= zb[idx] && df <= zb[idx - 1] && df <= zb[idx + 1] && df <= zb[idx - W] && df <= zb[idx + W]) continue;
      let c = COL[i];
      if (TAG[i]) { const dc = dyn(TAG[i]); if (dc >= 0) c = dc; }
      let r = c & 255, g = (c >>> 8) & 255, b = (c >>> 16) & 255;
      const em = E[i];
      if (!em) { r *= fr[d]; g *= fg[d]; b *= fb[d]; }
      const col = pack(r > 255 ? 255 : r | 0, g > 255 ? 255 : g | 0, b > 255 ? 255 : b | 0);
      const k = ground && d === 4 && z > -0.01 && z < 0.01 ? 1 : 0;
      if (dp > zb[idx]) { zb[idx] = dp; buf[idx] = col; idb[idx] = id; kb[idx] = k; eb[idx] = em; }
      if (df > zb[idx - 1]) { zb[idx - 1] = df; buf[idx - 1] = col; idb[idx - 1] = id; kb[idx - 1] = k; eb[idx - 1] = em; }
      if (df > zb[idx + 1]) { zb[idx + 1] = df; buf[idx + 1] = col; idb[idx + 1] = id; kb[idx + 1] = k; eb[idx + 1] = em; }
      if (df > zb[idx - W]) { zb[idx - W] = df; buf[idx - W] = col; idb[idx - W] = id; kb[idx - W] = k; eb[idx - W] = em; }
      if (df > zb[idx + W]) { zb[idx + W] = df; buf[idx + W] = col; idb[idx + W] = id; kb[idx + W] = k; eb[idx + W] = em; }
    }
  }

  // Shadows fall onto the grass top only, away from the light.
  function castShadow(part, m, reveal = Infinity) {
    const { n, x: X, y: Y, z: Z } = part;
    const K = SUB, W = AW;
    for (let i = 0; i < n; i += 1) {
      if (Z[i] > reveal) continue;
      const [wx, wy, wz] = apply(m, X[i], Y[i], Z[i]);
      if (wz < 0.4) continue;
      const rx = CT * wx - ST * wy + wz * 0.32;
      const ry = ST * wx + CT * wy + wz * 0.38;
      const sx = (CX + K * rx + 0.5) | 0;
      const sy = (CY - K * SQ * ry + 0.5) | 0;
      if (sx < 1 || sx >= W - 1 || sy < 1 || sy >= AH - 1) continue;
      for (const idx of [sy * W + sx, sy * W + sx + 1]) {
        if (kb[idx] !== 1) continue;
        const c = buf[idx];
        buf[idx] = pack(((c & 255) * 0.72) | 0, (((c >>> 8) & 255) * 0.76) | 0, (((c >>> 16) & 255) * 0.8) | 0);
        kb[idx] = 2;
      }
    }
  }

  function drawGlyph(rows, x, y, z, col, alpha, em, id = 30) {
    const [px, py, dp] = project(x, y, z);
    const h = rows.length, w = rows[0].length;
    const ox = Math.round(px - w / 2), oy = Math.round(py - h);
    for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
      if (rows[r][c] !== "#") continue;
      const sx = ox + c, sy = oy + r;
      if (sx < 1 || sx >= AW - 1 || sy < 1 || sy >= AH - 1) continue;
      if (BAYER[(sy & 3) * 4 + (sx & 3)] >= alpha * 16) continue;
      const idx = sy * AW + sx;
      if (dp < zb[idx]) continue;
      zb[idx] = dp; buf[idx] = col; idb[idx] = id; eb[idx] = em ? 1 : 0;
    }
  }

  function blend(idx, r, g, b, a) {
    const c = buf[idx], da = (c >>> 24) / 255;
    const oa = a + da * (1 - a);
    if (oa <= 0) return;
    const mix = (s, d) => Math.round((s * a + d * da * (1 - a)) / oa);
    buf[idx] = pack(mix(r, c & 255), mix(g, (c >>> 8) & 255), mix(b, (c >>> 16) & 255), Math.round(oa * 255));
  }

  /* ---------- particles ---------- */

  function emit(p) { particles.push({ born: NOW, vx: 0, vy: 0, vz: 0, sway: 0, em: false, ...p }); }

  function spawnPoof(cx, cy, cz) {
    for (let i = 0; i < 34; i++) {
      const a = hash(i, 1, NOW * 100) * Math.PI * 2, r = hash(i, 2, NOW * 100);
      emit({
        type: "poof", x: cx + Math.cos(a) * r * 5, y: cy + Math.sin(a) * r * 3, z: cz + hash(i, 3, NOW * 100) * 30,
        vx: Math.cos(a) * 7, vy: Math.sin(a) * 7, vz: 3 + hash(i, 4, 9) * 6,
        size: 2 + Math.floor(hash(i, 5, NOW * 100) * 3), life: 0.55 + hash(i, 6, 1) * 0.35,
        col: [packHex("#f4f4ef"), packHex("#dcdcd5"), packHex("#bebeb6")][i % 3],
      });
    }
  }

  function drawParticles() {
    const keep = [];
    for (const p of particles) {
      const age = NOW - p.born;
      if (age > p.life) continue;
      keep.push(p);
      const u = age / p.life;
      const x = p.x + p.vx * age + Math.sin(age * 3 + p.sway) * (p.sway ? 1.2 : 0);
      const y = p.y + p.vy * age;
      const z = p.z + p.vz * age;
      if (p.type === "poof") continue;
      const alpha = Math.min(1, age / 0.12, (1 - u) * 2.5);
      drawGlyph(GLYPHS[p.g], x, y, z, p.col, alpha, p.em && NIGHT);
    }
    particles = keep;
  }

  function drawPoofs() {
    for (const p of particles) {
      if (p.type !== "poof") continue;
      const age = NOW - p.born, u = age / p.life;
      const [px, py] = project(p.x + p.vx * age, p.y + p.vy * age, p.z + p.vz * age * (1 - u * 0.5));
      const s = Math.max(1, Math.round(p.size * (1 - u * 0.7)));
      const ox = Math.round(px - s / 2), oy = Math.round(py - s / 2);
      for (let yy = oy; yy < oy + s; yy++) for (let xx = ox; xx < ox + s; xx++) {
        if (xx < 0 || xx >= AW || yy < 0 || yy >= AH) continue;
        buf[yy * AW + xx] = NIGHT ? packHex("#9ea2ab") : p.col;
      }
    }
  }

  /* ---------- background: clouds by day, stars by night ---------- */

  const CLOUDS = [[0.08, 18, 16, 4], [0.62, 10, 22, 4], [0.38, 30, 12, 4]];
  const STARS = Array.from({ length: 34 }, (_, i) => [hash(i, 1, 2), hash(i, 3, 4), hash(i, 5, 6) * 6]);

  function drawBackground() {
    if (NIGHT) {
      for (const [fx, fy, ph] of STARS) {
        const x = (fx * AW) | 0, y = (fy * AH * 0.7) | 0;
        const tw = Math.sin(NOW * 1.6 + ph);
        if (tw < -0.6) continue;
        buf[y * AW + x] = pack(240, 236, 226, tw > 0.5 ? 255 : 140);
      }
      return;
    }
    for (const [fx, y, w, h] of CLOUDS) {
      const span = AW + w * 2;
      const x0 = Math.round(((fx * span + NOW * 1.5) % span) - w);
      for (let yy = y; yy < y + h; yy++) for (let xx = x0; xx < x0 + w; xx++) {
        if (xx < 0 || xx >= AW) continue;
        const notch = (yy === y && (xx < x0 + 4 || xx >= x0 + w - 6)) || (yy === y + h - 1 && xx >= x0 + w - 2);
        if (notch) continue;
        buf[yy * AW + xx] = yy >= y + h - 1 ? pack(225, 230, 236) : pack(236, 240, 245);
      }
    }
  }

  /* ---------- per-mode scenes ---------- */

  function cameraFacing(heading) {
    let a = -state.yaw - heading;
    a = Math.atan2(Math.sin(a), Math.cos(a));
    return a;
  }

  function applyLook(p, weight) {
    const facing = cameraFacing(p.heading);
    const back = Math.abs(facing) > 100 * DEG;
    let w = state.look * weight * (back ? 0 : 1);
    if (w <= 0.001 || !state.pointer) return;
    const rect = canvas.getBoundingClientRect();
    const nx = clamp((state.pointer[0] - (rect.left + rect.width / 2)) / 320, -1, 1);
    const ny = clamp((state.pointer[1] - (rect.top + rect.height * 0.35)) / 320, -1, 1);
    const rz = clamp(facing + nx * 40 * DEG, -60 * DEG, 60 * DEG);
    const rx = clamp(ny * 24, -18, 6) * DEG;
    p.head.rz = lerp(p.head.rz, rz, w);
    p.head.rx = lerp(p.head.rx, rx, w);
  }

  function sceneFootball(tm, out) {
    const { p, c, h } = footballBody(tm);
    const ball = ballAt(c);
    const headZ = p.root[2] + 28;
    const dist = Math.hypot(ball.pos[0], ball.pos[1] - 2);
    const look = clamp(Math.atan2(headZ - ball.pos[2], Math.max(4, dist)) * 0.5, -22 * DEG, 12 * DEG);
    p.head.rx = lerp(look, -14 * DEG, h);
    applyLook(p, 0.25);
    if (ball.i !== state.lastTouch) {
      state.lastTouch = ball.i;
      const cp = CONTACTS[ball.i];
      for (let k = 0; k < 4; k++) {
        const a = k * Math.PI / 2 + 0.6;
        emit({ g: "dot", x: cp[0], y: cp[1], z: cp[2], vx: Math.cos(a) * 9, vy: Math.sin(a) * 4, vz: 5, life: 0.28, col: packHex("#ffffff") });
      }
      if (SEQ[ball.i].f === "H") emit({ g: "spark", x: cp[0], y: cp[1], z: cp[2] + 4, vz: 6, life: 0.5, col: packHex("#ffd23f"), em: true });
    }
    out.pose = p; out.outfit = "kit";
    out.extra.push({ part: M.ball, m: chain(T(...ball.pos), RX(-tm * 9)), id: 17, shadow: true });
    out.props.push({ part: M.goal, m: ID, id: 2 });
  }

  function sceneMusic(tm, out) {
    const p = basePose();
    const beat = tm / 0.5, ph = beat - Math.floor(beat);
    const nod = 0.5 + 0.5 * Math.cos(2 * Math.PI * ph);
    p.root = [0, 4, 0];
    p.head.rx = (-2 + 9 * nod) * DEG;
    p.body.rz = 4 * DEG * Math.sin(2 * Math.PI * beat / 4);
    p.body.rx = 4 * DEG;
    p.armR.rx = (-56 - 10 * Math.sin(Math.PI * ph)) * DEG;
    p.armR.rz = 6 * DEG;
    p.armL.rx = (-55 - 3 * Math.sin(tm * 9)) * DEG;
    p.armL.rz = (-3 + 8 * Math.sin(tm * 1.7)) * DEG;
    applyLook(p, 0.8);
    const bi = Math.floor(beat);
    if (bi !== state.lastBeat) {
      state.lastBeat = bi;
      const src = [[-12, -1, 11], [12, -1, 11], [-5, -4, 17]][bi % 3];
      emit({
        g: bi % 2 ? "note" : "notes", x: src[0], y: src[1], z: src[2], vx: (hash(bi, 1, 1) - 0.5) * 3, vz: 6,
        sway: 1 + hash(bi, 2, 2) * 4, life: 2.1, col: pack(...PADS[bi % PADS.length]), em: true,
      });
    }
    out.pose = p; out.outfit = "hoodie"; out.headwear = M.headphones;
    out.props.push({ part: M.booth, m: ID, id: 3 });
  }

  function sceneMl(tm, out, reveal) {
    const p = basePose();
    p.root = [0, 5, -4];
    p.legR.rx = p.legL.rx = -90 * DEG;
    p.legR.ry = 3 * DEG; p.legL.ry = -3 * DEG;
    p.body.rx = 6 * DEG;
    const g = smooth(((tm % 7) - 4.8) / 0.3) * (1 - smooth(((tm % 7) - 6.2) / 0.3));
    p.head.rx = lerp(6 * DEG, -4 * DEG, g);
    p.head.rz = lerp(0, clamp(cameraFacing(0), -55 * DEG, 55 * DEG), g);
    const tap = Math.sin(tm * 21);
    p.armR.rx = (-62 + 3 * tap) * DEG; p.armR.rz = 14 * DEG;
    p.armL.rx = (-62 - 3 * tap) * DEG; p.armL.rz = -14 * DEG;
    applyLook(p, 1);
    const ci = Math.floor(tm / 1.1);
    if (ci !== state.lastTrain && reveal > 0.9) {
      state.lastTrain = ci;
      const glyphs = ["sigma", "down", "0", "1"];
      emit({
        g: glyphs[Math.floor(hash(ci, 3, 1) * glyphs.length)],
        x: (ci % 2 ? 1 : -1) * (7 + hash(ci, 1, 1) * 3), y: -6, z: 16, vz: 5, sway: 1 + hash(ci, 2, 2) * 3, life: 2,
        col: SYNTAX[ci % SYNTAX.length], em: true,
      });
    }
    // a green tick each time the loss curve finishes drawing
    const run = Math.floor((tm - 4.3) / RUN);
    if (tm > 4.3 && run !== state.lastRun && reveal > 0.9) {
      state.lastRun = run;
      emit({ g: "check", x: 0, y: -9, z: 21, vz: 4, life: 1.8, col: packHex("#5cff9d"), em: true });
    }
    const si = Math.floor(tm / 0.35);
    if (si !== state.lastSteam && reveal > 0.9) {
      state.lastSteam = si;
      emit({ g: "dot", x: 7.5, y: -5.5, z: 14.3, vz: 3.2, sway: 1 + hash(si, 1, 1) * 5, life: 1.3, col: packHex(NIGHT ? "#8d929c" : "#c8c6c0") });
    }
    const lid = lerp(-90, 4, smooth((reveal - 0.55) / 0.45)) * DEG;
    out.pose = p; out.outfit = "hoodie";
    out.props.push({ part: M.desk, m: ID, id: 4 });
    if (reveal > 0.55) out.props.push({ part: M.screen, m: chain(T(0, -9, 12), RX(lid)), id: 5, noReveal: true });
  }

  /* ---------- frame ---------- */

  let rafId = 0, running = false;

  function frame(ms) {
    rafId = 0;
    const animate = !reduceMotion.matches;
    NOW = animate ? ms / 1000 : 0.35;
    NIGHT = isNight();

    // mode transitions: old props unbuild, poof, new props build up layer by layer
    if (state.pending) {
      const tr = animate ? NOW - state.transT0 : 9;
      if (tr < 0.4) state.reveal = 1 - smooth(tr / 0.4);
      else {
        if (state.mode !== state.pending) {
          state.mode = state.pending;
          state.modeT0 = NOW;
          state.lastBeat = state.lastTouch = state.lastTrain = state.lastRun = state.lastSteam = -1;
          if (animate) spawnPoof(0, 3, 4);
          updateUi();
        }
        state.reveal = smooth((tr - 0.4) / 0.7);
        if (tr >= 1.1) { state.pending = null; state.reveal = 1; }
      }
    } else if (animate && NOW > state.autoplayAt && NOW - state.modeT0 > 9) {
      requestMode(MODES[(MODES.indexOf(state.mode) + 1) % MODES.length], false);
    }
    MT = animate ? NOW - state.modeT0 : 0.35;
    BLINK = animate && ((NOW % 3.9) < 0.12 || ((NOW + 1.7) % 7.3) < 0.1);
    BEAT = state.mode === "music" ? (1 - ((MT / 0.5) % 1)) ** 2 : 0;

    // camera: gentle swing around a 3/4 view, paused while dragging
    const sinceDrag = NOW - state.lastDrag;
    state.swing = lerp(state.swing, sinceDrag > 3 ? 1 : 0, 0.03);
    const swing = animate ? Math.sin(NOW * 2 * Math.PI / 18) * 26 * state.swing : 0;
    state.yaw = (state.yawBase + swing) * DEG;
    // Short attention span: glance at a moving cursor for a moment, then get back
    // to the activity and ignore the cursor for a while before looking again.
    const pointerFresh = NOW - state.pointerT < 1.5;
    if (state.lookFrom < 0 && pointerFresh && NOW >= state.lookAgainAt) state.lookFrom = NOW;
    if (state.lookFrom >= 0 && (!pointerFresh || NOW - state.lookFrom > LOOK_FOR)) {
      state.lookFrom = -1;
      state.lookAgainAt = NOW + LOOK_COOLDOWN;
    }
    state.look = lerp(state.look, state.lookFrom >= 0 ? 1 : 0, 0.08);

    CX = AW / 2; CY = AH - 36;
    setCamera(state.yaw, state.elev * DEG);

    buf.fill(0); zb.fill(-1e9); idb.fill(0); kb.fill(0); eb.fill(0);
    drawBackground();

    const scene = { pose: null, outfit: "hoodie", headwear: null, props: [], extra: [] };
    if (state.mode === "football") sceneFootball(MT, scene);
    else if (state.mode === "music") sceneMusic(MT, scene);
    else sceneMl(MT, scene, state.reveal);

    const r = rig(scene.pose);
    const kit = M[scene.outfit];
    const parts = [
      { part: M.head, m: r.head, id: 10 }, { part: kit.body, m: r.body, id: 11 },
      { part: kit.arm, m: r.armR, id: 12 }, { part: kit.arm, m: r.armL, id: 13 },
      { part: kit.leg, m: r.legR, id: 14 }, { part: kit.leg, m: r.legL, id: 15 },
    ];
    if (scene.headwear) parts.push({ part: scene.headwear, m: r.head, id: 16 });

    drawPart(M.island, ID, 1, { ground: true });
    for (const pr of scene.props) {
      pr.reveal = pr.noReveal ? Infinity : state.reveal * (pr.part.zmax + 1);
      castShadow(pr.part, pr.m, pr.reveal);
    }
    for (const pt of parts) castShadow(pt.part, pt.m);
    for (const ex of scene.extra) castShadow(ex.part, ex.m);

    for (const pr of scene.props) drawPart(pr.part, pr.m, pr.id, { reveal: pr.reveal });
    for (const pt of parts) drawPart(pt.part, pt.m, pt.id);
    for (const ex of scene.extra) drawPart(ex.part, ex.m, ex.id);
    drawParticles();

    outline();
    if (NIGHT) bloom();
    drawPoofs();

    actx.putImageData(img, 0, 0);
    const S = Number(canvas.dataset.s);
    const bob = animate ? Math.round(Math.sin(NOW * 1.1) * S * 0.9) : 0;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(art, 0, 0, AW, AH, 0, S + bob, AW * S, AH * S);

    if (running && animate) rafId = requestAnimationFrame(frame);
  }

  function outline() {
    const ink = NIGHT ? pack(10, 11, 10) : packHex("#252520");
    const crease = NIGHT ? pack(8, 9, 12) : pack(30, 30, 28);
    for (let y = 1; y < AH - 1; y++) {
      const row = y * AW;
      for (let x = 1; x < AW - 1; x++) {
        const i = row + x, id = idb[i];
        if (id === 0) {
          if (idb[i - 1] || idb[i + 1] || idb[i - AW] || idb[i + AW]) buf[i] = ink;
        } else if (id !== 30) {
          const nr = idb[i + 1], nb = idb[i + AW];
          if ((nr && nr !== id && nr !== 30 && zb[i] - zb[i + 1] > 1.6) || (nb && nb !== id && nb !== 30 && zb[i] - zb[i + AW] > 1.6)) buf[i] = crease;
        }
      }
    }
  }

  function bloom() {
    for (let y = 3; y < AH - 3; y++) for (let x = 3; x < AW - 3; x++) {
      const i = y * AW + x;
      if (!eb[i]) continue;
      const c = buf[i], r = c & 255, g = (c >>> 8) & 255, b = (c >>> 16) & 255;
      for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
        const d2 = dx * dx + dy * dy;
        if (d2 === 0 || d2 > 10) continue;
        const xx = x + dx, yy = y + dy, j = yy * AW + xx;
        if (idb[j] !== 0 || (buf[j] >>> 24) === 255) continue;
        if (BAYER[(yy & 3) * 4 + (xx & 3)] < (d2 <= 3 ? 9 : 4)) blend(j, r, g, b, d2 <= 3 ? 0.5 : 0.3);
      }
    }
  }

  /* ---------- interaction ---------- */

  const buttons = [...document.querySelectorAll("[data-sprite-mode]")];

  function updateUi() {
    const m = state.pending || state.mode;
    for (const b of buttons) b.setAttribute("aria-pressed", String(b.dataset.spriteMode === m));
    canvas.setAttribute("aria-label", `A blocky pixel-art Dhruv on a floating grass island, ${LABELS[m]}.`);
  }

  function requestMode(m, byUser) {
    if (byUser) state.autoplayAt = NOW + 25;
    if (m === (state.pending || state.mode)) return;
    if (reduceMotion.matches) { state.mode = m; state.pending = null; state.reveal = 1; updateUi(); requestFrame(); return; }
    state.pending = m;
    state.transT0 = NOW;
    updateUi();
    requestFrame();
  }

  for (const b of buttons) b.addEventListener("click", () => requestMode(b.dataset.spriteMode, true));

  let drag = null;
  canvas.addEventListener("pointerdown", (e) => {
    drag = { x: e.clientX, y: e.clientY, yaw: state.yawBase, elev: state.elev, moved: false };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    drag.moved = true;
    canvas.classList.add("dragging");
    state.yawBase = drag.yaw - dx * 0.55;
    state.elev = clamp(drag.elev + dy * 0.25, 14, 60);
    state.lastDrag = NOW;
    requestFrame();
  });
  const endDrag = () => {
    if (drag && !drag.moved) requestMode(MODES[(MODES.indexOf(state.pending || state.mode) + 1) % MODES.length], true);
    drag = null;
    canvas.classList.remove("dragging");
  };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", () => { drag = null; canvas.classList.remove("dragging"); });

  window.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch") return;
    state.pointer = [e.clientX, e.clientY];
    state.pointerT = NOW;
  }, { passive: true });

  function requestFrame() {
    if (!rafId && AW) rafId = requestAnimationFrame(frame);
  }

  let onScreen = true;
  const setRunning = () => {
    running = onScreen && !document.hidden;
    requestFrame();
  };
  new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; setRunning(); }).observe(canvas);
  document.addEventListener("visibilitychange", setRunning);
  new MutationObserver(requestFrame).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  darkQuery.addEventListener("change", requestFrame);
  reduceMotion.addEventListener("change", requestFrame);
  new ResizeObserver(resize).observe(figure);
  window.addEventListener("resize", resize);

  updateUi();
  resize();
  setRunning();
})();
