import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  aimSunLight, cameraAzimuth, describeSun, horizonFade, padAngles, padPoint, placeSunAt, relativeAzimuth, shadowRadiusFor,
  sunAngles, sunTimeLook, sunVector, warmthColor, wrapDegrees,
} from '../src/sun-placement.mjs';
import { DEFAULT_LOOK, LOOK_FIELDS, normalizeLook, sceneLookIsNeutral, wrapField } from '../src/editor-look.mjs';
import { sameLook, sampleTrack, setTrackKey } from '../src/look-tracks.mjs';

const near = (actual, expected, epsilon = 1e-6) => assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} is not ${expected}`);

test('sun angles and vectors agree with the custom skies', () => {
  for (const [azimuth, elevation] of [[0, 45], [90, 10], [-135, 60], [180, -5]]) {
    const back = sunAngles(sunVector(azimuth, elevation));
    near(wrapDegrees(back.azimuth - azimuth), 0, 1e-9);
    near(back.elevation, elevation, 1e-9);
  }
  // custom-sky.mjs: (cos e sin a, sin e, cos e cos a).
  const v = sunVector(90, 0);
  near(v.x, 1); near(v.y, 0); near(v.z, 0, 1e-12);
  assert.equal(wrapDegrees(190), -170);
  assert.equal(wrapDegrees(-180), 180);
});

test('the pad is relative to the camera: ahead in the middle, left on the left', () => {
  // A camera with yaw 0 looks down -z, which has azimuth 180.
  assert.equal(cameraAzimuth(0), 180);
  const ahead = padPoint(180, 40, 0);
  near(ahead.x, 0.5);
  // The camera's right is +x (azimuth 90): right of the middle.
  assert.ok(relativeAzimuth(90, 0) > 0);
  assert.ok(padPoint(90, 40, 0).x > 0.5);
  assert.ok(padPoint(-90, 40, 0).x < 0.5);
  // Turning the camera turns the pad with it.
  const turned = padPoint(180 + 90, 40, Math.PI / 2);
  near(turned.x, 0.5);
  // A point round-trips through the angles.
  const angles = padAngles(0.3, 0.25, 1.2);
  const point = padPoint(angles.azimuth, angles.elevation, 1.2);
  near(point.x, 0.3, 1e-3);
  near(point.y, 0.25, 1e-3);
  // The pad spans -10 to 90 degrees.
  assert.equal(padAngles(0.5, 0, 0).elevation, 90);
  assert.equal(padAngles(0.5, 1, 0).elevation, -10);
  assert.match(describeSun(180, 40, 0), /40° high, ahead/);
  assert.match(describeSun(-90, 20, 0), /to your left/);
});

test('side and time buttons place the sun around the view', () => {
  const left = placeSunAt('left', 0, 0, 5);
  assert.equal(left.sunPlace, 'placed');
  near(relativeAzimuth(left.sunAzimuth, 0), -70, 1e-6);
  // Left, Front and Right keep the sun at least 15 degrees up.
  assert.equal(left.sunElevation, 15);
  const aim = placeSunAt('aim', 0.4, 0.3, 50);
  near(relativeAzimuth(aim.sunAzimuth, 0.4), 0, 0.1);
  near(aim.sunElevation, 0.3 * 180 / Math.PI, 0.1);
  const sunset = sunTimeLook('sunset', 0);
  assert.equal(sunset.sunElevation, 8);
  near(relativeAzimuth(sunset.sunAzimuth, 0), -45, 1e-6);
  assert.equal(warmthColor(0), '#ffffff');
  assert.match(warmthColor(0.85), /^#ff[0-9a-f]{4}$/);
  assert.ok(parseInt(warmthColor(0.85).slice(5), 16) < 160, 'sunset light is warm');
  assert.ok(parseInt(warmthColor(-1).slice(1, 3), 16) < 255, 'a cold sun loses red');
});

test('the light fades at the horizon and softness scales the map radius', () => {
  assert.equal(horizonFade(10), 1);
  assert.equal(horizonFade(-5), 0);
  near(horizonFade(0), 0.5);
  near(shadowRadiusFor(2.5, 0.25), 2.5);
  assert.ok(shadowRadiusFor(2.5, 1) > shadowRadiusFor(2.5, 0));
});

test('a placed sun aims the light and fits its shadow camera around the ground', () => {
  const light = new THREE.DirectionalLight();
  light.castShadow = true;
  const bounds = new THREE.Box3(new THREE.Vector3(-20, 0, -30), new THREE.Vector3(40, 12, 10));
  aimSunLight(THREE, light, sunVector(30, 35), bounds);
  const toSun = light.position.clone().sub(light.target.position).normalize();
  const expected = sunVector(30, 35);
  near(toSun.x, expected.x, 1e-6); near(toSun.y, expected.y, 1e-6); near(toSun.z, expected.z, 1e-6);
  // Every corner of the ground lands inside the shadow camera.
  const camera = light.shadow.camera;
  for (let i = 0; i < 8; i += 1) {
    const corner = new THREE.Vector3(i & 1 ? bounds.max.x : bounds.min.x, i & 2 ? bounds.max.y : bounds.min.y, i & 4 ? bounds.max.z : bounds.min.z);
    const ndc = corner.applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix);
    for (const axis of ['x', 'y', 'z']) assert.ok(Math.abs(ndc[axis]) <= 1, `corner ${i} ${axis} ${ndc[axis]}`);
  }
});

test('looks keep the sun placement and angles go round', () => {
  assert.equal(DEFAULT_LOOK.sunPlace, 'map');
  assert.equal(normalizeLook({ sunPlace: 'placed' }).sunPlace, 'placed');
  assert.equal(normalizeLook({ sunPlace: 'nowhere' }).sunPlace, 'map');
  assert.equal(normalizeLook({ sunAzimuth: 190 }).sunAzimuth, -170);
  assert.equal(normalizeLook({ sunAzimuth: 540 }).sunAzimuth, 180);
  assert.equal(normalizeLook({ sunElevation: 120 }).sunElevation, 90);
  assert.equal(wrapField(-180, LOOK_FIELDS.sunAzimuth), -180);
  assert.equal(sceneLookIsNeutral(normalizeLook({})), true);
  assert.equal(sceneLookIsNeutral(normalizeLook({ sunPlace: 'placed' })), false);
  assert.equal(sameLook(normalizeLook({}), normalizeLook({ sunPlace: 'placed' })), false);
});

test('a keyed sun direction turns the short way round', () => {
  let tracks = setTrackKey({}, 'sunAzimuth', 0, 170, { auto: false, inType: 'linear', outType: 'linear' });
  tracks = setTrackKey(tracks, 'sunAzimuth', 2, -170, { auto: false, inType: 'linear', outType: 'linear' });
  // Halfway between 170 and -170 is 180, not 0.
  near(Math.abs(sampleTrack('sunAzimuth', tracks.sunAzimuth, 1)), 180, 1e-6);
  const quarter = sampleTrack('sunAzimuth', tracks.sunAzimuth, 0.5);
  near(quarter, 175, 1e-6);
  const late = sampleTrack('sunAzimuth', tracks.sunAzimuth, 1.5);
  near(late, -175, 1e-6);
});
