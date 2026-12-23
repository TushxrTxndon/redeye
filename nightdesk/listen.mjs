import { lengthInWords, playTime } from './replay.mjs';

/** The link in the briefing leads to the player. With the script it is a button for that same player. */
function toButton(document, link) {
  const button = document.createElement('button');
  Object.assign(button, { type: 'button', id: link.id, className: link.className, textContent: link.textContent });
  link.replaceWith(button);
  return button;
}

/** Puts one large button in the place of the browser's own player, and one in the briefing. Without a recording there is nothing to do. */
export function startListening(document) {
  const [listen, recording, length, link] = ['listen', 'recording', 'length', 'hear'].map((id) => document.getElementById(id));
  if (!listen || !recording) return;
  const buttons = [listen, link && toButton(document, link)].filter(Boolean).map((button) => ({ button, name: button.textContent }));
  const [{ name }, brief] = buttons;
  let size = length.textContent;
  let hasFailed = false;

  function wordNow() {
    if (hasFailed) return 'Cannot play the announcement';
    return recording.paused ? null : 'Pause the announcement';
  }

  /** Both buttons read the state from the one player, so they cannot differ. */
  function show() {
    const word = wordNow();
    for (const each of buttons) each.button.textContent = word ?? each.name;
    length.textContent = hasFailed ? 'This browser cannot play the recording.' : size;
  }

  function setFailed(value) {
    hasFailed = value;
    show();
  }

  function measure() {
    if (!Number.isFinite(recording.duration)) return;
    size = `Length ${playTime(recording.duration)}`;
    if (brief) brief.name = `${name}, ${lengthInWords(recording.duration)}`;
    show();
  }

  function toggle() {
    // After a failure the browser does not count the player as paused, and it tries again only with a new start.
    if (hasFailed) recording.load();
    if (!hasFailed && !recording.paused) {
      recording.pause();
      return;
    }
    // A pause before the first sound ends the wait with an error too.
    recording.play().catch((error) => { if (error.name !== 'AbortError') setFailed(true); });
  }

  for (const { button } of buttons) button.addEventListener('click', toggle);
  for (const event of ['pause', 'ended']) recording.addEventListener(event, show);
  recording.addEventListener('play', () => setFailed(false));
  recording.addEventListener('error', () => setFailed(true));
  recording.addEventListener('loadedmetadata', measure);
  measure();
  recording.hidden = true;
  listen.hidden = false;
}
