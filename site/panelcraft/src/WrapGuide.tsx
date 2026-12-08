import type {WrapSide} from './bendTrials';
import {t} from './i18n';

const wood = '#dcba8c';
const edge = '#765944';
const facing = '#fbfaf4';
const guide = '#98b3ae';
const arrow = '#24675e';

export function WrapGuide({side}: {side: WrapSide}) {
  const lanes = Array.from({length: 10}, (_, i) => i);
  // One full row and five dashes. Exaggerate the step height for legibility.
  const steps = lanes.map((i) => 'H' + (10 + (i + 1) * 10) + (i < 9 ? 'v-1' : '')).join('');
  return (
    <div className="wrap-guide">
      <figure>
        <svg
          viewBox="0 0 120 66"
          role="img"
          aria-label={t('Facing seated against the backstop with the holes aligned')}
        >
          <path fill={wood} d="M12 9H112V57H12z" />
          <path fill={facing} stroke={edge} d="M17 15H102V51H17z" />
          <path fill={guide} stroke={edge} d="M11 7H17V59H11zM17 9H98V14H17zM17 52H98V57H17z" />
          <circle cx="32" cy="33" r="6" fill="#584736" stroke={edge} />
          <path d="M87 33H53m6-5-6 5 6 5" fill="none" stroke={arrow} strokeWidth="2" />
        </svg>
        <figcaption>
          {t(
            'Cut the stepped gauge from your facing at 100%. Seat its square end against the backstop of the bend radius jig. Align one edge with the side guide and check that both holes line up.',
          )}
        </figcaption>
      </figure>
      <figure>
        <svg viewBox="0 0 120 66" role="img" aria-label={t('Facing following the curve of the MDF strip')}>
          <path d="M18 22H58A28 28 0 0 1 86 50V60" fill="none" stroke={edge} strokeWidth="8" />
          <path d="M18 22H58A28 28 0 0 1 86 50V60" fill="none" stroke={wood} strokeWidth="6" />
          <path
            d={side === 'outer' ? 'M18 17H58A33 33 0 0 1 91 50V60' : 'M18 27H58A23 23 0 0 1 81 50V60'}
            fill="none"
            stroke={arrow}
            strokeWidth="2"
          />
          <path d="M58 6A44 44 0 0 1 101 40m-5-5 5 5 3-6" fill="none" stroke={arrow} strokeWidth="2" />
          <path fill={guide} stroke={edge} d="M13 11H18V33H13z" />
        </svg>
        <figcaption>
          {t(
            'Smooth the facing around the marked face without pulling. If it slips, fit the keeper lightly and check the backstop and hole again.',
          )}
        </figcaption>
      </figure>
      <figure>
        <svg
          viewBox="0 0 120 66"
          role="img"
          aria-label={t('One full row and five exposed dashes at the stepped edge')}
        >
          <rect x="10" y="6" width="100" height="54" fill={wood} stroke={edge} />
          {[18, 28, 38, 48].map((y) =>
            lanes.map((i) => (
              <path key={y + '-' + i} d={`M${12 + i * 10} ${y}h6`} stroke="#493321" strokeWidth="1" />
            )),
          )}
          <path d={'M10 32.5' + steps + 'V60H10Z'} fill={facing} stroke={edge} strokeWidth=".5" />
        </svg>
        <figcaption>
          {t(
            'Count each full row as 10, then add the exposed dashes in the next row. One row plus five gives 15 dashes and a +1.0 mm correction.',
          )}
        </figcaption>
      </figure>
    </div>
  );
}
