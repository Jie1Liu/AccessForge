"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { KeyboardEvent as ReactKeyboardEvent, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  Activity,
  Bell,
  BookOpen,
  Gauge,
  LogOut,
  Menu,
  MessageSquare,
  Plus,
  ShieldCheck,
  X,
} from "lucide-react";
import { isDemoMode } from "@/lib/api";
import { AUTH_REQUEST_HEADER, CSRF_HEADER, readBrowserCsrfToken } from "@/lib/auth/constants";

const navigation = [
  { href: "/", label: "Mission control", icon: Gauge },
  { href: "/missions/new", label: "New mission", icon: Plus },
];

function subscribeToSessionCookie(): () => void {
  return () => undefined;
}

function sessionCookieSnapshot(): boolean {
  return Boolean(readBrowserCsrfToken());
}

function serverSessionCookieSnapshot(): boolean {
  return false;
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const hasSession = useSyncExternalStore(
    subscribeToSessionCookie,
    sessionCookieSnapshot,
    serverSessionCookieSnapshot,
  );
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState("");
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
  }, [pathname]);

  const closeMenu = useCallback(() => {
    setMenuOpen(false);
    window.setTimeout(() => menuButtonRef.current?.focus(), 0);
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    closeButtonRef.current?.focus();
    const skipLink = document.querySelector<HTMLElement>(".skip-link");
    skipLink?.setAttribute("inert", "");
    skipLink?.setAttribute("aria-hidden", "true");
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handleEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") closeMenu();
    };
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("keydown", handleEscape);
      skipLink?.removeAttribute("inert");
      skipLink?.removeAttribute("aria-hidden");
      document.body.style.overflow = previousOverflow;
    };
  }, [closeMenu, menuOpen]);

  function trapMenuFocus(event: ReactKeyboardEvent<HTMLElement>) {
    if (!menuOpen || event.key !== "Tab") return;
    const focusable = sidebarRef.current?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled])',
    );
    if (!focusable?.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  async function signOut() {
    const csrfToken = readBrowserCsrfToken();
    if (!csrfToken || signingOut) return;
    setSigningOut(true);
    setSignOutError("");
    try {
      const response = await fetch("/api/auth/logout", {
        method: "POST",
        cache: "no-store",
        credentials: "same-origin",
        headers: {
          [AUTH_REQUEST_HEADER]: "1",
          [CSRF_HEADER]: csrfToken,
        },
      });
      if (response.ok || response.status === 401) {
        window.location.replace("/login");
        return;
      }
      setSignOutError("Sign out failed. Try again.");
    } catch {
      setSignOutError("Sign out failed. Check your connection and try again.");
    } finally {
      setSigningOut(false);
    }
  }

  if (pathname === "/login") return <>{children}</>;

  return (
    <div className="app-shell">
      <aside
        ref={sidebarRef}
        id="primary-navigation"
        className={`sidebar ${menuOpen ? "sidebar-open" : ""}`}
        role={menuOpen ? "dialog" : undefined}
        aria-modal={menuOpen ? "true" : undefined}
        aria-label="Primary navigation"
        onKeyDown={trapMenuFocus}
      >
        <div className="sidebar-brand">
          <span className="brand-mark" aria-hidden="true">
            <ShieldCheck size={21} strokeWidth={2.2} />
          </span>
          <span>
            <span className="brand-name">AccessForge</span>
            <span className="brand-edition">Control center</span>
          </span>
          <button ref={closeButtonRef} className="icon-button sidebar-close" type="button" onClick={closeMenu} aria-label="Close navigation">
            <X size={20} />
          </button>
        </div>

        <nav className="sidebar-nav">
          <p className="nav-section-label">Workspace</p>
          {navigation.map((item) => {
            const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
            const Icon = item.icon;
            return (
              <Link key={item.href} href={item.href} onClick={closeMenu} className={`nav-item ${active ? "nav-item-active" : ""}`} aria-current={active ? "page" : undefined}>
                <Icon size={18} aria-hidden="true" />
                {item.label}
              </Link>
            );
          })}

          {pathname.startsWith("/missions/") && !pathname.endsWith("/new") ? (
            <div className="context-nav">
              <p className="nav-section-label">Current mission</p>
              <Link href={pathname.split("/").slice(0, 3).join("/")} onClick={closeMenu} className="nav-item">
                <Activity size={18} aria-hidden="true" />
                Live graph
              </Link>
              <Link href={`${pathname.split("/").slice(0, 3).join("/")}/evidence`} onClick={closeMenu} className="nav-item">
                <BookOpen size={18} aria-hidden="true" />
                Evidence
              </Link>
              <Link href={`${pathname.split("/").slice(0, 3).join("/")}/review`} onClick={closeMenu} className="nav-item">
                <MessageSquare size={18} aria-hidden="true" />
                Human approval
              </Link>
            </div>
          ) : null}
        </nav>

        <div className="sidebar-foot">
          <div className="agent-health">
            <span className="health-dot" aria-hidden="true" />
            <span>
              <strong>{isDemoMode() ? "Demo workspace" : "API connected"}</strong>
              <small>{isDemoMode() ? "Built-in evidence pack" : "Orchestrator available"}</small>
            </span>
          </div>
          <p className="sidebar-tagline">From accessibility issue <br />to verified pull request.</p>
        </div>
      </aside>

      {menuOpen ? <div className="sidebar-scrim" onClick={closeMenu} aria-hidden="true" /> : null}

      <div className="shell-content" inert={menuOpen ? true : undefined} aria-hidden={menuOpen ? true : undefined}>
        <header className="topbar">
          <button ref={menuButtonRef} className="icon-button mobile-menu" type="button" onClick={() => setMenuOpen(true)} aria-label="Open navigation" aria-expanded={menuOpen} aria-controls="primary-navigation">
            <Menu size={21} />
          </button>
          <div className="topbar-context">
            <span className="topbar-eyebrow">Autonomous repair workspace</span>
            <span className="topbar-separator" aria-hidden="true" />
            <span className="topbar-model">Qwen routed agents</span>
          </div>
          <div className="topbar-actions">
            <span className="environment-pill"><span aria-hidden="true" /> {isDemoMode() ? "Demo" : "Live"}</span>
            <button className="icon-button" type="button" aria-label="Notifications, none unread">
              <Bell size={19} />
            </button>
            {hasSession ? (
              <button
                className="icon-button"
                type="button"
                onClick={signOut}
                disabled={signingOut}
                aria-label={signingOut ? "Signing out" : "Sign out"}
                aria-describedby={signOutError ? "sign-out-error" : undefined}
              >
                <LogOut size={19} aria-hidden="true" />
              </button>
            ) : null}
            {signOutError ? <span id="sign-out-error" className="sr-only" role="alert">{signOutError}</span> : null}
          </div>
        </header>
        <main id="main-content" className="main-content" tabIndex={-1}>
          {children}
        </main>
      </div>
    </div>
  );
}
