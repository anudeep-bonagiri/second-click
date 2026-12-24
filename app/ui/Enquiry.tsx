"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import type { Enquiry as EnquiryRecord } from "../../lib/counter";
import type { Finding } from "../../lib/findings";
import { CheckNumber, Lever, type LeverProps } from "./Gate";
import { prefersStill, sleep } from "./sound";

export interface EnquiryHandle {
  push(): Promise<void>;
}

export interface Reply {
  email: string;
  status: number;
  bodyText: string;
}

interface Props {
  lever: LeverProps | null;
  issueId: string | null;
  known: string;
  unknown: string;
  enquiry: EnquiryRecord | null;
  finding: Finding | null;
  onAsk(): Promise<unknown>;
  onProbe(email: string): Promise<Reply | null>;
  onMoving(moving: boolean): void;
}

// Check 3 is the staffed window beside the gates. Two slips go under the glass,
// one for an address with an account and one without, and the words that differ
// in the two answers are underlined. After that a blank slip takes any address.
export const Enquiry = forwardRef<EnquiryHandle, Props>(function Enquiry(props, ref) {
  const { lever, issueId, known, unknown, enquiry: e, finding, onAsk, onProbe, onMoving } = props;
  const [going, setGoing] = useState(false);
  const [own, setOwn] = useState("");
  const [reply, setReply] = useState<Reply | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const busy = useRef(false);

  // The answer belongs to the app as it was. A pulled lever clears it.
  useEffect(() => {
    setReply(null);
    setNote(null);
  }, [issueId]);

  async function push() {
    if (busy.current || e || !issueId) return;
    busy.current = true;
    onMoving(true);
    setGoing(true);
    await sleep(prefersStill() ? 0 : 300);
    await onAsk();
    setGoing(false);
    onMoving(false);
    busy.current = false;
  }
  useImperativeHandle(ref, () => ({ push }));

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    const email = own.trim();
    if (!/^[^\s@]+@[^\s@]+$/.test(email)) {
      setNote("Type an address with an @ in it.");
      return;
    }
    setNote(null);
    const r = await onProbe(email);
    if (r) setReply(r);
    else setNote("The demo app did not answer. Try again.");
  }

  const [knownOnly, unknownOnly] = e ? differing(e.known.bodyText, e.unknown.bodyText) : [new Set<string>(), new Set<string>()];
  const statusDiffers = !!e && e.known.status !== e.unknown.status;
  const proven = finding?.verdict === "proven";

  return (
    <section className="lane win" aria-label="Check 3 of 3">
      <div className="gateline">
        <div className="cab left">
          <CheckNumber n={3} />
          {lever && <Lever {...lever} />}
        </div>

        <div className="cab right">
          <div className="glass">
            {e ? (
              <>
                <Answer head="Has an account" status={e.known.status} body={e.known.bodyText} marked={knownOnly} statusDiffers={statusDiffers} />
                <Answer head="No account" status={e.unknown.status} body={e.unknown.bodyText} marked={unknownOnly} statusDiffers={statusDiffers} />
              </>
            ) : (
              <>
                <i className="tray">Answer</i>
                <i className="tray">Answer</i>
              </>
            )}
          </div>
          {finding ? (
            <p className={`stamp${proven ? " proven" : ""}`}>{proven ? "Proven" : "Same answer"}</p>
          ) : (
            <>
              <div className="slot" />
              <i className="arrow" />
            </>
          )}
        </div>
      </div>

      <div className="handclip">
        {e ? (
          <form className="own" onSubmit={submit} noValidate>
            <label htmlFor="own-address">Try any email</label>
            <div>
              <input
                id="own-address"
                type="email"
                inputMode="email"
                autoComplete="off"
                placeholder="anyone@example.com"
                value={own}
                maxLength={120}
                onChange={(ev) => setOwn(ev.target.value)}
              />
              <button type="submit">Ask</button>
            </div>
            <p role="status">{note ?? (reply ? `${reply.status} ${reply.bodyText}` : "")}</p>
          </form>
        ) : (
          <button
            type="button"
            className={`slips${going ? " going" : ""}`}
            onClick={() => push()}
            aria-label="Two emails, one with an account and one without. Press to ask the forgot page about both."
          >
            <Slip head="Has an account" email={known} />
            <Slip head="No account" email={unknown} />
          </button>
        )}
      </div>
    </section>
  );
});

function Slip({ head, email }: { head: string; email: string }) {
  const [name, host] = email.split("@");
  return (
    <span className="slip">
      <b>{head}</b>
      <span>
        {name}
        <wbr />@{host}
      </span>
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
      <span>{head}</span>
      <b className={statusDiffers ? "tell" : undefined}>{status}</b>
      <span>
        {body.split(/\s+/).map((w, i) => (
          <span key={i}>
            <span className={marked.has(w.toLowerCase()) ? "tell" : undefined}>{w}</span>{" "}
          </span>
        ))}
      </span>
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
