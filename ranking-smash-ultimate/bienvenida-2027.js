const MEDIA = './assets/bienvenida-2027';
const MEDIA_VERSION = '20261225-eman';
const LOAD_TIMEOUT = 12000;

export function play(panel) {
  const hero = panel.closest('.gt-hero');
  const video = panel.querySelector('video');
  const start = panel.querySelector('[data-welcome-start]');
  const sound = panel.querySelector('[data-welcome-sound]');
  const skip = panel.querySelector('[data-welcome-skip]');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let active = true;
  let loadTimer;

  video.poster = `${MEDIA}.jpg?v=${MEDIA_VERSION}`;
  panel.hidden = false;
  hero.classList.add('is-welcoming');
  skip.addEventListener('click', finish);
  start.addEventListener('click', begin);
  sound.addEventListener('click', toggleSound);
  video.addEventListener('playing', onPlaying);
  video.addEventListener('waiting', waitForVideo);
  video.addEventListener('ended', finish);
  video.addEventListener('error', finish);
  document.addEventListener('visibilitychange', closeIfHidden);

  if (reducedMotion) start.hidden = false;
  else void begin();

  function waitForVideo() {
    clearTimeout(loadTimer);
    loadTimer = setTimeout(finish, LOAD_TIMEOUT);
  }

  async function begin() {
    video.muted = false;
    sound.textContent = 'Silenciar';
    start.hidden = true;
    waitForVideo();
    if (!video.hasAttribute('src')) video.src = `${MEDIA}.mp4?v=${MEDIA_VERSION}`;
    try {
      await video.play();
      clearTimeout(loadTimer);
    } catch {
      if (!active) return;
      clearTimeout(loadTimer);
      sound.hidden = true;
      start.hidden = false;
    }
  }

  function onPlaying() {
    clearTimeout(loadTimer);
    sound.hidden = false;
  }

  function toggleSound() {
    if (video.muted) {
      // Mobile browsers can pause a video when it becomes audible. Retry directly in this click.
      void begin();
      return;
    }
    video.muted = true;
    sound.textContent = 'Activar sonido';
  }

  function closeIfHidden() {
    if (document.hidden) finish();
  }

  function finish() {
    if (!active) return;
    active = false;
    clearTimeout(loadTimer);
    const returnFocus = panel.contains(document.activeElement);
    skip.removeEventListener('click', finish);
    start.removeEventListener('click', begin);
    sound.removeEventListener('click', toggleSound);
    video.removeEventListener('playing', onPlaying);
    video.removeEventListener('waiting', waitForVideo);
    video.removeEventListener('ended', finish);
    video.removeEventListener('error', finish);
    document.removeEventListener('visibilitychange', closeIfHidden);
    video.pause();
    video.removeAttribute('src');
    video.removeAttribute('poster');
    video.load();
    panel.hidden = true;
    hero.classList.remove('is-welcoming');
    if (returnFocus) document.querySelector('#ranking').focus({preventScroll:true});
  }
}
