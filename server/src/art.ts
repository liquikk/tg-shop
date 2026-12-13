// Иллюстрации товаров для демо-магазина (SVG). В настоящем магазине вместо них загружаются фото.

export type ArtKind = 'sweater' | 'cardigan' | 'beanie' | 'scarf' | 'mittens' | 'socks' | 'shirt' | 'dress' | 'tote' | 'blanket' | 'apron';

function shade(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(amount < 0 ? v * (1 + amount) : v + (255 - v) * amount)));
  const r = ch((n >> 16) & 255), g = ch((n >> 8) & 255), b = ch(n & 255);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

const SWEATER = 'M340 260 Q400 305 460 260 L560 290 Q640 320 668 420 L702 632 L615 662 L580 455 L580 800 L220 800 L220 455 L185 662 L98 632 L132 420 Q160 320 240 290 Z';

function knit(id: string, color: string) {
  return `<pattern id="${id}" width="26" height="22" patternUnits="userSpaceOnUse">
    <path d="M3 3 L13 17 L23 3" fill="none" stroke="${shade(color, -0.18)}" stroke-width="3.2" stroke-linecap="round" opacity=".55"/></pattern>`;
}
function linen(id: string, color: string) {
  return `<pattern id="${id}" width="8" height="8" patternUnits="userSpaceOnUse">
    <path d="M0 4 H8 M4 0 V8" stroke="${shade(color, -0.12)}" stroke-width="1" opacity=".5"/></pattern>`;
}

function shapes(kind: ArtKind, c: string, accent: string): { defs: string; body: string } {
  const dark = shade(c, -0.22);
  const darker = shade(c, -0.35);
  const fillTex = (d: string, tex: string, extra = '') => `<path d="${d}" fill="${c}" ${extra}/><path d="${d}" fill="url(#${tex})" ${extra}/>`;
  switch (kind) {
    case 'sweater':
    case 'cardigan': {
      const parts = [
        fillTex(SWEATER, 'k'),
        `<rect x="220" y="758" width="360" height="46" rx="8" fill="${dark}"/>`,
        `<path d="M220 768 V800 M580 768 V800" stroke="${darker}" stroke-width="2"/>`,
        `<path d="M615 662 L702 632 L708 668 L622 698 Z M185 662 L98 632 L92 668 L178 698 Z" fill="${dark}"/>`,
        `<path d="M340 260 Q400 305 460 260" fill="none" stroke="${dark}" stroke-width="22" stroke-linecap="round"/>`,
      ];
      if (kind === 'cardigan') {
        parts.push(`<path d="M400 296 L400 804" stroke="${darker}" stroke-width="6"/>`);
        for (let y = 360; y < 760; y += 90) parts.push(`<circle cx="418" cy="${y}" r="11" fill="${accent}" stroke="${darker}" stroke-width="3"/>`);
        parts.push(`<rect x="270" y="560" width="90" height="80" rx="10" fill="${dark}" opacity=".55"/><rect x="440" y="560" width="90" height="80" rx="10" fill="${dark}" opacity=".55"/>`);
      } else {
        parts.push(`<path d="M250 470 H550 M250 500 H550" stroke="${accent}" stroke-width="12" opacity=".85"/>`);
      }
      return { defs: knit('k', c), body: parts.join('') };
    }
    case 'beanie':
      return {
        defs: knit('k', c),
        body: [
          fillTex('M232 610 Q226 330 400 318 Q574 330 568 610 Z', 'k'),
          `<rect x="208" y="560" width="384" height="150" rx="34" fill="${dark}"/>`,
          ...Array.from({ length: 15 }, (_, i) => `<path d="M${232 + i * 24} 572 V698" stroke="${darker}" stroke-width="4" opacity=".5"/>`),
          `<path d="M300 420 L330 380 L360 420 L390 380 L420 420 L450 380 L480 420 L510 380" fill="none" stroke="${accent}" stroke-width="10" stroke-linejoin="round"/>`,
          `<circle cx="400" cy="290" r="72" fill="${accent}"/>`,
          ...Array.from({ length: 18 }, (_, i) => {
            const a = (i / 18) * Math.PI * 2;
            return `<path d="M${400 + Math.cos(a) * 50} ${290 + Math.sin(a) * 50} L${400 + Math.cos(a) * 84} ${290 + Math.sin(a) * 84}" stroke="${shade(accent, -0.2)}" stroke-width="7" stroke-linecap="round"/>`;
          }),
        ].join(''),
      };
    case 'scarf': {
      const stripes = (x: number, y0: number, y1: number) =>
        Array.from({ length: Math.floor((y1 - y0) / 110) }, (_, i) => `<rect x="${x}" y="${y0 + 40 + i * 110}" width="150" height="26" fill="${accent}" opacity=".9"/>`).join('');
      const fringe = (x: number, y: number) => Array.from({ length: 8 }, (_, i) => `<path d="M${x + 10 + i * 18} ${y} v54" stroke="${dark}" stroke-width="7" stroke-linecap="round"/>`).join('');
      return {
        defs: knit('k', c),
        body: [
          `<g transform="rotate(-6 400 500)">`, fillTex('M285 170 h150 v600 h-150 z', 'k'), stripes(285, 170, 770), fringe(285, 772), `</g>`,
          `<g transform="rotate(7 400 500)">`, fillTex('M395 230 h150 v520 h-150 z', 'k', `stroke="${dark}" stroke-width="3"`), stripes(395, 230, 750), fringe(395, 752), `</g>`,
          `<path d="M270 190 Q400 120 560 210 L560 290 Q400 210 270 270 Z" fill="${dark}"/>`,
        ].join(''),
      };
    }
    case 'mittens': {
      const m = `<path d="M-90 -40 Q-100 -240 10 -250 Q115 -250 100 -60 L100 120 L-90 120 Z" fill="${c}"/>
        <path d="M-90 -40 Q-100 -240 10 -250 Q115 -250 100 -60 L100 120 L-90 120 Z" fill="url(#k)"/>
        <path d="M-88 -10 Q-175 -30 -158 -120 Q-140 -170 -92 -112 Z" fill="${c}"/><path d="M-88 -10 Q-175 -30 -158 -120 Q-140 -170 -92 -112 Z" fill="url(#k)"/>
        <rect x="-102" y="104" width="214" height="96" rx="18" fill="${dark}"/>
        <path d="M-40 -120 l25 -30 l25 30 l25 -30 l25 30" fill="none" stroke="${accent}" stroke-width="9" stroke-linejoin="round"/>
        <circle cx="5" cy="-40" r="14" fill="${accent}"/>`;
      return {
        defs: knit('k', c),
        body: `<g transform="translate(300 560) rotate(-10)">${m}</g><g transform="translate(520 580) rotate(10) scale(-1 1)">${m}</g>`,
      };
    }
    case 'socks': {
      const s = `<path d="M-62 -250 L62 -250 L62 60 Q62 128 132 148 L196 168 Q254 190 234 250 Q218 292 160 286 L0 272 Q-72 262 -66 180 Z" fill="${c}"/>
        <path d="M-62 -250 L62 -250 L62 60 Q62 128 132 148 L196 168 Q254 190 234 250 Q218 292 160 286 L0 272 Q-72 262 -66 180 Z" fill="url(#k)"/>
        <rect x="-70" y="-262" width="140" height="86" rx="12" fill="${dark}"/>
        <path d="M-66 180 Q-72 262 0 272 L30 274 Q-10 220 -64 170 Z" fill="${accent}"/>
        <path d="M196 168 Q254 190 234 250 Q218 292 160 286 Q190 230 196 168 Z" fill="${accent}"/>
        <path d="M-62 -110 H62 M-62 -80 H62" stroke="${accent}" stroke-width="10"/>`;
      return { defs: knit('k', c), body: `<g transform="translate(290 500) rotate(-4)">${s}</g><g transform="translate(430 540) rotate(6)">${s}</g>` };
    }
    case 'shirt':
      return {
        defs: linen('l', c),
        body: [
          fillTex('M330 232 L400 272 L470 232 L580 272 L700 452 L638 492 L580 402 L580 802 L220 802 L220 402 L162 492 L100 452 L220 272 Z', 'l', `stroke="${dark}" stroke-width="3"`),
          `<path d="M330 232 L400 300 L362 336 Z M470 232 L400 300 L438 336 Z" fill="${shade(c, 0.12)}" stroke="${dark}" stroke-width="3"/>`,
          `<path d="M400 300 V802" stroke="${dark}" stroke-width="4"/>`,
          ...[360, 450, 540, 630, 720].map((y) => `<circle cx="412" cy="${y}" r="8" fill="${shade(c, 0.4)}" stroke="${dark}" stroke-width="2.5"/>`),
          `<path d="M460 380 h70 v70 h-70 z" fill="none" stroke="${dark}" stroke-width="3"/>`,
          `<path d="M638 492 L700 452 L712 470 L650 512 Z M162 492 L100 452 L88 470 L150 512 Z" fill="${dark}"/>`,
        ].join(''),
      };
    case 'dress':
      return {
        defs: linen('l', c),
        body: [
          fillTex('M338 222 L462 222 L484 330 Q542 356 562 420 L646 806 Q400 846 154 806 L238 420 Q258 356 316 330 Z', 'l', `stroke="${dark}" stroke-width="3"`),
          `<path d="M338 222 Q400 290 462 222" fill="none" stroke="${dark}" stroke-width="6"/>`,
          `<path d="M244 420 Q400 452 556 420" fill="none" stroke="${accent}" stroke-width="16" stroke-linecap="round"/>`,
          `<path d="M330 470 L300 800 M400 470 V820 M470 470 L500 800" stroke="${dark}" stroke-width="2.5" opacity=".6"/>`,
        ].join(''),
      };
    case 'tote':
      return {
        defs: linen('l', c),
        body: [
          `<path d="M300 390 Q300 210 400 210 Q500 210 500 390" fill="none" stroke="${dark}" stroke-width="26" stroke-linecap="round"/>`,
          fillTex('M232 362 H568 L586 790 Q400 806 214 790 Z', 'l', `stroke="${dark}" stroke-width="3"`),
          `<path d="M400 690 Q398 560 400 470" stroke="${shade(accent, -0.2)}" stroke-width="6" fill="none"/>`,
          ...[[470, -1], [520, 1], [570, -1], [620, 1]].map(([y, s]) => `<path d="M400 ${y} q${s * 60} -40 ${s * 80} 10 q${s * -40} 30 ${s * -80} -10 z" fill="${accent}"/>`),
          `<circle cx="400" cy="455" r="16" fill="${shade(accent, 0.3)}"/>`,
        ].join(''),
      };
    case 'blanket': {
      const check = `<pattern id="ch" width="60" height="60" patternUnits="userSpaceOnUse"><rect width="60" height="60" fill="${c}"/>
        <rect width="30" height="60" fill="${dark}" opacity=".35"/><rect width="60" height="30" fill="${dark}" opacity=".35"/></pattern>`;
      const fold = (x: number, y: number, w: number, h: number) =>
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="34" fill="url(#ch)" stroke="${darker}" stroke-width="3"/>` +
        Array.from({ length: Math.floor(h / 16) }, (_, i) => `<path d="M${x + w - 6} ${y + 14 + i * 16} h36" stroke="${dark}" stroke-width="5" stroke-linecap="round"/>`).join('');
      return { defs: check, body: fold(190, 600, 400, 140) + fold(205, 470, 380, 135) + fold(222, 345, 356, 130) };
    }
    case 'apron':
      return {
        defs: linen('l', c),
        body: [
          `<path d="M322 262 Q400 120 478 262" fill="none" stroke="${dark}" stroke-width="14"/>`,
          fillTex('M322 258 L478 258 L496 420 L590 440 L562 820 Q400 842 238 820 L210 440 L304 420 Z', 'l', `stroke="${dark}" stroke-width="3"`),
          `<path d="M210 440 L120 470 M590 440 L680 470" stroke="${dark}" stroke-width="12" stroke-linecap="round"/>`,
          `<rect x="300" y="560" width="200" height="130" rx="14" fill="${shade(c, -0.08)}" stroke="${dark}" stroke-width="3" stroke-dasharray="10 8"/>`,
          `<path d="M400 560 V690" stroke="${dark}" stroke-width="3" stroke-dasharray="10 8"/>`,
        ].join(''),
      };
  }
}

export function artSvg(kind: ArtKind, color: string, bg: string, accent: string): string {
  const { defs, body } = shapes(kind, color, accent);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 1000" width="800" height="1000">
<defs>${defs}
<radialGradient id="bg" cx="50%" cy="38%" r="75%"><stop offset="0" stop-color="${shade(bg, 0.35)}"/><stop offset="1" stop-color="${bg}"/></radialGradient></defs>
<rect width="800" height="1000" fill="url(#bg)"/>
<ellipse cx="400" cy="870" rx="270" ry="34" fill="${shade(bg, -0.25)}" opacity=".45"/>
${body}
</svg>`;
}
