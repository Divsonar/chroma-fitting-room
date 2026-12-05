export type MirrorContext = {
  items: {id: string; name: string; category?: string}[];
  looks: {id: string; name: string; itemId?: string}[];
  selectedId?: string | null;
  activeLookId?: string | null;
  slotA?: string | null;
  slotB?: string | null;
  hasReference: boolean;
  busy: boolean;
  busyKind?: "try_on" | "edit" | "reference";
};

export type MirrorAction = {
  id: string;
  kind: "select" | "reference" | "capture_try_on" | "edit" | "refine" | "compare" | "save" | "undo";
  role: "Color" | "Form" | "Fit" | "Direction";
  instruction: string;
  itemId?: string;
  lookId?: string;
  otherLookId?: string;
  slot?: "A" | "B";
  referenceSource?: "description" | "camera" | "upload";
  colorReason?: string;
  formReason?: string;
  palette?: {name: string; hex: string}[];
};

export type MirrorAck = {
  ok: boolean; message: string; itemId?: string; lookId?: string;
  images?: {id: string; data: string}[];
};
export type ReferenceDescription = {
  id: string; name: string; category: string; color: string; hex: string; pattern: string; silhouette: string;
};
export type GenerativeBinding = {
  snapshot(): MirrorContext;
  execute(action: MirrorAction, signal: AbortSignal): Promise<MirrorAck>;
};
export type GenerativeEvent =
  | {type: "mirror_action"; action: MirrorAction}
  | {type: "mirror_cancel"; id: string}
  | {type: "mirror_reconcile"; ids: string[]}
  | {type: "mirror_acknowledged" | "mirror_access"; id?: string; token?: string}
  | {type: "mirror_reference_result"; description: ReferenceDescription}
  | {type: "mirror_error"; message: string; id?: string};

type PendingReference = {
  resolve: (value: ReferenceDescription) => void;
  reject: (error: Error) => void;
  timer: number;
};

export class GenerativeSession {
  private binding: GenerativeBinding | null = null;
  private operations = new Map<string, MirrorAck | null>();
  private controllers = new Map<string, AbortController>();
  private references = new Map<string, PendingReference>();
  private lastState = "";

  constructor(private send: (data: object) => boolean) {}
  get bound() { return this.binding !== null; }
  bind = (binding: GenerativeBinding) => {
    this.binding = binding;
    return () => { if (this.binding === binding) this.binding = null; };
  };
  snapshot = () => this.binding?.snapshot();
  sync = () => {
    const state = this.snapshot();
    if (!state) return;
    const encoded = JSON.stringify(state);
    if (encoded !== this.lastState && this.send({type: "mirror_state", state})) this.lastState = encoded;
  };
  request = (text: string) => !!text.trim() && this.send({type: "mirror_request", text: text.trim().slice(0, 360)});
  execute = async (action: MirrorAction) => {
    const operations = this.operations;
    if (operations.has(action.id)) { this.resend(action.id); return; }
    const controller = new AbortController();
    this.controllers.set(action.id, controller);
    operations.set(action.id, null);
    let result: MirrorAck;
    try {
      result = this.binding ? await this.binding.execute(action, controller.signal) : {ok: false, message: "The fitting mirror is closed."};
    } catch {
      result = {ok: false, message: "The mirror could not complete the requested action."};
    }
    if (operations !== this.operations || controller.signal.aborted) return;
    this.controllers.delete(action.id);
    // Keep a small receipt through reconnect; comparison JPEGs are released on acknowledgement.
    result = {...result, message: result.message.trim().slice(0, 360) || "Mirror action finished."};
    operations.set(action.id, result);
    this.sync();
    this.resend(action.id);
  };
  cancel = (id: string, reason = "The live stylist cancelled this action.") => {
    const controller = this.controllers.get(id);
    if (!controller) return;
    this.controllers.delete(id);
    this.operations.set(id, {ok: false, message: reason});
    controller.abort();
  };
  resend = (id: string) => {
    const result = this.operations.get(id);
    if (result) this.send({...result, type: "mirror_ack", id});
    else if (result === undefined) this.send({type: "mirror_ack", id, ok: false, message: "The action is no longer open in this browser."});
  };
  acknowledged = (id: string) => {
    const result = this.operations.get(id);
    if (result?.images) this.operations.set(id, {...result, images: undefined});
  };
  analyze = (id: string, data: string): Promise<ReferenceDescription> => new Promise((resolve, reject) => {
    if (this.references.size || !/^[A-Za-z0-9_-]{1,80}$/.test(id) || !data.startsWith("data:image/jpeg;base64,") || data.length > 214000) {
      reject(new Error("Use one JPEG reference up to 160 KB at a time."));
      return;
    }
    const timer = window.setTimeout(() => this.failReference(id, "Gemini did not identify the reference in time. Try a clearer view."), 35000);
    this.references.set(id, {resolve, reject, timer});
    if (!this.send({type: "mirror_reference", id, data: data.slice(data.indexOf(",") + 1)})) {
      this.failReference(id, "Connect the live stylist to identify this garment.");
    }
  });
  described = (description: ReferenceDescription) => {
    const reference = this.references.get(description.id);
    if (!reference) return;
    this.references.delete(description.id);
    window.clearTimeout(reference.timer);
    reference.resolve(description);
  };
  failReference = (id: string, message: string) => {
    const reference = this.references.get(id);
    if (!reference) return;
    this.references.delete(id);
    window.clearTimeout(reference.timer);
    reference.reject(new Error(message));
  };
  disconnected = () => {
    this.lastState = "";
    for (const id of this.controllers.keys()) this.cancel(id, "The connection changed before the action was confirmed.");
    for (const id of this.references.keys()) this.failReference(id, "The live connection changed. Submit the garment reference again.");
  };
  reset = () => {
    this.disconnected();
    this.operations = new Map();
  };
}
