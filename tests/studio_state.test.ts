import { afterEach, expect, test } from "bun:test";
import { Studio } from "../frontend/src/studio/useStudio";
import type {StudioAction, StudioClientMessage} from "../frontend/src/studio/contracts";

// In a browser the UI's arrival callback commits the action. Tests advance it explicitly.
Object.defineProperty(globalThis, "window", {value:globalThis, configurable:true});
const stores: Studio[] = [];
afterEach(()=>stores.splice(0).forEach(studio=>studio.dispose()));
function setup() {
  const sent:StudioClientMessage[] = [];
  const studio=new Studio(msg=>sent.push(msg));
  studio.connected(); studio.setTracking({status:"ready",face:true,torso:true});
  stores.push(studio);
  const plan=(id:string,actions:StudioAction[],base=studio.snapshot().revision)=>
    studio.receive({type:"studio_plan",id,base,actions});
  return {studio,sent,plan};
}
const jacket:StudioAction={role:"form",kind:"apply",itemId:"navy-jacket",rationale:"A tailored silhouette."};
const question:StudioAction={role:"hue",kind:"propose",rationale:"Which colors do you prefer?"};

test("clarification leaves a sibling placement intact and the cursor commits it once",()=>{
  const {studio,sent,plan}=setup();
  plan("one",[question,jacket]);
  expect(studio.snapshot().outfit).toEqual({});
  studio.finishAction("one",0);
  expect(studio.getState().activeAction?.action).toEqual(jacket);
  expect(studio.snapshot().outfit).toEqual({});
  studio.finishAction("one",1);
  expect(studio.snapshot().outfit.jacket?.itemId).toBe("navy-jacket");
  expect(sent.at(-1)).toMatchObject({type:"studio_ack",id:"one",accepted:true});
  plan("one",[jacket]);
  expect(studio.getState().activity).toHaveLength(2);
  studio.undo();
  expect(studio.snapshot().outfit).toEqual({});
});

test("lost tracking before release, stale revisions, and unknown IDs cannot apply a garment",()=>{
  const {studio,sent,plan}=setup();
  plan("one",[jacket]);
  studio.setTracking({status:"ready",face:true,torso:false});
  studio.finishAction("one",0);
  expect(sent.at(-1)).toMatchObject({type:"studio_ack",accepted:false});
  plan("bad-id",[{...jacket,itemId:"unlisted-item"}]);
  plan("stale",[jacket],42);
  expect(sent.filter(m=>m.type==="studio_ack"&&!m.accepted)).toHaveLength(3);
  expect(studio.snapshot().outfit).toEqual({});
});

test("pause cancels a pending placement; manual edits survive reconnect and remain bounded",()=>{
  const {studio,sent,plan}=setup();
  plan("one",[jacket]); studio.togglePause(); studio.finishAction("one",0);
  expect(studio.snapshot().outfit).toEqual({});
  studio.applyItem("cobalt-frames");
  studio.adjustItem("cobalt-frames",{scale:99,rotation:-55});
  const before=studio.snapshot();
  expect(before.outfit.eyewear?.transform).toMatchObject({scale:1.45,rotation:-25});
  studio.disconnected(); studio.connected();
  expect(studio.snapshot()).toEqual(before);
  expect(sent.find(m=>m.type==="studio_ack")).toMatchObject({accepted:false});
  studio.undo();
  expect(studio.snapshot().outfit.eyewear?.transform.scale).toBe(1);
  studio.ended();
  expect(studio.snapshot().outfit).toEqual({});
});

test("unmounting the camera removes its last known placement anchors",()=>{
  const {studio,sent,plan}=setup();
  studio.registerSnapshot(()=>"synthetic image");
  studio.registerSnapshot(null);
  plan("camera-off",[jacket]);
  expect(studio.composite()).toBeNull();
  expect(studio.snapshot().tracking).toEqual({face:false,torso:false});
  expect(sent.at(-1)).toMatchObject({type:"studio_ack",accepted:false});
});
