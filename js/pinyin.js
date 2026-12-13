import { pinyin } from '../vendor/pinyin-pro.mjs';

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
