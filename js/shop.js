// 위에서 내려다본 매장 + 사람 캐릭터(손님/직원)
import { SECTIONS } from './scenarios.js';

// 3열 × 4행 배치. null = 통로(직원 자리)
const LAYOUT = [
  'skin', 'makeup', 'derma',
  'hair', null, 'women',
  'body', null, 'men',
  'food', 'drink', 'counter',
];

const HAIR = ['#3b2a20', '#1f1b1a', '#6b4a2f', '#a0522d', '#d8b26e', '#4a3b5c'];
const SKIN = ['#ffe0c7', '#f6cfae', '#eebf98', '#ffd9c0'];
const SHIRT = ['#ffb3c1', '#a5d8ff', '#b2f2bb', '#ffd8a8', '#d0bfff', '#fcc2d7', '#99e9f2', '#ffec99'];
const rand = (a) => a[Math.floor(Math.random() * a.length)];

export function personSvg({ hair, skin, shirt, style = 0, staff = false, size = 44 }) {
  const longHair = style === 1
    ? `<path d="M10 22 Q8 40 14 44 L34 44 Q40 40 38 22 Z" fill="${hair}"/>`
    : '';
  const bun = style === 2 ? `<circle cx="24" cy="6" r="5" fill="${hair}"/>` : '';
  const apron = staff
    ? `<path d="M16 38 L32 38 L33 58 L15 58 Z" fill="#7ccf8a"/><rect x="21" y="41" width="6" height="4" rx="1" fill="#fff"/>`
    : '';
  return `<svg viewBox="0 0 48 60" width="${size}" height="${size * 1.25}" aria-hidden="true">
    <ellipse cx="24" cy="57" rx="14" ry="3" fill="rgba(0,0,0,.12)"/>
    ${longHair}
    <path d="M10 58 Q10 36 24 34 Q38 36 38 58 Z" fill="${staff ? '#f8f9fa' : shirt}"/>
    ${apron}
    ${bun}
    <circle cx="24" cy="20" r="13" fill="${skin}"/>
    <path d="M11 19 Q12 6 24 6 Q36 6 37 19 Q31 12 24 12 Q17 12 11 19 Z" fill="${hair}"/>
    <circle cx="19" cy="21" r="1.7" fill="#3a3a3a"/>
    <circle cx="29" cy="21" r="1.7" fill="#3a3a3a"/>
    <circle cx="16" cy="25" r="2.2" fill="#ffb3b3" opacity=".7"/>
    <circle cx="32" cy="25" r="2.2" fill="#ffb3b3" opacity=".7"/>
    <path d="M21 27 Q24 29.5 27 27" stroke="#c0605a" stroke-width="1.4" fill="none" stroke-linecap="round"/>
  </svg>`;
}

export function randomLook() {
  return { hair: rand(HAIR), skin: rand(SKIN), shirt: rand(SHIRT), style: Math.floor(Math.random() * 3) };
}

export class Shop {
  constructor(floorEl, onTapCustomer) {
    this.el = floorEl;
    this.onTap = onTapCustomer;
    this.customers = new Map(); // sectionId -> {look, el}
    this.timer = null;
    this.open = true;
    this.render();
  }

  render() {
    this.el.innerHTML = '';
    let aisleDone = false;
    LAYOUT.forEach((id) => {
      if (!id) {
        if (aisleDone) return;
        aisleDone = true;
        const aisle = document.createElement('div');
        aisle.className = 'aisle';
        aisle.innerHTML = `<div class="staff">${personSvg({ hair: '#2b2b2b', skin: '#ffe0c7', staff: true, size: 46 })}<span class="tag">나</span></div>
          <div class="entrance">🚪 입구</div>`;
        this.el.appendChild(aisle);
        return;
      }
      const s = SECTIONS.find((x) => x.id === id);
      const tile = document.createElement('div');
      tile.className = `tile tile-${id}`;
      tile.dataset.section = id;
      tile.style.background = s.color;
      tile.innerHTML = `<div class="shelf"></div><div class="tile-label"><span class="ic">${s.icon}</span><b>${s.zh}</b><small>${s.ko}</small></div><div class="spot"></div>`;
      this.el.appendChild(tile);
    });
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

  pause() { clearTimeout(this.timer); }
  resume() { if (this.open) this.schedule(2500); }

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
    const look = randomLook();
    const spot = this.el.querySelector(`.tile-${s.id} .spot`);
    const c = document.createElement('button');
    c.className = 'customer enter';
    c.setAttribute('aria-label', `${s.ko} 손님`);
    c.innerHTML = `<span class="bubble">!</span>${personSvg({ ...look, size: 38 })}`;
    c.onclick = () => this.onTap(s.id, look);
    spot.appendChild(c);
    this.customers.set(s.id, { look, el: c });
  }

  leave(sectionId) {
    const c = this.customers.get(sectionId);
    if (!c) return;
    this.customers.delete(sectionId);
    c.el.classList.add('leave');
    setTimeout(() => c.el.remove(), 500);
  }
}
