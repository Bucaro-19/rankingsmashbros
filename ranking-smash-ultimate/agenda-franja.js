/* Agenda de la portada, a partir de la captura pública de start.gg. */
(function () {
  if (typeof TorneosModel === 'undefined') return;
  const model = TorneosModel;
  const agendaPage = './torneos.html';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);

  function dateBadge(start, compact) {
    const { dow, day, month } = model.box(start);
    return `<span class="${compact ? 'ag-mini' : 'ag-date'}" aria-hidden="true"><span>${dow}</span><b>${day}</b><span>${month}</span></span>`;
  }

  function schedule(start, now, featured) {
    const when = model.countdown(start, now).text;
    return `<time class="ag-rel" datetime="${new Date(start).toISOString()}">
      <span class="sr-only">${model.fullDate(start)}</span>
      <span aria-hidden="true">${featured ? 'Próximo · ' : ''}${when} · ${model.time(start)}</span>
    </time>`;
  }

  function registration(tournament, now, stale) {
    if (stale) return { kind: 'unknown', glyph: '?', text: 'Inscripción por confirmar en start.gg' };
    if (tournament.closes !== null && tournament.closes <= now) {
      return model.registration({ ...tournament, registration: 'closed' }, now);
    }
    return model.registration(tournament, now);
  }

  function meta(tournament, reg) {
    let chip = '';
    if (tournament.online) {
      chip = '<span class="ag-chip ag-chip--no">En línea · no cuenta</span>';
    } else if (tournament.candidate) {
      chip = '<span class="ag-chip">Puede contar para el ranking</span>';
    } else if (model.rankingNote(tournament)?.ok === false) {
      chip = '<span class="ag-chip ag-chip--no">No cuenta para el ranking</span>';
    }
    return `<div class="ag-meta"><span class="ag-st--${reg.kind}"><span aria-hidden="true">${reg.glyph} </span>${esc(reg.text)}</span>${chip}</div>`;
  }

  function card(tournament, now, stale, featured) {
    const reg = registration(tournament, now, stale);
    const detailUrl = `${agendaPage}#${esc(tournament.slug)}`;
    const place = tournament.online ? 'En línea' : [tournament.city, model.modeLabel(tournament)].filter(Boolean).join(' · ');
    const details = `<h3 class="ag-name">${esc(tournament.name)}</h3><span class="ag-place">${esc(place)}</span>${meta(tournament, reg)}`;
    if (!featured) {
      return `<article class="ag-card"><div class="ag-card-top">${dateBadge(tournament.start, true)}${schedule(tournament.start, now, false)}</div>
        ${details}<a class="ag-link" href="${detailUrl}">Ver el torneo →</a></article>`;
    }
    const signup = reg.kind === 'open' || reg.kind === 'closing'
      ? `<a class="ag-link" href="${esc(tournament.url)}" target="_blank" rel="noopener noreferrer">Inscribirme en start.gg ↗</a>` : '';
    return `<article class="ag-feat">${dateBadge(tournament.start, false)}<div class="ag-body">
      ${schedule(tournament.start, now, true)}${details}<div class="ag-ctas">
      <a class="ag-cta" href="${detailUrl}"><span>Ver el torneo →</span></a>${signup}</div></div></article>`;
  }

  /* ---------- Capa animada (decorativa) ---------- */
  function medal(n, col) {
    return '<svg class="ag-medal ag-medal--' + n + '" viewBox="0 0 80 140"><path d="M14 0h16l18 62h-14zM50 0h16L46 66l-8-8z" fill="' + col + '" fill-opacity=".22" stroke="' + col + '" stroke-opacity=".5" stroke-width="2"/><circle class="ag-disc" cx="40" cy="96" r="30" fill="' + col + '" fill-opacity=".14" stroke="' + col + '" stroke-opacity=".7" stroke-width="3"/><circle cx="40" cy="96" r="21" fill="none" stroke="' + col + '" stroke-opacity=".45" stroke-width="2" stroke-dasharray="3 4"/><text x="40" y="108" text-anchor="middle" font-family="Big Shoulders Display,Impact,sans-serif" font-weight="900" font-size="32" fill="' + col + '" fill-opacity=".8">' + n + '</text></svg>';
  }
  const CUP = 'M40 20h80v40c0 30-18 52-40 56c-22-4-40-26-40-56z';
  const TROPHY = '<svg class="ag-trophy" viewBox="0 0 160 200"><defs><clipPath id="ag-cup"><path d="' + CUP + '"/></clipPath></defs><path d="M40 34H18c0 26 12 40 28 44M120 34h22c0 26-12 40-28 44" fill="none" stroke="#FFD23F" stroke-opacity=".5" stroke-width="5"/><path d="' + CUP + '" fill="#FFD23F" fill-opacity=".12" stroke="#FFD23F" stroke-opacity=".7" stroke-width="4"/><path d="M80 40l6 13 14 2-10 10 2 14-12-7-12 7 2-14-10-10 14-2z" fill="#FFD23F" fill-opacity=".45"/><g clip-path="url(#ag-cup)"><rect class="ag-gleam" x="0" y="0" width="22" height="140" fill="#F4F1EA" fill-opacity=".55"/></g><path d="M72 116h16v26H72zM48 142h64l8 22H40z" fill="#FFD23F" fill-opacity=".1" stroke="#FFD23F" stroke-opacity=".6" stroke-width="3"/><rect x="30" y="164" width="100" height="18" fill="#49A6E9" fill-opacity=".2" stroke="#49A6E9" stroke-opacity=".6" stroke-width="3"/></svg>';
  const STAR = 'M10 0L12 8L20 10L12 12L10 20L8 12L0 10L8 8Z';
  const SPARKS = [['right:max(150px,calc(50% - 660px));top:28%', '0s', '#FFD23F'], ['right:max(16px,calc(50% - 790px));top:22%', '1.1s', '#F4F1EA'], ['right:max(120px,calc(50% - 700px));bottom:12%', '1.9s', '#FFD23F'], ['left:3%;top:42%', '.6s', '#F4F1EA'], ['left:8%;top:52%', '2.2s', '#FFD23F'], ['left:46%;top:6%', '1.5s', '#49A6E9']];
  const CONF = ['#49A6E9', '#FFD23F', '#F4F1EA', '#FF4D2E'], CPOS = [2, 6, 11, 15, 22, 29, 35, 44, 52, 60, 67, 74, 81, 87, 92, 97];
  function fxLayer() {
    return '<div class="ag-fx" aria-hidden="true"><div class="ag-fx-drift"></div><div class="ag-fx-lines"></div>' +
      CPOS.map((p, i) => '<span class="ag-confetti" style="left:' + p + '%;background:' + CONF[i % 4] + ';--fd:' + (8 + (i * 37) % 5) + 's;--dl:-' + ((i * 1.7) % 9).toFixed(1) + 's"></span>').join('') +
      '<span class="ag-pct ag-pct--1"></span><span class="ag-pct ag-pct--2"></span><span class="ag-pct ag-pct--3"></span>' +
      medal(1, '#FFD23F') + medal(2, '#C9CED8') + medal(3, '#E0915A') + TROPHY +
      SPARKS.map(s => '<svg class="ag-spark" style="' + s[0] + ';animation-delay:' + s[1] + '" viewBox="0 0 20 20"><path d="' + STAR + '" fill="' + s[2] + '"/></svg>').join('') +
      '<span class="ag-game">GAME!</span></div>';
  }

  // Only play the decorative layer while the section is on screen.
  function render(root, tournaments, { agendaUrl, now, stale, capturedAt, total }) {
    const count = tournaments.length;
    const title = count === 0 ? 'Sin torneos anunciados' : count === 1 ? 'Próximo torneo' : 'Próximos torneos';
    const warning = stale ? `<p class="ag-warning" role="status">Agenda pendiente de actualizar.${Number.isFinite(capturedAt) ? ` Última captura: ${model.date(capturedAt)}.` : ''} Confirma fecha, hora e inscripción en start.gg antes de ir.</p>` : '';
    let body;
    if (count === 0) {
      body = `<p class="ag-empty">${stale ? 'No tenemos anuncios futuros en la última copia disponible.' : 'No hay torneos anunciados por ahora. Cuando se publique uno en start.gg, aparecerá aquí.'}</p>`;
    } else {
      const tile = count < 3 ? `<a class="ag-tile" href="${esc(agendaUrl)}"><small>Agenda completa</small><strong>${count === 1 ? 'Es el único anunciado' : 'No hay más por ahora'}</strong><span>Filtra por departamento, «cerca de mí» o solo los que pueden contar para el ranking.</span><em>Ver agenda →</em></a>` : '';
      body = `<div class="ag-row ag-row--${count}">${tournaments.map((tournament, i) => card(tournament, now, stale, i === 0)).join('')}${tile}</div>`;
      if (total > 1) body += `<span class="ag-mobnote">Y ${model.plural(total - 1, 'torneo más', 'torneos más')} en la agenda.</span>`;
    }
    const linkText = total > 3 ? 'Ver todos en la agenda →' : count > 1 ? `Ver los ${count} en la agenda →` : 'Ver agenda →';
    root.classList.add('is-paused');
    root.innerHTML = `${fxLayer()}<div class="ag-inner"><div class="ag-head">
      <h2 class="ag-title" id="ag-title"><span class="ag-kicker">Agenda</span><span class="ag-h">${title}</span></h2>
      <a class="ag-all" href="${esc(agendaUrl)}">${linkText}</a></div>${warning}${body}
      <span class="ag-foot">Ranking Smash Bros no organiza estos torneos. La inscripción ocurre en start.gg.</span></div>`;
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(([entry]) => {
        root.classList.toggle('is-paused', !entry.isIntersecting);
      }).observe(root);
    }
  }

  const root = document.getElementById('agenda');
  if (!root) return;
  fetch('./data/agenda.json', { cache: 'no-cache' }).then(response => response.ok ? response.json() : null).then(agenda => {
    if (agenda?.schemaVersion !== 1 || !Array.isArray(agenda.tournaments)) return;
    const now = Date.now();
    const stale = model.stale(agenda, now);
    const list = model.upcoming(agenda, now);
    const featured = list.find(tournament => !tournament.online && ['open', 'closing'].includes(registration(tournament, now, stale).kind)) ?? list[0];
    const cards = featured ? [featured, ...list.filter(tournament => tournament !== featured).slice(0, 2)] : [];
    render(root, cards, { agendaUrl: agendaPage, now, stale, capturedAt: Date.parse(agenda.generatedAt), total: list.length });
    if (featured && !featured.online && ['open', 'closing'].includes(registration(featured, now, stale).kind)) {
      const {dow, day, month} = model.box(featured.start);
      document.dispatchEvent(new CustomEvent('rsb:agenda-featured', {detail:{
        label:`${featured.name} · ${dow.toLowerCase()} ${day} ${month.toLowerCase()}`,
        url:`${agendaPage}#${featured.slug}`,
        candidate:featured.candidate
      }}));
    }
  }).catch(() => {});
})();
