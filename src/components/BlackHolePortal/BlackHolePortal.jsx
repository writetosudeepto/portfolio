import React, { useEffect, useRef } from 'react';
import { createBlackHoleRenderer } from './blackHoleRenderer';
import { FED_EVENT } from './feedHole';
import { createPlanetSnack } from './planetSnack';
import { snapshotElement, snapshotSpace } from './snapshot';
import './BlackHolePortal.scss';

const JELLYFIN_URL = 'https://bendercinema.dpdns.org/web/';

const REST = { dist: 22, tilt: 0.2, roll: -0.32 };
const REST_FOCAL = 1.28;        // × canvas size
const REST_FRAME_MS = 1000 / 31; // the resting hole turns slowly; 30fps is plenty

// The dive, in seconds. The page is slurped in while the hole swells, then the
// camera falls in after it, then flies down the throat to Jellyfin.
const READY_BY = 0.42;          // the clock waits here until the page is captured
const CAPTURE_LIMIT_MS = 1200;
const FALL_AT = 2.55;
const FALL_S = 1.9;
const THROAT_AT = FALL_AT + FALL_S;
const THROAT_S = 2.7;
const MAX_HOLE_PIXELS = 700000;
const MAX_SCREEN_PIXELS = 2600000;

// Drawn back to front. `grip` is how stubbornly the far end hangs on; `still`
// elements don't change, so their pictures are kept from an earlier idle moment.
const NOODLES = [
  { selector: '#home .app__header-img > img.overlay_circle', grip: 1.0, still: true },
  { selector: '#home .interactive-bender', grip: 1.55 },
  { selector: '#home .app__header-info > *', grip: 0.75, still: true },
  { selector: '#home .planetary-skills-container > *', grip: 0.5 },
  { selector: '#home .app__social > *', grip: 0.3, still: true },
  { selector: '#home .app__navigation', grip: 0.5, still: true },
  { selector: '.music-button', grip: 0.45 },
  { selector: '.app__navbar', grip: 0.9, still: true },
];

// Tells the 3D space background to stop rendering while it is covered.
const announce = (diving) =>
  window.dispatchEvent(new CustomEvent('black-hole-dive', { detail: diving }));
// Pauses the planets' physics (read in Header.jsx).
const holdPlanets = (held) => document.documentElement.toggleAttribute('data-diving', held);

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smooth = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const mix = (a, b, t) => a + (b - a) * t;

const isVisible = (el) => {
  const box = el.getBoundingClientRect();
  return box.width > 1 && box.height > 1 && box.bottom > 0 && box.top < window.innerHeight &&
    box.right > 0 && box.left < window.innerWidth;
};

const stillShots = new WeakMap();

function snapshotStill(el) {
  // A new theme or window size makes the kept picture wrong.
  const look = [document.documentElement.dataset.theme, el.offsetWidth, el.offsetHeight].join();
  const kept = stillShots.get(el);
  if (kept?.look === look) return kept.shot;
  const shot = snapshotElement(el);
  stillShots.set(el, { look, shot });
  return shot;
}

const findNoodles = () =>
  NOODLES.flatMap((kind) =>
    [...document.querySelectorAll(kind.selector)].filter(isVisible).map((el) => ({ el, ...kind })));

// `ready()` lists the pictures finished so far, back to front, so a slow
// machine can set off with most of the page instead of none of it.
function snapshotPage() {
  const shots = [];
  const all = Promise.all(
    findNoodles().map(async ({ el, grip, still }, order) => {
      const shot = await (still ? snapshotStill(el) : snapshotElement(el));
      if (shot) shots[order] = { ...shot, grip };
    })
  );
  return { all, ready: () => shots.filter(Boolean) };
}

// One at a time, so the page never stutters.
async function warmUp(isCancelled) {
  for (const { el, still } of findNoodles()) {
    if (isCancelled()) return;
    if (still) await snapshotStill(el);
    await new Promise((resolve) => { setTimeout(resolve, 60); });
  }
}

const hide = (el) => el.animate([{ opacity: 0 }, { opacity: 0 }], { duration: 1, fill: 'forwards' });

// Decides when an element lets go: closer things first, bigger things slower.
function schedule(rect, hole, grip, index) {
  const nx = Math.max(rect.x, Math.min(hole.x, rect.x + rect.w));
  const ny = Math.max(rect.y, Math.min(hole.y, rect.y + rect.h));
  const near = Math.hypot(nx - hole.x, ny - hole.y);
  const far = Math.max(
    ...[rect.x, rect.x + rect.w].flatMap((x) =>
      [rect.y, rect.y + rect.h].map((y) => Math.hypot(x - hole.x, y - hole.y)))
  );
  const reach = Math.hypot(window.innerWidth, window.innerHeight);
  return {
    rect, near, far, grip,
    start: 0.55 + 0.6 * Math.min(1, near / reach) + (index % 3) * 0.06,
    lag: grip,
    dur: 1,
    twist: 1.5,
    pinch: 1,
    jelly: 1,
    seed: index * 1.7,
  };
}

const BlackHolePortal = () => {
  const linkRef = useRef(null);
  const stageRef = useRef(null);
  const enterRef = useRef(null);

  useEffect(() => {
    const link = linkRef.current;
    const stage = stageRef.current;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

    // Made by hand rather than by React: during the dive it moves to <body>
    // so it can cover the page, keeping its WebGL context.
    const canvas = document.createElement('canvas');
    canvas.className = 'black-hole__canvas';
    canvas.setAttribute('aria-hidden', 'true');
    stage.appendChild(canvas);

    const renderer = createBlackHoleRenderer(canvas);
    if (!renderer) {
      canvas.remove();
      stage.classList.add('black-hole__stage--flat');
      return undefined;
    }

    let frame = 0;
    let last = 0;
    let time = 20;
    let fedAt = -10;      // for the gulp after swallowing something
    let meal = 0;
    let pull = 0;         // eased hover state
    let hovered = false;
    let onScreen = true;
    let dive = null;

    const idleGulp = () => {
      const since = performance.now() / 1000 - fedAt;
      return since < 2 ? meal * Math.exp(-3.5 * since) * Math.sin(13 * since) : 0;
    };

    const restView = (size) => ({
      ...REST,
      x: size / 2,
      y: size / 2,
      focal: size * REST_FOCAL * (1 + pull * 0.1 + idleGulp()),
      time,
    });

    const drawRest = () => {
      const size = stage.clientWidth;
      renderer.drawRest(restView(size), size, size, Math.min(window.devicePixelRatio || 1, 2));
    };

    const rest = (now) => {
      frame = requestAnimationFrame(rest);
      if (now - last < REST_FRAME_MS) return;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      pull += ((hovered ? 1 : 0) - pull) * Math.min(1, dt * 6);
      time += dt * (1 + pull * 1.5);
      drawRest();
    };

    const startRest = () => {
      cancelAnimationFrame(frame);
      if (dive) return;
      if (reducedMotion.matches) drawRest();
      else if (onScreen) frame = requestAnimationFrame(rest);
    };

    const leave = () => {
      if (!dive || dive.left) return;
      dive.left = true;
      window.location.assign(JELLYFIN_URL);
    };

    const fly = (now) => {
      if (!dive) return;
      const elapsed = (now - last) / 1000;
      last = now;

      // Drop the hole's resolution if this GPU can't keep up; motion hides it.
      // Before the fall the hole is small and cheap, so it stays sharp.
      dive.slow = dive.t > FALL_AT && elapsed > 0.034 ? dive.slow + 1 : 0;
      if (dive.slow > 8 && dive.holeScale > 0.5) {
        dive.holeScale *= 0.8;
        dive.slow = 0;
      }

      // Even out uneven frames, and let a long hitch stretch the ride rather
      // than skip part of it.
      dive.step += (Math.min(elapsed, 0.05) - dive.step) * 0.25;
      dive.t += dive.step;
      if (!dive.ready) dive.t = Math.min(dive.t, READY_BY);

      const { t, from } = dive;
      const w = window.innerWidth;
      const h = window.innerHeight;
      const fall = clamp01((t - FALL_AT) / FALL_S);
      const inside = clamp01((t - THROAT_AT) / THROAT_S);
      const slurp = smooth(0.4, FALL_AT, t);
      time += dive.step * (1 + slurp * 2.5);

      // Each thing swallowed makes the hole bounce like a gulp.
      let gulp = -0.09 * Math.sin(Math.PI * clamp01(t / 0.55)); // breathe in first
      dive.front.forEach((item) => {
        const since = t - (item.start + item.lag * 0.75 + item.dur);
        if (since > 0) gulp += 0.12 * item.grip * Math.exp(-5.5 * since) * Math.sin(17 * since);
      });
      gulp = Math.max(-0.16, Math.min(0.2, gulp)) * (1 - smooth(0, 0.25, fall));

      const centre = smooth(0.9, FALL_AT + FALL_S * 0.55, t);
      const fedFocal = from.focal * mix(1, Math.max(1.5, (0.62 * Math.min(w, h)) / from.focal), slurp);
      const focal = mix(fedFocal, Math.max(w, h) * 0.55, smooth(0, 0.8, fall));
      // Interpolating the logarithm makes the fall feel like constant pull.
      const dist = REST.dist * Math.pow(1.5 / REST.dist, Math.pow(fall, 1.5));

      renderer.drawDive({
        view: {
          x: mix(from.x, w / 2, centre),
          y: mix(from.y, h / 2, centre),
          focal,
          dist,
          shadow: (2.6 * focal) / dist, // apparent radius of the black disc
          tilt: mix(REST.tilt, 0.42, smooth(0.1, 0.8, fall)),
          roll: mix(REST.roll, 0.5, smooth(0, 1, fall)),
          time,
          sky: smooth(FALL_AT - 0.7, FALL_AT + 0.35, t),
          tunnel: t > THROAT_AT ? 0.001 + smooth(0, 0.22, inside) : 0,
          travel: 3 * inside + 13 * inside * inside,
          exit: smooth(0.35, 0.86, inside),
          fade: smooth(0.83, 1, inside),
        },
        width: w,
        height: h,
        scale: dive.scale,
        holeScale: fall > 0 ? Math.min(dive.holeScale, dive.scale) : dive.scale,
        behind: dive.behind,
        front: dive.front,
        clock: t,
        jelly: smooth(0.36, 0.6, t),
        squash: { x: 1 + gulp, y: 1 + gulp * 0.55 - Math.abs(gulp) * 0.25 },
        whoosh: smooth(0.4, 1, t) * (1 - smooth(0.1, 0.5, fall)),
      });

      if (inside >= 1) leave();
      else frame = requestAnimationFrame(fly);
    };

    // Swap the live page for bendable copies in the same frame.
    const stretchPage = (shots, space) => {
      const hole = { x: dive.from.x, y: dive.from.y };
      dive.front = shots.map(({ el, canvas: picture, pad, grip }, i) => {
        const box = el.getBoundingClientRect();
        const padX = (pad * box.width) / el.offsetWidth;
        const padY = (pad * box.height) / el.offsetHeight;
        const rect = {
          x: box.left - padX, y: box.top - padY,
          w: box.width + padX * 2, h: box.height + padY * 2,
        };
        return { ...schedule(rect, hole, grip, i), texture: renderer.createTexture(picture) };
      });
      dive.hidden = shots.map(({ el }) => hide(el));
      if (space) {
        const rect = { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight };
        dive.behind = [{
          ...schedule(rect, hole, 0, 0),
          texture: renderer.createTexture(space),
          start: 0.6, lag: 1.6, dur: 1.2, twist: 2.2, pinch: 0, jelly: 0,
        }];
        document.querySelectorAll('[data-space-layer]').forEach((el) => dive.hidden.push(hide(el)));
      }
      dive.ready = true;
    };

    // Hovering or touching gives a head start on drawing the page copies.
    let prepared = null;
    const prepare = () => {
      if (dive || reducedMotion.matches) return prepared?.page;
      const now = performance.now();
      if (!prepared || now - prepared.at > 4000) prepared = { at: now, page: snapshotPage() };
      return prepared.page;
    };

    const blockScroll = (e) => e.preventDefault();
    const onKey = (e) => {
      if (e.key === 'Escape') surface();
    };

    // Undo the dive: Escape, or the browser's Back button restoring this page.
    const surface = () => {
      if (!dive) return;
      cancelAnimationFrame(frame);
      dive.hidden.forEach((a) => a.cancel());
      [...dive.front, ...dive.behind].forEach((item) => renderer.deleteTexture(item.texture));
      dive = null;
      prepared = null;
      holdPlanets(false);
      announce(false);
      window.removeEventListener('wheel', blockScroll);
      window.removeEventListener('keydown', onKey);
      canvas.classList.remove('black-hole__canvas--dive');
      stage.appendChild(canvas);
      startRest();
    };

    enterRef.current = () => {
      if (dive) return;
      if (reducedMotion.matches) {
        window.location.assign(JELLYFIN_URL);
        return;
      }
      const page = prepare();
      cancelAnimationFrame(frame);
      const box = stage.getBoundingClientRect();
      const view = restView(box.width);
      const w = window.innerWidth;
      const h = window.innerHeight;
      const dpr = window.devicePixelRatio || 1;
      const mine = {
        t: 0,
        step: 1 / 60,
        slow: 0,
        ready: false,
        left: false,
        scale: Math.min(dpr, Math.sqrt(MAX_SCREEN_PIXELS / (w * h))),
        holeScale: Math.min(dpr, Math.sqrt(MAX_HOLE_PIXELS / (w * h))),
        from: { x: box.left + view.x, y: box.top + view.y, focal: view.focal },
        front: [],
        behind: [],
        hidden: [],
      };
      dive = mine;
      holdPlanets(true);

      // The 3D scenes draw first in this frame, so they can be read here.
      const space = new Promise((resolve) => {
        requestAnimationFrame(() => {
          if (dive !== mine) return;
          resolve(snapshotSpace(document.querySelectorAll('[data-space-layer]')));
          announce(true);
        });
      });
      const limit = new Promise((resolve) => { setTimeout(resolve, CAPTURE_LIMIT_MS); });
      Promise.all([Promise.race([page.all, limit]), space]).then(([, scene]) => {
        if (dive === mine) stretchPage(page.ready(), scene);
      });

      canvas.classList.add('black-hole__canvas--dive');
      document.body.appendChild(canvas);
      window.addEventListener('wheel', blockScroll, { passive: false });
      window.addEventListener('keydown', onKey);
      last = performance.now();
      frame = requestAnimationFrame(fly);
    };

    const onFed = (e) => {
      fedAt = performance.now() / 1000;
      meal = e.detail;
    };
    const snack = createPlanetSnack();
    const snackTimer = setInterval(() => {
      if (!dive && onScreen && !document.hidden && !reducedMotion.matches) {
        snack(stage.getBoundingClientRect());
      }
    }, 400);

    let gone = false;
    const warmTimer = setTimeout(() => {
      if (!reducedMotion.matches) warmUp(() => gone || Boolean(dive));
    }, 3000);

    const onEnter = () => { hovered = true; prepare(); };
    const onLeave = () => { hovered = false; };
    const onPageShow = (e) => { if (e.persisted) surface(); };
    link.addEventListener('pointerenter', onEnter);
    link.addEventListener('pointerleave', onLeave);
    link.addEventListener('pointerdown', prepare);
    link.addEventListener('focus', onEnter);
    link.addEventListener('blur', onLeave);
    canvas.addEventListener('click', leave); // a second click skips the ride
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener(FED_EVENT, onFed);
    reducedMotion.addEventListener('change', startRest);

    const observer = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting;
      startRest();
    });
    observer.observe(stage);

    return () => {
      surface();
      cancelAnimationFrame(frame);
      observer.disconnect();
      link.removeEventListener('pointerenter', onEnter);
      link.removeEventListener('pointerleave', onLeave);
      link.removeEventListener('pointerdown', prepare);
      link.removeEventListener('focus', onEnter);
      link.removeEventListener('blur', onLeave);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener(FED_EVENT, onFed);
      clearInterval(snackTimer);
      clearTimeout(warmTimer);
      gone = true;
      reducedMotion.removeEventListener('change', startRest);
      enterRef.current = null;
      renderer.dispose();
      canvas.remove();
    };
  }, []);

  const handleClick = (e) => {
    // Let ctrl/cmd/shift-click open a new tab like any other link.
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !enterRef.current) return;
    e.preventDefault();
    enterRef.current();
  };

  return (
    // An easter egg: no visible label, only a name for screen readers.
    <a
      ref={linkRef}
      className="black-hole"
      href={JELLYFIN_URL}
      aria-label="Bender Cinema"
      onClick={handleClick}
    >
      <span ref={stageRef} className="black-hole__stage" />
    </a>
  );
};

export default BlackHolePortal;
