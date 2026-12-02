import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity, AudioLines, Bell, ChevronDown, CircleHelp, Command, Gauge,
  Globe2, LayoutDashboard, LifeBuoy, Link2, MonitorPlay, Radio,
  Settings2, ShieldCheck, Sparkles, Video, Waves, Zap,
} from "lucide-react";

type Section = "Overview" | "Studio" | "Destinations" | "Overlays" | "Analytics" | "Settings";

const navigation: { label: Section; icon: typeof LayoutDashboard; hint: string }[] = [
  { label: "Overview", icon: LayoutDashboard, hint: "Your streaming command center" },
  { label: "Studio", icon: MonitorPlay, hint: "OBS and production controls" },
  { label: "Destinations", icon: Radio, hint: "Manage every platform in one place" },
  { label: "Overlays", icon: LayersIcon, hint: "Alerts and on-stream widgets" },
  { label: "Analytics", icon: Activity, hint: "Performance and stream history" },
  { label: "Settings", icon: Settings2, hint: "Application preferences" },
];

function LayersIcon(props: React.ComponentProps<typeof LayoutDashboard>) {
  return <Waves {...props} />;
}

function App() {
  const [section, setSection] = useState<Section>("Overview");
  const [notice, setNotice] = useState("The new desktop foundation is ready. Native service integration is the next migration phase.");
  const [noticeOpen, setNoticeOpen] = useState(true);
  const current = navigation.find((item) => item.label === section)!;

  const showNotice = (message: string) => {
    setNotice(message);
    setNoticeOpen(true);
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand-lockup">
          <div className="brand-icon"><Waves size={19} strokeWidth={2.4} /></div>
          <div><div className="brand-name">streamtry<span>.</span></div><div className="brand-caption">STUDIO / DESKTOP</div></div>
        </div>
        <div className="workspace-switcher">
          <div className="workspace-avatar">S</div>
          <div className="workspace-copy"><strong>Creator workspace</strong><span>Personal studio</span></div>
          <ChevronDown size={15} />
        </div>
        <div className="nav-label">WORKSPACE</div>
        <nav className="main-nav" aria-label="Main navigation">
          {navigation.map(({ label, icon: Icon }) => (
            <button key={label} className={section === label ? "nav-item active" : "nav-item"} onClick={() => setSection(label)}>
              <Icon size={17} strokeWidth={1.8} /><span>{label}</span>{label === "Studio" && <i className="nav-indicator" />}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="upgrade-card"><div className="upgrade-icon"><Sparkles size={15} /></div><strong>Built for creators</strong><p>One focused workspace for your entire stream.</p><span>STREAMTRY STUDIO <Zap size={11} /></span></div>
          <button className="nav-item muted" onClick={() => showNotice("Help and documentation will be connected during the migration.")}><CircleHelp size={17} /><span>Help center</span></button>
          <div className="sidebar-profile"><div className="profile-avatar">MK</div><div><strong>Local profile</strong><span>Desktop workspace</span></div><button aria-label="Profile settings" onClick={() => setSection("Settings")}><Settings2 size={16} /></button></div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumbs"><span>Workspace</span><b>/</b><strong>{section}</strong></div>
          <div className="topbar-actions">
            <div className="system-status"><span className="status-dot" /> SYSTEM READY</div>
            <button className="icon-button" aria-label="Notifications" onClick={() => showNotice("You're all caught up.")}><Bell size={17} /></button>
            <button className="avatar-button" aria-label="Account menu" onClick={() => setSection("Settings")}>MK</button>
          </div>
        </header>

        <div className="page-content">
          <div className="page-heading">
            <div><div className="eyebrow"><span className="eyebrow-line" /> STREAMTRY / {section.toUpperCase()}</div><h1>{section === "Overview" ? <>Your stream,<br /><em>under control.</em></> : section}</h1><p>{current.hint}. Everything important, in one place.</p></div>
            <div className="heading-actions"><button className="button button-quiet" onClick={() => showNotice("The setup checklist will be connected to your existing account data.")}><CircleHelp size={15} /> Setup guide</button><button className="button button-primary" onClick={() => setSection("Studio")}><Video size={15} /> Open studio</button></div>
          </div>

          {noticeOpen && <AnimatePresence><motion.div className="notice-banner" initial={{ opacity: 0, y: -7 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -7 }}><div className="notice-icon"><ShieldCheck size={16} /></div><span>{notice}</span><button aria-label="Dismiss notice" onClick={() => setNoticeOpen(false)}>×</button></motion.div></AnimatePresence>}

          {section === "Overview" ? (
            <>
              <div className="status-grid">
                <StatusCard icon={Radio} label="STREAM STATUS" value="Offline" detail="Not currently broadcasting" tone="neutral" />
                <StatusCard icon={MonitorPlay} label="OBS STUDIO" value="Not connected" detail="Desktop bridge pending" tone="neutral" />
                <StatusCard icon={Globe2} label="DESTINATIONS" value="—" detail="Existing accounts will be migrated" tone="neutral" />
                <StatusCard icon={Gauge} label="SYSTEM LOAD" value="—" detail="Waiting for native telemetry" tone="neutral" />
              </div>

              <div className="content-grid">
                <section className="surface studio-surface">
                  <div className="surface-head"><div><div className="eyebrow">PRODUCTION</div><h2>Studio control</h2><p>Connect OBS and manage your production from here.</p></div><span className="surface-icon"><MonitorPlay size={19} /></span></div>
                  <div className="obs-preview">
                    <div className="preview-top"><span><i className="preview-dot" /> OBS CONNECTION</span><span>LOCAL / WEBSOCKET</span></div>
                    <div className="preview-center"><div className="obs-mark"><Waves size={26} /></div><strong>OBS is waiting</strong><span>Connect your local OBS Studio instance to unlock production controls.</span><button className="button button-primary" onClick={() => { setSection("Studio"); showNotice("OBS WebSocket migration is next. Your current Electron OBS integration is preserved in the previous branch."); }}>Connect OBS <Link2 size={14} /></button></div>
                    <div className="preview-footer"><span><span className="tiny-dot" /> Local connection</span><span>PORT 4455</span></div>
                  </div>
                  <div className="surface-foot"><span><ShieldCheck size={14} /> Your stream keys stay on your device.</span><button onClick={() => setSection("Studio")}>Open controls <span>↗</span></button></div>
                </section>

                <section className="surface destinations-surface">
                  <div className="surface-head"><div><div className="eyebrow">DISTRIBUTION</div><h2>Destinations</h2><p>One stream. Every platform.</p></div><span className="surface-icon"><Radio size={19} /></span></div>
                  <div className="platform-list">
                    <PlatformRow name="YouTube" mark="▶" note="Account integration preserved" />
                    <PlatformRow name="Twitch" mark="◈" note="Chat and bot integration preserved" />
                    <PlatformRow name="Kick" mark="K" note="Account integration preserved" />
                  </div>
                  <button className="button button-outline full-width" onClick={() => setSection("Destinations")}>Manage destinations <span>↗</span></button>
                </section>
              </div>

              <div className="bottom-grid">
                <section className="surface compact-surface"><div className="compact-icon"><AudioLines size={18} /></div><div><div className="eyebrow">AUDIO</div><h3>Audio mixer</h3><p>OBS source levels and mute controls will live here.</p></div><button onClick={() => setSection("Studio")}>Open <span>↗</span></button></section>
                <section className="surface compact-surface"><div className="compact-icon"><Bell size={18} /></div><div><div className="eyebrow">ENGAGEMENT</div><h3>Alerts & overlays</h3><p>Your existing alert and overlay system stays part of StreamTry.</p></div><button onClick={() => setSection("Overlays")}>Manage <span>↗</span></button></section>
                <section className="surface compact-surface"><div className="compact-icon"><Activity size={18} /></div><div><div className="eyebrow">PERFORMANCE</div><h3>Stream health</h3><p>Live bitrate and dropped-frame telemetry will appear here.</p></div><button onClick={() => setSection("Analytics")}>View <span>↗</span></button></section>
              </div>
            </>
          ) : (
            <section className="surface section-placeholder"><div className="placeholder-orb"><current.icon size={28} /></div><div className="eyebrow">MIGRATION IN PROGRESS</div><h2>{section} workspace</h2><p>{section === "Studio" ? "OBS connection, scenes, stream controls and audio mixer are being moved into the Tauri native layer." : section === "Destinations" ? "YouTube, Twitch, Kick OAuth, stream keys and the FFmpeg relay will be connected to this workspace without replacing the existing services." : section === "Overlays" ? "Your existing alerts and browser overlays will be brought into the new interface." : section === "Analytics" ? "Live performance, stream sessions and platform health will be wired to real service data." : "Desktop preferences, account security and integrations will be connected here."}</p><div className="placeholder-progress"><span /><span /><span /><span /></div><button className="button button-outline" onClick={() => setSection("Overview")}>Back to overview</button></section>
          )}
          <footer className="page-footer"><span>STREAMTRY STUDIO <b>·</b> DESKTOP PREVIEW</span><span>TAURI 2 / REACT / TYPESCRIPT</span></footer>
        </div>
      </main>
    </div>
  );
}

function StatusCard({ icon: Icon, label, value, detail }: { icon: typeof Activity; label: string; value: string; detail: string; tone: "neutral" }) {
  return <motion.section className="surface status-card" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}><div className="status-card-top"><span>{label}</span><Icon size={16} /></div><strong>{value}</strong><p>{detail}</p></motion.section>;
}

function PlatformRow({ name, mark, note }: { name: string; mark: string; note: string }) {
  return <div className="platform-row"><div className={"platform-mark "+name.toLowerCase()}>{mark}</div><div><strong>{name}</strong><span>{note}</span></div><span className="platform-state">TO CONNECT</span></div>;
}

export default App;