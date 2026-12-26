const DURATION = 5200;
const BLUE = '#49A6E9';
const GOLD = '#FFD23F';
const FIREWORKS = [
  [.14, .30, .04, BLUE], [.85, .26, .13, GOLD], [.26, .42, .27, '#F4F1EA'],
  [.78, .43, .38, '#FF795E'], [.20, .25, .57, GOLD], [.82, .29, .67, BLUE],
];
const ease = value => {
  const progress = Math.max(0, Math.min(1, value));
  return progress * progress * (3 - 2 * progress);
};

function line(ctx, points, color, width) {
  ctx.beginPath();
  points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function arena(ctx, width, height) {
  const sky = ctx.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, '#0B0F1A');
  sky.addColorStop(.73, '#14243D');
  sky.addColorStop(1, '#0B0F1A');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height);
  ctx.globalAlpha = .26;
  for (let x = 0; x < 24; x++) {
    const position = (x + .5) / 24;
    line(ctx, [[width * position, height], [width * (.38 + position * .24), height * .72]], '#344B70', 1);
  }
  for (const level of [.82, .87, .94]) line(ctx, [[0, height * level], [width, height * level]], '#344B70', 1);
  ctx.globalAlpha = 1;

  const stage = height * .76;
  const depth = Math.min(24, width * .04);
  ctx.fillStyle = '#202F48';
  ctx.beginPath();
  ctx.moveTo(width * .11, stage);
  ctx.lineTo(width * .89, stage);
  ctx.lineTo(width * .94, stage + depth);
  ctx.lineTo(width * .06, stage + depth);
  ctx.fill();
  const edge = ctx.createLinearGradient(width * .06, 0, width * .94, 0);
  edge.addColorStop(0, BLUE);
  edge.addColorStop(.5, '#F4F1EA');
  edge.addColorStop(1, GOLD);
  line(ctx, [[width * .06, stage + depth], [width * .94, stage + depth]], edge, 3);
}

function fireworks(ctx, width, height, time) {
  const size = Math.min(width * .23, height * .23);
  for (const [x, y, start, color] of FIREWORKS) {
    const age = (time - start) / .29;
    if (age < 0 || age > 1) continue;
    for (let i = 0; i < 18; i++) {
      const angle = i * Math.PI / 9 + start * 4;
      const speed = (.63 + i % 5 * .095) * size;
      const distance = speed * age;
      const tail = speed * Math.max(0, age - .075);
      const gravity = size * age * age * .26;
      ctx.globalAlpha = (1 - age) * .72;
      line(ctx, [[x * width + Math.cos(angle) * tail, y * height + Math.sin(angle) * tail + gravity],
        [x * width + Math.cos(angle) * distance, y * height + Math.sin(angle) * distance + gravity]], color, i % 3 ? 2 : 3);
    }
  }
  ctx.globalAlpha = 1;
}

function fighter(ctx, {x, y, size, direction, strike, color}) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size * direction, size);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.fillStyle = '#080C16';
  ctx.globalAlpha = .42;
  ctx.beginPath();
  ctx.ellipse(0, 4, 31, 5, 0, 0, 2 * Math.PI);
  ctx.fill();
  ctx.globalAlpha = 1;

  line(ctx, [[-6, -32], [-17, -17], [-25, -4]], '#18283E', 17);
  line(ctx, [[8, -32], [19, -19 - strike * 12], [27 + strike * 10, -4 - strike * 18]], color, 14);
  line(ctx, [[-14, -62], [-23, -48], [-13, -43]], '#18283E', 15);
  ctx.fillStyle = '#0D1729';
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(-16, -70);
  ctx.lineTo(11, -72);
  ctx.lineTo(20, -60);
  ctx.lineTo(13, -37);
  ctx.lineTo(-9, -34);
  ctx.lineTo(-18, -48);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  line(ctx, [[7, -62], [19 + 11 * strike, -49 - 9 * strike], [22 + 28 * strike, -61 + 4 * strike]], color, 11);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(-1, -83, 15, 13, -.15, 0, 2 * Math.PI);
  ctx.fill();
  ctx.fillStyle = '#0B0F1A';
  ctx.fillRect(-1, -88, 13, 6);
  line(ctx, [[-6, -55], [9, -57]], '#F4F1EA', 3);
  ctx.restore();
}

function draw(ctx, width, height, time, still = false) {
  arena(ctx, width, height);
  fireworks(ctx, width, height, time);
  const size = Math.min(width / 560, height / 360, 1.7);
  const approach = ease((time - .13) / .30);
  const retreat = ease((time - .57) / .32);
  const strike = still ? .8 : Math.max(0, 1 - Math.abs(time - .48) / .19);
  const offset = width * (.24 - .165 * approach + .12 * retreat);
  const jump = Math.sin(approach * Math.PI) * 34 * size;
  const stage = height * .76;
  fighter(ctx, {x:width / 2 - offset, y:stage - jump, size, direction:1, strike, color:BLUE});
  fighter(ctx, {x:width / 2 + offset, y:stage - jump * .48, size, direction:-1, strike, color:GOLD});

  const impact = 1 - Math.abs(time - .48) / .065;
  if (impact > 0) {
    ctx.globalAlpha = impact * .7;
    for (let i = 0; i < 9; i++) {
      const angle = i * 2 * Math.PI / 9;
      const x = width / 2, y = stage - 53 * size;
      line(ctx, [[x + Math.cos(angle) * 9 * size, y + Math.sin(angle) * 9 * size],
        [x + Math.cos(angle) * 36 * size, y + Math.sin(angle) * 36 * size]], i % 2 ? GOLD : '#F4F1EA', 2);
    }
    ctx.globalAlpha = 1;
  }
}

export function play(panel, players) {
  const hero = panel.closest('.gt-hero');
  const skip = panel.querySelector('button');
  const canvas = panel.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  for (const [index, tag] of [...panel.querySelectorAll('[data-duelist]')].entries()) {
    tag.textContent = players[index]?.tag || '';
    tag.hidden = !tag.textContent;
  }
  panel.hidden = false;
  hero.classList.add('is-welcoming');
  const start = performance.now();
  let frame, width, height, density;
  const timer = setTimeout(finish, DURATION);
  skip.addEventListener('click', finish);
  document.addEventListener('visibilitychange', closeIfHidden);

  function closeIfHidden() {
    if (document.hidden) finish();
  }
  function finish() {
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    skip.removeEventListener('click', finish);
    document.removeEventListener('visibilitychange', closeIfHidden);
    const returnFocus = document.activeElement === skip;
    panel.hidden = true;
    hero.classList.remove('is-welcoming');
    if (returnFocus) document.querySelector('#ranking').focus({preventScroll:true});
  }
  function paint(now) {
    if (!ctx) return;
    const bounds = panel.getBoundingClientRect();
    const scale = Math.min(devicePixelRatio || 1, 2);
    if (width !== bounds.width || height !== bounds.height || density !== scale) {
      width = bounds.width;
      height = bounds.height;
      density = scale;
      canvas.width = Math.round(width * density);
      canvas.height = Math.round(height * density);
      ctx.setTransform(density, 0, 0, density, 0, 0);
    }
    draw(ctx, width, height, motion.matches ? .48 : Math.min(1, (now - start) / DURATION), motion.matches);
    if (!motion.matches) frame = requestAnimationFrame(paint);
  }
  frame = requestAnimationFrame(paint);
}
