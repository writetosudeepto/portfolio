import { feedHole, noodleFall } from './feedHole';

const FALL_MS = 2000;
const AWAY_MS = 2200;
const RETURN_MS = 700;
const TOTAL_MS = FALL_MS + AWAY_MS + RETURN_MS;
const PLANET_REST_MS = 30000; // before the same planet can be eaten again
const HOLE_REST_MS = 7000;
const STEPS = 28;

function fallKeyframes(dx, dy) {
  const distance = Math.hypot(dx, dy);
  const start = Math.atan2(dy, dx);
  const frames = [];
  for (let i = 0; i <= STEPS; i++) {
    const u = i / STEPS;
    const { left, turn, along, across } = noodleFall(u);
    const angle = start - turn;
    // The stretch looks the same either way round, so take the shorter turn.
    let tilt = angle % Math.PI;
    if (tilt > Math.PI / 2) tilt -= Math.PI;
    if (tilt < -Math.PI / 2) tilt += Math.PI;
    if (i > 0) {
      const last = frames[i - 1].tilt;
      while (tilt - last > Math.PI / 2) tilt -= Math.PI;
      while (tilt - last < -Math.PI / 2) tilt += Math.PI;
    }
    const x = Math.cos(angle) * distance * left - dx;
    const y = Math.sin(angle) * distance * left - dy;
    frames.push({
      tilt,
      offset: (u * FALL_MS) / TOTAL_MS,
      translate: `${x}px ${y}px`,
      rotate: `${tilt * Math.min(1, u * 2.5)}rad`,
      scale: `${along} ${across}`,
    });
  }
  const back = (FALL_MS + AWAY_MS) / TOTAL_MS;
  return [
    ...frames.map(({ tilt, ...frame }) => frame),
    { offset: back - 0.001, translate: `${-dx}px ${-dy}px`, rotate: '0rad', scale: '0 0' },
    { offset: back, translate: '0px 0px', rotate: '0rad', scale: '0 0' },
    { offset: back + (1 - back) * 0.6, translate: '0px 0px', rotate: '0rad', scale: '1.2 1.2' },
    { offset: 1, translate: '0px 0px', rotate: '0rad', scale: '1 1' },
  ];
}

/** Returns a function that eats a skill planet if one is passing the hole. */
export function createPlanetSnack() {
  const eatenAt = new WeakMap();
  let lastMeal = -Infinity;

  return (holeBox) => {
    const now = performance.now();
    if (now - lastMeal < HOLE_REST_MS) return;
    // Someone is reading about a planet; leave them all alone.
    if (document.querySelector('.planet-modal-overlay, .planetary-circle.hovered, .planetary-circle:hover')) return;

    const x = holeBox.left + holeBox.width / 2;
    const y = holeBox.top + holeBox.height / 2;
    const planet = [...document.querySelectorAll('#home .planetary-circle')].find((el) => {
      if (now - (eatenAt.get(el) ?? -Infinity) < PLANET_REST_MS) return false;
      const box = el.getBoundingClientRect();
      return Math.hypot(box.left + box.width / 2 - x, box.top + box.height / 2 - y) < holeBox.width * 0.8;
    });
    if (!planet) return;

    const box = planet.getBoundingClientRect();
    lastMeal = now;
    eatenAt.set(planet, now);
    planet.animate(fallKeyframes(box.left + box.width / 2 - x, box.top + box.height / 2 - y), TOTAL_MS);
    setTimeout(() => feedHole(0.12), FALL_MS * 0.93);
  };
}
