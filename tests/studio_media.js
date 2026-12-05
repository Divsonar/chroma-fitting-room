// Playwright-only devices. WebSocket events, inference and playback remain the deployed app's own.
(() => {
  const q = window.studioProbe = {
    captures: [], requests: [], comparisons: [], plans: [], acks: [], notices: [], states: [], cursors: {}, resyncs: [],
    imports: [], registrations: [], importErrors: [],
    sentFrames: [], inputBytes: 0, nativeBytes: 0, peak: 0, scheduled: 0, stopped: 0,
    interruptions: 0, ready: 0, sockets: 0, permissionCalls: 0, captions: [], blank: false,
  };
  const time = () => Math.round(performance.now());
  const NativeSocket = window.WebSocket;
  window.WebSocket = class extends NativeSocket {
    constructor(...args) {
      super(...args); q.socket = this; q.sockets++;
      this.addEventListener("message", ({data}) => {
        if (typeof data === "string") {
          const m = JSON.parse(data);
          if (m.type === "ready") { q.ready++; q.model = m.model; }
          if (m.type === "capture_request") q.requests.push({slot:m.slot,time:time()});
          if (m.type === "caption") q.captions.push([time(),m.speaker,m.text]);
          if (m.type === "interrupted") q.interruptions++;
          if (m.type === "studio_plan") q.plans.push(m);
          if (m.type === "studio_notice") q.notices.push(m.message);
          if (m.type === "wardrobe_item") q.imports.push(m.item);
          if (m.type === "wardrobe_error") q.importErrors.push(m.message);
          if (m.type === "comparison") q.comparisons.push({source:m.source,choice:m.choice,confidence:m.confidence});
        } else if (data instanceof ArrayBuffer) {
          q.nativeBytes += data.byteLength; q.lastOutput = time();
          const samples = new Int16Array(data);
          for (let i = 0; i < samples.length; i += 8) q.peak = Math.max(q.peak, Math.abs(samples[i]));
        }
      });
    }
    send(data) {
      if (typeof data === "string") {
        const m = JSON.parse(data);
        if (m.type === "studio_state") q.states.push({revision:m.revision,tracking:m.tracking,paused:m.paused});
        if (m.type === "studio_ack") q.acks.push({id:m.id,accepted:m.accepted,reason:m.reason});
        if (m.type === "wardrobe_register") q.registrations.push(Object.keys(m.item).sort());
        if (m.type === "snapshot" && m.data) q.captures.push({slot:m.slot,mode:m.mode,items:m.itemIds,voice:m.voice,time:time(),id:m.id});
        if (m.type === "sync") q.resyncs.push({items:Object.values(m.studio?.outfit || {}).map(x=>x.itemId),modes:m.lookModes,wardrobe:(m.wardrobe||[]).map(i=>i.id)});
      } else if (data instanceof ArrayBuffer) {
        const kind = new Uint8Array(data,0,1)[0];
        if (kind === 1) q.inputBytes += data.byteLength - 1;
        if (kind === 2) q.sentFrames.push(time());
      }
      super.send(data);
    }
  };
  for (const method of ["start","stop"]) {
    const original = AudioBufferSourceNode.prototype[method];
    AudioBufferSourceNode.prototype[method] = function(...args) {
      if (this.buffer?.sampleRate === 24000 && this.context !== q.inputContext)
        method === "start" ? q.scheduled++ : q.stopped++;
      return original.apply(this,args);
    };
  }
  const getPermission = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async constraints => {
    // Edge supplies its test devices. Exercise the permission path, then substitute the known wearer.
    let granted;
    try { granted = await getPermission(constraints); }
    catch (error) { q.deviceError=error.name + ": " + error.message; throw error; }
    q.permissionCalls++;
    granted.getTracks().forEach(track=>track.stop());
    q.inputContext = new AudioContext();
    await q.inputContext.resume();
    q.mic = q.inputContext.createMediaStreamDestination();
    const canvas = document.createElement("canvas");
    canvas.width = 900; canvas.height = 600;
    const ctx = canvas.getContext("2d",{alpha:false});
    const draw = () => {
      const t = performance.now()/1300;
      ctx.fillStyle = "#dadee5"; ctx.fillRect(0,0,900,600);
      if (!q.blank) {
        ctx.save(); ctx.translate(450+Math.sin(t)*39,300+Math.cos(t*.7)*4);
        ctx.rotate(.021*Math.sin(t*.8)); ctx.drawImage(q.image,-472,-315,944,630); ctx.restore();
      }
      const cursor = document.querySelector("[data-action-cursor]");
      if (cursor) {
        const rect = cursor.getBoundingClientRect();
        const key = [cursor.dataset.actionCursor,cursor.dataset.actionKind,cursor.dataset.actionItem || ""].join("/");
        const trace = q.cursors[key] ||= {minX:rect.x,maxX:rect.x,minY:rect.y,maxY:rect.y,samples:0};
        trace.samples++;
        trace.minX=Math.min(trace.minX,rect.x); trace.maxX=Math.max(trace.maxX,rect.x);
        trace.minY=Math.min(trace.minY,rect.y); trace.maxY=Math.max(trace.maxY,rect.y);
      }
    };
    draw();
    q.timer = setInterval(draw,65);
    const stream = canvas.captureStream(15);
    stream.addTrack(q.mic.stream.getAudioTracks()[0]);
    q.tracks = stream.getTracks();
    return stream;
  };
  q.say = async encoded => {
    const bytes = Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
    const buffer = await q.inputContext.decodeAudioData(bytes.buffer);
    const node = q.inputContext.createBufferSource(); node.buffer=buffer; node.connect(q.mic); node.start();
    return buffer.duration;
  };
})();
