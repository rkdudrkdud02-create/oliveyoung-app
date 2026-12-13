import { getSettings, setSettings, notes, words } from './store.js?v=4';
import { SECTIONS, CARDS, LEVELS, pickScenario, buildSystemPrompt } from './scenarios.js?v=4';
import { Shop } from './shop.js?v=4';
import { icon } from './icons.js?v=4';
import { LiveCustomer, fetchVoices, testKey, LIVE_MODELS } from './live.js?v=4';
import { audioCtx, unlockAudio, beep } from './audio.js?v=4';
import { grade, lookupWords } from './grader.js?v=4';
import { toPinyin, pinyinLine, esc } from './pinyin.js?v=4';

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
// 별 5개 (켜진 별 --star, 꺼진 별 --star-off)
const starsHtml = (n) => `<span class="stars" role="img" aria-label="별 ${n}개">${[1, 2, 3, 4, 5].map((i) => `<span class="${i <= n ? 'on' : 'off'}">★</span>`).join('')}</span>`;
const hasZh = (t) => /[\u3400-\u9fff]/.test(t || '');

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
  clearPicks();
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
  $('#hud-count').textContent = `오늘 손님 ${day.count}명`;
  $('#hud-stars').innerHTML = `<span class="star">★</span> ${day.count ? (day.stars / day.count).toFixed(1) : '-'}`;
  $('#hud-stars').setAttribute('aria-label', `오늘 손님 ${day.count}명, 평균 별점 ${day.count ? (day.stars / day.count).toFixed(1) : '없음'}`);
}

const shop = new Shop($('#stage'), (sectionId, look) => { if (!serveState) startServe(sectionId, look); });
shop.start();
$('#btn-settings').onclick = () => showTab('settings');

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

// 대화 시트: 손님의 마지막 말(중국어·병음) + 내 마지막 말, 매장 말풍선
function chatRender() {
  const s = getSettings();
  const turns = serveState.turns.filter((t) => t.text.trim());
  const lastC = [...turns].reverse().find((t) => t.role === 'customer');
  const lastMe = [...turns].reverse().find((t) => t.role === 'me');
  const zh = lastC ? lastC.text.trim() : '';
  $('#serve-zh').textContent = zh;
  $('#serve-py').textContent = zh ? pinyinLine(zh) : '';
  $('#serve-py').classList.toggle('hidden', !(s.pinyin || serveState.hint) || !zh);
  $('#serve-replay').disabled = !zh;
  $('#my-live').textContent = lastMe ? `나 · ${lastMe.text.trim()}` : '';
  $('#my-live').lang = lastMe && hasZh(lastMe.text) ? 'zh-CN' : 'ko';
  shop.speak(serveState.scenario.section.id, zh);
}

function setStatus(t) {
  if (!serveState) return;
  $('#serve-status').textContent = t ? `${serveState.look.desc} · ${t}` : serveState.look.desc;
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
  mic.setAttribute('aria-label',
    state === 'on' ? '말이 끝나면 다시 눌러서 보내기' :
    state === 'disabled' ? '잠시만요' : '눌러서 중국어로 대답하기');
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
  serveState = { scenario, look, turns: [], startedAt: Date.now(), hint: false };
  $('#serve-card').textContent = scenario.card.ko;
  setStatus('연결 중…');
  $('#serve-hint').classList.add('hidden');
  chatRender();
  setMic('disabled');
  $('#view-serve').classList.remove('hidden');

  live = new LiveCustomer({
    apiKey: s.apiKey,
    voice: s.voice,
    preferred: s.lastLive || null,
    systemPrompt: buildSystemPrompt(scenario, s.level),
    on: {
      status: (t) => setStatus(t),
      customerText: (d) => {
        closeTurn('me');
        addText('customer', d);
        setStatus('손님이 말하는 중…');
      },
      customerTurnEnd: () => {
        closeTurn('customer');
        if (!live?.micOn) setStatus('내 차례예요 🎤');
        if (!live?.ending) setMic(live?.micOn ? 'on' : 'off');
        // 음성 진단: 자막은 왔는데 소리가 안 날 때 원인 표시
        if (live && !live.micOn) {
          const st = audioCtx().state;
          if (!live.player.chunks) setStatus('⚠️ 서버에서 음성 데이터가 오지 않았어요 (자막만 옴)');
          else if (st !== 'running') setStatus(`⚠️ 소리 장치가 멈춰 있어요(${st}). 화면을 한 번 탭해 주세요`);
        }
      },
      myText: (d) => {
        addText('me', d);
      },
      notice: (t) => toast(t, 4000),
      end: (reason) => endServe(reason),
    },
  });

  try {
    const used = await live.connect();
    setSettings({ lastLive: used });
    setStatus(`손님 등장! (${used.model}${used.voice ? '' : ', 기본 목소리'})`);
    live.start();
    setMic('off');
  } catch (e) {
    console.error(e);
    $('#view-serve').classList.add('hidden');
    live = null;
    serveState = null;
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
      setStatus('손님이 생각하는 중…');
    } else {
      closeTurn('customer');
      await live.micStart();
      setMic('on');
      setStatus('듣는 중…');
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
$('#view-serve').addEventListener('click', () => unlockAudio());
// 다시 듣기: 마지막 손님 말 음성을 다시 재생 (음성이 없으면 기기 음성으로 읽기)
$('#serve-replay').onclick = () => {
  if (!live || live.micOn) return;
  if (!live.replay()) speak($('#serve-zh').textContent);
};
// 힌트: 병음 보이기 + 상황 힌트(찾는 상품 등)
$('#serve-hint-btn').onclick = () => {
  if (!serveState) return;
  serveState.hint = !serveState.hint;
  const { card, item } = serveState.scenario;
  const h = $('#serve-hint');
  h.innerHTML = card.id === 'pay'
    ? `${esc(card.ko)} 상황 · 택스리펀, 결제 수단, 봉투를 물어볼 수 있어요`
    : `${esc(card.ko)} 상황 · 관련 상품 <span lang="zh-CN">${esc(item)}</span> (${esc(toPinyin(item))})`;
  h.classList.toggle('hidden', !serveState.hint);
  chatRender();
};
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

// 고친 문장 블록. key가 있으면(학습노트) 고친 문장을 단어별로 탭할 수 있음
const norm = (t) => String(t || '').replace(/[\s，,。.！!？?、~～…]/g, '');
function itemHtml(it, key, customer) {
  const same = norm(it.mine) === norm(it.corrected);
  const zhFixed = key ? tokHtml(it.corrected, key, 'word') : esc(it.corrected);
  return `<div class="item">
    ${customer ? `<div class="nlabel">손님</div>
    <div class="nrow"><p class="ncust" lang="zh-CN">${key ? tokHtml(customer, key.replace('-c', '-q'), 'plain') : esc(customer)}</p>
      <button class="round-btn soft sm speakable" data-say="${esc(customer)}" aria-label="손님 말 듣기">${icon('speaker', 20)}</button></div>` : ''}
    <div class="nlabel">내 대답</div>
    <p class="nmine ${same ? '' : 'wrong'}" ${hasZh(it.mine) ? 'lang="zh-CN"' : ''}>${esc(it.mine)}</p>
    <div class="fixbox">
      <div class="fixbox-title"><span>고친 문장${key ? ' · 단어를 눌러 보세요' : ''}</span>
        <button class="round-btn soft xs speakable" data-say="${esc(it.corrected)}" aria-label="고친 문장 듣기">${icon('speaker', 16)}</button></div>
      <div class="fix-zh" lang="zh-CN">${zhFixed}</div>
      <div class="fix-py">${esc(it.pinyin)}</div>
      <div class="fix-ko">${esc(it.meaning_ko)}</div>
    </div>
    <p class="nwhy">${esc(it.reason_ko)}</p>
  </div>`;
}

function showResult(note, added) {
  $('#result-stars').innerHTML = `<span class="pop">${starsHtml(note.stars)}</span>`;
  $('#result-summary').textContent = note.summary_ko;
  $('#result-items').innerHTML = note.items.map((it) => itemHtml(it)).join('');
  $('#result-words').innerHTML = note.new_words.length
    ? `<div class="nlabel">새 단어 ${added ? `(${added}개 단어장에 추가)` : ''}</div>` +
      note.new_words.map((w) => `<button class="wchip speakable" data-say="${esc(w.hanzi)}"><span lang="zh-CN">${esc(w.hanzi)}</span> <small>${esc(w.pinyin)} · ${esc(w.meaning_ko)}</small></button>`).join('')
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
// 문장을 단어 조각으로 나눠 탭할 수 있는 HTML로 (중국어가 들어 있는 조각만 탭 가능, 문장부호는 버튼 아님)
const HAN = /[㐀-鿿]/;
const zhSeg = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('zh-CN', { granularity: 'word' }) : null;
function splitWords(text) {
  if (zhSeg) return [...zhSeg.segment(text)].map((x) => x.segment);
  return text.match(/[㐀-鿿]|[^㐀-鿿]+/g) || []; // 구형 브라우저: 한 글자씩
}
function tokHtml(text, key, kind = 'word') {
  return splitWords(String(text ?? ''))
    .map((w, i) => (HAN.test(w) ? `<span class="tok tok-${kind}" role="button" tabindex="0" data-k="${key}" data-i="${i}">${esc(w)}</span>` : esc(w)))
    .join('');
}

// 선택 상태: 문장 key → 선택한 조각 번호들. 같은 문장에서 붙어 있는 조각은 한 단어로 합침
const picked = new Map();
const knownMeanings = new Map(); // 채점 때 나온 새 단어 뜻 (팝업에 미리 보여 주기용)
function pickedTerms() {
  const terms = [];
  for (const [key, idxs] of picked) {
    const toks = [...document.querySelectorAll(`#notes-list .tok[data-k="${key}"]`)];
    const byIdx = new Map(toks.map((t) => [Number(t.dataset.i), t]));
    const sorted = [...idxs].sort((a, b) => a - b);
    let run = [];
    const flush = () => {
      if (!run.length) return;
      const first = byIdx.get(run[0]);
      terms.push({ hanzi: run.map((i) => byIdx.get(i)?.textContent || '').join(''), context: first?.parentElement?.textContent || '' });
      run = [];
    };
    for (const i of sorted) {
      if (run.length && i !== run[run.length - 1] + 1) flush();
      run.push(i);
    }
    flush();
  }
  return terms.filter((t) => t.hanzi);
}
let popSeq = 0;
async function updatePickBar() {
  const terms = pickedTerms();
  const pop = $('#pick-bar');
  pop.classList.toggle('hidden', !terms.length);
  document.body.classList.toggle('pop-open', !!terms.length);
  if (!terms.length) return;
  const seq = ++popSeq;
  $('#pick-words').textContent = terms.map((t) => t.hanzi).join(' · ');
  $('#pick-words').classList.toggle('multi', terms.length > 1);
  $('#pick-py').textContent = terms.map((t) => pinyinLine(t.hanzi)).join(' · ');
  const saved = await Promise.all(terms.map((t) => words.get(t.hanzi)));
  if (seq !== popSeq) return;
  const means = terms.map((t, i) => saved[i]?.meaning || knownMeanings.get(t.hanzi) || '');
  const mean = $('#pick-mean');
  mean.textContent = means.some(Boolean) ? means.map((m) => m || '…').join(' · ') : '추가하면 뜻을 찾아 드려요';
  mean.classList.toggle('placeholder', !means.some(Boolean));
  const allSaved = saved.every(Boolean);
  const btn = $('#pick-add');
  btn.disabled = allSaved;
  btn.querySelector('span').textContent = allSaved ? '단어장에 있어요' : '단어장에 추가하기';
  btn.querySelector('svg').style.display = allSaved ? 'none' : '';
}
function clearPicks() {
  picked.clear();
  document.querySelectorAll('#notes-list .tok.sel').forEach((t) => t.classList.remove('sel'));
  updatePickBar();
}
$('#pick-say').onclick = () => speak(pickedTerms().map((t) => t.hanzi).join('，'));
// 팝업 바깥을 누르면 닫기
document.addEventListener('click', (e) => {
  if (!picked.size) return;
  if (e.target.closest('.tok') || e.target.closest('#pick-bar')) return;
  clearPicks();
});

// 상황 칩 (전체 + 상황 카드)
let noteFilter = 'all';
function renderChips() {
  const chips = [{ id: 'all', ko: '전체' }, ...CARDS];
  $('#notes-chips').innerHTML = chips.map((c) => `<button class="chip ${noteFilter === c.id ? 'active' : ''}" data-f="${c.id}">${esc(c.ko)}</button>`).join('');
}
$('#notes-chips').addEventListener('click', (e) => {
  const c = e.target.closest('.chip');
  if (!c) return;
  noteFilter = c.dataset.f;
  renderNotes();
});
$('#notes-filter-btn').onclick = () => {
  const hide = !$('#notes-chips').classList.toggle('hidden');
  $('#notes-filter-btn').setAttribute('aria-pressed', String(hide));
};

// 고친 문장(item) 앞에 손님이 한 말 찾기
function customerBefore(n, item, idx) {
  const me = n.turns.map((t, i) => [t, i]).filter(([t]) => t.role === 'me');
  let hit = me.find(([t]) => norm(t.text) === norm(item.mine)) || me[idx];
  if (!hit) return '';
  for (let i = hit[1] - 1; i >= 0; i--) if (n.turns[i].role === 'customer') return n.turns[i].text;
  return '';
}

async function renderNotes() {
  clearPicks();
  renderChips();
  const all = await notes.all();
  all.forEach((n) => (n.new_words || []).forEach((w) => w.hanzi && w.meaning_ko && knownMeanings.set(w.hanzi, w.meaning_ko)));
  const list = noteFilter === 'all' ? all : all.filter((n) => n.card === noteFilter);
  const el = $('#notes-list');
  if (!list.length) {
    el.innerHTML = `<div class="empty">${all.length ? '이 상황의 기록이 아직 없어요.' : '아직 기록이 없어요.<br>매장에서 손님을 응대해 보세요!'}</div>`;
    return;
  }
  el.innerHTML = list.map((n) => {
    const sec = SECTIONS.find((s) => s.id === n.section) || {};
    const card = CARDS.find((c) => c.id === n.card) || {};
    const d = new Date(n.date);
    const when = `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const body = n.graded
      ? `${n.summary_ko ? `<p class="nsum">${esc(n.summary_ko)}</p>` : ''}${n.items.map((it, i) => itemHtml(it, `${n.id}-c${i}`, customerBefore(n, it, i))).join('')}`
      : `<p class="nsum">채점 전 (${esc(n.error || '')})</p><button class="pink-btn regrade" data-id="${n.id}">다시 채점</button>`;
    const convo = n.turns.map((t, i) => `<div class="line ${t.role}"><b>${t.role === 'me' ? '나' : '손님'}</b> <span ${hasZh(t.text) ? 'lang="zh-CN"' : ''}>${tokHtml(t.text, `${n.id}-t${i}`, 'plain')}</span></div>`).join('');
    return `<article class="card ncard">
      <div class="ncard-top"><span class="tag-mint">${esc(card.ko || '')}</span>${n.graded ? starsHtml(n.stars) : '<span class="nmeta">채점 전</span>'}</div>
      <div class="nmeta">${esc(sec.ko || '')} · ${when}</div>
      ${body}
      <details class="convo"><summary>대화 전체 보기</summary>${convo}</details>
      <button class="text-btn danger del-note" data-id="${n.id}">이 기록 삭제</button>
    </article>`;
  }).join('');
}

$('#notes-list').addEventListener('click', async (e) => {
  const tok = e.target.closest('.tok');
  if (tok) {
    const key = tok.dataset.k;
    const i = Number(tok.dataset.i);
    const set = picked.get(key) || new Set();
    if (set.has(i)) set.delete(i);
    else {
      set.add(i);
      speak(tok.textContent);
    }
    tok.classList.toggle('sel', set.has(i));
    if (set.size) picked.set(key, set); else picked.delete(key);
    updatePickBar();
    return;
  }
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
$('#notes-list').addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('.tok')) { e.preventDefault(); e.target.click(); }
});

$('#pick-add').onclick = async () => {
  const terms = pickedTerms();
  if (!terms.length) return;
  const fresh = [];
  let dup = 0;
  for (const t of terms) {
    if (fresh.some((f) => f.hanzi === t.hanzi) || (await words.get(t.hanzi))) { dup++; continue; }
    const w = { hanzi: t.hanzi, pinyin: toPinyin(t.hanzi), meaning: knownMeanings.get(t.hanzi) || '', source: 'note', added: Date.now() + fresh.length };
    await words.put(w);
    fresh.push({ ...w, context: t.context });
  }
  clearPicks();
  if (!fresh.length) return toast('이미 단어장에 있는 단어예요');
  const s = getSettings();
  const need = fresh.filter((f) => !f.meaning);
  toast(`단어장에 ${fresh.length}개 추가했어요${dup ? ` (이미 있음 ${dup}개)` : ''}${s.apiKey && need.length ? ' · 뜻 찾는 중…' : ''}`, 3000);
  if (!s.apiKey || !need.length) return;
  // 뜻은 Gemma에게 매장 문맥으로 물어서 채움 (실패하면 뜻 없이 둠)
  try {
    const found = await lookupWords({ apiKey: s.apiKey, model: s.grader, items: need });
    let n = 0;
    for (const f of found) {
      const w = await words.get(f.hanzi);
      if (!w || w.meaning) continue;
      await words.put({ ...w, meaning: f.meaning_ko || '', pinyin: f.pinyin || w.pinyin });
      n++;
    }
    toast(n ? `뜻 ${n}개를 채웠어요 (단어장에서 확인)` : '뜻을 찾지 못했어요. 단어장에서 확인해 주세요', 3000);
  } catch (err) {
    toast(`뜻 찾기 실패: ${err.message} (단어는 추가됨)`, 4000);
  }
};

// ---------------- 단어장 ----------------
async function renderWords() {
  const list = await words.all();
  $('#words-count').textContent = `단어 ${list.length}개 · 탭하면 발음`;
  $('#words-list').innerHTML = list.length
    ? list.map((w) => `<div class="card word">
        <div class="word-main speakable" data-say="${esc(w.hanzi)}">
          <div class="hz" lang="zh-CN">${esc(w.hanzi)}</div>
          <div class="py">${esc(w.pinyin)}</div>
          <div class="ko">${esc(w.meaning)}</div>
        </div>
        <button class="round-btn soft sm speakable" data-say="${esc(w.hanzi)}" aria-label="발음 듣기">${icon('speaker', 20)}</button>
        <button class="text-btn danger del-word" data-h="${esc(w.hanzi)}" aria-label="삭제">✕</button>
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
  const ver = document.querySelector('meta[name="app-version"]')?.content || '-';
  $('#s-model-info').textContent = `앱 버전 ${ver} · 손님 AI: ${LIVE_MODELS.join(' → ')}${s.lastLive ? ` (최근 사용: ${s.lastLive.model}${s.lastLive.voice ? ' / ' + s.lastLive.voice : ''})` : ''}`;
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

// 여기까지 왔으면 모든 파일이 제대로 불러와진 것 (index.html의 안전장치가 확인)
window.__appReady = true;
