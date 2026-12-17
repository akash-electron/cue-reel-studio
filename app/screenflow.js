// Screen-flow capture: drives the Cue window, screenshots before/after each click, records rects.
const fs = require('fs');
const path = require('path');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// runs in the page: find element by CSS selector, else by visible text; returns rects or null
const FIND = (target) => `(() => {
  const t = ${JSON.stringify(target)};
  let el = null;
  try { el = document.querySelector(t); } catch (e) {}
  if (!el) { const w0 = t.trim().toLowerCase(); el = [...document.querySelectorAll('#tabs button')].find((b) => b.innerText.trim().toLowerCase() === w0) || null; }
  if (!el) {
    const want = t.trim().toLowerCase();
    const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const all = [...document.querySelectorAll('button,a,[role=button],[onclick],label,li,div,span,h1,h2,h3')].filter(vis);
    const txt = (e) => (e.innerText || e.textContent || '').trim().toLowerCase();
    el = all.filter((e) => txt(e) === want).pop() || all.filter((e) => txt(e).includes(want)).sort((a, b) => txt(a).length - txt(b).length)[0] || null;
  }
  if (!el) return null;
  el.scrollIntoView({block: 'nearest', inline: 'nearest'});
  const r = el.getBoundingClientRect();
  const c = document.querySelector('main, #content, .content, #main') || document.body;
  const cr = c.getBoundingClientRect();
  return {rect: {x: r.x, y: r.y, w: r.width, h: r.height}, contentRect: {x: cr.x, y: cr.y, w: cr.width, h: cr.height},
          vw: window.innerWidth, vh: window.innerHeight};
})()`;

const CLICK = (target) => `(() => {
  const t = ${JSON.stringify(target)};
  let el = null; try { el = document.querySelector(t); } catch (e) {}
  if (!el) { const w0 = t.trim().toLowerCase(); el = [...document.querySelectorAll('#tabs button')].find((b) => b.innerText.trim().toLowerCase() === w0) || null; }
  if (!el) {
    const want = t.trim().toLowerCase();
    const txt = (e) => (e.innerText || e.textContent || '').trim().toLowerCase();
    const all = [...document.querySelectorAll('button,a,[role=button],[onclick],label,li,div,span,h1,h2,h3')].filter((e) => e.getBoundingClientRect().width > 0);
    el = all.filter((e) => txt(e) === want).pop() || all.filter((e) => txt(e).includes(want)).sort((a, b) => txt(a).length - txt(b).length)[0];
  }
  if (el) el.click();
  return !!el;
})()`;

async function shot(win, file) {
  const img = await win.webContents.capturePage();
  fs.writeFileSync(file, img.toPNG());
  const s = img.getSize();
  return s;
}

async function capture(win, steps, outDir, opts = {}) {
  fs.mkdirSync(outDir, {recursive: true});
  const wait = opts.wait || 700;
  const flow = [];
  for (let i = 0; i < steps.length; i++) {
    let st = steps[i];
    if (typeof st === 'string') st = {click: st};
    st = {...st, click: String(st.click || st.text || '').replace(/^\s*click\s+/i, '').replace(/^["']|["']$/g, '')};
    await win.webContents.executeJavaScript("(()=>{const m=document.getElementById('main');if(m){m.style.scrollBehavior='auto';m.scrollTop=0;}})()"); await sleep(200);
    const found = await win.webContents.executeJavaScript(FIND(st.click));
    if (!found) throw new Error(`screenflow step ${i + 1}: element not found: ${st.click}`);
    await sleep(150);
    const before = `step-${i + 1}.png`;
    const after = `step-${i + 1}-after.png`;
    const size = await shot(win, path.join(outDir, before));
    // pixel scale: capturePage is in device pixels; rects are CSS px
    const scale = size.width / found.vw;
    await win.webContents.executeJavaScript(CLICK(st.click));
    await sleep(wait);
    await shot(win, path.join(outDir, after));
    const sc = (r) => ({x: r.x * scale, y: r.y * scale, w: r.w * scale, h: r.h * scale});
    flow.push({img: `shots/flow/${before}`, afterImg: `shots/flow/${after}`, rect: sc(found.rect),
      contentRect: sc(found.contentRect), size: {w: size.width, h: size.height}, label: st.label || ''});
  }
  fs.writeFileSync(path.join(outDir, 'flow.json'), JSON.stringify(flow, null, 2));
  return flow;
}

module.exports = {capture};
