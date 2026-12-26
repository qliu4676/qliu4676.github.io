'use strict';

const $ = id => document.getElementById(id);
const {clouds} = footprints;
const fmt = n => Number(n.toFixed(5)).toString();
const percent = n => n ? (n < .1 ? n.toFixed(3) : n.toFixed(1)) + '%' : '0%';
const coordinates = (ra, dec) => 'RA ' + ra.toFixed(4) + '°  Dec ' + (dec < 0 ? '' : '+') + dec.toFixed(4) + '°';
const fieldButtons = new Map();
let cloudName, current, active;
let singleLayer = 'original';
let fitted = false;
let frame;
const images = ['dust', 'original', 'infilled'];
// Keep each view's preference while switching clouds or comparing RGB images.
const guideVisibility = {planck: true, rgb: false};
const viewMode = () => $('rgb').checked ? 'rgb' : 'planck';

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
  // The FITS image edges are projected into the same TAN plane as the field polygons.
  const [[left, bottom], , [right, top]] = current.frame;
  frame = {left, top, width: right - left, height: bottom - top};
  Object.assign($('optical').style, {
    left: 100 * left / width + '%', top: 100 * top / height + '%',
    width: 100 * frame.width / width + '%', height: 100 * frame.height / height + '%'
  });
  $('map').setAttribute('viewBox', '0 0 ' + width + ' ' + height);
  $('dust').src = cloudName + '.png?v=2';
  const zoom = Math.max(...current.degrees) > 5 ? 7 : 8;
  const params = new URLSearchParams({ra: current.ra, dec: current.dec, layer: 'ls-dr9', zoom});
  $('legacy').href = 'https://www.legacysurvey.org/viewer?' + params;
  $('legacy').title = 'View ' + cloudName + ' in the DESI Legacy Survey Viewer';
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
  refreshLayers();
}

function loadingStatus() {
  const visible = images.map($).filter(im => !im.hidden &&
    (im === $('dust') ? !$('radiance').hidden : $('opacity').valueAsNumber > 0));
  const failed = visible.find(im => im.complete && !im.naturalWidth);
  const waiting = visible.find(im => !im.complete);
  $('loading').hidden = !(failed || waiting);
  if (failed || waiting) {
    const name = (failed || waiting).id === 'dust' ? 'Planck' : 'RGB';
    $('loading').textContent = failed ? name + ' unavailable' : 'Loading ' + name + '…';
  }
}

function updateGuides() {
  const visible = guideVisibility[viewMode()];
  $('guides').checked = visible;
  $('viewer').classList.toggle('hideGuides', !visible);
  $('mapTitle').textContent = cloudName + (visible ? ' with ' +
    current.fields.length + ' nominal UW fields and ' + current.points.length +
    (current.points.length === 1 ? ' marked position.' : ' marked positions.') : ' mosaic footprint.');
  if (active) {
    $('mapTitle').textContent += ' Highlighted ' + active.id + ' covers ' + percent(active.pct) + ' of the mosaic.';
  }
}

function updateOpacity() {
  const pct = $('opacity').valueAsNumber;
  // Composite the split pair once so the left side never blends with the right.
  $('rgbImages').style.opacity = pct / 100;
  $('opacityValue').textContent = pct + '%';
  $('opacity').setAttribute('aria-valuetext', pct + '%');
  $('radiance').hidden = fitted && pct === 100;
  loadingStatus();
}

function refreshLayers() {
  const enabled = $('rgb').checked;
  const compare = $('compare').checked;
  if (!enabled) fitted = false;
  $('optical').hidden = !enabled;
  $('adjustments').hidden = !enabled;
  updateGuides();
  $('single').hidden = !enabled || compare;
  $('mix').hidden = $('divider').hidden = !compare;
  $('zoom').hidden = !enabled;
  $('optical').classList.toggle('comparing', compare);
  for (const layer of ['original','infilled']) {
    const im = $(layer);
    im.hidden = !enabled || (!compare && singleLayer !== layer);
    const url = 'rgb/' + cloudName + '-' + layer + '.jpg';
    if (im.getAttribute('src') !== url) {
      im.removeAttribute('src');
      if (!im.hidden) im.src = url;
    }
  }
  $('showOriginal').setAttribute('aria-pressed', String(singleLayer === 'original'));
  $('showInfilled').setAttribute('aria-pressed', String(singleLayer === 'infilled'));
  updateCrop();
  updateSplit();
}

function updateCrop() {
  const [width,height] = current.size;
  const box = fitted ? frame : {left:0, top:0, width, height};
  $('viewer').style.setProperty('--aspect', box.width / box.height);
  Object.assign($('plane').style, {
    width: 100 * width / box.width + '%', height: 100 * height / box.height + '%',
    left: -100 * box.left / box.width + '%', top: -100 * box.top / box.height + '%'
  });
  $('zoom').textContent = fitted ? 'Full field' : 'Fit mosaic';
  $('zoom').setAttribute('aria-pressed', String(fitted));
  updateOpacity();
  updateScale();
}

function updateSplit() {
  const pct = $('split').value;
  $('optical').style.setProperty('--cut', pct + '%');
  $('split').setAttribute('aria-valuetext', Math.round(pct) + '% Original, ' + (100-Math.round(pct)) + '% Infilled');
}

function updateScale() {
  $('scale').querySelector('i').style.width =
    ($('plane').getBoundingClientRect().width / (current.size[0] * current.pixelDeg)) + 'px';
}

function resetReadout() {
  $('readout').textContent = coordinates(current.ra, current.dec);
}

// Inverse north-up TAN projection. The cursor is measured from the displayed frame centre.
function skyCoordinates(event) {
  const rect = $('plane').getBoundingClientRect();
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
  $('included').replaceChildren();
  $('other').replaceChildren();
  $('extras').open = false;
  const kept = current.fields.filter(f => f.keep).length;
  $('keptLabel').textContent = 'Used in mosaic (' + kept + ')';
  $('othersLabel').textContent = 'Other fields in view (' + (current.fields.length - kept) + ')';
  $('extras').hidden = current.fields.length === kept;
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
    $(field.keep ? 'included' : 'other').append(key);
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
  updateGuides();
  if (!field) {
    const overview = document.createElement('strong');
    overview.textContent = current.fields.length + ' UW fields in view';
    $('selection').append(overview);
    return;
  }
  if (!field.keep) $('extras').open = true;
  if (fitted && !field.pct) {
    fitted = false;
    updateCrop();
  }
  drawOutline($('focus'), field.poly);
  // Keep the label away from the highlighted field, especially in the corners.
  const centreX = field.poly.reduce((sum, p) => sum + p[0], 0) / field.poly.length;
  $('mapLabel').classList.toggle('right', centreX < current.size[0] / 2);
  $('mapLabel').textContent = field.id + ' · ' + percent(field.pct);
  const label = document.createElement('strong');
  label.textContent = field.id + (field.keep ? ' · In mosaic' : ' · Other field');
  const coord = document.createElement('div');
  coord.className = 'numeric';
  coord.textContent = coordinates(field.ra, field.dec);
  $('selection').append(label, coord);
}

function show(name, id) {
  if (!Object.hasOwn(clouds, name)) name = 'MBM53';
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

for (const id of images) {
  $(id).addEventListener('load', loadingStatus);
  $(id).addEventListener('error', loadingStatus);
}
$('rgb').addEventListener('change', () => {
  if (!$('rgb').checked) $('compare').checked = false;
  refreshLayers();
});
$('compare').addEventListener('change', () => {
  if ($('compare').checked) $('rgb').checked = true;
  refreshLayers();
});
for (const layer of ['Original', 'Infilled']) {
  $('show' + layer).addEventListener('click', () => {
    singleLayer = layer.toLowerCase();
    refreshLayers();
  });
}
$('zoom').addEventListener('click', () => {
  fitted = !fitted;
  if (fitted && active?.pct === 0) navigate(cloudName, null);
  updateCrop();
});
$('guides').addEventListener('change', () => {
  guideVisibility[viewMode()] = $('guides').checked;
  updateGuides();
});
$('opacity').addEventListener('input', updateOpacity);
$('split').addEventListener('input', updateSplit);
function drag(event) {
  const rect = $('optical').getBoundingClientRect();
  $('split').value = 100 * (event.clientX - rect.left) / rect.width;
  updateSplit();
}
$('optical').addEventListener('pointerdown', event => {
  if (!$('compare').checked || !event.isPrimary || event.button !== 0) return;
  $('optical').setPointerCapture(event.pointerId);
  drag(event);
});
$('optical').addEventListener('pointermove', event => {
  if ($('compare').checked && $('optical').hasPointerCapture(event.pointerId)) drag(event);
});
$('sky').addEventListener('pointermove', skyCoordinates);
$('sky').addEventListener('pointerleave', resetReadout);
for (const button of $('targets').children) {
  button.addEventListener('click', () => navigate(button.textContent, null));
}
$('clear').addEventListener('click', () => navigate(cloudName, null));
window.addEventListener('hashchange', fromLink);
fromLink();
new ResizeObserver(updateScale).observe($('sky'));
