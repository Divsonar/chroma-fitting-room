/* Runs only in the recorder's private control tab. */
window.setupChromaRecorder = function setupChromaRecorder(options) {
  const get = id => document.getElementById(id);
  const state = get("state");
  const consent = get("consent");
  const start = get("start");
  const stop = get("stop");
  let recording, audio, display, microphone;
  let timer, deadline, syntheticTimer;
  let writes = Promise.resolve();

  consent.onchange = () => { start.disabled = !consent.checked; };

  function release() {
    clearInterval(timer);
    clearTimeout(deadline);
    clearInterval(syntheticTimer);
    [display, microphone].forEach(stream => stream?.getTracks().forEach(track => track.stop()));
    if (audio && audio.state !== "closed") void audio.close();
  }

  function tone(hertz) {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    const destination = audio.createMediaStreamDestination();
    osc.frequency.value = hertz;
    gain.gain.value = 0.15;
    osc.connect(gain).connect(destination);
    osc.start();
    return destination.stream;
  }

  function testSources() {
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 360;
    const ctx = canvas.getContext("2d");
    let index = 0;
    function draw() {
      ctx.fillStyle = "#2a2523";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = "#faf5e8";
      ctx.font = "26px sans-serif";
      ctx.fillText("RECORDER SELF-TEST", 30, 65);
      ctx.font = "16px sans-serif";
      ctx.fillText("Synthetic video + two synthetic tones", 30, 97);
      ctx.fillRect(30, 140, 10 + (index++ % 80) * 6, 14);
    }
    draw();
    syntheticTimer = setInterval(draw, 100);
    display = canvas.captureStream(10);
    display.addTrack(tone(440).getAudioTracks()[0]);
    microphone = tone(660);
  }

  async function actualSources() {
    display = await navigator.mediaDevices.getDisplayMedia({
      video: { displaySurface: "browser", frameRate: { ideal: 25, max: 30 } },
      audio: true, selfBrowserSurface: "exclude", surfaceSwitching: "exclude",
      systemAudio: "exclude", monitorTypeSurfaces: "exclude",
    });
    const track = display.getVideoTracks()[0];
    if (track?.getSettings().displaySurface !== "browser" || !display.getAudioTracks().length) {
      throw Error("Select the CHROMA browser tab and enable Share tab audio in the chooser.");
    }
    if (options.checkHandle && track.getCaptureHandle?.()?.handle !== options.handle) {
      throw Error("Choose the CHROMA tab opened beside this recorder, then enable Share tab audio.");
    }
    microphone = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
    });
  }

  function mix(stream, value, bus) {
    const source = audio.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));
    const gain = audio.createGain();
    const meter = audio.createAnalyser();
    meter.fftSize = 256;
    source.connect(meter).connect(gain).connect(bus);
    gain.gain.value = value;
    const samples = new Float32Array(meter.fftSize);
    return () => {
      meter.getFloatTimeDomainData(samples);
      return Math.min(1, Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length) * 5);
    };
  }

  function finish() {
    if (recording?.state === "recording") recording.stop();
  }
  stop.onclick = finish;

  start.onclick = async () => {
    if (!consent.checked || start.disabled) return;
    start.disabled = consent.disabled = true;
    try {
      const format = ["video/webm;codecs=vp8,opus", "video/webm;codecs=vp9,opus"].find(type => MediaRecorder.isTypeSupported(type));
      if (!format) throw Error("This browser cannot record a WebM with Opus audio. Open this recorder in Edge.");
      audio = new AudioContext({ latencyHint: "interactive" });
      const unlocked = audio.resume();
      if (options.synthetic) testSources();
      else await actualSources();
      await unlocked;
      const bus = audio.createDynamicsCompressor();
      const output = audio.createMediaStreamDestination();
      const tabLevel = mix(display, 0.85, bus);
      const micLevel = mix(microphone, 0.85, bus);
      bus.connect(output);
      const media = new MediaStream([display.getVideoTracks()[0], output.stream.getAudioTracks()[0]]);
      recording = new MediaRecorder(media, {
        mimeType: format, videoBitsPerSecond: 3600000, audioBitsPerSecond: 128000,
      });
      recording.ondataavailable = event => {
        if (event.data.size) writes = writes.then(async () => {
          const reader = new FileReader();
          const encoded = await new Promise((resolve, reject) => {
            reader.onload = () => resolve(String(reader.result).split(",").at(-1));
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(event.data);
          });
          await window.privateRecordingChunk(encoded);
        });
      };
      recording.onerror = event => {
        state.textContent = "The browser interrupted recording. Finishing the available media.";
        console.error(event.error?.name || "MediaRecorderError");
        finish();
      };
      recording.onstop = async () => {
        stop.disabled = true;
        release();
        state.textContent = "Finishing the private WebM…";
        try {
          await writes;
          await window.privateRecordingDone();
        } catch (error) {
          console.error("Local recorder finalization", error.message);
          state.textContent = "The recording could not be finalized. See the terminal.";
          await window.privateRecordingFailed();
        }
      };
      display.getVideoTracks()[0].onended = finish;
      display.getAudioTracks()[0].onended = finish;
      microphone.getAudioTracks()[0].onended = finish;
      recording.start(1000);
      stop.disabled = false;
      const began = performance.now();
      const showMeters = () => {
        const elapsed = Math.floor((performance.now() - began) / 1000);
        state.textContent = "Recording · " + String(Math.floor(elapsed / 60)).padStart(2, "0") + ":" + String(elapsed % 60).padStart(2, "0");
        get("tab-meter").value = tabLevel();
        get("mic-meter").value = micLevel();
      };
      showMeters();
      timer = setInterval(showMeters, 200);
      deadline = setTimeout(finish, options.seconds * 1000);
      await window.privateRecordingStarted();
    } catch (error) {
      release();
      state.dataset.error = "true";
      consent.disabled = false;
      start.disabled = !consent.checked;
      state.textContent = error.name === "NotAllowedError" ? "Capture permission was declined. Choose Start when you are ready." : error.message;
    }
  };
};
