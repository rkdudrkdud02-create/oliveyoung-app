// 매장 섹션, 상황 카드, 난이도 정의

export const SECTIONS = [
  { id: 'skin',    zh: '护肤',        ko: '스킨케어',   icon: '🧴', color: '#d9f0e3',
    items: ['面膜', '精华', '爽肤水', '乳液', '面霜', '防晒霜', '洗面奶', '卸妆油', '眼霜', '安瓶'] },
  { id: 'makeup',  zh: '彩妆',        ko: '메이크업',   icon: '💄', color: '#fbdde6',
    items: ['气垫', '口红', '唇釉', '眼影盘', '睫毛膏', '粉底液', '遮瑕', '腮红', '眉笔', '定妆喷雾'] },
  { id: 'derma',   zh: '药妆',        ko: '더마',       icon: '🩹', color: '#e3e8fb',
    items: ['积雪草修护霜', '痘痘贴', '祛痘精华', '敏感肌面霜', '修复面膜', '舒缓喷雾', '神经酰胺乳液'] },
  { id: 'hair',    zh: '美发护发',    ko: '헤어',       icon: '💇', color: '#fff0d6',
    items: ['洗发水', '护发素', '发膜', '护发精油', '防脱洗发水', '干发喷雾', '卷发棒', '染发剂'] },
  { id: 'body',    zh: '身体护理·香水', ko: '바디·향수', icon: '🌸', color: '#f3e2fb',
    items: ['身体乳', '沐浴露', '护手霜', '香水', '身体磨砂膏', '止汗喷雾', '香氛蜡烛'] },
  { id: 'women',   zh: '女性用品',    ko: '여성용품',   icon: '🌷', color: '#ffe4e1',
    items: ['卫生巾', '夜用卫生巾', '卫生棉条', '护垫', '私处洗液', '暖宝宝'] },
  { id: 'men',     zh: '男士',        ko: '맨즈',       icon: '🧔', color: '#dcecf7',
    items: ['男士洗面奶', '男士护肤套装', '剃须刀', '剃须泡沫', '男士BB霜', '发蜡'] },
  { id: 'food',    zh: '食品',        ko: '식품',       icon: '🍪', color: '#fdf0c8',
    items: ['蛋白棒', '坚果', '韩国零食', '海苔', '代餐奶昔', '维生素', '益生菌', '胶原蛋白'] },
  { id: 'drink',   zh: '饮料',        ko: '음료',       icon: '🧃', color: '#d6f3f5',
    items: ['矿泉水', '气泡水', '无糖茶', '蛋白饮料', '咖啡', '能量饮料'] },
  { id: 'counter', zh: '收银台',      ko: '계산대',     icon: '🧾', color: '#e8e4dc',
    items: ['购物袋', '退税单', '护照', '会员积分', '礼品包装'] },
];

export const CARDS = [
  { id: 'find',    ko: '상품 찾기',   zh: '找商品',
    task: (it) => `你在找「${it}」，但找不到放在哪里，想请店员告诉你位置或者带你去。可以追问具体是哪个牌子、哪一层架子。` },
  { id: 'consult', ko: '피부 고민 상담', zh: '皮肤咨询',
    task: (it) => `你有一个具体的困扰（例如皮肤干、出油、长痘、敏感、头发毛躁等，按这个区域挑一个合理的），想让店员推荐合适的产品（和「${it}」相关）。可以问用法、适不适合你、价格。` },
  { id: 'promo',   ko: '행사 설명',   zh: '活动说明',
    task: (it) => `你看到「${it}」旁边有活动标签，想弄清楚是不是买一送一、打几折、有没有赠品、活动到什么时候、能不能和别的产品凑单。` },
  { id: 'pay',     ko: '결제',       zh: '结账',
    task: () => `你要结账。挑一到两个问题问店员：能不能退税（即时退税/护照）、能不能用银联卡/支付宝/微信支付、要不要购物袋（是否收费）、能不能分开结账。` },
  { id: 'refund',  ko: '교환·환불',   zh: '退换货',
    task: (it) => `你昨天在这家店买了「${it}」，想退货或者换一个（理由自己定：颜色不合适、过敏、买错了等）。你有/没有小票由你决定，看店员怎么处理。` },
  { id: 'nostock', ko: '재고 없음',   zh: '缺货',
    task: (it) => `你想买「${it}」的一个具体款式（自己编一个合理的），货架上是空的。问店员还有没有货、什么时候到货、有没有类似的可以代替。` },
];

export function pickScenario(sectionId) {
  const section = SECTIONS.find((s) => s.id === sectionId);
  let pool;
  if (sectionId === 'counter') pool = ['pay', 'pay', 'pay', 'refund'];
  else if (['food', 'drink', 'women'].includes(sectionId)) pool = ['find', 'find', 'promo', 'nostock', 'refund'];
  else pool = ['find', 'consult', 'consult', 'promo', 'nostock', 'refund'];
  const card = CARDS.find((c) => c.id === pool[Math.floor(Math.random() * pool.length)]);
  const item = section.items[Math.floor(Math.random() * section.items.length)];
  return { section, card, item };
}

export const LEVELS = {
  easy: {
    ko: '쉬움', desc: '손님이 천천히, 짧고 쉬운 문장으로 말해요.',
    zh: '说话非常慢、非常清楚，每句话很短（大约5到12个字），只用最常用的简单词语，一次只问一件事。',
  },
  normal: {
    ko: '보통', desc: '보통 속도, 보통 길이의 문장.',
    zh: '用正常语速说话，句子长度一般（大约10到25个字），用日常口语。',
  },
  real: {
    ko: '실전', desc: '실제 관광객처럼 빠르고 긴 문장, 구어체.',
    zh: '像真实的中国游客一样，用自然偏快的语速，句子可以比较长，带口语和语气词（比如"那个""就是说""哎"），有时一次问两件事。',
  },
};

export function buildSystemPrompt({ section, card, item }, level) {
  return [
    `你在扮演一位来韩国旅游的中国游客，现在在一家韩国美妆店（Olive Young 一山站店）的「${section.zh}」区域。和你说话的人是店员，他正在练习用中文接待中国客人。`,
    `【你的情境】${card.task(item)}`,
    `【说话难度】${LEVELS[level].zh}`,
    '【规则】',
    '1. 只说简体中文普通话。每次只说一两句话，然后等店员回答。',
    '2. 你是顾客，不是老师：不要纠正店员的中文，不要解释语法，不要说你是AI，不要替店员说话。',
    '3. 如果店员的话听不懂、不清楚或者答非所问，就像真实顾客一样追问、重复问题或表示困惑。',
    '4. 如果店员说韩语或英语，表示你听不太懂，请他说中文。',
    '5. 大约进行4到8个来回。需求解决了（或者店员确实帮不了你），就自然地道谢并告别。说完告别的话以后，调用 end_conversation 工具。',
    '6. 收到"开始"信号时，由你先开口跟店员搭话。',
  ].join('\n');
}
