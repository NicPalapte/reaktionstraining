#!/usr/bin/env python3
"""Auswertung einer Debug-Aufnahme (Export aus Einstellungen -> Debug-Aufnahme).

Liest das Protokoll (JSON) und optional das Video und erzeugt:
  report.md            Kennzahlen je Durchgang und Weg, Ursache bei Fehlern
  timeline.png         ganze Session: seitliche Lage und Tiefe mit Mittelzone, Zustände, Ereignisse, Erkennungslücken
  fail_XX.png          Ausschnitt um jeden fehlgeschlagenen Durchgang
                       (dritte Spur: Bücken-Merkmale hand/head mit Schwellen, gebückt laut Engine)
  annotated.mp4        (mit --video) Video mit eingeblendeten Werten, Zone und Draufsicht;
                       standardmäßig nur die fehlgeschlagenen Durchgänge, mit --full die ganze Session

Werte wie in der Spider-Engine (js/spider-engine.js):
  lat = dx / r - dx0 / r0   seitlich in Rumpflängen, perspektivisch korrigiert, relativ zur Startposition
  rel = r / r0              Tiefe relativ zur Startposition (> 1 = näher am Gerät)

Benötigt: numpy, matplotlib; für --video zusätzlich opencv-python.

  python tools/spider_debug.py debug-spider-2026-12-05-18-30.json --video debug-spider-2026-12-05-18-30.mp4
"""

from __future__ import annotations

import argparse
import json
import math
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

STATE_COLORS = {
    "wait_center": "#9aa5ad",
    "countdown": "#f2c94c",
    "out": "#2f80ed",
    "back": "#27ae60",
    "hold": "#d9d9d9",
    "idle": "#ffffff",
    "calibrate": "#bb6bd9",
}
DEFAULT_PARAMS = {"centerDx": 1.0, "centerLo": 0.8, "centerHi": 1.2, "bendHand": 0.3, "bendHead": 0.1}
VIA_LABEL = {"depth": "Tiefe", "side": "seitlich", "lost": "aus dem Bild", "bend": "Bücken"}


# ---------------------------------------------------------------- Daten


@dataclass
class Log:
    raw: dict
    t: np.ndarray  # ms seit Videostart
    x: np.ndarray
    y: np.ndarray
    s: np.ndarray
    dx: np.ndarray
    r: np.ndarray
    state: list
    zone: list
    hand: np.ndarray
    head: np.ndarray
    bend: np.ndarray
    events: list
    params: dict
    ref_dx: np.ndarray = field(default=None)  # Startposition je Bild (aus "ref"-Ereignissen)
    ref_r: np.ndarray = field(default=None)

    @property
    def lat(self) -> np.ndarray:
        return self.dx / self.r - self.ref_dx / self.ref_r

    @property
    def rel(self) -> np.ndarray:
        return self.r / self.ref_r


def load(path: Path) -> Log:
    raw = json.loads(path.read_text())
    cols = raw.get("frame_cols") or ["t", "x", "s", "dx", "r", "state", "zone"]
    idx = {c: i for i, c in enumerate(cols)}
    fr = raw["frames"]

    def col(name, numeric=True):
        if name not in idx:
            return np.full(len(fr), np.nan) if numeric else [None] * len(fr)
        vals = [f[idx[name]] for f in fr]
        return np.array([np.nan if v is None else v for v in vals], dtype=float) if numeric else vals

    log = Log(
        raw=raw,
        t=col("t"),
        x=col("x"),
        y=col("y"),
        s=col("s"),
        dx=col("dx"),
        r=col("r"),
        state=col("state", False),
        zone=col("zone", False),
        hand=col("hand"),
        head=col("head"),
        bend=col("bend"),
        events=raw.get("events", []),
        params={**DEFAULT_PARAMS, **(raw.get("params") or {})},
    )
    # Startposition je Bild: gilt ab dem "ref"-Ereignis bis zum nächsten
    ref_dx = np.zeros(len(fr))
    ref_r = np.ones(len(fr))
    for et, name, d in log.events:
        if name == "ref" and d:
            m = log.t >= et
            ref_dx[m] = d["dx"]
            ref_r[m] = d["r"]
    log.ref_dx, log.ref_r = ref_dx, ref_r
    return log


# ---------------------------------------------------------------- Auswertung


@dataclass
class Leg:
    n: int
    target: str
    t0: float
    t_reached: float | None = None
    t_center: float | None = None
    ms: int | None = None
    outcome: str = "offen"
    via: str | None = None  # wie das Hütchen erkannt wurde: depth, side, lost, bend


@dataclass
class Run:
    t0: float  # Countdown
    t1: float | None = None  # Ergebnis oder Abbruch
    legs: list = field(default_factory=list)
    outcome: str = "offen"
    reason: str | None = None
    detail: dict | None = None
    total_ms: int | None = None

    @property
    def failed(self) -> bool:
        return self.outcome != "gültig"


def segment_runs(log: Log) -> list[Run]:
    runs: list[Run] = []
    cur: Run | None = None
    for et, name, d in log.events:
        d = d or {}
        if name == "state" and d.get("state") == "countdown":
            cur = Run(t0=et)
            runs.append(cur)
        if cur is None:
            continue
        if name == "target":
            cur.legs.append(Leg(n=d.get("leg"), target=d.get("target"), t0=et))
        elif name == "state" and d.get("state") == "back" and cur.legs:
            cur.legs[-1].t_reached = et
        elif name == "reached" and cur.legs:
            cur.legs[-1].via = d.get("via")
        elif name == "leg" and cur.legs:
            leg = cur.legs[-1]
            leg.t_center, leg.ms, leg.outcome = et, d.get("ms"), "ok"
        elif name == "result":
            cur.t1 = et
            cur.outcome = "gültig" if d.get("valid") else "ungültig"
            cur.reason, cur.total_ms = d.get("reason"), d.get("total_ms")
            if cur.legs and cur.legs[-1].outcome == "offen":
                cur.legs[-1].outcome = d.get("reason") or "?"
            cur = None
        elif name == "abort":
            cur.t1 = et
            cur.outcome, cur.reason, cur.detail = "abgebrochen", d.get("reason"), d.get("detail")
            if cur.legs and cur.legs[-1].outcome == "offen":
                cur.legs[-1].outcome = d.get("reason") or "?"
            cur = None
    return runs


def window(log: Log, a: float, b: float) -> np.ndarray:
    return (log.t >= a) & (log.t <= b)


def detection(log: Log, a: float, b: float) -> tuple[float, float]:
    """Anteil erkannter Bilder und längste Lücke (ms) im Zeitraum."""
    m = window(log, a, b)
    if not m.any():
        return 0.0, b - a
    seen = ~np.isnan(log.r[m])
    ts = log.t[m]
    gap, start = 0.0, None
    for ti, ok in zip(ts, seen):
        if not ok and start is None:
            start = ti
        elif ok and start is not None:
            gap, start = max(gap, ti - start), None
    if start is not None:
        gap = max(gap, ts[-1] - start)
    return float(seen.mean()), gap


def closest_to_zone(log: Log, a: float, b: float) -> dict | None:
    """Engste Annäherung an die Mittelzone im Zeitraum (wie SpiderEngine.track)."""
    p = log.params
    m = window(log, a, b) & ~np.isnan(log.r)
    if not m.any():
        return None
    lat, rel = log.lat[m], log.rel[m]
    over_side = np.maximum(0, np.abs(lat) - p["centerDx"]) / p["centerDx"]
    over_front = np.maximum(0, rel - p["centerHi"]) / (p["centerHi"] - 1)
    over_back = np.maximum(0, p["centerLo"] - rel) / (1 - p["centerLo"])
    score = np.maximum.reduce([over_side, over_front, over_back])
    i = int(np.argmin(score))
    miss = [k for k, v in (("seitlich", over_side[i]), ("vorne", over_front[i]), ("hinten", over_back[i])) if v > 0]
    return {"lat": float(lat[i]), "rel": float(rel[i]), "t": float(log.t[m][i]), "miss": miss}


def bend_seen(log: Log, a: float, b: float) -> str:
    """Wurde im Zeitraum Bücken erkannt? Dazu die stärksten Merkmale (Hand tiefste, Kopf tiefste Lage)."""
    m = window(log, a, b)
    if not m.any() or np.all(np.isnan(log.bend[m])) and np.all(np.isnan(log.hand[m])) and np.all(np.isnan(log.head[m])):
        return "–"
    yes = bool(np.nansum(log.bend[m]) > 0) if not np.all(np.isnan(log.bend[m])) else False
    parts = []
    if not np.all(np.isnan(log.hand[m])):
        parts.append(f"hand max {np.nanmax(log.hand[m]):+.2f}")
    if not np.all(np.isnan(log.head[m])):
        parts.append(f"head min {np.nanmin(log.head[m]):+.2f}")
    return ("ja" if yes else "nein") + (f" ({', '.join(parts)})" if parts else "")


def fmt_s(ms) -> str:
    return "–" if ms is None or (isinstance(ms, float) and math.isnan(ms)) else f"{ms / 1000:.2f} s"


def report(log: Log, runs: list[Run]) -> str:
    raw = log.raw
    p = log.params
    lines = [
        f"# Debug-Auswertung {raw.get('kind')} ({raw.get('created_at')})",
        "",
        f"- Bilder: {len(log.t)}, Dauer {fmt_s(log.t[-1] if len(log.t) else 0)}, "
        f"Bildrate ca. {1000 / np.median(np.diff(log.t)):.1f} fps" if len(log.t) > 2 else "- keine Bilder",
        f"- Erkannt: {np.mean(~np.isnan(log.s)) * 100:.0f} % aller Bilder",
        f"- Mittelzone: |lat| ≤ {p['centerDx']}, {p['centerLo']} ≤ r/r0 ≤ {p['centerHi']}",
        f"- Kalibrierung: {raw.get('cal')}",
        f"- Durchgänge: {len(runs)}, davon fehlgeschlagen: {sum(r.failed for r in runs)}",
        "",
    ]
    for k, run in enumerate(runs, 1):
        rate, gap = detection(log, run.t0, run.t1 or log.t[-1])
        refs = [d for et, n, d in log.events if n == "ref" and et <= run.t0 + 50]
        ref = refs[-1] if refs else None
        head = f"## Durchgang {k}: {run.outcome}"
        if run.reason:
            head += f" ({run.reason})"
        if run.total_ms:
            head += f", {fmt_s(run.total_ms)}"
        lines += [head, "", f"Start bei {fmt_s(run.t0)} im Video, Startposition {ref}, erkannt {rate * 100:.0f} %, längste Lücke {fmt_s(gap)}", ""]
        lines += [
            "| Weg | Hütchen | hin | erreicht über | gebückt | zurück | gesamt | erkannt | Lücke | engste Annäherung an die Mitte | Ergebnis |",
            "|---|---|---|---|---|---|---|---|---|---|---|",
        ]
        for leg in run.legs:
            end = leg.t_center or run.t1 or log.t[-1]
            rate, gap = detection(log, leg.t0, end)
            hin = None if leg.t_reached is None else leg.t_reached - leg.t0
            back = None if leg.t_reached is None or leg.t_center is None else leg.t_center - leg.t_reached
            cl = closest_to_zone(log, leg.t_reached, end) if leg.t_reached is not None else None
            cl_s = "–" if not cl else f"lat {cl['lat']:+.2f}, r/r0 {cl['rel']:.2f}" + (f" → zu weit {' & '.join(cl['miss'])}" if cl["miss"] else " (in Zone)")
            bent = bend_seen(log, leg.t0, end)
            via = VIA_LABEL.get(leg.via, leg.via or "–")
            lines.append(
                f"| {leg.n} | {leg.target} | {fmt_s(hin)} | {via} | {bent} | {fmt_s(back)} | {fmt_s(leg.ms)} | {rate * 100:.0f} % | {fmt_s(gap)} | {cl_s} | {leg.outcome} |"
            )
        if run.detail:
            lines += ["", f"Diagnose der Engine: `{json.dumps(run.detail, ensure_ascii=False)}`"]
        lines.append("")
    return "\n".join(lines)


# ---------------------------------------------------------------- Plots


def plot_range(log: Log, runs: list[Run], a: float, b: float, path: Path, title: str) -> None:
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    p = log.params
    m = window(log, a, b)
    ts = log.t[m] / 1000
    fig, (ax1, ax2, axb, ax3) = plt.subplots(4, 1, sharex=True, figsize=(14, 9.5), gridspec_kw={"height_ratios": [3, 3, 1.8, 0.6]})
    fig.suptitle(title)

    ax1.axhspan(-p["centerDx"], p["centerDx"], color="#27ae60", alpha=0.15, label="Mittelzone")
    ax1.plot(ts, log.lat[m], color="#2f80ed", lw=1.2, label="lat (relativ zum Start)")
    ax1.plot(ts, log.dx[m], color="#9aa5ad", lw=0.8, alpha=0.7, label="dx roh (Kalibrierung)")
    ax1.set_ylabel("seitlich [Rumpflängen]\n← links | rechts →")
    ax1.legend(loc="upper right", fontsize=8)

    ax2.axhspan(p["centerLo"], p["centerHi"], color="#27ae60", alpha=0.15, label="Mittelzone")
    ax2.plot(ts, log.rel[m], color="#eb5757", lw=1.2, label="r / r0 (relativ zum Start)")
    ax2.plot(ts, log.r[m], color="#9aa5ad", lw=0.8, alpha=0.7, label="r roh (Kalibrierung)")
    for key, ls in (("frontR", "--"), ("lostFrontR", ":")):
        if key in p:
            ax2.axhline(p[key], color="#555", ls=ls, lw=0.8, label=f"{key} = {p[key]}")
    ax2.set_ylabel("Tiefe r\n↑ näher am Gerät")
    ax2.legend(loc="upper right", fontsize=8)

    # Bücken: Merkmale mit Schwellen, gebückt laut Engine hinterlegt
    axb.plot(ts, log.hand[m], color="#9b51e0", lw=1.1, label="hand (Handgelenk unter Knie)")
    axb.plot(ts, log.head[m], color="#f2994a", lw=1.1, label="head (Nase über Schultern)")
    axb.axhline(p["bendHand"], color="#9b51e0", ls="--", lw=0.8, label=f"bendHand ≥ {p['bendHand']}")
    axb.axhline(p["bendHead"], color="#f2994a", ls="--", lw=0.8, label=f"bendHead ≤ {p['bendHead']}")
    bent = np.nan_to_num(log.bend[m]) > 0
    axb.fill_between(ts, 0, 1, where=bent, transform=axb.get_xaxis_transform(), color="#9b51e0", alpha=0.18, step="mid", lw=0, label="gebückt")
    axb.set_ylabel("Bücken\n[Rumpflängen]")
    axb.legend(loc="upper right", fontsize=7, ncol=3)

    # Erkennungslücken grau hinterlegen
    lost = np.isnan(log.r[m])
    for ax in (ax1, ax2, axb):
        ax.fill_between(ts, 0, 1, where=lost, transform=ax.get_xaxis_transform(), color="#bbb", alpha=0.35, step="mid", lw=0)
        ax.grid(alpha=0.25)

    # Zustandsstreifen
    states = [s for s, mm in zip(log.state, m) if mm]
    i = 0
    while i < len(states):
        j = i
        while j + 1 < len(states) and states[j + 1] == states[i]:
            j += 1
        x0, x1 = ts[i], ts[min(j + 1, len(ts) - 1)]
        ax3.axvspan(x0, x1, color=STATE_COLORS.get(states[i], "#eee"))
        if x1 - x0 > (ts[-1] - ts[0]) / 40:
            ax3.text((x0 + x1) / 2, 0.5, states[i] or "", ha="center", va="center", fontsize=7)
        i = j + 1
    ax3.set_yticks([])
    ax3.set_xlabel("Zeit im Video [s]")

    for et, name, d in log.events:
        if not a <= et <= b:
            continue
        d = d or {}
        x = et / 1000
        if name == "target":
            for ax in (ax1, ax2):
                ax.axvline(x, color="#2f80ed", lw=0.8, alpha=0.6)
            ax1.annotate(d.get("target", ""), (x, 1), xycoords=("data", "axes fraction"), fontsize=7, rotation=90, va="top", ha="right")
        elif name == "leg":
            for ax in (ax1, ax2):
                ax.axvline(x, color="#27ae60", lw=0.8, alpha=0.6)
        elif name in ("abort", "result"):
            bad = name == "abort" or not d.get("valid")
            for ax in (ax1, ax2):
                ax.axvline(x, color="#eb5757" if bad else "#27ae60", lw=2)
            label = d.get("reason") or (fmt_s(d.get("total_ms")) if name == "result" else "")
            ax2.annotate(label, (x, 0.02), xycoords=("data", "axes fraction"), fontsize=8, color="#eb5757" if bad else "#1e7b45", rotation=90, va="bottom", ha="right")
        elif name == "ref":
            ax2.plot([x], [1.0], marker="v", color="k", ms=5)
        elif name == "reached":
            via = VIA_LABEL.get(d.get("via"), d.get("via") or "")
            for ax in (ax1, ax2, axb):
                ax.axvline(x, color="#9b51e0" if d.get("via") == "bend" else "#555", lw=0.8, ls=":")
            ax2.annotate(f"erreicht: {via}", (x, 1), xycoords=("data", "axes fraction"), fontsize=7, rotation=90, va="top", ha="right")
    ax1.set_xlim(ts[0] if len(ts) else 0, ts[-1] if len(ts) else 1)
    fig.tight_layout()
    fig.savefig(path, dpi=130)
    plt.close(fig)


# ---------------------------------------------------------------- Video


def annotate_video(log: Log, runs: list[Run], video: Path, out: Path, full: bool) -> int:
    import cv2

    segs = [(0.0, float(log.t[-1]))] if full else [(r.t0 - 1500, (r.t1 or log.t[-1]) + 2500) for r in runs if r.failed]
    if not segs:
        return 0
    cap = cv2.VideoCapture(str(video))
    if not cap.isOpened():
        raise SystemExit(f"Video lässt sich nicht öffnen: {video}")
    fps = cap.get(cv2.CAP_PROP_FPS)
    fps = fps if 1 < fps < 121 else 30.0
    w, h = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    panel = 260
    writer = cv2.VideoWriter(str(out), cv2.VideoWriter_fourcc(*"mp4v"), fps, (w + panel, h))
    p = log.params
    events = log.events
    written, k = 0, 0
    while True:
        ok, img = cap.read()
        if not ok:
            break
        pos = cap.get(cv2.CAP_PROP_POS_MSEC)
        tv = pos if pos > 0 else k * 1000 / fps
        k += 1
        if not any(a <= tv <= b for a, b in segs):
            continue
        i = int(np.clip(np.searchsorted(log.t, tv), 0, len(log.t) - 1))
        seen = not math.isnan(log.r[i])
        canvas = np.full((h, w + panel, 3), 24, np.uint8)
        canvas[:, :w] = img
        # Rumpfmitte (Protokoll ist gespiegelt wie die Anzeige, das Video nicht)
        if seen and not math.isnan(log.x[i]):
            cx = int((1 - log.x[i]) * w)
            cy = int((log.y[i] if not math.isnan(log.y[i]) else 0.5) * h)
            cv2.circle(canvas, (cx, cy), 14, (74, 242, 214), 3)
        cal = (log.raw.get("cal") or {}).get("x0")
        if cal:
            cv2.line(canvas, (int((1 - cal) * w), 0), (int((1 - cal) * w), h), (74, 242, 214), 1)

        # Textfeld
        last_ev = [e for e in events if e[0] <= tv]
        target = next((e[2]["target"] for e in reversed(last_ev) if e[1] == "target"), "")
        recent = [e for e in last_ev if tv - e[0] < 2500 and e[1] in ("abort", "result", "leg", "reached")]
        zone = log.zone[i]
        lat, rel = log.lat[i], log.rel[i]
        txt = [
            f"t {tv / 1000:7.2f} s",
            f"state {log.state[i]}",
            f"Ziel  {target}",
            f"lat   {lat:+.2f}" if seen else "lat   --",
            f"r/r0  {rel:.2f}" if seen else "r/r0  --",
            f"r roh {log.r[i]:.2f}" if seen else "NICHT ERKANNT",
            f"Zone  {'JA' if zone == 1 else 'nein' if zone == 0 else '-'}",
            "GEBUECKT" if log.bend[i] == 1 else f"hand {log.hand[i]:+.2f} head {log.head[i]:+.2f}".replace("nan", "--"),
        ]
        for j, line in enumerate(txt):
            col = (80, 80, 255) if line.startswith("NICHT") else (230, 100, 200) if line == "GEBUECKT" else (230, 230, 230)
            cv2.putText(canvas, line, (w + 12, 30 + 26 * j), cv2.FONT_HERSHEY_SIMPLEX, 0.6, col, 1, cv2.LINE_AA)
        for j, (_, name, d) in enumerate(recent[-2:]):
            d = d or {}
            if name == "reached":
                label = f"Huetchen: {VIA_LABEL.get(d.get('via'), d.get('via'))}".replace("ü", "ue")
            elif name == "leg":
                label = f"Mitte erreicht {d.get('ms', 0) / 1000:.2f} s"
            elif name == "result" and d.get("valid"):
                label = f"Ergebnis {d.get('total_ms', 0) / 1000:.2f} s"
            else:
                label = d.get("reason") or name
            cv2.putText(canvas, label[:24], (w + 12, 250 + 24 * j), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (80, 80, 255) if name == "abort" else (120, 220, 120), 1, cv2.LINE_AA)

        # Draufsicht: x = lat, y = r/r0 (oben = näher am Gerät)
        ox, oy = w + 20, 310
        size = max(80, min(panel - 40, h - oy - 10))
        sx = size / 8.0  # ±4 Rumpflängen
        sy = size / 1.4  # r/r0 0.6..2.0

        def to_px(la, re):
            return int(ox + size / 2 + la * sx), int(oy + size - (re - 0.6) * sy)

        cv2.rectangle(canvas, (ox, oy), (ox + size, oy + size), (90, 90, 90), 1)
        z0, z1 = to_px(-p["centerDx"], p["centerHi"]), to_px(p["centerDx"], p["centerLo"])
        cv2.rectangle(canvas, z0, z1, (96, 174, 39), 2)
        cv2.putText(canvas, "Geraet", (ox + size // 2 - 28, oy - 6), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (200, 200, 200), 1)
        trail = window(log, tv - 1500, tv) & ~np.isnan(log.r)
        for la, re in zip(log.lat[trail], log.rel[trail]):
            cv2.circle(canvas, to_px(np.clip(la, -4, 4), np.clip(re, 0.6, 2.0)), 2, (150, 150, 150), -1)
        if seen:
            cv2.circle(canvas, to_px(np.clip(lat, -4, 4), np.clip(rel, 0.6, 2.0)), 7, (74, 242, 214) if zone != 0 else (80, 80, 255), -1)
        writer.write(canvas)
        written += 1
    cap.release()
    writer.release()
    return written


# ---------------------------------------------------------------- main


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("log", type=Path, help="Protokoll (JSON) aus dem Export")
    ap.add_argument("--video", type=Path, help="zugehöriges Video (mp4/webm)")
    ap.add_argument("--out", type=Path, help="Ausgabeordner (Standard: <log>-auswertung)")
    ap.add_argument("--full", action="store_true", help="ganzes Video annotieren statt nur der Fehler")
    args = ap.parse_args()

    log = load(args.log)
    out = args.out or args.log.with_name(args.log.stem + "-auswertung")
    out.mkdir(parents=True, exist_ok=True)
    runs = segment_runs(log)

    rep = report(log, runs)
    (out / "report.md").write_text(rep)
    print(rep)

    if len(log.t):
        plot_range(log, runs, log.t[0], log.t[-1], out / "timeline.png", f"{log.raw.get('kind')} – ganze Session")
    for k, run in enumerate(runs, 1):
        if run.failed:
            end = run.t1 or log.t[-1]
            plot_range(log, runs, run.t0 - 1000, end + 1500, out / f"fail_{k:02d}.png", f"Durchgang {k}: {run.reason or run.outcome}")
    if args.video:
        n = annotate_video(log, runs, args.video, out / "annotated.mp4", args.full)
        print(f"\nannotated.mp4: {n} Bilder")
    print(f"\nAusgabe: {out}")


if __name__ == "__main__":
    main()
