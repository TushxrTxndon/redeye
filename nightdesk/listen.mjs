import { playTime } from './replay.mjs';

/** Puts one large button in the place of the browser's own player. Without a recording there is nothing to do. */
export function startListening(document) {
  const [button, recording, length] = ['listen', 'recording', 'length'].map((id) => document.getElementById(id));
  if (!button || !recording) return;
  const name = button.textContent;

  const show = () => { button.textContent = recording.paused ? name : 'Pause the announcement'; };
  function measure() {
    if (Number.isFinite(recording.duration)) length.textContent = `Length ${playTime(recording.duration)}`;
  }

  button.addEventListener('click', () => {
    if (recording.paused) recording.play().catch(() => { length.textContent = 'This browser cannot play the recording.'; });
    else recording.pause();
  });
  for (const event of ['play', 'pause', 'ended']) recording.addEventListener(event, show);
  recording.addEventListener('loadedmetadata', measure);
  measure();
  recording.hidden = true;
  button.hidden = false;
}
