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

  // Puestos por desbloquear: siluetas livianas (solo alfa) que cambian. Son un adorno, no una pista.
  const SILHOUETTES = ['mario', 'pikachu', 'ryu', 'sonic', 'mr_game_and_watch', 'donkey_kong', 'cloud', 'yoshi'];
  const silhouette = index => `url(/assets/siluetas/${SILHOUETTES[index % SILHOUETTES.length]}.webp)`;
  const calm = () => window.matchMedia?.('(prefers-reduced-motion:reduce)').matches === true;
  const mystery = index => `<span class="pd-mystery" data-silhouette="${index}" style="--sil:${silhouette(index)}" aria-hidden="true">
    <span class="pd-sil"><i></i></span><b class="pd-ask">?</b></span>`;
  const MYSTERY = { 1: ['¿Quién será?', 'La corona todavía no tiene dueño.', 0], 2: ['¿Serás tú?', 'Aquí cabe tu tag.', 3], 3: ['¿Y el tercero?', 'También está libre.', 5] };
  let swapper = null;

  // Un solo reloj para todas las siluetas. Se detiene cuando ya no queda ninguna en la página.
  function cycle() {
    if (swapper || calm() || !document.querySelector('.pd-mystery')) return;
    swapper = setInterval(() => {
      const items = document.querySelectorAll('.pd-mystery');
      if (!items.length) { clearInterval(swapper); swapper = null; return; }
      if (document.hidden) return;
      items.forEach(item => {
        const box = item.getBoundingClientRect();
        if (!box.height || box.bottom < 0 || box.top > innerHeight) return;
        const index = (Number(item.dataset.silhouette) + 1) % SILHOUETTES.length, image = new Image();
        image.onload = () => {
          item.dataset.silhouette = index;
          item.style.setProperty('--sil', silhouette(index));
          item.classList.remove('is-swapping');
          void item.offsetWidth;
          item.classList.add('is-swapping');
        };
        image.src = `/assets/siluetas/${SILHOUETTES[index]}.webp`;
      });
    }, 1900);
  }

  function lockedFace(rank) {
    const [question, line, start] = MYSTERY[rank];
    return `<div class="pd-art" aria-hidden="true"><div class="pd-stripes"></div><span class="pd-num">${rank}</span>${mystery(start)}<div class="pd-shine"></div></div>
      <div class="pd-info"><span class="pd-badge"><span>#${rank} · Bloqueado</span></span>
        <h4 class="pd-tag">${question}</h4>
        <div class="pd-line"><span class="pd-main">${line}</span><span class="pd-pts"><b aria-hidden="true">???</b><small>PTS</small></span></div></div>`;
  }

  // La carta cerrada va partida en dos mitades que se separan al desbloquear el puesto.
  function cover(rank) {
    const face = `${lockedFace(rank)}<div class="pd-step"><span>${STEP[rank]}</span></div>`;
    return `<div class="pd-cover" aria-hidden="true"><div class="pd-half">${face}</div><div class="pd-half pd-half--b">${face}</div><span class="pd-slash"></span></div>`;
  }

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

  function card(player, top, local, locked) {
    const {rank, tag, id, portrait, mainIcon, mainName, tournaments} = player;
    const points = fmt(player.points);
    const badge = rank === 1 ? (local ? 'Líder del 502' : 'Líder internacional') : 'Podio';
    const portraitClass = portrait?.startsWith('./') ? ' pd-portrait--tight' : '';
    return `<li class="pd-card pd-p${rank}${locked ? ' is-locked' : ''}">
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
      <div class="pd-step" aria-hidden="true"><span>${STEP[rank]}</span></div>${locked ? cover(rank) : ''}</li>`;
  }

  const empty = rank => `<li class="pd-card pd-p${rank} pd-wait">${lockedFace(rank)}
      <div class="pd-step" aria-hidden="true"><span>${STEP[rank]}</span></div></li>`;

  function howTo(data, nextLink, full = false) {
    return `<section class="pd-chase" aria-labelledby="pd-how-title"><h4 id="pd-how-title">${full ? 'Así se entra al ranking' : 'Así se desbloquea un puesto'}</h4>
      <p class="pd-how">Juega 2 torneos que cuenten y 4 sets válidos. El ranking se recalcula los domingos${full ? '' : ' y cada puesto se abre aquí en cuanto alguien clasifica'}.</p>
      <div class="pd-links">${nextLink || `<a href="${esc(data.agendaUrl)}">Ver próximos torneos →</a>`}
      <a class="pd-muted" href="${esc(data.methodologyUrl)}">Cómo se ganan puntos ↗</a></div></section>`;
  }

  function nextTournament(next) {
    return next
      ? `<a href="${esc(next.url)}">${next.candidate ? 'Próximo torneo que puede contar' : 'Próximo torneo'}: ${esc(next.label)} →</a>` : '';
  }

  function lastSeason(last) {
    if (!last?.top.length) return '';
    return `<section class="pd-chase pd-last" aria-labelledby="pd-last-title"><h4 id="pd-last-title">${last.final ? 'Así cerró' : 'Así va el cierre de'} ${esc(last.season)}</h4>
      <ul class="pd-chase-list">${last.top.map(player => `<li><a class="pd-row2 pd-t${player.rank}" href="${esc(last.url)}">
        <span class="pd-n">#${player.rank}</span>${player.mainIcon ? `<img src="${esc(player.mainIcon)}" alt="" width="32" height="32" loading="lazy">` : ''}
        <span class="pd-who"><strong>${esc(player.tag)}</strong><span>${fmt(player.points)} pts</span></span>
        <span class="pd-to">${player.rank === 1 ? '¿Repite?' : '¿Sube?'}</span></a></li>`).join('')}</ul>
      <div class="pd-links"><a href="${esc(last.url)}">Ver el ranking ${esc(last.season)} completo →</a></div></section>`;
  }

  // Antes del primer corte de la temporada: los tres puestos cerrados y el podio que los defiende.
  function renderWaiting(root, data) {
    root.setAttribute('aria-labelledby', 'pd-title');
    root.innerHTML = `<div class="pd-wrap"><div class="pd-head"><div>
      <span class="pd-kicker">Temporada ${esc(data.season)}</span>
      <h3 class="pd-title" id="pd-title">El podio <span>por desbloquear</span></h3></div>
      <span class="pd-cut">0 de 3 puestos abiertos</span></div>
      <ol class="pd-row" role="list">${[1, 2, 3].map(empty).join('')}</ol>
      ${howTo(data, nextTournament(data.nextTournament))}${lastSeason(data.last)}</div>`;
    cycle();
  }

  // Cada navegador ve abrirse un puesto una sola vez por temporada. El 0 es la portada.
  const seenKey = season => `smashgt.podio.${season}`;
  function seen(season) {
    try {
      const value = JSON.parse(localStorage.getItem(seenKey(season)) || '[]');
      return Array.isArray(value) ? value : [];
    } catch { return null; }
  }
  function remember(season, ranks) {
    try { localStorage.setItem(seenKey(season), JSON.stringify([...new Set([...(seen(season) || []), ...ranks])])); } catch { /* Sin almacenamiento no hay animación. */ }
  }
  const unlocking = {season: null, pending: [], running: false, observer: null};

  // Abre del tercero al primero. Sin almacenamiento o con movimiento reducido, el podio sale abierto.
  function pendingRanks(data) {
    if (!data.unlockSeason) { unlocking.pending = []; return []; }
    if (unlocking.running && unlocking.season === data.unlockSeason) return unlocking.pending;
    const known = seen(data.unlockSeason), filled = [3, 2, 1].filter(rank => data.top.some(player => player.rank === rank));
    unlocking.season = data.unlockSeason;
    unlocking.pending = known ? filled.filter(rank => !known.includes(rank)) : [];
    if (calm() && unlocking.pending.length) { remember(data.unlockSeason, unlocking.pending); unlocking.pending = []; }
    return unlocking.pending;
  }

  function confetti(target) {
    const colors = ['#FFD23F', '#49A6E9', '#F4F1EA', '#FF4D2E'];
    const layer = document.createElement('span');
    layer.className = 'pd-confetti';
    layer.setAttribute('aria-hidden', 'true');
    layer.innerHTML = Array.from({length: 22}, (_, i) => {
      const angle = (i / 22) * Math.PI * 2, reach = 110 + (i * 47) % 130;
      return `<i style="--x:${Math.round(Math.cos(angle) * reach * 1.5)}px;--y:${Math.round(Math.sin(angle) * reach - 60)}px;--r:${(i * 83) % 540}deg;background:${colors[i % 4]}"></i>`;
    }).join('');
    target.append(layer);
    setTimeout(() => layer.remove(), 1600);
  }

  function openRank(root, rank) {
    const place = root.querySelector(`.pd-p${rank}.is-locked`);
    if (place) place.classList.add('is-shaking');
    setTimeout(() => {
      unlocking.pending = unlocking.pending.filter(entry => entry !== rank);
      const current = root.querySelector(`.pd-p${rank}.is-locked`);
      if (!current) return;
      current.classList.remove('is-locked', 'is-shaking');
      current.classList.add('is-opening');
      if (rank === 1) confetti(current);
      setTimeout(() => { current.classList.replace('is-opening', 'is-open'); current.querySelector('.pd-cover')?.remove(); }, 1000);
    }, 560);
  }

  function unlock(root) {
    if (unlocking.running || !unlocking.pending.length) return;
    unlocking.running = true;
    unlocking.observer?.disconnect();
    const order = [...unlocking.pending];
    remember(unlocking.season, order);
    order.forEach((rank, index) => setTimeout(() => openRank(root, rank), 350 + index * 1150));
    setTimeout(() => { unlocking.running = false; }, 350 + order.length * 1150 + 600);
  }

  function watch(root) {
    unlocking.observer?.disconnect();
    if (!unlocking.pending.length || unlocking.running) return;
    const row = root.querySelector('.pd-row');
    if (!('IntersectionObserver' in window)) { unlock(root); return; }
    unlocking.observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting) && !document.hidden) unlock(root);
    }, {threshold: .4});
    unlocking.observer.observe(row);
  }

  // El retrato del líder entra en la portada como silueta y toma color una vez por temporada.
  function unlockHero(hero, season) {
    const known = season ? seen(season) : null;
    if (!known || known.includes(0) || calm()) return;
    remember(season, [0]);
    hero.classList.add('is-sealed');
    const open = () => {
      hero.classList.replace('is-sealed', 'is-unsealing');
      setTimeout(() => hero.classList.remove('is-unsealing'), 1300);
    };
    const image = hero.querySelector('.hero-art img');
    const ready = image && !image.complete ? new Promise(done => { image.onload = done; setTimeout(done, 3000); }) : Promise.resolve();
    void ready.then(() => setTimeout(open, 900));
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
    const locked = pendingRanks(data);
    const cards = [1, 2, 3].map(rank => {
      const player = data.top.find(entry => entry.rank === rank);
      return player ? card(player, data.top, data.local, locked.includes(rank)) : empty(rank);
    });
    const chasers = third && data.chasers.length
      ? `<ul class="pd-chase-list">${data.chasers.map(player => `<li>${chaseRow(player, third)}</li>`).join('')}</ul>` : '';
    const me = data.me && third ? chaseRow(data.me, third, true) : '';
    const nextLink = nextTournament(data.nextTournament);
    root.setAttribute('aria-labelledby', 'pd-title');
    root.innerHTML = `<div class="pd-wrap"><div class="pd-head"><div>
      <span class="pd-kicker">${data.season ? `Temporada ${esc(data.season)} · ` : ''}${esc(data.scopeLabel)}</span>
      <h3 class="pd-title" id="pd-title">El podio <span>${data.local ? 'del 502' : 'internacional'}</span></h3></div>
      ${data.cutLabel ? `<span class="pd-cut">Corte del ${esc(data.cutLabel)}</span>` : ''}</div>
      <ol class="pd-row" role="list">${cards.join('')}</ol>
      ${chasers || me ? `<section class="pd-chase" aria-labelledby="pd-chase-title"><h4 id="pd-chase-title">La pelea por el podio</h4>
        ${chasers}${me}<div class="pd-links">${nextLink}
        <a class="pd-muted" href="${esc(data.methodologyUrl)}">Cómo se ganan puntos ↗</a></div></section>` : howTo(data, nextLink, Boolean(third))}</div>`;
    cycle();
    watch(root);
    root.querySelectorAll('.pd-portrait').forEach(image => image.addEventListener('error', () => {
      const fallback = document.createElement('span');
      fallback.className = 'pd-q';
      fallback.textContent = '?';
      image.replaceWith(fallback);
    }, {once:true}));
  }
  window.RSBPodio = {render, renderWaiting, unlockHero, cycle, mystery};
})();
