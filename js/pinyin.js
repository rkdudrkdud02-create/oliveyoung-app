import { pinyin } from '../vendor/pinyin-pro.mjs?v=3';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function toPinyin(text) {
  if (!text) return '';
  return pinyin(text, { toneType: 'symbol', nonZh: 'consecutive' });
}

// 한자 위에 병음을 얹은 HTML (withPinyin=false면 그냥 이스케이프)
export function rubyHtml(text, withPinyin) {
  if (!withPinyin || !text) return esc(text);
  const parts = pinyin(text, { type: 'all', toneType: 'symbol' });
  return parts
    .map((p) => (p.isZh ? `<ruby>${esc(p.origin)}<rt>${esc(p.pinyin)}</rt></ruby>` : esc(p.origin)))
    .join('');
}

// 문장용 병음 한 줄: 단어끼리 붙여 쓰고 문장부호는 반각으로 (예: qǐngwèn, fángshàishuāng zài nǎ'ér?)
const PUNCT = { '，': ',', '。': '.', '？': '?', '！': '!', '、': ',', '：': ':', '；': ';', '（': '(', '）': ')', '“': '"', '”': '"' };
const seg = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('zh-CN', { granularity: 'word' }) : null;
export function pinyinLine(text) {
  if (!text) return '';
  if (!seg) return toPinyin(text);
  // 문장 전체로 한 번에 변환해 다음자(多音字)를 문맥으로 고른 뒤, 단어 단위로 묶음
  const chars = pinyin(text, { type: 'all', toneType: 'symbol' });
  let ci = 0;
  let out = '';
  for (const { segment: w } of seg.segment(text)) {
    const n = [...w].length;
    const part = chars.slice(ci, ci + n);
    ci += n;
    if (/[\u3400-\u9fff]/.test(w)) {
      const syl = part.map((c) => (c.isZh ? c.pinyin : c.origin));
      const word = syl.map((p, i) => (i && /^[aeoāáǎàēéěèōóǒò]/.test(p) ? "'" + p : p)).join('');
      out += (out && !/[\s(“"]$/.test(out) ? ' ' : '') + word;
    } else if (/^\s+$/.test(w)) {
      continue;
    } else {
      const p = [...w].map((c) => PUNCT[c] ?? c).join('');
      out += /^[,.?!:;)"]/.test(p) ? p : (out ? ' ' : '') + p;
    }
  }
  return out.trim();
}
