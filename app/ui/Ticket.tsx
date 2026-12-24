// One reset link drawn as a card ticket, 57.2 by 31. Everything printed on it
// comes from the practice app's own answers: the serial is the first and last
// four characters of the real token, each request line is a real use, and a
// hole is there only because that use ended in a login.

export const TICKET_W = 572;
export const TICKET_H = 310;
// Where the die lands, first use and second use. The right end goes into the gate first.
export const HOLES = [
  { x: 430, y: 72 },
  { x: 506, y: 72 },
] as const;
export const HOLE_R = 27;

export interface TicketFace {
  title: string;
  // The one instruction, printed on the ticket while it can still be pushed.
  prompt: string | null;
  serial: string | null;
  issued: string | null;
  email: string | null;
  conditions: string;
  // One per use, in order: what the reset answered and whether the login worked.
  uses: { status: number; loggedIn: boolean; wrong: boolean }[];
  spots: 1 | 2;
  proven: boolean;
  needs: string | null;
  voided: boolean;
}

const INK = "#14130F";
const CARD = "#FBF8EE";
const RED = "#D7191F";

export function TicketArt(f: TicketFace) {
  const holes = f.uses.filter((u) => u.loggedIn);
  return (
    <svg viewBox={`0 0 ${TICKET_W} ${TICKET_H}`} aria-hidden="true" focusable="false">
      <rect x="2" y="2" width={TICKET_W - 4} height={TICKET_H - 4} fill={CARD} stroke={INK} strokeWidth="4" />
      <line x1="372" y1="14" x2="372" y2="150" stroke={INK} strokeWidth="2" strokeDasharray="3 7" />
      <text x="24" y="54" className="t-disp" fontSize="44" fill={INK}>
        {f.title}
      </text>
      <text x="24" y="92" className="t-mono t-b" fontSize="28" fill={INK}>
        No {f.serial ?? "…"}
      </text>
      <text x="24" y="126" className="t-mono" fontSize="26" fill={INK}>
        issued {f.issued ?? "…"}
      </text>
      <text x="468" y="146" className="t-mono t-b" fontSize="26" fill={INK} textAnchor="middle">
        {f.conditions}
      </text>
      <text x="24" y="178" className="t-mono" fontSize="25" fill={INK}>
        made up: {f.email ?? ""}
      </text>

      {Array.from({ length: f.spots }, (_, i) => {
        const h = HOLES[i];
        const hole = holes[i];
        if (hole) return <circle key={i} cx={h.x} cy={h.y} r={HOLE_R} fill={hole.wrong ? RED : INK} />;
        return (
          <g key={i}>
            <circle cx={h.x} cy={h.y} r={HOLE_R} fill="none" stroke={INK} strokeWidth="2" strokeDasharray="5 6" />
            <text x={h.x} y={h.y + 9} className="t-mono" fontSize="26" fill={INK} textAnchor="middle">
              {i + 1}
            </text>
          </g>
        );
      })}

      <line x1="14" y1="192" x2={TICKET_W - 14} y2="192" stroke={INK} strokeWidth="2" />
      {f.uses.map((u, i) => (
        <text key={i} x="24" y={224 + i * 31} className="t-mono t-b" fontSize="26" fill={INK}>
          {i + 1} reset {u.status} {u.loggedIn ? "signed in" : "refused"}
        </text>
      ))}
      {f.uses.length === 0 && (
        <text x="24" y="224" className="t-mono" fontSize="26" fill={INK}>
          not used yet
        </text>
      )}

      {f.prompt && !f.proven && !f.voided && (
        <g>
          <rect x="14" y="246" width={TICKET_W - 28} height="48" fill={INK} />
          <text x="26" y="281" className="t-disp" fontSize="30" fill={CARD}>
            {f.prompt}
          </text>
          <path d="M524 284 V258 M512 269 L524 256 L536 269" fill="none" stroke={CARD} strokeWidth="5" />
        </g>
      )}

      {f.proven && (
        <g>
          <rect x="14" y="264" width={TICKET_W - 28} height="36" fill={RED} />
          <text x="24" y="292" className="t-disp" fontSize="32" fill="#fff">
            PROVEN
          </text>
          <text x="166" y="291" className="t-mono t-b" fontSize="26" fill="#fff">
            needs {f.needs}
          </text>
        </g>
      )}
      {f.voided && (
        <g transform="rotate(-7 462 228)">
          <rect x="386" y="200" width="152" height="60" fill={CARD} stroke={INK} strokeWidth="5" />
          <text x="462" y="247" className="t-disp" fontSize="48" fill={INK} textAnchor="middle">
            VOID
          </text>
        </g>
      )}
    </svg>
  );
}
