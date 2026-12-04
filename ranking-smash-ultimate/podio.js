/* Podio de la portada. Recibe el corte activo proyectado por app.js. */
(function () {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = n => Number(n).toLocaleString('en-US');
  const STEP = { 1: '1.<sup>er</sup> lugar', 2: '2.º lugar', 3: '3.<sup>er</sup> lugar' };
  const TIER = { 1: '#FFD23F', 2: '#C9CED8', 3: '#E0915A' };
  const STAR = 'M10 0L12 8L20 10L12 12L10 20L8 12L0 10L8 8Z';
  const CROWN = '<svg class="pd-crown" viewBox="0 0 80 56" aria-hidden="true"><path d="M6 48 2 12l20 16L40 2l18 26 20-16-4 36Z" fill="#FFD23F" stroke="#0B0F1A" stroke-width="3" stroke-linejoin="round"/><rect x="6" y="44" width="68" height="10" fill="#FFD23F" stroke="#0B0F1A" stroke-width="3"/><circle cx="40" cy="30" r="5" fill="#49A6E9" stroke="#0B0F1A" stroke-width="2"/></svg>';
  const sparks = () => [['left:18%;top:62%', '0s', '#F4F1EA'], ['left:44%;top:22%', '.9s', '#FFD23F'], ['left:8%;top:30%', '1.7s', '#F4F1EA']]
    .map(s => '<svg class="pd-spark" style="' + s[0] + ';animation-delay:' + s[1] + '" viewBox="0 0 20 20" aria-hidden="true"><path d="' + STAR + '" fill="' + s[2] + '"/></svg>').join('');
  const medal = n => '<svg class="pd-medal" viewBox="0 0 80 140" aria-hidden="true"><path d="M14 0h16l18 62h-14zM50 0h16L46 66l-8-8z" fill="' + TIER[n] + '" stroke="#0B0F1A" stroke-width="3"/><circle cx="40" cy="96" r="30" fill="' + TIER[n] + '" stroke="#0B0F1A" stroke-width="4"/><circle cx="40" cy="96" r="21" fill="none" stroke="#0B0F1A" stroke-opacity=".35" stroke-width="2" stroke-dasharray="3 4"/><text x="40" y="108" text-anchor="middle" font-family="Big Shoulders Display,Impact,sans-serif" font-weight="900" font-size="34" fill="#0B0F1A">' + n + '</text></svg>';

  function movement(player) {
    const {delta} = player;
    const status = delta > 0 ? ' pd-chip--up' : delta < 0 ? ' pd-chip--down' : '';
    const symbol = delta > 0 ? '▲ ' : delta < 0 ? '▼ ' : delta === 0 ? '= ' : '';
    const label = delta === null ? 'Sin comparación previa' : player.movement;
    return `<span class="pd-chip${status}">${symbol}${esc(label)}</span>`;
  }

  function gap(player, top) {
    const rank = player.rank;
    const other = top.find(entry => entry.rank === (rank === 1 ? 2 : rank - 1));
    if (!other) return '';
    const points = fmt(rank === 1 ? player.points - other.points : other.points - player.points);
    return rank === 1
      ? `<div class="pd-gap"><i aria-hidden="true">◆</i><div><strong>+${points} pts</strong> <span>de ventaja sobre el #2</span></div></div>`
      : `<div class="pd-gap"><i aria-hidden="true">▲</i><div><strong>A ${points} pts</strong> <span>del #${rank - 1}</span></div></div>`;
  }

  function card(player, top, local) {
    const {rank, tag, id, portrait, mainIcon, mainName, tournaments} = player;
    const points = fmt(player.points);
    const badge = rank === 1 ? (local ? 'Líder del 502' : 'Líder internacional') : 'Podio';
    const portraitClass = portrait?.startsWith('./') ? ' pd-portrait--tight' : '';
    return `<li class="pd-card pd-p${rank}">
      <div class="pd-art" aria-hidden="true"><div class="pd-stripes"></div><span class="pd-num">${rank}</span>
        ${portrait ? `<img class="pd-portrait${portraitClass}" src="${esc(portrait)}" alt="" decoding="async">` : '<span class="pd-q">?</span>'}
        <div class="pd-shine"></div>${rank === 1 ? CROWN + sparks() : ''}</div>
      <div class="pd-info">${medal(rank)}
        <span class="pd-badge"><span>#${rank} · ${badge}</span></span>
        <h4 class="pd-tag"><button type="button" data-player-id="${esc(id)}" aria-label="Puesto ${rank}: ${esc(tag)}, ${points} puntos">${esc(tag)}</button></h4>
        <div class="pd-line"><span class="pd-main">
          ${mainIcon ? `<img src="${esc(mainIcon)}" alt="" width="24" height="24" loading="lazy">` : ''}
          ${mainName ? `Main: ${esc(mainName)}` : 'Main sin registro'}</span>
          <span class="pd-pts"><b>${points}</b><small>PTS</small></span></div>
        <div class="pd-chips">${movement(player)}<span class="pd-chip pd-chip--plain pd-hide-sm">${tournaments} ${tournaments === 1 ? 'torneo' : 'torneos'}</span></div>
        ${gap(player, top)}</div>
      <div class="pd-step" aria-hidden="true"><span>${STEP[rank]}</span></div></li>`;
  }

  function empty(rank, agendaUrl) {
    return `<li class="pd-card pd-p${rank} pd-empty">
      <div class="pd-art" aria-hidden="true"><span class="pd-num">${rank}</span><span class="pd-q">?</span></div>
      <div class="pd-info"><span class="pd-badge">Puesto #${rank} libre</span><h4 class="pd-tag">¿Serás tú?</h4>
        <p>Para clasificar, juega al menos 2 torneos que cuenten y 4 sets válidos en total.</p>
        <a class="pd-link" href="${esc(agendaUrl)}">Ver próximos torneos →</a></div>
      <div class="pd-step" aria-hidden="true"><span>${STEP[rank]}</span></div></li>`;
  }

  function chaseRow(player, third, isMe = false) {
    const distance = `a ${fmt(third.points - player.points)} pts del #3`;
    return `<button type="button" class="pd-row2${isMe ? ' pd-me' : ''}" data-player-id="${esc(player.id)}">
      <span class="pd-n">#${player.rank}</span><span class="pd-who"><strong>${isMe ? 'Tú · ' : ''}${esc(player.tag)}</strong>
      <span>${fmt(player.points)} pts${isMe ? ` · ${distance}` : ''}</span></span>
      <span class="pd-to">${isMe ? 'Ver mi perfil →' : distance}</span></button>`;
  }

  function render(root, data) {
    const third = data.top.find(player => player.rank === 3);
    const cards = [1, 2, 3].map(rank => {
      const player = data.top.find(entry => entry.rank === rank);
      return player ? card(player, data.top, data.local) : empty(rank, data.agendaUrl);
    });
    const chasers = third && data.chasers.length
      ? `<ul class="pd-chase-list">${data.chasers.map(player => `<li>${chaseRow(player, third)}</li>`).join('')}</ul>` : '';
    const me = data.me && third ? chaseRow(data.me, third, true) : '';
    const next = data.nextTournament;
    const nextLink = next
      ? `<a href="${esc(next.url)}">${next.candidate ? 'Próximo torneo que puede contar' : 'Próximo torneo'}: ${esc(next.label)} →</a>` : '';
    root.setAttribute('aria-labelledby', 'pd-title');
    root.innerHTML = `<div class="pd-wrap"><div class="pd-head"><div>
      <span class="pd-kicker">${data.season ? `Temporada ${esc(data.season)} · ` : ''}${esc(data.scopeLabel)}</span>
      <h3 class="pd-title" id="pd-title">El podio <span>${data.local ? 'del 502' : 'internacional'}</span></h3></div>
      ${data.cutLabel ? `<span class="pd-cut">Corte del ${esc(data.cutLabel)}</span>` : ''}</div>
      <ol class="pd-row" role="list">${cards.join('')}</ol>
      <section class="pd-chase" aria-labelledby="pd-chase-title"><h4 id="pd-chase-title">La pelea por el podio</h4>
        ${chasers}${me}<div class="pd-links">${nextLink}
        <a class="pd-muted" href="${esc(data.methodologyUrl)}">Cómo se ganan puntos ↗</a></div></section></div>`;
    root.querySelectorAll('.pd-portrait').forEach(image => image.addEventListener('error', () => {
      const fallback = document.createElement('span');
      fallback.className = 'pd-q';
      fallback.textContent = '?';
      image.replaceWith(fallback);
    }, {once:true}));
  }
  window.RSBPodio = {render};
})();
