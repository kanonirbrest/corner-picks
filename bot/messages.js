export const esc = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const signed = (n) => `${n > 0 ? '+' : ''}${n.toFixed(2)}`;
const percent = (n) => (n === null ? '—' : `${(n * 100).toFixed(1)}%`);
const team = (p) => (p.side === 'home' ? p.home : p.away);
const STATUS = { pending: '⏳ ждём', won: '✅ зашло', lost: '❌ не зашло', void: '↩️ возврат', review: '❓ проверить' };

const head = (b) => `<b>${esc(b.home)} ${b.score} ${esc(b.away)}</b>\n${esc(b.league)}, ${b.minute}′\nФаворит: ${esc(team(b))}, до матча ${b.favoriteOdd.toFixed(2)}`;
const bet = (p) => `${esc(team(p))}: угловых больше ${p.line}`;

export function pickCard(p) {
  return [
    head(p), '',
    `<b>${bet(p)}</b>`,
    `<b>${p.rating}%</b> наша оценка прохода`,
    p.verdict === 'bet' ? `🟢 Ставить: ${p.stake}` : `⚪️ Пропустить: ${esc(p.details.reasons.join(', '))}`,
    `${p.priceFrom === 'manual' ? 'Кэф букмекера' : 'Цена рынка'} ${p.odd.toFixed(2)}, это ${(100 / p.odd).toFixed(0)}%. Edge ${signed(p.edge * 100)}%`,
  ].join('\n');
}

export function priceCard(c) {
  return [
    head(c.base), `Угловых у фаворита сейчас: ${c.corners ?? 'нет данных'}`, '',
    `<b>${c.rating}%</b> наша оценка прохода`,
    'Цены на рынке нет. <b>Ответьте на это сообщение</b> линией и кэфом букмекера, например: <code>5.5 1.75</code>',
  ].join('\n');
}

export function resultLine(p) {
  const corners = p.corners === null ? '' : `, угловых ${p.corners}`;
  const profit = p.status === 'won' || p.status === 'lost' ? ` (${signed(p.profit)})` : '';
  return `${STATUS[p.status]}${profit} ${esc(p.home)} – ${esc(p.away)}\n${bet(p)} за ${p.odd.toFixed(2)}${corners}`;
}

export function statsText(groups) {
  return groups.map(([name, s]) => [
    `<b>${name}</b>: ${s.total}`,
    `зашло ${s.won}, не зашло ${s.lost}, возврат ${s.void}, ждём ${s.pending}${s.review ? `, вручную ${s.review}` : ''}`,
    `заход ${percent(s.hitRate)}, средняя оценка ${s.rating === null ? '—' : `${s.rating.toFixed(0)}%`}`,
    `прибыль ${signed(s.profit)}, ROI ${percent(s.roi)}`,
  ].join('\n')).join('\n\n');
}
