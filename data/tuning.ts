/** Every number the game is tuned by. To add some: data/tuning.d/README.md. */
import { composeTuning } from './compose-tuning.js';
import shared from './sim.json';
import * as pieces from './tuning.d/index.js';

type Pieces = typeof pieces;

export default composeTuning<typeof shared | Pieces[keyof Pieces]>(shared, ...Object.values(pieces));
