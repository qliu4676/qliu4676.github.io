'use strict';

const $ = id => document.getElementById(id);
const {clouds, cuts} = footprints;
const fmt = n => Number(n.toFixed(5)).toString();
const percent = n => n ? (n < .1 ? n.toFixed(3) : n.toFixed(1)) + '%' : '0%';
const coordinates = (ra, dec) => 'RA ' + ra.toFixed(4) + '°  Dec ' + (dec < 0 ? '' : '+') + dec.toFixed(4) + '°';
const fieldButtons = new Map();
let cloudName, current, active;
let copyTimer;

function polygon(group, vertices, style) {
  const shape = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
  shape.setAttribute('points', vertices.map(p => p.join(',')).join(' '));
  shape.setAttribute('class', style);
  group.append(shape);
  return shape;
}

function drawOutline(group, vertices) {
  polygon(group, vertices, 'under');
  polygon(group, vertices, 'edge');
}

function drawMap() {
  const [width, height] = current.size;
  $('sky').style.aspectRatio = width + '/' + height;
  $('map').setAttribute('viewBox', '0 0 ' + width + ' ' + height);
  $('loading').textContent = 'Loading radiance map…';
  $('loading').hidden = false;
  $('dust').src = cloudName + '.png';
  $('low').textContent = current.stretch[0].toFixed(2);
  $('high').textContent = current.stretch[1].toFixed(2);
  $('frameInfo').textContent = cloudName + '  ·  ' + current.degrees.map(d => fmt(d) + '°').join(' × ') +
    '  ·  ICRS ' + current.ra.toFixed(4) + '°, +' + current.dec.toFixed(4) + '°';

  for (const id of ['faint', 'mosaic', 'focus', 'markers', 'gaps']) $(id).replaceChildren();
  for (const field of current.fields) drawOutline($('faint'), field.poly);
  for (const gap of current.gaps) polygon($('gaps'), gap, 'missing').setAttribute('fill', 'url(#stripes)');
  drawOutline($('mosaic'), current.frame);
  for (const p of current.points) {
    const marker = document.createElement('i');
    if (p.alt) marker.className = 'alt';
    marker.style.left = (100 * p.xy[0] / width) + '%';
    marker.style.top = (100 * p.xy[1] / height) + '%';
    $('markers').append(marker);
  }
  $('altLegend').hidden = !current.points.some(p => p.alt);
  $('gapLegend').hidden = !current.gaps.length;
  resetReadout();
  updateScale();
}

function updateScale() {
  $('scale').querySelector('i').style.width =
    ($('sky').clientWidth / (current.size[0] * current.pixelDeg)) + 'px';
}

function resetReadout() {
  $('readout').textContent = coordinates(current.ra, current.dec);
}

// Inverse north-up TAN projection. The cursor is measured from the displayed frame centre.
function skyCoordinates(event) {
  const rect = $('sky').getBoundingClientRect();
  const rad = Math.PI / 180;
  const x = (.5 - (event.clientX - rect.left) / rect.width) * current.size[0] * current.pixelDeg * rad;
  const y = (.5 - (event.clientY - rect.top) / rect.height) * current.size[1] * current.pixelDeg * rad;
  const dec0 = current.dec * rad;
  const den = Math.cos(dec0) - y * Math.sin(dec0);
  const ra = current.ra + Math.atan2(x, den) / rad;
  const dec = Math.atan2(Math.sin(dec0) + y * Math.cos(dec0), Math.hypot(x, den)) / rad;
  $('readout').textContent = coordinates((ra + 360) % 360, dec);
}

function listFields() {
  fieldButtons.clear();
  $('planned').replaceChildren();
  $('other').replaceChildren();
  $('extras').open = false;
  const kept = current.fields.filter(f => f.keep).length;
  $('keptLabel').textContent = 'In plan (' + kept + ')';
  $('othersLabel').textContent = 'Other fields in view (' + (current.fields.length - kept) + ')';
  $('extras').hidden = current.fields.length === kept;
  $('coverage').textContent = 'The ' + kept + ' planned fields cover ' +
    (current.covered === 100 ? '100' : current.covered.toFixed(2)) + '% of the mosaic together.';
  $('notice').hidden = !current.gaps.length;
  $('notice').textContent = current.gaps.length ? 'Hatching marks the gap outside the planned fields.' : '';
  for (const field of current.fields) {
    const key = document.createElement('button');
    key.type = 'button';
    key.append(field.id);
    key.setAttribute('aria-pressed', 'false');
    key.setAttribute('aria-label', field.id + ', ' + percent(field.pct) + ' of mosaic');
    const share = document.createElement('span');
    share.textContent = percent(field.pct);
    key.append(share);
    key.addEventListener('click', () => {
      navigate(cloudName, active === field ? null : field.id);
      const rect = $('sky').getBoundingClientRect();
      if (active && (rect.top < 0 || rect.bottom > innerHeight)) {
        $('sky').scrollIntoView({block: 'nearest'});
      }
    });
    $(field.keep ? 'planned' : 'other').append(key);
    fieldButtons.set(field.id, key);
  }
}

function highlight(field) {
  active = field;
  for (const [id, button] of fieldButtons) button.setAttribute('aria-pressed', String(field?.id === id));
  $('focus').replaceChildren();
  $('selection').replaceChildren();
  $('clear').disabled = !field;
  $('mapLabel').hidden = !field;
  $('mapTitle').textContent = cloudName + ' on Planck dust radiance with ' +
    current.fields.length + ' nominal UW fields and ' + current.points.length +
    (current.points.length === 1 ? ' marked position.' : ' marked positions.');
  if (!field) {
    const overview = document.createElement('strong');
    overview.textContent = current.fields.length + ' UW fields in view';
    $('selection').append(overview, 'Each faint outline marks a survey field. Choose a field below to highlight it and see its centre.');
    return;
  }
  if (!field.keep) $('extras').open = true;
  drawOutline($('focus'), field.poly);
  // Keep the label away from the highlighted field, especially in the corners.
  const centreX = field.poly.reduce((sum, p) => sum + p[0], 0) / field.poly.length;
  $('mapLabel').classList.toggle('right', centreX < current.size[0] / 2);
  $('mapLabel').textContent = field.id + ' · ' + percent(field.pct) + (field.keep ? '' : ' · Outside plan');
  $('mapTitle').textContent += ' Highlighted ' + field.id + ' covers ' + percent(field.pct) + ' of the mosaic.';
  const label = document.createElement('strong');
  label.textContent = field.id + (field.keep ? ' · In plan' : ' · Outside plan');
  const coord = document.createElement('div');
  coord.className = 'numeric';
  coord.textContent = coordinates(field.ra, field.dec);
  const note = document.createElement('div');
  if (field.pct === 0) {
    note.textContent = 'Visible in the surrounding sky, outside the mosaic.';
  } else {
    const strip = field.aspect >= cuts.strip_ratio;
    const min = strip ? cuts.strip_pct : cuts.min_pct;
    note.textContent = 'Overlap ' + percent(field.pct) + ' · ' + field.aspect.toFixed(2) + ':1' +
      (strip ? ' strip' : '') + ' · ' + min + '% minimum';
  }
  $('selection').append(label, coord, note);
  if (field.pct > 0) {
    const hits = document.createElement('div');
    hits.textContent = field.rows.length ? 'Sheet ' + (field.rows.length > 1 ? 'rows ' : 'row ') +
      field.rows.join(', ').replace(/(\d+)alt/g, '$1 alt') : 'Mosaic margin only';
    $('selection').append(hits);
  }
}

function show(name, id) {
  if (!Object.hasOwn(clouds, name)) name = 'MBM54';
  if (name !== cloudName) {
    cloudName = name;
    current = clouds[name];
    for (const button of $('targets').children) {
      button.setAttribute('aria-pressed', String(button.textContent === name));
    }
    drawMap();
    listFields();
  }
  highlight(current.fields.find(f => f.id === id) || null);
  $('copy').querySelector('span').textContent = 'Copy view link';
}

function navigate(name, id) {
  const hash = '#' + name + (id ? '/' + id : '');
  if (location.hash !== hash) location.hash = hash;
  show(name, id);
}

function fromLink() {
  const [name, id] = location.hash.slice(1).split('/');
  if (name !== cloudName || id !== active?.id) show(name, id);
}

$('dust').addEventListener('load', () => { $('loading').hidden = true; });
$('dust').addEventListener('error', () => { $('loading').textContent = 'Radiance map unavailable'; });
$('sky').addEventListener('pointermove', skyCoordinates);
$('sky').addEventListener('pointerleave', resetReadout);
for (const button of $('targets').children) {
  button.addEventListener('click', () => navigate(button.textContent, null));
}
$('clear').addEventListener('click', () => navigate(cloudName, null));
$('copy').addEventListener('click', async () => {
  const link = location.href.split('#')[0] + '#' + cloudName + (active ? '/' + active.id : '');
  try {
    await navigator.clipboard.writeText(link);
    const label = $('copy').querySelector('span');
    label.textContent = 'Link copied';
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => { label.textContent = 'Copy view link'; }, 2000);
  } catch {
    window.prompt('Copy this link to share the current view', link);
  }
});
$('rule').textContent = 'The plan includes overlaps of at least ' + cuts.min_pct + '%, or ' +
  cuts.strip_pct + '% for strips. A strip has a minimum-area bounding rectangle at least ' +
  cuts.strip_ratio + ' times as long as it is wide.';
window.addEventListener('hashchange', fromLink);
fromLink();
new ResizeObserver(updateScale).observe($('sky'));
