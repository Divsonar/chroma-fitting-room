import { useEffect, useState, useSyncExternalStore } from "react";
import type useMirror from "../live/useMirror";
import { boundedTransform, itemById, neutralTransform } from "./contracts";
import {SessionWardrobe} from "./sessionWardrobe";
import type {CatalogItem,WardrobeItem} from "./contracts";
import type { StudioAction, StudioBridge, StudioClientMessage, StudioColor, StudioEvent, StudioOutfit,
  StudioPlan, StudioState, TrackingInfo, Transform } from "./contracts";

type Look = { outfit: StudioOutfit; palette: StudioColor[] };
type ActiveAction = { planId: string; index: number; action: StudioAction };
type Workspace = Look & {
  tracking: TrackingInfo; paused: boolean; revision: number; activity: StudioAction[];
  activeAction: ActiveAction | null; notice: string; canUndo: boolean; imports: CatalogItem[];
};
const initial = (): Workspace => ({ outfit: {}, palette: [], tracking: {face: false, torso: false, status: "off"},
  paused: false, revision: 0, activity: [], activeAction: null, notice: "", canUndo: false, imports:[] });
const isColor = (c: StudioColor) => c && typeof c.name === "string" && c.name.length <= 50 && /^#[\da-f]{6}$/i.test(c.hex);

export class Studio implements StudioBridge {
  private state = initial();
  private live = false;
  private listeners = new Set<() => void>();
  private plan: StudioPlan | null = null;
  private before: Look | null = null;
  private history: Look[] = [];
  private handled: string[] = [];
  private capture: (() => string | null) | null = null;
  private watchdog = 0;
  private timer = 0;
  private lastState = "";
  private collection:SessionWardrobe;
  constructor(private send: (msg: StudioClientMessage) => void) {
    this.collection=new SessionWardrobe(send,notice=>this.update({imports:this.collection.list(),outfit:{...this.state.outfit},...(notice?{notice}:{})}));
  }
  wardrobe = ()=>this.collection.sync();
  importPhoto = (data:string)=>this.live ? this.collection.photo(data):Promise.reject(new Error("Start a live session first."));
  importGlb = (item:WardrobeItem,blob:Blob)=>this.live ? this.collection.glb(item,blob):Promise.reject(new Error("Start a live session first."));
  editImport = (item:WardrobeItem)=>this.live ? this.collection.edit(item):Promise.reject(new Error("Start a live session first."));
  setImportPreview = (id:string,item:CatalogItem,url:string)=>this.collection.preview(id,item,url);
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  getState = () => this.state;
  snapshot = (): StudioState => ({ revision: this.state.revision, outfit: this.state.outfit, paused: this.state.paused,
    tracking: { face: this.state.tracking.face, torso: this.state.tracking.torso } });
  composite = () => this.capture?.() ?? null;
  registerSnapshot = (take: (() => string | null) | null) => {
    this.capture = take;
    if (!take && (this.state.tracking.face || this.state.tracking.torso)) {
      this.setTracking({status:"off",face:false,torso:false});
    }
  };
  private update(patch: Partial<Workspace>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach(fn => fn());
  }
  private look(): Look { return {outfit: this.state.outfit, palette: this.state.palette}; }
  private saveUndo(prior: Look) {
    this.history = [...this.history.slice(-11), prior];
  }
  private publish = () => {
    window.clearTimeout(this.timer); this.timer = 0;
    if (!this.live || this.plan) return;
    const current = this.snapshot(), key = JSON.stringify(current);
    if (key === this.lastState) return;
    this.lastState = key;
    this.send({type: "studio_state", ...current});
  };
  private schedulePublish() {
    if (!this.timer && this.live) this.timer = window.setTimeout(this.publish, 650);
  }
  connected = () => { this.live = true; this.lastState = JSON.stringify(this.snapshot()); };
  disconnected = () => {
    this.live = false;
    this.collection.disconnect();
    this.cancel("Connection interrupted. The visible outfit has been kept.");
    clearTimeout(this.timer); this.timer = 0;
  };
  ended = () => {
    this.disconnected();
    this.collection.clear();
    this.handled = []; this.history = []; this.capture = null; this.state = initial();
    this.update({});
  };
  dispose = () => { this.live = false; clearTimeout(this.watchdog); clearTimeout(this.timer); this.capture = null; this.collection.clear(); };
  setTracking = (info: TrackingInfo) => {
    const previous = this.state.tracking;
    if (info.face === previous.face && info.torso === previous.torso && info.status === previous.status) return;
    this.update({tracking: info});
    this.schedulePublish();
  };
  private hasAnchor(id: string) {
    const item = itemById.get(id);
    return !!item && (item.anchor === "torso" ? this.state.tracking.torso : this.state.tracking.face);
  }
  private canExecute(action: StudioAction) {
    if (!action || !["hue","form","muse"].includes(action.role) || typeof action.rationale !== "string" || action.rationale.length > 600) return false;
    if (action.kind === "palette") return Array.isArray(action.colors) && action.colors.length > 0 && action.colors.length <= 5 && action.colors.every(isColor);
    if (action.kind === "propose" && action.itemId === undefined) return !action.transform;
    if (!action.itemId || !itemById.has(action.itemId) || !["propose","apply","adjust","remove"].includes(action.kind)) return false;
    if (action.transform && (!Object.keys(action.transform).every(k => k in neutralTransform) ||
      !Object.values(action.transform).every(v => typeof v === "number" && Number.isFinite(v)))) return false;
    return true;
  }
  private completePlan(accepted: boolean, reason: string) {
    const plan = this.plan;
    if (!plan) return;
    clearTimeout(this.watchdog);
    this.plan = null;
    const prior = this.before;
    this.before = null;
    const changed = prior && (prior.outfit !== this.state.outfit || prior.palette !== this.state.palette);
    if (prior && changed) this.saveUndo(prior);
    this.update({activeAction: null, revision: this.state.revision + (changed ? 1 : 0),
      canUndo: this.history.length > 0, notice: accepted ? "" : reason});
    this.publish();
    if (this.live) this.send({type:"studio_ack", id:plan.id, accepted, reason});
  }
  private cancel(reason: string) { if (this.plan) this.completePlan(false, reason); }
  private startAction(index: number) {
    if (!this.plan) return;
    if (index === this.plan.actions.length) { this.completePlan(true, "The browser completed the displayed actions."); return; }
    const action = this.plan.actions[index];
    if ((action.kind === "apply" || action.kind === "adjust") && !this.hasAnchor(action.itemId!)) {
      this.cancel("The required tracking anchor is missing. Step back or bring your face into view."); return;
    }
    this.update({activeAction: {planId: this.plan.id, index, action}});
    clearTimeout(this.watchdog);
    this.watchdog = window.setTimeout(() => this.cancel("The cursor could not reach its target. Ask the stylists to try again."), 5500);
  }
  receive = (event: StudioEvent) => {
    if(event.type==="wardrobe_item"){this.collection.accept(event.item,event.requestId);return;}
    if(event.type==="wardrobe_error"){this.collection.fail(event.requestId,event.message);return;}
    if (event.type === "studio_notice") { this.update({notice: String(event.message).slice(0, 300)}); return; }
    if (event.type === "studio_cancel") { if (this.plan?.id === event.id) this.cancel("The plan was interrupted."); return; }
    if (typeof event.id !== "string" || !event.id || event.id.length > 96 || this.handled.includes(event.id)) return;
    this.handled = [...this.handled.slice(-31), event.id];
    if (!this.live || this.state.paused || event.base !== this.state.revision || this.plan ||
      !Array.isArray(event.actions) || !event.actions.length || event.actions.length > 12 || !event.actions.every(a => this.canExecute(a))) {
      this.publish();
      this.send({type:"studio_ack", id:event.id, accepted:false, reason:"The studio is paused, changed or busy, or the plan is invalid."});
      return;
    }
    this.plan = event; this.before = this.look();
    this.update({notice:""});
    this.startAction(0);
  };
  finishAction = (id: string, index: number) => {
    const current = this.state.activeAction;
    if (!current || this.plan?.id !== id || current.index !== index || !this.live || this.state.paused) return;
    const a = current.action, item = a.itemId ? itemById.get(a.itemId) : undefined;
    let outfit = this.state.outfit, palette = this.state.palette;
    if (item && (a.kind === "apply" || a.kind === "adjust")) {
      if (!this.hasAnchor(item.id)) { this.cancel("The anchor moved out of view before placement."); return; }
      const wearing = outfit[item.slot];
      if (a.kind === "adjust" && wearing?.itemId !== item.id) { this.cancel("The selected item changed before adjustment."); return; }
      outfit = { ...outfit, [item.slot]: {itemId:item.id, transform:boundedTransform(a.transform || {}, wearing?.itemId === item.id ? wearing.transform : neutralTransform)} };
    }
    if (item && a.kind === "remove" && outfit[item.slot]?.itemId === item.id) {
      outfit = {...outfit}; delete outfit[item.slot];
    }
    if (a.kind === "palette") palette = a.colors!;
    else if (outfit !== this.state.outfit && !this.plan.actions.some(edit => edit.kind === "palette")) palette = [];
    this.update({outfit, palette, activity: [...this.state.activity.slice(-17), a]});
    this.startAction(index + 1);
  };
  private manual(id: string, change: "apply" | "remove" | "adjust", patch: Partial<Transform> = {}) {
    const item = itemById.get(id);
    if (!this.live || !item) return;
    if (change !== "remove" && !this.hasAnchor(id)) { this.update({notice:item.anchor === "torso" ? "Step back until both shoulders are in view." : "Bring your face into view to try this item."}); return; }
    this.cancel("The wearer changed the outfit.");
    const current = this.state.outfit[item.slot];
    if (change !== "apply" && current?.itemId !== id) return;
    const outfit = {...this.state.outfit};
    if (change === "remove") delete outfit[item.slot];
    else outfit[item.slot] = {itemId:id, transform:boundedTransform(patch, current?.itemId === id ? current.transform : neutralTransform)};
    this.saveUndo(this.look());
    // Curated swatches from an earlier design no longer describe a manual edit.
    this.update({outfit, palette:[], canUndo:true, revision:this.state.revision + 1,
      notice: change === "remove" ? item.name + " removed." : item.name + (change === "apply" ? " applied." : " adjusted.")});
    this.schedulePublish();
  }
  applyItem = (id: string) => this.manual(id, "apply");
  removeItem = (id: string) => this.manual(id, "remove");
  adjustItem = (id: string, change: Partial<Transform>) => this.manual(id, "adjust", change);
  undo = () => {
    if (!this.live) return;
    this.cancel("The wearer chose undo.");
    const prior = this.history.pop();
    if (!prior) return;
    this.update({...prior, canUndo:this.history.length > 0, revision:this.state.revision + 1, notice:"Previous outfit restored."});
    this.publish();
  };
  togglePause = () => {
    if (!this.live) return;
    const paused = !this.state.paused;
    this.cancel("The wearer paused styling.");
    this.update({paused, revision:this.state.revision+1, notice:paused ? "Stylist actions paused. You can still edit your outfit." : "Stylist actions resumed."});
    this.publish();
  };
  request = (brief: string) => {
    const text = brief.trim().slice(0,160);
    if (!text || !this.live) return;
    if (this.state.paused) { this.update({notice:"Resume the stylists before requesting a look."}); return; }
    this.cancel("The wearer changed the objective.");
    this.publish();
    this.send({type:"studio_request", brief:text});
    this.update({notice:"The stylists are reviewing your objective."});
  };
}

export default function useStudio(mirror: ReturnType<typeof useMirror>) {
  const [studio] = useState(() => new Studio(mirror.sendStudio));
  const state = useSyncExternalStore(studio.subscribe, studio.getState);
  useEffect(() => {
    const detach = mirror.bindStudio(studio);
    return () => { detach(); studio.dispose(); };
  }, [mirror.bindStudio, studio]);
  return {...state, importPhoto:studio.importPhoto, importGlb:studio.importGlb, editImport:studio.editImport, setImportPreview:studio.setImportPreview,
    setTracking:studio.setTracking, registerSnapshot:studio.registerSnapshot, finishAction:studio.finishAction,
    applyItem:studio.applyItem, removeItem:studio.removeItem, adjustItem:studio.adjustItem, undo:studio.undo, togglePause:studio.togglePause, request:studio.request};
}
