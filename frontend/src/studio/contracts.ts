import wardrobe from "../../../shared/catalog.json";

export type StudioSlot = "eyewear" | "hat" | "top" | "jacket";
export type Anchor = "face" | "head" | "torso";
export type Role = "hue" | "form" | "muse";
export type Transform = { x: number; y: number; scale: number; rotation: number };
export type WornItem = { itemId: string; transform: Transform };
export type StudioOutfit = Partial<Record<StudioSlot, WornItem>>;
export type TrackingInfo = { face: boolean; torso: boolean; status: "loading" | "ready" | "unavailable" | "off" };
export type StudioColor = { name: string; hex: string };
export const patterns = ["solid","stripes","checks","dots","floral","graphic"] as const;
export const finishes = ["matte","satin","glossy","metallic"] as const;
export const silhouettes = ["regular","relaxed","tailored"] as const;
export type Pattern = typeof patterns[number];
export type Finish = typeof finishes[number];
export type Silhouette = typeof silhouettes[number];
export type CatalogItem = {
  id: string; name: string; slot: StudioSlot; anchor: Anchor; color: string; material: string; hex: string;
  origin?: "photo" | "glb"; templateId?:string; pattern?:Pattern; finish?:Finish; silhouette?:Silhouette; secondaryHex?:string;
  modelUrl?:string; previewUrl?:string;
};
export type WardrobeItem = Required<Pick<CatalogItem,"id"|"name"|"slot"|"anchor"|"color"|"material"|"hex"|"origin"|"templateId"|"pattern"|"finish">> & Pick<CatalogItem,"silhouette"|"secondaryHex">;
export type StudioAction = {
  role: Role; kind: "apply" | "adjust" | "remove" | "propose" | "palette";
  rationale: string; itemId?: string; transform?: Partial<Transform>; colors?: StudioColor[];
  source?: "Gemini Decisions" | "Gemini Live"; confidence?: number;
};
export type StudioPlan = { type: "studio_plan"; id: string; base: number; actions: StudioAction[] };
export type StudioState = { revision: number; outfit: StudioOutfit; tracking: {face: boolean; torso: boolean}; paused: boolean };
export type StudioEvent = StudioPlan | {type: "studio_cancel"; id: string} | {type: "studio_notice"; message: string}
  | {type:"wardrobe_item";item:WardrobeItem;requestId?:string} | {type:"wardrobe_error";message:string;requestId?:string};
export type StudioClientMessage =
  | ({type: "studio_state"} & StudioState)
  | {type: "studio_ack"; id: string; accepted: boolean; reason: string}
  | {type: "studio_request"; brief: string}
  | {type:"wardrobe_photo";data:string;requestId:string}
  | {type:"wardrobe_register"|"wardrobe_update";item:WardrobeItem;requestId:string};
export type StudioBridge = {
  snapshot: () => StudioState; composite: () => string | null; receive: (event: StudioEvent) => void;
  connected: () => void; disconnected: () => void; ended: () => void; wardrobe:()=>WardrobeItem[];
};
export const catalog = wardrobe as CatalogItem[];
export const itemById = new Map(catalog.map(item => [item.id, item]));
export function descriptor(item:CatalogItem): WardrobeItem {
  if (!item.origin || !item.templateId || !item.pattern || !item.finish) throw new Error("Missing import details.");
  const {id,name,slot,anchor,color,material,hex,origin,templateId,pattern,finish,silhouette,secondaryHex}=item;
  return {id,name,slot,anchor,color,material,hex,origin,templateId,pattern,finish,silhouette,...(secondaryHex?{secondaryHex}:{})};
}
export function thumbnail(item:CatalogItem) {
  return item.previewUrl || '/wardrobe/'+(item.templateId || item.id)+'.webp';
}
export const neutralTransform: Transform = { x: 0, y: 0, scale: 1, rotation: 0 };
export function boundedTransform(input: Partial<Transform>, base: Transform = neutralTransform): Transform {
  const bound = (value: number | undefined, fallback: number, low: number, high: number) =>
    typeof value === "number" && Number.isFinite(value) ? Math.max(low, Math.min(high, value)) : fallback;
  return {
    x: bound(input.x, base.x, -.35, .35), y: bound(input.y, base.y, -.35, .35),
    scale: bound(input.scale, base.scale, .65, 1.45), rotation: bound(input.rotation, base.rotation, -25, 25),
  };
}
