// Geometry core: CAD entities -> drawable/measurable geometry, and in-place similarity transforms.
import * as A from '@node-projects/acad-ts';
import earcut from 'earcut';
export { A };
const { XY, XYZ } = A;
const PI = Math.PI, TAU = PI * 2;
export const FG = 0x01000000; // flag: "foreground" colour (ACI 7), drawn black or white to suit the background

// ---------- 2D affine [a,b,c,d,e,f]: x' = a x + c y + e ; y' = b x + d y + f
export const I = [1, 0, 0, 1, 0, 0];
export const mul = (m, n) => [m[0]*n[0]+m[2]*n[1], m[1]*n[0]+m[3]*n[1], m[0]*n[2]+m[2]*n[3], m[1]*n[2]+m[3]*n[3], m[0]*n[4]+m[2]*n[5]+m[4], m[1]*n[4]+m[3]*n[5]+m[5]];
export const ap = (m, x, y) => [m[0]*x+m[2]*y+m[4], m[1]*x+m[3]*y+m[5]];
export const inv = m => { const D = m[0]*m[3]-m[1]*m[2]; return [m[3]/D, -m[1]/D, -m[2]/D, m[0]/D, (m[2]*m[5]-m[3]*m[4])/D, (m[1]*m[4]-m[0]*m[5])/D]; };
export const translate = (x, y) => [1, 0, 0, 1, x, y];
export const about = (m, x, y) => mul(translate(x, y), mul(m, translate(-x, -y)));
export const rotation = (r, x = 0, y = 0) => about([Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0], x, y);
export const scaling = (s, x = 0, y = 0) => about([s, 0, 0, s, 0, 0], x, y);
export const mirror = (x1, y1, x2, y2) => { const t = 2 * Math.atan2(y2 - y1, x2 - x1), c = Math.cos(t), s = Math.sin(t); return about([c, s, s, -c, 0, 0], x1, y1); };

// OCS -> plan (arbitrary axis algorithm, z dropped)
function ocs(n, z = 0) {
  if (!n || (Math.abs(n.x) < 1e-9 && Math.abs(n.y) < 1e-9 && n.z > 0)) return null;
  const l = Math.hypot(n.x, n.y, n.z) || 1, N = [n.x/l, n.y/l, n.z/l];
  let ax = Math.abs(N[0]) < 1/64 && Math.abs(N[1]) < 1/64 ? [N[2], 0, -N[0]] : [-N[1], N[0], 0];
  const al = Math.hypot(...ax) || 1; ax = ax.map(v => v / al);
  const ay = [N[1]*ax[2]-N[2]*ax[1], N[2]*ax[0]-N[0]*ax[2]];
  return [ax[0], ax[1], ay[0], ay[1], N[0]*z, N[1]*z];
}
const withOcs = (m, n, z) => { const o = ocs(n, z); return o ? mul(m, o) : m; };

// ---------- colours
export function rgbOf(color) {
  if (color.isTrueColor) { const [r, g, b] = color.getRgb(); return (r << 16) | (g << 8) | b; }
  const i = color.index; if (i === 7 || i <= 0 || i > 255) return FG;
  const [r, g, b] = A.Color.getIndexRGB(i); return (r << 16) | (g << 8) | b;
}

// ---------- layers of a document, by index
export class LayerTable {
  constructor(doc) { this.list = []; this.byName = new Map(); if (doc) for (const l of doc.layers) this.add(l); }
  add(l) {
    const k = l.name.toLowerCase(); if (this.byName.has(k)) return this.byName.get(k);
    const L = { i: this.list.length, name: l.name, src: l, rgb: rgbOf(l.color), visible: l.isOn !== false && !(l.layerFlags & 1), n: 0 };
    this.list.push(L); this.byName.set(k, L); return L;
  }
  of(l) { return this.byName.get(l.name.toLowerCase()) || this.add(l); }
}

// ---------- geometry sink
class Sink {
  constructor(ox, oy) { this.ox = ox; this.oy = oy; this.s = []; this.c = []; this.l = []; this.k = []; this.t = []; this.tc = []; this.tl = []; this.x = []; this.p = []; this.dash = null; this.d = []; this.dc = []; this.dl = []; this.n = 0; this.missing = null; }
  // kind 1: a true straight segment (its ends and middle snap); 0: a chord of a curve; 2: hatch line (no snap)
  seg(x1, y1, x2, y2, col, lay, kind) {
    if (!(isFinite(x1) && isFinite(y1) && isFinite(x2) && isFinite(y2))) return;
    this.s.push(x1 - this.ox, y1 - this.oy, x2 - this.ox, y2 - this.oy); this.c.push(col); this.l.push(lay); this.k.push(kind);
  }
  tri(a, b, c, col, lay) { this.t.push(a[0]-this.ox, a[1]-this.oy, b[0]-this.ox, b[1]-this.oy, c[0]-this.ox, c[1]-this.oy); this.tc.push(col); this.tl.push(lay); }
  pt(x, y, kind) { this.p.push([x - this.ox, y - this.oy, kind]); }
}

const arcN = sw => Math.max(4, Math.ceil(Math.abs(sw) / TAU * 72));
export function bulgePts(x1, y1, x2, y2, b, out) { // points after (x1,y1) up to and including (x2,y2)
  if (Math.abs(b) < 1e-9) { out.push([x2, y2]); return; }
  const th = 4 * Math.atan(b), dx = x2 - x1, dy = y2 - y1, k = (1 / b - b) / 4;
  const cx = (x1 + x2) / 2 - dy * k, cy = (y1 + y2) / 2 + dx * k, r = Math.hypot(x1 - cx, y1 - cy), a0 = Math.atan2(y1 - cy, x1 - cx), n = arcN(th);
  for (let i = 1; i < n; i++) out.push([cx + r * Math.cos(a0 + th * i / n), cy + r * Math.sin(a0 + th * i / n)]);
  out.push([x2, y2]);
}
const clean = s => (s || '').replace(/%%[uUoOkK]/g, '').replace(/%%[dD]/g, '°').replace(/%%[pP]/g, '±').replace(/%%[cC]/g, 'Ø').replace(/%%(\d{3})/g, (_, n) => String.fromCharCode(+n)).replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));

let meas; // text measuring, for wrap and hit boxes
const mctx = () => meas ||= (typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(4, 4) : document.createElement('canvas')).getContext('2d');
export const FONT = 'Arial, "Noto Sans Arabic", "Segoe UI", sans-serif', EM = 1.38; // font size for a cap height of 1
export function textW(s) { const c = mctx(); c.font = `100px ${FONT}`; return c.measureText(s).width / 100 * EM; }

function mtextLines(e) {
  let raw; try { raw = e.getPlainTextLines(); } catch { raw = String(e.value).replace(/\\P/g, '\n').split('\n'); }
  raw = raw.map(clean); const w = e.rectangleWidth, h = e.height; if (!(w > 0) || !(h > 0)) return raw;
  const out = []; for (const l of raw) { if (textW(l) * h <= w * 1.08) { out.push(l); continue; } let cur = ''; for (const word of l.split(' ')) { const t = cur ? cur + ' ' + word : word; if (cur && textW(t) * h > w * 1.08) { out.push(cur); cur = word; } else cur = t; } out.push(cur); }
  return out;
}

// ctx: {lt: LayerTable, lay: layer record of the parent insert, col: parent colour, dep}
function look(e, ctx) {
  let L = ctx.lt.of(e.layer); if (ctx.lay && L.name === '0') L = ctx.lay;
  const c = e.color; const col = c.isByLayer ? L.rgb : c.isByBlock ? (ctx.col ?? FG) : rgbOf(c);
  return [col, L.i];
}
function poly(S, pts, m, col, lay, kindOf) { let q = ap(m, pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) { const r = ap(m, pts[i][0], pts[i][1]); S.seg(q[0], q[1], r[0], r[1], col, lay, typeof kindOf === 'number' ? kindOf : kindOf[i]); q = r; } }
function rings(S, rs, m, col, lay) { // even-odd-ish fill: outer rings with the holes nested in them
  const R = rs.filter(r => r.length > 2).map(r => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1]; return { r, a: Math.abs(a / 2) }; }).sort((x, y) => y.a - x.a);
  const inside = (p, r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > p[1]) !== (r[j][1] > p[1]) && p[0] < (r[j][0] - r[i][0]) * (p[1] - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };
  R.forEach((q, i) => { q.dep = 0; q.par = null; for (let j = 0; j < i; j++) if (inside(q.r[0], R[j].r)) { q.dep++; q.par = R[j]; } });
  for (const q of R) { if (q.dep % 2) continue; const holes = R.filter(h => h.par === q && h.dep % 2); const flat = [], hi = []; for (const [x, y] of q.r) flat.push(x - q.r[0][0], y - q.r[0][1]); for (const h of holes) { hi.push(flat.length / 2); for (const [x, y] of h.r) flat.push(x - q.r[0][0], y - q.r[0][1]); }
    const ix = earcut(flat, hi), P = k => ap(m, flat[2*k] + q.r[0][0], flat[2*k+1] + q.r[0][1]); for (let i = 0; i < ix.length; i += 3) S.tri(P(ix[i]), P(ix[i+1]), P(ix[i+2]), col, lay); }
}
function edgePts(ed) {
  const n = ed.constructor.name;
  if (ed instanceof A.HatchBoundaryPathPolyline) { const v = ed.vertices, out = v.length ? [[v[0].x, v[0].y]] : []; for (let i = 1; i < v.length; i++) bulgePts(v[i-1].x, v[i-1].y, v[i].x, v[i].y, v[i-1].z, out); if (v.length > 1) { const a = v[v.length-1]; bulgePts(a.x, a.y, v[0].x, v[0].y, a.z, out); } return out; }
  if (ed instanceof A.HatchBoundaryPathLine) return [[ed.start.x, ed.start.y], [ed.end.x, ed.end.y]];
  if (ed instanceof A.HatchBoundaryPathArc) { let a = ed.startAngle, b = ed.endAngle; if (b <= a) b += TAU; const s = ed.counterClockWise ? 1 : -1, N = arcN(b - a), o = []; for (let i = 0; i <= N; i++) { const t = s * (a + (b - a) * i / N); o.push([ed.center.x + ed.radius * Math.cos(t), ed.center.y + ed.radius * Math.sin(t)]); } return o; }
  try { return ed.polygonalVertexes(48).map(p => [p.x, p.y]); } catch { return []; }
}
function chain(path) { // edges -> one ring, flipping edges so that they join
  const out = []; for (const ed of path.edges) { let p = edgePts(ed); if (!p.length) continue; if (out.length) { const l = out[out.length-1], d = q => (q[0]-l[0])**2 + (q[1]-l[1])**2; if (d(p[p.length-1]) < d(p[0])) p = p.slice().reverse(); } out.push(...p); } return out;
}
function hatchLines(S, e, rs, m, col, lay) { // our own pattern filler: scan lines clipped by even-odd rings
  let budget = 6000; const segs = []; for (const r of rs) for (let i = 0, j = r.length - 1; i < r.length; j = i++) segs.push(r[j][0], r[j][1], r[i][0], r[i][1]);
  if (!segs.length) return; if (segs.length > 80000) return;
  for (const L of e.pattern.lines) {
    const dx = Math.cos(L.angle), dy = Math.sin(L.angle), nx = -dy, ny = dx, st = L.offset.x * nx + L.offset.y * ny; if (Math.abs(st) < 1e-9) continue;
    let lo = Infinity, hi = -Infinity; for (let i = 0; i < segs.length; i += 2) { const p = segs[i] * nx + segs[i+1] * ny; if (p < lo) lo = p; if (p > hi) hi = p; }
    const b0 = L.basePoint.x * nx + L.basePoint.y * ny; let k0 = Math.ceil(Math.min((lo - b0) / st, (hi - b0) / st)), k1 = Math.floor(Math.max((lo - b0) / st, (hi - b0) / st));
    if ((k1 - k0) > 3000) { S.dense = true; continue; }
    const dash = L.dashLengths || [], per = dash.reduce((a, v) => a + Math.abs(v), 0);
    for (let k = k0; k <= k1 && budget > 0; k++) {
      const bx = L.basePoint.x + L.offset.x * k, by = L.basePoint.y + L.offset.y * k, off = bx * nx + by * ny, hit = [];
      for (let i = 0; i < segs.length; i += 4) { const p = segs[i]*nx + segs[i+1]*ny - off, q = segs[i+2]*nx + segs[i+3]*ny - off; if ((p > 0) === (q > 0)) continue; const t = p / (p - q); hit.push((segs[i] + (segs[i+2]-segs[i]) * t - bx) * dx + (segs[i+1] + (segs[i+3]-segs[i+1]) * t - by) * dy); }
      hit.sort((a, b) => a - b);
      for (let h = 0; h + 1 < hit.length; h += 2) {
        const emit = (a, b) => { if (budget-- <= 0) return; const p = ap(m, bx + dx * a, by + dy * a), q = ap(m, bx + dx * b, by + dy * b); S.seg(p[0], p[1], q[0], q[1], col, lay, 2); };
        const a = hit[h], b = hit[h+1]; if (!(per > 1e-9) || (b - a) / per > 400) { emit(a, b); continue; }
        let t = Math.floor(a / per) * per; while (t < b && budget > 0) for (const v of dash) { const u = t + Math.abs(v); if (v >= 0) { const s0 = Math.max(a, t), s1 = Math.min(b, v === 0 ? t + per * 0.02 : u); if (s1 > s0) emit(s0, s1); } t = u; }
      }
    }
  }
}
function pushText(S, m, x, y, rot, h, wf, str, ha, va, col, lay, ow) { // ha 0 left 1 centre 2 right; va 0 base 1 bottom 2 middle 3 top
  if (!str || !str.trim() || !(h > 0)) return;
  const o = ap(m, x, y), c = Math.cos(rot), s = Math.sin(rot);
  const ux = m[0]*c + m[2]*s, uy = m[1]*c + m[3]*s, vx = -m[0]*s + m[2]*c, vy = -m[1]*s + m[3]*c;
  const w = textW(str) * h * wf;
  S.x.push({ x: o[0]-S.ox, y: o[1]-S.oy, ux, uy, vx, vy, h, wf: ow ? ow / (w || 1) * wf : wf, s: str, ha, va, col, lay, w: ow || w });
}
function wide(S, pts, ws, m, col, lay) { for (let i = 1; i < pts.length; i++) { const [a, b] = [pts[i-1], pts[i]], dx = b[0]-a[0], dy = b[1]-a[1], l = Math.hypot(dx, dy); if (!l) continue; const nx = -dy/l/2, ny = dx/l/2, w0 = ws[i][0], w1 = ws[i][1]; const p = ap(m, a[0]+nx*w0, a[1]+ny*w0), q = ap(m, b[0]+nx*w1, b[1]+ny*w1), r = ap(m, b[0]-nx*w1, b[1]-ny*w1), s = ap(m, a[0]-nx*w0, a[1]-ny*w0); S.tri(p, q, r, col, lay); S.tri(p, r, s, col, lay); } }

function plineDraw(S, V, closed, m, col, lay, cw = 0) { // V: [x,y,bulge,w0,w1]
  if (!V.length) return; const pts = [[V[0][0], V[0][1]]], kind = [1], ws = [[0, 0]]; let w = cw > 0; const n = V.length, end = closed ? n : n - 1;
  for (let i = 0; i < end; i++) { const a = V[i], b = V[(i+1) % n], k = pts.length; bulgePts(a[0], a[1], b[0], b[1], a[2], pts); const c = pts.length - k; for (let j = 0; j < c; j++) { kind.push(Math.abs(a[2]) < 1e-9 ? 1 : 0); const w0 = a[3] || cw, w1 = a[4] || cw; if (w0 || w1) w = true; ws.push([w0 + (w1-w0)*j/c, w0 + (w1-w0)*(j+1)/c]); }
    if (Math.abs(a[2]) >= 1e-9) { const p = ap(m, a[0], a[1]), q = ap(m, b[0], b[1]); S.pt(p[0], p[1], 'e'); S.pt(q[0], q[1], 'e'); const c4 = (1/a[2]-a[2])/4, cc = ap(m, (a[0]+b[0])/2 - (b[1]-a[1])*c4, (a[1]+b[1])/2 + (b[0]-a[0])*c4); S.pt(cc[0], cc[1], 'c'); } }
  if (w) wide(S, pts, ws, m, col, lay); poly(S, pts, m, col, lay, kind);
}
const vx = v => { const p = v.location; return [p.x, p.y, v.bulge || 0, v.startWidth || 0, v.endWidth || 0]; };

function arcDraw(S, cx, cy, r, a0, sw, m, col, lay, full) {
  const N = arcN(sw), pts = []; for (let i = 0; i <= N; i++) pts.push([cx + r * Math.cos(a0 + sw*i/N), cy + r * Math.sin(a0 + sw*i/N)]);
  poly(S, pts, m, col, lay, 0); const c = ap(m, cx, cy); S.pt(c[0], c[1], 'c');
  if (full) for (let q = 0; q < 4; q++) { const p = ap(m, cx + r*Math.cos(q*PI/2), cy + r*Math.sin(q*PI/2)); S.pt(p[0], p[1], 'q'); }
  else for (const t of [0, .5, 1]) { const p = ap(m, cx + r*Math.cos(a0+sw*t), cy + r*Math.sin(a0+sw*t)); S.pt(p[0], p[1], t === .5 ? 'm' : 'e'); }
}
const norm = (a, b) => { let s = (b - a) % TAU; if (s <= 1e-9) s += TAU; return s; };

export function draw(e, m, S, ctx) {
  if (e.isInvisible || S.n > 400000) return; const [col, lay] = look(e, ctx); const z = 0;
  const s0 = S.s.length;
  if (e instanceof A.Insert) {
    const isT = A.TableEntity && e instanceof A.TableEntity, B = e.block; if (!B || ctx.dep > 12) return;
    const o = withOcs(m, e.normal, e.insertPoint.z), bp = B.blockEntity?.basePoint || { x: 0, y: 0 };
    const c2 = { lt: ctx.lt, lay: ctx.lt.list[lay], col, dep: ctx.dep + 1 }, r = e.rotation || 0, cs = Math.cos(r), sn = Math.sin(r);
    const nc = Math.max(1, e.columnCount || 1), nr = Math.max(1, e.rowCount || 1), sx = e.xScale || 1, sy = e.yScale || 1;
    for (let i = 0; i < nc; i++) for (let j = 0; j < nr; j++) { const dx = i * (e.columnSpacing || 0), dy = j * (e.rowSpacing || 0);
      const M = mul(o, mul([cs, sn, -sn, cs, e.insertPoint.x + dx*cs - dy*sn, e.insertPoint.y + dx*sn + dy*cs], mul([sx, 0, 0, sy, 0, 0], translate(-bp.x, -bp.y))));
      for (const c of B.entities) if (!(c instanceof A.AttributeDefinition)) draw(c, M, S, c2); }
    if (!ctx.dep) { const p = ap(o, e.insertPoint.x, e.insertPoint.y); S.pt(p[0], p[1], 'i'); }
    if (!isT) for (const a of e.attributes) if (!(a.flags & 1)) draw(a, m, S, c2);
    return;
  }
  if (e instanceof A.Line) { const p = ap(m, e.startPoint.x, e.startPoint.y), q = ap(m, e.endPoint.x, e.endPoint.y); S.seg(p[0], p[1], q[0], q[1], col, lay, 1); }
  else if (e instanceof A.LwPolyline) plineDraw(S, e.vertices.map(vx), e.isClosed, withOcs(m, e.normal, e.elevation), col, lay, e.constantWidth);
  else if (e instanceof A.Arc) { const a = e.startAngle; arcDraw(S, e.center.x, e.center.y, e.radius, a, norm(a, e.endAngle), withOcs(m, e.normal, e.center.z), col, lay); }
  else if (e instanceof A.Circle) arcDraw(S, e.center.x, e.center.y, e.radius, 0, TAU, withOcs(m, e.normal, e.center.z), col, lay, true);
  else if (e instanceof A.AttributeDefinition) { pushText(S, withOcs(m, e.normal), e.insertPoint.x, e.insertPoint.y, e.rotation, e.height, e.widthFactor || 1, e.tag, 0, 0, col, lay); }
  else if (e instanceof A.TextEntity) {
    const H = e.horizontalAlignment, V = e.verticalAlignment, M = withOcs(m, e.normal, e.insertPoint.z), t = clean(e.value); let p = e.insertPoint, ha = 0, va = 0, w;
    if (H === 3 || H === 5) { const q = e.alignmentPoint; w = Math.hypot(q.x - p.x, q.y - p.y) || undefined; }
    else if (H || V) { p = e.alignmentPoint; ha = H === 4 ? 1 : H; va = H === 4 ? 2 : V; }
    pushText(S, M, p.x, p.y, e.rotation, e.height, e.widthFactor || 1, t, ha, va, col, lay, w);
  }
  else if (e instanceof A.MText) {
    const ls = mtextLines(e), at = (e.attachmentPoint || 1) - 1, ha = at % 3, vr = Math.floor(at / 3), h = e.height, step = h * 5 / 3 * (e.lineSpacing || 1), tot = h + step * (ls.length - 1);
    const d = e.alignmentPoint, r = d && (d.x || d.y) ? Math.atan2(d.y, d.x) : 0, up = vr === 0 ? 0 : vr === 1 ? tot / 2 : tot, sn = Math.sin(r), cs = Math.cos(r), f = e.normal?.z < 0 ? -1 : 1;
    ls.forEach((l, i) => { const dy = up - h - i * step; pushText(S, m, e.insertPoint.x - sn*dy*f, e.insertPoint.y + cs*dy*f, r, h, 1, l, ha, 0, col, lay); });
  }
  else if (e instanceof A.Dimension) { const B = e.block; if (B && B.entities.count) { const c2 = { lt: ctx.lt, lay: ctx.lt.list[lay], col, dep: ctx.dep + 1 }; for (const c of B.entities) if (!(c instanceof A.Point)) draw(c, m, S, c2); } else if (e.firstPoint && e.secondPoint) { const p = ap(m, e.firstPoint.x, e.firstPoint.y), q = ap(m, e.secondPoint.x, e.secondPoint.y); S.seg(p[0], p[1], q[0], q[1], col, lay, 1); } }
  else if (e instanceof A.Hatch) {
    const M = withOcs(m, e.normal, e.elevation), rs = e.paths.map(chain).filter(r => r.length > 2);
    if (e.isSolid || !e.pattern?.lines?.length) rings(S, rs, M, col, lay); else hatchLines(S, e, rs, M, col, lay);
    S.rings = rs.map(r => r.map(p => { const q = ap(M, p[0], p[1]); return [q[0]-S.ox, q[1]-S.oy]; }));
  }
  else if (e instanceof A.Polyline2D || e instanceof A.Polyline3D) { const vs = [...e.vertices].filter(v => v.location && !((v.flags || 0) & 16)); plineDraw(S, vs.map(vx), e.isClosed, e instanceof A.Polyline2D ? withOcs(m, e.normal, e.elevation) : m, col, lay); }
  else if (e instanceof A.PolyfaceMesh || e instanceof A.PolygonMesh || e instanceof A.Mesh) {
    try { const vs = [...e.vertices]; if (e.faces) for (const f of e.faces) { const ix = (Array.isArray(f) ? f : [f.index1, f.index2, f.index3, f.index4].filter(v => v).map(v => Math.abs(v) - 1)); const P = ix.map(i => vs[i]?.location || vs[i]).filter(Boolean); if (P.length > 1) poly(S, [...P, P[0]].map(p => [p.x, p.y]), m, col, lay, 1); } else { const N = e.nVertexCount || e.nSmoothSurfaceDensity || 0; poly(S, vs.map(v => [v.location.x, v.location.y]), m, col, lay, 1); } } catch { S.missing = e.constructor.name; }
  }
  else if (e instanceof A.Ellipse) { const a = e.majorAxisEndPoint, r = e.radiusRatio, f = e.normal?.z < 0 ? -1 : 1, mx = -a.y * r * f, my = a.x * r * f; let t0 = e.startParameter, sw = norm(t0, e.endParameter); const N = arcN(sw), P = []; for (let i = 0; i <= N; i++) { const t = t0 + sw*i/N, c = Math.cos(t), s = Math.sin(t); P.push([e.center.x + a.x*c + mx*s, e.center.y + a.y*c + my*s]); } poly(S, P, m, col, lay, 0); const c = ap(m, e.center.x, e.center.y); S.pt(c[0], c[1], 'c'); }
  else if (e instanceof A.Spline) { let P = null; try { if (e.controlPoints.length) P = e.polygonalVertexes(Math.min(200, Math.max(24, e.controlPoints.length * 8))); } catch {} if (!P?.length) P = e.fitPoints.length ? e.fitPoints : e.controlPoints; if (P.length > 1) { poly(S, P.map(p => [p.x, p.y]), m, col, lay, 0); for (const q of [P[0], P[P.length-1]]) { const r = ap(m, q.x, q.y); S.pt(r[0], r[1], 'e'); } } }
  else if (e instanceof A.Solid) { const M = withOcs(m, e.normal, e.firstCorner.z), P = [e.firstCorner, e.secondCorner, e.fourthCorner, e.thirdCorner].map(p => ap(M, p.x, p.y)); S.tri(P[0], P[1], P[2], col, lay); S.tri(P[0], P[2], P[3], col, lay); }
  else if (e instanceof A.Face3D) { const P = [e.firstCorner, e.secondCorner, e.thirdCorner, e.fourthCorner]; poly(S, [...P, P[0]].map(p => [p.x, p.y]), m, col, lay, 1); }
  else if (e instanceof A.Point) { const p = ap(m, e.location.x, e.location.y); S.pt(p[0], p[1], 'e'); if (!ctx.dep) S.seg(p[0], p[1], p[0] + 1e-6, p[1], col, lay, 2); }
  else if (e instanceof A.Leader) { if (e.vertices.length > 1) { poly(S, e.vertices.map(p => [p.x, p.y]), m, col, lay, 1); if (e.arrowHeadEnabled) arrow(S, e.vertices[0], e.vertices[1], (e.style?.arrowSize || 1) * (e.style?.scaleFactor || 1), m, col, lay); } }
  else if (e instanceof A.MultiLeader) {
    const d = e.contextData; if (!d) return; const cc = c => c.isByLayer ? ctx.lt.list[lay].rgb : c.isByBlock ? col : rgbOf(c), lc = cc(e.lineColor);
    for (const r of d.leaderRoots) for (const l of r.lines) { const P = [...l.points, r.connectionPoint].map(p => [p.x, p.y]); if (P.length > 1) { poly(S, P, m, lc, lay, 1); arrow(S, { x: P[0][0], y: P[0][1] }, { x: P[1][0], y: P[1][1] }, d.arrowheadSize || 0, m, lc, lay); } }
    if (d.hasTextContents && d.textLabel) { const t = new A.MText(d.textLabel); t.height = d.textHeight || 1; t.insertPoint = d.textLocation; t.rectangleWidth = d.boundaryWidth > 0 ? d.boundaryWidth : 0; t.attachmentPoint = [1, 2, 3][(d.textAttachmentPoint || 1) - 1] || 1; t.alignmentPoint = d.direction; t.layer = e.layer; t.color = d.textColor.isByBlock ? e.color : d.textColor; draw(t, m, S, ctx); }
  }
  else if (e instanceof A.XLine || e instanceof A.Ray) { const p = e.firstPoint || e.startPoint, d = e.direction, L = 1e5; const a = e instanceof A.Ray ? 0 : -L, q = ap(m, p.x + d.x*a, p.y + d.y*a), r = ap(m, p.x + d.x*L, p.y + d.y*L); S.seg(q[0], q[1], r[0], r[1], col, lay, 1); S.inf = true; }
  else if (e instanceof A.CadWipeoutBase) { if (e instanceof A.RasterImage) S.missing = 'صورة'; if (e instanceof A.RasterImage) { const p = e.insertPoint, u = e.uVector, v = e.vVector, w = e.size.x, h = e.size.y; poly(S, [[0,0],[w,0],[w,h],[0,h],[0,0]].map(([i, j]) => [p.x + u.x*i + v.x*j, p.y + u.y*i + v.y*j]), m, col, lay, 1); } }
  else if (e instanceof A.MLine) { try { for (const v of e.vertices) S.pt(...ap(m, v.position.x, v.position.y), 'e'); const n = e.vertices[0]?.segments.length || 0; for (let k = 0; k < n; k++) { const P = e.vertices.map(v => { const q = v.segments[k].parameters[0] || 0; return [v.position.x + v.miter.x*q, v.position.y + v.miter.y*q]; }); if (e.flags & 2) P.push(P[0]); poly(S, P, m, col, lay, 1); } } catch { S.missing = 'MLine'; } }
  else if (e instanceof A.Tolerance || e instanceof A.Viewport) { if (e instanceof A.Tolerance) S.missing = 'Tolerance'; }
  else S.missing = e.constructor.name;
  if (S.s.length > s0 && !(e instanceof A.Hatch) && !(e instanceof A.MultiLeader)) dashes(e, S, s0, m, ctx);
  S.n = S.s.length / 4;
}
function arrow(S, a, b, sz, m, col, lay) { const l = Math.hypot(b.x-a.x, b.y-a.y); if (!l || !sz) return; const ux = (b.x-a.x)/l*sz, uy = (b.y-a.y)/l*sz; S.tri(ap(m, a.x, a.y), ap(m, a.x+ux-uy/6, a.y+uy+ux/6), ap(m, a.x+ux+uy/6, a.y+uy-ux/6), col, lay); }

function dashes(e, S, s0, m, ctx) { // replaces the drawn (not the measured) segments by dashes
  let lt = e.lineType; if (!lt) return; const n = lt.name.toLowerCase(); if (n === 'bylayer') lt = e.layer.lineType; else if (n === 'byblock') return;
  const sg = lt?.segments; if (!sg?.length) return; const k = (ctx.lts || 1) * (e.lineTypeScale || 1) * Math.sqrt(Math.abs(m[0]*m[3]-m[1]*m[2])) , pat = sg.map(s => s.length * k), per = pat.reduce((a, v) => a + Math.abs(v), 0); if (!(per > 0)) return;
  let len = 0; for (let i = s0; i < S.s.length; i += 4) len += Math.hypot(S.s[i+2]-S.s[i], S.s[i+3]-S.s[i+1]); if (len / per > 600 || len < per * .5) return;
  let idx = 0, left = Math.abs(pat[0]); S.hide ||= new Set();
  for (let i = s0; i < S.s.length; i += 4) { S.hide.add(i / 4); const x1 = S.s[i], y1 = S.s[i+1], dx = S.s[i+2]-x1, dy = S.s[i+3]-y1, L = Math.hypot(dx, dy); let t = 0; if (!L) continue;
    while (t < L - 1e-12) { const st = Math.min(left, L - t); if (pat[idx] >= 0) { const w = pat[idx] === 0 ? per * .01 : st, a = t / L, b = Math.min(1, (t + w) / L); S.d.push(x1+dx*a, y1+dy*a, x1+dx*b, y1+dy*b); S.dc.push(S.c[i/4]); S.dl.push(S.l[i/4]); } t += st; left -= st; if (left <= 1e-12) { idx = (idx + 1) % pat.length; left = Math.abs(pat[idx]); if (left === 0) { if (pat[idx] === 0) { const a = Math.min(1, t / L), b = Math.min(1, (t + per*.01) / L); S.d.push(x1+dx*a, y1+dy*a, x1+dx*b, y1+dy*b); S.dc.push(S.c[i/4]); S.dl.push(S.l[i/4]); } idx = (idx + 1) % pat.length; left = Math.abs(pat[idx]); if (!left) return; } } } }
}

// ---------- one record per top-level entity
export function record(e, ox, oy, ctx) {
  const S = new Sink(ox, oy); try { draw(e, I, S, { lt: ctx.lt, lts: ctx.lts, dep: 0 }); } catch (err) { S.missing = e.constructor.name; console.warn(e.constructor.name, err); }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; const g = (x, y) => { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; };
  if (!S.inf) for (let i = 0; i < S.s.length; i += 2) g(S.s[i], S.s[i+1]); else for (const p of S.p) g(p[0], p[1]);
  for (let i = 0; i < S.t.length; i += 2) g(S.t[i], S.t[i+1]);
  for (const t of S.x) for (const [a, b] of tbox(t)) g(a, b);
  if (S.rings) for (const r of S.rings) for (const p of r) g(p[0], p[1]);
  if (x0 === Infinity) for (const p of S.p) g(p[0], p[1]);
  return { e, seg: new Float64Array(S.s), col: new Uint32Array(S.c), lay: new Uint16Array(S.l), kind: new Uint8Array(S.k), tri: new Float32Array(S.t), tcol: S.tc, tlay: S.tl, text: S.x, pts: S.p, hide: S.hide, dash: S.d.length ? { s: S.d, c: S.dc, l: S.dl } : null, rings: S.rings, bb: [x0, y0, x1, y1], inf: S.inf, missing: S.missing, L: ctx.lt.of(e.layer).i };
}
export function tbox(t) { const x0 = t.ha === 0 ? 0 : t.ha === 1 ? -t.w/2 : -t.w, y0 = t.va < 2 ? -t.h*.2 : t.va === 2 ? -t.h*.6 : -t.h*1.1, h = t.h*1.3; return [[x0, y0], [x0+t.w, y0], [x0+t.w, y0+h], [x0, y0+h]].map(([a, b]) => [t.x + t.ux*a + t.vx*b, t.y + t.uy*a + t.vy*b]); }

// ---------- in-place transform by a similarity (rotation, uniform scale, optional mirror, translation)
const p3 = (m, p) => { const q = ap(m, p.x, p.y); return new XYZ(q[0], q[1], p.z); };
const v3 = (m, p) => new XYZ(m[0]*p.x + m[2]*p.y, m[1]*p.x + m[3]*p.y, p.z);
const p2 = (m, p) => { const q = ap(m, p.x, p.y); return new XY(q[0], q[1]); };
const v2 = (m, p) => new XY(m[0]*p.x + m[2]*p.y, m[1]*p.x + m[3]*p.y);
const FLIP = [-1, 0, 0, 1, 0, 0];
const flat = n => !n || (Math.abs(n.x) < 1e-6 && Math.abs(n.y) < 1e-6);
export function canTransform(e, m) {
  const det = m[0]*m[3]-m[1]*m[2], rigid = Math.abs(Math.abs(det) - 1) < 1e-9, pure = rigid && Math.abs(m[0]-1) < 1e-12 && Math.abs(m[1]) < 1e-12 && det > 0;
  if (!flat(e.normal)) return pure ? !(e instanceof A.Hatch) : false;
  if (e instanceof A.TableEntity || e instanceof A.MultiLeader || e instanceof A.MLine) return pure;
  if (e instanceof A.Dimension) return rigid && (det > 0);
  if (e instanceof A.Insert) return true;
  return [A.Line, A.Circle, A.LwPolyline, A.Polyline2D, A.Polyline3D, A.TextEntity, A.MText, A.Ellipse, A.Spline, A.Hatch, A.Solid, A.Face3D, A.Point, A.Leader, A.XLine, A.Ray, A.CadWipeoutBase].some(C => e instanceof C);
}
function textBoxMid(e) { const S = new Sink(0, 0), lt = new LayerTable(null); draw(e, I, S, { lt, dep: 0 }); let x0 = 1/0, y0 = 1/0, x1 = -1/0, y1 = -1/0; for (const t of S.x) for (const [a, b] of tbox(t)) { x0 = Math.min(x0, a); x1 = Math.max(x1, a); y0 = Math.min(y0, b); y1 = Math.max(y1, b); } return S.x.length ? [(x0+x1)/2, (y0+y1)/2] : null; }
export function transform(e, m) {
  const det = m[0]*m[3]-m[1]*m[2], s = Math.sqrt(Math.abs(det)), refl = det < 0;
  if (!flat(e.normal)) { // tilted plane: translation only, applied in its own axes
    const n = e.normal, l = Math.hypot(n.x, n.y, n.z), N = [n.x/l, n.y/l, n.z/l]; let ax = Math.abs(N[0]) < 1/64 && Math.abs(N[1]) < 1/64 ? [N[2], 0, -N[0]] : [-N[1], N[0], 0]; const al = Math.hypot(...ax); ax = ax.map(v => v/al); const ay = [N[1]*ax[2]-N[2]*ax[1], N[2]*ax[0]-N[0]*ax[2]]; const w = (e instanceof A.Line || e instanceof A.MText || e instanceof A.Ellipse || e instanceof A.Spline || e instanceof A.Leader || e instanceof A.Point);
    if (!w) m = translate(m[4]*ax[0] + m[5]*ax[1], m[4]*ay[0] + m[5]*ay[1]); }
  const back = flat(e.normal) && e.normal && e.normal.z < 0, o = back ? mul(FLIP, mul(m, FLIP)) : m, rot = Math.atan2(o[1], o[0]);
  if (e instanceof A.Insert) {
    const isT = e instanceof A.TableEntity; e.insertPoint = p3(o, e.insertPoint); if (isT) return;
    e.rotation = refl ? rot - e.rotation : e.rotation + rot; e.xScale *= s; e.yScale *= refl ? -s : s; e.zScale *= s; e.columnSpacing *= s; e.rowSpacing *= refl ? -s : s; for (const a of e.attributes) transform(a, m);
  } else if (e instanceof A.Line) { e.startPoint = p3(m, e.startPoint); e.endPoint = p3(m, e.endPoint); }
  else if (e instanceof A.Circle) { e.center = p3(o, e.center); e.radius *= s; if (e instanceof A.Arc) { const a = e.startAngle, b = e.endAngle; if (refl) { e.startAngle = pos(rot - b); e.endAngle = pos(rot - a); } else { e.startAngle = pos(a + rot); e.endAngle = pos(b + rot); } } }
  else if (e instanceof A.LwPolyline) { for (const v of e.vertices) { v.location = p2(o, v.location); if (refl) v.bulge = -v.bulge; v.startWidth *= s; v.endWidth *= s; } e.constantWidth *= s; }
  else if (e instanceof A.Polyline2D || e instanceof A.Polyline3D) { const M = e instanceof A.Polyline2D ? o : m; for (const v of e.vertices) { v.location = p3(M, v.location); if (refl) v.bulge = -v.bulge; v.startWidth *= s; v.endWidth *= s; } }
  else if (e instanceof A.TextEntity || e instanceof A.MText) {
    const M = e instanceof A.MText; if (refl) { // keep the text readable: mirror its middle, not its letters
      const c = textBoxMid(e); if (!c) return; let d = M ? Math.atan2(e.alignmentPoint.y, e.alignmentPoint.x) : back ? PI - e.rotation : e.rotation; let nd = Math.atan2(m[1], m[0]) - d; if (Math.cos(nd) < -1e-6 || (Math.abs(Math.cos(nd)) <= 1e-6 && Math.sin(nd) < 0)) nd += PI; const t = ap(m, c[0], c[1]); const q = mul(translate(t[0], t[1]), mul(rotation(nd - d), mul(scaling(s), translate(-c[0], -c[1])))); return transform(e, q); }
    e.insertPoint = p3(M ? m : o, e.insertPoint); e.height *= s; if (M) { e.alignmentPoint = v3(rotation(Math.atan2(m[1], m[0])), e.alignmentPoint); e.rectangleWidth *= s; e.rectangleHeight *= s; } else { if (e.horizontalAlignment || e.verticalAlignment) e.alignmentPoint = p3(o, e.alignmentPoint); e.rotation += rot; if (e.mText) transform(e.mText, m); }
  } else if (e instanceof A.Ellipse) { e.center = p3(m, e.center); e.majorAxisEndPoint = v3(m, e.majorAxisEndPoint); if (refl) { const a = e.startParameter, b = e.endParameter; if (!e.isFullEllipse) { e.startParameter = pos(-b); e.endParameter = pos(-a); } } }
  else if (e instanceof A.Spline) { e.controlPoints = e.controlPoints.map(p => p3(m, p)); e.fitPoints = e.fitPoints.map(p => p3(m, p)); e.startTangent = v3(m, e.startTangent); e.endTangent = v3(m, e.endTangent); }
  else if (e instanceof A.Hatch) hatchXf(e, o, s, refl, rot);
  else if (e instanceof A.Solid || e instanceof A.Face3D) { const M = e instanceof A.Solid ? o : m; for (const k of ['firstCorner', 'secondCorner', 'thirdCorner', 'fourthCorner']) e[k] = p3(M, e[k]); }
  else if (e instanceof A.Point) e.location = p3(m, e.location);
  else if (e instanceof A.Leader) { e.vertices = e.vertices.map(p => p3(m, p)); e.horizontalDirection = v3(rotation(Math.atan2(m[1], m[0])), e.horizontalDirection); }
  else if (e instanceof A.XLine || e instanceof A.Ray) { const k = e instanceof A.Ray ? 'startPoint' : 'firstPoint'; e[k] = p3(m, e[k]); e.direction = v3(rotation(Math.atan2(m[1], m[0])), e.direction); }
  else if (e instanceof A.CadWipeoutBase) { e.insertPoint = p3(m, e.insertPoint); e.uVector = v3(m, e.uVector); e.vVector = v3(m, e.vVector); }
  else if (e instanceof A.MLine) { e.startPoint = p3(m, e.startPoint); for (const v of e.vertices) v.position = p3(m, v.position); }
  else if (e instanceof A.MultiLeader) { const d = e.contextData; for (const k of ['basePoint', 'contentBasePoint', 'textLocation', 'blockContentLocation']) if (d[k]) d[k] = p3(m, d[k]); for (const r of d.leaderRoots) { r.connectionPoint = p3(m, r.connectionPoint); for (const l of r.lines) l.points = l.points.map(p => p3(m, p)); } }
  else if (e instanceof A.Dimension) {
    for (const k of ['definitionPoint', 'firstPoint', 'secondPoint', 'angleVertex', 'dimensionArc', 'featureLocation', 'leaderEndpoint', 'center', 'leaderPoint1', 'leaderPoint2']) { const d = Object.getOwnPropertyDescriptor(e, k); if (d && e[k] && typeof e[k].x === 'number') e[k] = p3(m, e[k]); }
    e.textMiddlePoint = p3(o, e.textMiddlePoint); if ('rotation' in e) e.rotation += rot; if (e.block) for (const c of e.block.entities) if (canTransform(c, m)) transform(c, m);
  }
}
const pos = a => ((a % TAU) + TAU) % TAU;
function hatchXf(e, o, s, refl, rot) {
  e.isAssociative = false; for (const p of e.paths) { p.entities = []; for (const d of p.edges) {
    if (d instanceof A.HatchBoundaryPathPolyline) d.vertices = d.vertices.map(v => { const q = ap(o, v.x, v.y); return new XYZ(q[0], q[1], refl ? -v.z : v.z); });
    else if (d instanceof A.HatchBoundaryPathLine) { d.start = p2(o, d.start); d.end = p2(o, d.end); }
    else if (d instanceof A.HatchBoundaryPathArc) { d.center = p2(o, d.center); d.radius *= s; const cc = d.counterClockWise ? 1 : -1; let a = cc * d.startAngle, b = cc * d.endAngle; /* true angles */ if (refl) { a = rot - a; b = rot - b; d.counterClockWise = !d.counterClockWise; } else { a += rot; b += rot; } const c2 = d.counterClockWise ? 1 : -1, full = Math.abs(Math.abs(d.endAngle - d.startAngle) - TAU) < 1e-6; d.startAngle = pos(c2 * a); d.endAngle = full ? d.startAngle + TAU : pos(c2 * b); }
    else if (d instanceof A.HatchBoundaryPathEllipse) { d.center = p2(o, d.center); d.majorAxisEndPoint = v2(o, d.majorAxisEndPoint); if (refl) d.counterClockWise = !d.counterClockWise; }
    else if (d instanceof A.HatchBoundaryPathSpline) { d.controlPoints = d.controlPoints.map(p => p3(o, p)); d.fitPoints = d.fitPoints.map(p => p2(o, p)); d.startTangent = v2(o, d.startTangent); d.endTangent = v2(o, d.endTangent); }
  } }
  for (const l of e.pattern?.lines || []) { l.basePoint = p2(o, l.basePoint); l.offset = v2(o, l.offset); l.angle = refl ? rot - l.angle : l.angle + rot; l.dashLengths = l.dashLengths.map(v => v * s); }
  if ('_patternAngle' in e) { e._patternAngle = refl ? rot - e._patternAngle : e._patternAngle + rot; e._patternScale *= s; }
  e.seedPoints = e.seedPoints.map(p => p2(o, p));
}

// ---------- properties used for measuring
export function info(e, rec) {
  const r = {}; const sl = () => { let t = 0; const s = rec.seg; for (let i = 0; i < s.length; i += 4) t += Math.hypot(s[i+2]-s[i], s[i+3]-s[i+1]); return t; };
  if (e instanceof A.Line) { r.len = Math.hypot(e.endPoint.x-e.startPoint.x, e.endPoint.y-e.startPoint.y); r.ang = pos(Math.atan2(e.endPoint.y-e.startPoint.y, e.endPoint.x-e.startPoint.x)); }
  else if (e instanceof A.Arc) { const sw = norm(e.startAngle, e.endAngle); r.rad = e.radius; r.len = e.radius * sw; r.sweep = sw; }
  else if (e instanceof A.Circle) { r.rad = e.radius; r.len = TAU * e.radius; r.area = PI * e.radius ** 2; }
  else if (e instanceof A.LwPolyline || e instanceof A.Polyline2D || e instanceof A.Polyline3D) { const V = [...e.vertices].filter(v => v.location).map(vx), n = V.length, c = e.isClosed; let L = 0, a = 0; for (let i = 0; i < (c ? n : n - 1); i++) { const p = V[i], q = V[(i+1)%n], ch = Math.hypot(q[0]-p[0], q[1]-p[1]), b = p[2]; if (Math.abs(b) < 1e-9) L += ch; else { const th = 4*Math.atan(Math.abs(b)), R = ch / 2 / Math.sin(th/2); L += R * th; a += Math.sign(b) * R*R/2 * (th - Math.sin(th)); } } for (let i = 0; i < n; i++) { const p = V[i], q = V[(i+1)%n]; a += ((p[0]-V[0][0])*(q[1]-V[0][1]) - (q[0]-V[0][0])*(p[1]-V[0][1])) / 2; } r.len = L; r.nv = n; if (c || (n > 2 && Math.hypot(V[0][0]-V[n-1][0], V[0][1]-V[n-1][1]) < L * 1e-6)) r.area = Math.abs(a); }
  else if (e instanceof A.Ellipse || e instanceof A.Spline) r.len = sl();
  else if (e instanceof A.Hatch && rec.rings) { const ar = rec.rings.map(R => { let a = 0; for (let i = 0, j = R.length-1; i < R.length; j = i++) a += R[j][0]*R[i][1] - R[i][0]*R[j][1]; return Math.abs(a/2); }).sort((a, b) => b - a); r.area = ar.length === 1 ? ar[0] : undefined; }
  else if (e instanceof A.Insert) { r.block = e.block?.source?.name || e.block?.name; r.attrs = [...e.attributes].filter(a => a.value).map(a => [a.tag, clean(a.value)]); }
  if (e instanceof A.TextEntity) r.text = clean(e.value); else if (e instanceof A.MText) r.text = e.getPlainTextLines().map(clean).join('\n');
  if (e instanceof A.Dimension) { try { r.dim = e.measurement; } catch {} }
  return r;
}
export const NAMES = { Line: 'خط', LwPolyline: 'بوليلاين', Polyline2D: 'بوليلاين', Polyline3D: 'بوليلاين 3D', Circle: 'دايرة', Arc: 'قوس', Ellipse: 'بيضاوي', Spline: 'سبلاين', TextEntity: 'نص', MText: 'نص', Insert: 'بلوك', Hatch: 'هاتش', Solid: 'مصمت', Point: 'نقطة', DimensionLinear: 'بُعد', DimensionAligned: 'بُعد', DimensionRadius: 'بُعد نصف قطر', DimensionDiameter: 'بُعد قطر', DimensionAngular2Line: 'بُعد زاوية', DimensionAngular3Pt: 'بُعد زاوية', Leader: 'ليدر', MultiLeader: 'مالتي ليدر', TableEntity: 'جدول', Viewport: 'نافذة عرض', Face3D: 'وجه 3D', XLine: 'خط إنشاء', Ray: 'شعاع', AttributeDefinition: 'خاصية بلوك', RasterImage: 'صورة', Wipeout: 'وايب آوت' };
export const nameOf = e => { for (let c = e.constructor; c && c !== Object; c = Object.getPrototypeOf(c)) for (const k in NAMES) if (A[k] === c) return NAMES[k]; return 'عنصر'; };

// ---------- a dimension with its own drawn block, in the drawing's units
export function makeDim(doc, owner, p1, p2, at, h, text) {
  const d = new A.DimensionAligned(new XYZ(p1[0], p1[1], 0), new XYZ(p2[0], p2[1], 0)); const dx = p2[0]-p1[0], dy = p2[1]-p1[1], L = Math.hypot(dx, dy) || 1, ux = dx/L, uy = dy/L, nx = -uy, ny = ux, off = (at[0]-p1[0])*nx + (at[1]-p1[1])*ny, sg = Math.sign(off) || 1;
  const a = [p1[0]+nx*off, p1[1]+ny*off], b = [p2[0]+nx*off, p2[1]+ny*off], gap = h*.35; let r = Math.atan2(dy, dx); if (r > PI/2 + 1e-6 || r <= -PI/2 + 1e-6) r += PI; const tx = -Math.sin(r), ty = Math.cos(r), mid = [(a[0]+b[0])/2 + tx*h*.95, (a[1]+b[1])/2 + ty*h*.95];
  const sn = 'MOBILE-' + (+h.toPrecision(3)); let st = null; for (const s of doc.dimensionStyles) if (s.name === sn) st = s; if (!st) { st = new A.DimensionStyle(sn); st.textHeight = h; st.arrowSize = h*.8; st.scaleFactor = 1; st.extensionLineOffset = gap; st.extensionLineExtension = h*.5; st.dimensionLineGap = h*.3; st.decimalPlaces = 3; doc.dimensionStyles.add(st); }
  d.definitionPoint = new XYZ(b[0], b[1], 0); d.textMiddlePoint = new XYZ(mid[0], mid[1], 0); d.style = st; d.text = text || ''; d.attachmentPoint = 5; owner.entities.add(d); d.updateBlock(); const B = d.block; B.entities.clear();
  const ln = (x1, y1, x2, y2) => { const l = new A.Line(new XYZ(x1, y1, 0), new XYZ(x2, y2, 0)); l.color = A.Color.byBlock; B.entities.add(l); };
  ln(p1[0]+nx*gap*sg, p1[1]+ny*gap*sg, a[0]+nx*h*.5*sg, a[1]+ny*h*.5*sg); ln(p2[0]+nx*gap*sg, p2[1]+ny*gap*sg, b[0]+nx*h*.5*sg, b[1]+ny*h*.5*sg); ln(a[0], a[1], b[0], b[1]);
  const z = Math.min(h*.8, L*.3); for (const [q, k] of [[a, 1], [b, -1]]) { const X = q[0]+ux*z*k, Y = q[1]+uy*z*k, w = z/6; const s = new A.Solid(new XYZ(X+nx*w, Y+ny*w, 0), new XYZ(X-nx*w, Y-ny*w, 0), new XYZ(q[0], q[1], 0), new XYZ(q[0], q[1], 0)); s.color = A.Color.byBlock; B.entities.add(s); }
  const t = new A.MText(text || String(+L.toFixed(3))); t.height = h; t.insertPoint = new XYZ(mid[0], mid[1], 0); t.attachmentPoint = 5; t.alignmentPoint = new XYZ(Math.cos(r), Math.sin(r), 0); t.color = A.Color.byBlock; B.entities.add(t); return d;
}
