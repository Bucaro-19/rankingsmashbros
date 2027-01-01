const MEDIA = './assets/bienvenida-2027';
const MEDIA_VERSION = '20261225-eman';
const LOAD_TIMEOUT = 12000;

export function play(panel) {
  const hero = panel.closest('.gt-hero');
  const video = panel.querySelector('video');
  const start = panel.querySelector('[data-welcome-start]');
  const sound = panel.querySelector('[data-welcome-sound]');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let active = true;
  let loadTimer;

  video.poster = `${MEDIA}.jpg?v=${MEDIA_VERSION}`;
  panel.hidden = false;
  hero.classList.add('is-welcoming');
  start.addEventListener('click', playWithSound);
  sound.addEventListener('click', toggleSound);
  video.addEventListener('click', tapVideo);
  video.addEventListener('playing', onPlaying);
  video.addEventListener('waiting', waitForVideo);
  video.addEventListener('ended', finish);
  video.addEventListener('error', finish);
  document.addEventListener('visibilitychange', closeIfHidden);

  if (reducedMotion) start.hidden = false;
  else void autoplay();

  function waitForVideo() {
    clearTimeout(loadTimer);
    loadTimer = setTimeout(finish, LOAD_TIMEOUT);
  }

  async function autoplay() {
    try {
      await begin(false);
    } catch (error) {
      if (!active) return;
      if (error.name === 'NotAllowedError') {
        await begin(true).catch(showStart);
      } else {
        showStart();
      }
    }
  }

  async function begin(muted) {
    video.muted = muted;
    updateSoundLabel();
    start.hidden = true;
    waitForVideo();
    if (!video.hasAttribute('src')) video.src = `${MEDIA}.mp4?v=${MEDIA_VERSION}`;
    await video.play();
    clearTimeout(loadTimer);
  }

  function showStart() {
    if (!active) return;
    clearTimeout(loadTimer);
    sound.hidden = true;
    start.hidden = false;
  }

  function onPlaying() {
    clearTimeout(loadTimer);
    sound.hidden = false;
  }

  function updateSoundLabel() {
    sound.textContent = video.muted ? 'Activar sonido' : 'Silenciar';
    sound.className = video.muted ? 'is-muted' : '';
  }

  function playWithSound() {
    // Keep play() inside the click so mobile browsers can authorize audible playback.
    void begin(false).catch(showStart);
  }

  function toggleSound() {
    if (video.muted) {
      playWithSound();
      return;
    }
    video.muted = true;
    updateSoundLabel();
  }

  // On a phone the picture is the easiest target: a tap turns the sound on, never off.
  function tapVideo() {
    if (video.muted || !start.hidden) playWithSound();
  }

  function closeIfHidden() {
    if (document.hidden) finish();
  }

  function finish() {
    if (!active) return;
    active = false;
    clearTimeout(loadTimer);
    const returnFocus = panel.contains(document.activeElement);
    start.removeEventListener('click', playWithSound);
    sound.removeEventListener('click', toggleSound);
    video.removeEventListener('click', tapVideo);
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
