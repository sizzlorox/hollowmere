/** Keeps the camp's log (Town.campLog: tents struck and pitched) in the save. */
import { isTownLog } from '../town-note.js';
import { registerTownSystem, TICK_ORDER } from '../town-registry.js';

const NAME = 'campLog';

registerTownSystem({
  name: NAME,
  order: TICK_ORDER.lifecycle,
  create: (town) => ({
    name: NAME,
    saved: {
      key: NAME,
      take: () => [...town.campLog],
      read: (saved = []) => {
        if (!isTownLog(saved)) throw new RangeError('settlement.setState: campLog is malformed');
        const log = [...saved];
        return () => {
          town.campLog = log;
        };
      },
    },
  }),
});
