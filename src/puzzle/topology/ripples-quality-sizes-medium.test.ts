import { describeRipplesSizes } from '../../test-helpers/ripples-quality.js';

describeRipplesSizes(pieceCount => pieceCount >= 96 && pieceCount < 192);
