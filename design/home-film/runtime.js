/* The homepage film: the six beats of the story as one mosaic world, drawn by a WebGL shader and
 * walked by the page's own scroll. Generated into site/assets/home-film.js by design/home-film/build.py;
 * edit this file and world.py, then run the build.
 *
 * What it does: the six `.hb` sections are the page without this script (and on phones, with reduced
 * motion, or without WebGL). On a wide screen this script moves their words into one sticky stage, draws
 * the world behind them, and maps the scroll position inside `.story` to a point on the 30 second film.
 * Scrolling is the browser's own: nothing here listens to the wheel or changes how far a gesture goes.
 */
(function () {
  'use strict';
  /*@@DATA@@*/
  var ductT = window.ductT || function (s) { var m = window.DUCT_I18N; return (m && m[s]) || s; };
  // every word placed into the world's markup is escaped, translations included
  function esc(v) { return String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  var story = document.querySelector('.story');
  // The page marks itself `film-wanted` before its stills load, so the ones this film replaces are never
  // fetched. Every way out of this script that leaves the stills as the page takes that mark back.
  function stills() { document.documentElement.classList.remove('film-wanted'); }
  if (!story || !window.matchMedia || !window.requestAnimationFrame) return stills();
  if (!window.matchMedia('(min-width: 1180px)').matches) return stills();
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return stills();

  var canvas = document.createElement('canvas');
  var gl = null;
  // A computer with no GPU acceleration (a virtual machine, a remote desktop, a blocked driver) would draw
  // this shader on the CPU at about two frames a second and freeze the page while it did. The browser
  // refuses the context there, and the stills stay. `__filmSoft` lets the capture scripts in, which have no GPU.
  try { gl = canvas.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: !window.__filmSoft }); } catch (e) {}
  if (!gl) return stills();
  // Some browsers hand over a CPU renderer all the same; it names itself, so ask
  var soft = false;
  try {
    var info = gl.getExtension('WEBGL_debug_renderer_info');
    soft = /swiftshader|llvmpipe|softpipe|software|basic render/i.test(String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)));
  } catch (e) {}
  if (soft && !window.__filmSoft) {
    var lose = gl.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext();
    return stills();
  }
  function shader(type, src) {
    var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  var prog = gl.createProgram();
  try {
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, 'attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }'));
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  } catch (e) { if (window.console) console.warn('home film: staying on the stills', e.message); return stills(); }
  gl.useProgram(prog);
  var buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  var loc = gl.getAttribLocation(prog, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

  // the world: one palette index per tile, run-length packed; the index rides in alpha for the shader
  var px = new Uint8Array(GW * GH * 4), i = 0, m, re = /([a-z])(\d+)/g;
  while ((m = re.exec(ART))) {
    var id = m[1].charCodeAt(0) - 97, c = PAL[id];
    for (var n = +m[2]; n > 0; n--) { px[i++] = c[0]; px[i++] = c[1]; px[i++] = c[2]; px[i++] = id * 12; }
  }
  var tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, GW, GH, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  var U = {};
  ['uRes', 'uView', 'uT', 'uCam', 'uArt', 'uLeak', 'uFill', 'uFill2', 'uGlow', 'uHaze'].forEach(function (k) { U[k] = gl.getUniformLocation(prog, k); });
  gl.uniform1i(U.uArt, 0); gl.uniform1f(U.uHaze, 0);

  // ── the stage: the picture, the things standing in the world, and the six beats' words ──
  var beats = [].slice.call(story.querySelectorAll('.hb'));
  if (beats.length !== 6) return stills();
  var stage = document.createElement('div'); stage.className = 'film';
  canvas.className = 'film-gl'; canvas.setAttribute('aria-hidden', 'true');
  var world = document.createElement('div'); world.className = 'film-world'; world.setAttribute('aria-hidden', 'true');
  var ICON = '/assets/icons/';
  function card(cls) {
    return '<div class="plaque' + (cls || '') + '"><div class="tab"><div class="gc"><div class="gc-top"><span class="gc-src"><img src="' + ICON + 'google-ads.svg" alt="">Google Ads</span>' +
      '<span class="gc-st big"><u class="gc-sw"></u><span class="a">' + esc(ductT('Enabled')) + '</span><span class="b">' + esc(ductT('Paused')) + '</span></span></div>' +
      '<b class="gc-name"><img class="gc-mark" src="' + ICON + 'google-ads.svg" alt="">Booking app</b><span class="gc-type">' + esc(ductT('Search campaign')) + '</span>' +
      '<div class="gc-cols"><span><em>' + esc(ductT('Cost')) + '</em><strong>$610</strong></span><span><em>' + esc(ductT('Sign-ups')) + '</em><strong class="zero">0</strong></span></div></div>' +
      '<span class="flip"><i class="say is-stop a">× ' + esc(ductT('Stop this one')) + '</i></span></div></div>';
  }
  var who = ['Northlight Studio', 'Ember Weddings', 'Aiko Tanaka Photo', 'Lumen Portraits', 'Halide & Co.'];
  var notes = '';
  for (var w = 0; w < who.length; w++) {
    notes += '<div class="nt n' + (w + 1) + '"><img src="' + ICON + 'stripe.svg" alt=""><span><b>' + esc(ductT('New subscription')) + '</b><small>' +
      esc(who[w]) + ' · ' + esc(ductT('$29.00 a month')) + '</small></span><i>' + esc(ductT('now')) + '</i></div>';
  }
  world.innerHTML =
    '<div class="wdom">' +
    '<div class="src-tag"><b>' + esc(ductT('$1,500 a month')) + '</b><span>' + esc(ductT('what you spend on ads')) + '</span></div>' +
    '<img class="pigeon" src="/assets/home/pigeon.webp" width="146" height="111" alt="" style="width:74px;left:396px;top:646px">' +
    '<img class="pigeon" src="/assets/home/pigeon.webp" width="146" height="111" alt="" style="width:74px;left:2710px;top:666px">' +
    '<div class="plaques">' + card() + '</div>' +
    '<div class="pl" style="left:3560px;top:676px"><b><img src="' + ICON + 'google-ads.svg" alt="">Google Ads</b></div>' +
    '<div class="pl" style="left:5600px;top:676px"><b><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>' + esc(ductT('Your blog')) + '</b></div>' +
    '<div class="notes"><div class="nstack">' + notes + '<div class="ncount">' + esc(ductT('14 new paying customers this month')) + '</div></div></div>' +
    '</div>';
  var wdom = world.firstChild;
  var frame = document.createElement('div'); frame.className = 'film-frame';
  // the beats' own words move into the frame: one copy of every line, still in the page's reading order
  beats.forEach(function (b) { frame.appendChild(b); });
  var cur = document.createElement('span'); cur.className = 'cur'; cur.setAttribute('aria-hidden', 'true');
  cur.innerHTML = '<svg viewBox="0 0 24 24" width="26" height="26"><path d="M5 3l14 8.5-6.2 1.3 3.6 6.6-2.6 1.4-3.6-6.7L5.6 18.6z" fill="#14171c" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg>';
  var cap4 = beats[3].querySelector('.hb-cap'); if (cap4) cap4.appendChild(cur);
  stage.appendChild(canvas); stage.appendChild(world); stage.appendChild(frame);
  // One run holds the stage, the story's scroll, the pull-back, and everything after the story down to the
  // close. The stage stays pinned through all of it: the town recedes, the page's last sections scroll up
  // over it, and where the run ends the skyline comes to rest on the footer.
  var runEl = document.createElement('div'); runEl.className = 'film-run';
  var out = document.createElement('div'); out.className = 'film-out'; out.setAttribute('aria-hidden', 'true');
  var after = [], sib = story.nextElementSibling;
  while (sib) { after.push(sib); sib = sib.nextElementSibling; }
  story.parentNode.insertBefore(runEl, story);
  // the stage sticks inside a track as tall as the run, so it lets go exactly where the run ends
  var track = document.createElement('div'); track.className = 'film-track'; track.appendChild(stage);
  runEl.appendChild(track); runEl.appendChild(story); runEl.appendChild(out);
  after.forEach(function (el) { runEl.appendChild(el); });
  // the film's styles hang off .film-on: on the run for the stage and the beats in it, on the story for its height
  runEl.classList.add('film-on'); story.classList.add('film-on');
  var anims = stage.getAnimations ? stage.getAnimations({ subtree: true }) : [];

  // ── size: the drawing is 1440 x 900; the frame keeps its height and the world widens to fill the screen ──
  var W = 0, H = 0, k = 1, VW = 1440, VH = 900;
  function resize() {
    W = stage.clientWidth; H = stage.clientHeight;
    k = Math.min(W / 1440, H / 900); VW = W / k; VH = H / k;
    var dpr = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(2.8e6 / (W * H)));
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(U.uRes, canvas.width, canvas.height); gl.uniform2f(U.uView, VW, VH);
    frame.style.transform = 'translate(' + ((W - 1440 * k) / 2).toFixed(1) + 'px,' + ((H - 900 * k) / 2).toFixed(1) + 'px) scale(' + k.toFixed(4) + ')';
    dirty = true;
  }

  // ── the film's clock, from the scroll ──
  var END = 29100;   // the film stops on the town, with the count in; the page goes on from there
  function ease(u) { return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2; }
  function camAt(pct) {
    for (var b = 0; b < BEATS.length; b++) {
      var z = BEATS[b];
      if (pct <= z[4]) {
        if (pct >= z[3] || b === 0) return [z[0], z[1], z[2]];
        var a = BEATS[b - 1], u = ease((pct - a[4]) / (z[3] - a[4]));
        return [a[0] + (z[0] - a[0]) * u, a[1] + (z[1] - a[1]) * u, Math.exp(Math.log(a[2]) + (Math.log(z[2]) - Math.log(a[2])) * u)];
      }
    }
    var l = BEATS[BEATS.length - 1]; return [l[0], l[1], l[2]];
  }
  // a beat's words come in over 2% of the film, hold, and leave over 2.5%; the first is there from the start
  function capAt(b, pct) {
    var a = BEATS[b][3], z = BEATS[b][4];
    if (b > 0 && pct < a) return [0, 10];
    if (b > 0 && pct < a + 2) { var u = (pct - a) / 2; return [u, 10 * (1 - u)]; }
    if (pct <= z - 1 || b === BEATS.length - 1) return [1, 0];
    if (pct < z + 1.5) { var v = (pct - (z - 1)) / 2.5; return [1 - v, -6 * v]; }
    return [0, -6];
  }
  function target() {
    if (window.__filmT != null) return window.__filmT;
    var r = story.getBoundingClientRect(), run = r.height - H;
    var p = run > 0 ? Math.min(1, Math.max(0, -r.top / run)) : 0;
    return p * END;
  }
  // 0 while the story plays, 1 once the town has pulled back to a pale skyline along the bottom of the screen
  function outAt() {
    if (window.__filmOut != null) return window.__filmOut;
    var r = out.getBoundingClientRect();
    return H > 0 ? Math.min(1, Math.max(0, (H - r.top) / H)) : 0;
  }
  // while the page's last sections pass over the skyline it pales a little (their text sits on soft white
  // clouds of its own); as the close arrives it comes back to full strength, to rest on the footer
  var first = after[0], close = after[after.length - 1];
  function veilAt() {
    if (!first || !close || H <= 0) return 0;
    var a = first.getBoundingClientRect().top, z = close.getBoundingClientRect().bottom;
    var come = Math.min(1, Math.max(0, (H - a) / (0.45 * H)));
    var back = Math.min(1, Math.max(0, 1 - (z - H) / (0.75 * H)));
    return come * (1 - back);
  }
  // the far shot: the whole town and both arcades, standing on the bottom edge of the screen
  var GROUND = 1205;
  function farCam() { var s = 0.27; return [4740, GROUND - (VH / 2 - 14) / s, s]; }
  var ms = target(), o = outAt(), t0 = performance.now(), raf = 0, live = true, dirty = true, shown = -1, still = false;
  function draw(now) {
    raf = 0;
    var goal = target();
    // ease toward the scroll so a flick of the trackpad glides instead of jumping
    ms += (goal - ms) * (window.__filmT != null ? 1 : 0.16);
    if (Math.abs(goal - ms) < 2) ms = goal;
    var og = outAt(); o += (og - o) * (window.__filmOut != null ? 1 : 0.16); if (Math.abs(og - o) < 0.002) o = og;
    var pct = ms / 300, cam = camAt(pct), ko = ease(Math.min(1, o / 0.9));
    if (ko > 0) {
      var f = farCam();
      cam = [cam[0] + (f[0] - cam[0]) * ko, cam[1] + (f[1] - cam[1]) * ko, Math.exp(Math.log(cam[2]) + (Math.log(f[2]) - Math.log(cam[2])) * ko)];
    }
    gl.uniform1f(U.uHaze, 0.6 * ko);
    canvas.style.opacity = (1 - 0.4 * ease(veilAt())).toFixed(3);
    world.style.opacity = Math.max(0, 1 - o * 3).toFixed(3);
    for (var a = 0; a < anims.length; a++) { try { anims[a].currentTime = ms; } catch (e) {} }
    var leak = pct < PRESS + 0.3 ? 1 : pct < PRESS + 4.8 ? 1 - (pct - PRESS - 0.3) / 4.5 : 0;
    gl.uniform1f(U.uT, (now - t0) / 1000);
    gl.uniform3f(U.uCam, cam[0], cam[1], cam[2]);
    gl.uniform1f(U.uLeak, leak);
    gl.uniform1f(U.uFill, pct < 60 ? 0.3 : pct < 86 ? 0.3 + 0.25 * (pct - 60) / 26 : pct < 95 ? 0.55 + 0.45 * (pct - 86) / 9 : 1);
    gl.uniform1f(U.uFill2, pct < 70 ? 0.6 : pct < 86 ? 0.6 + 0.12 * (pct - 70) / 16 : pct < 93.5 ? 0.72 + 0.28 * (pct - 86) / 7.5 : 1);
    var gk = pct < 82 ? 0 : pct < 87 ? ease((pct - 82) / 5) : 1;
    var gx = -60 + 540 * gk, gy = 30 + 325 * gk;
    // as the town pulls back, the warm light drifts to the middle, where the close's button will be
    gl.uniform2f(U.uGlow, gx + (VW / 2 * 1440 / VW - gx) * ko, gy + (300 - gy) * ko);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    var near = cam[2] < 0.65 ? 'wdom far' : cam[2] < 1.2 ? 'wdom mid' : 'wdom near';
    if (wdom.className !== near) wdom.className = near;
    wdom.style.setProperty('--ls', (Math.min(1.05, Math.max(0.84, cam[2] * 1.15)) / cam[2]).toFixed(3));
    wdom.style.transform = 'translate(' + (k * (VW / 2 - cam[0] * cam[2])).toFixed(1) + 'px,' + (k * (VH / 2 - cam[1] * cam[2])).toFixed(1) + 'px) scale(' + (k * cam[2]).toFixed(4) + ')';
    var on = -1;
    for (var b = 0; b < beats.length; b++) {
      var s = capAt(b, pct);
      if (b === beats.length - 1 && o > 0) { var q = Math.min(1, o / 0.3); s = [s[0] * (1 - q), -14 * q]; }
      beats[b].style.opacity = s[0].toFixed(3);
      beats[b].style.transform = s[1] ? 'translateY(' + s[1].toFixed(1) + 'px)' : '';
      if (s[0] > 0.5) on = b;
    }
    if (on !== shown) {
      for (var j = 0; j < beats.length; j++) beats[j].classList.toggle('is-on', j === on);
      shown = on;
    }
    dirty = false;
    // keep drawing while the water is near enough to see it move; once the town is a far skyline and the
    // scroll has stopped, rest until the next scroll
    still = o >= 1 && og >= 1 && ms === goal;
    if (live && !still) raf = requestAnimationFrame(draw);
  }
  function wake() { if (!raf && live) raf = requestAnimationFrame(draw); }
  window.addEventListener('scroll', wake, { passive: true });
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(function (es) { live = es[0].isIntersecting; if (live) wake(); }, { rootMargin: '200px 0px' }).observe(runEl);
  }
  // a keyboard reader tabbing to a beat's link is brought to that beat, so the focus is never on a hidden line
  frame.addEventListener('focusin', function (e) {
    for (var b = 0; b < beats.length; b++) {
      if (!beats[b].contains(e.target)) continue;
      var mid = (b === 0 ? 0 : (BEATS[b][3] + BEATS[b][4]) / 2) * 300 / END;
      var r = story.getBoundingClientRect(), top = window.pageYOffset + r.top;
      window.scrollTo(0, Math.round(top + Math.min(1, mid) * (r.height - H)));
      return;
    }
  });
  window.addEventListener('resize', function () { resize(); wake(); });
  resize();
  wake();
})();
