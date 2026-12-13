// 매장 화면: 그림(store_bg) 위에 섹션 이름표·사람 스프라이트·말풍선을 좌표로 올림
// 좌표는 DESIGN_SPEC 기준 390×844 CSS px → 화면 폭에 맞춰 %로 배치
import { SECTIONS } from './scenarios.js?v=3';

const W = 390;
const H = 844;
const pct = (x, y) => `left:${(x / W) * 100}%;top:${(y / H) * 100}%;`;

// 섹션 이름표 (아래 가운데 좌표, DESIGN_SPEC 4-3 / positions.json)
const LABELS = {
  skin: [105, 136.4], makeup: [285, 136.4], derma: [28.4, 214.6], hair: [28.4, 341],
  body: [361.6, 214.6], drink: [360, 335.4], women: [127.6, 249.6], men: [262.4, 249.6],
  food: [127.6, 380.6], counter: [291, 464.4],
};
// 손님이 서는 곳 (발 위치). 시안의 c1~c5 자리 + 섹션 앞 통로
const SPOTS = {
  skin: [130, 197], makeup: [320, 197], derma: [68, 250], hair: [75, 389.3],
  body: [321, 258.3], drink: [322, 385], women: [170, 300], men: [222, 236],
  food: [80, 455], counter: [273, 525],
};
const ME = [300, 475.9];

export const LOOKS = [
  { sprite: 'c1', desc: '빨간 코트 손님' },
  { sprite: 'c2', desc: '베이지 셔츠 손님' },
  { sprite: 'c3', desc: '남색 셔츠 손님' },
  { sprite: 'c4', desc: '분홍 셔츠 손님' },
  { sprite: 'c5', desc: '하늘색 셔츠 손님' },
];
const rand = (a) => a[Math.floor(Math.random() * a.length)];

export class Shop {
  constructor(stageEl, onTapCustomer) {
    this.el = stageEl;
    this.onTap = onTapCustomer;
    this.customers = new Map(); // sectionId -> {look, el, since}
    this.timer = null;
    this.open = true;
    this.speaking = null;
    this.render();
  }

  render() {
    const tags = Object.keys(LABELS).map((id, i) => {
      const s = SECTIONS.find((x) => x.id === id);
      const [x, y] = LABELS[id];
      return `<span class="sec-tag tag-c${(i % 3) + 1}" data-section="${id}" style="${pct(x, y)}">${s.ko}</span>`;
    }).join('');
    this.el.innerHTML = `
      <img class="store-bg px" src="assets/store_bg.png?v=3" alt="" draggable="false">
      <div class="sec-tags">${tags}</div>
      <div class="people">
        <div class="person me" style="${pct(...ME)}z-index:${Math.round(ME[1])}">
          <img class="px" src="assets/sprite_me.png?v=3" alt="나">
        </div>
      </div>
      <span class="soon hidden" lang="ko">곧 대화</span>
      <div class="bubble hidden" lang="zh-CN"></div>`;
    this.people = this.el.querySelector('.people');
    this.soonEl = this.el.querySelector('.soon');
    this.bubbleEl = this.el.querySelector('.bubble');
    addEventListener('resize', () => this.layoutBubble());
  }

  start() {
    this.open = true;
    this.schedule(1200);
  }

  stop() {
    this.open = false;
    clearTimeout(this.timer);
    for (const id of [...this.customers.keys()]) this.leave(id);
  }

  pause() { clearTimeout(this.timer); this.updateSoon(); }
  resume() { this.speak(null); if (this.open) this.schedule(2500); this.updateSoon(); }

  schedule(ms) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (!this.open) return;
      if (this.customers.size < 3) this.spawn();
      this.schedule(5000 + Math.random() * 7000);
    }, ms);
  }

  spawn() {
    const free = SECTIONS.filter((s) => !this.customers.has(s.id));
    if (!free.length) return;
    const s = rand(free);
    const used = new Set([...this.customers.values()].map((c) => c.look.sprite));
    const look = rand(LOOKS.filter((l) => !used.has(l.sprite)).length ? LOOKS.filter((l) => !used.has(l.sprite)) : LOOKS);
    const [x, y] = SPOTS[s.id];
    const c = document.createElement('button');
    c.className = 'person customer enter';
    c.style.cssText = `${pct(x, y)}z-index:${Math.round(y)}`;
    c.setAttribute('aria-label', `${s.ko} ${look.desc}`);
    c.innerHTML = `<img class="px" src="assets/sprite_${look.sprite}.png?v=3" alt="">`;
    c.onclick = () => this.onTap(s.id, look);
    this.people.appendChild(c);
    this.customers.set(s.id, { look, el: c, since: Date.now() });
    this.updateSoon();
  }

  leave(sectionId) {
    const c = this.customers.get(sectionId);
    if (!c) return;
    this.customers.delete(sectionId);
    if (this.speaking === sectionId) this.speak(null);
    c.el.classList.add('leave');
    setTimeout(() => c.el.remove(), 500);
    this.updateSoon();
  }

  // '곧 대화': 가장 먼저 온 손님 옆 (대화 중엔 숨김)
  updateSoon() {
    const first = [...this.customers.entries()].sort((a, b) => a[1].since - b[1].since)[0];
    if (!first || this.speaking) { this.soonEl.classList.add('hidden'); this.hideCovered(); return; }
    const [x, y] = SPOTS[first[0]];
    this.soonEl.style.cssText = pct(x + 12, y - 22);
    this.soonEl.classList.remove('hidden');
    this.hideCovered();
  }

  // 말풍선·'곧 대화'와 겹치는 섹션 이름표는 숨김
  hideCovered() {
    const covers = [this.bubbleEl, this.soonEl].filter((e) => !e.classList.contains('hidden')).map((e) => e.getBoundingClientRect());
    this.el.querySelectorAll('.sec-tag').forEach((t) => {
      const r = t.getBoundingClientRect();
      t.classList.toggle('covered', covers.some((b) => !(r.right < b.left || r.left > b.right || r.bottom < b.top || r.top > b.bottom)));
    });
  }

  // 말하는 손님 머리 위 말풍선. text=null 이면 숨김
  speak(sectionId, text) {
    this.speaking = sectionId || null;
    if (!sectionId || !text) {
      this.bubbleEl.classList.add('hidden');
      if (!sectionId) this.updateSoon(); else this.hideCovered();
      return;
    }
    this.soonEl.classList.add('hidden');
    this.bubbleEl.textContent = text;
    this.bubbleEl.classList.remove('hidden');
    this.layoutBubble();
  }

  layoutBubble() {
    if (!this.speaking || this.bubbleEl.classList.contains('hidden')) return;
    const stage = this.el.getBoundingClientRect();
    const k = stage.width / W;
    const [x, y] = SPOTS[this.speaking];
    const b = this.bubbleEl;
    const bw = b.offsetWidth;
    // 머리(발-32) 위 8px, 가로는 화면 안으로
    const cx = Math.min(Math.max(x * k, bw / 2 + 8), stage.width - bw / 2 - 8);
    b.style.left = `${cx}px`;
    b.style.top = `${(y - 32 - 8) * k}px`;
    b.style.setProperty('--tail-x', `${x * k - (cx - bw / 2)}px`);
    this.hideCovered();
  }
}
