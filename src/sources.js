// DWF and PDF pages -> CAD documents (1 unit = 1 mm on the sheet), and PDF saving.
import { A, mul, ap, textW } from './core.js';
import { readDwf } from '@rodeo.build/dwf';
const { XY, XYZ } = A;
const layerName = s => (s || '0').replace(/[<>\/\\":;?*|=`,]/g, '-').trim().slice(0, 200) || '0';
export function newDoc() { const d = new A.CadDocument(); d.header.version = A.ACadVersion.AC1032; d.header.insUnits = 4; return d; }
class Builder {
  constructor() { this.doc = newDoc(); this.layers = new Map(); this.colors = new Map(); this.count = 0; for (const l of this.doc.layers) this.layers.set(l.name.toLowerCase(), l); }
  layer(n) { n = layerName(n); const k = n.toLowerCase(); let l = this.layers.get(k); if (!l) { l = new A.Layer(n); this.doc.layers.add(l); this.layers.set(k, l); } return l; }
  color(v) { if (v == null) return new A.Color(7); let c = this.colors.get(v); if (!c) { c = v === 0 ? new A.Color(7) : new A.Color((v >> 16) & 255, (v >> 8) & 255, v & 255); this.colors.set(v, c); } return c; }
  add(e, lay, col) { e.layer = this.layer(lay); e.color = this.color(col); this.doc.modelSpace.entities.add(e); this.count++; return e; }
  pline(pts, closed, lay, col) {
    if (pts.length === 2 && !closed) return this.add(new A.Line(new XYZ(pts[0].x, pts[0].y, 0), new XYZ(pts[1].x, pts[1].y, 0)), lay, col);
    const p = new A.LwPolyline(pts.map(q => new XY(q.x, q.y))); p.isClosed = !!closed; return this.add(p, lay, col);
  }
  fill(rings, lay, col) {
    const h = new A.Hatch(); h.isSolid = true; h.pattern = A.HatchPattern.solid; h.patternType = 1;
    for (const r of rings) { if (r.length < 3) continue; const e = new A.HatchBoundaryPathPolyline(); e.isClosed = true; e.vertices = r.map(q => new XYZ(q.x, q.y, 0)); h.paths.push(new A.HatchBoundaryPath([e])); }
    return h.paths.length ? this.add(h, lay, col) : null;
  }
  text(s, x, y, h, rot, lay, col, wf = 1, ha = 0, va = 0) {
    const t = new A.TextEntity(s); t.insertPoint = new XYZ(x, y, 0); t.alignmentPoint = new XYZ(x, y, 0); t.height = h; t.rotation = rot; t.widthFactor = wf; t.horizontalAlignment = ha; t.verticalAlignment = va; return this.add(t, lay, col);
  }
}
const D = Math.PI / 180;
function dwfShape(b, s, lay, col) {
  if (s.kind === 'line') b.pline([s.a, s.b], false, lay, col);
  else if (s.kind === 'polyline') { if (s.points.length > 1) b.pline(s.points, s.closed, lay, col); }
  else if (s.kind === 'strokes') for (const [p, q] of s.segments) b.pline([p, q], false, lay, col);
  else if (s.kind === 'fill') b.fill(s.rings, lay, col);
  else if (s.kind === 'arc') {
    const c = new XYZ(s.center.x, s.center.y, 0), full = Math.abs(s.sweepAngle) >= 359.99, a = s.startAngle * D, w = s.sweepAngle * D, a0 = w < 0 ? a + w : a, a1 = w < 0 ? a : a + w;
    if (s.radiusY && Math.abs(s.radiusY - s.radius) > 1e-9) { const e = new A.Ellipse(); e.center = c; const maj = s.radius >= s.radiusY; e.majorAxisEndPoint = maj ? new XYZ(s.radius, 0, 0) : new XYZ(0, s.radiusY, 0); e.radiusRatio = maj ? s.radiusY / s.radius : s.radius / s.radiusY; const o = maj ? 0 : Math.PI / 2; e.startParameter = full ? 0 : a0 - o; e.endParameter = full ? Math.PI * 2 : a1 - o; b.add(e, lay, col); }
    else b.add(full ? new A.Circle(c, s.radius) : new A.Arc(c, s.radius, a0, a1), lay, col);
  }
  else if (s.kind === 'text') { // rodeo's alignments: 0/1 left.., 1..; keep its own point and centre codes
    b.text(s.text, s.at.x, s.at.y, s.height, s.rotation * D, lay, col, s.widthFactor || 1, s.hAlign === 2 ? 1 : s.hAlign === 3 ? 2 : 0, s.vAlign === 1 ? 3 : s.vAlign === 3 ? 2 : 0);
  }
}
export function openDwf(bytes) {
  const r = readDwf(bytes); if (!r.pages.length) throw new Error('الملف ده مفيهوش شيتات 2D');
  return r.pages.map((p, i) => ({ name: p.title || `شيت ${i + 1}`, kind: 'dwf', sheet: [p.width, p.height], build() { const b = new Builder(); for (const e of p.entities) dwfShape(b, e.shape, e.layer, e.style.color ?? 0); return b.doc; } }));
}

// ---------- PDF
let lib; export const pdfjs = async () => { if (!lib) { lib = await import('pdfjs-dist/legacy/build/pdf.min.mjs'); lib.GlobalWorkerOptions.workerSrc = new URL('./pdf.worker.js', location.href).href; } return lib; };
const MM = 25.4 / 72;
export async function openPdf(bytes, askPassword) {
  const L = await pdfjs(); const base = new URL('./', location.href).href;
  const task = L.getDocument({ data: bytes.slice(), wasmUrl: base, isEvalSupported: false, verbosity: 0 });
  task.onPassword = async (cb, why) => { const p = await askPassword(why === 2); if (p == null) task.destroy(); else cb(p); };
  const pdf = await task.promise, out = [];
  for (let i = 1; i <= pdf.numPages; i++) out.push({ name: `صفحة ${i}`, kind: 'pdf', pdf, index: i - 1,
    async build() {
      const pg = await pdf.getPage(i), vp = pg.getViewport({ scale: 1 }); this.pg = pg; this.sheet = [vp.width * MM, vp.height * MM];
      this.toMM = mul([MM, 0, 0, -MM, 0, vp.height * MM], vp.transform); return pdfToDoc(L, pdf, pg, this);
    } });
  return out;
}
const hex = c => { if (Array.isArray(c) || ArrayBuffer.isView(c)) return (c[0] << 16) | (c[1] << 8) | c[2]; if (typeof c === 'string' && c[0] === '#') return parseInt(c.slice(1, 7), 16); return 0; };
const near = (a, b) => Math.abs(a.x - b.x) < 1e-4 && Math.abs(a.y - b.y) < 1e-4;
async function pdfToDoc(L, pdf, pg, info) {
  const O = L.OPS, b = new Builder(), ol = await pg.getOperatorList(), oc = await pdf.getOptionalContentConfig().catch(() => null);
  let m = info.toMM, st = [], sc = 0, fc = 0, tr = [false, false], lays = ['PDF'], images = 0, clip = 0; const gname = id => { try { return oc?.getGroup(id)?.name; } catch {} };
  const LIMIT = 150000;
  const path = (d, op) => {
    const subs = []; let cur = null, x = 0, y = 0; const P = (x, y) => { const q = ap(m, x, y); return { x: q[0], y: q[1] }; };
    for (let i = 0; i < d.length;) switch (d[i++]) {
      case 0: x = d[i++]; y = d[i++]; cur = { p: [P(x, y)], c: false }; subs.push(cur); break;
      case 1: x = d[i++]; y = d[i++]; cur?.p.push(P(x, y)); break;
      case 2: { const [a, e, f, g, h, k] = [d[i], d[i+1], d[i+2], d[i+3], d[i+4], d[i+5]]; i += 6; if (cur) { const N = 10; for (let t = 1; t <= N; t++) { const u = t / N, v = 1 - u; cur.p.push(P(v*v*v*x + 3*v*v*u*a + 3*v*u*u*f + u*u*u*h, v*v*v*y + 3*v*v*u*e + 3*v*u*u*g + u*u*u*k)); } cur.curve = true; } x = h; y = k; break; }
      case 3: { const [a, e, h, k] = [d[i], d[i+1], d[i+2], d[i+3]]; i += 4; if (cur) for (let t = 1; t <= 8; t++) { const u = t / 8, v = 1 - u; cur.p.push(P(v*v*x + 2*v*u*a + u*u*h, v*v*y + 2*v*u*e + u*u*k)); } x = h; y = k; break; }
      case 4: if (cur) { cur.c = true; const f = cur.p[0]; cur = { p: [f], c: false }; subs.push(cur); } break;
      default: return;
    }
    const good = subs.filter(s => s.p.length > 1), lay = lays[lays.length - 1];
    const F = [O.fill, O.eoFill, O.fillStroke, O.eoFillStroke, O.closeFillStroke, O.closeEOFillStroke].includes(op), K = [O.stroke, O.closeStroke, O.fillStroke, O.eoFillStroke, O.closeFillStroke, O.closeEOFillStroke].includes(op);
    if (F && !tr[1]) b.fill(good.map(s => s.p), lay, fc);
    if (K && !tr[0]) for (const s of good) { let p = s.p.filter((q, i) => !i || !near(q, s.p[i-1])); let c = s.c || [O.closeStroke, O.closeFillStroke, O.closeEOFillStroke].includes(op); if (p.length > 2 && near(p[0], p[p.length-1])) { p = p.slice(0, -1); c = true; }
      const circ = s.curve && c && circle(p); if (circ) b.add(new A.Circle(new XYZ(circ[0], circ[1], 0), circ[2]), lay, sc); else if (p.length > 1) b.pline(p, c && p.length > 2, lay, sc); }
  };
  for (let i = 0; i < ol.fnArray.length; i++) {
    if (b.count > LIMIT) { info.cut = true; break; } if (i % 20000 === 19999) await new Promise(r => setTimeout(r));
    const f = ol.fnArray[i], a = ol.argsArray[i];
    if (f === O.save) st.push([m, sc, fc, [...tr]]); else if (f === O.restore) { if (st.length) [m, sc, fc, tr] = st.pop(); }
    else if (f === O.transform) m = mul(m, a);
    else if (f === O.paintFormXObjectBegin) { st.push([m, sc, fc, [...tr]]); if (a[0]) m = mul(m, a[0]); } else if (f === O.paintFormXObjectEnd) { if (st.length) [m, sc, fc, tr] = st.pop(); }
    else if (f === O.beginAnnotation) { st.push([m, sc, fc, [...tr]]); if (a[2]) m = mul(m, a[2]); if (a[3]) m = mul(m, a[3]); } else if (f === O.endAnnotation) { if (st.length) [m, sc, fc, tr] = st.pop(); }
    else if (f === O.setStrokeRGBColor) { sc = hex(a.length === 1 ? a[0] : a); tr[0] = false; } else if (f === O.setFillRGBColor) { fc = hex(a.length === 1 ? a[0] : a); tr[1] = false; }
    else if (f === O.setStrokeTransparent) tr[0] = true; else if (f === O.setFillTransparent) tr[1] = true;
    else if (f === O.beginMarkedContentProps) { const n = a[0] === 'OC' && a[1] ? gname(a[1].id ?? a[1]) : null; lays.push(n || lays[lays.length - 1]); } else if (f === O.beginMarkedContent) lays.push(lays[lays.length - 1]); else if (f === O.endMarkedContent) { if (lays.length > 1) lays.pop(); }
    else if (f === O.constructPath) { const d = a[1]?.[0]; if (d && d.length) path(d, a[0]); }
    else if (f === O.paintImageXObject || f === O.paintInlineImageXObject || f === O.paintImageMaskXObject) images++;
  }
  try { const tc = await pg.getTextContent(); for (const t of tc.items) { if (!t.str || !t.str.trim()) continue; const T = mul(info.toMM, t.transform), h = Math.hypot(T[2], T[3]), w = t.width * MM; if (!(h > 0)) continue; const rot = Math.atan2(T[1], T[0]); const cap = h * .72, tw = textW(t.str) * cap; b.text(t.str, T[4], T[5], cap, rot, 'PDF-TEXT', 0, w > 0 && tw > 0 ? Math.min(3, Math.max(.3, w / tw)) : 1); } } catch (e) { console.warn(e); }
  info.images = images; info.vectors = b.count; return b.doc;
}
function circle(p) { if (p.length < 12) return null; let x = 0, y = 0; for (const q of p) { x += q.x; y += q.y; } x /= p.length; y /= p.length; let lo = 1/0, hi = 0; for (const q of p) { const r = Math.hypot(q.x - x, q.y - y); lo = Math.min(lo, r); hi = Math.max(hi, r); } return hi > 0 && (hi - lo) / hi < .012 ? [x, y, (hi + lo) / 2] : null; }

// Writes page drawings into a PDF. jobs: [{index|null, size:[w,h] mm, inv: mm->pdf matrix|null, recs, replace, jpg}]
export async function savePdf(bytes, jobs, fg = 0) {
  const { PDFDocument, pushGraphicsState, popGraphicsState, PDFOperator, PDFNumber, PDFName } = await import('pdf-lib');
  const pdf = bytes ? await PDFDocument.load(bytes) : await PDFDocument.create(); const N = v => PDFNumber.of(+v.toFixed(3)), op = (n, ...a) => PDFOperator.of(n, a.map(N));
  for (const j of jobs) {
    let pg, M = j.inv;
    if (j.jpg) { const im = await pdf.embedJpg(j.jpg); pg = pdf.addPage(j.size.map(v => v / MM)); pg.drawImage(im, { x: 0, y: 0, width: pg.getWidth(), height: pg.getHeight() }); continue; }
    if (j.replace) { pdf.removePage(j.index); pg = pdf.insertPage(j.index, j.size.map(v => v / MM)); M = [1/MM, 0, 0, 1/MM, 0, 0]; } else { pg = pdf.getPage(j.index); pg.node.normalize?.(); const { context } = pdf; pg.node.wrapContentStreams(context.register(context.contentStream([pushGraphicsState()])), context.register(context.contentStream([popGraphicsState()]))); }
    const ops = [pushGraphicsState()], C = c => { const v = c & 0x01000000 ? fg : c; return [(v >> 16 & 255) / 255, (v >> 8 & 255) / 255, (v & 255) / 255]; }; let ls = -1, lf = -1;
    const lw = j.lw * Math.hypot(M[0], M[1]); ops.push(op('w', lw), op('J', 1), op('j', 1));
    for (const r of j.recs) { const O = [r.ox, r.oy];
      for (let i = 0, k = 0; i < r.tri.length; i += 6, k++) { const c = r.tcol[k]; if (c !== lf) { ops.push(op('rg', ...C(c))); lf = c; } const p = [0, 2, 4].map(q => ap(M, r.tri[i+q] + O[0], r.tri[i+q+1] + O[1])); ops.push(op('m', ...p[0]), op('l', ...p[1]), op('l', ...p[2]), op('f')); }
      let last = null, open = false; for (let i = 0, k = 0; i < r.seg.length; i += 4, k++) { const c = r.col[k]; if (c !== ls) { if (open) { ops.push(op('S')); open = false; } ops.push(op('RG', ...C(c))); ls = c; last = null; } const p = ap(M, r.seg[i] + O[0], r.seg[i+1] + O[1]), q = ap(M, r.seg[i+2] + O[0], r.seg[i+3] + O[1]); if (!last || Math.abs(last[0]-p[0]) + Math.abs(last[1]-p[1]) > 1e-3) ops.push(op('m', ...p)); ops.push(op('l', ...q)); open = true; last = q; } if (open) ops.push(op('S'));
    }
    ops.push(popGraphicsState()); pg.pushOperators(...ops);
    const cache = new Map(); // text goes in as small pictures so that Arabic keeps its shaping without embedding a font
    for (const r of j.recs) for (const t of r.text) {
      const px = 48, c = t.col & 0x01000000 ? fg : t.col, key = c + '|' + t.s; let im = cache.get(key);
      if (!im) { const cv = document.createElement('canvas'); let g = cv.getContext('2d'); const font = `${px * 1.38}px Arial, "Noto Sans Arabic", sans-serif`; g.font = font; const w = Math.min(4000, Math.ceil(g.measureText(t.s).width)) || 1; cv.width = w; cv.height = Math.ceil(px * 1.7); g = cv.getContext('2d'); g.font = font; g.fillStyle = '#' + (c & 0xffffff).toString(16).padStart(6, '0'); g.direction = /[\u0590-\u08ff]/.test(t.s) ? 'rtl' : 'ltr'; g.textAlign = 'left'; g.fillText(t.s, 0, px * 1.2); im = { img: await pdf.embedPng(cv.toDataURL('image/png')), w: w / px, h: cv.height / px }; cache.set(key, im); }
      const w = im.w * t.h * t.wf, h = im.h * t.h, dx = t.ha === 1 ? -w/2 : t.ha === 2 ? -w : 0, dy = (t.va === 3 ? -t.h : t.va === 2 ? -t.h/2 : t.va === 1 ? t.h * .2 : 0) - .5 * t.h;
      const L = mul(M, [t.ux, t.uy, t.vx, t.vy, t.x + r.ox, t.y + r.oy]), T = mul(L, [w, 0, 0, h, dx, dy]); const nm = pg.node.newXObject('T', im.img.ref);
      pg.pushOperators(pushGraphicsState(), op('cm', ...T), PDFOperator.of('Do', [nm]), popGraphicsState());
    }
  }
  return pdf.save();
}
