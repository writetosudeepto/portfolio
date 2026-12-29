// Shared by everything that can fall into the resting hole.
export const FED_EVENT = 'black-hole-fed';

/** Tell the hole it swallowed something, so it can gulp. */
export const feedHole = (size) =>
  window.dispatchEvent(new CustomEvent(FED_EVENT, { detail: size }));

/**
 * One moment of a cartoon fall. `u` runs 0 to 1. Returns how much of the
 * starting distance is left, how far the path has spiralled (rad), and the
 * stretch along / across the direction of travel.
 */
export function noodleFall(u) {
  const pull = Math.pow(u, 2.1);
  const taut = Math.min(1, u * 1.35);
  const strain = taut * taut * (3 - 2 * taut);
  const gone = Math.max(0, (u - 0.86) / 0.14);
  return {
    left: 1 - pull,
    turn: 2.3 * pull,
    along: (1 + 2.6 * strain) * (1 - gone),
    across: (1 - 0.72 * strain) * (1 - gone),
  };
}
