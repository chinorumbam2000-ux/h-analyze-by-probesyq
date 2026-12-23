// A small "•••" menu (menu button pattern) for secondary card actions — view data, measure
// shown, details — so they do not compete with the chart. Escape closes it and returns focus to
// the button; arrow keys, Home and End move between items; a click outside closes it.
import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";

export interface MenuItem {
  label: string;
  onSelect: () => void;
  /** Radio-style item (measure shown): rendered as menuitemradio with aria-checked. */
  checked?: boolean;
  testId?: string;
}

export interface MenuGroup {
  label?: string;
  items: MenuItem[];
}

export default function CardMenu({
  label,
  groups,
  buttonText = "•••",
  buttonClass = "card-menu-btn",
  testId,
}: {
  label: string;
  groups: MenuGroup[];
  buttonText?: string;
  buttonClass?: string;
  testId?: string;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const items = () => [...(menu.current?.querySelectorAll<HTMLElement>("[role^=menuitem]") ?? [])];

  useEffect(() => {
    if (!open) return;
    items()[0]?.focus();
    const onDown = (e: MouseEvent) => {
      if (!menu.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const close = (focus = true) => {
    setOpen(false);
    if (focus) button.current?.focus();
  };
  const onKey = (e: KeyboardEvent) => {
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      list[(i + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length]?.focus();
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      list[e.key === "Home" ? 0 : list.length - 1]?.focus();
    } else if (e.key === "Tab") {
      close(false);
    }
  };

  return (
    <div className="card-menu">
      <button
        ref={button}
        type="button"
        className={buttonClass}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={buttonText === "•••" ? label : undefined}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
          }
        }}
        data-testid={testId}
      >
        {buttonText === "•••" ? <span aria-hidden="true">{buttonText}</span> : buttonText}
      </button>
      {open && (
        <div ref={menu} id={id} role="menu" aria-label={label} className="card-menu-list" onKeyDown={onKey}>
          {groups.map((g, gi) => (
            <div key={g.label ?? gi} role="group" aria-label={g.label} className="card-menu-group">
              {g.label && (
                <p className="card-menu-label" aria-hidden="true">
                  {g.label}
                </p>
              )}
              {g.items.map((it) => (
                <button
                  key={it.label}
                  type="button"
                  role={it.checked === undefined ? "menuitem" : "menuitemradio"}
                  aria-checked={it.checked}
                  tabIndex={-1}
                  data-testid={it.testId}
                  onClick={() => {
                    it.onSelect();
                    close();
                  }}
                >
                  {it.checked !== undefined && (
                    <span className="card-menu-check" aria-hidden="true">
                      {it.checked ? "✓" : ""}
                    </span>
                  )}
                  {it.label}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
