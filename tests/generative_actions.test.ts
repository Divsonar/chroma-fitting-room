import {expect,test} from "bun:test";
import {GenerativeSession, type MirrorAck, type MirrorAction} from "../frontend/src/live/generative";

const action: MirrorAction = {id:"job-one",kind:"capture_try_on",role:"Direction",instruction:"Try the jacket."};

test("A retried, cancelled or late native action cannot submit a second job or publish a late result",async()=>{
  const sent: object[]=[];
  const bridge=new GenerativeSession(msg=>{sent.push(msg);return true;});
  let launches=0,signal:AbortSignal|undefined, finish!:(result:MirrorAck)=>void;
  bridge.bind({snapshot:()=>({items:[],looks:[],busy:false,hasReference:false}),
    execute:(_action,received)=>{launches++;signal=received;return new Promise(resolve=>{finish=resolve;});}});
  const running=bridge.execute(action);
  await bridge.execute(action);
  bridge.cancel("unrelated-job");
  expect(signal?.aborted).toBe(false);
  bridge.cancel(action.id);
  expect(signal?.aborted).toBe(true);
  finish({ok:true,message:"Late result",lookId:"stale"});
  await running;
  bridge.resend(action.id);
  expect(launches).toBe(1);
  expect(sent).toEqual([{type:"mirror_ack",id:action.id,ok:false,message:"The live stylist cancelled this action."}]);
});

test("A reconnect resends a declined receipt for interrupted work and end isolates the next session",async()=>{
  const sent: object[]=[];
  const bridge=new GenerativeSession(msg=>{sent.push(msg);return true;});
  let signal:AbortSignal|undefined,finish!:(result:MirrorAck)=>void;
  bridge.bind({snapshot:()=>({items:[],looks:[],busy:false,hasReference:false}),
    execute:(_action,received)=>{signal=received;return new Promise(resolve=>{finish=resolve;});}});
  const running=bridge.execute(action);
  bridge.disconnected();
  bridge.resend(action.id);
  expect(signal?.aborted).toBe(true);
  expect(sent).toEqual([{type:"mirror_ack",id:action.id,ok:false,message:"The connection changed before the action was confirmed."}]);
  bridge.reset();
  finish({ok:true,message:"Result from old session"});
  await running;
  expect(sent).toHaveLength(1);
});
