const DURATION = 5200;
const BLUE = '#49A6E9';
const GOLD = '#FFD23F';
const ELECTRIC = '#60EAFF';
const BUILDER = '#F28BDA';
const FIREWORKS = [
  [.14, .30, .04, BLUE], [.85, .26, .13, BUILDER], [.26, .42, .27, '#F4F1EA'],
  [.78, .43, .38, BUILDER], [.20, .25, .57, GOLD], [.82, .29, .67, BUILDER],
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
  edge.addColorStop(1, BUILDER);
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
      ctx.globalAlpha = (1 - age) * .88;
      line(ctx, [[x * width + Math.cos(angle) * tail, y * height + Math.sin(angle) * tail + gravity],
        [x * width + Math.cos(angle) * distance, y * height + Math.sin(angle) * distance + gravity]], color, i % 3 ? 2 : 3);
    }
  }
  ctx.globalAlpha = 1;
}

function polygon(ctx, points, color) {
  ctx.beginPath();
  points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function floorShadow(ctx) {
  ctx.fillStyle = '#080C16A8';
  ctx.beginPath();
  ctx.ellipse(0, 3, 31, 5, 0, 0, 2 * Math.PI);
  ctx.fill();
}

function electricFighter(ctx, x, y, size, surge) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  ctx.lineCap = 'round';
  floorShadow(ctx);

  polygon(ctx, [[-3,-87], [-34,-67], [-22,-42], [-40,-44], [-27,-79]], '#3C8DAE');
  line(ctx, [[-6,-35],[-16,-17],[-28,-4]], '#1B5476', 14);
  line(ctx, [[8,-35],[19,-18],[27,-5]], '#2CA9D1', 14);
  line(ctx, [[-15,-63],[-26,-47],[-21,-36]], '#1B5476', 12);
  polygon(ctx, [[-14,-72],[11,-72],[17,-54],[8,-33],[-12,-38],[-18,-53]], '#1B4975');
  polygon(ctx, [[-13,-73],[10,-72],[15,-60],[4,-46],[-11,-54]], ELECTRIC);
  polygon(ctx, [[-16,-85],[-4,-103],[16,-94],[18,-80],[6,-74],[-13,-76]], '#14678C');
  polygon(ctx, [[-12,-90],[-4,-99],[13,-92],[13,-85],[-3,-82],[-10,-85]], '#D2FAFF');
  line(ctx, [[9,-63],[18 + 7 * surge,-54],[22 + 16 * surge,-57]], ELECTRIC, 10);
  ctx.fillStyle = '#F4F1EA';
  ctx.fillRect(17 + 16 * surge, -62, 11, 10);
  ctx.restore();
}

function blockFighter(ctx, x, y, size, build) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  floorShadow(ctx);
  line(ctx, [[-9,-33],[-12,-15],[-22,-4]], '#82486F', 15);
  line(ctx, [[8,-33],[19,-17],[21,-4]], '#492E50', 16);
  polygon(ctx, [[-17,-76],[20,-74],[23,-42],[-16,-36]], '#784372');
  polygon(ctx, [[-15,-73],[11,-71],[9,-47],[-15,-45]], '#B35DAB');
  polygon(ctx, [[-10,-70],[-1,-74],[7,-68],[2,-59],[-7,-60]], '#F2B2E6');
  polygon(ctx, [[-19,-100],[8,-101],[19,-90],[14,-76],[-17,-77]], '#C56CB7');
  polygon(ctx, [[-18,-100],[8,-101],[14,-93],[-13,-91]], '#F8C7EC');
  polygon(ctx, [[-19,-89],[10,-89],[5,-81],[-17,-81]], '#171125');
  ctx.fillStyle = BUILDER;
  ctx.fillRect(-14, -87, 8, 3);
  line(ctx, [[-12,-62],[-23 - 9 * build,-50 - 9 * build]], '#A75B9E', 15);
  block(ctx, -29 - 11 * build, -54 - 17 * build, 13, 1);
  block(ctx, 20, -53, 12, .88);
  ctx.restore();
}

function block(ctx, x, y, side, opacity, hit = 0) {
  ctx.save();
  ctx.globalAlpha = opacity;
  const depth = side * .27;
  polygon(ctx, [[x,y],[x+side,y],[x+side,y+side],[x,y+side]], hit > .6 ? '#EF9AD6' : '#814477');
  polygon(ctx, [[x,y],[x+depth,y-depth],[x+side+depth,y-depth],[x+side,y]], '#F3AFE8');
  polygon(ctx, [[x+side,y],[x+side+depth,y-depth],[x+side+depth,y+side-depth],[x+side,y+side]], '#533750');
  line(ctx, [[x + side * .25, y + side * .26], [x + side * .75, y + side * .26],
    [x + side * .75, y + side * .74], [x + side * .25, y + side * .74], [x + side * .25, y + side * .26]],
  '#E697D1', Math.max(1, side * .055));
  ctx.restore();
}

function lightning(ctx, fromX, fromY, toX, toY, power, tick, size) {
  if (power <= 0) return;
  const points = [[fromX, fromY]];
  for (let i = 1; i < 8; i++) {
    const fraction = i / 8;
    const jitter = Math.sin(i * 5.7 + tick * 2) * (6 + i % 3 * 3) * size;
    points.push([fromX + (toX - fromX) * fraction, fromY + (toY - fromY) * fraction + jitter]);
  }
  points.push([toX, toY]);
  ctx.save();
  ctx.lineJoin = 'bevel';
  ctx.globalAlpha = power * .37;
  line(ctx, points, BLUE, 12 * size);
  ctx.globalAlpha = power;
  line(ctx, points, '#C9FBFF', 3 * size);
  line(ctx, [points[3], [points[4][0], points[4][1] - 17 * size], [points[6][0], points[5][1] - 11 * size]],
    ELECTRIC, 1.3 * size);
  ctx.restore();
}

function sparks(ctx, x, y, size, age) {
  if (age < 0 || age >= 1) return;
  ctx.save();
  ctx.globalAlpha = 1 - age;
  for (let i = 0; i < 12; i++) {
    const angle = i * Math.PI / 6;
    const distance = (11 + 50 * age) * size;
    const length = (7 + i % 3 * 3) * size;
    line(ctx, [[x + Math.cos(angle) * distance, y + Math.sin(angle) * distance],
      [x + Math.cos(angle) * (distance + length), y + Math.sin(angle) * (distance + length)]],
    i % 2 ? GOLD : ELECTRIC, (i % 3 ? 2 : 3) * size);
  }
  ctx.restore();
}

function draw(ctx, width, height, time, still = false) {
  arena(ctx, width, height);
  fireworks(ctx, width, height, time);
  const size = Math.min(width / 500, height / 330, 1.7);
  const stage = height * .76;
  const arrival = ease(time / .24);
  const celebrate = ease((time - .71) / .23);
  const brace = ease((time - .17) / .15) * (1 - celebrate);
  const shock = Math.max(0, 1 - Math.abs(time - .49) / .10);
  const launch = ease((time - .56) / .19);
  const hop = still ? 0 : Math.sin(launch * Math.PI) * 48 * size;
  const left = width * (.22 + .13 * arrival - .06 * celebrate);
  const right = width * (.79 - .105 * arrival + .04 * celebrate);
  const wall = width * .53;
  const tileSize = 24 * size;
  const middle = stage - 52 * size;

  electricFighter(ctx, left, stage - hop, size, shock);
  blockFighter(ctx, right, stage, size, brace);

  // The builder stacks the tiles from the ground. The impact scatters the upper layers.
  for (let tile = 0; tile < 3; tile++) {
    const raised = ease((time - (.15 + tile * .059)) / .11);
    const breakUp = ease((time - (.51 + tile * .025)) / .25);
    if (!raised || breakUp >= 1) continue;
    const fall = (1 - raised) * (34 + 8 * tile) * size;
    const drift = breakUp * (8 + tile * 14) * size;
    const lift = Math.sin(breakUp * Math.PI) * (7 + tile * 8) * size;
    block(ctx, wall + drift, stage - tileSize * (tile + 1) - fall - lift,
      tileSize, raised * (1 - breakUp), shock);
  }

  lightning(ctx, left + (23 + 16 * shock) * size, stage - hop - 57 * size,
    wall + 3 * size, middle, shock, Math.floor(time * 44), size);
  sparks(ctx, wall + 3 * size, middle, size, (time - .45) / .25);

  // The final tile flies back across the stage as the electric fighter vaults over it.
  if (launch > 0 && launch < 1) {
    const x = wall * (1 - launch) + left * launch;
    const y = stage - (9 + Math.sin(launch * Math.PI) * 22) * size;
    block(ctx, x, y, 14 * size, 1 - launch * .4);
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
