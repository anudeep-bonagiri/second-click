// One reset link drawn as a card ticket at 57 by 31. Flat shapes, one ink
// weight. A hole is cut with an SVG mask and shows what lies under the card:
// ink for a use that was allowed, red for a use that should have been refused.

export const TICKET_W = 570;
export const TICKET_H = 310;
export const HOLE_R = 27;
// Where the punch lands, in ticket units. The first use is nearest the edge.
export const HOLES = [
  { x: 490, y: 112 },
  { x: 414, y: 112 },
];

export interface Hole {
  wrong: boolean;
}

export interface TicketFace {
  uid: string;
  serial: string | null;
  issued: string | null;
  email: string | null;
  title: string;
  rule: string[];
  holes: Hole[];
  // The word along the bottom edge: what to do next, or how it ended.
  state: string;
  proven: boolean;
  voided: boolean;
  // Show a faint ring where the next punch would land.
  guide: number | null;
}

export function TicketArt(t: TicketFace) {
  const maskId = `cut-${t.uid}`;
  return (
    <svg
      className="ticket-art"
      viewBox={`0 0 ${TICKET_W} ${TICKET_H}`}
      aria-hidden="true"
      focusable="false"
    >
      <mask id={maskId}>
        <rect width={TICKET_W} height={TICKET_H} fill="#fff" />
        {t.holes.map((_, i) => (
          <circle key={i} cx={HOLES[i].x} cy={HOLES[i].y} r={HOLE_R} fill="#000" />
        ))}
      </mask>

      {/* what shows through each hole */}
      {t.holes.map((h, i) => (
        <circle
          key={i}
          cx={HOLES[i].x}
          cy={HOLES[i].y}
          r={HOLE_R + 2}
          className={h.wrong ? "through wrong" : "through"}
        />
      ))}

      <g mask={`url(#${maskId})`}>
        <rect x="2.5" y="2.5" width={TICKET_W - 5} height={TICKET_H - 5} className="card" />
        <line x1="72" y1="2.5" x2="72" y2={TICKET_H - 2.5} className="rule" />
        <text className="stub" transform={`translate(48 ${TICKET_H / 2}) rotate(-90)`} textAnchor="middle">
          RESET LINK
        </text>

        <text x="94" y="50" className="typed bold">
          {t.serial ? `No ${t.serial}` : "No ...."}
          <tspan className="typed" dx="14">
            {t.issued ? `issued ${t.issued}` : "being issued"}
          </tspan>
        </text>
        <text x="92" y="120" className="big">
          {t.title}
        </text>
        <text x="94" y="160" className="typed">
          {t.email ? `to ${t.email}` : ""}
        </text>
        {t.rule.map((line, i) => (
          <text key={i} x="94" y={196 + i * 26} className="cond">
            {line}
          </text>
        ))}
        <text x="92" y="276" className={t.proven ? "state proven" : "state"}>
          {t.state}
        </text>
      </g>

      {/* hole edges, drawn over the cut so the outline stays hard */}
      {t.holes.map((_, i) => (
        <circle key={i} cx={HOLES[i].x} cy={HOLES[i].y} r={HOLE_R} className="edge" />
      ))}
      {t.guide !== null && (
        <circle cx={HOLES[t.guide].x} cy={HOLES[t.guide].y} r={HOLE_R} className="guide" />
      )}

      {t.voided && (
        <g className="void">
          <rect x="296" y="178" width="252" height="108" />
          <text x="422" y="263" textAnchor="middle">
            VOID
          </text>
        </g>
      )}
    </svg>
  );
}
