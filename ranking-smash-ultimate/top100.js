// List presentation for the active cut. setData receives every ranked player,
// including the podium, so all filters and point gaps use their actual places.
(function () {
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
    ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
  const normalize = value => (value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const format = number => number.toLocaleString('es-GT');
  const zones = [
    {name:'Podio', first:1, last:3, color:'#FFD23F'},
    {name:'Top 10', first:4, last:10, color:'#FFD23F'},
    {name:'Top 30', first:11, last:30, color:'#49A6E9'},
    {name:'Top 100', first:31, last:100, color:'#C9CED8'},
    {name:'Más allá del 100', first:101, last:Infinity, color:'#5B647A'}
  ];
  const quickFilters = [['all','Todos'], ['up','▲ Subieron'], ['new','Nuevos']];
  const characters = player => [player.main, ...player.secondaries].filter(Boolean);
  const gapText = (gap, rank, unit = '') => gap === 0 ? `Empate con #${rank}` : `a ${format(gap)}${unit} del #${rank}`;

  function art(character, kind, className = '') {
    const src = character?.[kind];
    return src ? `<img class="${className}" src="${escape(src)}" alt="" loading="lazy" decoding="async"${className === 'tp-sec' ? ` title="${escape(character.name)}"` : ''}>` : '';
  }

  function movement(delta) {
    if (delta === null) return {text:'NUEVO', type:'new', label:'sin puesto previo comparable'};
    if (delta === 0) return {text:'=', type:'same', label:'sin cambio'};
    const places = Math.abs(delta);
    return {text:`${delta > 0 ? '▲' : '▼'}${places}`, type:delta > 0 ? 'up' : 'down',
      label:`${delta > 0 ? 'subió' : 'bajó'} ${places} ${places === 1 ? 'puesto' : 'puestos'}`};
  }

  function form(player) {
    const recent = player.recent.slice(-5);
    const missing = '<span class="tp-pip tp-pip-x"></span>'.repeat(5 - recent.length);
    const pips = missing + recent.map(({w, l}) => w > l ? '<span class="tp-pip tp-pip-w">+</span>'
      : w < l ? '<span class="tp-pip tp-pip-l">−</span>' : '<span class="tp-pip tp-pip-d">=</span>').join('');
    const records = recent.map(({w, l}) => `${w}–${l}`).join(', ');
    return {pips, records:records ? `Últimos torneos (G–P): ${records}` : 'Sin resultados por torneo en este corte'};
  }

  function help(id) {
    return `<button type="button" class="tp-q" data-action="help" aria-expanded="false" aria-controls="${id}" aria-label="Qué significan los cuadritos de los últimos 5 torneos">?</button>
      <span class="tp-pop" id="${id}" hidden>
        <strong>Últimos 5 torneos del jugador</strong>
        <span><span class="tp-pip tp-pip-w" aria-hidden="true">+</span>Ganó más sets de los que perdió</span>
        <span><span class="tp-pip tp-pip-l" aria-hidden="true">−</span>Perdió más sets de los que ganó</span>
        <span><span class="tp-pip tp-pip-d" aria-hidden="true">=</span>Ganó y perdió los mismos sets</span>
        <span><span class="tp-pip tp-pip-x" aria-hidden="true"></span>Aún no juega 5 torneos en este corte</span>
        <small>El más reciente va a la derecha. Abre la ficha para ver cada torneo.</small>
      </span>`;
  }

  function row(player, previous, leaderPoints, isMe) {
    const {id, rank, tag, knownAs, main, tournaments, wins, losses, points, secondaries, rankDelta} = player;
    const move = movement(rankDelta);
    const recent = form(player);
    const gap = previous ? previous.points - points : null;
    const tournamentsLabel = `${tournaments} ${tournaments === 1 ? 'torneo' : 'torneos'}`;
    const name = [main?.name || 'Sin main registrado', knownAs && `antes ${knownAs}`, tournamentsLabel].filter(Boolean).join(' · ');
    const pointsLabel = `${format(points)} puntos`;
    const record = `${wins} ganados y ${losses} perdidos`;
    const label = [`Puesto ${rank}`, isMe ? `${tag} (tú)` : tag, name, move.label,
      pointsLabel, previous && gapText(gap, previous.rank, ' puntos'), `sets ${record}`, recent.records].filter(Boolean).join(', ');
    const width = leaderPoints > 0 ? Math.min(100, Math.max(0, points / leaderPoints * 100)) : 0;
    const winRate = wins + losses ? Math.round(wins / (wins + losses) * 100) : 0;
    const badge = `<span class="tp-mv tp-mv--${move.type}">${move.text}</span>`;
    return `<li value="${rank}"${isMe ? ' id="tp-me"' : ''}>
      <a href="#player-dialog" data-action="select" data-id="${escape(id)}" class="tp-grid tp-row${rank <= 10 ? ' tp-elite' : ''}${isMe ? ' tp-me' : ''}" aria-label="${escape(label)}">
        <span class="tp-rank">${String(rank).padStart(2, '0')}</span>
        <span class="tp-c-mov">${badge}</span>
        <span class="tp-icon">${art(main, 'icon') || '<b>?</b>'}</span>
        <span class="tp-name">
          ${rank <= 10 ? art(main, 'portrait', 'tp-portrait') : ''}
          <span class="tp-name-l"><span class="tp-tag" title="${escape(tag)}">${escape(tag)}</span>${isMe ? '<span class="tp-you">Tú</span>' : ''}<span class="tp-mv-sm">${badge}</span></span>
          <span class="tp-sub"><span>${escape(name)}</span>${secondaries.map(character => art(character, 'icon', 'tp-sec')).join('')}</span>
          <span class="tp-form tp-form-sm" aria-hidden="true">${recent.pips}</span>
        </span>
        <span class="tp-c-form"><span class="tp-form" title="${escape(recent.records)}" aria-hidden="true">${recent.pips}</span></span>
        <span class="tp-c-sets tp-sets"><b>${wins}–${losses}</b><small>${winRate}% · ${tournaments} torn.</small></span>
        <span class="tp-pts"><span class="tp-pts-l"><span class="tp-ptsn">${format(points)}</span>
          ${previous ? `<span class="tp-gap${gap <= 20 ? ' tp-gap--close' : ''}">${gapText(gap, previous.rank)}</span>` : ''}</span>
          <span class="tp-track" aria-hidden="true"><span style="width:${width}%"></span></span></span>
        <span class="tp-chev" aria-hidden="true">›</span>
      </a></li>`;
  }

  function mount(root, {onSelect, onFilterChange}) {
    const state = {query:'', main:'', quick:'all', limit:40, loading:false, error:false, players:[], scope:'gt', cutLabel:'', season:null, meId:null};
    root.innerHTML = `<div class="tp-wrap">
      <div class="tp-top"><div><span class="tp-kicker"></span><h3 class="tp-h" id="tp-title">Clasificados <span>del #4 al #100</span></h3></div></div>
      <div class="tp-bar-ctl">
        <div class="tp-ctl-row">
          <label class="tp-search"><span aria-hidden="true">⌕</span><span class="sr-only">Buscar jugador en toda la clasificación</span>
            <input type="search" autocomplete="off" placeholder="Buscar jugador en toda la clasificación"></label>
          <div class="tp-quick" role="group" aria-label="Filtro rápido">
            ${quickFilters.map(([key, label]) => `<button type="button" class="tp-chip" data-action="quick" data-key="${key}" aria-pressed="${key === 'all'}">${label}</button>`).join('')}
          </div>
        </div>
        <div class="tp-mains" role="group" aria-label="Filtrar por personaje" hidden></div>
        <div class="tp-statusrow"><span class="tp-status" role="status"></span>
          <span class="tp-help tp-help-sm">Cuadritos = últimos 5 torneos ${help('tp-help-m')}</span>
        </div>
      </div>
      <div class="tp-body" aria-busy="false"></div>
    </div>
    <div class="tp-mebar" hidden></div>`;
    const find = selector => root.querySelector(selector);
    const input = find('input');
    const body = find('.tp-body');
    const status = find('.tp-status');
    const mains = find('.tp-mains');
    const mebar = find('.tp-mebar');
    let roster = new Map();
    let byRank = new Map();
    let byId = new Map();
    let helpButton = null;
    let helpY = 0;

    function closeHelp() {
      if (!helpButton) return;
      helpButton.setAttribute('aria-expanded', 'false');
      find('#' + helpButton.getAttribute('aria-controls')).hidden = true;
      helpButton = null;
    }

    function updateChipState() {
      for (const button of root.querySelectorAll('[data-action="quick"], [data-action="main"]')) {
        button.setAttribute('aria-pressed', String(state[button.dataset.action] === button.dataset.key));
      }
    }

    function updateRoster(players) {
      const next = new Map();
      for (const player of players) {
        for (const character of characters(player)) next.set(character.slug, character);
      }
      if (state.main && !next.has(state.main)) state.main = '';
      if (JSON.stringify([...roster.values()]) === JSON.stringify([...next.values()])) return;
      const focused = mains.contains(document.activeElement) ? document.activeElement.dataset.key : null;
      roster = next;
      mains.hidden = roster.size === 0;
      mains.innerHTML = '<button type="button" class="tp-chip" data-action="main" data-key="">Todos</button>' +
        [...roster.values()].sort((a, b) => a.name.localeCompare(b.name, 'es')).map(character =>
          `<button type="button" class="tp-mainbtn" data-action="main" data-key="${escape(character.slug)}" aria-label="Filtrar por ${escape(character.name)}" title="${escape(character.name)}">${art(character, 'icon') || '?'}</button>`).join('');
      if (focused !== null) {
        const chip = [...mains.querySelectorAll('button')].find(button => button.dataset.key === focused);
        (chip || input).focus({preventScroll:true});
      }
    }

    function renderMe() {
      const me = byId.get(state.meId);
      const previous = me && byRank.get(me.rank - 1);
      mebar.hidden = state.loading || !me || me.rank <= 3;
      if (mebar.hidden) return;
      mebar.innerHTML = `<div class="tp-mebar-in"><span class="tp-mebar-rk">#${me.rank}</span>
        <span class="tp-mebar-t"><strong>Tú · ${escape(me.tag)}</strong> <span>· ${gapText(previous.points - me.points, previous.rank, ' pts')}</span></span>
        <a href="#tp-me" data-action="goto-me">Ir a mi fila ↓</a></div>`;
    }

    function render() {
      closeHelp();
      updateChipState();
      body.setAttribute('aria-busy', String(state.loading));
      for (const control of root.querySelectorAll('input, [data-action="quick"], [data-action="main"]')) control.disabled = state.loading || state.error;
      const query = normalize(state.query.trim());
      const filtering = Boolean(query || state.main || state.quick !== 'all');
      onFilterChange(filtering);
      renderMe();
      if (state.loading) {
        status.textContent = 'Cargando ranking…';
        body.innerHTML = `<div class="tp-loading" aria-hidden="true"><div class="tp-loadbar"><span></span></div>${'<div class="tp-skel"></div>'.repeat(8)}</div>`;
        return;
      }

      if (state.error) {
        status.textContent = 'Ranking no disponible';
        body.replaceChildren();
        return;
      }

      const matches = state.players.filter(player =>
        (!query || normalize(player.tag).includes(query) || normalize(player.knownAs).includes(query)) &&
        (!state.main || characters(player).some(character => character.slug === state.main)) &&
        (state.quick === 'all' || (state.quick === 'up' ? player.rankDelta > 0 : player.rankDelta === null)));
      const total = state.players.length;
      const end = Math.min(state.limit, total);
      const visible = filtering ? matches : matches.filter(player => player.rank >= 4 && player.rank <= end);
      const scope = state.scope === 'gt' ? 'Solo Guatemala' : '+ Internacional';
      const cut = state.cutLabel ? ` · corte ${state.cutLabel}` : '';
      status.textContent = filtering ? `${matches.length} ${matches.length === 1 ? 'resultado' : 'resultados'} en toda la clasificación`
        : `${end >= 4 ? `Mostrando del #4 al #${end} de ` : ''}${total} clasificados · ${scope}${cut}`;
      find('.tp-kicker').textContent = state.season ? `Temporada ${state.season}` : '';
      if (!visible.length) {
        body.innerHTML = filtering ? '<div class="tp-empty"><p><strong>No encontramos jugadores con esos filtros.</strong> Prueba con su tag anterior o cambia el personaje.</p><button type="button" class="tp-btn" data-action="clear">Limpiar filtros</button></div>'
          : total ? '' : '<div class="tp-empty"><p>Todavía no hay jugadores clasificados en esta vista.</p></div>';
        return;
      }

      const top = byRank.get(1).points;
      const groups = zones.map(zone => {
        const rows = visible.filter(player => player.rank >= zone.first && player.rank <= zone.last);
        if (!rows.length) return '';
        const range = `Puestos ${zone.first}–${Math.min(zone.last, total)}`;
        const separator = zone.first === 101 ? '<div class="tp-cut" role="separator" aria-label="Línea del top 100">Línea del top 100</div>' : '';
        return `${separator}<section class="tp-zone" style="--acc:${zone.color}" aria-label="${zone.name}, ${range}">
          <div class="tp-zone-h"><h4 class="tp-zone-t">${zone.name}</h4><span class="tp-zone-r">${range}</span><span class="tp-zone-line" aria-hidden="true"></span></div>
          <ol role="list" start="${rows[0].rank}">${rows.map(player => row(player, byRank.get(player.rank - 1), top, player.id === state.meId)).join('')}</ol>
        </section>`;
      }).join('');
      const more = !filtering && end < total ? `<div class="tp-foot"><button type="button" class="tp-more" data-action="more">${end < 100 ? `Ver puestos ${end + 1}–${Math.min(100, total)}` : `Ver los ${total} clasificados`}</button></div>` : '';
      body.innerHTML = `<div class="tp-grid tp-head"><span>Puesto</span><span class="tp-c-mov">Cambio</span><span></span><span>Jugador</span>
        <span class="tp-c-form tp-help">Últimos 5 torneos ${help('tp-help-d')}</span><span class="tp-c-sets">Sets G–P</span><span>Puntos</span><span></span></div>${groups}${more}`;
    }

    function clearFilters() {
      state.query = input.value = '';
      state.main = '';
      state.quick = 'all';
    }

    input.addEventListener('input', () => { state.query = input.value; render(); });
    document.addEventListener('click', event => {
      if (helpButton && !event.target.closest('.tp-help')) closeHelp();
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && helpButton) {
        const button = helpButton;
        closeHelp();
        button.focus({preventScroll:true});
      }
    });
    window.addEventListener('scroll', () => {
      if (helpButton && helpY !== window.scrollY) closeHelp();
    }, {passive:true});
    root.addEventListener('error', event => {
      const image = event.target;
      if (!image.matches('img')) return;
      if (image.closest('.tp-icon, .tp-mainbtn')) image.replaceWith(document.createTextNode('?'));
      else image.remove();
    }, true);
    root.addEventListener('click', event => {
      const control = event.target.closest('[data-action]');
      if (!control || !root.contains(control)) return;
      const {action, key, id} = control.dataset;
      if (action === 'help') {
        const wasOpen = control === helpButton;
        closeHelp();
        if (!wasOpen) {
          helpButton = control;
          helpY = window.scrollY;
          control.setAttribute('aria-expanded', 'true');
          find('#' + control.getAttribute('aria-controls')).hidden = false;
        }
      } else if (action === 'quick' || action === 'main') {
        state[action] = action === 'main' && state.main === key ? '' : key;
        render();
      } else if (action === 'clear') {
        clearFilters();
        render();
        input.focus({preventScroll:true});
      } else if (action === 'more') {
        const nextRank = state.limit + 1;
        state.limit = state.limit < 100 ? 100 : Infinity;
        render();
        find(`li[value="${nextRank}"] a`)?.focus();
      } else if (action === 'goto-me') {
        event.preventDefault();
        if (!find('#tp-me')) {
          clearFilters();
          state.limit = Infinity;
          render();
        }
        const target = find('#tp-me a');
        target?.focus({preventScroll:true});
        target?.scrollIntoView({block:'center', behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
      } else if (action === 'select') {
        event.preventDefault();
        onSelect(byId.get(id));
      }
    });

    return {
      setLoading(value) { state.loading = value; state.error = false; render(); },
      setError() { state.loading = false; state.error = true; render(); },
      setData(players, meta) {
        if (meta.scope !== state.scope) state.limit = 40;
        Object.assign(state, meta, {players, loading:false, error:false});
        byRank = new Map(players.map(player => [player.rank, player]));
        byId = new Map(players.map(player => [player.id, player]));
        updateRoster(players);
        render();
      },
      setMe(meId) {
        if (meId === state.meId) return;
        state.meId = meId;
        render();
      }
    };
  }

  window.RSBTop100 = {mount};
})();
