// One reset link drawn as a card ticket, 57.2 by 31. Everything printed on it
// comes from the practice app's own answers: the serial is the first and last
// four characters of the real token, a hole is there only because that use
// ended in a login, and the stamp is the verdict.

export const TICKET_W = 572;
export const TICKET_H = 310;
// Where the die lands, first use and second use. The right end goes into the gate first.
export const HOLES = [
  { x: 412, y: 82 },
  { x: 502, y: 82 },
] as const;
export const HOLE_R = 36;

export interface TicketFace {
  title: string;
  serial: string | null;
  // One per use, in order, and whether the login that followed worked.
  uses: { loggedIn: boolean; wrong: boolean }[];
  spots: 1 | 2;
  stamp: "proven" | "refused" | null;
}

const INK = "#14130F";
const CARD = "#FBF8EE";
const RED = "#D7191F";
const GREY = "#D4D1C6";
const TIMES = ["Not used yet", "Signed in once", "Signed in twice"];

// bare: the same ticket seen through the glass port, where only the holes show.
export function TicketArt({ bare = false, ...f }: TicketFace & { bare?: boolean }) {
  const holes = f.uses.filter((u) => u.loggedIn);
  const proven = f.stamp === "proven";
  return (
    <svg viewBox={`0 0 ${TICKET_W} ${TICKET_H}`} aria-hidden="true" focusable="false">
      <rect x="2" y="2" width={TICKET_W - 4} height={TICKET_H - 4} fill={f.stamp === "refused" ? GREY : CARD} stroke={INK} strokeWidth="4" />
      {Array.from({ length: f.spots }, (_, i) => {
        const h = HOLES[f.spots === 1 ? 1 : i];
        const hole = holes[i];
        if (hole) return <circle key={i} cx={h.x} cy={h.y} r={HOLE_R} fill={hole.wrong ? RED : INK} />;
        return (
          <g key={i}>
            <circle cx={h.x} cy={h.y} r={HOLE_R} fill="none" stroke={INK} strokeWidth="3" strokeDasharray="6 7" />
            {!bare && f.spots === 2 && (
              <text x={h.x} y={h.y + 12} fontSize="36" fontWeight="700" fill={INK} textAnchor="middle">
                {i + 1}
              </text>
            )}
          </g>
        );
      })}
      {f.stamp && <rect x="14" y="196" width={TICKET_W - 28} height="100" fill={proven ? RED : INK} />}
      {!f.stamp && <line x1="28" y1="190" x2={TICKET_W - 28} y2="190" stroke={INK} strokeWidth="3" strokeDasharray="3 9" />}
      {!bare && (
        <>
          <text x="28" y="82" fontSize="60" fontWeight="800" fill={INK}>
            {f.title}
          </text>
          <text x="28" y="138" fontSize="38" fontWeight="500" fill={INK}>
            {f.serial ?? ""}
          </text>
          {f.stamp ? (
            <>
              <text x="34" y="268" fontSize="62" fontWeight="800" fill={CARD}>
                {proven ? "Proven" : "Refused"}
              </text>
              {proven && (
                <text x={TICKET_W - 34} y="264" fontSize="38" fontWeight="600" fill={CARD} textAnchor="end">
                  {TIMES[f.uses.length].toLowerCase()}
                </text>
              )}
            </>
          ) : (
            <text x="28" y="256" fontSize="42" fontWeight="600" fill={INK}>
              {TIMES[holes.length]}
            </text>
          )}
        </>
      )}
    </svg>
  );
}
