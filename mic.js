// Opens the microphone and keeps it working. iPhones can interrupt audio, or hand over a
// microphone that sends only silence, without any error, so this checks that sound arrives.

const RAW = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
const SILENT_MS = 1300;

export function createMic({ onReady, onProblem }) {
  const samples = new Float32Array(4096);
  let session = 0, stream = null, audio = null, analyser = null;
  let attempt = 0, goodAt = 0, busy = false, heard = false;

  function closeAudio() { audio?.close().catch(() => {}); audio = analyser = null; }
  function closeStream() {
    stream?.getTracks().forEach((t) => { t.onended = null; t.stop(); });
    stream = null;
  }

  // The audio engine starts only once the microphone is open: iPhones switch audio mode at that
  // moment, which can stop an engine that is already running.
  function connect() {
    closeAudio();
    audio = new (window.AudioContext || window.webkitAudioContext)();
    audio.resume().catch(() => {}); // not awaited: Safari may never answer
    analyser = audio.createAnalyser();
    analyser.fftSize = samples.length;
    const mute = audio.createGain(); // Safari only runs what reaches the output
    mute.gain.value = 0;
    audio.createMediaStreamSource(stream).connect(analyser).connect(mute).connect(audio.destination);
    goodAt = performance.now();
  }

  async function open(settings) {
    const mine = session;
    closeStream();
    const s = await navigator.mediaDevices.getUserMedia({ audio: settings });
    if (mine !== session) { s.getTracks().forEach((t) => t.stop()); return false; }
    stream = s;
    s.getAudioTracks()[0].onended = () => { if (stream === s) goodAt = -Infinity; };
    connect();
    return true;
  }

  // Each step is a bigger reset than the last.
  async function recover() {
    busy = true;
    const mine = session;
    attempt++;
    try {
      if (attempt === 1) connect();
      else if (attempt === 2) await open(RAW);
      else if (attempt === 3) await open(true);
      else fail('silent');
    } catch (e) {
      if (mine === session) fail(e.name);
    }
    if (mine === session) busy = false;
  }

  function fail(reason) {
    const detail = `${reason}, audio ${audio?.state ?? 'closed'}, mic ${stream?.getAudioTracks()[0]?.readyState ?? 'closed'}`;
    stop();
    onProblem(reason, detail);
  }

  function stop() {
    session++;
    busy = false;
    closeStream();
    closeAudio();
  }

  return {
    get running() { return !!stream; },
    get heard() { return heard; },
    get sampleRate() { return audio.sampleRate; },
    stop,
    nudge() { if (audio && audio.state !== 'running') audio.resume().catch(() => {}); },
    async start() {
      stop();
      attempt = 0;
      heard = false;
      if (!navigator.mediaDevices?.getUserMedia) return fail('unsupported');
      const mine = session;
      try {
        if (await open(RAW)) onReady();
      } catch (e) {
        if (mine === session) fail(e.name);
      }
    },
    // The latest sound, or null while none is arriving.
    read() {
      if (!analyser || busy) return null;
      analyser.getFloatTimeDomainData(samples);
      const now = performance.now();
      // A working microphone always has some hiss, so exact zeros mean it is not connected.
      if (audio.state === 'running' && samples.some((v) => v !== 0)) {
        goodAt = now;
        attempt = 0;
        heard = true;
        return samples;
      }
      if (now - goodAt > SILENT_MS) recover();
      return null;
    },
  };
}
