// The conductor's punch, as a one-weight outline seen from the side: a slotted
// jaw with a round sight-opening, a pivot, and two handles. Drawn for this page
// after the general arrangement in US patent 736,116 (1903). It has no face.
//
// The sight-opening is centred on DIE, so the page can place that point over
// the spot on a ticket where the hole belongs.

export const PUNCH_W = 496;
export const PUNCH_H = 176;
export const DIE = { x: 52, y: 110 };

export function Punch({
  x,
  y,
  scale,
  closed,
  ready,
}: {
  x: number;
  y: number;
  scale: number;
  closed: boolean;
  ready: boolean;
}) {
  return (
    <svg
      className={`punch${closed ? " closed" : ""}${ready ? " ready" : ""}`}
      viewBox={`0 0 ${PUNCH_W} ${PUNCH_H}`}
      width={PUNCH_W}
      height={PUNCH_H}
      aria-hidden="true"
      focusable="false"
      style={{
        transform: `translate(${x - DIE.x * scale}px, ${y - DIE.y * scale}px) scale(${scale})`,
      }}
    >
      {/* fixed member: jaw, sight-opening, lower handle */}
      <path
        fillRule="evenodd"
        d="M6,110 A46,46 0 0 1 52,64 L142,80 L202,92 L222,116 L472,132 A14,14 0 0 1 472,160 L202,146 L112,150 L52,156 A46,46 0 0 1 6,110 Z M82,110 A30,30 0 1 0 22,110 A30,30 0 1 0 82,110 Z"
      />
      {/* the sawn slot the card slides into */}
      <path className="slot" d="M82,110 L150,110" />
      {/* moving handle */}
      <path
        className="handle"
        d="M172,84 L212,80 L472,80 A14,14 0 0 1 472,108 L212,108 L172,112 Z"
      />
      <circle cx="192" cy="102" r="7" />
    </svg>
  );
}
