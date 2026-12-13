// 오디오: 마이크 캡처(16kHz PCM) + 손님 음성 재생(24kHz PCM)

let ctx;
let workletLoaded = false;
export function audioCtx() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state !== 'running') ctx.resume().catch(() => {});
  return ctx;
}

// iOS: 무음(벨소리 끔) 스위치가 켜져 있으면 Web Audio 소리가 안 남.
// (1) iOS 17+ audioSession API로 '재생' 세션 지정
// (2) 구형 iOS용: 사용자 탭 안에서 무음 <audio>를 반복 재생하면 재생 세션으로 바뀜
export function setAudioSession(type) {
  try { if (navigator.audioSession) navigator.audioSession.type = type; } catch {}
}

let silentEl;
function silentWavUrl() {
  const n = 2400; // 0.1초 @24kHz, 16bit mono
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 24000, true); v.setUint32(28, 48000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, n * 2, true);
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}

// 반드시 사용자 탭 핸들러 안에서 호출
export function unlockAudio() {
  setAudioSession('playback');
  const c = audioCtx();
  try {
    if (!silentEl) {
      silentEl = document.createElement('audio');
      silentEl.src = silentWavUrl();
      silentEl.loop = true;
      silentEl.setAttribute('playsinline', '');
      silentEl.setAttribute('x-webkit-airplay', 'deny');
    }
    silentEl.play().catch(() => {});
  } catch {}
  // 아주 짧은 무음 버퍼를 재생해 컨텍스트 잠금 해제
  try {
    const b = c.createBuffer(1, 1, 22050);
    const s = c.createBufferSource();
    s.buffer = b; s.connect(c.destination); s.start(0);
  } catch {}
  return c;
}

export function stopSilent() {
  try { silentEl && silentEl.pause(); } catch {}
}

// 설정 화면 '소리 테스트': 띵동 두 음
export function beep() {
  const c = unlockAudio();
  const t = c.currentTime + 0.05;
  [[880, 0], [660, 0.25]].forEach(([f, d]) => {
    const o = c.createOscillator();
    const g = c.createGain();
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t + d);
    g.gain.exponentialRampToValueAtTime(0.3, t + d + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.22);
    o.connect(g).connect(c.destination);
    o.start(t + d); o.stop(t + d + 0.25);
  });
  return c.state;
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
    this.chunks = 0; // 받은 음성 조각 수 (진단용)
  }
  play(b64, mimeType = '') {
    const c = audioCtx();
    const bytes = b64ToBytes(b64);
    const view = new DataView(bytes.buffer);
    const n = bytes.length >> 1;
    if (!n) return;
    this.chunks++;
    const rate = Number((/rate=(\d+)/.exec(mimeType) || [])[1]) || 24000;
    const buf = c.createBuffer(1, n, rate);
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
      // '재생 전용' 세션에서는 iOS가 마이크를 막을 수 있어 자동으로 돌려놓고 요청
      stopSilent();
      setAudioSession('auto');
      const want = { audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } };
      try {
        this.stream = await navigator.mediaDevices.getUserMedia(want);
      } catch (e) {
        if (e.name !== 'NotAllowedError') throw e;
        // 한 번 더 단순한 조건으로 시도
        this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }
    }
    if (!workletLoaded) {
      await c.audioWorklet.addModule(new URL('./pcm-worklet.js?v=4', import.meta.url));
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
    setAudioSession('playback');
  }
}
