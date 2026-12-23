import { darknessAt, faceTo, glide, isPowerOut, layoutOf, moveTo, planesAt, spotsAt } from './places.mjs';
import { lengthOf } from './replay.mjs';

const GLIDE_MS = 900;
const DIM = 0.55; // how much of the dark of the sky lies on the ground
const OUT_DIM = 0.8;

const isSame = (a, b) => a.x === b.x && a.y === b.y && a.scale === b.scale && a.isLeft === b.isLeft;

/** One plane, which glides from where it is to where it has to be. */
function createPlane(element, layout) {
  const hull = element.querySelector('.hull');
  let [from, at, to, spent] = [null, null, null, GLIDE_MS];

  function put(spot) {
    at = spot;
    element.setAttribute('transform', moveTo(spot));
    hull.setAttribute('transform', faceTo(spot));
  }

  function hide() {
    element.setAttribute('hidden', '');
    to = null;
  }

  return {
    send(spot, plane, isStill) {
      if (!spot) {
        hide();
        return;
      }
      element.dataset.place = plane.place;
      // A plane that was not there yet comes in from the right.
      const start = to ? at : { ...spot, x: layout.width + 80, y: spot.y - 60 };
      if (!to) element.removeAttribute('hidden');
      if (isStill) {
        [to, spent] = [spot, GLIDE_MS];
        put(spot);
      } else if (!to || !isSame(to, spot)) {
        [from, to, spent] = [start, spot, 0];
        put(start);
      }
    },
    /** Returns whether it is still on its way. */
    turn(elapsed) {
      if (!to || spent >= GLIDE_MS) return false;
      spent = Math.min(GLIDE_MS, spent + elapsed);
      const isThere = spent === GLIDE_MS;
      put(isThere ? to : glide(from, to, spent / GLIDE_MS));
      return !isThere;
    },
  };
}

/** One crop of the picture. The words and numbers on its signs are those of the build whenever the night is over. */
function createCrop(svg, ends) {
  const all = (selector) => [...svg.querySelectorAll(selector)];
  const layout = layoutOf(svg.dataset.crop, ends.map(([, place]) => place));
  const planes = all('[data-plane]').map((element) => createPlane(element, layout));
  const signs = all('[data-count]').map((element) => ({ element, place: element.dataset.count, atEnd: element.textContent }));
  const [darks, shades, extras] = [all('[data-dark]'), all('[data-shade]'), all('.extra')];

  function count(shown) {
    for (const { element, place } of signs) {
      const here = shown.filter((plane) => plane?.place === place && (place !== 'stack' || plane.tone === 'holding'));
      element.textContent = String(here.length);
    }
  }

  return {
    show({ shown, darkness, isOut, isOver, isStill }) {
      spotsAt(layout, shown).forEach((spot, index) => planes[index].send(spot, shown[index], isStill));
      count(shown);
      for (const extra of extras) extra.setAttribute('opacity', isOver ? '1' : '0');
      if (isOver) for (const { element, atEnd } of signs) element.textContent = atEnd;
      for (const dark of darks) dark.setAttribute('opacity', String(darkness));
      for (const shade of shades) shade.setAttribute('opacity', String(isOut ? OUT_DIM : Math.round(darkness * DIM * 100) / 100));
      svg.dataset.lights = isOut ? 'out' : 'on';
    },
    turn: (elapsed) => planes.map((plane) => plane.turn(elapsed)).includes(true),
  };
}

/** Moves the airfield that the build has drawn. */
export function createPicture(document, { moments, ends }) {
  const crops = [...document.querySelectorAll('[data-crop]')].map((svg) => createCrop(svg, ends));
  const end = lengthOf(moments);
  return {
    show({ last, time }, cue, isStill) {
      const view = {
        shown: planesAt(moments, cue, ends), darkness: darknessAt(moments, time), isOut: isPowerOut(moments, last, cue), isOver: cue >= end, isStill,
      };
      for (const crop of crops) crop.show(view);
    },
    turn: (elapsed) => crops.map((crop) => crop.turn(elapsed)).includes(true),
  };
}
