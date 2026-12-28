/**
 * The drawn world: people, houses, towns, mountains and the swallow, as SVG text.
 * Everything here is fixed artwork in the theme's colours. Never put a person's own text in it.
 */
export interface Look {
  skin: string;
  hair: string;
  top: string;
  legs: string;
  style: 'long' | 'bun' | 'short' | 'beard' | 'cap';
  dress?: boolean;
  back: string;
}

/** Where the other person stands, in the drawing's own measure. */
export const THEIR_PLACE = 1500;
const X = THEIR_PLACE;

export const figure = (o: Look, wave = false, hold = false) => {
  const { skin: sk, hair: hr, top: to, legs: lo, style: hs, dress } = o,
    line = (d: string, c: string, w: number) => `<path d="${d}" stroke="${c}" stroke-width="${w}" stroke-linecap="round" fill="none"/>`;
  const back = { long: `<path d="M-17-100C-19-78-20-68-15-62H15C20-68 19-78 17-100Z" fill="${hr}"/>`, bun: `<circle cx="0" cy="-121" r="8.5" fill="${hr}"/>` }[hs] || '';
  const front = {
    long: `<path d="M-16.5-97C-18-119 18-121 16.5-97C13-106 5-108-1-109C-6-107-13-105-16.5-97Z" fill="${hr}"/>`,
    bun: `<path d="M-16.5-97C-18-119 18-119 16.5-97C10-108-10-108-16.5-97Z" fill="${hr}"/>`,
    short: `<path d="M-16.5-98C-20-118-6-120 0-117C10-121 20-112 16.5-98C15-104 12-107 8-108C0-105-10-105-13-108Z" fill="${hr}"/>`,
    beard: `<path d="M-16.5-98C-19-118 19-120 16.5-98C14-107 8-109 0-108S-14-107-16.5-98Z" fill="${hr}"/><path d="M-15.6-97C-15-80-7-77 0-77S15-80 15.6-97C13-90 8-89 0-89S-13-90-15.6-97Z" fill="${hr}"/>`,
    cap: `<path d="M-17-101C-17-121 17-121 17-101Z" fill="${lo}"/><path d="M10-103h17c0 4-5 5-17 4z" fill="${lo}"/>`,
  }[hs];
  return `<ellipse cx="0" cy="0" rx="30" ry="6" fill="var(--ax-sh)"/>${back}
 ${dress ? line('M-6-30V-5', '#e9b48f', 7) + line('M6-30V-5', '#e9b48f', 7) : line('M-8-42V-5', lo, 12) + line('M8-42V-5', lo, 12)}${line('M-10-3h-3', '#4a2b3e', 7)}${line('M8-3h5', '#4a2b3e', 7)}
 <g transform="translate(-16-72)">${line('M0 0C-8 10-10 20-7 30', to, 9.5)}<circle cx="-7" cy="33" r="5" fill="${sk}"/></g>
 <path d="${dress ? 'M-13-79C-20-72-18-50-23-22H23C18-50 20-72 13-79C6-82-6-82-13-79Z' : 'M-13-79C-21-74-19-54-18-36H18C19-54 21-74 13-79C6-82-6-82-13-79Z'}" fill="${to}"/><path d="${dress ? 'M13-79C20-72 18-50 23-22H7C12-46 11-66 6-81Z' : 'M13-79C21-74 19-54 18-36H6C10-52 10-68 6-81Z'}" fill="#3b1a3f22"/>
 <path d="M-5-88h10v8c-3 4-7 4-10 0z" fill="${sk}"/><circle cy="-97" r="16" fill="${sk}"/>${front}
 <circle cx="-6" cy="-96" r="1.9" fill="#3b1a3f"/><circle cx="6" cy="-96" r="1.9" fill="#3b1a3f"/>${line('M-4.5-90C-2-87 2-87 4.5-90', '#3b1a3f', 1.8)}<circle cx="-10" cy="-91" r="3" fill="#e8604f" opacity=".35"/><circle cx="10" cy="-91" r="3" fill="#e8604f" opacity=".35"/>
 <g transform="translate(16-72)"><g class="${wave ? 'wave' : ''}">${hold ? line('M0 0C12 4 18-4 26-14', to, 9.5) + `<circle cx="28" cy="-17" r="5" fill="${sk}"/>` : wave ? line('M0 0C12-2 17-14 20-30', to, 9.5) + `<circle cx="21" cy="-35" r="5.5" fill="${sk}"/>` : line('M0 0C8 10 10 20 7 30', to, 9.5) + `<circle cx="7" cy="33" r="5" fill="${sk}"/>`}</g></g>`;
};
const C = {
  me: { sk: '#f3c39d', hr: '#4a2430', to: '#ffb938', lo: '#3d5a98', hs: 'long' },
  p: [
    { sk: '#f6cfb0', hr: '#b9aeb6', to: '#cf2946', lo: '#5b3a63', hs: 'bun', dress: 1, bg: '#ffc9c2' },
    { sk: '#eab78f', hr: '#3a2530', to: '#2f7fa8', lo: '#33375c', hs: 'beard', bg: '#b8e2ee' },
    { sk: '#f5c6a5', hr: '#a4532f', to: '#2d8f74', lo: '#5b3a63', hs: 'long', dress: 1, bg: '#c6e6bd' },
    { sk: '#edbb93', hr: '#2d2231', to: '#7a56b0', lo: '#33375c', hs: 'short', bg: '#d9ccf2' },
    { sk: '#f4c9a8', hr: '#5b2f2c', to: '#e0782f', lo: '#5b3a63', hs: 'bun', dress: 1, bg: '#ffe09a' },
  ],
};

/** Head and shoulders, for the round pictures in lists. */
export const face = (o: Look) => `<rect x="-28" y="-128" width="56" height="56" fill="${o.back}"/>${figure(o)}`;
const win = (x: number, y: number, w = 16, h = 22) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="3" fill="var(--ax-win)"/><path d="M${x + w / 2} ${y}v${h}M${x} ${y + h / 2}h${w}" stroke="var(--ax-wa)" stroke-width="2"/>`;
interface HouseShape {
  r?: number;
  n?: number;
  flat?: boolean;
}
const house = (x: number, w: number, h: number, wall: string, roof: string, o: HouseShape = {}) => {
  const r = o.r || w * 0.36;
  let s = `<rect x="${x}" y="${-h}" width="${w}" height="${h}" fill="${wall}"/><path d="M${x + w * 0.68}${-h}h${w * 0.32}v${h}h${-w * 0.32}z" fill="var(--ax-sh)"/>`;
  s += `<path d="M${x + w / 2 - 11} 0v-30a11 11 0 0 1 22 0V0z" fill="var(--ax-roof2)"/><circle cx="${x + w / 2 + 6}" cy="-16" r="1.8" fill="var(--ax-sun)"/>`;
  for (let y = -h + 14; y < -48; y += 36)
    for (let i = 0; i < (o.n || 2); i++) {
      s += win(x + (w * (i + 1)) / ((o.n || 2) + 1) - 8, y);
    }
  if (o.flat) return s + `<rect x="${x - 4}" y="${-h - 7}" width="${w + 8}" height="9" rx="3" fill="${roof}"/>`;
  return (
    s +
    `<path d="M${x - 9}${-h + 2}L${x + w / 2 - 6}${-h - r}q6-5 12 0L${x + w + 9}${-h + 2}z" fill="${roof}"/><path d="M${x + w / 2 + 6}${-h - r}L${x + w + 9}${-h + 2}h${-w * 0.36}L${x + w / 2}${-h - r - 2}z" fill="var(--ax-sh)"/>`
  );
};
const tree = (x: number, k = 1, y = 0) =>
  `<g transform="translate(${x} ${y}) scale(${k})"><g class="sway" style="animation-delay:${-(x % 7)}s"><path d="M-3 0h6l-1-36h-4z" fill="var(--ax-trunk)"/><path d="M0-96C24-96 30-68 26-50S8-24 0-24S-22-32-26-50S-24-96 0-96Z" fill="var(--ax-tree)"/><path d="M0-96C24-96 30-68 26-50S8-24 0-24C12-40 14-76 0-96Z" fill="var(--ax-tree2)"/></g></g>`;
const poplar = (x: number, k = 1, y = 0) =>
  `<g transform="translate(${x} ${y}) scale(${k})"><g class="sway" style="animation-delay:${-(x % 5)}s"><path d="M-2.5 0h5v-24h-5z" fill="var(--ax-trunk)"/><path d="M0-128C14-100 14-40 9-22H-9C-14-40-14-100 0-128Z" fill="var(--ax-tree)"/><path d="M0-128C14-100 14-40 9-22H1C7-50 6-100 0-128Z" fill="var(--ax-tree2)"/></g></g>`;
// The same street every time: a fixed starting number, not chance.
let seed = 77;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const street = (a: number, b: number, k?: number) => {
  let h = '',
    x = a;
  while (x < b) {
    const w = 30 + rnd() * 26,
      t = 34 + rnd() * 34,
      c = ['--ax-wa', '--ax-wb', '--ax-wd', '--ax-wc'][Math.floor(rnd() * 4)];
    h += `<g><rect x="${x}" y="${-t}" width="${w}" height="${t}" fill="var(${c})"/><rect x="${x}" y="${-t}" width="${w * 0.35}" height="${t}" fill="#3b1a3f24"/><path d="M${x - 3} ${-t}L${x + w * 0.25} ${-t - 11}H${x + w * 0.75}L${x + w + 3} ${-t}z" fill="var(--ax-roof${rnd() > 0.5 ? '' : '2'})"/>${[0.3, 0.68].map(q => `<rect x="${x + w * q - 2.5}" y="${-t + 11}" width="5" height="9" fill="var(${rnd() > 0.55 ? '--ax-lit' : '--ax-win'})"/>`).join('')}</g>`;
    x += w + rnd() * 5;
  }
  return `<g transform="translate(0 ${k || -6})">${h}</g>`;
};

export const TOWNS = {
  prishtina: `${house(X - 300, 74, 150, 'var(--ax-wd)', 'var(--ax-roof2)', { flat: true, n: 2 })}${house(X - 222, 66, 104, 'var(--ax-wb)', 'var(--ax-roof)')}<g transform="translate(${X + 62} 0)">${[
    [0, 0, 58, 86],
    [60, 0, 62, 118],
    [124, 0, 58, 92],
    [184, 0, 50, 70],
  ]
    .map(
      ([x, , w, h]) =>
        `<rect x="${x}" y="${-h}" width="${w}" height="${h}" fill="var(--ax-stone)"/><path d="M${x + w - 14}${-h}h14v${h}h-14z" fill="var(--ax-sh)"/><path d="M${x + 6}${-h}a${w / 2 - 6} ${w / 2 - 6} 0 0 1 ${w - 12} 0z" fill="var(--ax-snow)"/><path d="M${x + 8}${-h + 14}h${w - 16}v${h - 32}h${-w + 16}z" fill="var(--ax-win)" opacity=".6"/><path d="M${x + 8}${-h + 14}l${w - 16} ${h - 32}M${x + w - 8}${-h + 14}l${-w + 16} ${h - 32}M${x + w / 2}${-h + 14}v${h - 32}" stroke="var(--ax-stone2)" stroke-width="3"/>`,
    )
    .join('')}</g>${tree(X - 120, 0.9)}${poplar(X + 320, 0.9)}`,
  vienna: `<g transform="translate(${X + 190}-128)"><path d="M0 0L-46 128M0 0L46 128" stroke="var(--ax-stone2)" stroke-width="8"/><g class="spin"><circle r="104" fill="none" stroke="var(--ax-roof)" stroke-width="6"/><circle r="88" fill="none" stroke="var(--ax-roof)" stroke-width="2.5"/>${[...Array(12)].map((_, i) => `<g transform="rotate(${i * 30})"><path d="M0 0V-104" stroke="var(--ax-stone2)" stroke-width="2"/><rect x="-9" y="-113" width="18" height="15" rx="4" fill="${i % 2 ? 'var(--ax-sun)' : 'var(--ax-roof2)'}"/></g>`).join('')}</g><circle r="9" fill="var(--ax-roof2)"/></g>${house(X - 310, 100, 150, 'var(--ax-wa)', 'var(--ax-roof2)', { n: 3, r: 26 })}${house(X - 206, 84, 124, 'var(--ax-wc)', 'var(--ax-roof)', { n: 2, r: 24 })}${tree(X - 94, 0.85)}`,
  peja: `<path d="M${X - 420} 0C${X - 380}-130 ${X - 320}-250 ${X - 270}-262C${X - 220}-250 ${X - 170}-90 ${X - 110} 0Z" fill="var(--ax-m2)"/><path d="M${X - 270}-262C${X - 250}-254 ${X - 232}-222 ${X - 214}-184L${X - 240}-196L${X - 262}-176L${X - 290}-198L${X - 316}-190C${X - 300}-226 ${X - 284}-258 ${X - 270}-262Z" fill="var(--ax-snow)"/><path d="M${X + 90} 0C${X + 140}-120 ${X + 190}-290 ${X + 246}-300C${X + 300}-290 ${X + 350}-120 ${X + 420} 0Z" fill="var(--ax-m2)"/><path d="M${X + 246}-300C${X + 268}-296 ${X + 288}-254 ${X + 304}-214L${X + 276}-230L${X + 252}-206L${X + 224}-232L${X + 196}-218C${X + 212}-262 ${X + 228}-298 ${X + 246}-300Z" fill="var(--ax-snow)"/>${house(X + 66, 92, 128, 'var(--ax-stone)', 'var(--ax-roof2)', { n: 2, r: 34 })}${poplar(X - 150, 0.8)}${poplar(X - 120, 1)}${poplar(X + 186, 0.9)}${tree(X + 230, 0.8)}`,
  stuttgart: `<g transform="translate(${X + 176} 0)"><path d="M-10 0L-5-226H5L10 0Z" fill="var(--ax-stone)"/><path d="M0-226h5L10 0H2Z" fill="var(--ax-sh)"/><path d="M-24-226h48l-6-24h-36z" fill="var(--ax-stone2)"/><rect x="-27" y="-240" width="54" height="13" rx="5" fill="var(--ax-win)"/><rect x="-19" y="-262" width="38" height="13" rx="5" fill="var(--ax-roof)"/><path d="M0-262v-52" stroke="var(--ax-roof2)" stroke-width="4"/></g>${house(X - 300, 84, 112, 'var(--ax-wb)', 'var(--ax-roof)')}${house(X - 210, 76, 94, 'var(--ax-wa)', 'var(--ax-roof2)')}${house(X + 222, 82, 104, 'var(--ax-wc)', 'var(--ax-roof)')}${tree(X - 104, 0.9)}${tree(X + 100, 0.8)}`,
  prizren: `<path d="M${X + 30} 0C${X + 110}-90 ${X + 190}-172 ${X + 300}-176S${X + 440}-60 ${X + 480} 0Z" fill="var(--ax-h2)"/><path d="M${X + 222}-168h150v-34h-18v12h-14v-12h-18v12h-16v-12h-18v12h-14v-12h-18v12h-16v-12h-18z" fill="var(--ax-stone2)"/>${house(X - 330, 78, 92, 'var(--ax-wa)', 'var(--ax-roof)')}<g transform="translate(${X + 116} 0)"><rect x="-38" y="-66" width="86" height="66" fill="var(--ax-wa)"/><path d="M-32-66a37 37 0 0 1 74 0z" fill="var(--ax-stone2)"/>${win(-22, -50, 14, 24)}${win(14, -50, 14, 24)}<path d="M54 0v-150h14V0z" fill="var(--ax-wa)"/><path d="M50-150h22v-7h-22zM54-157L61-192L68-157z" fill="var(--ax-stone2)"/></g><path d="M${X - 248} 0C${X - 200}-66 ${X - 130}-66 ${X - 82} 0H${X - 104}C${X - 130}-38 ${X - 200}-38 ${X - 226} 0Z" fill="var(--ax-stone)"/><path d="M${X - 226} 0C${X - 200}-38 ${X - 130}-38 ${X - 104} 0Z" fill="var(--ax-w1)"/>${tree(X + 250, 0.8)}`,
  salzburg: `<path d="M${X + 10} 0L${X + 70}-70L${X + 120}-132L${X + 190}-150H${X + 330}L${X + 392}-96L${X + 470} 0Z" fill="var(--ax-h2)"/><path d="M${X + 10} 0L${X + 70}-70L${X + 120}-132L${X + 190}-150L${X + 176} 0Z" fill="#3b1a3f26"/><path d="M${X + 176}-148v-34h22v-12h26v12h20v-34l12-10l12 10v34h28v-20h24v20h22v34z" fill="var(--ax-wa)"/><path d="M${X + 176}-148v-34h22v-12h9v46zM${X + 244}-216l12-10v78h-12z" fill="#3b1a3f26"/><path d="M${X + 195}-194l16-12l16 12zM${X + 241}-216l15-20l15 20zM${X + 293}-202l15-10l15 10z" fill="var(--ax-roof2)"/>${street(X - 430, X + 40)}${street(X + 300, X + 450)}${house(X - 350, 96, 122, 'var(--ax-wb)', 'var(--ax-stone2)', { n: 3 })}<g transform="translate(${X + 110} 0)"><rect x="-46" y="-78" width="92" height="78" fill="var(--ax-wa)"/><rect x="-46" y="-78" width="28" height="78" fill="#3b1a3f1f"/><path d="M-26-78v-16h52v16z" fill="var(--ax-stone)"/><path d="M-26-94a26 30 0 0 1 52 0z" fill="var(--ax-in)"/><path d="M-26-94a26 30 0 0 1 26-30C-10-116-14-106-14-94z" fill="#3b1a3f30"/><path d="M-3-124h6v-10h-6z" fill="var(--ax-stone)"/>${[-44, 26].map(x => `<rect x="${x}" y="-118" width="18" height="118" fill="var(--ax-wa)"/><rect x="${x}" y="-118" width="6" height="118" fill="#3b1a3f26"/><path d="M${x - 1}-118a10 13 0 0 1 20 0z" fill="var(--ax-in)"/>${win(x + 5, -104, 8, 15)}`).join('')}${win(-6, -58, 12, 24)}</g>${tree(X - 120, 0.9)}`,
  berlin: `${street(X - 430, X + 440)}<g transform="translate(${X + 330} 0)"><path d="M-6 0L-3-200H3L6 0z" fill="var(--ax-stone)"/><circle cy="-212" r="17" fill="var(--ax-wd)"/><path d="M0-229a17 17 0 0 0 0 34C-9-203-9-221 0-229z" fill="#3b1a3f26"/><path d="M-17-212h34" stroke="var(--ax-lit)" stroke-width="3"/><path d="M0-229v-62" stroke="var(--ax-roof)" stroke-width="2.5"/></g>${house(X - 340, 104, 128, 'var(--ax-wb)', 'var(--ax-stone2)', { n: 3, flat: true })}<g transform="translate(${X + 76} 0)"><rect y="-6" width="196" height="6" fill="var(--ax-stone2)"/>${[0, 1, 2, 3, 4, 5].map(i => `<rect x="${6 + i * 34.6}" y="-86" width="11" height="80" fill="var(--ax-stone)"/><rect x="${6 + i * 34.6}" y="-86" width="4" height="80" fill="#3b1a3f30"/>`).join('')}<path d="M-4-86h204v-10h-6v-14H2v14h-6z" fill="var(--ax-stone)"/><path d="M-4-86h204v-4H-4z" fill="#3b1a3f30"/><path d="M52-110h92v-13H52z" fill="var(--ax-stone)"/><path d="M74-123c2-14 6-16 9-8c3-10 8-10 10-1c3-10 8-10 10-1c3-9 8-8 10 10zM116-123v-14l-5-3h8l5-8l2 25z" fill="var(--ax-in)"/></g>${tree(X - 130, 0.95)}${tree(X + 40, 0.7)}`,
  istanbul: `<path d="M${X - 60} 0C${X + 20}-34 ${X + 120}-46 ${X + 230}-46S${X + 430}-26 ${X + 520} 0Z" fill="var(--ax-h2)"/>${street(X - 430, X - 130)}${street(X - 60, X + 470, -8)}<g transform="translate(${X - 262} 0)"><rect x="-26" y="-132" width="52" height="132" fill="var(--ax-stone)"/><rect x="-26" y="-132" width="16" height="132" fill="#3b1a3f30"/><path d="M-31-132h62v-7h-62z" fill="var(--ax-stone2)"/><rect x="-22" y="-160" width="44" height="21" fill="var(--ax-stone)"/>${[-17, -4, 9].map(x => `<path d="M${x}-142v-9a4 4 0 0 1 8 0v9z" fill="var(--ax-lit)"/>`).join('')}<path d="M-26-160L0-208L26-160z" fill="var(--ax-roof2)"/><path d="M-26-160L0-208L-8-160z" fill="#3b1a3f38"/>${win(-6, -104)}${win(-6, -66)}</g><g transform="translate(${X + 212}-28)"><rect x="-86" y="-56" width="172" height="58" fill="var(--ax-wa)"/><rect x="-86" y="-56" width="50" height="58" fill="#3b1a3f1c"/><path d="M-84-56a24 20 0 0 1 48 0zM36-56a24 20 0 0 1 48 0z" fill="var(--ax-stone2)"/><path d="M-52-56v-14H52v14z" fill="var(--ax-wa)"/><path d="M-50-70a50 46 0 0 1 100 0z" fill="var(--ax-stone2)"/><path d="M-50-70a50 46 0 0 1 50-46C-20-106-28-90-28-70z" fill="#3b1a3f30"/><path d="M0-116v-11" stroke="var(--ax-path)" stroke-width="2"/>${[-60, -36, -12, 12, 36, 54].map(x => `<path d="M${x - 4}-14v-18a5 5 0 0 1 10 0v18z" fill="var(${x % 24 ? '--ax-win' : '--ax-lit'})"/>`).join('')}${[-108, -84, 80, 104].map(x => `<path d="M${x - 3.5} 2v-142h7v142z" fill="var(--ax-wa)"/><path d="M${x - 3.5} 2v-142h2.500v142z" fill="#3b1a3f30"/><path d="M${x - 6}-88h12v-4h-12zM${x - 6}-140h12v-4h-12zM${x - 4}-144L${x}-176L${x + 4}-144z" fill="var(--ax-stone2)"/>`).join('')}</g>${poplar(X - 110, 0.8)}${tree(X + 390, 0.8)}`,
  london: `${street(X - 430, X + 440)}${house(X - 344, 60, 124, 'var(--ax-wc)', 'var(--ax-stone2)', { n: 2, flat: true })}${house(X - 282, 60, 124, 'var(--ax-wb)', 'var(--ax-stone2)', { n: 2, flat: true })}${house(X - 220, 60, 124, 'var(--ax-wc)', 'var(--ax-stone2)', { n: 2, flat: true })}<g transform="translate(${X + 112} 0)"><rect x="-17" y="-190" width="34" height="190" fill="var(--ax-wb)"/><rect x="-17" y="-190" width="11" height="190" fill="#3b1a3f30"/>${[-9, -1, 7].map(x => `<path d="M${x}-150V-8" stroke="#3b1a3f33" stroke-width="2"/>`).join('')}<rect x="-20" y="-194" width="40" height="36" fill="var(--ax-wa)"/><circle cy="-176" r="13" fill="#fbf6e8"/><circle cy="-176" r="13" fill="none" stroke="var(--ax-roof2)" stroke-width="2"/><path d="M0-176V-185M0-176L6-172" stroke="#3b1a3f" stroke-width="1.800"/><path d="M-20-194L-12-218H12L20-194zM-9-218v-10H9v10zM-11-228L0-264L11-228z" fill="var(--ax-stone2)"/></g><g transform="translate(${X + 138} 0)"><rect y="-70" width="236" height="70" fill="var(--ax-wb)"/>${[...Array(13)].map((_, i) => `<path d="M${6 + i * 18}-10v-36a5 7 0 0 1 10 0v36z" fill="var(${i % 3 ? '--ax-win' : '--ax-lit'})"/><path d="M${2 + i * 18}-70v-9l2.500-8l2.500 8v9z" fill="var(--ax-stone2)"/>`).join('')}<rect y="-70" width="236" height="5" fill="#3b1a3f26"/></g>${tree(X - 128, 0.95)}${tree(X + 36, 0.8)}`,
  village: `${house(X - 300, 84, 104, 'var(--ax-wa)', 'var(--ax-roof)')}${house(X - 204, 72, 84, 'var(--ax-wc)', 'var(--ax-roof2)')}${house(X + 86, 92, 118, 'var(--ax-wb)', 'var(--ax-roof)')}${house(X + 190, 78, 92, 'var(--ax-wa)', 'var(--ax-roof2)')}${tree(X - 120, 0.95)}${poplar(X + 290, 1)}${tree(X + 330, 0.8)}`,
};
export type Town = keyof typeof TOWNS;

const snow = ([px, py]: number[]) =>
  `<path d="M${px} ${py}C${px + 8} ${py + 2} ${px + 24} ${py + 26} ${px + 40} ${py + 50}l-18-7l-14 14l-16-13l-16 10C${px - 18} ${py + 28} ${px - 8} ${py + 2} ${px} ${py}Z" fill="var(--ax-snow)"/>`;
/** More of the same skyline on both sides, so a very wide window never shows where the world ends. */
const ridge = (from: number, to: number, high: number, low: number) => {
  let path = '';
  for (let x = from, i = 0; x <= to; x += 300, i++) {
    const y = i % 2 ? -low - (i % 3) * 10 : -high + (i % 3) * 14;
    path += `S${x - 110} ${y} ${x} ${y}`;
  }
  return path;
};

export const MOUNTAINS = `<path d="M-3300 60V-150${ridge(-3000, -1200, 280, 140)}S-1000-40-900-90C-700-190-620-130-540-170S-380-280-330-270S-200-120-120-150S60-300 120-290S250-140 330-170S480-262 540-252S680-130 760-160S920-296 980-284S1130-130 1210-160S1400-270 1460-260S1640-120 1800-170${ridge(2120, 5720, 280, 140)}V60Z" fill="var(--ax-m1)"/>${[
  [-340, -272],
  [112, -291],
  [530, -253],
  [968, -286],
  [1450, -261],
  [2115, -282],
  [2715, -254],
  [3315, -268],
]
  .map(snow)
  .join(
    '',
  )}<path d="M-3300 60V-100${ridge(-3000, -1200, 80, 150)}S-1000-24-900-60C-640-150-500-60-330-90S-40-190 90-150S330-60 470-90S760-180 900-140S1230-50 1380-100S1640-150 1800-90${ridge(2120, 5720, 80, 150)}V60Z" fill="var(--ax-m2)" opacity=".75"/>`;
export const HILLS = `<path d="M-3300 90V-40${ridge(-3000, -1200, 80, 30)}S-1000-5-900-40C-700-110-520-20-330-60S20-110 210-60S560-10 740-56S1100-112 1300-60S1700-20 2100-70${ridge(2700, 5720, 30, 90)}V90Z" fill="var(--ax-h1)"/>${[-420, -380, -60, -20, 24, 390, 424, 830, 866, 905, 1240, 1500].map((x, i) => (i % 3 ? poplar : tree)(x, 0.5, -46 + Math.sin(x) * 8)).join('')}<path d="M-3300 90V-20${ridge(-3000, -1200, 50, 10)}S-1000 7-900-10C-600-60-420 10-200-22S240-66 420-20S800-54 1000-24S1500-60 2100-16${ridge(3000, 5720, 50, 10)}V90Z" fill="var(--ax-h2)"/>`;
export const GROUND = `<path d="M-4000 400V-2H-900C-500-16-100 6 380 0C400 0 404 14 412 18H556C566 14 570 0 590 0C900-14 1200 8 2500-4H6000V400Z" fill="var(--ax-g1)"/>
<path d="M398 8C410 40 330 70 300 120L250 400H700L640 130C590 80 560 50 574 8Z" fill="var(--ax-w1)"/><g stroke="var(--ax-w2)" stroke-width="5" stroke-linecap="round"><path class="rip" d="M430 26h44"/><path class="rip" style="animation-delay:-2s" d="M490 44h52"/><path class="rip" style="animation-delay:-1s" d="M390 66h60"/><path class="rip" style="animation-delay:-3s" d="M500 86h66"/></g>
<path d="M-4000 26H-900C-500 14 0 34 330 24V38C0 48-500 30-900 42H-4000Z" fill="var(--ax-path)"/><path d="M620 24C900 16 1300 34 2500 20H6000V36H2500C1300 50 900 32 620 38Z" fill="var(--ax-path)"/>
${poplar(-250, 1.1)}${tree(-190, 1)}${tree(-560, 1.1)}${poplar(-500, 1)}${poplar(-440, 1.2)}
${house(-120, 88, 122, 'var(--ax-wc)', 'var(--ax-roof2)')}${house(-20, 150, 150, 'var(--ax-wa)', 'var(--ax-roof)', { n: 3, r: 52 })}
<rect x="92" y="-206" width="16" height="34" fill="var(--ax-roof2)"/>${[0, 1, 2].map(i => `<circle class="smk" style="animation-delay:${-i * 1.7}s" cx="100" cy="-212" r="8" fill="var(--ax-cloud)"/>`).join('')}
<path d="M-8-98h126v5H-8z" fill="var(--ax-roof2)"/>${[4, 40, 76].map(x => `<g transform="translate(${x + 14}-98)"><path d="M-12 0h24l-3-9h-18z" fill="var(--ax-roof)"/><circle cx="-7" cy="-13" r="5" fill="#ff8fa0"/><circle cx="1" cy="-16" r="5" fill="var(--ax-sun)"/><circle cx="8" cy="-12" r="5" fill="#ff8fa0"/></g>`).join('')}
<g stroke="#8d5a44" stroke-width="4" stroke-linecap="round"><path d="M312 0v-26M352 0v-26M306-18h70"/></g>
${tree(330, 0.7)}${tree(1010, 1.05)}${poplar(1066, 1.1)}${poplar(1104, 0.9)}${tree(1160, 0.8)}${tree(1960, 1)}${poplar(2010, 1.1)}${tree(2090, 0.9)}${[2620, 3240, 3900, 4600].map(x => tree(x, 1) + poplar(x + 60, 1.1) + poplar(x + 340, 0.9)).join('')}`;
export const BUSHES = [-420, -300, 40, 330, 700, 980, 1240, 1500, 1800, 2100, 2400, 2700, 3000, 3300, 3600, 3900, 4200]
  .map(
    (x, i) =>
      `<g transform="translate(${x} 78)"><path d="M-46 0C-50-26-26-34-14-24C-6-46 22-42 22-22C40-30 54-12 48 0Z" fill="var(--ax-tree2)"/>${i % 2 ? '<circle cx="-18" cy="-14" r="5" fill="#ff8fa0"/><circle cx="8" cy="-24" r="5" fill="#ffc84e"/><circle cx="30" cy="-11" r="5" fill="#ff8fa0"/>' : ''}</g>`,
  )
  .join('');
export const swallow = (letter = false) =>
  `<g class="wing b"><path d="M54 42C46 24 30 8 8 4C16 20 26 40 46 48Z" fill="#4456a0"/></g><path d="M30 50L2 58L20 56L4 72L36 58Z" fill="#27305f"/><path d="M26 52C42 34 66 32 80 38C88 38 92 42 98 45C90 47 88 48 85 51C74 62 44 64 26 52Z" fill="#2f3a75"/><path d="M34 55C48 52 66 54 82 52C70 62 48 62 34 55Z" fill="#fff6ea"/><path d="M76 44C84 42 90 44 91 46C87 48 86 50 82 53C77 52 74 48 76 44Z" fill="#e0603f"/><circle cx="82" cy="42.5" r="2" fill="#fff"/><circle cx="82.5" cy="42.5" r="1.1" fill="#1a1433"/>${letter ? `<g class="sway" style="transform-origin:50% 0"><path d="M60 58L64 68" stroke="#3b1a3f" stroke-width="1.5"/><g transform="rotate(5 64 78)"><rect x="46" y="67" width="38" height="25" rx="4" fill="#fffaf2"/><path d="M47 69l18 13l18-13" fill="none" stroke="#d9c4b4" stroke-width="2"/><circle cx="65" cy="82" r="5" fill="#cf2946"/></g></g>` : ''}<g class="wing"><path d="M60 42C54 22 42 6 22-6C26 14 34 40 50 50Z" fill="#27305f"/></g>`;
