import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { feedHole, noodleFall } from './feedHole';

const FALL_S = 2.4;
const MAX_FALLING = 3;
const MAX_SIZE_PX = 60;    // leave the big planets alone
const LURE_AFTER_S = 3.5;  // if nothing wanders close, tug at the nearest thing
const RESPAWN_Z = 400;     // past the camera, where each object resets itself

const zAxis = new THREE.Vector3(0, 0, 1);
const box = new THREE.Box3();
const sphere = new THREE.Sphere();
const turnIn = new THREE.Matrix4();
const turnOut = new THREE.Matrix4();
const stretch = new THREE.Matrix4();
const own = new THREE.Matrix4();
const place = new THREE.Vector3();
const origin = new THREE.Vector3();

/**
 * Pulls passing ships, guitars and critters into the DOM black hole. Runs
 * inside the 3D scene and only ever borrows an object: once swallowed it goes
 * past the camera, where the object's own code respawns it.
 */
const HoleGravity = () => {
  const falling = useRef([]);
  const lastZ = useRef(new WeakMap());
  const radii = useRef(new WeakMap());
  const quiet = useRef(0);
  const calm = useRef(window.matchMedia('(prefers-reduced-motion: reduce)'));

  useFrame(({ scene, camera, size }, delta) => {
    const dt = Math.min(delta, 0.05);
    const stage = calm.current.matches ? null : document.querySelector('.black-hole__stage');
    const rect = stage?.getBoundingClientRect();
    const near = rect && rect.width > 0 && rect.bottom > 0 && rect.top < size.height;
    const holeX = near ? rect.left + rect.width / 2 : 0;
    const holeY = near ? rect.top + rect.height / 2 : 0;
    // World units per screen pixel at depth z (the camera looks straight down -z).
    const unitsPerPx = (z) =>
      (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * (camera.position.z - z)) / size.height;

    falling.current = falling.current.filter((item) => {
      const { object } = item;
      if (!object.parent) return false;
      item.u += dt / FALL_S;
      if (item.u >= 1 || !near) {
        object.matrixAutoUpdate = true;
        object.position.z = RESPAWN_Z;
        lastZ.current.delete(object);
        if (near) feedHole(0.07);
        return false;
      }
      const { left, turn, along, across } = noodleFall(item.u);
      const unit = unitsPerPx(item.z);
      const angle = item.angle + turn;
      place.set(
        (holeX - size.width / 2) * unit + Math.cos(angle) * item.distance * left,
        (size.height / 2 - holeY) * unit + Math.sin(angle) * item.distance * left,
        item.z
      );
      // Stretch along the line to the hole, whatever way the object is facing.
      own.compose(origin, object.quaternion, object.scale);
      turnIn.makeRotationAxis(zAxis, angle);
      turnOut.makeRotationAxis(zAxis, -angle);
      stretch.makeScale(along, across, across);
      object.matrix.makeTranslation(place.x, place.y, place.z)
        .multiply(turnIn).multiply(stretch).multiply(turnOut).multiply(own);
      object.matrixWorldNeedsUpdate = true;
      return true;
    });

    if (!near) return;
    quiet.current += dt;
    const lure = quiet.current > LURE_AFTER_S;
    const grab = rect.width * 0.8;
    const reach = lure ? Math.max(size.width * 0.3, 200) : grab;
    let best = null;

    scene.children.forEach((object) => {
      if (!object.isGroup || !object.matrixAutoUpdate) return;
      const { x, y, z } = object.position;
      const before = lastZ.current.get(object);
      lastZ.current.set(object, z);
      // Only things flying towards us can respawn; others are fixed scenery.
      if (before === undefined || z <= before || z - before > 4 || z > 5) return;
      const unit = unitsPerPx(z);
      const dx = size.width / 2 + x / unit - holeX;
      const dy = size.height / 2 - y / unit - holeY;
      const distance = Math.hypot(dx, dy);
      if (distance > reach || (best && distance > best.distance)) return;
      if (!radii.current.has(object)) {
        radii.current.set(object, box.setFromObject(object).getBoundingSphere(sphere).radius);
      }
      const px = radii.current.get(object) / unit;
      if (px > MAX_SIZE_PX || px < 1.5) return;
      best = { object, distance, unit, z, angle: Math.atan2(-dy, dx) };
    });

    if (best && falling.current.length < MAX_FALLING) {
      const { object, distance, unit, z, angle } = best;
      object.matrixAutoUpdate = false;
      falling.current.push({ object, z, angle, distance: distance * unit, u: 0 });
      quiet.current = 0;
    }
  });

  return null;
};

export default HoleGravity;
