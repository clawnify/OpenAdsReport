import { useEffect, useMemo, useState } from "react";
import { AppNav, reportLocation } from "@clawnify/app/client";
import { ArrowDown, ArrowUp, Calendar, ChevronDown, RefreshCw, Download, Sparkles } from "lucide-react";

// ── Types (mirror src/server/providers/types.ts) ─────────────────────────────

type Platform = "meta" | "google";
type Metrics = {
  spend: number; revenue: number; conversions: number; clicks: number; impressions: number;
  roas: number; cpa: number; ctr: number; convRate: number;
};
type MetricDelta = { value: number; prev: number | null; deltaPct: number | null; higherIsBetter: boolean };
type DailyPoint = {
  date: string; spend: number; revenue: number; conversions: number; clicks: number;
  impressions: number; roas: number; convRate: number; ctr: number;
};
type Issue = { id: string; title: string; detail: string; action: string; severity: "high" | "medium" | "low" };
type AccountRef = { id: string; name: string; platform: Platform; currency: string };
type AccountSummary = AccountRef & { metrics: Metrics; prev: Metrics | null };
type AccountReport = {
  account: AccountRef;
  range: { since: string; until: string; days: number };
  kpis: { cost: MetricDelta; roas: MetricDelta; conversions: MetricDelta; convRate: MetricDelta; clicks: MetricDelta; ctr: MetricDelta };
  daily: DailyPoint[];
  channels: { platform: Platform; metrics: Metrics }[];
  issues: Issue[];
  generatedAt: string;
  preview: boolean;
};
type PortfolioReport = {
  range: { since: string; until: string; days: number };
  totals: Metrics;
  accounts: AccountSummary[];
  topIssues: { account: AccountSummary; issues: Issue[] }[];
  generatedAt: string;
  preview: boolean;
};

// Phase 2 report document (mirrors src/server/report.ts).
type Tone = "good" | "warn" | "bad" | "info";
type Severity = "high" | "medium" | "low";
type Rating = "Good" | "Fair" | "Needs work" | "Poor" | "Critical";
type Cell = { text: string; align?: "left" | "right"; tone?: Tone; bar?: number };
type Block =
  | { kind: "prose"; text: string }
  | { kind: "kpis"; items: { label: string; value: string; deltaPct?: number | null; higherIsBetter?: boolean }[] }
  | { kind: "chart"; chart: "spend-roas" | "conv-rate" | "clicks-ctr"; barLabel: string; lineLabel: string }
  | { kind: "table"; columns: { label: string; align?: "left" | "right" }[]; rows: Cell[][] }
  | { kind: "findings"; items: { title: string; detail: string; severity: Severity; recommendation?: string }[] }
  | { kind: "recommendations"; items: { text: string; priority: "P0" | "P1" | "P2"; impact?: string }[] }
  | { kind: "callout"; tone: Tone; text: string }
  | {
      kind: "scorecard";
      score: number;
      rating: Rating;
      categories: { name: string; rating: Rating | null; tone: Tone; score: number | null; detail: string; atStake?: string; worst?: boolean }[];
    };
type ReportSection = { eyebrow: string; note?: string; blocks: Block[] };
type ReportDoc = {
  recipe: string; title: string; subtitle: string;
  account: { name: string; platform: Platform; currency: string };
  range: { since: string; until: string; days: number };
  health: { label: "Healthy" | "Watch" | "At risk"; tone: Tone; line: string };
  sections: ReportSection[]; daily: DailyPoint[]; ai: boolean; preview: boolean; generatedAt: string;
  /** Set when the recipe's dataset was reused from a recent pull rather than fetched fresh. */
  reusedData?: boolean; dataNote?: string;
};
type RecipeMeta = { id: string; name: string; blurb: string; available: boolean; platforms: Platform[]; locked?: string };


// ── Theme: every colour is a token from styles.css ───────────────────────────

/** Fill for a bar in a table cell: good, borderline, bad, or the plain series. */
type Fill = "bg-success-solid" | "bg-warning-solid" | "bg-danger-solid" | "bg-chart-bar";
const DASH = String.fromCharCode(0x2014);

// ── Formatters ───────────────────────────────────────────────────────────────

const money = (n: number, cur = "USD") =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: cur, minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(n);
const moneyK = (n: number) => (n >= 1000 ? `$${(n / 1000).toFixed(1)}K` : `$${n.toFixed(1)}`);
const num = (n: number) => new Intl.NumberFormat("en-US").format(Math.round(n));
const pct = (n: number) => `${n.toFixed(1)}%`;
const x = (n: number) => `${n.toFixed(1)}x`;

function fmtDay(d: string) {
  const dt = new Date(d + "T00:00:00");
  return `${String(dt.getMonth() + 1).padStart(2, "0")}/${String(dt.getDate()).padStart(2, "0")}`;
}
function fmtRange(since: string, until: string) {
  const o: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", year: "numeric" };
  return `${new Date(since + "T00:00:00").toLocaleDateString("en-US", o)} - ${new Date(until + "T00:00:00").toLocaleDateString("en-US", o)}`;
}
function perfColor(roas: number): Fill {
  return roas >= 2.5 ? "bg-success-solid" : roas >= 1 ? "bg-warning-solid" : "bg-danger-solid";
}
function ctrColor(ctr: number): Fill {
  return ctr >= 2 ? "bg-success-solid" : ctr >= 1.2 ? "bg-warning-solid" : "bg-danger-solid";
}

// ── Small UI atoms ───────────────────────────────────────────────────────────

function Delta({ d }: { d: MetricDelta }) {
  if (d.deltaPct === null) return null;
  const up = d.deltaPct >= 0;
  const good = d.higherIsBetter ? up : !up;
  const Icon = up ? ArrowUp : ArrowDown;
  return (
    <span className={`inline-flex items-center gap-0.5 text-xs font-medium tnum ${good ? "text-success" : "text-danger"}`}>
      <Icon className="size-3" />
      {Math.abs(d.deltaPct).toFixed(1)}%
    </span>
  );
}

const LOGOS: Record<Platform, string> = {
  // Served with the app (from glincker/thesvg, MIT) so no third-party request is needed.
  meta: "/logos/meta.svg",
  google: "/logos/google-ads.svg",
};

function PlatformLogo({ platform, size = 14 }: { platform: Platform; size?: number }) {
  return (
    <img src={LOGOS[platform]} alt={platform === "meta" ? "Meta" : "Google Ads"} width={size} height={size} className="object-contain shrink-0" />
  );
}

function PlatformBadge({ platform }: { platform: Platform }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[0.8125rem] text-muted">
      <PlatformLogo platform={platform} size={14} />
      {platform === "meta" ? "Meta" : "Google"}
    </span>
  );
}

/** KPI tile with two metrics side by side (left + right), optional deltas. */
function KpiCard({
  left, right,
}: {
  left: { label: string; value: string; delta?: MetricDelta };
  right: { label: string; value: string; delta?: MetricDelta };
}) {
  const Cell = ({ m, align }: { m: { label: string; value: string; delta?: MetricDelta }; align: "left" | "right" }) => (
    <div className={align === "right" ? "text-right" : ""}>
      <span className="section-label">{m.label}</span>
      <div className={`mt-1 flex items-baseline gap-1.5 ${align === "right" ? "justify-end" : ""}`}>
        <span className="text-xl font-semibold leading-7 tnum">{m.value}</span>
        {m.delta && <Delta d={m.delta} />}
      </div>
    </div>
  );
  return (
    <div className="tile h-full flex-1">
      <div className="flex justify-between gap-4">
        <Cell m={left} align="left" />
        <Cell m={right} align="right" />
      </div>
    </div>
  );
}

/**
 * How current the numbers are.
 *
 * The dashboard reads synced rows rather than calling the ad platforms on every
 * page view, so it owes the reader an explicit answer to "when was this last
 * true?". A live-looking number with no timestamp is the dishonest version.
 */
type Freshness = {
  lastSyncAt: string | null; status: string | null; accounts: number;
  throughDate: string | null; daysBehind: number | null; stale: boolean;
  nextSyncAt: string | null; error: string | null;
};

function sinceLabel(iso: string | null): string {
  if (!iso) return "never";
  const then = new Date(iso.includes("T") ? iso : iso.replace(" ", "T") + "Z").getTime();
  const mins = Math.max(0, Math.round((Date.now() - then) / 60000));
  if (mins < 2) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} hour${hrs === 1 ? "" : "s"} ago`;
  const days = Math.round(hrs / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

function SyncBar({ freshness, needsSync, syncing, onSync }: {
  freshness: Freshness | null; needsSync: boolean; syncing: boolean; onSync: () => void;
}) {
  if (needsSync) {
    return (
      <div className="card no-print flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-sm">
        <span><span className="font-semibold">Connected, not yet synced.</span> The first sync is booked and the dashboard fills in when it lands {DASH} or pull your history now.</span>
        <button onClick={onSync} disabled={syncing} className="btn btn-secondary ml-auto">
          <RefreshCw className={`size-4 ${syncing ? "animate-spin" : ""}`} />
          {syncing ? "Syncing…" : "Run first sync"}
        </button>
      </div>
    );
  }
  if (!freshness?.lastSyncAt) return null;
  if (freshness.stale) {
    // The numbers are still rendered (they are real, just old), but a reader
    // must not mistake a stopped sync for a quiet account.
    return (
      <div className="no-print flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md bg-warning-tint px-4 py-3 text-sm text-warning">
        <span>
          <span className="font-semibold">These numbers have stopped updating.</span>{" "}
          Data runs through {freshness.throughDate}, {freshness.daysBehind} days behind. Last sync {sinceLabel(freshness.lastSyncAt)}
          {freshness.status && freshness.status !== "ok" ? ` (${freshness.status}${freshness.error ? `: ${freshness.error}` : ""})` : ""}.
        </span>
        <button onClick={onSync} disabled={syncing} className="btn btn-secondary ml-auto">
          <RefreshCw className={`size-4 ${syncing ? "animate-spin" : ""}`} />
          {syncing ? "Syncing…" : "Sync now"}
        </button>
      </div>
    );
  }
  return (
    <div className="no-print flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
      <span className="tnum">
        Synced {sinceLabel(freshness.lastSyncAt)}
        {freshness.throughDate ? ` · data through ${freshness.throughDate}` : ""}
      </span>
      {freshness.status && freshness.status !== "ok" && (
        <span className="text-warning">· last sync {freshness.status}{freshness.error ? `: ${freshness.error}` : ""}</span>
      )}
      <button onClick={onSync} disabled={syncing}
        className="underline underline-offset-2 hover:text-foreground disabled:opacity-50">
        {syncing ? "syncing…" : "sync now"}
      </button>
    </div>
  );
}

function PreviewBanner() {
  return (
    <div className="rounded-md bg-surface-sunken px-4 py-3 text-sm">
      <span className="font-semibold">Just a preview.</span> These are sample numbers so you can see how the dashboard works.
      Your real numbers will show up here once you connect an ads account.
    </div>
  );
}

/** Segmented control: a sunken track, the active option raised in white (never an ink fill). */
function Segmented<T extends string>({ options, value, onChange, label }: {
  options: { value: T; label: string }[]; value: T; onChange: (v: T) => void; label: string;
}) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} onClick={() => onChange(o.value)} aria-pressed={o.value === value}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ── Combo chart (bars + line, dual axis), hand-rolled SVG ─────────────────────

function ComboChart({
  data, barKey, lineKey, barLabel, lineLabel,
}: {
  data: DailyPoint[];
  barKey: "spend" | "conversions" | "clicks";
  lineKey: "roas" | "convRate" | "ctr";
  barLabel: string;
  lineLabel: string;
}) {
  // The SVG stretches to its box; the day labels are HTML under it, so they
  // stay 12px however wide the card is, and the outer ones stay inside it.
  const W = 560, H = 160;
  const pad = { t: 8, b: 2, l: 4, r: 4 };
  const cw = W - pad.l - pad.r;
  const ch = H - pad.t - pad.b;
  if (data.length === 0) return <div className="card h-44" />;

  const barMax = Math.max(...data.map((d) => d[barKey]), 1);
  const lineMax = Math.max(...data.map((d) => d[lineKey]), 0.001);
  const n = data.length;
  const slot = cw / n;
  const bw = Math.max(2, Math.min(slot * 0.6, 14));
  const cx = (i: number) => pad.l + slot * i + slot / 2;
  const by = (v: number) => pad.t + ch - (v / barMax) * ch;
  const ly = (v: number) => pad.t + ch - (v / lineMax) * ch;
  const linePts = data.map((d, i) => `${cx(i)},${ly(d[lineKey])}`).join(" ");
  const tickEvery = Math.max(1, Math.round(n / 5));

  return (
    <div className="card p-4">
      <div className="mb-3 flex items-center gap-4">
        <span className="flex items-center gap-1.5">
          <span className="inline-block size-2.5 rounded-xs bg-chart-bar" />
          <span className="section-label">{barLabel}</span>
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-0.5 w-4 rounded-full bg-chart-line" />
          <span className="section-label">{lineLabel}</span>
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block h-[8.5rem] w-full" aria-hidden>
        {data.map((d, i) => (
          <rect key={i} x={cx(i) - bw / 2} y={by(d[barKey])} width={bw} height={pad.t + ch - by(d[barKey])} className="fill-chart-bar" rx={1.5} />
        ))}
        <polyline points={linePts} fill="none" className="stroke-chart-line" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round"
          vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="relative mt-1 h-4">
        {data.map((d, i) =>
          i % tickEvery === 0 ? (
            <span key={i} className="absolute -translate-x-1/2 text-xs leading-4 text-muted tnum" style={{ left: `clamp(1.125rem, ${(cx(i) / W) * 100}%, calc(100% - 1.125rem))` }}>
              {fmtDay(d.date)}
            </span>
          ) : null,
        )}
      </div>
    </div>
  );
}

/** A thin bar inside a table cell: the sunken track, the value's share filled. */
function CellBar({ w, fill, min = 4 }: { w: number; fill: Fill; min?: number }) {
  return (
    <div className="h-1.5 w-12 shrink-0 overflow-hidden rounded-full bg-surface-sunken sm:w-16">
      <div className={`h-full rounded-full ${fill}`} style={{ width: `${Math.max(min, Math.min(100, w * 100))}%` }} />
    </div>
  );
}

// ── Channel table (Account View) ─────────────────────────────────────────────

function ChannelTable({ channels }: { channels: { platform: Platform; metrics: Metrics }[] }) {
  const max = Math.max(...channels.map((c) => c.metrics.spend), 1);
  const Bar = ({ w, fill, value }: { w: number; fill: Fill; value: string }) => (
    <div className="flex items-center justify-end gap-2">
      <CellBar w={w} fill={fill} />
      <span className="w-12 text-right tnum">{value}</span>
    </div>
  );
  return (
    <div className="card overflow-x-auto">
      <table className="tbl min-w-[32rem]">
        <thead>
          <tr>
            <th>Channel</th>
            <th className="num">Ad spend</th>
            <th className="num">ROAS</th>
            <th className="num">Conv. rate</th>
            <th className="num">Conversions</th>
          </tr>
        </thead>
        <tbody>
          {channels.map((c) => (
            <tr key={c.platform}>
              <td><PlatformBadge platform={c.platform} /></td>
              <td><Bar w={c.metrics.spend / max} fill="bg-chart-bar" value={moneyK(c.metrics.spend)} /></td>
              <td><Bar w={Math.min(1, c.metrics.roas / 5)} fill={perfColor(c.metrics.roas)} value={x(c.metrics.roas)} /></td>
              <td><Bar w={Math.min(1, c.metrics.convRate / 10)} fill="bg-chart-bar" value={pct(c.metrics.convRate)} /></td>
              <td><Bar w={1} fill="bg-chart-bar" value={num(c.metrics.conversions)} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ── Top issues ───────────────────────────────────────────────────────────────

const sevBar = { high: "bg-danger-solid", medium: "bg-warning-solid", low: "bg-faint" } as const;

function MiniDelta({ label, value, delta }: { label: string; value: string; delta: number | null }) {
  return (
    <span className="text-muted">
      {label} <span className="font-medium text-foreground tnum">{value}</span>
      {delta !== null && (
        <span className={`ml-1 tnum ${delta >= 0 ? "text-success" : "text-danger"}`}>
          {delta >= 0 ? "+" : ""}
          {delta.toFixed(0)}%
        </span>
      )}
    </span>
  );
}

function IssueRow({ account, issues }: { account: AccountSummary; issues: Issue[] }) {
  const m = account.metrics;
  const p = account.prev;
  const ch = (a: number, b: number | undefined | null) => (b && b > 0 ? ((a - b) / b) * 100 : null);
  return (
    <div className="relative border-b border-rule last:border-b-0">
      <span className={`row-bar ${sevBar[issues[0]?.severity ?? "medium"]}`} aria-hidden />
      <div className="py-3 pl-5 pr-5">
        <div className="mb-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-sm font-medium">{account.name}</span>
          <span className="chip">{account.platform === "meta" ? "Meta" : "Google Ads"}</span>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.8125rem]">
            <MiniDelta label="Spend" value={moneyK(m.spend)} delta={ch(m.spend, p?.spend)} />
            <MiniDelta label="Conv" value={num(m.conversions)} delta={ch(m.conversions, p?.conversions)} />
            <MiniDelta label="ROAS" value={x(m.roas)} delta={ch(m.roas, p?.roas)} />
          </div>
        </div>
        <ul className="space-y-2">
          {issues.map((it) => (
            <li key={it.id} className="text-[0.8125rem] leading-5 text-muted">
              <span>
                <strong className="font-medium text-foreground">{it.title}</strong>: {it.detail}
              </span>
              <div>
                <strong className="font-medium text-foreground">Action:</strong> {it.action}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function TopIssues({ items, title, note }: { items: { account: AccountSummary; issues: Issue[] }[]; title: string; note?: string }) {
  if (items.length === 0) return null;
  return (
    <div className="card">
      <div className="flex items-baseline gap-2 border-b border-border px-5 py-3">
        <h3 className="card-title">{title}</h3>
        {note && <span className="text-[0.8125rem] text-muted">{note}</span>}
      </div>
      <div>
        {items.map((it) => (
          <IssueRow key={it.account.id} account={it.account} issues={it.issues} />
        ))}
      </div>
    </div>
  );
}

// ── Portfolio table ──────────────────────────────────────────────────────────

function PortfolioTable({ accounts }: { accounts: AccountSummary[] }) {
  const maxCtr = Math.max(...accounts.map((a) => a.metrics.ctr), 1);
  return (
    <div className="card overflow-x-auto">
      <table className="tbl min-w-[44rem]">
        <thead>
          <tr>
            <th>Account</th>
            <th>Platform</th>
            <th>ROAS</th>
            <th>CTR</th>
            <th className="num">Cost</th>
            <th className="num">CPA</th>
            <th className="num">Conv</th>
          </tr>
        </thead>
        <tbody>
          {accounts.map((a) => {
            const m = a.metrics;
            const cpaBad = m.roas < 2;
            return (
              <tr key={a.id}>
                <td className="whitespace-nowrap font-medium">{a.name}</td>
                <td><PlatformBadge platform={a.platform} /></td>
                <td>
                  <div className="flex items-center gap-2">
                    <span className="w-9 font-medium tnum">{x(m.roas)}</span>
                    <CellBar w={m.roas / 7} fill={perfColor(m.roas)} min={6} />
                  </div>
                </td>
                <td>
                  <div className="flex items-center gap-2">
                    <span className="w-9 tnum">{pct(m.ctr)}</span>
                    <CellBar w={m.ctr / maxCtr} fill={ctrColor(m.ctr)} min={6} />
                  </div>
                </td>
                <td className="num whitespace-nowrap">{money(m.spend)}</td>
                <td className={`num whitespace-nowrap ${cpaBad ? "font-medium text-danger" : ""}`}>{money(m.cpa)}</td>
                <td className="num whitespace-nowrap">{num(m.conversions)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ── Phase 2: analyst report rendering (same component vocabulary) ─────────────

const CHART_KEYS = {
  "spend-roas": { barKey: "spend", lineKey: "roas" },
  "conv-rate": { barKey: "conversions", lineKey: "convRate" },
  "clicks-ctr": { barKey: "clicks", lineKey: "ctr" },
} as const;
const toneText: Record<Tone, string> = { good: "text-success", warn: "text-warning", bad: "text-danger", info: "text-muted" };
/** A tone as a fill: the tint role behind the same hue's text role. */
const toneFill: Record<Tone, string> = {
  good: "bg-success-tint text-success", warn: "bg-warning-tint text-warning", bad: "bg-danger-tint text-danger", info: "bg-surface-sunken text-muted",
};
const sevTone: Record<Severity, Tone> = { high: "bad", medium: "warn", low: "info" };
const sevLabel: Record<Severity, string> = { high: "High", medium: "Medium", low: "Low" };

function ReportBlock({ block, daily }: { block: Block; daily: DailyPoint[] }) {
  switch (block.kind) {
    case "prose":
      return <p className="text-sm leading-relaxed">{block.text}</p>;
    case "callout":
      return <div className={`rounded-sm px-3.5 py-2.5 text-sm font-medium ${toneFill[block.tone]}`}>{block.text}</div>;
    case "kpis": {
      const it = block.items;
      const pairs = [[it[0], it[1]], [it[2], it[3]], [it[4], it[5]]].filter((p) => p[0]);
      return (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {pairs.map((p, i) => (
            <KpiCard key={i}
              left={{ label: p[0].label, value: p[0].value, delta: p[0].deltaPct != null ? { value: 0, prev: 0, deltaPct: p[0].deltaPct, higherIsBetter: p[0].higherIsBetter ?? true } : undefined }}
              right={p[1] ? { label: p[1].label, value: p[1].value, delta: p[1].deltaPct != null ? { value: 0, prev: 0, deltaPct: p[1].deltaPct, higherIsBetter: p[1].higherIsBetter ?? true } : undefined } : { label: "", value: "" }}
            />
          ))}
        </div>
      );
    }
    case "chart": {
      const k = CHART_KEYS[block.chart];
      return <ComboChart data={daily} barKey={k.barKey} lineKey={k.lineKey} barLabel={block.barLabel} lineLabel={block.lineLabel} />;
    }
    case "table":
      return (
        <div className="card overflow-x-auto">
          <table className="tbl min-w-[28rem]">
            <thead>
              <tr>
                {block.columns.map((col, i) => (
                  <th key={i} className={col.align === "right" ? "num" : ""}>{col.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, ri) => (
                <tr key={ri}>
                  {row.map((cell, ci) => (
                    <td key={ci} className={`tnum ${cell.align === "right" ? "text-right" : "text-left"} ${cell.tone ? toneText[cell.tone] : ""}`}>{cell.text}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "findings":
      return (
        <ul className="space-y-3">
          {block.items.map((f, i) => (
            <li key={i} className="relative pl-4">
              <span className={`absolute bottom-0.5 left-0 top-0.5 w-[3px] rounded-full ${sevBar[f.severity]}`} aria-hidden />
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold">{f.title}</span>
                <span className={`badge ${toneFill[sevTone[f.severity]]}`}>{sevLabel[f.severity]}</span>
              </div>
              <p className="mt-1 text-[0.8125rem] leading-relaxed text-muted">{f.detail}</p>
              {f.recommendation && <p className="mt-1 text-[0.8125rem] leading-relaxed"><strong className="font-medium">Advise:</strong> {f.recommendation}</p>}
            </li>
          ))}
        </ul>
      );
    case "recommendations":
      return (
        <ul className="space-y-2.5">
          {block.items.map((r, i) => (
            <li key={i} className="flex items-start gap-2.5">
              <span className={`badge ${r.priority === "P0" ? toneFill.bad : toneFill.info}`}>{r.priority === "P0" ? "High" : r.priority === "P1" ? "Medium" : "Low"}</span>
              <span className="flex-1 text-sm leading-relaxed">{r.text}</span>
              {r.impact && <span className={`badge tnum ${toneFill.warn}`}>{r.impact}</span>}
            </li>
          ))}
        </ul>
      );
    case "scorecard":
      return (
        <div className="flex flex-col gap-5 sm:flex-row sm:gap-8">
          <div className="flex shrink-0 items-baseline gap-2 sm:flex-col sm:items-start">
            <div className="flex items-baseline gap-1">
              <span className="text-[1.75rem] font-semibold leading-none tnum">{block.score}</span>
              <span className="text-[0.9375rem] text-muted tnum">/100</span>
            </div>
            <span className={`badge ${toneFill[block.score >= 70 ? "good" : block.score >= 50 ? "warn" : "bad"]}`}>{block.rating}</span>
          </div>
          <div className="min-w-0 flex-1">
            {block.categories.map((cat, i) => (
              <div key={i} className="flex items-start gap-3 border-b border-rule py-2.5 first:pt-0 last:border-b-0 last:pb-0">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold">{cat.name}</span>
                    <span className={`badge ${toneFill[cat.tone]}`}>{cat.rating ?? "No data"}</span>
                    {cat.worst && <span className={`badge ${toneFill.bad}`}>Start here</span>}
                  </div>
                  <p className="mt-0.5 text-[0.8125rem] leading-relaxed text-muted">{cat.detail}</p>
                </div>
                <div className="shrink-0 text-right">
                  <span className="text-[0.9375rem] font-semibold tnum">{cat.score ?? DASH}</span>
                  {cat.atStake && <div className="whitespace-nowrap text-xs text-warning tnum">{cat.atStake}</div>}
                </div>
              </div>
            ))}
          </div>
        </div>
      );
  }
}

function ReportSectionCard({ section, daily }: { section: ReportSection; daily: DailyPoint[] }) {
  const charts = section.blocks.every((b) => b.kind === "chart");
  // KPI tiles and tables bring their own boxes.
  const bare = section.blocks.every((b) => b.kind === "kpis" || b.kind === "table");
  const body = (
    charts ? (
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
        {section.blocks.map((b, i) => <ReportBlock key={i} block={b} daily={daily} />)}
      </div>
    ) : (
      <div className="space-y-3.5">{section.blocks.map((b, i) => <ReportBlock key={i} block={b} daily={daily} />)}</div>
    )
  );
  return (
    <section className="print-block">
      <div className="mb-2 flex min-h-7 items-baseline gap-2">
        <h3 className="card-title">{section.eyebrow}</h3>
        {section.note && <span className="text-[0.8125rem] text-muted tnum">{section.note}</span>}
      </div>
      {charts || bare ? body : <div className="card p-5">{body}</div>}
    </section>
  );
}

function ReportDocView({ doc }: { doc: ReportDoc }) {
  return (
    <div className="space-y-6">
      <div className="card print-block p-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <span className="section-label">{doc.title}</span>
            <h2 className="card-title mt-1">{doc.account.name}</h2>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <PlatformBadge platform={doc.account.platform} />
              <span className="text-[0.8125rem] text-muted tnum">{doc.subtitle.split(" · ").slice(-1)[0]}</span>
              <span className="chip">{doc.ai ? "AI analysis" : "Rule-based"}</span>
              {doc.preview && <span className="chip">Preview</span>}
            </div>
          </div>
          <span className={`badge ${toneFill[doc.health.tone]}`}>{doc.health.label}</span>
        </div>
      </div>
      {doc.sections.map((s, i) => <ReportSectionCard key={i} section={s} daily={doc.daily} />)}
    </div>
  );
}

function ReportGallery({
  recipes, selected, onPick, selectedPlatform, preview,
}: {
  recipes: RecipeMeta[]; selected: string; onPick: (id: string) => void;
  /** Platform of the account picked in the toolbar (gates platform-specific recipes on live data). */
  selectedPlatform: Platform | null; preview: boolean;
}) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {recipes.map((r) => {
        const active = r.id === selected;
        // Preview mode swaps in a matching sample account server-side, so cards stay enabled.
        const mismatch = r.available && !preview && selectedPlatform !== null && !r.platforms.includes(selectedPlatform);
        const enabled = r.available && !mismatch;
        return (
          <button key={r.id} disabled={!enabled} onClick={() => enabled && onPick(r.id)} aria-pressed={active}
            className={`flex flex-col items-start rounded-md p-4 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
              active ? "bg-surface-sunken shadow-[inset_0_0_0_1px_var(--color-foreground)]" : "bg-surface shadow-edge hover:bg-surface-sunken"
            } ${!enabled ? "cursor-not-allowed opacity-60" : ""}`}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[0.9375rem] font-semibold">{r.name}</span>
              <span className="inline-flex items-center gap-1">
                {r.platforms.map((p) => <PlatformLogo key={p} platform={p} size={12} />)}
              </span>
              {!r.available && <span className="chip">{r.locked ?? "Soon"}</span>}
              {mismatch && <span className="chip">{r.platforms[0] === "meta" ? "Meta only" : "Google only"}</span>}
            </div>
            <p className="mt-1 text-[0.8125rem] leading-snug text-muted">{r.blurb}</p>
          </button>
        );
      })}
    </div>
  );
}

/** Loading is the shape of the answer: the KPI tiles and the table's rows. */
function DashboardSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="tile flex justify-between">
            <div className="space-y-2.5"><div className="skeleton h-3 w-20" /><div className="skeleton h-4 w-28" /></div>
            <div className="flex flex-col items-end space-y-2.5"><div className="skeleton h-3 w-10" /><div className="skeleton h-4 w-14" /></div>
          </div>
        ))}
      </div>
      <div className="card space-y-4 p-5">
        {[64, 80, 52, 72, 60, 70].map((w, i) => (
          <div key={i} className="flex items-center gap-4">
            <div className="skeleton h-3 w-32 shrink-0" />
            <div className="skeleton h-3" style={{ width: `${w}%` }} />
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Toolbar ──────────────────────────────────────────────────────────────────

const RANGES = [{ label: "7D", days: 7 }, { label: "30D", days: 30 }, { label: "90D", days: 90 }];
type View = "account" | "portfolio" | "reports";
const VIEWS: View[] = ["account", "portfolio", "reports"];
const VIEW_TITLES: Record<View, string> = { portfolio: "Portfolio", account: "Account", reports: "Reports" };

// The view, account, range and report live in the query string so a reload
// (and the dashboard's restored URL) reopens the same screen.
const initialParams = new URLSearchParams(window.location.search);
const initialView = (VIEWS as string[]).includes(initialParams.get("view") ?? "") ? (initialParams.get("view") as View) : "portfolio";
const initialDays = RANGES.some((r) => String(r.days) === initialParams.get("days")) ? Number(initialParams.get("days")) : 30;

const NAV_GROUPS = [{ items: [
  { id: "portfolio", label: "Portfolio", icon: "layout-dashboard", href: "/?view=portfolio", home: true },
  { id: "account", label: "Account", icon: "bar-chart-3", href: "/?view=account" },
  { id: "reports", label: "Reports", icon: "file-text", href: "/?view=reports" },
] }];

/**
 * The page's two toolbar rows. Row one is 40px, the height of the sidebar's
 * brand row, so their rules run across as one line: the view's title and its
 * count. Row two holds the view's state at the left (account, range) and its
 * one action at the right.
 */
function Toolbar({
  view, count, accounts, accountId, setAccountId, days, setDays, range, refreshing, onRefresh, onGenerate, generating,
}: {
  view: View; count?: string; accounts: AccountRef[]; accountId: string | null; setAccountId: (id: string) => void;
  days: number; setDays: (d: number) => void; range: { since: string; until: string } | null;
  refreshing: boolean; onRefresh: () => void; onGenerate: () => void; generating: boolean;
}) {
  const selected = accounts.find((a) => a.id === accountId);
  const showPicker = view === "account" || view === "reports";
  return (
    <div className="no-print sticky top-0 z-10 bg-background">
      <header className="flex h-10 items-center gap-2 border-b border-border px-4">
        <h1 className="truncate text-sm font-semibold">{VIEW_TITLES[view]}</h1>
        {count && <span className="shrink-0 text-[0.8125rem] text-muted tnum">{count}</span>}
      </header>
      <div className="flex min-h-11 flex-wrap items-center gap-2 border-b border-border px-4 py-1.5">
        {showPicker && (
          <label className="select-trigger">
            {selected && <PlatformLogo platform={selected.platform} size={16} />}
            <select value={accountId ?? ""} onChange={(e) => setAccountId(e.target.value)} aria-label="Account" className="max-w-[16rem]">
              {accounts.length === 0 && <option value="">Select account</option>}
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>{a.name} · {a.platform === "meta" ? "Meta" : "Google"}</option>
              ))}
            </select>
            <ChevronDown />
          </label>
        )}

        <Segmented label="Date range" value={String(days)} onChange={(v) => setDays(Number(v))}
          options={RANGES.map((r) => ({ value: String(r.days), label: r.label }))} />

        <span className="inline-flex h-7 items-center gap-1.5 px-1 text-[0.8125rem] text-muted tnum">
          <Calendar className="size-4 shrink-0" />
          {range ? fmtRange(range.since, range.until) : DASH}
        </span>

        <div className="ml-auto flex items-center gap-1.5">
          {view === "reports" ? (
            <button onClick={onGenerate} disabled={generating || (!accountId && accounts.length > 0)} className="btn btn-primary">
              <Sparkles className="size-4" />{generating ? "Generating…" : "Generate"}
            </button>
          ) : (
            <button onClick={onRefresh} className="icon-btn" aria-label="Refresh">
              <RefreshCw className={`size-4 ${refreshing ? "animate-spin" : ""}`} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ── App ──────────────────────────────────────────────────────────────────────

export function App() {
  const [view, setView] = useState<View>(initialView);
  const [accounts, setAccounts] = useState<AccountRef[]>([]);
  const [accountId, setAccountId] = useState<string | null>(initialParams.get("account"));
  const [days, setDays] = useState(initialDays);
  const [portfolio, setPortfolio] = useState<PortfolioReport | null>(null);
  const [account, setAccount] = useState<AccountReport | null>(null);
  const [recipes, setRecipes] = useState<RecipeMeta[]>([]);
  const [recipe, setRecipe] = useState(initialParams.get("report") || "account-audit");
  const [report, setReport] = useState<ReportDoc | null>(null);
  const [generating, setGenerating] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  const range = useMemo(() => {
    const until = new Date();
    const since = new Date(until);
    since.setDate(since.getDate() - (days - 1));
    const iso = (d: Date) => d.toISOString().split("T")[0];
    return { since: iso(since), until: iso(until) };
  }, [days]);
  const qs = `since=${range.since}&until=${range.until}`;

  const [previewAccounts, setPreviewAccounts] = useState(false);
  const [freshness, setFreshness] = useState<Freshness | null>(null);
  const [needsSync, setNeedsSync] = useState(false);
  const [syncing, setSyncing] = useState(false);

  function loadState() {
    return fetch("/api/state").then((r) => r.json()).then((d) => {
      setFreshness(d.freshness ?? null);
      setNeedsSync(Boolean(d.needsSync));
    }).catch(() => {});
  }

  useEffect(() => { loadState(); }, []);

  // A sync is the only thing in this app that reads an ad platform, so it is an
  // explicit action rather than something a page view triggers.
  function runSyncNow() {
    setSyncing(true); setError(null);
    fetch("/api/sync", { method: "POST" })
      .then((r) => r.json())
      .then((d) => { if (d.error) setError(d.error); })
      .catch((e) => setError(String(e)))
      .finally(() => {
        setSyncing(false);
        loadState();
        setNonce((n) => n + 1);
      });
  }

  useEffect(() => {
    fetch("/api/accounts").then((r) => r.json()).then((data) => {
      const list: AccountRef[] = data.accounts ?? [];
      setAccounts(list);
      setPreviewAccounts(Boolean(data.preview));
      if (data.needsSync) setNeedsSync(true);
      setAccountId((cur) => (cur && list.some((a) => a.id === cur) ? cur : list[0]?.id ?? null));
    }).catch(() => {});
    fetch("/api/reports").then((r) => r.json()).then((d) => setRecipes(d.recipes ?? [])).catch(() => {});
  }, []);

  // Switching to an account whose platform can't run the selected recipe falls
  // back to the cross-platform audit (live data only; preview swaps server-side).
  const selectedPlatform = accounts.find((a) => a.id === accountId)?.platform ?? null;
  useEffect(() => {
    if (previewAccounts || !selectedPlatform) return;
    const r = recipes.find((x) => x.id === recipe);
    if (r && !r.platforms.includes(selectedPlatform)) setRecipe("account-audit");
  }, [selectedPlatform, previewAccounts, recipes, recipe]);

  useEffect(() => {
    if (view !== "portfolio") return;
    setRefreshing(true); setError(null);
    fetch(`/api/portfolio?${qs}`).then((r) => r.json())
      .then((d) => (d.error ? setError(d.error) : setPortfolio(d)))
      .catch((e) => setError(String(e))).finally(() => setRefreshing(false));
  }, [view, qs, nonce]);

  useEffect(() => {
    if (view !== "account" || !accountId) return;
    const acc = accounts.find((a) => a.id === accountId);
    const plat = acc ? `&platform=${acc.platform}` : "";
    setRefreshing(true); setError(null);
    fetch(`/api/account?account_id=${encodeURIComponent(accountId)}${plat}&${qs}`).then((r) => r.json())
      .then((d) => (d.error ? setError(d.error) : setAccount(d)))
      .catch((e) => setError(String(e))).finally(() => setRefreshing(false));
  }, [view, accountId, qs, nonce, accounts]);

  useEffect(() => { setReport(null); }, [accountId, recipe, days]);

  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set("view", view);
    url.searchParams.set("days", String(days));
    if (accountId && view !== "portfolio") url.searchParams.set("account", accountId);
    else url.searchParams.delete("account");
    if (view === "reports") url.searchParams.set("report", recipe);
    else url.searchParams.delete("report");
    window.history.replaceState(null, "", url);
    reportLocation(url.pathname + url.search);
  }, [view, accountId, days, recipe]);

  function generate() {
    const acc = accounts.find((a) => a.id === accountId);
    const plat = acc ? `&platform=${acc.platform}` : "";
    setGenerating(true); setError(null);
    fetch(`/api/report?recipe=${recipe}&account_id=${encodeURIComponent(accountId ?? "")}${plat}&${qs}`).then((r) => r.json())
      .then((d) => (d.error ? setError(d.error) : setReport(d)))
      .catch((e) => setError(String(e))).finally(() => setGenerating(false));
  }

  const preview = (view === "portfolio" ? portfolio?.preview : view === "account" ? account?.preview : report?.preview) ?? false;
  const currency = account?.account.currency ?? "USD";
  const count = view === "portfolio" && portfolio
    ? `${portfolio.accounts.length} account${portfolio.accounts.length === 1 ? "" : "s"}`
    : view === "reports" && recipes.length ? `${recipes.length} reports` : undefined;

  return (
    // One <AppNav>: inside Clawnify the dashboard draws these views in its own
    // sidebar; anywhere else the SDK draws them as the app's sidebar (a rail at
    // 768px and up, a strip above the page below it).
    <div className="app-shell flex h-dvh flex-col overflow-hidden md:flex-row">
      <AppNav title="Ads Report" icon="bar-chart-3" groups={NAV_GROUPS} active={view}
        onNavigate={(item) => setView(item.id as View)} />

      <main className="app-main min-h-0 min-w-0 flex-1 overflow-y-auto bg-background">
        <Toolbar
          view={view} count={count} accounts={accounts} accountId={accountId} setAccountId={setAccountId}
          days={days} setDays={setDays} range={range} refreshing={refreshing} onRefresh={() => setNonce((n) => n + 1)}
          onGenerate={generate} generating={generating}
        />

        <div className="space-y-6 px-4 py-5">
          {!previewAccounts && (
            <SyncBar freshness={freshness} needsSync={needsSync} syncing={syncing} onSync={runSyncNow} />
          )}

          {error && (
            <div role="alert" className="no-print rounded-md bg-danger-tint px-4 py-3 text-sm text-danger">{error}</div>
          )}

          {/* ── Portfolio View ── */}
          {view === "portfolio" && portfolio && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <KpiCard left={{ label: "Total spend", value: money(portfolio.totals.spend) }} right={{ label: "ROAS", value: x(portfolio.totals.roas) }} />
                <KpiCard left={{ label: "Conversions", value: num(portfolio.totals.conversions) }} right={{ label: "CPA", value: money(portfolio.totals.cpa) }} />
                <KpiCard left={{ label: "Clicks", value: num(portfolio.totals.clicks) }} right={{ label: "CTR", value: pct(portfolio.totals.ctr) }} />
              </div>
              {preview && <PreviewBanner />}
              <PortfolioTable accounts={portfolio.accounts} />
              <TopIssues items={portfolio.topIssues} title="Top issues to fix" note="3 lowest-ROAS accounts" />
            </div>
          )}

          {/* ── Account View ── */}
          {view === "account" && account && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <KpiCard left={{ label: "Cost", value: money(account.kpis.cost.value, currency), delta: account.kpis.cost }} right={{ label: "ROAS", value: x(account.kpis.roas.value), delta: account.kpis.roas }} />
                <KpiCard left={{ label: "Conversions", value: num(account.kpis.conversions.value), delta: account.kpis.conversions }} right={{ label: "Conv. rate", value: pct(account.kpis.convRate.value), delta: account.kpis.convRate }} />
                <KpiCard left={{ label: "Clicks", value: num(account.kpis.clicks.value), delta: account.kpis.clicks }} right={{ label: "CTR", value: pct(account.kpis.ctr.value), delta: account.kpis.ctr }} />
              </div>
              {preview && <PreviewBanner />}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
                <ComboChart data={account.daily} barKey="spend" lineKey="roas" barLabel="Cost" lineLabel="ROAS" />
                <ComboChart data={account.daily} barKey="conversions" lineKey="convRate" barLabel="Conversions" lineLabel="Conv. rate" />
                <ComboChart data={account.daily} barKey="clicks" lineKey="ctr" barLabel="Clicks" lineLabel="CTR" />
              </div>
              <ChannelTable channels={account.channels} />
              <TopIssues
                items={[{ account: { ...account.account, metrics: account.channels[0]?.metrics ?? ({} as Metrics), prev: null }, issues: account.issues }].filter((i) => i.issues.length > 0)}
                title="Top issues to fix"
              />
            </div>
          )}

          {((view === "portfolio" && !portfolio) || (view === "account" && !account)) && !error && <DashboardSkeleton />}

          {/* ── Reports View (Phase 2) ── */}
          {view === "reports" && (
            <div className="space-y-6">
              <div className="no-print">
                <ReportGallery recipes={recipes} selected={recipe} onPick={setRecipe} selectedPlatform={selectedPlatform} preview={previewAccounts} />
              </div>
              {report ? (
                <>
                  <div className="no-print flex flex-wrap items-center justify-between gap-3">
                    <span className="text-[0.8125rem] text-muted">
                      {report.ai ? "Analysis by AI" : "Rule-based analysis"}
                      {report.reusedData && (
                        <span className="ml-2 text-warning">· reused recent data{report.dataNote ? `. ${report.dataNote}` : ""}</span>
                      )}
                    </span>
                    <button onClick={() => window.print()} className="btn btn-secondary">
                      <Download className="size-4" />Download PDF
                    </button>
                  </div>
                  <ReportDocView doc={report} />
                </>
              ) : (
                <div className="no-print flex flex-col items-center gap-1 px-6 py-12 text-center">
                  <p className="text-[0.9375rem] font-semibold">No report yet</p>
                  <p className="max-w-sm text-sm text-muted">Pick a report and an account, then press Generate.</p>
                </div>
              )}
            </div>
          )}

          <footer className="no-print flex flex-wrap items-center justify-end gap-x-6 gap-y-1 border-t border-border pt-4 text-xs text-muted">
            <span>OpenAdsReport</span>
            <span className="font-mono">API: /api/portfolio · /api/account · /api/report</span>
          </footer>
        </div>
      </main>
    </div>
  );
}
