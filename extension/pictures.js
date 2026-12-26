// Fetching pictures and telling whether two are the same cover.
export async function picture(url) {
  const r = await fetch(url, { credentials: "omit", signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`picture ${r.status}`);
  const blob = await r.blob(), bmp = await createImageBitmap(blob);
  return { blob, bmp, width: bmp.width, height: bmp.height };
}
const N = 16;
const FINE = 8;                          // Chrome shrinks roughly: go to 128 first, then average by hand
export function print(bmp) {
  const S = N * FINE, c = new OffscreenCanvas(S, S), g = c.getContext("2d", { willReadFrequently: true });
  g.imageSmoothingQuality = "high";
  const side = Math.min(bmp.width, bmp.height);
  g.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, S, S);
  const p = g.getImageData(0, 0, S, S).data, out = new Float32Array(N * N * 4), part = 1 / (FINE * FINE);
  for (let i = 0; i < p.length; i += 4) {
    const x = (i >> 2) % S, y = (i >> 2) / S | 0, o = ((y >> 3) * N + (x >> 3)) * 4;
    out[o] += p[i] * part; out[o + 1] += p[i + 1] * part; out[o + 2] += p[i + 2] * part;
  }
  return out;
}
// 1 = the same picture. Light and dark areas must line up, and the colours must be close.
export function alike(a, b, far = 30) {
  let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0, diff = 0; const n = N * N;
  for (let i = 0; i < a.length; i += 4) {
    const x = a[i] * .3 + a[i + 1] * .59 + a[i + 2] * .11, y = b[i] * .3 + b[i + 1] * .59 + b[i + 2] * .11;
    sa += x; sb += y; saa += x * x; sbb += y * y; sab += x * y;
    diff += (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])) / 3;
  }
  const va = saa / n - (sa / n) ** 2, vb = sbb / n - (sb / n) ** 2;
  diff /= n;
  if (va < 9 && vb < 9) return diff < 8 ? 1 : 0;       // two plain, one-colour covers
  const corr = (sab / n - sa * sb / n / n) / Math.sqrt(Math.max(va, 1) * Math.max(vb, 1));
  return diff > far ? 0 : corr;
}

// How much fine detail a picture really holds. A small picture that was blown up counts 1500 pixels
// but has little in the finest layer. Returns the finest layer's strength at 1024px, and how it
// compares with the next layer: well under 1 means blurred or blown up.
const D = 1024;
// Done in short steps, so the page stays smooth when this runs inside it (the Tampermonkey script).
// (Not setTimeout: Chrome slows that to once a second in a tab that isn't showing.)
const breathe = () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
export async function detail(blob) {
  const bmp = await createImageBitmap(blob, { resizeWidth: D, resizeHeight: D, resizeQuality: "high" });
  const c = new OffscreenCanvas(D, D), g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(bmp, 0, 0);
  bmp.close();
  const p = g.getImageData(0, 0, D, D).data;
  const a = new Float32Array(D * D);
  for (let i = 0; i < a.length; i++) a[i] = p[i * 4] * .299 + p[i * 4 + 1] * .587 + p[i * 4 + 2] * .114;
  const halve = (q, n) => {
    const h = n / 2, r = new Float32Array(h * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < h; x++) { const i = 2 * y * n + 2 * x; r[y * h + x] = (q[i] + q[i + 1] + q[i + n] + q[i + n + 1]) / 4; }
    return r;
  };
  const grow = (q, n) => {               // back up to D, smoothly
    const r = new Float32Array(D * D), k = n / D;
    const at = Array.from({ length: D }, (_, i) => { const f = Math.min(n - 1, Math.max(0, (i + .5) * k - .5)), j = Math.min(n - 2, Math.floor(f)); return [j, f - j]; });
    for (let y = 0; y < D; y++) for (let x = 0, [v, ty] = at[y]; x < D; x++) {
      const [u, tx] = at[x], i = v * n + u;
      r[y * D + x] = (q[i] * (1 - tx) + q[i + 1] * tx) * (1 - ty) + (q[i + n] * (1 - tx) + q[i + n + 1] * tx) * ty;
    }
    return r;
  };
  // no Math.abs here: Tampermonkey makes every use of a global slow, and a million of them froze the page
  const apart = (x, y) => { let d = 0; const n = x.length; for (let i = 0; i < n; i++) { const e = x[i] - y[i]; d += e < 0 ? -e : e; } return d / n; };
  await breathe();
  const half = halve(a, D), quarter = halve(half, D / 2);
  await breathe();
  const soft = grow(half, D / 2);
  await breathe();
  const fine = apart(a, soft), softer = grow(quarter, D / 4);
  await breathe();
  const next = apart(soft, softer);
  return { fine, ratio: next > 0.05 ? fine / next : 1 };
}

export const dataUrl = blob => new Promise((done, fail) => {
  const r = new FileReader();
  r.onload = () => done(r.result);
  r.onerror = () => fail(r.error);
  r.readAsDataURL(blob);
});
