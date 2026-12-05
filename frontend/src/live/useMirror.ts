import { useEffect, useState, useSyncExternalStore } from "react";
import { cameraConstraints, getFrame, imageData, MirrorAudio, packet } from "./media";
import type { FacingMode, Slot } from "./media";
import type { StudioBridge, StudioClientMessage, StudioEvent } from "../studio/contracts";
import { itemById } from "../studio/contracts";
import { GenerativeSession } from "./generative";
import type { GenerativeEvent } from "./generative";

export type { Slot } from "./media";
export type Status = "idle" | "requesting" | "connecting" | "listening" | "speaking" | "reconnecting" | "ended" | "error";
export type Look = { image: string; label: string; mode?: "physical" | "composite"; itemIds?: string[] };
export type Swatch = { name: string; hex: string };
type Looks = Record<Slot, Look | null>;
type StartOptions = { voiceCapture?: boolean };
type ServerMessage =
  | StudioEvent
  | GenerativeEvent
  | { type: "ready"; resume: string; model: string }
  | { type: "reconnecting" | "interrupted" | "turn_complete" | "wearer_speaking" }
  | { type: "caption"; speaker: string; text: string }
  | { type: "capture_request" | "capture_cancelled"; slot: Slot; request: string }
  | { type: "snapshot_ack"; slot: Slot; id: number; accepted: boolean }
  | { type: "palette"; colors: Swatch[]; lighting: string; source?: string }
  | { type: "comparison" | "comparison_preview"; choice: string; reason: string; source: string; confidence?: number; evaluatedChoice?: string }
  | { type: "comparison_pending"; keepPalette?: boolean }
  | { type: "comparison_cancelled"; clear?: boolean }
  | { type: "comparison_unavailable"; message: string }
  | { type: "preferences"; preference: string; occasion: string }
  | { type: "error"; message: string };

type State = {
  generationToken: string | null; generationError: string | null;
  status: Status; stream: MediaStream | null; muted: boolean; cameraOn: boolean;
  canSwitchCamera: boolean; facingMode: FacingMode; level: number; caption: string;
  error: string | null; looks: Looks; palette: Swatch[]; lighting: string;
  recommendation: string; choice: string | null; source: string | null;
  comparisonPending: boolean; paletteSource: string | null;
  confidence: number | null; evaluatedChoice: string | null; occasion: string;
  captions: boolean; voiceCapture: boolean; pendingCapture: Slot | null;
};
const emptyLooks = (): Looks => ({ A: null, B: null });
const emptyComparison = { recommendation: "", choice: null, source: null, confidence: null, evaluatedChoice: null };
const storageKey = "chroma.saved-looks.v1";
const validSlot = (value: unknown): value is Slot => value === "A" || value === "B";

function loadLooks(): Looks {
  try {
    const raw = localStorage.getItem(storageKey);
    const data = raw && raw.length <= 440000 ? JSON.parse(raw) : {};
    const looks = emptyLooks();
    for (const slot of ["A", "B"] as const) {
      const image = data?.[slot]?.image;
      if (typeof image === "string" && image.length <= 214000 && /^data:image\/jpeg;base64,\/9j\//.test(image)) {
        const mode = data[slot].mode === "composite" ? "composite" : "physical";
        const itemIds = Array.isArray(data[slot].itemIds) ? data[slot].itemIds.filter((id: unknown) => typeof id === "string" && itemById.has(id)).slice(0, 4) : [];
        looks[slot] = { image, label: "Option " + slot, mode, itemIds };
      }
    }
    return looks;
  } catch { return emptyLooks(); }
}

function mediaError(error: unknown): string {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "Allow camera and microphone access in your browser, then start the mirror again.";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "Connect a camera and microphone, then start the mirror again.";
  if (name === "NotReadableError") return "Your camera or microphone is busy. Release it in the other app and try again.";
  return "The browser could not start the mirror. Check your camera, microphone and audio output, then try again.";
}

class Mirror {
  state: State = {
    generationToken: null, generationError: null,
    status: "idle", stream: null, muted: false, cameraOn: false, level: 0, facingMode: "user",
    canSwitchCamera: false, caption: "", captions: false, error: null, looks: loadLooks(),
    palette: [], paletteSource: null, comparisonPending: false, lighting: "", occasion: "", voiceCapture: false, pendingCapture: null, ...emptyComparison,
  };
  private listeners = new Set<() => void>();
  private generation = 0;
  private socket: WebSocket | null = null;
  private audio: MirrorAudio | null = null;
  private video: HTMLVideoElement | null = null;
  private hardware: MediaStream | null = null;
  private ready = false;
  private greeted = false;
  private resume = "";
  private retries = 0;
  private preference = "";
  private captionSpeaker = "";
  private newCaption = true;
  private flipping = false;
  private frameTimer = 0;
  private meterTimer = 0;
  private connectTimer = 0;
  private retryTimer = 0;
  private confirmTimer = 0;
  private remoteTurnEnded = false;
  private speechFrames = 0;
  private captureID = 0;
  private voiceRequest: string | null = null;
  private staged: Partial<Record<Slot, { id: number; look: Look }>> = {};
  private studio: StudioBridge | null = null;
  readonly digital = new GenerativeSession(data => {
    if (!this.active()) return false;
    this.send(data);
    return true;
  });
  captureFrame = () => this.active() && this.state.cameraOn ? getFrame(this.video) : null;
  bindStudio = (studio: StudioBridge) => {
    this.studio = studio;
    return () => { if (this.studio === studio) this.studio = null; };
  };
  sendStudio = (message: StudioClientMessage) => this.send(message);
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  snapshot = () => this.state;
  private update(patch: Partial<State>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach(listener => listener());
  }
  private active = () => this.ready && this.socket?.readyState === WebSocket.OPEN;
  private send(data: object) {
    if (this.active()) this.socket!.send(JSON.stringify(data));
  }
  private sendMedia(type: 1 | 2, bytes: Uint8Array) {
    if (this.active() && this.socket!.bufferedAmount < 96_000) this.socket!.send(packet(type, bytes));
  }
  private release() {
    this.digital.reset();
    this.generation++;
    this.ready = false;
    for (const n of [this.frameTimer, this.meterTimer, this.connectTimer, this.retryTimer, this.confirmTimer]) window.clearTimeout(n);
    if (this.socket) {
      this.socket.onclose = this.socket.onmessage = this.socket.onopen = this.socket.onerror = null;
      this.socket.close(1000);
      this.socket = null;
    }
    this.audio?.close();
    this.audio = null;
    for (const track of this.hardware?.getTracks() ?? []) track.stop();
    this.hardware = null;
    if (this.video) {
      this.video.pause();
      this.video.srcObject = null;
      this.video = null;
    }
    this.resume = "";
    this.voiceRequest = null;
    this.staged = {};
    this.greeted = this.flipping = false;
    this.remoteTurnEnded = false;
    this.speechFrames = 0;
    this.retries = 0;
  }
  private finish(status: "ended" | "error", error: string | null = null) {
    this.release();
    this.studio?.ended();
    this.update({ status, error, stream: null, muted: false, cameraOn: false, level: 0, generationToken: null, generationError: null,
      canSwitchCamera: false, voiceCapture: false, pendingCapture: null, comparisonPending: false, caption: "" });
  }
  dispose = () => { this.release(); };
  end = () => {
    this.send({ type: "end" });
    this.finish("ended");
  };
  start = async (options: StartOptions = {}) => {
    if (!["idle", "ended", "error"].includes(this.state.status)) return;
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext) {
      this.finish("error", "Open the mirror over HTTPS in a browser with camera, microphone and Web Audio support.");
      return;
    }
    this.release();
    const generation = this.generation;
    this.update({ status: "requesting", error: null, caption: "", muted: false, cameraOn: false, generationToken: null, generationError: null,
      voiceCapture: options.voiceCapture === true, facingMode: "user" });
    try {
      this.audio = new MirrorAudio();
      const audioReady = this.audio.ctx.resume();
      // Request capture and unlock output within the same user gesture.
      const mediaPromise = navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: cameraConstraints("user"),
      }).then(media => {
        if (this.generation !== generation) media.getTracks().forEach(t => t.stop());
        else this.hardware = media;
        return media;
      });
      const [media] = await Promise.all([mediaPromise, audioReady]);
      if (generation !== this.generation) return;
      this.video = document.createElement("video");
      this.video.muted = true;
      this.video.playsInline = true;
      this.video.autoplay = true;
      this.video.srcObject = media;
      const echoCancelled = media.getAudioTracks()[0]?.getSettings().echoCancellation === true;
      await Promise.all([this.video.play(), this.audio.microphone(media, (bytes, rms) => {
        if (this.state.muted) return;
        this.sendMedia(1, bytes);
        if (echoCancelled && this.remoteTurnEnded && this.state.status === "speaking") {
          // The server may have generated the whole utterance before local playout.
          // Three voiced 40 ms mic frames cancel just that residual speaker queue.
          this.speechFrames = rms > 0.035 ? this.speechFrames + 1 : 0;
          if (this.speechFrames >= 3) this.stopPlaybackTail();
        } else this.speechFrames = 0;
      })]);
      if (generation !== this.generation) return;
      media.getTracks().forEach(track => this.watchTrack(track, generation));
      const facingMode = media.getVideoTracks()[0].getSettings().facingMode === "environment" ? "environment" : "user";
      this.update({ status: "connecting", stream: media, cameraOn: true, facingMode });
      navigator.mediaDevices.enumerateDevices().then(devices => {
        if (generation === this.generation) this.update({ canSwitchCamera: devices.filter(d => d.kind === "videoinput").length > 1 });
      }).catch(() => {});
      this.frameTimer = window.setInterval(() => {
        if (!this.active() || !this.state.cameraOn) return;
        const photo = getFrame(this.video);
        if (photo) this.sendMedia(2, Uint8Array.from(atob(imageData(photo)), c => c.charCodeAt(0)));
      }, 1050);
      this.meterTimer = window.setInterval(() => {
        if (this.active() && this.audio) this.update({ level: this.audio.level(this.state.status === "speaking", this.state.muted) });
      }, 100);
      this.connect(generation);
    } catch (error) {
      if (generation === this.generation) this.finish("error", mediaError(error));
    }
  };
  private watchTrack(track: MediaStreamTrack, generation: number) {
    track.onended = () => {
      if (this.generation === generation && this.hardware?.getTracks().includes(track)) {
        this.finish("error", "A camera or microphone disconnected. Reconnect the device and start the mirror again.");
      }
    };
  }
  private connect(generation: number) {
    if (generation !== this.generation) return;
    const endpoint = new URL("/ws/live", window.location.href);
    endpoint.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const socket = this.socket = new WebSocket(endpoint);
    socket.binaryType = "arraybuffer";
    this.connectTimer = window.setTimeout(() => {
      if (!this.ready && this.socket === socket) socket.close();
    }, 16000);
    socket.onopen = () => socket.send(JSON.stringify({ type: "start", resume: this.resume, generative: this.digital.bound, studio: !!this.studio && !this.digital.bound }));
    socket.onmessage = event => {
      if (this.socket !== socket || generation !== this.generation) return;
      if (event.data instanceof ArrayBuffer) {
        if (!this.ready) return;
        this.remoteTurnEnded = false;
        this.update({ status: "speaking" });
        this.audio?.play(event.data, () => {
          if (this.active()) this.update({ status: "listening" });
        });
      } else {
        try { this.message(JSON.parse(event.data)); }
        catch { this.finish("error", "The mirror received an unreadable response. Start a new session to reconnect."); }
      }
    };
    socket.onclose = () => {
      if (this.socket !== socket || generation !== this.generation) return;
      this.update({generationToken: null});
      this.interrupt("reconnecting");
      this.ready = false;
      window.clearTimeout(this.connectTimer);
      if (++this.retries > 3) {
        this.finish("error", "The connection to the mirror was lost. Check your network and start again.");
      } else {
        this.retryTimer = window.setTimeout(() => this.connect(generation), 600 * 2 ** (this.retries - 1));
      }
    };
  }
  private interrupt(status: "listening" | "reconnecting") {
    this.audio?.interrupt();
    if (this.state.pendingCapture && status === "listening") this.declineCapture();
    if (status === "reconnecting") {
      this.digital.disconnected();
      this.studio?.disconnected();
      this.staged = {};
      this.voiceRequest = null;
    }
    this.newCaption = true;
    this.update({ status, level: 0, caption: "", pendingCapture: null });
  }
  private stopPlaybackTail() {
    if (this.remoteTurnEnded && this.state.status === "speaking") {
      this.audio?.interrupt();
      this.update({ status: "listening", level: 0, caption: "" });
      this.newCaption = true;
    }
    this.speechFrames = 0;
  }
  private message(msg: ServerMessage) {
    switch (msg.type) {
      case "ready": {
        window.clearTimeout(this.connectTimer);
        this.resume = msg.resume;
        this.ready = true;
        if (this.digital.bound) {
          this.send({type: "sync", mirror: this.digital.snapshot(), occasion: this.state.occasion,
            preference: this.preference, greet: !this.greeted});
          if (!this.state.cameraOn) this.send({type: "camera", on: false});
          this.greeted = true;
          this.update({status: "listening", error: null});
          break;
        }
        const looks: Partial<Record<Slot, string>> = {};
        for (const slot of ["A", "B"] as const) {
          if (this.state.looks[slot]) looks[slot] = imageData(this.state.looks[slot]!.image);
        }
        const lookModes = Object.fromEntries(Object.entries(this.state.looks).filter(([,v]) => v).map(([slot,v]) => [slot, v!.mode || "physical"]));
        const lookItems = Object.fromEntries(Object.entries(this.state.looks).filter(([,v]) => v).map(([slot,v]) => [slot, (v!.itemIds || []).filter(id=>itemById.has(id))]));
        this.send({ type: "sync", looks, lookModes, lookItems, studio: this.studio?.snapshot(), wardrobe:this.studio?.wardrobe(),
          occasion: this.state.occasion, preference: this.preference, greet: !this.greeted });
        this.studio?.connected();
        if (!this.state.cameraOn) this.send({ type: "camera", on: false });
        this.greeted = true;
        this.update({ status: "listening", error: null });
        break;
      }
      case "reconnecting":
        this.ready = false;
        this.interrupt("reconnecting");
        break;
      case "interrupted": this.interrupt("listening"); break;
      case "mirror_access": this.update({generationToken: msg.token ?? null, generationError: null}); break;
      case "mirror_action": void this.digital.execute(msg.action); break;
      case "mirror_cancel": this.digital.cancel(msg.id); break;
      case "mirror_reconcile": for (const id of msg.ids) this.digital.resend(id); break;
      case "mirror_acknowledged": if (msg.id) this.digital.acknowledged(msg.id); break;
      case "mirror_reference_result": this.digital.described(msg.description); break;
      case "mirror_error":
        if (msg.id) this.digital.failReference(msg.id, msg.message);
        this.update({generationError: msg.message});
        break;
      case "turn_complete": this.newCaption = true; this.remoteTurnEnded = true; break;
      case "wearer_speaking": this.stopPlaybackTail(); break;
      case "studio_plan":
      case "wardrobe_item":
      case "wardrobe_error":
      case "studio_cancel":
      case "studio_notice": this.studio?.receive(msg); break;
      case "caption": {
        if (msg.speaker === "You") this.stopPlaybackTail();
        const fresh = this.newCaption || this.captionSpeaker !== msg.speaker;
        const caption = fresh ? msg.speaker + " · " + msg.text : this.state.caption + msg.text;
        this.newCaption = false;
        this.captionSpeaker = msg.speaker;
        this.update({ caption: caption.slice(-560) });
        break;
      }
      case "capture_request":
        if (this.digital.bound) break;
        if (validSlot(msg.slot)) {
          this.voiceRequest = msg.request;
          if (!this.state.cameraOn || this.state.voiceCapture) this.take(msg.slot, true);
          else {
            this.update({ pendingCapture: msg.slot });
            window.clearTimeout(this.confirmTimer);
            this.confirmTimer = window.setTimeout(this.declineCapture, 25000);
          }
        }
        break;
      case "capture_cancelled":
        if (this.voiceRequest === msg.request) {
          this.voiceRequest = null;
          window.clearTimeout(this.confirmTimer);
          this.update({ pendingCapture: null });
        }
        break;
      case "snapshot_ack": {
        const staged = this.staged[msg.slot];
        if (staged?.id !== msg.id) break;
        delete this.staged[msg.slot];
        if (msg.accepted) {
          const look = staged.look;
          this.update({ looks: { ...this.state.looks, [msg.slot]: look },
            ...emptyComparison, palette: [], lighting: "", error: null });
        }
        break;
      }
      case "palette": this.update({ palette: msg.colors, lighting: msg.lighting, paletteSource: msg.source ?? "Gemini Live" }); break;
      case "comparison_pending":
        this.audio?.interrupt();
        this.newCaption = true;
        this.update({ ...emptyComparison, comparisonPending: true, recommendation: "Comparing your two looks…", status: "listening",
          caption: "", level: 0, ...(msg.keepPalette ? {} : { palette: [], paletteSource: null, lighting: "" }) });
        break;
      case "comparison_unavailable":
        this.update({ ...emptyComparison, comparisonPending: false, recommendation: msg.message });
        break;
      case "comparison_cancelled":
        this.update(msg.clear ? {...emptyComparison, comparisonPending: false, palette: [], paletteSource: null, lighting: ""} :
          this.state.choice ? { comparisonPending: false } : { ...emptyComparison, comparisonPending: false });
        break;
      case "comparison":
      case "comparison_preview":
        this.update({ comparisonPending: msg.type === "comparison_preview", choice: msg.choice, recommendation: msg.reason, confidence: msg.confidence ?? null,
          source: msg.source, evaluatedChoice: msg.evaluatedChoice ?? null });
        break;
      case "preferences":
        this.preference = msg.preference;
        this.update({ occasion: msg.occasion });
        break;
      case "error": this.finish("error", msg.message); break;
    }
  }
  private take(slot: Slot, voice: boolean) {
    if (!voice && this.state.pendingCapture && this.state.pendingCapture !== slot) this.declineCapture();
    window.clearTimeout(this.confirmTimer);
    const state = this.studio?.snapshot();
    const itemIds = Object.values(state?.outfit ?? {}).map(worn => worn.itemId);
    const composite = itemIds.length > 0;
    const anchored = state && itemIds.every(id => itemById.get(id)?.anchor === "torso" ? state.tracking.torso : state.tracking.face);
    const photo = this.active() && this.state.cameraOn && (composite
      ? anchored && this.studio?.composite()
      : getFrame(this.video));
    if (!photo) {
      if (voice) this.send({ type: "snapshot", slot, voice, request: this.voiceRequest, declined: true });
      if (voice) this.voiceRequest = null;
      this.update({ pendingCapture: null, error: composite ? "Bring your face and the selected garments into view before capturing this AR look." : "Wait for a clear camera frame before capturing a look." });
      return;
    }
    const id = ++this.captureID;
    const mode = composite ? "composite" : "physical";
    this.staged[slot] = { id, look: { image: photo, label: "Option " + slot, mode, itemIds } };
    this.send({ type: "snapshot", slot, id, voice, mode, itemIds, request: voice ? this.voiceRequest : null, data: imageData(photo) });
    if (voice) this.voiceRequest = null;
    this.update({ pendingCapture: null });
  }
  capture = (slot: Slot) => this.take(slot, this.state.pendingCapture === slot);
  confirmCapture = () => { if (this.state.pendingCapture) this.take(this.state.pendingCapture, true); };
  declineCapture = () => {
    if (this.state.pendingCapture) this.send({ type: "snapshot", slot: this.state.pendingCapture, voice: true, request: this.voiceRequest, declined: true });
    this.voiceRequest = null;
    this.update({ pendingCapture: null });
  };
  compare = () => { if (this.state.looks.A && this.state.looks.B && !this.state.comparisonPending) this.send({ type: "compare" }); };
  setOccasion = (value: string) => {
    const occasion = value.trim().slice(0, 160);
    if (occasion === this.state.occasion) return;
    this.update({ occasion, ...emptyComparison });
    this.send({ type: "occasion", value: occasion });
  };
  toggleMute = () => {
    if (!this.hardware) return;
    const muted = !this.state.muted;
    this.hardware.getAudioTracks().forEach(track => { track.enabled = !muted; });
    this.update({ muted });
    if (muted) this.send({ type: "audio_end" });
  };
  toggleCamera = () => {
    if (!this.hardware?.getVideoTracks().length || this.flipping) return;
    const cameraOn = !this.state.cameraOn;
    this.hardware.getVideoTracks().forEach(track => { track.enabled = cameraOn; });
    this.update({ cameraOn });
    this.send({ type: "camera", on: cameraOn });
    if (!cameraOn && this.state.pendingCapture) this.declineCapture();
  };
  switchCamera = async () => {
    if (!this.hardware || !this.state.canSwitchCamera || this.flipping) return;
    this.flipping = true;
    const generation = this.generation;
    const old = this.hardware.getVideoTracks()[0];
    const oldFacing = this.state.facingMode;
    const newFacing = oldFacing === "user" ? "environment" : "user";
    const wasOn = this.state.cameraOn;
    const oldId = old?.getSettings().deviceId;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      if (generation !== this.generation || !this.hardware) return;
      const other = devices.find(d => d.kind === "videoinput" && d.deviceId !== oldId);
      if (!other) return;
      if (old) {
        old.stop();
        this.hardware.removeTrack(old);
      }
      this.update({ cameraOn: false });
      let replacement: MediaStream;
      try {
        replacement = await navigator.mediaDevices.getUserMedia({ video: { ...cameraConstraints(newFacing), deviceId: { exact: other.deviceId } } });
      } catch {
        replacement = await navigator.mediaDevices.getUserMedia({ video: cameraConstraints(oldFacing) });
      }
      const track = replacement.getVideoTracks()[0];
      if (generation !== this.generation || !this.hardware) { track.stop(); return; }
      track.enabled = wasOn;
      this.watchTrack(track, generation);
      this.hardware = new MediaStream([...this.hardware.getAudioTracks(), track]);
      if (this.video) this.video.srcObject = this.hardware;
      const mode = track.getSettings().facingMode;
      this.update({ stream: this.hardware, cameraOn: wasOn, facingMode: mode === "environment" ? "environment" : "user" });
    } catch {
      if (generation === this.generation) this.update({ cameraOn: false, error: "Camera switching failed. Switch again or restart the session." });
    } finally { if (generation === this.generation) this.flipping = false; }
  };
  toggleCaptions = () => this.update({ captions: !this.state.captions });
  saveLooks = () => {
    if (!this.state.looks.A && !this.state.looks.B) return false;
    try { localStorage.setItem(storageKey, JSON.stringify(this.state.looks)); return true; }
    catch { this.update({ error: "Your browser could not save these looks on this device." }); return false; }
  };
  clearLooks = () => {
    if (this.state.pendingCapture) this.declineCapture();
    this.staged = {};
    let error: string | null = null;
    try { localStorage.removeItem(storageKey); }
    catch { error = "The browser blocked deletion of saved looks. Clear this site's browser storage to remove them."; }
    this.update({ looks: emptyLooks(), palette: [], paletteSource: null, comparisonPending: false, lighting: "", ...emptyComparison, error });
    this.send({ type: "clear" });
  };
}

export default function useMirror() {
  const [mirror] = useState(() => new Mirror());
  const state = useSyncExternalStore(mirror.subscribe, mirror.snapshot);
  useEffect(() => {
    window.addEventListener("pagehide", mirror.end);
    return () => {
      window.removeEventListener("pagehide", mirror.end);
      mirror.dispose();
    };
  }, [mirror]);
  return { ...state, bindStudio: mirror.bindStudio, sendStudio: mirror.sendStudio,
    bindGenerative: mirror.digital.bind, syncGenerative: mirror.digital.sync, requestGenerative: mirror.digital.request,
    analyzeReference: mirror.digital.analyze, captureFrame: mirror.captureFrame,
    start: mirror.start, end: mirror.end, toggleMute: mirror.toggleMute, toggleCamera: mirror.toggleCamera,
    switchCamera: mirror.switchCamera, toggleCaptions: mirror.toggleCaptions, capture: mirror.capture, compare: mirror.compare,
    clearLooks: mirror.clearLooks, saveLooks: mirror.saveLooks, setOccasion: mirror.setOccasion, confirmCapture: mirror.confirmCapture,
    declineCapture: mirror.declineCapture };
}
