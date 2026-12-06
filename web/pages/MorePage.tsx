import type { ReactElement, ReactNode } from "react";
import { Link } from "react-router-dom";
import { useSession } from "../lib/session";
import { Avatar } from "../components/Avatar";
import { GlobalPresenceBar } from "../components/PresenceBar";

/**
 * Everything the desktop rail keeps at its foot, for screens without the rail.
 *
 * The rail only appears at the lg breakpoint, and it was the only place Admin,
 * Vendors and Log out were linked from — so on a phone or a portrait tablet the
 * owner had no way to reach admin controls at all. The bottom nav's last tab
 * opens this page instead of going straight to Settings, and Settings is the
 * first row here.
 */
export function MorePage(): ReactElement {
  const { session, logout } = useSession();
  if (!session) return <></>;
  const isOwner = session.user.role === "owner";

  return (
    <div style={{ maxWidth: 520, margin: "0 auto", paddingTop: 20 }}>
      <Link
        to="/settings"
        style={{
          display: "flex",
          alignItems: "center",
          gap: 12,
          padding: "14px 16px",
          borderRadius: 14,
          border: "1px solid var(--line)",
          background: "var(--panel)",
          color: "var(--ink)",
        }}
      >
        <Avatar user={session.user} size={40} />
        <span style={{ minWidth: 0, flex: 1 }}>
          <span style={{ display: "block", fontSize: 16, fontWeight: 700 }}>
            {session.user.displayName}
          </span>
          <span className="kr-label" style={{ display: "block", fontSize: 10, marginTop: 2 }}>
            @{session.user.handle} · {session.user.role}
          </span>
        </span>
        <Chevron />
      </Link>

      <div style={{ marginTop: 12 }}>
        <GlobalPresenceBar />
      </div>

      <MenuGroup>
        <MenuRow to="/settings" label="Settings" hint="Profile, password, recovery codes" />
        <MenuRow to="/vendors" label="Vendors" hint="Plumbers, electricians and the rest" />
        <MenuRow to="/route" label="Maintenance route" hint="Open work across every property" />
        {isOwner && (
          <MenuRow to="/admin" label="Admin" hint="People, invites, backups and demo data" />
        )}
      </MenuGroup>

      <MenuGroup>
        <button
          type="button"
          onClick={() => void logout()}
          className="tap-target"
          style={{ ...rowStyle, width: "100%", textAlign: "left", color: "var(--warn)" }}
        >
          Log out
        </button>
      </MenuGroup>
    </div>
  );
}

const rowStyle = {
  display: "flex",
  alignItems: "center",
  gap: 12,
  minHeight: 56,
  padding: "10px 16px",
  fontSize: 15,
  fontWeight: 600,
  color: "var(--ink)",
} as const;

function MenuGroup({ children }: { children: ReactNode }): ReactElement {
  return (
    <div
      style={{
        marginTop: 18,
        borderRadius: 14,
        border: "1px solid var(--line)",
        background: "var(--panel)",
        overflow: "hidden",
        display: "grid",
      }}
      className="kr-menu-group"
    >
      {children}
    </div>
  );
}

function MenuRow({ to, label, hint }: { to: string; label: string; hint: string }): ReactElement {
  return (
    <Link to={to} className="tap-target" style={rowStyle}>
      <span style={{ minWidth: 0, flex: 1 }}>
        <span style={{ display: "block" }}>{label}</span>
        <span style={{ display: "block", fontSize: 12.5, fontWeight: 400, color: "var(--ink-3)" }}>
          {hint}
        </span>
      </span>
      <Chevron />
    </Link>
  );
}

function Chevron(): ReactElement {
  return (
    <span aria-hidden="true" style={{ color: "var(--ink-3)", fontSize: 18 }}>
      ›
    </span>
  );
}
