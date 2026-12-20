import { useEffect, useMemo, useState } from "react"

type Singer = {
  name: string
  color: string
  score: number
  pitch: number
  timing: number
  lyrics: number
  harmony: number
  tone: string
  status: string
}

const singers: Singer[] = [
  { name: "Maya", color: "coral", score: 91, pitch: 94, timing: 88, lyrics: 96, harmony: 84, tone: "warm", status: "Locked in" },
  { name: "Jules", color: "cyan", score: 84, pitch: 86, timing: 91, lyrics: 82, harmony: 79, tone: "bright", status: "On track" },
  { name: "Rin", color: "yellow", score: 77, pitch: 79, timing: 74, lyrics: 81, harmony: 71, tone: "airy", status: "Find your center" },
]

const pitchPath = "M 0 73 C 22 69, 30 62, 46 64 S 68 77, 88 67 S 112 43, 135 53 S 158 75, 180 62 S 204 29, 229 42 S 249 65, 270 52 S 297 36, 320 45 S 347 78, 368 64 S 395 44, 420 48 S 450 66, 475 51 S 500 34, 526 39 S 553 67, 580 56 S 607 47, 630 48 S 654 66, 680 53 S 710 37, 735 43 S 758 62, 785 54 S 810 45, 838 50 S 863 68, 890 57 S 916 43, 940 47 S 965 64, 990 52 S 1018 40, 1040 46"
const guidePath = "M 0 57 C 35 57, 48 52, 80 54 S 124 65, 160 56 S 212 45, 250 51 S 304 66, 340 55 S 395 43, 435 51 S 490 64, 530 53 S 585 43, 625 51 S 680 63, 720 54 S 778 44, 820 52 S 875 64, 910 53 S 970 43, 1010 51 S 1035 54, 1040 54"

function ScoreBar({ value, color }: { value: number; color: string }) {
  return (
    <div className="score-bar" style={{ "--bar-color": `var(--${color})`, "--bar-width": `${value}%` } as React.CSSProperties}>
      <span />
    </div>
  )
}

function Metric({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div className="metric">
      <div className="metric-label"><span>{label}</span><b>{value}</b></div>
      <ScoreBar value={value} color={color} />
    </div>
  )
}

export default function App() {
  const [isLive, setIsLive] = useState(true)
  const [elapsed, setElapsed] = useState(87)
  const [activeSinger, setActiveSinger] = useState("Maya")

  useEffect(() => {
    if (!isLive) return
    const timer = window.setInterval(() => setElapsed((time) => (time >= 204 ? 0 : time + 1)), 1000)
    return () => window.clearInterval(timer)
  }, [isLive])

  const timestamp = useMemo(() => `${String(Math.floor(elapsed / 60)).padStart(2, "0")}:${String(elapsed % 60).padStart(2, "0")}`, [elapsed])
  const active = singers.find((singer) => singer.name === activeSinger) ?? singers[0]

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark">◎</span><span>KARAOKE<br /><em>GRADER</em></span></div>
        <div className="rail-label">SESSION</div>
        <nav>
          <a className="nav-item active" href="#live"><span className="nav-icon">◉</span>Live room<span className="live-dot" /></a>
          <a className="nav-item" href="#performances"><span className="nav-icon">▤</span>Performances<span className="nav-count">12</span></a>
          <a className="nav-item" href="#library"><span className="nav-icon">▧</span>Song library</a>
        </nav>
        <div className="rail-label setup-label">SETUP</div>
        <nav>
          <a className="nav-item" href="#microphones"><span className="nav-icon">♢</span>Microphones</a>
          <a className="nav-item" href="#scoring"><span className="nav-icon">⌁</span>Scoring rules</a>
        </nav>
        <div className="sidebar-bottom"><div className="local-badge"><span className="pulse-dot" />LOCAL MODE</div><p>Audio stays on this<br />computer.</p><div className="user-row"><span className="avatar">JP</span><span>João's room</span><span className="chevron">⌄</span></div></div>
      </aside>

      <section className="workspace" id="live">
        <header className="topbar"><div><div className="eyebrow">LIVE SESSION <span className="status-pill"><i /> Recording</span></div><h1>Midnight City <span>·</span> M83</h1></div><div className="top-actions"><button className="icon-button" aria-label="Settings">⚙</button><button className="end-button" onClick={() => setIsLive(false)}>{isLive ? "End session" : "Start session"}</button></div></header>

        <div className="content-grid">
          <section className="main-column">
            <div className="now-playing panel"><div className="album-art"><span>M83</span><strong>HURRY<br />UP,<br />WE'RE<br />DREAMING</strong><small>✦</small></div><div className="track-copy"><div className="track-kicker">NOW PLAYING</div><h2>Midnight City</h2><p>M83 <span>•</span> Hurry Up, We're Dreaming</p><div className="progress-wrap"><div className="progress-label"><span>{timestamp}</span><span>03:24</span></div><div className="track-progress"><span style={{ width: `${(elapsed / 204) * 100}%` }} /></div></div></div><button className="pause-button" onClick={() => setIsLive((current) => !current)} aria-label={isLive ? "Pause" : "Play"}>{isLive ? "Ⅱ" : "▶"}</button></div>

            <div className="panel pitch-panel"><div className="panel-heading"><div><div className="section-kicker">LIVE ANALYSIS</div><h3>Pitch lanes</h3></div><div className="legend"><span><i className="legend-line guide" />Guide vocal</span><span><i className="legend-line coral" />Maya</span><span><i className="legend-line cyan" />Jules</span><span><i className="legend-line yellow" />Rin</span></div></div><div className="pitch-chart"><div className="chart-y-labels"><span>B4</span><span>A#</span><span>A4</span><span>G#</span><span>G4</span></div><div className="chart-area"><div className="grid-lines"><i /><i /><i /><i /><i /></div><svg viewBox="0 0 1040 110" preserveAspectRatio="none" role="img" aria-label="Live pitch traces for three singers"><path d={guidePath} className="guide-path" /><path d={pitchPath} className="singer-path coral-path" /><path d="M 0 80 C 25 78, 36 84, 58 76 S 82 58, 110 69 S 140 82, 168 67 S 200 57, 224 64 S 252 82, 278 69 S 300 49, 330 55 S 360 75, 390 68 S 420 56, 445 61 S 475 82, 500 70 S 530 52, 560 58 S 590 79, 620 65 S 650 55, 680 60 S 715 82, 740 70 S 770 50, 800 58 S 835 77, 865 65 S 895 52, 925 59 S 955 78, 980 67 S 1010 58, 1040 62" className="singer-path cyan-path" /><path d="M 0 48 C 25 42, 45 51, 65 46 S 90 30, 120 43 S 145 65, 175 51 S 205 38, 235 45 S 265 63, 292 49 S 320 28, 350 40 S 380 59, 410 48 S 440 34, 470 42 S 500 62, 530 49 S 560 32, 590 38 S 620 58, 650 45 S 680 31, 710 40 S 740 58, 770 47 S 800 32, 830 40 S 860 61, 890 48 S 920 32, 950 42 S 980 59, 1010 48 S 1030 38, 1040 40" className="singer-path yellow-path" /></svg><div className="chart-x-labels"><span>1:20</span><span>1:30</span><span>1:40</span><span>1:50</span><span>2:00</span><span>2:10</span></div></div></div><div className="analysis-note"><span className="spark">✦</span><span><b>3 voices detected.</b> Scores use pitch accuracy, timing, lyric match, and blend — weighted equally.</span><button>How scoring works <span>→</span></button></div></div>

            <div className="section-heading"><div><div className="section-kicker">PERFORMANCE BREAKDOWN</div><h3>Individual scores</h3></div><div className="sort-control">Sort: <b>Score</b>⌄</div></div>
            <div className="singer-grid">{singers.map((singer) => <article className={`singer-card ${activeSinger === singer.name ? "selected" : ""}`} key={singer.name} onClick={() => setActiveSinger(singer.name)}><div className="card-top"><div className={`singer-avatar ${singer.color}`}>{singer.name.slice(0, 1)}</div><div><h4>{singer.name}</h4><span className={`singer-status ${singer.color}`}>{singer.status}</span></div><div className={`big-score ${singer.color}`}>{singer.score}<small>/100</small></div></div><div className="card-metrics"><Metric label="Pitch" value={singer.pitch} color={singer.color} /><Metric label="Timing" value={singer.timing} color={singer.color} /><Metric label="Lyrics" value={singer.lyrics} color={singer.color} /><Metric label="Blend" value={singer.harmony} color={singer.color} /></div><div className="card-footer"><span>Voice profile <b>{singer.tone}</b></span><span className="card-arrow">↗</span></div></article>)}</div>
          </section>

          <aside className="right-column"><div className="panel room-panel"><div className="section-kicker">ROOM STATUS</div><div className="room-title"><h3>3 singers</h3><span className="room-live"><i /> Listening</span></div><p>Each voice is being separated<br />and scored independently.</p><div className="mic-list">{singers.map((singer) => <div className="mic-row" key={singer.name}><span className={`mic-icon ${singer.color}`}>♢</span><span>{singer.name}<small>Mic {singers.indexOf(singer) + 1} · {singer.tone}</small></span><b className="mic-level"><i style={{ height: `${singer.score - 32}%` }} /></b><span className="check">✓</span></div>)}</div><button className="secondary-button">Manage microphones <span>→</span></button></div><div className="panel focus-panel"><div className="section-kicker">SELECTED SINGER</div><div className="focus-heading"><div className={`singer-avatar ${active.color}`}>{active.name.slice(0, 1)}</div><div><h3>{active.name}</h3><span>Currently in focus</span></div><div className={`focus-score ${active.color}`}>{active.score}</div></div><div className="focus-rule" /><div className="focus-tip"><span>✦</span><p><b>Nice control.</b><br />Your pitch is sitting right on the guide. Keep that energy through the next phrase.</p></div><button className="secondary-button">Open full report <span>→</span></button></div><div className="tip-card"><span className="tip-icon">⌁</span><div><b>Local-first scoring</b><p>Nothing leaves your machine. For the cleanest score, keep mics 1 m apart.</p></div><button aria-label="Dismiss tip">×</button></div></aside>
        </div>
      </section>
    </main>
  )
}
