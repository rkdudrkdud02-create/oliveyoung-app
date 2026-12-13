// 오디오: 마이크 캡처(16kHz PCM) + 손님 음성 재생(24kHz PCM)

let ctx;
let workletLoaded = false;
export function audioCtx() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

export function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToB64(buf) {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// ---------- 재생 ----------
export class Player {
  constructor() {
    this.nextTime = 0;
    this.sources = new Set();
    this.onIdle = null;
  }
  play(b64) {
    const c = audioCtx();
    const bytes = b64ToBytes(b64);
    const view = new DataView(bytes.buffer);
    const n = bytes.length >> 1;
    if (!n) return;
    const buf = c.createBuffer(1, n, 24000);
    const data = buf.getChannelData(0);
    for (let i = 0; i < n; i++) data[i] = view.getInt16(i * 2, true) / 0x8000;
    const src = c.createBufferSource();
    src.buffer = buf;
    src.connect(c.destination);
    const start = Math.max(c.currentTime + 0.03, this.nextTime);
    src.start(start);
    this.nextTime = start + buf.duration;
    this.sources.add(src);
    src.onended = () => {
      this.sources.delete(src);
      if (!this.sources.size && this.onIdle) this.onIdle();
    };
  }
  get playing() { return this.sources.size > 0; }
  stop() {
    for (const s of this.sources) { try { s.stop(); } catch {} }
    this.sources.clear();
    this.nextTime = 0;
  }
}

// ---------- 마이크 ----------
export class Mic {
  constructor(onChunk) {
    this.onChunk = onChunk;
    this.stream = null;
    this.node = null;
    this.src = null;
    this.active = false;
  }
  async start() {
    const c = audioCtx();
    if (!this.stream) {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    }
    if (!workletLoaded) {
      await c.audioWorklet.addModule(new URL('./pcm-worklet.js', import.meta.url));
      workletLoaded = true;
    }
    this.src = c.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(c, 'pcm-capture');
    this.node.port.onmessage = (e) => { if (this.active) this.onChunk(e.data); };
    this.src.connect(this.node);
    // 일부 브라우저는 출력에 연결해야 process가 돈다 (무음)
    const mute = c.createGain();
    mute.gain.value = 0;
    this.node.connect(mute).connect(c.destination);
    this.active = true;
  }
  stop() {
    this.active = false;
    try { this.src && this.src.disconnect(); } catch {}
    try { this.node && this.node.disconnect(); } catch {}
    this.src = this.node = null;
  }
  release() {
    this.stop();
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }
}
