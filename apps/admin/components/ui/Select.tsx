"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/format";

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  description?: string;
  /** Extra text matched by the search input. */
  searchText?: string;
  icon?: React.ReactNode;
  /** Right-side badge, status, or secondary metric. */
  meta?: React.ReactNode;
  disabled?: boolean;
  testId?: string;
}

export interface SelectProps<T extends string = string> {
  value: T;
  onChange: (value: T) => void;
  options: SelectOption<T>[];
  placeholder?: string;
  menuTitle?: string;
  ariaLabel?: string;
  testId?: string;
  disabled?: boolean;
  size?: "sm" | "md";
  align?: "left" | "right";
  className?: string;
  menuClassName?: string;
  minMenuWidth?: number;
  searchable?: boolean;
  searchPlaceholder?: string;
  emptyText?: string;
  /** Optional footer hint inside the dropdown panel. */
  menuFooter?: React.ReactNode;
}

interface MenuCoords {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
}

export function Select<T extends string = string>({
  value,
  onChange,
  options,
  placeholder = "Choose…",
  menuTitle,
  ariaLabel,
  testId,
  disabled = false,
  size = "md",
  align = "left",
  className,
  menuClassName,
  minMenuWidth = 220,
  searchable = false,
  searchPlaceholder = "Search…",
  emptyText = "No matches found",
  menuFooter,
}: SelectProps<T>) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(-1);
  const [coords, setCoords] = useState<MenuCoords | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listId = useId();

  const selected = useMemo(
    () => options.find((o) => o.value === value && value !== ""),
    [options, value]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) =>
      `${o.label} ${o.description ?? ""} ${o.searchText ?? ""} ${o.value}`.toLowerCase().includes(q)
    );
  }, [options, query]);

  const computeCoords = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const gap = 8;
    const margin = 12;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const targetWidth = Math.min(Math.max(rect.width, minMenuWidth), vw - margin * 2);

    let left = align === "right" ? rect.right - targetWidth : rect.left;
    if (left + targetWidth > vw - margin) left = vw - margin - targetWidth;
    if (left < margin) left = margin;

    const spaceBelow = vh - rect.bottom - gap - margin;
    const spaceAbove = rect.top - gap - margin;
    const openUp = spaceBelow < 220 && spaceAbove > spaceBelow;

    if (openUp) {
      setCoords({ bottom: vh - rect.top + gap, left, width: targetWidth, maxHeight: Math.max(160, Math.min(340, spaceAbove)) });
    } else {
      setCoords({ top: rect.bottom + gap, left, width: targetWidth, maxHeight: Math.max(160, Math.min(340, spaceBelow)) });
    }
  }, [align, minMenuWidth]);

  useEffect(() => {
    if (!open) return;
    computeCoords();
    const onResize = () => computeCoords();
    const onScroll = (e: Event) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) return;
      computeCoords();
    };
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onScroll, true);
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll, true);
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, computeCoords]);

  useEffect(() => {
    if (open) {
      setQuery("");
      const idx = options.findIndex((o) => o.value === value && !o.disabled);
      setActiveIdx(idx >= 0 ? idx : options.findIndex((o) => !o.disabled));
      if (searchable) {
        requestAnimationFrame(() => searchRef.current?.focus());
      }
    }
  }, [open, options, value, searchable]);

  const pick = (opt: SelectOption<T>) => {
    if (opt.disabled) return;
    onChange(opt.value);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const move = (delta: number) => {
    if (filtered.length === 0) return;
    let next = activeIdx;
    for (let i = 0; i < filtered.length; i++) {
      next = (next + delta + filtered.length) % filtered.length;
      if (!filtered[next].disabled) {
        setActiveIdx(next);
        const el = menuRef.current?.querySelector(`[data-option-index="${next}"]`) as HTMLElement | null;
        el?.scrollIntoView({ block: "nearest" });
        return;
      }
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (!open) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (e.key === "ArrowDown") { e.preventDefault(); move(1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); move(-1); }
    else if (e.key === "Enter") {
      if (activeIdx >= 0 && filtered[activeIdx]) {
        e.preventDefault();
        pick(filtered[activeIdx]);
      }
    }
  };

  const triggerSize = size === "sm" ? "px-3 py-1.5 text-xs rounded-xl min-h-[34px]" : "px-3.5 py-2.5 text-sm rounded-xl min-h-[42px]";

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        data-testid={testId}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => !disabled && setOpen((v) => !v)}
        onKeyDown={onKeyDown}
        className={cn(
          "group inline-flex w-full items-center justify-between gap-2.5 border text-left transition outline-none",
          "bg-[#101216]/90 border-line-2 text-ink shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]",
          "hover:border-brand/40 hover:bg-[#15181e]",
          "focus-visible:border-brand/60 focus-visible:ring-2 focus-visible:ring-brand/20",
          open && "border-brand/60 bg-[#15181e] ring-2 ring-brand/15",
          disabled && "cursor-not-allowed opacity-50 hover:border-line-2 hover:bg-[#101216]/90",
          triggerSize,
          className
        )}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">
          {selected ? (
            <>
              {selected.icon && <span className="shrink-0">{selected.icon}</span>}
              <span className="truncate font-medium text-ink">{selected.label}</span>
              {selected.description && size === "md" && (
                <span className="hidden truncate text-xs text-muted xl:inline">{selected.description}</span>
              )}
            </>
          ) : (
            <span className="truncate text-muted">{placeholder}</span>
          )}
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {selected?.meta && size === "md" && <span className="hidden shrink-0 sm:inline-flex">{selected.meta}</span>}
          <svg
            viewBox="0 0 16 16"
            className={cn("size-3.5 text-muted transition-transform duration-200 group-hover:text-ink", open && "rotate-180 text-brand")}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
          >
            <path d="m4 6 4 4 4-4" />
          </svg>
        </span>
      </button>

      {open && coords && typeof document !== "undefined" && createPortal(
        <div
          ref={menuRef}
          id={listId}
          role="listbox"
          onKeyDown={onKeyDown}
          className={cn(
            "dropdown-in fixed z-[120] flex flex-col overflow-hidden rounded-2xl border border-line-2 bg-[#0e1015]/98 shadow-[0_24px_60px_-12px_rgba(0,0,0,0.85),0_0_0_1px_rgba(232,201,155,0.08)] backdrop-blur-xl",
            menuClassName
          )}
          style={{
            top: coords.top,
            bottom: coords.bottom,
            left: coords.left,
            width: coords.width,
            maxHeight: coords.maxHeight,
          }}
        >
          {menuTitle && (
            <div className="border-b border-line px-3.5 py-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">
              {menuTitle}
            </div>
          )}

          {searchable && (
            <div className="border-b border-line p-2">
              <div className="relative">
                <svg
                  viewBox="0 0 20 20"
                  className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  aria-hidden
                >
                  <circle cx="9" cy="9" r="5.5" />
                  <path d="m13.5 13.5 3.5 3.5" strokeLinecap="round" />
                </svg>
                <input
                  ref={searchRef}
                  type="text"
                  value={query}
                  onChange={(e) => { setQuery(e.target.value); setActiveIdx(0); }}
                  placeholder={searchPlaceholder}
                  className="w-full rounded-lg border border-line bg-white/[0.04] py-1.5 pl-8 pr-3 text-xs text-ink outline-none placeholder:text-faint focus:border-brand/50 focus:bg-white/[0.06]"
                />
              </div>
            </div>
          )}

          <div className="flex-1 space-y-0.5 overflow-y-auto p-1.5">
            {filtered.length === 0 ? (
              <p className="px-3 py-5 text-center text-xs text-muted">{emptyText}</p>
            ) : (
              filtered.map((opt, i) => {
                const isSelected = opt.value === value;
                const isActive = i === activeIdx;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    disabled={opt.disabled}
                    data-option-index={i}
                    data-value={opt.value}
                    data-testid={opt.testId}
                    onMouseEnter={() => !opt.disabled && setActiveIdx(i)}
                    onClick={() => pick(opt)}
                    className={cn(
                      "flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm transition",
                      isSelected
                        ? "bg-brand/15 text-ink ring-1 ring-inset ring-brand/30"
                        : isActive && !opt.disabled
                          ? "bg-white/[0.07] text-ink"
                          : "text-ink/90 hover:bg-white/[0.06]",
                      opt.disabled && "cursor-not-allowed opacity-45 hover:bg-transparent"
                    )}
                  >
                    {opt.icon && <span className="shrink-0">{opt.icon}</span>}
                    <span className="min-w-0 flex-1">
                      <span className={cn("block truncate", isSelected ? "font-semibold text-gold" : "font-medium")}>
                        {opt.label}
                      </span>
                      {opt.description && (
                        <span className="block truncate text-[11px] text-muted">{opt.description}</span>
                      )}
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      {opt.meta}
                      {isSelected && (
                        <svg
                          viewBox="0 0 16 16"
                          className="size-3.5 text-brand"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.4"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden
                        >
                          <path d="m3.5 8.5 3 3 6-6.5" />
                        </svg>
                      )}
                    </span>
                  </button>
                );
              })
            )}
          </div>

          {menuFooter && (
            <div className="border-t border-line bg-black/25 px-3.5 py-2 text-[11px] leading-snug text-muted">
              {menuFooter}
            </div>
          )}
        </div>,
        document.body
      )}
    </>
  );
}
