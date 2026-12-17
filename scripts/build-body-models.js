#!/usr/bin/env node
/**
 * Compiles the 4 anatomical vector SVGs in assets/images/health/{male,female}-{front,rear}.svg
 * into src/constants/bodyModels.ts with semantic bilateral part IDs, silhouette contours,
 * fitted extremity hit zones (head, hands, feet), and area-weighted radar callout anchors.
 *
 * Run: node scripts/build-body-models.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const HEALTH_DIR = path.join(ROOT, 'assets/images/health');
const OUT_FILE = path.join(ROOT, 'src/constants/bodyModels.ts');

const VIEWBOX_WIDTH = 768;
const VIEWBOX_HEIGHT = 1344;
const MID_X = 383;

/** Round floating-point coordinates in an SVG path `d` string to 1 decimal place. */
function compactPathD(d) {
  return d
    .replace(/-?\d+\.\d+/g, (num) => {
      const rounded = Math.round(parseFloat(num) * 10) / 10;
      return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
    })
    .replace(/\s+/g, ' ')
    .trim();
}

/** Sample an SVG path `d` string into polyline rings of [x, y] points. */
function parsePathRings(d) {
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) || [];
  let i = 0;
  let cmd = '';
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  const rings = [];
  let current = [];

  const nextNum = () => parseFloat(tokens[i++]);
  const hasNum = () => i < tokens.length && !/^[a-zA-Z]$/.test(tokens[i]);

  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) {
      cmd = tokens[i++];
    }
    switch (cmd) {
      case 'M': {
        if (current.length > 0) rings.push(current);
        cx = nextNum();
        cy = nextNum();
        sx = cx;
        sy = cy;
        current = [[cx, cy]];
        cmd = 'L';
        break;
      }
      case 'm': {
        if (current.length > 0) rings.push(current);
        cx += nextNum();
        cy += nextNum();
        sx = cx;
        sy = cy;
        current = [[cx, cy]];
        cmd = 'l';
        break;
      }
      case 'L': {
        while (hasNum()) {
          cx = nextNum();
          cy = nextNum();
          current.push([cx, cy]);
        }
        break;
      }
      case 'l': {
        while (hasNum()) {
          cx += nextNum();
          cy += nextNum();
          current.push([cx, cy]);
        }
        break;
      }
      case 'H': {
        while (hasNum()) {
          cx = nextNum();
          current.push([cx, cy]);
        }
        break;
      }
      case 'h': {
        while (hasNum()) {
          cx += nextNum();
          current.push([cx, cy]);
        }
        break;
      }
      case 'V': {
        while (hasNum()) {
          cy = nextNum();
          current.push([cx, cy]);
        }
        break;
      }
      case 'v': {
        while (hasNum()) {
          cy += nextNum();
          current.push([cx, cy]);
        }
        break;
      }
      case 'C': {
        while (hasNum()) {
          const x1 = nextNum();
          const y1 = nextNum();
          const x2 = nextNum();
          const y2 = nextNum();
          const x3 = nextNum();
          const y3 = nextNum();
          for (let step = 1; step <= 4; step++) {
            const t = step / 4;
            const mt = 1 - t;
            current.push([
              mt * mt * mt * cx + 3 * mt * mt * t * x1 + 3 * mt * t * t * x2 + t * t * t * x3,
              mt * mt * mt * cy + 3 * mt * mt * t * y1 + 3 * mt * t * t * y2 + t * t * t * y3,
            ]);
          }
          cx = x3;
          cy = y3;
        }
        break;
      }
      case 'c': {
        while (hasNum()) {
          const x1 = cx + nextNum();
          const y1 = cy + nextNum();
          const x2 = cx + nextNum();
          const y2 = cy + nextNum();
          const x3 = cx + nextNum();
          const y3 = cy + nextNum();
          for (let step = 1; step <= 4; step++) {
            const t = step / 4;
            const mt = 1 - t;
            current.push([
              mt * mt * mt * cx + 3 * mt * mt * t * x1 + 3 * mt * t * t * x2 + t * t * t * x3,
              mt * mt * mt * cy + 3 * mt * mt * t * y1 + 3 * mt * t * t * y2 + t * t * t * y3,
            ]);
          }
          cx = x3;
          cy = y3;
        }
        break;
      }
      case 'Q': {
        while (hasNum()) {
          const x1 = nextNum();
          const y1 = nextNum();
          const x2 = nextNum();
          const y2 = nextNum();
          for (let step = 1; step <= 4; step++) {
            const t = step / 4;
            const mt = 1 - t;
            current.push([mt * mt * cx + 2 * mt * t * x1 + t * t * x2, mt * mt * cy + 2 * mt * t * y1 + t * t * y2]);
          }
          cx = x2;
          cy = y2;
        }
        break;
      }
      case 'q': {
        while (hasNum()) {
          const x1 = cx + nextNum();
          const y1 = cy + nextNum();
          const x2 = cx + nextNum();
          const y2 = cy + nextNum();
          for (let step = 1; step <= 4; step++) {
            const t = step / 4;
            const mt = 1 - t;
            current.push([mt * mt * cx + 2 * mt * t * x1 + t * t * x2, mt * mt * cy + 2 * mt * t * y1 + t * t * y2]);
          }
          cx = x2;
          cy = y2;
        }
        break;
      }
      case 'Z':
      case 'z': {
        cx = sx;
        cy = sy;
        if (current.length > 0) {
          rings.push(current);
          current = [];
        }
        break;
      }
      default: {
        if (hasNum()) nextNum();
        break;
      }
    }
  }
  if (current.length > 0) rings.push(current);
  return rings;
}

function getBBox(rings) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rings) {
    for (const [x, y] of r) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  const w = maxX - minX;
  const h = maxY - minY;
  return {
    minX,
    minY,
    maxX,
    maxY,
    w,
    h,
    area: Math.max(1, w * h),
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
  };
}

function clipPolygon(ring, insideFn, intersectFn) {
  const out = [];
  const n = ring.length;
  if (n === 0) return out;
  for (let i = 0; i < n; i++) {
    const cur = ring[i];
    const prev = ring[(i + n - 1) % n];
    const curIn = insideFn(cur);
    const prevIn = insideFn(prev);
    if (curIn) {
      if (!prevIn) out.push(intersectFn(prev, cur));
      out.push(cur);
    } else if (prevIn) {
      out.push(intersectFn(prev, cur));
    }
  }
  return out;
}

function clipRect(ring, minX, maxX, minY, maxY) {
  let poly = ring;
  poly = clipPolygon(poly, ([x]) => x >= minX, ([x1, y1], [x2, y2]) => [minX, y1 + ((minX - x1) / (x2 - x1)) * (y2 - y1)]);
  poly = clipPolygon(poly, ([x]) => x <= maxX, ([x1, y1], [x2, y2]) => [maxX, y1 + ((maxX - x1) / (x2 - x1)) * (y2 - y1)]);
  poly = clipPolygon(poly, ([, y]) => y >= minY, ([x1, y1], [x2, y2]) => [x1 + ((minY - y1) / (y2 - y1)) * (x2 - x1), minY]);
  poly = clipPolygon(poly, ([, y]) => y <= maxY, ([x1, y1], [x2, y2]) => [x1 + ((maxY - y1) / (y2 - y1)) * (x2 - x1), maxY]);
  return poly;
}

function ringToPath(ring, step = 2) {
  if (!ring || ring.length < 3) return '';
  const pts = [];
  for (let i = 0; i < ring.length; i++) {
    if (i === 0 || i === ring.length - 1 || i % step === 0) {
      const rx = Math.round(ring[i][0] * 10) / 10;
      const ry = Math.round(ring[i][1] * 10) / 10;
      pts.push(`${rx} ${ry}`);
    }
  }
  return `M${pts[0]}L${pts.slice(1).join('L')}Z`;
}

/**
 * Front anatomical side convention:
 * Athlete faces the viewer -> viewer's left (cx < 383) is athlete's RIGHT; viewer's right (cx > 383) is athlete's LEFT.
 */
function classifyFront(b, fill) {
  if (!/^#7[01]9/i.test(fill)) return null;
  if (b.w <= 12 && b.h <= 40) return null;

  const side = b.cx < MID_X ? 'right' : 'left';
  const distFromCenter = Math.abs(b.cx - MID_X);

  // Center lower abs pyramid
  if (distFromCenter <= 8 && b.cy >= 520 && b.cy <= 620) {
    return 'lower_abs';
  }

  // Neck & Upper Traps (y < 275)
  if (b.cy < 275) {
    if (distFromCenter > 58 && b.w >= 40) {
      return `traps_${side}`;
    }
    return 'neck';
  }

  // Arms (biceps & brachialis, forearms): outer x beyond torso
  if (distFromCenter > 105 && b.cy >= 340 && b.cy < 465) {
    return `biceps_${side}`;
  }
  if (distFromCenter > 145 && b.cy >= 465 && b.cy < 620) {
    return `forearm_${side}`;
  }

  // Shoulders (deltoids) vs Chest (pectorals)
  if (b.cy >= 275 && b.cy < 360) {
    if (distFromCenter > 90) return `shoulder_${side}`;
    return `chest_${side}`;
  }

  // Hip flexors / TFL (tall lateral pelvis-to-upper-thigh sweep extending past y=550)
  if (b.cy >= 505 && b.cy < 570 && b.maxY > 540) {
    return `hips_${side}`;
  }

  // Torso: Abs vs Obliques
  if (b.cy >= 360 && b.cy < 515) {
    if (distFromCenter < 42) return `abs_${side}`;
    return `obliques_${side}`;
  }

  // Thighs: Inner-thigh Adductors vs Quadriceps
  if (b.cy >= 570 && b.cy < 780) {
    if (distFromCenter < 45 && b.maxY < 745) {
      return `adductors_${side}`;
    }
    return `quads_${side}`;
  }

  // Knees
  if (b.cy >= 780 && b.cy < 940) {
    return `knee_${side}`;
  }

  // Shins
  if (b.cy >= 940) {
    return `shin_${side}`;
  }

  throw new Error(`Unclassified front polygon at cx=${b.cx}, cy=${b.cy}`);
}

/**
 * Rear anatomical side convention:
 * Athlete faces away from viewer -> viewer's left (cx < 383) is athlete's LEFT; viewer's right (cx > 383) is athlete's RIGHT.
 */
function classifyRear(b, fill) {
  if (!/^#7[01][89]/i.test(fill)) return null;
  if (b.w <= 10 && b.h <= 45) return null;

  const side = b.cx < MID_X ? 'left' : 'right';
  const distFromCenter = Math.abs(b.cx - MID_X);

  // Posterior neck
  if (b.cy < 215) {
    return 'neck';
  }

  // Trapezius
  if (b.cy >= 215 && b.cy < 340 && distFromCenter < 65) {
    return `traps_${side}`;
  }

  // Rear deltoids & rotator cuff (infraspinatus/teres)
  if (b.cy >= 250 && b.cy < 345 && distFromCenter >= 65) {
    return `rear_delt_${side}`;
  }

  // Triceps
  if (distFromCenter > 115 && b.cy >= 345 && b.cy < 480) {
    return `triceps_${side}`;
  }

  // Forearms
  if (distFromCenter > 145 && b.cy >= 480 && b.cy < 620) {
    return `forearm_${side}`;
  }

  // Lower back (erector spinae) vs Lats vs Posterior Obliques
  if (b.cy >= 380 && b.cy < 540) {
    if (distFromCenter < 32) return `lower_back_${side}`;
    if (b.cy > 495 && b.h < 100) return `obliques_${side}`;
    return `lats_${side}`;
  }

  // Glutes
  if (b.cy >= 540 && b.cy < 660) {
    return `glutes_${side}`;
  }

  // Rear Thigh: Lateral IT Band vs Hamstrings
  if (b.cy >= 660 && b.cy < 825) {
    if (distFromCenter > 85 && b.maxY < 810) {
      return `it_band_${side}`;
    }
    return `hamstrings_${side}`;
  }

  // Back of knee (popliteal)
  if (b.cy >= 825 && b.cy < 925) {
    return `knee_${side}`;
  }

  // Calves (gastrocnemius)
  if (b.cy >= 925 && b.cy < 1050) {
    return `calves_${side}`;
  }

  // Soleus & Achilles tendon / Heel
  if (b.cy >= 1050) {
    return `heel_${side}`;
  }

  throw new Error(`Unclassified rear polygon at cx=${b.cx}, cy=${b.cy}`);
}

const SPECS = [
  { key: 'male_front', file: 'male-front.svg', gender: 'male', view: 'front' },
  { key: 'male_back', file: 'male-rear.svg', gender: 'male', view: 'back' },
  { key: 'female_front', file: 'female-front.svg', gender: 'female', view: 'front' },
  { key: 'female_back', file: 'female-rear.svg', gender: 'female', view: 'back' },
];

function buildAll() {
  const models = {};

  for (const spec of SPECS) {
    const raw = fs.readFileSync(path.join(HEALTH_DIR, spec.file), 'utf8');
    const pathTags = [...raw.matchAll(/<path\s+([^>]+?)\/?>/g)].map((m) => {
      const attrs = m[1];
      const fill = (attrs.match(/fill="([^"]+)"/) || [])[1] || '';
      const d = (attrs.match(/d="([^"]+)"/) || [])[1] || '';
      return { fill, d };
    });

    const outerContour = compactPathD(pathTags[1].d);
    const innerBodyRaw = pathTags[2].d;
    const innerRings = parsePathRings(innerBodyRaw);
    const mainInnerRing = [...innerRings].sort((a, b) => b.length - a.length)[0];

    const innerBase = [compactPathD(innerBodyRaw)];
    const elements = [];
    const anchorAccum = {};

    const recordAnchor = (id, cx, cy, weight) => {
      if (!anchorAccum[id]) anchorAccum[id] = { wx: 0, wy: 0, w: 0 };
      anchorAccum[id].wx += cx * weight;
      anchorAccum[id].wy += cy * weight;
      anchorAccum[id].w += weight;
    };

    const isFront = spec.view === 'front';
    const viewerLeftSide = isFront ? 'right' : 'left';
    const viewerRightSide = isFront ? 'left' : 'right';

    // 1. Extremity hit & injury-highlight zones (rendered first, subtle/transparent when uninjured)
    if (isFront) {
      const headRaw = pathTags[pathTags.length - 1].d;
      const headBBox = getBBox(parsePathRings(headRaw));
      const headCompact = compactPathD(headRaw);
      innerBase.push(headCompact);
      elements.push({
        type: 'path',
        id: 'head',
        d: headCompact,
        cx: Math.round(headBBox.cx),
        cy: Math.round(headBBox.cy),
        extremity: true,
      });
      recordAnchor('head', headBBox.cx, headBBox.cy, headBBox.area);
    } else {
      const headPoly = clipRect(mainInnerRing, 290, 480, 25, 165);
      const headBBox = getBBox([headPoly]);
      elements.push({
        type: 'path',
        id: 'head',
        d: ringToPath(headPoly, 2),
        cx: Math.round(headBBox.cx),
        cy: Math.round(headBBox.cy),
        extremity: true,
      });
      recordAnchor('head', headBBox.cx, headBBox.cy, headBBox.area);
    }

    const handY = spec.gender === 'female' ? (isFront ? 616 : 624) : 626;
    const footY = isFront ? (spec.gender === 'female' ? 1118 : 1150) : 1188;

    const extremitySpecs = [
      { id: `hand_${viewerLeftSide}`, poly: clipRect(mainInnerRing, 80, 225, handY, 800) },
      { id: `hand_${viewerRightSide}`, poly: clipRect(mainInnerRing, 540, 690, handY, 800) },
      { id: `foot_${viewerLeftSide}`, poly: clipRect(mainInnerRing, 230, MID_X, footY, 1280) },
      { id: `foot_${viewerRightSide}`, poly: clipRect(mainInnerRing, MID_X, 535, footY, 1280) },
    ];

    for (const ext of extremitySpecs) {
      const bb = getBBox([ext.poly]);
      elements.push({
        type: 'path',
        id: ext.id,
        d: ringToPath(ext.poly, 2),
        cx: Math.round(bb.cx),
        cy: Math.round(bb.cy),
        extremity: true,
      });
      recordAnchor(ext.id, bb.cx, bb.cy, bb.area);
    }

    // 2. Anatomical muscle polygons
    const endIdx = isFront ? pathTags.length - 1 : pathTags.length;
    const counts = {};
    for (let idx = 3; idx < endIdx; idx++) {
      const { fill, d } = pathTags[idx];
      const bbox = getBBox(parsePathRings(d));
      const id = isFront ? classifyFront(bbox, fill) : classifyRear(bbox, fill);
      if (!id) continue;
      counts[id] = (counts[id] || 0) + 1;
      elements.push({
        type: 'path',
        id,
        d: compactPathD(d),
        cx: Math.round(bbox.cx),
        cy: Math.round(bbox.cy),
      });
      recordAnchor(id, bbox.cx, bbox.cy, bbox.area);
    }

    const partAnchors = {};
    for (const [id, acc] of Object.entries(anchorAccum)) {
      partAnchors[id] = {
        cx: Math.round(acc.wx / acc.w),
        cy: Math.round(acc.wy / acc.w),
      };
    }

    models[spec.key] = {
      outerContour,
      innerBase,
      elements,
      partAnchors,
    };

    console.log(
      `[build-body-models] ${spec.key}: ${elements.length} polygons (${Object.keys(partAnchors).length} distinct parts)`
    );
  }

  const header = `// Auto-generated by scripts/build-body-models.js from assets/images/health/{male,female}-{front,rear}.svg
// Do not edit by hand; re-run \`node scripts/build-body-models.js\` after updating SVGs.

export type BodyGender = 'male' | 'female';
export type BodySize = 'small' | 'medium' | 'large';
export type BodyView = 'front' | 'back';
export type BodyModelKey = 'male_front' | 'male_back' | 'female_front' | 'female_back';

export const BODY_VIEWBOX_WIDTH = ${VIEWBOX_WIDTH};
export const BODY_VIEWBOX_HEIGHT = ${VIEWBOX_HEIGHT};

export interface BodyEllipseElement {
  type: 'ellipse';
  id: string;
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  transform?: string;
  extremity?: boolean;
}

export interface BodyPathElement {
  type: 'path';
  id: string;
  d: string;
  cx: number;
  cy: number;
  transform?: string;
  /** True for silhouette extremity tap/injury zones (head, hands, feet) that remain unfilled glass when healthy. */
  extremity?: boolean;
}

export type BodyElement = BodyEllipseElement | BodyPathElement;

export interface BodyPartAnchor {
  cx: number;
  cy: number;
}

export interface BodyModelSpec {
  outerContour: string;
  innerBase: string[];
  elements: BodyPathElement[];
  partAnchors: Record<string, BodyPartAnchor>;
}

export const BODY_MODEL_SPECS: Record<BodyModelKey, BodyModelSpec> = ${JSON.stringify(models, null, 2)};

export function getBodyModelSpec(gender: BodyGender, view: BodyView): BodyModelSpec {
  const safeGender: BodyGender = gender === 'male' ? 'male' : 'female';
  const safeView: BodyView = view === 'back' ? 'back' : 'front';
  const key = \`\${safeGender}_\${safeView}\` as BodyModelKey;
  return BODY_MODEL_SPECS[key] || BODY_MODEL_SPECS[\`female_\${safeView}\` as BodyModelKey];
}

export function getBodyModel(
  gender: BodyGender,
  _size: BodySize,
  view: BodyView
): BodyElement[] {
  return getBodyModelSpec(gender, view).elements;
}
`;

  fs.writeFileSync(OUT_FILE, header, 'utf8');
  const sizeKb = (Buffer.byteLength(header, 'utf8') / 1024).toFixed(1);
  console.log(`[build-body-models] Wrote ${OUT_FILE} (${sizeKb} KB)`);
}

buildAll();
