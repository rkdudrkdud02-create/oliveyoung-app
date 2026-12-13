import { getSettings, setSettings, notes, words } from './store.js';
import { SECTIONS, CARDS, LEVELS, pickScenario, buildSystemPrompt } from './scenarios.js';
import { Shop, personSvg } from './shop.js';
import { LiveCustomer, fetchVoices, testKey, LIVE_MODELS } from './live.js';
import { audioCtx, unlockAudio, beep } from './audio.js';
import { grade } from './grader.js';
import { rubyHtml, toPinyin, esc } from './pinyin.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

// ---------------- 공통 ----------------
let toastTimer;
function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), ms);
}

const starStr = (n) => '★'.repeat(n) + '☆'.repeat(5 - n);

function speak(text) {
  if (!('speechSynthesis' in window) || !text) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'zh-CN';
  u.rate = 0.85;
  const v = speechSynthesis.getVoices().find((x) => /^zh[-_]CN/i.test(x.lang)) ||
            speechSynthesis.getVoices().find((x) => /^zh/i.test(x.lang));
  if (v) u.voice = v;
  speechSynthesis.speak(u);
}
if ('speechSynthesis' in window) speechSynthesis.getVoices();

function download(name, text, type) {
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

const today = () => new Date().toISOString().slice(0, 10);

// ---------------- 탭 ----------------
function showTab(name) {
  $$('.tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${name}`));
  if (name === 'notes') renderNotes();
  if (name === 'words') renderWords();
  if (name === 'settings') renderSettings();
}
$$('.tabbar button').forEach((b) => (b.onclick = () => showTab(b.dataset.tab)));

// ---------------- 매장 ----------------
const day = { count: 0, stars: 0 };
function updateHud() {
  $('#hud-count').textContent = `손님 ${day.count}`;
  $('#hud-stars').textContent = day.count ? `⭐ ${(day.stars / day.count).toFixed(1)}` : '⭐ -';
}

const shop = new Shop($('#floor'), (sectionId, look) => startServe(sectionId, look));
shop.start();

$('#btn-close').onclick = () => {
  shop.stop();
  $('#btn-close').classList.add('hidden');
  $('#btn-open').classList.remove('hidden');
  toast(day.count ? `오늘 영업 끝! 손님 ${day.count}명 · 평균 ⭐${(day.stars / day.count).toFixed(1)}` : '영업 종료. 수고했어요!', 4000);
  day.count = 0; day.stars = 0;
  setTimeout(updateHud, 4000);
};
$('#btn-open').onclick = () => {
  $('#btn-open').classList.add('hidden');
  $('#btn-close').classList.remove('hidden');
  updateHud();
  shop.start();
};

// ---------------- 응대 ----------------
let live = null;
let serveState = null; // {scenario, look, turns, startedAt}

function chatRender() {
  const s = getSettings();
  const chat = $('#chat');
  chat.innerHTML = serveState.turns
    .filter((t) => t.text.trim())
    .map((t) => t.role === 'customer'
      ? `<div class="msg customer"><div class="avatar">${personSvg({ ...serveState.look, size: 30 })}</div><div class="bubble-text zh">${rubyHtml(t.text, s.pinyin)}</div></div>`
      : `<div class="msg me"><div class="bubble-text">${esc(t.text)}</div></div>`)
    .join('');
  chat.scrollTop = chat.scrollHeight;
}

function addText(role, delta) {
  const turns = serveState.turns;
  const last = turns[turns.length - 1];
  if (last && last.role === role && !last.closed) last.text += delta;
  else turns.push({ role, text: delta });
  chatRender();
}

function closeTurn(role) {
  const last = serveState.turns[serveState.turns.length - 1];
  if (last && last.role === role) last.closed = true;
}

function setMic(state) {
  const mic = $('#mic');
  mic.classList.toggle('on', state === 'on');
  mic.disabled = state === 'disabled';
  $('#mic-hint').textContent =
    state === 'on' ? '말이 끝나면 다시 눌러서 보내기' :
    state === 'disabled' ? '잠시만요…' : '눌러서 중국어로 대답하기';
}

async function startServe(sectionId, look) {
  const s = getSettings();
  if (!s.apiKey) {
    toast('먼저 설정에서 API 키를 넣어 주세요');
    showTab('settings');
    return;
  }
  unlockAudio(); // 사용자 탭 안에서 오디오 잠금 해제 (iOS 무음 스위치 우회 포함)
  shop.pause();
  const scenario = pickScenario(sectionId);
  serveState = { scenario, look, turns: [], startedAt: Date.now() };
  $('#serve-section').textContent = `${scenario.section.icon} ${scenario.section.zh}`;
  $('#serve-card').textContent = scenario.card.ko;
  $('#serve-status').textContent = '연결 중…';
  $('#my-live').textContent = '';
  $('#chat').innerHTML = `<div class="arrive">${personSvg({ ...look, size: 70 })}</div>`;
  setMic('disabled');
  $('#view-serve').classList.remove('hidden');

  live = new LiveCustomer({
    apiKey: s.apiKey,
    voice: s.voice,
    preferred: s.lastLive || null,
    systemPrompt: buildSystemPrompt(scenario, s.level),
    on: {
      status: (t) => ($('#serve-status').textContent = t),
      customerText: (d) => {
        closeTurn('me');
        addText('customer', d);
        $('#serve-status').textContent = '손님이 말하는 중…';
      },
      customerTurnEnd: () => {
        closeTurn('customer');
        if (!live?.micOn) $('#serve-status').textContent = '내 차례예요 🎤';
        if (!live?.ending) setMic(live?.micOn ? 'on' : 'off');
        // 음성 진단: 자막은 왔는데 소리가 안 날 때 원인 표시
        if (live && !live.micOn) {
          const st = audioCtx().state;
          if (!live.player.chunks) $('#serve-status').textContent = '⚠️ 서버에서 음성 데이터가 오지 않았어요 (자막만 옴)';
          else if (st !== 'running') $('#serve-status').textContent = `⚠️ 소리 장치가 멈춰 있어요(${st}). 화면을 한 번 탭해 주세요`;
        }
      },
      myText: (d) => {
        addText('me', d);
        $('#my-live').textContent = '';
      },
      notice: (t) => toast(t, 4000),
      end: (reason) => endServe(reason),
    },
  });

  try {
    const used = await live.connect();
    setSettings({ lastLive: used });
    $('#serve-status').textContent = `손님 등장! (${used.model}${used.voice ? '' : ', 기본 목소리'})`;
    live.start();
    setMic('off');
  } catch (e) {
    console.error(e);
    $('#view-serve').classList.add('hidden');
    live = null;
    shop.resume();
    toast(`연결 실패: ${e.message.replace(/\.+$/, "")}. 설정에서 키와 연결 테스트를 확인해 주세요.`, 6000);
  }
}

$('#mic').onclick = async () => {
  if (!live) return;
  try {
    if (live.micOn) {
      live.micStop();
      setMic('off');
      $('#serve-status').textContent = '손님이 생각하는 중…';
    } else {
      closeTurn('customer');
      await live.micStart();
      setMic('on');
      $('#serve-status').textContent = '듣는 중… 🎙️';
      $('#my-live').textContent = '말하는 중…';
    }
  } catch (e) {
    console.error(e);
    toast(e.name === 'NotAllowedError'
      ? '🎤 마이크 권한이 막혀 있어요. 아이폰 설정 › (지금 쓰는 브라우저 앱) › 마이크를 켜고, 사이트 권한도 허용해 주세요'
      : `마이크를 쓸 수 없어요: ${e.message}`, 7000);
  }
};

$('#serve-end').onclick = () => live && live.abort();
// 응대 화면 아무 데나 탭하면 소리 장치 다시 깨우기
$('#chat').addEventListener('click', () => unlockAudio());
$('#s-beep').onclick = () => {
  const st = beep();
  toast(`띵동 소리가 나야 해요 (오디오 상태: ${st}). 안 나면 무음 모드·볼륨을 확인하세요`, 4000);
};

let ending = false;
async function endServe(reason) {
  if (ending || !serveState) return;
  ending = true;
  const st = serveState;
  live = null;
  $('#view-serve').classList.add('hidden');
  shop.leave(st.scenario.section.id);

  const turns = st.turns.filter((t) => t.text.trim()).map(({ role, text }) => ({ role, text: text.trim() }));
  const hadTalk = turns.some((t) => t.role === 'customer');
  if (!hadTalk) {
    ending = false;
    serveState = null;
    shop.resume();
    toast(reason === 'user' ? '응대를 취소했어요' : `대화가 시작되지 않았어요 (${reason})`, 4000);
    return;
  }

  showResultLoading();
  const s = getSettings();
  const note = {
    date: Date.now(),
    section: st.scenario.section.id,
    card: st.scenario.card.id,
    item: st.scenario.item,
    level: s.level,
    turns,
    graded: false,
  };
  try {
    const r = await grade({
      apiKey: s.apiKey,
      model: s.grader,
      turns,
      context: { section: `${st.scenario.section.zh}(${st.scenario.section.ko})`, card: st.scenario.card.ko },
    });
    Object.assign(note, r, { graded: true, grader: s.grader });
    const added = await words.addMany(r.new_words);
    note.id = await notes.add(note);
    day.count++; day.stars += r.stars;
    updateHud();
    showResult(note, added);
  } catch (e) {
    console.error(e);
    note.error = e.message;
    note.id = await notes.add(note);
    showResultError(e.message);
  }
  ending = false;
  serveState = null;
}

function showResultLoading() {
  $('#result-stars').innerHTML = '<div class="spinner"></div>';
  $('#result-summary').textContent = '선생님이 채점하는 중…';
  $('#result-items').innerHTML = '';
  $('#result-words').innerHTML = '';
  $('#result-ok').classList.add('hidden');
  $('#view-result').classList.remove('hidden');
}

function showResultError(msg) {
  $('#result-stars').textContent = '😥';
  $('#result-summary').textContent = `채점에 실패했어요 (${msg}). 대화는 학습노트에 저장됐고, 거기서 다시 채점할 수 있어요.`;
  $('#result-ok').classList.remove('hidden');
}

function itemHtml(it) {
  return `<div class="item">
    <div class="mine"><span class="lbl">내 말</span>${esc(it.mine)}</div>
    <div class="fixed speakable" data-say="${esc(it.corrected)}"><span class="lbl">고친 문장 🔊</span><span class="zh">${esc(it.corrected)}</span></div>
    <div class="py">${esc(it.pinyin)}</div>
    <div class="ko">${esc(it.meaning_ko)}</div>
    <div class="why">💡 ${esc(it.reason_ko)}</div>
  </div>`;
}

function showResult(note, added) {
  $('#result-stars').innerHTML = `<span class="stars pop">${starStr(note.stars)}</span>`;
  $('#result-summary').textContent = note.summary_ko;
  $('#result-items').innerHTML = note.items.map(itemHtml).join('');
  $('#result-words').innerHTML = note.new_words.length
    ? `<div class="lbl">새 단어 ${added ? `(${added}개 단어장에 추가)` : ''}</div>` +
      note.new_words.map((w) => `<span class="wchip speakable" data-say="${esc(w.hanzi)}">${esc(w.hanzi)} <small>${esc(w.pinyin)} · ${esc(w.meaning_ko)}</small></span>`).join('')
    : '';
  $('#result-ok').classList.remove('hidden');
}

$('#result-ok').onclick = () => {
  $('#view-result').classList.add('hidden');
  shop.resume();
};

// 🔊 발음 재생 (어디서든 data-say)
document.addEventListener('click', (e) => {
  const el = e.target.closest('.speakable');
  if (el) speak(el.dataset.say);
});

// ---------------- 학습노트 ----------------
async function renderNotes() {
  const list = await notes.all();
  const el = $('#notes-list');
  if (!list.length) {
    el.innerHTML = '<div class="empty">아직 기록이 없어요.<br>매장에서 손님을 응대해 보세요!</div>';
    return;
  }
  el.innerHTML = list.map((n) => {
    const sec = SECTIONS.find((s) => s.id === n.section) || {};
    const card = CARDS.find((c) => c.id === n.card) || {};
    const d = new Date(n.date);
    const when = `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const body = n.graded
      ? `<p class="summary">${esc(n.summary_ko)}</p>${n.items.map(itemHtml).join('')}`
      : `<p class="summary">채점 전 (${esc(n.error || '')})</p><button class="pill small regrade" data-id="${n.id}">다시 채점</button>`;
    const convo = n.turns.map((t) => `<div class="line ${t.role}"><b>${t.role === 'me' ? '나' : '손님'}</b> ${esc(t.text)}</div>`).join('');
    return `<details class="card note">
      <summary>
        <span>${sec.icon || ''} ${esc(sec.zh || '')} · ${esc(card.ko || '')}</span>
        <span class="note-meta">${n.graded ? `<span class="stars">${starStr(n.stars)}</span>` : '⏳'} <small>${when}</small></span>
      </summary>
      ${body}
      <details class="convo"><summary>대화 전체 보기</summary>${convo}</details>
      <button class="link danger del-note" data-id="${n.id}">이 기록 삭제</button>
    </details>`;
  }).join('');
}

$('#notes-list').addEventListener('click', async (e) => {
  const del = e.target.closest('.del-note');
  if (del && confirm('이 기록을 삭제할까요?')) {
    await notes.remove(Number(del.dataset.id));
    renderNotes();
  }
  const re = e.target.closest('.regrade');
  if (re) {
    re.disabled = true;
    re.textContent = '채점 중…';
    const all = await notes.all();
    const n = all.find((x) => x.id === Number(re.dataset.id));
    const s = getSettings();
    try {
      const sec = SECTIONS.find((x) => x.id === n.section);
      const card = CARDS.find((x) => x.id === n.card);
      const r = await grade({ apiKey: s.apiKey, model: s.grader, turns: n.turns, context: { section: sec.zh, card: card.ko } });
      Object.assign(n, r, { graded: true, grader: s.grader });
      delete n.error;
      await notes.put(n);
      const added = await words.addMany(r.new_words);
      toast(`채점 완료 ⭐${r.stars}${added ? ` · 새 단어 ${added}개` : ''}`);
    } catch (err) {
      toast(`채점 실패: ${err.message}`, 4000);
    }
    renderNotes();
  }
});

// ---------------- 단어장 ----------------
async function renderWords() {
  const list = await words.all();
  $('#words-count').textContent = `단어 ${list.length}개 · 탭하면 발음`;
  $('#words-list').innerHTML = list.length
    ? list.map((w) => `<div class="card word">
        <div class="speakable" data-say="${esc(w.hanzi)}">
          <div class="hz">${esc(w.hanzi)} <span class="spk">🔊</span></div>
          <div class="py">${esc(w.pinyin)}</div>
          <div class="ko">${esc(w.meaning)}</div>
        </div>
        <button class="link danger del-word" data-h="${esc(w.hanzi)}" aria-label="삭제">✕</button>
      </div>`).join('')
    : '<div class="empty">대화에서 나온 새 단어가 자동으로 모여요.<br>위에서 직접 추가할 수도 있어요.</div>';
}

$('#w-hanzi').addEventListener('input', () => {
  $('#w-pinyin').value = toPinyin($('#w-hanzi').value.trim());
});

$('#word-form').onsubmit = async (e) => {
  e.preventDefault();
  const hanzi = $('#w-hanzi').value.trim();
  if (!hanzi) return;
  await words.put({ hanzi, pinyin: $('#w-pinyin').value.trim() || toPinyin(hanzi), meaning: $('#w-meaning').value.trim(), source: 'manual', added: Date.now() });
  e.target.reset();
  renderWords();
};

$('#words-list').addEventListener('click', async (e) => {
  const del = e.target.closest('.del-word');
  if (del) {
    e.stopPropagation();
    await words.remove(del.dataset.h);
    renderWords();
  }
});

$('#btn-export').onclick = async () => {
  const list = await words.all();
  if (!list.length) return toast('단어장이 비어 있어요');
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = '﻿' + ['한자,병음,뜻,추가일', ...list.map((w) => [w.hanzi, w.pinyin, w.meaning, new Date(w.added).toISOString().slice(0, 10)].map(q).join(','))].join('\r\n');
  download(`올영중국어_단어장_${today()}.csv`, csv, 'text/csv;charset=utf-8');
};

// ---------------- 설정 ----------------
function renderSettings() {
  const s = getSettings();
  $('#s-key').value = s.apiKey;
  $('#s-pinyin').checked = s.pinyin;
  $$('#s-level button').forEach((b) => b.classList.toggle('active', b.dataset.v === s.level));
  $('#s-level-desc').textContent = LEVELS[s.level].desc;
  $('#s-grader').value = s.grader;
  const voices = s.voiceList.length ? s.voiceList : [{ name: 'Fola', label: 'Fola (기본)' }];
  if (!voices.some((v) => v.name === s.voice)) voices.unshift({ name: s.voice, label: s.voice });
  $('#s-voice').innerHTML = voices.map((v) => `<option value="${esc(v.name)}">${esc(v.label || v.name)}</option>`).join('');
  $('#s-voice').value = s.voice;
  $('#s-model-info').textContent = `손님 AI: ${LIVE_MODELS.join(' → ')}${s.lastLive ? ` (최근 사용: ${s.lastLive.model}${s.lastLive.voice ? ' / ' + s.lastLive.voice : ''})` : ''}`;
}

$('#s-key-save').onclick = () => {
  setSettings({ apiKey: $('#s-key').value.trim(), lastLive: null });
  toast('저장했어요');
};
$('#s-key-del').onclick = () => {
  if (!confirm('API 키를 이 폰에서 지울까요?')) return;
  setSettings({ apiKey: '' });
  renderSettings();
};
$('#s-key-test').onclick = async () => {
  const key = $('#s-key').value.trim();
  if (!key) return toast('키를 입력해 주세요');
  setSettings({ apiKey: key });
  const st = $('#s-key-status');
  st.textContent = '확인 중…';
  try {
    const found = await testKey(key);
    const s = getSettings();
    const check = (m) => `${found.has(m) ? '✅' : '❔'} ${m}`;
    st.innerHTML = ['키 OK!', ...LIVE_MODELS.map(check), check(s.grader)].map(esc).join('<br>') +
      '<br><small>❔ = 목록에 안 보임(그래도 연결될 수 있어요)</small>';
  } catch (e) {
    st.textContent = `❌ ${e.message}`;
  }
};
$('#s-pinyin').onchange = (e) => setSettings({ pinyin: e.target.checked });
$$('#s-level button').forEach((b) => (b.onclick = () => { setSettings({ level: b.dataset.v }); renderSettings(); }));
$('#s-grader').onchange = (e) => setSettings({ grader: e.target.value });
$('#s-voice').onchange = (e) => setSettings({ voice: e.target.value, lastLive: null });
$('#s-voice-load').onclick = async () => {
  const s = getSettings();
  if (!s.apiKey) return toast('먼저 API 키를 저장해 주세요');
  try {
    let list = await fetchVoices(s.apiKey);
    const zh = list.filter((v) => (v.langs || []).some((l) => /^(zh|cmn)/i.test(l)));
    if (zh.length) list = zh;
    if (!list.length) throw new Error('목록이 비어 있어요');
    setSettings({ voiceList: list.slice(0, 300) });
    renderSettings();
    toast(`목소리 ${list.length}개를 불러왔어요${zh.length ? ' (중국어)' : ''}`);
  } catch (e) {
    toast(`목소리 목록을 못 불러왔어요: ${e.message}`, 4000);
  }
};
$('#s-backup').onclick = async () => {
  const data = { app: 'oy-tycoon', version: 1, exported: new Date().toISOString(), notes: await notes.all(), words: await words.all() };
  download(`올영중국어_백업_${today()}.json`, JSON.stringify(data, null, 1), 'application/json');
};
$('#s-restore').onchange = async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (data.app !== 'oy-tycoon') throw new Error('이 앱의 백업 파일이 아니에요');
    for (const n of data.notes || []) await notes.put(n);
    for (const w of data.words || []) await words.put(w);
    toast(`복원 완료: 노트 ${data.notes?.length || 0}, 단어 ${data.words?.length || 0}`);
  } catch (err) {
    toast(`복원 실패: ${err.message}`, 4000);
  }
  e.target.value = '';
};
$('#s-reset').onclick = async () => {
  if (!confirm('학습노트와 단어장을 모두 지울까요? 되돌릴 수 없어요.')) return;
  await notes.clear();
  await words.clear();
  toast('모두 지웠어요');
};

updateHud();
const startTab = location.hash.replace('#', '');
if (['notes', 'words', 'settings'].includes(startTab)) showTab(startTab);
if (!getSettings().apiKey) setTimeout(() => toast('⚙️ 설정에서 API 키를 넣으면 손님이 말을 걸어요', 4000), 800);
