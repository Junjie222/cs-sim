import assert from 'node:assert/strict';
import test from 'node:test';
import { BoxGeometry, Group, Mesh } from 'three';
import { attachMapProps, createMapProps, prepareMapProps } from '../src/map-props.mjs';
import { createRecorder, parseReplay, sampleReplay } from '../src/replay.mjs';
import { createPlayer, stepPlayer, TICK } from '../src/movement.mjs';
import { tracePracticeShot } from '../src/match.mjs';

const mesh = 'a'.repeat(64);
const scene = 'b'.repeat(64);
const base = {p:[0,0,0],q:[0,0,0,1],s:[1,1,1]};
const floor = {x:0,y:-.1,z:0,w:20,h:.2,d:20};
const switchRow = {id:'Lever',kind:'switch',target:'Shutter',cooldown:1,meshSha256:mesh,
  bounds:{min:[-.1,-.1,-.1],max:[.1,.1,.1]},base:{...base,p:[0,1.62,1]}};
const shutter = {id:'Shutter',kind:'slide',initialOpen:true,duration:1,delta:[0,3.5,0],hp:500,meshSha256:mesh,
  base,bounds:{min:[-2,0,-.15],max:[2,3,.15]}};
const pose = {x:0,y:0,z:2,yaw:0,pitch:0};
const init = () => createMapProps([switchRow,shutter],new Map([[mesh,new Group()]]),()=>[floor]);

test('a cooked vent moves out of static geometry and breaks on a shot, then resets intact', async () => {
  const geometry = new Group();
  const vent = new Mesh(new BoxGeometry(1, 1, .06));
  vent.name = 'wall_hole_cover_sheetmetalpanel0';
  vent.userData.name = 'wall_hole_cover_sheetmetal.panel0';
  vent.position.y = 1.62;
  geometry.add(vent);
  const files = [new File([JSON.stringify({
    schema: 'valorant-source-map-props-1', codename: 'de_mirage', scene, assets: [],
    props: [{id:'vent',kind:'break',hp:1,meshSha256:mesh,sourceNodes:[vent.userData.name]}],
  })], 'props.json')];
  const prepared = await prepareMapProps(files, 'de_mirage', scene, geometry);
  assert.equal(vent.parent, null);
  const course = {nearbySolids:() => [floor]};
  attachMapProps(course, geometry, prepared);
  const trace = () => tracePracticeShot(course, pose, 5);
  assert.equal(trace().impact, true);
  course.mapProps.damage(trace(), 1);
  assert.equal(trace().impact, false);
  assert.equal(course.mapProps.snapshot()[0].visible, false);
  course.mapProps.reset();
  assert.equal(trace().impact, true);
  assert.equal(course.mapProps.snapshot()[0].visible, true);
});

test('a switch closes a passable shutter and shots remove its collision at native health zero', () => {
  const props=init(), map={nearbySolids:props.nearby};
  assert.equal(tracePracticeShot(map,pose,5).impact,false);
  assert.equal(props.use(pose,0),true);
  for(let tick=0;tick<128;tick++)props.step(TICK);
  const shot=tracePracticeShot(map,pose,5);
  assert.ok(shot.impact);
  const player=createPlayer(pose);
  for(let tick=0;tick<128;tick++)stepPlayer(player,{forward:1,yaw:0},props.nearby(player.x,player.z,1,-1,4));
  assert.ok(player.z>.14);
  props.damage(shot,499);
  assert.equal(props.snapshot()[1].visible,true);
  props.damage(shot,1);
  assert.equal(tracePracticeShot(map,pose,5).impact,false);
  for(let tick=0;tick<128;tick++)stepPlayer(player,{forward:1,yaw:0},props.nearby(player.x,player.z,1,-1,4));
  assert.ok(player.z < -1);
  props.reset();
  assert.equal(props.snapshot()[1].visible,true);
  assert.equal(props.snapshot()[1].p[1],3.5);
});

test('Nuke skylight panes shatter without leaving their tint brush in the opening', async () => {
  const geometry = new Group();
  const pane = new Mesh(new BoxGeometry(1, 1.8, 0.08));
  pane.name = 'nuke_window_84x68window';
  pane.userData.name = 'nuke_window_84x68.window';
  pane.position.y = 1.6;
  const tint = new Mesh(new BoxGeometry(1, 1.8, 0.08));
  tint.userData.name = '21604_window_additive_21604_2.hammer_mesh_0';
  tint.position.copy(pane.position);
  const frame = new Mesh(new BoxGeometry(0.1, 2, 0.12));
  frame.position.x = 0.65;
  geometry.add(pane, tint, frame);
  const prepared = await prepareMapProps([], 'de_nuke', scene, geometry);
  assert.deepEqual(geometry.children, [frame]);

  const course = { nearbySolids: () => [floor] };
  attachMapProps(course, geometry, prepared);
  const shot = tracePracticeShot(course, pose, 5);
  assert.equal(shot.impact, true);
  course.mapProps.damage(shot, 1);
  assert.equal(tracePracticeShot(course, pose, 5).impact, false);
  assert.equal(course.mapProps.snapshot()[0].visible, false);
  course.mapProps.reset();
  assert.equal(tracePracticeShot(course, pose, 5).impact, true);
});

test('a recording retains the initial state, sparse door motion and exact destruction tick during backward seeks', () => {
  const props=init(), player=createPlayer(pose);
  const recorder=createRecorder({mapId:'local-ascent',sceneSha256:scene,tickRate:128,readMapProps:props.snapshot});
  for(let tick=0;tick<=260;tick++){
    if(tick===65)props.use(pose,0);
    if(tick===250)props.damage(tracePracticeShot({nearbySolids:props.nearby},pose,5),500);
    props.step(TICK);
    recorder.capture(player);
  }
  const take=parseReplay(JSON.stringify(recorder.finish()),['local-ascent']);
  const track=take.mapProps.find(t=>t.id==='Shutter');
  assert.ok(track.keys.length<=7);
  const at=t=>sampleReplay(take,t/128).mapProps.find(p=>p.id==='Shutter');
  assert.equal(at(250).visible,false);
  assert.equal(at(249.99).visible,true);
  assert.ok(Math.abs(at(128).p[1]-1.75)<.001);
  assert.equal(at(0).p[1],3.5);
  const later=createRecorder({mapId:'local-ascent',sceneSha256:scene,tickRate:128,readMapProps:props.snapshot});
  later.capture(player);
  assert.equal(later.finish().mapProps.find(t=>t.id==='Shutter').keys[0].visible,false);
  const old={...take};
  delete old.mapProps;
  assert.equal(Object.hasOwn(sampleReplay(parseReplay(JSON.stringify(old),['local-ascent']),0),'mapProps'),false);
});
