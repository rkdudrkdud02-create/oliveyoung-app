// Gemma 4로 채점 + 학습노트 작성 (generateContent, 텍스트 대화 기록 입력)

const API = 'https://generativelanguage.googleapis.com/v1beta/models';

const SYSTEM = `너는 한국 올리브영 매장 직원에게 매장 응대 중국어(口语)를 가르치는 친절한 선생님이다.
직원과 중국인 손님의 대화 기록을 보고 직원의 말을 채점하고 학습노트를 만든다.
- 직원의 말은 음성 인식 받아쓰기라서 오타·동음이의 한자 오류가 있을 수 있다. 발음이 비슷한 한자 오류는 의도를 추측해서 판단한다.
- 채점 기준은 두 가지: (1) 손님에게 뜻이 통했는가, (2) 한국 화장품 매장에서 중국 손님에게 쓰는 자연스러운 표현인가.
- 별점(stars, 1~5 정수): 5=뜻이 완벽히 통하고 매장에서 자연스러움, 4=통하지만 조금 어색, 3=대체로 통하지만 어색하거나 빠진 정보, 2=부분적으로만 통함, 1=거의 통하지 않음 또는 중국어로 거의 말하지 않음.
- items: 직원이 한 말마다 하나씩(최대 8개). mine=직원이 한 말 그대로, corrected=매장에서 자연스러운 간체 중국어 문장(이미 좋으면 그대로 두거나 더 자연스러운 표현), pinyin=corrected의 병음(성조 부호), meaning_ko=corrected의 한국어 뜻, reason_ko=고친 이유 한 줄(고칠 게 없으면 "좋아요! " 뒤에 칭찬 한 줄).
- new_words: 이 대화에서 배울 만한 매장 관련 중국어 단어 3~6개(손님 말과 고친 문장에서).
- summary_ko: 전체 총평 한두 문장.
반드시 아래 형식의 JSON 하나만 출력한다. 다른 글, 코드블록 표시 없이.
{"stars":4,"summary_ko":"...","items":[{"mine":"...","corrected":"...","pinyin":"...","meaning_ko":"...","reason_ko":"..."}],"new_words":[{"hanzi":"...","pinyin":"...","meaning_ko":"..."}]}`;

export function transcriptText(turns) {
  return turns
    .filter((t) => t.text.trim())
    .map((t) => `${t.role === 'me' ? '직원(나)' : '손님'}: ${t.text.trim()}`)
    .join('\n');
}

// 모델 응답에서 JSON 꺼내기 (코드펜스·앞뒤 잡문·끝 콤마 허용)
export function extractJson(text) {
  if (!text) throw new Error('빈 응답');
  let s = text.replace(/```(?:json)?/gi, '').trim();
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b < a) throw new Error('JSON 없음');
  s = s.slice(a, b + 1);
  try {
    return JSON.parse(s);
  } catch {
    return JSON.parse(s.replace(/,\s*([}\]])/g, '$1').replace(/[“”]/g, '"'));
  }
}

export function normalize(r) {
  const stars = Math.min(5, Math.max(1, Math.round(Number(r.stars) || 1)));
  const items = (Array.isArray(r.items) ? r.items : []).slice(0, 8).map((it) => ({
    mine: String(it.mine ?? ''),
    corrected: String(it.corrected ?? ''),
    pinyin: String(it.pinyin ?? ''),
    meaning_ko: String(it.meaning_ko ?? ''),
    reason_ko: String(it.reason_ko ?? ''),
  }));
  const newWords = (Array.isArray(r.new_words) ? r.new_words : []).slice(0, 8).map((w) => ({
    hanzi: String(w.hanzi ?? '').trim(),
    pinyin: String(w.pinyin ?? ''),
    meaning_ko: String(w.meaning_ko ?? ''),
  })).filter((w) => w.hanzi);
  return { stars, summary_ko: String(r.summary_ko ?? ''), items, new_words: newWords };
}

export async function grade({ apiKey, model, turns, context }) {
  const mine = turns.filter((t) => t.role === 'me' && t.text.trim());
  if (!mine.length) {
    return { stars: 1, summary_ko: '이번 손님에게는 대답을 하지 않았어요. 다음 손님에게는 한마디라도 도전해 봐요!', items: [], new_words: [] };
  }
  const user = `[상황] 섹션: ${context.section} / 상황 카드: ${context.card}\n[대화 기록]\n${transcriptText(turns)}`;
  const body = {
    systemInstruction: { parts: [{ text: SYSTEM }] },
    contents: [{ role: 'user', parts: [{ text: user }] }],
    generationConfig: { temperature: 0.3, maxOutputTokens: 4096 },
  };
  let lastErr;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(`${API}/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify(body),
      });
      if (res.status === 429 || res.status >= 500) {
        lastErr = new Error(`HTTP ${res.status}`);
        await new Promise((r) => setTimeout(r, 4000 * (attempt + 1)));
        continue;
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || `HTTP ${res.status}`);
      const parts = data.candidates?.[0]?.content?.parts || [];
      const text = parts.filter((p) => !p.thought && p.text).map((p) => p.text).join('');
      return normalize(extractJson(text));
    } catch (e) {
      lastErr = e;
      if (!/JSON|빈 응답|Unexpected/.test(e.message)) break;
    }
  }
  throw lastErr;
}

// 학습노트에서 고른 단어의 뜻 찾기 (매장 문맥 기준)
export async function lookupWords({ apiKey, model, items }) {
  const list = items.map((it, i) => `${i + 1}. ${it.hanzi}  (문장: ${it.context || '-'})`).join('\n');
  const body = {
    systemInstruction: { parts: [{ text: `너는 한국 화장품 매장(올리브영)에서 일하는 직원에게 중국어를 가르치는 선생님이다.
주어진 중국어 단어마다 그 문장(매장 대화) 속 뜻을 한국어로 짧게 알려 준다. 화장품·매장 전문용어면 매장에서 쓰는 한국어 용어로 쓴다(예: 积雪草 → 시카(병풀), 退税 → 택스리펀(세금 환급)).
pinyin은 성조 부호로, 단어 그대로(hanzi)는 바꾸지 않는다.
반드시 아래 형식의 JSON 하나만 출력한다.
{"words":[{"hanzi":"...","pinyin":"...","meaning_ko":"..."}]}` }] },
    contents: [{ role: 'user', parts: [{ text: list }] }],
    generationConfig: { temperature: 0.2, maxOutputTokens: 1024 },
  };
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(`${API}/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(body),
    });
    if (res.status === 429 || res.status >= 500) {
      lastErr = new Error(`HTTP ${res.status}`);
      await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
      continue;
    }
    const data = await res.json();
    if (!res.ok) throw new Error(data.error?.message || `HTTP ${res.status}`);
    const parts = data.candidates?.[0]?.content?.parts || [];
    const text = parts.filter((p) => !p.thought && p.text).map((p) => p.text).join('');
    try {
      const r = extractJson(text);
      return (Array.isArray(r.words) ? r.words : []).map((w) => ({
        hanzi: String(w.hanzi ?? '').trim(),
        pinyin: String(w.pinyin ?? ''),
        meaning_ko: String(w.meaning_ko ?? ''),
      })).filter((w) => w.hanzi);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}
