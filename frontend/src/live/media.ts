// ?no-inline gives the worklet its own same-origin URL under a strict CSP.
import workletURL from "./capture.worklet.js?url&no-inline";

export type Slot = "A" | "B";
export type FacingMode = "user" | "environment";

export function cameraConstraints(facingMode: FacingMode): MediaTrackConstraints {
  return { facingMode: { ideal: facingMode }, width: { ideal: 960 }, height: { ideal: 720 } };
}

export function getFrame(video: HTMLVideoElement | null): string | null {
  if (!video || !video.videoWidth || !video.videoHeight || video.readyState < 2) return null;
  const scale = Math.min(1, 768 / Math.max(video.videoWidth, video.videoHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
  canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  const image = canvas.toDataURL("image/jpeg", 0.72);
  if (image.length < 210000) return image;
  const compact = canvas.toDataURL("image/jpeg", 0.42);
  return compact.length < 210000 ? compact : null;
}

export function imageData(url: string) {
  return url.slice(url.indexOf(",") + 1);
}

export function packet(tag: 1 | 2, bytes: Uint8Array): ArrayBuffer {
  const data = new Uint8Array(bytes.length + 1);
  data[0] = tag;
  data.set(bytes, 1);
  return data.buffer;
}

export class MirrorAudio {
  readonly ctx = new AudioContext({ latencyHint: "interactive" });
  private queue = new Set<AudioBufferSourceNode>();
  private next = 0;
  private recorder?: AudioWorkletNode;
  private source?: MediaStreamAudioSourceNode;
  private analyser = this.ctx.createAnalyser();
  private wave = new Uint8Array(256);
  private micLevel = 0;

  constructor() {
    this.analyser.fftSize = this.wave.length;
    this.analyser.connect(this.ctx.destination);
  }

  async microphone(stream: MediaStream, send: (pcm: Uint8Array, rms: number) => void) {
    await this.ctx.audioWorklet.addModule(workletURL);
    if (this.ctx.state === "closed") return;
    this.source = this.ctx.createMediaStreamSource(stream);
    this.recorder = new AudioWorkletNode(this.ctx, "chroma-microphone", {
      channelCount: 1, channelCountMode: "explicit",
    });
    this.source.connect(this.recorder);
    const silence = this.ctx.createGain();
    silence.gain.value = 0;
    this.recorder.connect(silence).connect(this.ctx.destination);
    this.recorder.port.onmessage = ({ data }: MessageEvent<{ pcm: ArrayBuffer; level: number }>) => {
      this.micLevel = data.level;
      send(new Uint8Array(data.pcm), data.level);
    };
  }

  play(pcm: ArrayBuffer, onDrain: () => void) {
    if (!pcm.byteLength || pcm.byteLength % 2 || this.ctx.state === "closed") return;
    const samples = new Int16Array(pcm);
    const buffer = this.ctx.createBuffer(1, samples.length, 24_000);
    const out = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) out[i] = samples[i] / 32768;
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.analyser);
    this.queue.add(source);
    const start = Math.max(this.ctx.currentTime + 0.012, this.next);
    this.next = start + buffer.duration;
    source.onended = () => {
      this.queue.delete(source);
      source.disconnect();
      if (!this.queue.size) onDrain();
    };
    source.start(start);
  }

  level(speaking: boolean, muted: boolean) {
    if (!speaking) return muted ? 0 : Math.min(1, this.micLevel * 6);
    this.analyser.getByteTimeDomainData(this.wave);
    const energy = this.wave.reduce((sum, x) => sum + ((x - 128) / 128) ** 2, 0);
    return Math.min(1, Math.sqrt(energy / this.wave.length) * 6);
  }

  interrupt() {
    for (const source of this.queue) {
      source.onended = null;
      source.stop();
      source.disconnect();
    }
    this.queue.clear();
    this.next = 0;
  }

  close() {
    this.interrupt();
    this.source?.disconnect();
    this.recorder?.port.close();
    this.recorder?.disconnect();
    if (this.ctx.state !== "closed") void this.ctx.close().catch(() => {});
  }
}
