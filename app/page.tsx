"use client";

import { useEffect, useState } from "react";
import type { RunResult, LogLine } from "../lib/runCore";
import type { Finding } from "../lib/findings";

interface Flaws {
  allowLinkReuse: boolean;
  allowOldLinkAfterNew: boolean;
  discloseAccountExistence: boolean;
}

interface Status {
  agentboxd: { connected: boolean; label: string };
  anthropic: { connected: boolean; label: string };
}

const CHECK_TITLES: Record<Finding["check"], string> = {
  "link-reuse": "Same reset link used again",
  "old-link-after-new": "Old link used after a newer one was sent",
  "account-existence": "Forgot page reveals which emails have accounts",
};

export default function Page() {
  const [flaws, setFlaws] = useState<Flaws>({
    allowLinkReuse: true,
    allowOldLinkAfterNew: true,
    discloseAccountExistence: true,
  });
  const [result, setResult] = useState<RunResult | null>(null);
  const [shownLog, setShownLog] = useState<LogLine[]>([]);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);

  useEffect(() => {
    fetch("/api/status").then((r) => r.json()).then(setStatus).catch(() => {});
  }, []);

  async function run() {
    setRunning(true);
    setResult(null);
    setShownLog([]);
    const res = await fetch("/api/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(flaws),
    });
    const data = (await res.json()) as RunResult;
    // Reveal the log one line at a time so the run reads like it happens.
    for (let i = 0; i < data.log.length; i++) {
      await sleep(260);
      setShownLog(data.log.slice(0, i + 1));
    }
    await sleep(200);
    setResult(data);
    setRunning(false);
  }

  const t = result?.tally;
  const allFixed =
    !flaws.allowLinkReuse && !flaws.allowOldLinkAfterNew && !flaws.discloseAccountExistence;

  return (
    <main>
      <h1>Second Click</h1>
      <p className="tagline">
        An agent clicks your reset link twice and reports only what it proved.
      </p>

      <div className="counts">
        <div>
          <span className="n">{t ? t.tried : "-"}</span>tried
        </div>
        <div>
          <span className={`n ${t && t.proven > 0 ? "proven" : "zero"}`}>
            {t ? t.proven : "-"}
          </span>
          proved
        </div>
        <div>
          <span className="n dropped">{t ? t.dropped : "-"}</span>dropped
        </div>
      </div>

      <div className="controls">
        <button onClick={run} disabled={running}>
          {running ? "Running..." : result ? "Run again" : "Run against the practice target"}
        </button>
        <Toggle
          on={flaws.allowLinkReuse}
          label="link reuse"
          onChange={(v) => setFlaws({ ...flaws, allowLinkReuse: v })}
        />
        <Toggle
          on={flaws.allowOldLinkAfterNew}
          label="old link lives on"
          onChange={(v) => setFlaws({ ...flaws, allowOldLinkAfterNew: v })}
        />
        <Toggle
          on={flaws.discloseAccountExistence}
          label="existence leak"
          onChange={(v) => setFlaws({ ...flaws, discloseAccountExistence: v })}
        />
      </div>
      <p className="note">
        The switches are the three line fix: turn one off to stand in for patching that hole, then
        run again. This runs against a practice target bundled with the tool, labelled as a test
        target. {allFixed ? "All three are off: a clean run should read 0 proved." : ""}
      </p>

      <div className="log">
        {shownLog.length === 0 && !running ? (
          <span className="l">The live log appears here when you run.</span>
        ) : (
          shownLog.map((l, i) => (
            <div
              key={i}
              className={`l ${l.text.startsWith("PROVEN") ? "proven" : l.text.includes("logged in") ? "hit" : ""}`}
            >
              {l.text}
            </div>
          ))
        )}
      </div>

      {result && (
        <table>
          <thead>
            <tr>
              <th>Check</th>
              <th>Verdict</th>
              <th>Attacker needs first</th>
            </tr>
          </thead>
          <tbody>
            {result.findings.map((f) => (
              <tr key={f.check} className={f.verdict === "proven" ? "row-proven" : ""}>
                <td>
                  {CHECK_TITLES[f.check]}
                  <div style={{ color: "var(--dim)", fontSize: 12 }}>{f.because}</div>
                </td>
                <td>
                  <span className={`badge ${f.verdict}`}>{f.verdict.replace("-", " ")}</span>
                </td>
                <td>{f.attackerNeeds}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {status && (
        <div className="status">
          <StatusRow
            on={status.agentboxd.connected}
            name="Agentboxd"
            what={status.agentboxd.label}
          />
          <StatusRow on={status.anthropic.connected} name="Claude" what={status.anthropic.label} />
          <p className="note" style={{ margin: "6px 0 0" }}>
            The run above uses neither: it drives a bundled practice target directly, so the live
            link always works. The email reset path against your own real app turns on once the
            Agentboxd key is set.
          </p>
        </div>
      )}
    </main>
  );
}

function Toggle({ on, label, onChange }: { on: boolean; label: string; onChange: (v: boolean) => void }) {
  return (
    <label className="switch">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

function StatusRow({ on, name, what }: { on: boolean; name: string; what: string }) {
  return (
    <div className="row">
      <span className={`dot ${on ? "on" : "off"}`} />
      <strong>{name}</strong>
      <span>{on ? "connected" : "not connected"}</span>
      <span className="what">- {what}</span>
    </div>
  );
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}
