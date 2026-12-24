"use client";

import { forwardRef, useImperativeHandle, useRef, useState, type ReactNode } from "react";
import type { Enquiry as EnquiryRecord } from "../../lib/counter";
import type { Finding } from "../../lib/findings";
import { Display, Lever } from "./Gate";
import { prefersStill, sleep } from "./sound";

export interface EnquiryHandle {
  push(): Promise<void>;
}

interface Props {
  rule: { text: string; href: string };
  lever: { label: string; on: boolean; disabled: boolean; onChange(on: boolean): void };
  issueId: string | null;
  known: string;
  unknown: string;
  enquiry: EnquiryRecord | null;
  finding: Finding | null;
  lines: string[];
  onAsk(): Promise<boolean>;
  onProbe(email: string): Promise<{ email: string; status: number; bodyText: string } | null>;
  children?: ReactNode;
}

// Lane 3 is the staffed window beside the gates. Two slips go under the glass,
// one for an address with an account and one without, and the words that
// differ in the two answers are underlined.
export const Enquiry = forwardRef<EnquiryHandle, Props>(function Enquiry(props, ref) {
  const { rule, lever, issueId, known, unknown, enquiry: e, finding, lines, onAsk, onProbe, children } = props;
  const [going, setGoing] = useState(false);
  const [own, setOwn] = useState("");
  const [reply, setReply] = useState<{ email: string; status: number; bodyText: string } | null>(null);
  const [ownNote, setOwnNote] = useState<string | null>(null);
  const busy = useRef(false);

  async function push() {
    if (busy.current || e || !issueId) return;
    busy.current = true;
    setGoing(true);
    await sleep(prefersStill() ? 0 : 300);
    await onAsk();
    setGoing(false);
    busy.current = false;
  }
  useImperativeHandle(ref, () => ({ push }));

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    const email = own.trim();
    if (!/^[^\s@]+@[^\s@]+$/.test(email)) {
      setOwnNote("Type an address with an @ in it.");
      return;
    }
    setOwnNote(null);
    const r = await onProbe(email);
    if (r) setReply(r);
    else setOwnNote("The practice app did not answer.");
  }

  const [knownOnly, unknownOnly] = e ? differing(e.known.bodyText, e.unknown.bodyText) : [new Set<string>(), new Set<string>()];
  const statusDiffers = !!e && e.known.status !== e.unknown.status;
  const proven = finding?.verdict === "proven";

  return (
    <section className="lane win lane-3" aria-label="Lane 3. Enquiry window: does the forgot page reveal which emails have accounts">
      <p className="hang">
        <b>3</b> Enquiries
      </p>

      <div className="gateline">
        <div className="cab left">
          <span className="num" aria-hidden="true">
            3
          </span>
          <a className="rule" href={rule.href} target="_blank" rel="noopener noreferrer">
            <span>OWASP rule</span>
            {rule.text}
          </a>
          <Lever {...lever} />
        </div>

        <div className="cab right booth">
          {lines.length > 0 && <Display lines={lines.slice(-6)} />}
          <div className="glass">
            {e ? (
              <>
                <Answer head="Has an account" status={e.known.status} body={e.known.bodyText} marked={knownOnly} statusDiffers={statusDiffers} />
                <Answer head="No account" status={e.unknown.status} body={e.unknown.bodyText} marked={unknownOnly} statusDiffers={statusDiffers} />
              </>
            ) : (
              <p className="glass-rest">No enquiry yet. Push the two slips under the glass.</p>
            )}
          </div>
          {finding && (
            <p className={`verdict${proven ? " proven" : ""}`}>
              {proven ? (
                <>
                  <b>PROVEN</b> Attacker needs: {finding.attackerNeeds}
                </>
              ) : (
                <>
                  <b>{finding.verdict === "dropped" ? "DROPPED" : "NOT TESTED"}</b> Both get the same answer
                </>
              )}
            </p>
          )}
          <form className="own" onSubmit={submit}>
            <label htmlFor="own-address">Any address, on its own slip</label>
            <div>
              <input
                id="own-address"
                type="email"
                inputMode="email"
                autoComplete="off"
                placeholder="you@made-up.example"
                value={own}
                maxLength={120}
                onChange={(ev) => setOwn(ev.target.value)}
              />
              <button type="submit" disabled={!issueId}>
                Push
              </button>
            </div>
            <p role="status">
              {ownNote ?? (reply ? `${reply.status} ${reply.bodyText}` : "\u00a0")}
            </p>
          </form>
          <div className="slot" aria-hidden="true" />
        </div>
      </div>

      <div className="handclip">
        <button
          type="button"
          className={`slips${going ? " going" : ""}`}
          onClick={push}
          aria-disabled={!!e || !issueId}
          aria-label={
            e
              ? `Forgot page answers. With an account: ${e.known.status}, ${e.known.bodyText} Without: ${e.unknown.status}, ${e.unknown.bodyText}`
              : "Two enquiry slips, one for a test address with an account and one without. Press to push both under the glass."
          }
        >
          <Slip head="Has an account" email={known} status={e?.known.status ?? null} differs={statusDiffers} />
          <Slip head="No account" email={unknown} status={e?.unknown.status ?? null} differs={statusDiffers} />
        </button>
      </div>

      <div className="issuer">{children}</div>
    </section>
  );
});

function Slip({ head, email, status, differs }: { head: string; email: string; status: number | null; differs: boolean }) {
  const [name, host] = email.split("@");
  return (
    <span className="slip">
      <b>ENQUIRY</b>
      <span>{head}</span>
      <span className="addr">
        {name}
        <wbr />@{host}
      </span>
      <span>made up</span>
      <span className="came">{status === null ? "tap to ask" : <>answer <b className={differs ? "tell" : undefined}>{status}</b></>}</span>
    </span>
  );
}

function Answer({
  head,
  status,
  body,
  marked,
  statusDiffers,
}: {
  head: string;
  status: number;
  body: string;
  marked: Set<string>;
  statusDiffers: boolean;
}) {
  return (
    <p className="answer">
      <span className="answer-head">{head}</span>
      <b className={statusDiffers ? "tell" : undefined}>{status}</b>{" "}
      {body.split(/\s+/).map((w, i) => (
        <span key={i}>
          <span className={marked.has(w.toLowerCase()) ? "tell" : undefined}>{w}</span>{" "}
        </span>
      ))}
    </p>
  );
}

// The words each answer has that the other does not.
function differing(a: string, b: string): [Set<string>, Set<string>] {
  const words = (s: string) => new Set(s.toLowerCase().split(/\s+/).filter(Boolean));
  const A = words(a);
  const B = words(b);
  return [new Set([...A].filter((w) => !B.has(w))), new Set([...B].filter((w) => !A.has(w)))];
}
