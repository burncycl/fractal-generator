// Named flame styles: the first five styles on a seed range. (The styles added
// later are in flameStyles.test.ts — see flameStyles.shared.ts for the split.)

import { FLAME_STYLES } from '../src/flame/randomizeFlame.js';
import { describeSeedRange } from './flameStyles.shared.js';

describeSeedRange(FLAME_STYLES.slice(0, 5));
