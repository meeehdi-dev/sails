/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Box3, Group, Mesh, Vector3, BufferGeometry, Float32BufferAttribute } from 'three';
import { applyRig, attachRig, hoistScale, jibAxis, MIN_HOIST } from './rig.ts';

test('hoistScale never reaches 0 or exceeds 1', () => {
  assert.equal(hoistScale(0), MIN_HOIST);
  assert.equal(hoistScale(-1), MIN_HOIST);
  assert.equal(hoistScale(2), 1);
  assert.ok(Math.abs(hoistScale(0.5) - 0.6) < 1e-12);
  assert.equal(hoistScale(1), 1);
});

test('jibAxis: tack = lowest forward vertex, head = highest', () => {
  // tack (0,0.5,-2), clew (0,0.5,-1), head (0,2,-0.8)
  const { tack, head } = jibAxis([0, 0.5, -2, 0, 0.5, -1, 0, 2, -0.8]);
  assert.deepEqual(tack, [0, 0.5, -2]);
  assert.deepEqual(head, [0, 2, -0.8]);
});

function mesh(name: string, pos: number[]): Mesh {
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  const m = new Mesh(g);
  m.name = name;
  return m;
}

test('attachRig: no SailMain -> null; with it, hoist scales within the floor', () => {
  const old = new Group();
  old.add(mesh('Sail', [0, 0, 0, 1, 1, 1, 0, 1, 0]));
  assert.equal(attachRig(old, { maxTrim: 1, mast: [0, 0] }), null);
  const root = new Group();
  root.add(mesh('SailMain', [0, 1, 0, 0, 3, 0, 0, 1, 1]), mesh('Gaff', [0, 3, 0, 0, 3.2, 0, 0, 3, 1]));
  const r = attachRig(root, { maxTrim: 1, mast: [0, 0] })!;
  assert.ok(r);
  applyRig(r, 5, 0, 0);
  assert.ok(r.mainCloth.visible);
  assert.equal(r.main.rotation.y, 1); // clamped
  assert.equal(r.mainCloth.scale.y, MIN_HOIST);
  // gaff foot (y 3) is 2 above the main foot (y 1): that is how far it falls at hoist 0
  assert.ok(Math.abs(r.gaff!.position.y + (1 - MIN_HOIST) * 2) < 1e-9);
});

test('jib: pivot on the luff line, +phi rotates the cloth to +X, furl at hoist 0 shrinks the jib to the MIN_HOIST floor', () => {
  // tack (0,0.5,-2), head (0,2,-0.8), clew (0,0.5,-1)
  const root = new Group();
  root.add(mesh('SailMain', [0, 1, 0, 0, 3, 0, 0, 1, 1]), mesh('SailJib', [0, 0.5, -2, 0, 2, -0.8, 0, 0.5, -1]));
  const r = attachRig(root, { maxTrim: 1, mast: [0, 0] })!;
  const jib = r.jib!;
  assert.ok(jib);
  root.updateMatrixWorld(true);
  const tack = new Vector3(0, 0.5, -2),
    head = new Vector3(0, 2, -0.8);
  assert.ok(jib.position.distanceTo(tack) < 1e-6);
  const axis = head.clone().sub(tack).normalize();
  assert.ok(new Vector3(0, 1, 0).applyQuaternion(jib.quaternion).distanceTo(axis) < 1e-6);

  const clewX = (): number => {
    root.updateMatrixWorld(true);
    return new Box3().setFromObject(root.getObjectByName('SailJib')!, true).getCenter(new Vector3()).x;
  };
  applyRig(r, 0.5, 1, 0);
  const plus = clewX();
  applyRig(r, -0.5, 1, 0);
  const minus = clewX();
  assert.ok(plus > 0.1 && minus < -0.1, `+phi side ${plus} vs ${minus}`);

  applyRig(r, 0, 1, 0);
  const off = (): number => {
    root.updateMatrixWorld(true);
    const m = root.getObjectByName('SailJib') as Mesh,
      p = m.geometry.getAttribute('position'),
      v = new Vector3();
    let far = 0;
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld).sub(tack);
      far = Math.max(far, v.sub(axis.clone().multiplyScalar(v.dot(axis))).length());
    }
    return far;
  };
  const open = off();
  applyRig(r, 0, 0, 0);
  assert.ok(
    open > 0.5 && off() < open && off() >= open * MIN_HOIST - 1e-6,
    `distance from the luff: ${open} -> ${off()}`,
  );
});
