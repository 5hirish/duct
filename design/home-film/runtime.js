/* The homepage film: the six beats of the story as one mosaic world, drawn by a WebGL shader and
 * walked by the page's own scroll. Generated into site/assets/home-film.js by design/home-film/build.py;
 * edit this file and world.py, then run the build.
 *
 * What it does: the six `.hb` sections are the page without this script (with reduced motion, without WebGL,
 * or in a window too short for a picture and its words). This script moves their words into one sticky stage,
 * draws the world behind them, and maps the scroll position inside `.story` to a point on the 30 second film.
 *
 * A narrow screen (a phone, a tablet held upright) gets the same film in its own cut, marked `phone` below: one
 * beat a screen, words above a close picture, and one swipe from each beat to the next. There the browser's own
 * scroll snapping does the settling, and the story waits for Approve to be pressed, or for the next swipe.
 *
 * The scroll is the browser's own, with two things added. A wheel, key or touch scroll that comes to rest between
 * two beats, where no line can be read, glides on to the beat it was heading for (`settle`). And a wheel or a
 * finger that outruns the film has its extra momentum let go (`holdBack`), so a hard swipe cannot skip the story;
 * keys, the scrollbar, links and assistive tools are never held. The pace is the storyboard (`STORY`), and what
 * a moment causes plays on the clock (`ACTS`). A rail of buttons goes to each beat, past the story, or stops all
 * motion. Zoomed in, turned on its side, or with reduced motion turned on later, the stills come back; once the
 * window has room again the film is built afresh, where the reader is (`waitToReturn`). `was` is what it is told
 * then: the place to open at, and whether the motion was paused.
 */
(function film(was) {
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
  // the same two questions decide `film-wanted` in site/index.html
  var wide = window.matchMedia('(min-width: 1180px)'), calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  var tall = window.matchMedia('(min-height: 540px)'), phone = !wide.matches;
  var sideways = window.matchMedia('(orientation: landscape)');
  if ((phone && !tall.matches) || calm.matches) return stills();
  // The page was opened with no room for the film and has it now (see the loader in site/index.html)
  var script = document.currentScript;
  if (!was && script && script.hasAttribute('data-turned')) was = { place: placeNow() };
  var hadFocus = document.activeElement;
  if (was) document.documentElement.classList.add('film-wanted');
  // Which part of the stills is being read, and how far through it; nothing while the page is at its top
  function placeNow() {
    if (story.getBoundingClientRect().top >= 0) return null;
    var parts = [].slice.call(story.querySelectorAll('.hb'));
    for (var el = story.nextElementSibling; el; el = el.nextElementSibling) parts.push(el);
    el = parts.filter(function (p) { return p.getBoundingClientRect().bottom > 0.4 * window.innerHeight; })[0];
    if (!el) return null;
    var box = el.getBoundingClientRect();
    return { el: el, through: Math.max(0, -box.top / box.height) };
  }
  // the film can leave and be built again, so what it hangs on the window goes with it
  var heard = [];
  function listen(el, type, act, how) {
    if (!el.addEventListener) return;
    el.addEventListener(type, act, how); heard.push(function () { el.removeEventListener(type, act, how); });
  }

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
  // ── the townspeople: fourteen of them, one for each new customer. They wave and jump now and then, each in
  // their own time, and cheer as the subscriptions land. A pose is whole tiles in the same grid, so they move
  // the way a mosaic would: in small steps, a dozen times a second.
  function unpack(rle) { var a = [], m, re = /([a-z])(\d+)/g; while ((m = re.exec(rle))) for (var n = +m[2]; n > 0; n--) a.push(m[1].charCodeAt(0) - 97); return a; }
  var CX = CROWD.at[0], CY = CROWD.at[1], CW = CROWD.at[2], CH = CROWD.at[3], wall = unpack(CROWD.wall);
  var LANDS = [89.2, 90.5, 91.8, 93.1, 94.4], COUNT = 95.5;   // nt1 to nt5 and ncount in site/index.html
  var cheer = CROWD.who.map(function () { return -1e9; }), seenWon = 0, posed = '';
  function chance(a, b) { var v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); }
  // [tiles off the ground, arm: 0 down, 1 up, 2 up and out]
  function poseOf(n, t) {
    var c = t - cheer[n];
    if (c >= 0 && c < 1300) return [Math.round(4 * Math.abs(Math.sin(c / 650 * Math.PI))), 1 + Math.floor(c / 160) % 2];
    var span = 2600 + 1900 * chance(n, 1), own = t + span * chance(n, 2), turn = Math.floor(own / span), u = own - turn * span, what = chance(n, turn + 3);
    if (what < 0.4 && u < 900) return [Math.round(3 * Math.abs(Math.sin(u / 450 * Math.PI))), 0];
    if (what > 0.6 && u < 1500) return [0, 1 + Math.floor(u / 190) % 2];
    return [0, 0];
  }
  function people(pct, won, t) {
    LANDS.concat(COUNT).forEach(function (at, g) {
      if (seenWon < at && won >= at) cheer.forEach(function (_, n) { if (g === 5 || n % 5 === g) cheer[n] = t + (g === 5 ? 90 * chance(n, 9) : 0); });
    });
    seenWon = won;
    if (pct < 64) return;   // not on screen yet
    var poses = CROWD.who.map(function (_, n) { return poseOf(n, t); }), key = poses.join('|');
    if (key === posed) return;
    posed = key;
    var cells = wall.slice();
    CROWD.who.forEach(function (p, n) {
      var rows = CROWD.sprites[p[1]], wd = rows[0].length, ht = rows.length, up = poses[n][0], arm = poses[n][1], fig = {};
      for (var y = 0; y < ht; y++) for (var x = 0; x < wd; x++) if (rows[y][x] !== '.') fig[x + ',' + y] = rows[y][x];
      if (arm) {
        // the arm leaves the side and goes up beside the head; the hand swings out and back
        var kid = p[1] === 'c', side = kid ? 4 : 5, sh = kid ? 3 : 4, hand = side + arm;
        if (p[1] === 'd') { delete fig['6,0']; delete fig['6,1']; delete fig['6,2']; }
        for (var d = sh; d < sh + 3; d++) if (fig[side + ',' + d] === 'S') delete fig[side + ',' + d];
        fig[side + ',' + (sh - 1)] = 'T'; fig[(side + 1) + ',' + (sh - 2)] = 'T'; fig[hand + ',' + (sh - 3)] = 'S'; fig[hand + ',' + (sh - 4)] = 'S';
      }
      function put(x, y, id) {
        x = Math.round(p[0]) + (p[4] ? wd - 1 - x : x); y = CH - ht + y - up;
        if (x >= 0 && x < CW && y >= 0 && y < CH) cells[y * CW + x] = id;
      }
      var k, q;
      for (k in fig) { q = k.split(','); [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (s) { if (!fig[(+q[0] + s[0]) + ',' + (+q[1] + s[1])]) put(+q[0] + s[0], +q[1] + s[1], 4); }); }
      for (k in fig) { q = k.split(','); put(+q[0], +q[1], fig[k] === 'K' ? 4 : fig[k] === 'T' ? p[2] : p[3]); }
    });
    var data = new Uint8Array(CW * CH * 4);
    cells.forEach(function (id, n) { var c = PAL[id]; data[n * 4] = c[0]; data[n * 4 + 1] = c[1]; data[n * 4 + 2] = c[2]; data[n * 4 + 3] = id * 12; });
    gl.texSubImage2D(gl.TEXTURE_2D, 0, CX, CY, CW, CH, gl.RGBA, gl.UNSIGNED_BYTE, data);
  }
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
      '<span class="flip"><i class="say is-stop a"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>' + esc(ductT('Stop this one')) + '</i></span></div></div>';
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
    '<div class="notes"><div class="nstack">' + notes + '<div class="ncount">' + esc(ductT('Win new customers, not just clicks')) + '</div></div></div>' +
    '</div>';
  var wdom = world.firstChild;
  var frame = document.createElement('div'); frame.className = 'film-frame';
  // the beats' own words move into the frame: one copy of every line, still in the page's reading order
  beats.forEach(function (b) { frame.appendChild(b); });
  // The rail: pause, one button a beat, and the way past. It follows the first beat in the reading order, so
  // Download is still the first thing a keyboard reaches. Each button is named by its beat's own heading.
  var rail = document.createElement('nav'); rail.className = 'film-rail'; rail.setAttribute('aria-label', ductT('The story'));
  function railButton(cls, text, act) {
    var b = document.createElement('button'); b.type = 'button'; b.className = cls;
    var t = document.createElement('span'); t.textContent = text; b.appendChild(t);
    b.addEventListener('click', act); rail.appendChild(b); return b;
  }
  function togglePause() {
    paused = !paused; wake();
    [pauseBtn, farPause].forEach(function (b) { b.setAttribute('aria-pressed', String(paused)); });
  }
  var pauseBtn = railButton('film-pause', ductT('Pause the motion'), togglePause);
  // the rail leaves with the story, but the town goes on moving behind the sections after it, so its pause does too
  var farPause = document.createElement('button'); farPause.type = 'button'; farPause.className = 'hk-pause film-far-pause'; farPause.hidden = true;
  farPause.setAttribute('aria-label', ductT('Pause the motion')); farPause.addEventListener('click', togglePause);
  [pauseBtn, farPause].forEach(function (b) { b.setAttribute('aria-pressed', String(!!(was && was.paused))); });
  // The stops: where the story rests, as [beat, film percent]. On a phone the fourth beat is two screens, before
  // the press and after it, so the story can wait there for the reader's answer.
  var STOPS = phone ? [[0, 0], [1, 20.5], [2, 35.5], [3, 50], [3, 64], [4, 73.5], [5, 89.5]]
    : beats.map(function (b, n) { return [n, null]; });   // filled in below, from the wide screen's own times
  var ASK = 3, DONE = 4;   // the two halves of the fourth beat, on a phone
  var PAUSED = [ductT('Paused.'), ductT('$610 a month stays with you.')];
  var dots = STOPS.map(function (s, n) {
    var name = phone && n === DONE ? PAUSED.join(' ') : beats[s[0]].querySelector('h1, h2').textContent.trim();
    return railButton('film-dot', name, function () { seek(s[1], !paused && Math.abs(n - at) === 1); });
  });
  railButton('film-skip', ductT('Skip the story'), function () {
    var h = first && first.querySelector('h2'); if (!h) return;
    h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true });
    cut = true; window.scrollTo({ top: window.pageYOffset + first.getBoundingClientRect().top, behavior: 'instant' });
  });
  frame.insertBefore(rail, beats[1]);
  var cur = document.createElement('span'); cur.className = 'cur'; cur.setAttribute('aria-hidden', 'true');
  cur.innerHTML = '<svg viewBox="0 0 24 24" width="26" height="26"><path d="M5 3l14 8.5-6.2 1.3 3.6 6.6-2.6 1.4-3.6-6.7L5.6 18.6z" fill="#14171c" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg>';
  var cap4 = beats[3].querySelector('.hb-cap'); if (cap4) cap4.appendChild(cur);
  stage.appendChild(canvas); stage.appendChild(world); stage.appendChild(frame);
  var gaps = [], paid = null, undo = [];
  if (phone) phoneCut();
  // The phone's own parts. A gap in each beat's words is where its picture shows; the card's buttons are real; the
  // heading becomes the answer; and the subscriptions land on the picture, at the size of a phone's notifications.
  // `undo` puts the page's markup back if the stills return.
  function phoneCut() {
    beats.forEach(function (b) {
      var gap = document.createElement('div'); gap.className = 'hb-gap'; gap.setAttribute('aria-hidden', 'true');
      var cap = b.querySelector('.hb-cap'); cap.insertBefore(gap, cap.querySelector('h1, h2').nextSibling); gaps.push(gap);
    });
    gaps[5].appendChild(world.querySelector('.notes'));
    var h = beats[3].querySelector('h2'); paid = document.createElement('p'); paid.className = 'hb-paid';
    paid.innerHTML = esc(PAUSED[0]) + ' <em>' + esc(PAUSED[1]) + '</em>'; 
    // both headings sit in one cell, as tall as the taller, in every language
    var ask = document.createElement('div'); ask.className = 'hb-ask'; h.parentNode.insertBefore(ask, h); ask.appendChild(h); ask.appendChild(paid);
    var btns = beats[3].querySelector('.hb-card-btns'), done = beats[3].querySelector('.hb-card-done');
    [btns, done].forEach(function (el) { el.removeAttribute('aria-hidden'); undo.push(function () { el.setAttribute('aria-hidden', 'true'); }); });
    function real(span, act) {
      var b = document.createElement('button'); b.type = 'button'; b.className = span.className; b.textContent = span.textContent;
      b.addEventListener('click', act); span.parentNode.replaceChild(b, span);
      undo.push(function () { b.parentNode.replaceChild(span, b); });
    }
    real(btns.children[0], function () { seek(STOPS[DONE + 1][1], false); });   // no: nothing changes, the story goes on
    real(btns.children[1], function () { seek(STOPS[DONE][1], true); });
    real(done.querySelector('.hb-card-undo'), function () { seek(STOPS[ASK][1], true); });
    undo.push(function () { ask.parentNode.insertBefore(h, ask); h.style.opacity = ''; gaps.concat(ask).forEach(function (el) { el.remove(); }); });
  }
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
  var farHold = document.createElement('div'); farHold.className = 'film-far'; farHold.appendChild(farPause); runEl.insertBefore(farHold, out.nextSibling);
  // the film's styles hang off .film-on: on the run for the stage and the beats in it, on the story for its height
  runEl.classList.add('film-on'); story.classList.add('film-on');
  if (phone) { runEl.classList.add('film-phone'); }
  refocus(hadFocus);
  function refocus(el) { if (el && el !== document.activeElement && document.contains(el)) el.focus({ preventScroll: true }); }
  var anims = [];

  // the animations that belong to an act (below) take its clock; the rest take the scroll's
  var clocks;

  // ── size: the drawing is 1440 x 900; the frame keeps its height and the world widens to fill the screen ──
  // On a phone nothing is scaled: the words are the page's own sizes, and each beat's picture fills what they leave.
  var W = 0, H = 0, k = 1, VW = 1440, VH = 900, bands = [], sharp = 1;
  // A phone's height changes as its browser bars come and go, which is no reason to leave; turning it on its side is.
  // Asked of the media queries and not of the old size: Safari updates the two at different moments of a turn
  function fits() { return tall.matches || !sideways.matches; }
  function resize() {
    W = stage.clientWidth; H = stage.clientHeight;
    k = phone ? 1 : Math.min(W / 1440, H / 900); VW = W / k; VH = H / k;
    var dpr = sharp * Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(2.8e6 / (W * H)));
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(U.uRes, canvas.width, canvas.height); gl.uniform2f(U.uView, VW, VH);
    if (phone) {
      bands = gaps.map(function (g) {
        var top = 0;
        for (var el = g; el && el !== frame; el = el.offsetParent) top += el.offsetTop;
        return [top, top + g.offsetHeight];
      });
      dirty = true; return;
    }
    var fx = (W - 1440 * k) / 2, fy = (H - 900 * k) / 2;
    frame.style.transform = 'translate(' + fx.toFixed(1) + 'px,' + fy.toFixed(1) + 'px) scale(' + k.toFixed(4) + ')';
    // the rail lives in the frame for its reading order, but keeps its own size at the screen's right edge
    rail.style.left = ((W - 8 - fx) / k).toFixed(1) + 'px'; rail.style.top = ((H / 2 - fy) / k).toFixed(1) + 'px';
    rail.style.transform = 'scale(' + (1 / k).toFixed(4) + ') translate(-100%, -50%)';
    dirty = true;
  }

  // ── the film's clock, from the scroll ──
  // THE STORYBOARD. One row a moment: where it ends in the film (percent), how much scroll it gets (percent of a
  // screen), and the least time it takes to play (seconds), however hard the swipe. Moments that carry the story
  // get room; travel between them does not. Change the pacing here and nowhere else.
  var SWIPE = 60;   // how far apart the phone's stops are: close enough that the browser always snaps to one
  var STORY = [
    [12, 40, 0.35],      // 1 the promise: read it
    [20, 55, 0.8],      //   travel: the water runs out along the aqueduct
    [27, 40, 0.6],      // 2 some of it never arrives: read it
    [35, 55, 0.8],      //   travel: down to the leak
    [44, 45, 0.6],      // 3 one ad took $610: read it
    [49.5, 35, 0.55],    //   the question arrives; the camera is already there, so this is short
    [65, 125, 4.2],     // 4 which ad to stop, the press, and what it does: plays by itself (see ACTS), this is the room to watch it
    [73, 55, 0.8],      //   travel: out to the town
    [81, 45, 0.6],      // 5 do more of what works: read it
    [89, 55, 0.8],      //   travel: in to the square
    [97, 70, 2.4]       // 6 the subscriptions: they arrive by themselves (see ACTS), this is the room to watch them
  ];
  // The phone's storyboard: a swipe to each stop, all the same length, so one swipe is always one beat.
  if (phone) STORY = STOPS.slice(1).map(function (s, n) { return [s[1], SWIPE, n === ASK ? 0.4 : 1.1]; });
  // Two moments play out, they are not travel: the press (the card is read, the cursor comes and approves, the
  // card answers, the leak closes, the ad goes to Paused), and the customers it brings (the subscriptions land, the tanks fill, the town cheers). Scrolling
  // reaches them; from there each runs on the clock, whether the page moves or not. `from` and `to` are film
  // percent, `rate` percent a second. Scrolling back to before one undoes it, quicker.
  var ACTS = [
    { from: 49.5, to: 62.2, rate: 2.6, at: 0, names: /^(cur4|rip4|go4|ask4|done4|swt|swk|shake|before2|after2)$/ },
    { from: 89, to: 96.2, rate: 1.9, at: 0, names: /^(nt\d|ncount)$/ }
  ];
  if (phone) ACTS[0].from = PRESS - 0.6;   // the reader pressed, or swiped on: no cursor has to travel first
  // Parts of the ad's card are `display: none` from far off, and a browser makes new animations for what comes
  // back. So they are collected again whenever the camera's distance class changes: driving the old ones left the
  // switch on Enabled for good.
  function collect() {
    anims = stage.getAnimations ? stage.getAnimations({ subtree: true }).filter(function (a) { return a.animationName; }) : [];
    clocks = anims.map(function (a) { return ACTS.filter(function (c) { return c.names.test(a.animationName); })[0]; });
  }
  function setTimes(pct) {
    for (var a = 0; a < anims.length; a++) { try { anims[a].currentTime = (clocks[a] ? clocks[a].at : pct) * 300; } catch (e) {} }
  }
  collect();
  var UNDO = 9;
  function play(act, pct, dt) {
    var still = window.__filmT != null || pct < act.from;
    if (window.__filmT != null || (still && (cut || paused))) return pct;
    if (still) return Math.max(pct, act.at - UNDO * dt / 1000);
    if (paused || (cut && pct > act.to)) return act.to;   // jumped past it: it has happened
    return Math.min(act.to, Math.max(act.at, act.from) + act.rate * dt / 1000);
  }
  // the same point in three measures: 0 film percent, 1 scroll, 2 seconds
  var MARKS = [[0, 0, 0]];
  STORY.forEach(function (m, n) { var q = MARKS[n]; MARKS.push([m[0], q[1] + m[1], q[2] + m[2]]); });
  var LAST = MARKS[MARKS.length - 1], SCROLL = LAST[1], SECS = LAST[2];
  function conv(v, from, to) {
    for (var n = 1; n < MARKS.length; n++) {
      var a = MARKS[n - 1], z = MARKS[n];
      if (v <= z[from] || n === MARKS.length - 1) return a[to] + (z[to] - a[to]) * Math.min(1, Math.max(0, (v - a[from]) / (z[from] - a[from])));
    }
  }
  story.style.height = (100 + SCROLL) + 'vh';
  if (phone) STOPS.forEach(function (s, n) {
    var el = document.createElement('i'); el.className = 'film-stop'; el.style.top = n * SWIPE + 'vh'; story.appendChild(el);
    undo.push(function () { el.remove(); });
  });
  // when each beat's words start to arrive, and when they are all there
  var COME = BEATS.map(function (z, n) { return n === 3 ? 47 : z[3]; }), FULL = [0, 20, 35, 49.5, 73, 89];
  function ease(u) { return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2; }
  // While a beat holds, the camera keeps closing in a little, so every bit of scroll moves the picture: a hold
  // that stood still was a screen of scrolling with no answer, and a gentle hand took it for a stuck page.
  // It ends on the beat's drawn framing (the first starts on it), so it never closes in on the words.
  var PUSH = 0.0011;   // per hundredth of a screen scrolled, so it moves as steadily in a slow moment as in a quick one
  function holdAt(b, pct) {
    var z = BEATS[b], here = conv(pct, 0, 1);
    return [z[0], z[1], z[2] * Math.exp(PUSH * (here - conv(b === 0 ? z[3] : z[4], 0, 1)))];
  }
  function camAt(pct) {
    for (var b = 0; b < BEATS.length; b++) {
      var z = BEATS[b];
      if (pct <= z[4]) {
        if (pct >= z[3] || b === 0) return holdAt(b, pct);
        // a softer curve than ease(): the scroll is the clock here, and a flat start would be another dead stretch
        var v = (pct - BEATS[b - 1][4]) / (z[3] - BEATS[b - 1][4]), u = v * v * (3 - 2 * v), a = holdAt(b - 1, BEATS[b - 1][4]); z = holdAt(b, z[3]);
        return [a[0] + (z[0] - a[0]) * u, a[1] + (z[1] - a[1]) * u, Math.exp(Math.log(a[2]) + (Math.log(z[2]) - Math.log(a[2])) * u)];
      }
    }
    return holdAt(BEATS.length - 1, Math.min(pct, 97));
  }
  // ── the phone's camera and words ──
  // What each beat's picture must hold, in world px: [x, y of the middle, width, height]. It is fitted into the gap
  // between the beat's words, so a short phone and a tablet both see all of it. One arch, not eight: the wide
  // shots of the big screen would make the tiles too small to see.
  var CLOSE = [[500, 715, 500, 340], [1900, 985, 1040, 560], [1900, 990, 440, 470], [1900, 990, 440, 470], [5560, 925, 780, 620], [4740, 950, 1340, 620]];
  function closeUp(b) {
    var c = CLOSE[b], top = bands[b][0], end = bands[b][1], tall = end - top;
    // on a very short screen it stays close and shows less, rather than small; the leak keeps its crack in view
    var s = Math.max(Math.min(W / c[2], tall / c[3]), W / (1.35 * c[2])), y = c[1];
    if ((b === 2 || b === 3) && tall / s < c[3]) y = c[1] - c[3] / 2 + tall / s / 2;
    return [c[0], y - ((top + end) / 2 - VH / 2) / s, s, top, end];
  }
  // between two stops: 0 at the first, 1 at the second, with a soft start and landing
  function between(q) { var n = Math.min(STOPS.length - 2, Math.floor(q)), u = Math.min(1, q - n); return [n, u * u * (3 - 2 * u)]; }
  function camPhone(q) {
    var p = between(q), a = closeUp(STOPS[p[0]][0]), z = closeUp(STOPS[p[0] + 1][0]), u = p[1];
    var out = a.map(function (v, n) { return v + (z[n] - v) * u; });
    out[2] = Math.exp(Math.log(a[2]) + (Math.log(z[2]) - Math.log(a[2])) * u);
    // the centre is moved by the band's own place on the screen, at the scale of the moment
    var mid = function (c) { return c[1] + ((c[3] + c[4]) / 2 - VH / 2) / c[2]; };
    out[1] = mid(a) + (mid(z) - mid(a)) * u - ((out[3] + out[4]) / 2 - VH / 2) / out[2];
    return out;
  }
  // one beat's words are gone before the next one's come
  function capPhone(b, q) {
    var d = 9, way = 0;
    STOPS.forEach(function (s, n) { if (s[0] === b && Math.abs(q - n) < Math.abs(d)) d = q - n; });
    if (b === 3 && q > ASK && q < DONE) d = 0;
    way = Math.min(1, Math.max(0, (0.48 - Math.abs(d)) / 0.3));
    return [way, (d > 0 ? -10 : 10) * (1 - way)];
  }
  // a beat's words come in from COME to FULL, hold, and leave over 2.5%; the first is there from the start
  function capAt(b, pct) {
    var a = COME[b], z = BEATS[b][4];
    if (b > 0 && pct < a) return [0, 10];
    if (b > 0 && pct < FULL[b]) { var u = (pct - a) / (FULL[b] - a); return [u, 10 * (1 - u)]; }
    if (pct <= z - 1 || b === BEATS.length - 1) return [1, 0];
    if (pct < z + 1.5) { var v = (pct - (z - 1)) / 2.5; return [1 - v, -6 * v]; }
    return [0, -6];
  }
  // where the scroll is in the story, in the storyboard's seconds
  function target() {
    if (window.__filmT != null) return conv(window.__filmT / 300, 0, 2);
    var r = story.getBoundingClientRect(), run = r.height - H;
    return conv((run > 0 ? Math.min(1, Math.max(0, -r.top / run)) : 0) * SCROLL, 1, 2);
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
  function farCam() { var s = phone ? Math.min(0.27, Math.max(0.2, W / 1750)) : 0.27; return [4740, GROUND - (VH / 2 - 14) / s, s]; }
  // the last beat's words, its cards and the rail leave together, and only as the next section reaches the bottom
  // of the screen: .film-out is 55vh tall, so that is when the pull-back is a little past half way
  var OUT = phone ? [0.06, 0.32] : [0.35, 0.7];   // on a phone .film-out is shorter, so the next section is near
  var sec = target(), o = outAt(), t0 = performance.now(), raf = 0, live = true, dirty = true, shown = -1, still = false;
  var paused = !!(was && was.paused), resting = false, cut = true, gone = false, at = -1, clock = 0, last = t0;
  // A phone that cannot keep up gets a softer picture, twice at most, rather than a slow one
  var slow = 0, seen = 0;
  function easeOff(dt) {
    if (sharp < 0.5 || dt >= 100) return;   // a frame that long is a pause, not a slow phone
    slow += dt; if (++seen < 30) return;
    if (slow / seen > 40) { sharp *= 0.7; resize(); }
    slow = seen = 0;
  }
  function draw(now) {
    raf = 0;
    if (gone) return;
    // past the story the town is far off and the page is for reading: it lives on at about 25 frames a second
    if (resting && now - last < 38) { raf = requestAnimationFrame(draw); return; }
    var goal = target();
    var dt = Math.min(100, Math.max(0, now - last)); last = now;
    if (phone && !window.__filmSoft && !resting) easeOff(dt);
    if (!paused) clock += dt;   // the water's time; it stands still while paused
    // Ease toward the scroll so a notch of the wheel glides instead of jumping. Timed, so a 120 Hz screen gets the
    // same film as a 60 Hz one; tighter in a glide, which is smooth already, so words and page arrive together.
    var follow = 1 - Math.exp(-dt / (gliding ? 25 : 60)), step = (goal - sec) * follow;
    if (cut || paused || window.__filmT != null) step = paused && !cut ? step : goal - sec;
    else if (!gliding) {
      // The storyboard's seconds are a speed limit: going on, no moment plays faster than its row says. Going back
      // is quicker, and a jump by key or scrollbar that leaves the film far behind is caught up with at once.
      var limit = dt / 1000 * (goal > sec ? (swiping || goal - sec < 2 ? 1 : (goal - sec) * 2) : Math.max(2.5, (sec - goal) * 2));
      step = Math.max(-limit, Math.min(limit, step));
    }
    sec += step;
    if (Math.abs(goal - sec) < 0.004) sec = goal;
    var pct = conv(sec, 2, 0), ms = pct * 300;
    ACTS.forEach(function (a) { a.at = play(a, pct, dt); });   // before `cut` is cleared below
    var act = ACTS[0].at, won = ACTS[1].at;
    if (swiping && !gliding && !paused) holdBack(now);
    var og = outAt(), ostep = (og - o) * (cut || window.__filmOut != null ? 1 : follow);
    if (leaving && !cut) ostep = Math.min(ostep, dt / 800);   // the pull-back has its own least time, like a moment
    o += ostep; cut = false; if (Math.abs(og - o) < 0.002) o = og;
    var q = phone ? conv(pct, 0, 1) / SWIPE : 0;
    var cam = phone ? camPhone(q) : camAt(pct), picTop = cam[3], ko = ease(Math.min(1, o / 0.9));
    if (phone) {
      // the picture is a band between the words; as the town pulls back it opens to the whole screen
      var top = cam[3] * (1 - ko), low = cam[4] + (H - cam[4]) * ko, dp = canvas.height / H;
      gl.disable(gl.SCISSOR_TEST); gl.clearColor(1, 1, 1, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.enable(gl.SCISSOR_TEST);
      gl.scissor(0, Math.round((H - low) * dp), canvas.width, Math.round((low - top) * dp));
      world.style.clipPath = 'inset(' + top.toFixed(1) + 'px 0 ' + (H - low).toFixed(1) + 'px)';
    }
    if (ko > 0) {
      var f = farCam();
      cam = [cam[0] + (f[0] - cam[0]) * ko, cam[1] + (f[1] - cam[1]) * ko, Math.exp(Math.log(cam[2]) + (Math.log(f[2]) - Math.log(cam[2])) * ko)];
    }
    gl.uniform1f(U.uHaze, 0.6 * ko);
    canvas.style.opacity = (1 - 0.4 * ease(veilAt())).toFixed(3);
    var left = Math.min(1, Math.max(0, (OUT[1] - o) / (OUT[1] - OUT[0])));   // what the pull-back has left of the last beat
    world.style.opacity = left.toFixed(3);
    setTimes(pct);
    var leak = act < PRESS + 0.3 ? 1 : act < PRESS + 4.8 ? 1 - (act - PRESS - 0.3) / 4.5 : 0;
    people(pct, won, clock);
    gl.uniform1f(U.uT, clock / 1000);
    gl.uniform3f(U.uCam, cam[0], cam[1], cam[2]);
    gl.uniform1f(U.uLeak, leak);
    gl.uniform1f(U.uFill, won < 60 ? 0.3 : won < 86 ? 0.3 + 0.25 * (won - 60) / 26 : won < 95 ? 0.55 + 0.45 * (won - 86) / 9 : 1);
    gl.uniform1f(U.uFill2, won < 70 ? 0.6 : won < 86 ? 0.6 + 0.12 * (won - 70) / 16 : won < 93.5 ? 0.72 + 0.28 * (won - 86) / 7.5 : 1);
    var gk = pct < 82 ? 0 : pct < 87 ? ease((pct - 82) / 5) : 1;
    var gx = -60 + 540 * gk, gy = 30 + 325 * gk;
    if (phone) { gx = 0; gy = picTop * 1440 / VW; }   // the top left corner of the picture
    // as the town pulls back, the warm light drifts to the middle, where the close's button will be
    gl.uniform2f(U.uGlow, gx + (VW / 2 * 1440 / VW - gx) * ko, gy + (300 * (phone ? 1440 / VW : 1) - gy) * ko);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    var near = cam[2] < 0.65 ? 'wdom far' : cam[2] < 1.1 ? 'wdom mid' : 'wdom near';
    if (wdom.className !== near) { wdom.className = near; collect(); setTimes(pct); }
    wdom.style.setProperty('--ls', (Math.min(1.05, Math.max(0.84, cam[2] * 1.15)) / cam[2]).toFixed(3));
    wdom.style.transform = 'translate(' + (k * (VW / 2 - cam[0] * cam[2])).toFixed(1) + 'px,' + (k * (VH / 2 - cam[1] * cam[2])).toFixed(1) + 'px) scale(' + (k * cam[2]).toFixed(4) + ')';
    var on = -1;
    for (var b = 0; b < beats.length; b++) {
      var s = phone ? capPhone(b, q) : capAt(b, pct);
      if (b === beats.length - 1 && o > 0) { s = [s[0] * left, -14 * (1 - left)]; }
      beats[b].style.opacity = s[0].toFixed(3);
      beats[b].style.transform = s[1] ? 'translateY(' + s[1].toFixed(1) + 'px)' : '';
      if (s[0] > 0.5) on = b;
    }
    if (on !== shown) {
      for (var j = 0; j < beats.length; j++) beats[j].classList.toggle('is-on', j === on);
      shown = on;
    }
    var here = 0;
    if (phone) {
      here = Math.round(q);
      // the heading answers once the leak has stopped; the buttons that can be pressed are the ones that show
      var said = Math.min(1, Math.max(0, (act - 60.4) / 1.2)), ask = beats[3].querySelector('h2');
      ask.style.opacity = Math.max(0, 1 - 2 * said); paid.style.opacity = Math.max(0, 2 * said - 1);
      beats[3].classList.toggle('is-done', act > PRESS + 1);
    } else while (here < BEATS.length - 1 && pct >= COME[here + 1]) here++;
    if (here !== at) {
      at = here;
      dots.forEach(function (d, n) { if (n === at) d.setAttribute('aria-current', 'step'); else d.removeAttribute('aria-current'); });
    }
    rail.style.opacity = left.toFixed(3);
    rail.style.visibility = o >= OUT[1] ? 'hidden' : '';
    dirty = false;
    // the water runs and the people move for as long as any of it is on screen; only the pause button stops them
    resting = sec === goal && o === og && o >= 1;
    still = sec === goal && o === og && paused;
    farPause.hidden = o < OUT[1];
    if (live && !still) raf = requestAnimationFrame(draw);
  }
  function wake() { if (!raf && live && !gone) raf = requestAnimationFrame(draw); }
  listen(window, 'scroll', wake, { passive: true });
  var watch = null;
  if ('IntersectionObserver' in window) {
    watch = new IntersectionObserver(function (es) { live = es[0].isIntersecting; if (live) wake(); }, { rootMargin: '200px 0px' }); watch.observe(runEl);
  }

  // ── coming to rest on a beat ──
  // where a beat rests: its words are fully in, and everything it has to show is still ahead
  function restAt(b) { return b === 0 ? 0 : FULL[b] + 0.5; }
  if (!phone) STOPS.forEach(function (s) { s[1] = restAt(s[0]); });
  // the page at stop n on a phone is a whole number of swipes down; the browser snaps to the same places
  function yAt(pct) { var r = story.getBoundingClientRect(); return window.pageYOffset + r.top + conv(pct, 0, 1) / SCROLL * (r.height - H); }
  if (window.__filmSoft) window.__filmY = yAt;   // for the tests: where on the page a moment of the film is
  // A swipe may run ahead of the film by this much of a screen, and the rest of its momentum is let go: the stage
  // is pinned, so nothing on screen jumps. Without this a hard swipe is four beats further on before the first has
  // played. Only a wheel or a finger is held. Keys, the scrollbar, links, the rail and assistive tools go anywhere.
  var LEAD = 0.4;
  // A swipe that starts in the story and runs out of it lands where the next section can be read, and the rest of
  // it is let go: the hand has been pushing against the story, and would fling the page when the story ends. The
  // next swipe is free, and so is one that just keeps going.
  var LAND = 0.85, leaving = false, landed = 0;
  function holdBack(now) {
    var r = story.getBoundingClientRect(), end = r.height - H, most;
    if (SECS - sec > 0.1) most = Math.min(end, conv(sec, 2, 1) / SCROLL * end + LEAD * H);
    else if (leaving) {
      most = end + Math.min(LAND, o + LEAD) * H;
      if (o > LAND - 0.03) { if (!landed) landed = now; if (now - landed > 600) leaving = false; }
    } else return;
    if (-r.top <= most + 1) return;
    window.scrollTo({ top: window.pageYOffset + r.top + most, behavior: 'instant' });
    lastY = window.pageYOffset;   // our own correction is not the reader turning back
  }
  function newSwipe() { leaving = outAt() < LAND - 0.1; landed = 0; }
  function yOut(v) { return window.pageYOffset + out.getBoundingClientRect().top - H + v * H; }
  function seek(pct, glide) {
    stopGlide();
    // on a phone the browser draws the glide: it owns the snapping, and would fight one drawn here
    if (glide && phone) return window.scrollTo({ top: Math.round(yAt(pct)), behavior: 'smooth' });
    if (glide) return glideTo(yAt(pct), conv(pct, 0, 2));
    cut = true; window.scrollTo({ top: Math.round(yAt(pct)), behavior: 'instant' }); wake();
  }
  // Every stretch of the film where something is half way: [from, to], and where to rest going back and on. It is
  // the words between beats; inside a beat the acts finish by themselves. home-film.spec.js stops all along the
  // film and fails on anything left half shown.
  var HALF = [];
  for (var g = 0; g < BEATS.length - 1; g++) HALF.push([BEATS[g][4] - 1, FULL[g + 1], BEATS[g][4] - 1.5, restAt(g + 1)]);
  // The glide is drawn here and not left to `behavior: 'smooth'`, which covers the same distance at up to 100px a
  // frame: after a gentle scroll that is a yank. This one leaves and arrives slowly, and any input ends it.
  var gliding = 0;
  // Inside the story it plays the storyboard's moments at their own pace; past it, it is a plain move down the page.
  function glideTo(to, toSec) {
    var from = window.pageYOffset, t = performance.now(), s0 = target(), far = toSec == null ? 0 : toSec - s0;
    var ms = toSec == null ? Math.min(1100, 500 + Math.abs(to - from) * 0.6) : Math.max(450, Math.abs(far) * (far > 0 ? 1250 : 700));
    (function step(now) {
      var u = Math.min(1, Math.max(0, (now - t) / ms)), e = 0.5 - Math.cos(Math.PI * u) / 2;
      window.scrollTo({ top: u === 1 ? Math.round(to) : toSec == null ? from + (to - from) * e : yAt(conv(s0 + far * e, 2, 0)), behavior: 'instant' });
      gliding = u < 1 ? requestAnimationFrame(step) : 0;
    })(t);
  }
  function stopGlide() { if (!gliding) return false; cancelAnimationFrame(gliding); gliding = 0; return true; }
  // Only a wheel, a scroll key or a finger arms this. A scrollbar, a link, find-in-page and a screen reader's
  // own moves put the page where someone chose, so it stays there.
  var armed = false, held = false, swiping = false, lastWheel = -1e9, lastHand = -1e9, lastDelta = 0, rest = 0, lastY = window.pageYOffset, down = true;
  // ms without movement before the page glides on: longer than the pauses inside a slow scroll. Someone who
  // scrolls out of a glide wants the wheel to themselves, so the next one waits longer.
  var REST = 350, REST_AFTER_TAKEOVER = 1200, wait = REST;
  function settle() {
    if (held || !armed) return;
    if (phone) {
      // scroll-snap settles the beats. The way out of the story is longer than it reaches, and half way there is an
      // empty screen, so a swipe that stops in it goes on to the next section, or back to the last beat
      armed = false; wait = REST;
      var edge = first && first.getBoundingClientRect().top - 30, begun = outAt();
      if (paused || calm.matches || !first || begun < 0.03 || edge < 2) return;
      return window.scrollTo({ top: down ? window.pageYOffset + edge : Math.round(yAt(STOPS[STOPS.length - 1][1])), behavior: 'smooth' });
    }
    // let the film finish what the swipe asked for before taking it any further
    if (!paused && Math.abs(target() - sec) > 0.05) { rest = setTimeout(settle, 60); return; }
    armed = swiping = leaving = false; wait = REST;
    if (gone || paused || calm.matches) return;
    var pct = conv(target(), 2, 0), v = outAt();
    // on past the end of the fade, to where the next section's heading can be read
    if (v > OUT[0] && v < 0.78) return glideTo(Math.round(yOut(down ? 0.85 : OUT[0] - 0.05)));
    for (var h = 0; h < HALF.length; h++) {
      if (pct > HALF[h][0] && pct < HALF[h][1]) return seek(HALF[h][down ? 3 : 2], true);
    }
  }
  function soon() { clearTimeout(rest); if (armed) rest = setTimeout(settle, wait); }
  function arm() { if (stopGlide()) wait = REST_AFTER_TAKEOVER; armed = true; soon(); }
  listen(window, 'scroll', function () {
    var y = window.pageYOffset;
    // half a screen at once, with no wheel or finger behind it, is a link, find-in-page or a screen reader: that
    // move is not part of the swipe before it, so it is neither held back nor settled,
    // and the film cuts to it
    if (!held && !gliding && Math.abs(y - lastY) > H * (phone ? 1.2 : 0.5) && performance.now() - lastWheel > 250) { armed = swiping = leaving = false; cut = true; }
    if (y !== lastY) down = y > lastY;
    lastY = y; soon();
  }, { passive: true });
  listen(window, 'wheel', function (e) { if (!e.ctrlKey && e.deltaY) {
      // a pause, or a push well above the fading momentum, is a new swipe. A push counts only once the page has
      // landed: a busy page merges wheel events, and a merged one looks like a push
      var t = e.timeStamp, d = Math.abs(e.deltaY);   // when the hand moved, which on a busy page is earlier than now
      if (t - lastHand > 120 || (d > lastDelta * 1.6 + 20 && (landed || !leaving))) newSwipe();
      lastHand = t; lastDelta = d; lastWheel = performance.now();
      arm(); swiping = !phone;
    } }, { passive: true });
  listen(window, 'keydown', function (e) {
    swiping = leaving = false;
    // with a modifier held these belong to the browser or a screen reader
    if (!e.ctrlKey && !e.altKey && !e.metaKey && /^(ArrowUp|ArrowDown|PageUp|PageDown| )$/.test(e.key)) arm();
  });
  listen(window, 'touchstart', function () { held = true; swiping = !phone; newSwipe(); if (stopGlide()) wait = REST_AFTER_TAKEOVER; }, { passive: true });
  listen(window, 'pointerdown', function (e) { if (e.pointerType !== 'touch') swiping = leaving = false; stopGlide(); }, { passive: true });
  ['touchend', 'touchcancel'].forEach(function (t) {
    listen(window, t, function (e) { held = e.touches.length > 0; arm(); }, { passive: true });
  });

  // A flick on a phone carries the page to the next stop by itself. A slow drag has no momentum, and the browser
  // would pull it back to where it started, again and again: the page feels stuck. So a drag that was clearly
  // meant goes on to the next stop the way the finger was going. The snapping is off while a finger drags slowly,
  // because Safari picks its snap the moment the finger lifts and lets nothing overrule it.
  var MEANT = 0.06, FLICK = 0.4;   // of a screen; and px a ms, above which the browser's own momentum takes it
  var touch = null, back = 0;
  function snap(on) { document.documentElement.classList.toggle('film-snap', on && !gone); }
  function stopNow() { return conv(target(), 2, 1) / SWIPE; }
  function goTo(n) {
    var y = window.pageYOffset, to = n < STOPS.length ? Math.round(yAt(STOPS[n][1])) : first ? Math.round(y + first.getBoundingClientRect().top - 30) : y;
    window.scrollTo({ top: to, behavior: 'smooth' });
    // the snapping comes back once the page is there, or it would cut the glide short
    var tries = 0;
    clearInterval(back);
    back = setInterval(function () { if (Math.abs(window.pageYOffset - to) < 2 || ++tries > 12) { clearInterval(back); snap(true); } }, 100);
  }
  if (phone) {
    listen(window, 'touchstart', function (e) {
      clearInterval(back);
      var y = e.touches[0].clientY;
      // only inside the story: past it the page scrolls freely
      touch = e.touches.length === 1 && outAt() < 0.03 ? { y: y, stop: Math.round(stopNow()), last: y, from: e.timeStamp, when: e.timeStamp, speed: FLICK } : null;
      if (!touch) snap(true);
    }, { passive: true });
    listen(window, 'touchmove', function (e) {
      if (!touch) return;
      var y = e.touches[0].clientY, dt = e.timeStamp - touch.when;
      if (dt <= 0) return;
      touch.speed = 0.5 * touch.speed + 0.5 * Math.abs(y - touch.last) / dt; touch.last = y; touch.when = e.timeStamp;
      if (e.timeStamp - touch.from > 60) snap(touch.speed >= FLICK);
    }, { passive: true });
    ['touchend', 'touchcancel'].forEach(function (type) {
      listen(window, type, function (e) {
        var t = touch; touch = null;
        if (!t || gone || e.touches.length) return;
        // where the finger lifted: on a busy phone the last moves can be missing
        var moved = t.y - e.changedTouches[0].clientY, meant = Math.abs(moved) >= MEANT * H;
        function on() { var q = Math.round(stopNow()); goTo(moved > 0 ? Math.max(t.stop + 1, q) : Math.max(0, Math.min(t.stop - 1, q))); }
        if (!document.documentElement.classList.contains('film-snap')) return meant ? on() : goTo(t.stop);
        // a flick, or a tap. A flick too weak to get there was pulled back, so it is helped on its way
        if (meant) setTimeout(function () { if (!touch && !gone && outAt() < 0.03 && Math.abs(stopNow() - t.stop) < 0.03) on(); }, 500);
      }, { passive: true });
    });
  }

  // a keyboard reader tabbing to a beat's link is brought to that beat, so the focus is never on a hidden line
  listen(frame, 'focusin', function (e) {
    for (var b = 0; b < beats.length; b++) {
      if (beats[b].contains(e.target)) { if (b !== shown) seek(STOPS.filter(function (s) { return s[0] === b; })[0][1], false); return; }
    }
  });

  // The frame scales to the window, so in it browser zoom cannot enlarge the words. Once the window is too
  // narrow for the film (which is what zooming in does), or reduced motion is turned on, the page goes back to
  // its stills, at the same beat and with the focus where it was.
  function leave() {
    if (gone || (phone ? !wide.matches && fits() && !calm.matches : wide.matches && !calm.matches)) return;
    // `o` as last drawn: measured now, the new window's height would say the last beat was already left
    var r = runEl.getBoundingClientRect(), o1 = o, focus = document.activeElement;
    var keep = r.top >= 0 ? null : o1 > 0 ? after.filter(function (el) { return el.getBoundingClientRect().bottom > 0; })[0] : beats[STOPS[Math.max(0, at)][0]];
    gone = true; stopGlide(); cancelAnimationFrame(raf); clearTimeout(rest); clearInterval(back);
    heard.forEach(function (off) { off(); }); if (watch) watch.disconnect();
    beats.forEach(function (b) { b.style.opacity = b.style.transform = ''; b.classList.remove('is-on'); story.appendChild(b); });
    cur.remove(); story.classList.remove('film-on'); story.style.height = '';
    [story].concat(after).forEach(function (el) { runEl.parentNode.insertBefore(el, runEl); });
    undo.forEach(function (put) { put(); });
    document.documentElement.classList.remove('film-snap');
    runEl.remove(); stills();
    var lose = gl.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext();
    refocus(focus);
    if (keep) window.scrollTo({ top: window.pageYOffset + keep.getBoundingClientRect().top, behavior: 'instant' });
    waitToReturn(Math.max(0, at));
  }
  // The stills are the page for now. When the window has room for the cut that left (the phone is upright again,
  // the zoom is back), that cut returns where the reader is. The place is noted while they read, once the page has
  // been still for a moment, because a turn lays the page out anew and moves it before anyone is told.
  function waitToReturn(stop) {
    var left = placeNow(), place = left, reading = 0, coming = 0;
    heard = [];
    function room() { return !calm.matches && (phone ? !wide.matches && tall.matches : wide.matches); }
    listen(window, 'scroll', function () {
      clearTimeout(reading); reading = setTimeout(function () { if (!room()) place = placeNow(); }, 200);
    }, { passive: true });
    function look() {
      if (!room()) return;
      clearTimeout(reading); clearTimeout(coming);
      coming = setTimeout(function () {
        if (!room()) return;
        heard.forEach(function (off) { off(); });
        // still on the beat the film left from: open on the same screen of it, so an approval given stays given
        film({ place: place, paused: paused, stop: place && left && place.el === left.el ? stop : null });
      }, 150);
    }
    listen(window, 'resize', look); [wide, calm, tall].forEach(function (q) { listen(q, 'change', look); });
  }
  [wide, calm, tall, sideways].forEach(function (q) { listen(q, 'change', leave); });
  listen(window, 'resize', function () { if (gone) return; resize(); wake(); });
  resize();
  if (was && was.place) open(was.place, was.stop);
  function open(place, stop) {
    var b = beats.indexOf(place.el), box = place.el.getBoundingClientRect();
    if (b < 0) return window.scrollTo({ top: Math.round(window.pageYOffset + box.top + place.through * box.height), behavior: 'instant' });
    seek((stop != null ? STOPS[stop] : STOPS.filter(function (s) { return s[0] === b; })[0])[1], false);
  }
  // last, once everything has its height: the browser keeps hold of what it first snapped to while a page moves
  if (phone) document.documentElement.classList.add('film-snap');
  wake();
})();
