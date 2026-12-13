// Gemini Live API (WebSocket) — 손님 한 명 = 세션 하나
// 문서: https://ai.google.dev/gemini-api/docs/models/gemini-3.8-live
//       https://ai.google.dev/gemini-api/docs/live-api/live-transcribe

import { Player, Mic, bytesToB64, stopSilent } from './audio.js?v=4';

const WS_URL = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';
export const LIVE_MODELS = ['gemini-4-live', 'gemini-3.8-live'];
const LANGS = ['cmn-CN', 'zh-CN', null];

const END_TOOL = {
  functionDeclarations: [{
    name: 'end_conversation',
    description: '顾客已经向店员道谢告别、对话结束时调用。',
    parameters: { type: 'OBJECT', properties: {} },
  }],
};

function buildAttempts(voice, preferred) {
  const list = [];
  for (const model of LIVE_MODELS) {
    for (const v of voice ? [voice, null] : [null]) {
      for (const lang of LANGS) list.push({ model, voice: v, lang });
    }
  }
  if (preferred) {
    const i = list.findIndex((a) => a.model === preferred.model && a.voice === preferred.voice && a.lang === preferred.lang);
    if (i > 0) list.unshift(list.splice(i, 1)[0]);
  }
  return list;
}

async function readMsg(data) {
  if (typeof data === 'string') return JSON.parse(data);
  if (data instanceof Blob) return JSON.parse(await data.text());
  return JSON.parse(new TextDecoder().decode(data));
}

export class LiveCustomer {
  constructor({ apiKey, systemPrompt, voice, preferred, on }) {
    this.apiKey = apiKey;
    this.systemPrompt = systemPrompt;
    this.voice = voice;
    this.preferred = preferred;
    this.on = on; // {status, customerText, customerTurnEnd, myText, ready, end, error, notice}
    this.ws = null;
    this.player = new Player();
    this.mic = new Mic((buf) => this.sendAudio(buf));
    this.ending = false;
    this.closed = false;
    this.micOn = false;
    this.attempt = null;
    this.player.onIdle = () => this.maybeFinish();
    this.turnDone = true;
    this.lastAudio = []; // 마지막 손님 말 음성 (다시 듣기용)
    this.newTurn = true;
  }

  // 마지막 손님 말 다시 재생 (서버 호출 없음)
  replay() {
    if (!this.lastAudio.length) return false;
    this.player.stop();
    for (const [d, m] of this.lastAudio) this.player.play(d, m);
    return true;
  }

  async connect() {
    const attempts = buildAttempts(this.voice, this.preferred);
    const skipModels = new Set();
    let lastErr = '';
    for (const a of attempts) {
      if (skipModels.has(a.model) || this.closed) continue;
      this.on.status?.(`연결 중… (${a.model})`);
      const r = await this.tryOpen(a);
      if (r.ok) {
        this.attempt = a;
        this.on.ready?.(a);
        return a;
      }
      lastErr = r.reason || lastErr;
      const low = (r.reason || '').toLowerCase();
      if (low.includes('api key') || low.includes('api_key') || low.includes('permission')) break;
      if (/model|not found|not supported|unsupported/.test(low) && !/voice|language|speech/.test(low)) skipModels.add(a.model);
    }
    throw new Error(lastErr || '연결할 수 없어요');
  }

  tryOpen(a) {
    return new Promise((resolve) => {
      let settled = false;
      const ws = new WebSocket(`${WS_URL}?key=${encodeURIComponent(this.apiKey)}`);
      const timer = setTimeout(() => finish({ ok: false, reason: 'setup timeout' }), 12000);
      const finish = (r) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (!r.ok) { try { ws.close(); } catch {} }
        resolve(r);
      };
      ws.onopen = () => {
        const speechConfig = {};
        if (a.voice) speechConfig.voiceConfig = { prebuiltVoiceConfig: { voiceName: a.voice } };
        if (a.lang) speechConfig.languageCode = a.lang;
        const setup = {
          model: `models/${a.model}`,
          generationConfig: { responseModalities: ['AUDIO'] },
          systemInstruction: { parts: [{ text: this.systemPrompt }] },
          tools: [END_TOOL],
          inputAudioTranscription: {},
          outputAudioTranscription: {},
        };
        if (Object.keys(speechConfig).length) setup.generationConfig.speechConfig = speechConfig;
        ws.send(JSON.stringify({ setup }));
      };
      ws.onmessage = async (ev) => {
        let msg;
        try { msg = await readMsg(ev.data); } catch { return; }
        if (!settled) {
          if (msg.setupComplete) {
            this.ws = ws;
            ws.onmessage = (e) => this.handle(e.data);
            ws.onclose = (e) => this.handleClose(e);
            finish({ ok: true });
          }
          return;
        }
      };
      ws.onerror = () => {};
      ws.onclose = (e) => finish({ ok: false, reason: `${e.code} ${e.reason || ''}`.trim() });
    });
  }

  start() {
    this.turnDone = false;
    this.send({ clientContent: { turns: [{ role: 'user', parts: [{ text: '开始' }] }], turnComplete: true } });
    this.on.status?.('손님이 말하는 중…');
  }

  send(obj) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(obj));
  }

  sendAudio(buf) {
    this.send({ realtimeInput: { audio: { data: bytesToB64(buf), mimeType: 'audio/pcm;rate=16000' } } });
  }

  async micStart() {
    if (this.micOn) return;
    this.player.stop(); // 내가 말하기 시작하면 손님 음성 멈춤
    await this.mic.start();
    this.micOn = true;
  }

  micStop() {
    if (!this.micOn) return;
    this.mic.stop();
    this.micOn = false;
    this.send({ realtimeInput: { audioStreamEnd: true } });
  }

  async handle(data) {
    let msg;
    try { msg = await readMsg(data); } catch { return; }
    const sc = msg.serverContent;
    if (sc) {
      if (sc.modelTurn?.parts) {
        for (const p of sc.modelTurn.parts) {
          if (p.inlineData?.data) {
            if (this.newTurn) { this.lastAudio = []; this.newTurn = false; }
            this.lastAudio.push([p.inlineData.data, p.inlineData.mimeType]);
            this.player.play(p.inlineData.data, p.inlineData.mimeType);
          }
        }
        this.turnDone = false;
      }
      if (sc.outputTranscription?.text) {
        this.turnDone = false;
        this.on.customerText?.(sc.outputTranscription.text);
      }
      if (sc.inputTranscription?.text) this.on.myText?.(sc.inputTranscription.text);
      if (sc.interrupted) this.player.stop();
      if (sc.turnComplete) {
        this.turnDone = true;
        this.newTurn = true;
        this.on.customerTurnEnd?.();
        this.maybeFinish();
      }
    }
    if (msg.toolCall?.functionCalls) {
      const responses = msg.toolCall.functionCalls.map((fc) => {
        if (fc.name === 'end_conversation') this.ending = true;
        return { id: fc.id, name: fc.name, response: { result: 'ok' } };
      });
      this.send({ toolResponse: { functionResponses: responses } });
      this.maybeFinish();
    }
    if (msg.goAway) this.on.notice?.('연결이 곧 끊겨요. 응대를 마무리해 주세요.');
  }

  maybeFinish() {
    if (this.ending && this.turnDone && !this.player.playing && !this.closed) {
      setTimeout(() => this.finish('goodbye'), 600);
    }
  }

  handleClose(e) {
    if (this.closed) return;
    // 남은 손님 음성은 끝까지 재생 후 종료
    const reason = e.code === 1000 ? 'closed' : `연결 종료 (${e.code}${e.reason ? ' ' + e.reason : ''})`;
    const done = () => this.finish(reason);
    if (this.player.playing) this.player.onIdle = done; else done();
  }

  finish(reason) {
    if (this.closed) return;
    this.closed = true;
    this.mic.release();
    stopSilent();
    this.micOn = false;
    try { this.ws && this.ws.close(); } catch {}
    this.on.end?.(reason);
  }

  // 사용자가 직접 끝낼 때
  abort() {
    this.player.stop();
    this.finish('user');
  }
}

// 설정 화면용: 목소리 목록 (GET /v1beta/voices?type=prebuilt)
export async function fetchVoices(apiKey) {
  const res = await fetch('https://generativelanguage.googleapis.com/v1beta/voices?type=prebuilt&pageSize=1000', {
    headers: { 'x-goog-api-key': apiKey },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const raw = data.voices || data.prebuiltVoices || [];
  return raw.map((v) => {
    if (typeof v === 'string') return { name: v, label: v };
    const name = v.voiceName || v.name?.split('/').pop() || v.displayName;
    const langs = v.languageCodes || v.languages || [];
    const label = [v.displayName || name, v.gender, langs.slice(0, 3).join(',')].filter(Boolean).join(' · ');
    return { name, label, langs };
  }).filter((v) => v.name);
}

// 설정 화면용: 키 확인 + 사용할 모델이 보이는지
export async function testKey(apiKey) {
  const found = new Set();
  let pageToken = '';
  for (let i = 0; i < 5; i++) {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000${pageToken ? '&pageToken=' + pageToken : ''}`, {
      headers: { 'x-goog-api-key': apiKey },
    });
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try { msg = (await res.json()).error?.message || msg; } catch {}
      throw new Error(msg);
    }
    const data = await res.json();
    (data.models || []).forEach((m) => found.add(m.name.replace('models/', '')));
    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
  }
  return found;
}
