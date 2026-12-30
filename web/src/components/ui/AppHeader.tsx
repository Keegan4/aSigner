"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useOffline } from "next/offline";
import { Suspense, useEffect, useRef, useState } from "react";

import { Button, ButtonLink } from "@/components/ui/Button";
import { IconChevronDown, IconClose, IconMenu, IconSignOut } from "@/components/ui/Icons";
import { NAV_ITEMS, type NavItem } from "@/components/ui/navigation";
import { Skeleton } from "@/components/ui/Skeleton";
import { type Session, useSession } from "@/hooks/useSession";
import { cn } from "@/lib/cn";
import { visibleMain } from "@/lib/focusMain";

type Item = NavItem;

/** "page" when the item is this page; "section" when this page sits under it (a lesson under Lessons). */
function match(href: string, pathname: string | null): "page" | "section" | null {
  if (!pathname) return null;
  if (pathname === href) return "page";
  if (href === "/" && pathname.startsWith("/lessons/")) return "section";
  if (href === "/progress" && (pathname === "/review" || pathname.startsWith("/progress/"))) return "section";
  return null;
}

/** Focuses the page on screen: "#main" may name the one before it. */
function skipToMain(e: React.MouseEvent<HTMLAnchorElement>) {
  const main = visibleMain();
  if (!main) return;
  e.preventDefault();
  main.focus();
  main.scrollIntoView();
}

export function AppHeader() {
  return (
    // By the room there is for the text, which a screen's width does not say: text alone may be enlarged.
    <header className="@container relative z-30 border-b border-line bg-surface">
      <a
        href="#main"
        onClick={skipToMain}
        className="sr-only rounded-control bg-accent px-4 py-2 text-sm font-medium text-on-accent focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50"
      >
        Skip to content
      </a>
      <div className="mx-auto flex min-h-16 w-full max-w-6xl flex-wrap items-center gap-x-2 px-4 @max-5xl:py-2 sm:px-6 @5xl:gap-x-3">
        <Link
          href="/"
          className="-ml-1 flex min-h-11 shrink-0 items-center gap-2.5 rounded-control px-1 text-foreground"
        >
          <Mark />
          <span className="text-lg font-semibold tracking-tight">aSigner</span>
        </Link>
        {/* The pathname is not known while a dynamic route prerenders; the fallback is the same bar without the active state. */}
        <Suspense fallback={<Nav pathname={null} />}>
          <NavHere />
        </Suspense>
      </div>
      <OfflineNote />
      <OtherUserNote />
    </header>
  );
}

// The status of each note is always there, empty and without a height, so that a screen reader hears it
// change: one that is hidden meanwhile (`display: none`) is new to it when it comes with its text.

/** The page itself is left as it is, because it may hold something not saved yet. */
function OtherUserNote() {
  const { me, openedFor } = useSession();
  const other = Boolean(me && openedFor !== null && me.id !== openedFor);
  return (
    <div
      className={cn(
        other &&
          "flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-t border-warning-line bg-warning-soft px-4 py-2 text-sm text-warning-fg",
      )}
    >
      <p role="status">
        {other && "Somebody else is signed in now. This page was opened for another person and may show their data."}
      </p>
      {other && (
        <Button size="sm" onClick={() => window.location.reload()}>
          Reload
        </Button>
      )}
    </div>
  );
}

/**
 * Next also takes it for being offline when the browser breaks off a request, as Safari does with those under way when
 * a download begins, and finds out within 0.7 s that it was not. Said at once, that would be wrong and move the page.
 */
function OfflineNote() {
  const supposed = useOffline();
  const [lasting, setLasting] = useState(false);
  useEffect(() => {
    if (!supposed) return;
    const timer = setTimeout(() => setLasting(true), navigator.onLine ? 1000 : 0);
    return () => {
      clearTimeout(timer);
      setLasting(false);
    };
  }, [supposed]);
  const offline = supposed && lasting;
  return (
    <p
      role="status"
      className={cn(
        offline && "border-t border-warning-line bg-warning-soft px-4 py-2 text-center text-sm text-warning-fg",
      )}
    >
      {offline && "You are offline. Pages you open will load once you are connected again."}
    </p>
  );
}

function Mark() {
  return (
    <svg viewBox="0 0 32 32" width={32} height={32} aria-hidden className="shrink-0">
      <rect width="32" height="32" rx="9" className="fill-accent" />
      <path
        d="M12 17.5V10a1.6 1.6 0 0 1 3.2 0v6M15.2 15.5V8.6a1.6 1.6 0 0 1 3.2 0v7M18.4 15.5v-5a1.6 1.6 0 0 1 3.2 0V18a6.5 6.5 0 0 1-6.5 6.5h-.6a6 6 0 0 1-4.8-2.4l-2.4-3.3a1.6 1.6 0 0 1 2.5-2l2.2 2.4"
        fill="none"
        strokeWidth={1.9}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="stroke-on-accent"
      />
    </svg>
  );
}

function NavHere() {
  return <Nav pathname={usePathname()} />;
}

type Open = { which: "mobile" | "more"; at: string | null } | null;

function Nav({ pathname }: { pathname: string | null }) {
  const session = useSession();
  const { me } = session;
  // Remembers the page a menu was opened on, so moving to another page closes it.
  const [opened, setOpened] = useState<Open>(null);
  const open = opened && opened.at === pathname ? opened.which : null;
  const moreButton = useRef<HTMLButtonElement>(null);
  const mobileButton = useRef<HTMLButtonElement>(null);
  const moreMenu = useRef<HTMLDivElement>(null);
  const mobileMenu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const trigger = open === "more" ? moreButton : mobileButton;
    const menu = open === "more" ? moreMenu : mobileMenu;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpened(null);
      trigger.current?.focus();
    };
    // A press or the focus somewhere else; the open menu would cover what has it.
    const onElsewhere = (e: Event) => {
      const target = e.target as Node;
      if (menu.current?.contains(target) || trigger.current?.contains(target)) return;
      setOpened(null);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onElsewhere);
    document.addEventListener("focusin", onElsewhere);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onElsewhere);
      document.removeEventListener("focusin", onElsewhere);
    };
  }, [open]);

  const toggle = (which: "mobile" | "more") => setOpened(open === which ? null : { which, at: pathname });
  const close = () => setOpened(null);

  const items = NAV_ITEMS.filter((item) => !item.signedIn || me);
  let primary = items.filter((item) => item.primary);
  let more = items.filter((item) => !item.primary);
  // One extra item does not need a menu of its own.
  if (more.length < 2) {
    primary = items;
    more = [];
  }
  const moreActive = more.some((item) => match(item.href, pathname));

  return (
    <>
      <nav aria-label="Main" className="hidden min-w-0 flex-1 items-center gap-1 @5xl:flex">
        <ul className="flex items-center gap-1">
          {primary.map((item) => (
            <li key={item.href}>
              <BarLink item={item} pathname={pathname} />
            </li>
          ))}
        </ul>
        {more.length > 0 && (
          <div className="relative">
            <button
              ref={moreButton}
              type="button"
              aria-expanded={open === "more"}
              aria-controls="nav-more"
              onClick={() => toggle("more")}
              className={cn(
                "inline-flex min-h-10 items-center gap-1 rounded-control px-3 text-sm font-medium transition-colors hover:bg-sunken hover:text-foreground",
                moreActive || open === "more" ? "text-foreground" : "text-muted",
                moreActive && "bg-sunken",
              )}
            >
              More
              <IconChevronDown size={16} className={cn("transition-transform", open === "more" && "rotate-180")} />
            </button>
            <div
              ref={moreMenu}
              id="nav-more"
              hidden={open !== "more"}
              className="absolute top-full left-0 mt-2 w-64 rounded-card border border-line bg-surface p-1.5 shadow-raised"
            >
              <ul className="flex flex-col">
                {more.map((item) => (
                  <li key={item.href}>
                    <MenuLink item={item} pathname={pathname} onNavigate={close} />
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </nav>

      <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
        <div className="hidden items-center gap-2 @5xl:flex">
          <Account session={session} pathname={pathname} />
        </div>
        {me === null && !session.failed && (
          <ButtonLink native href="/api/auth/login" variant="primary" size="sm" className="@5xl:hidden">
            Sign in<span className="sr-only"> with Google</span>
          </ButtonLink>
        )}
        <button
          ref={mobileButton}
          type="button"
          aria-expanded={open === "mobile"}
          aria-controls="nav-mobile"
          onClick={() => toggle("mobile")}
          className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-control border border-line px-3 text-sm font-medium text-foreground hover:bg-sunken @5xl:hidden"
        >
          {open === "mobile" ? <IconClose size={20} /> : <IconMenu size={20} />}
          <span>Menu</span>
        </button>
      </div>

      <div
        ref={mobileMenu}
        id="nav-mobile"
        hidden={open !== "mobile"}
        className="absolute inset-x-0 top-full max-h-[calc(100dvh-4rem)] overflow-y-auto border-b border-line bg-surface shadow-raised @5xl:hidden"
      >
        <nav aria-label="Main" className="mx-auto max-w-7xl px-4 py-3 sm:px-6">
          <ul className="grid gap-0.5 sm:grid-cols-2">
            {items.map((item) => (
              <li key={item.href}>
                <MenuLink item={item} pathname={pathname} onNavigate={close} />
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
            <Account session={session} pathname={pathname} stacked onNavigate={close} />
          </div>
        </nav>
      </div>
    </>
  );
}

function BarLink({ item, pathname }: { item: Item; pathname: string | null }) {
  const state = match(item.href, pathname);
  return (
    <Link
      href={item.href}
      aria-current={state === "page" ? "page" : undefined}
      className={cn(
        "relative inline-flex min-h-10 items-center rounded-control px-3 text-sm font-medium whitespace-nowrap transition-colors hover:bg-sunken hover:text-foreground",
        state ? "bg-sunken text-foreground" : "text-muted",
      )}
    >
      {item.label}
      {state && <span aria-hidden className="absolute inset-x-3 -bottom-[13px] h-0.5 rounded-full bg-accent" />}
    </Link>
  );
}

function MenuLink({
  item,
  pathname,
  onNavigate,
}: {
  item: Item;
  pathname: string | null;
  onNavigate: () => void;
}) {
  const state = match(item.href, pathname);
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={state === "page" ? "page" : undefined}
      className={cn(
        "flex min-h-11 items-center gap-3 rounded-control px-3 text-sm font-medium transition-colors hover:bg-sunken",
        state ? "bg-accent-soft text-accent-fg" : "text-foreground",
      )}
    >
      <span className={state ? "text-accent-fg" : "text-muted"}>
        <Icon size={18} />
      </span>
      {item.label}
    </Link>
  );
}

function Account({
  session,
  pathname,
  stacked = false,
  onNavigate,
}: {
  session: Session;
  pathname: string | null;
  stacked?: boolean;
  onNavigate?: () => void;
}) {
  const { me, failed, retry, devLogin, signOut } = session;
  const [stuck, setStuck] = useState(false);
  const [leaving, setLeaving] = useState(false);
  if (failed) {
    return (
      <>
        <span className={cn("text-sm text-muted", stacked && "mr-auto")}>Not connected</span>
        <Button
          size="sm"
          onClick={() => {
            visibleMain()?.focus({ preventScroll: true }); // this button is about to go
            retry();
          }}
        >
          Try again<span className="sr-only"> to connect to the server</span>
        </Button>
      </>
    );
  }
  if (me === undefined) return <Skeleton className="h-9 w-40" />;
  if (me) {
    return (
      <>
        <span
          className={cn("text-sm text-muted", stacked ? "mr-auto min-w-0 break-words" : "max-w-48 truncate")}
          title={me.email}
        >
          {stacked ? "Signed in as " : ""}
          <Link
            href="/account"
            onClick={onNavigate}
            aria-current={pathname === "/account" ? "page" : undefined}
            className="inline-flex min-h-9 items-center rounded-control px-1 font-medium text-foreground underline decoration-line-strong underline-offset-4 transition-colors hover:decoration-foreground"
          >
            <span className="sr-only">Your account: </span>
            {me.name || me.email}
          </Link>
        </span>
        <Button
          size="sm"
          variant="ghost"
          icon={<IconSignOut size={16} />}
          loading={leaving}
          onClick={async () => {
            setLeaving(true);
            setStuck(!(await signOut()));
            setLeaving(false); // also when it worked: a page with unsaved takes asks first, and may be stayed on
          }}
        >
          {stuck ? "Sign out failed. Try again" : "Sign out"}
        </Button>
      </>
    );
  }
  // Plain links: the server redirects the whole page.
  return (
    <>
      {devLogin && (
        <ButtonLink native href="/api/auth/dev-login" size="sm">
          Local sign-in
        </ButtonLink>
      )}
      <ButtonLink native href="/api/auth/login" variant="primary" size="sm">
        Sign in with Google
      </ButtonLink>
    </>
  );
}
