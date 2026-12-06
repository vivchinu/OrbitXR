// Launch-site picker: compact 5-site strip + poke-able globe pins.

import { Panel, UI } from './Panel.js';
import { LAUNCH_SITES, LAUNCH_SITE_IDS } from '../sim/index.js';

const SHORT = { kennedy: 'Kennedy', baikonur: 'Baikonur', sriharikota: 'Sriharikota', tanegashima: 'Tanegashima', kourou: 'Kourou' };

export class SitePicker extends Panel {
  constructor({ getSelected, onSelect }) {
    super({ width: 0.3, height: 0.07, name: 'sitePicker' });
    this.getSelected = getSelected;
    this.onSelect = onSelect;
    const n = LAUNCH_SITE_IDS.length;
    const w = (this.wmm - 8 - (n - 1) * 1.5) / n;
    this.btns = LAUNCH_SITE_IDS.map((id, i) =>
      this.addButton({ id, label: SHORT[id], x: 4 + i * (w + 1.5), y: 16, w, h: 16, size: 0.3, onPress: () => onSelect(id) }),
    );
    this.lastSel = null;
  }

  /** Register globe pins with the poke interactor. */
  registerPins(poke, pins) {
    for (const [id, pin] of pins) poke.addObject(pin, () => this.onSelect(id), 0.014);
  }

  drawContent(ctx) {
    const site = LAUNCH_SITES[this.getSelected()];
    this.text(ctx, 'LAUNCH SITE', 5, 10, { size: 3.6, color: UI.dim, weight: 700 });
    if (site) {
      this.text(ctx, `${site.name}`, 5, 44, { size: 4.4, weight: 600 });
      this.text(ctx, `${Math.abs(site.lat).toFixed(2)}°${site.lat >= 0 ? 'N' : 'S'}  ${Math.abs(site.lon).toFixed(2)}°${site.lon >= 0 ? 'E' : 'W'}`, 5, 54, { size: 3.8, color: UI.dim, mono: true });
      this.text(ctx, site.location ?? '', 5, 63, { size: 3.4, color: UI.dim });
    }
  }

  update(now) {
    const sel = this.getSelected();
    if (sel !== this.lastSel) {
      this.lastSel = sel;
      this.btns.forEach((b) => (b.active = b.id === sel));
      this.dirty = true;
    }
    super.update(now);
  }
}
