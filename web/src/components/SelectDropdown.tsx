import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, X } from 'lucide-react';

export interface SelectOption {
  value: string;
  label: string;
  /** Optional pill badge shown on the right of the option (e.g. "3/5", "12 unit") */
  badge?: string;
  /** Optional secondary text underneath or beside the label */
  description?: string;
  /** Optional status indicator dot Tailwind class (e.g. "bg-rose-500") */
  dotClass?: string;
  /** Optional custom badge Tailwind class */
  badgeClass?: string;
  /** Optional hierarchy indentation depth (0 = top, 1+ = indented child) */
  indent?: number;
  /** Extra keywords matched by the dropdown search box */
  keywords?: string;
  disabled?: boolean;
}

export interface SelectDropdownProps {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  /** Value treated as "not filtered / default" for active-state highlight & quick-clear */
  defaultValue?: string;
  /** Highlight trigger with sky accent when value !== defaultValue (default: true) */
  highlightActive?: boolean;
  /** Show inline clear (×) button on trigger when active (default: false) */
  clearable?: boolean;
  /** Optional leading icon rendered inside the trigger */
  icon?: ReactNode;
  placeholder?: string;
  ariaLabel?: string;
  /** Show mini search box inside popover: 'auto' enables when >= 8 options */
  searchable?: boolean | 'auto';
  searchPlaceholder?: string;
  size?: 'sm' | 'md';
  /** Visual base surface: 'default' for toolbars, 'surface' for elevated cards/popovers */
  variant?: 'default' | 'surface';
  className?: string;
  menuMinWidth?: number;
  align?: 'left' | 'right';
  mono?: boolean;
  disabled?: boolean;
}

interface MenuCoords {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
  placement: 'bottom' | 'top';
}

const VIEWPORT_MARGIN = 10;
const MENU_GAP = 6;
const DEFAULT_MAX_MENU_HEIGHT = 280;

export function SelectDropdown({
  value,
  onChange,
  options,
  defaultValue = '',
  highlightActive = true,
  clearable = false,
  icon,
  placeholder = 'Pilih...',
  ariaLabel,
  searchable = 'auto',
  searchPlaceholder = 'Cari opsi...',
  size = 'sm',
  variant = 'default',
  className = '',
  menuMinWidth = 180,
  align = 'left',
  mono = false,
  disabled = false,
}: SelectDropdownProps) {
  const listboxId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [coords, setCoords] = useState<MenuCoords | null>(null);

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) ?? null,
    [options, value]
  );

  const isActive = highlightActive && value !== defaultValue;

  const showSearch = useMemo(() => {
    if (searchable === true) return true;
    if (searchable === false) return false;
    return options.length >= 8;
  }, [searchable, options.length]);

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((opt) => {
      const hay = `${opt.label} ${opt.description ?? ''} ${opt.badge ?? ''} ${opt.keywords ?? ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [options, query]);

  const computePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const desiredWidth = Math.min(Math.max(rect.width, menuMinWidth), vw - VIEWPORT_MARGIN * 2);
    const spaceBelow = vh - rect.bottom - VIEWPORT_MARGIN - MENU_GAP;
    const spaceAbove = rect.top - VIEWPORT_MARGIN - MENU_GAP;

    const shouldFlipTop = spaceBelow < 210 && spaceAbove > spaceBelow;
    const availableVertical = shouldFlipTop ? spaceAbove : spaceBelow;
    const maxHeight = Math.max(140, Math.min(DEFAULT_MAX_MENU_HEIGHT, availableVertical));

    let left = align === 'right' ? rect.right - desiredWidth : rect.left;
    if (left + desiredWidth > vw - VIEWPORT_MARGIN) {
      left = vw - VIEWPORT_MARGIN - desiredWidth;
    }
    if (left < VIEWPORT_MARGIN) {
      left = VIEWPORT_MARGIN;
    }

    setCoords({
      top: shouldFlipTop ? undefined : rect.bottom + MENU_GAP,
      bottom: shouldFlipTop ? vh - rect.top + MENU_GAP : undefined,
      left,
      width: desiredWidth,
      maxHeight,
      placement: shouldFlipTop ? 'top' : 'bottom',
    });
  }, [align, menuMinWidth]);

  // Hitung posisi portal secara sinkron sebelum paint saat menu dibuka
  useLayoutEffect(() => {
    if (!open) return;
    computePosition();
  }, [open, computePosition]);

  // Sinkronkan highlight awal & scroll ke item terpilih saat dibuka
  useEffect(() => {
    if (!open) {
      setQuery('');
      setHighlightedIndex(-1);
      return;
    }
    const idx = filteredOptions.findIndex((o) => o.value === value && !o.disabled);
    const nextIdx = idx >= 0 ? idx : filteredOptions.findIndex((o) => !o.disabled);
    setHighlightedIndex(nextIdx);

    // Auto-focus search hanya pada perangkat pointer presisi (desktop) agar keyboard mobile tidak mendadak muncul
    const isCoarsePointer =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches;

    const rafId = window.requestAnimationFrame(() => {
      if (showSearch && !isCoarsePointer && searchInputRef.current) {
        searchInputRef.current.focus({ preventScroll: true });
      }
      if (idx >= 0 && optionRefs.current[idx]) {
        optionRefs.current[idx]?.scrollIntoView({ block: 'nearest' });
      }
    });

    return () => window.cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Update highlight saat query filter berubah
  useEffect(() => {
    if (!open) return;
    const idx = filteredOptions.findIndex((o) => o.value === value && !o.disabled);
    setHighlightedIndex(idx >= 0 ? idx : filteredOptions.findIndex((o) => !o.disabled));
  }, [query, filteredOptions, open, value]);

  // Reposition pada scroll luar / resize + outside click + Escape
  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    };

    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    const handleReposition = (e: Event) => {
      if (e.type === 'scroll' && menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      computePosition();
    };

    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);

    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [open, computePosition]);

  const selectOption = useCallback(
    (opt: SelectOption) => {
      if (opt.disabled) return;
      onChange(opt.value);
      setOpen(false);
      triggerRef.current?.focus();
    },
    [onChange]
  );

  const moveHighlight = useCallback(
    (delta: 1 | -1) => {
      if (filteredOptions.length === 0) return;
      let next = highlightedIndex;
      for (let i = 0; i < filteredOptions.length; i += 1) {
        next = (next + delta + filteredOptions.length) % filteredOptions.length;
        if (!filteredOptions[next]?.disabled) {
          setHighlightedIndex(next);
          optionRefs.current[next]?.scrollIntoView({ block: 'nearest' });
          return;
        }
      }
    },
    [filteredOptions, highlightedIndex]
  );

  const handleKeyNavigation = useCallback(
    (e: ReactKeyboardEvent) => {
      if (disabled) return;
      if (!open) {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          setOpen(true);
        }
        return;
      }

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        moveHighlight(1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        moveHighlight(-1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        const first = filteredOptions.findIndex((o) => !o.disabled);
        if (first >= 0) {
          setHighlightedIndex(first);
          optionRefs.current[first]?.scrollIntoView({ block: 'nearest' });
        }
      } else if (e.key === 'End') {
        e.preventDefault();
        for (let i = filteredOptions.length - 1; i >= 0; i -= 1) {
          if (!filteredOptions[i]?.disabled) {
            setHighlightedIndex(i);
            optionRefs.current[i]?.scrollIntoView({ block: 'nearest' });
            break;
          }
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const chosen = filteredOptions[highlightedIndex];
        if (chosen && !chosen.disabled) {
          selectOption(chosen);
        }
      } else if (e.key === 'Tab') {
        setOpen(false);
      }
    },
    [disabled, open, moveHighlight, filteredOptions, highlightedIndex, selectOption]
  );

  const sizeClass = size === 'md' ? 'px-3 py-2 text-xs' : 'px-2.5 py-1.5 text-xs';

  const surfaceClass = isActive
    ? 'bg-sky-500/10 dark:bg-sky-500/15 border-sky-500/50 dark:border-sky-400/50 text-sky-700 dark:text-sky-200 shadow-2xs'
    : open
      ? 'bg-white dark:bg-slate-900 border-sky-500/70 dark:border-sky-400/70 text-slate-900 dark:text-white ring-2 ring-sky-500/20'
      : variant === 'surface'
        ? 'bg-white dark:bg-slate-900 border-slate-300/90 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:border-sky-400/70 dark:hover:border-sky-500/60 hover:bg-slate-50/70 dark:hover:bg-slate-800/80'
        : 'bg-slate-100/90 dark:bg-slate-950/90 border-slate-200/90 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-700 hover:bg-white dark:hover:bg-slate-900';

  const menuPortal =
    open && coords && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={menuRef}
            id={listboxId}
            role="listbox"
            aria-label={ariaLabel}
            data-select-dropdown-portal="true"
            onKeyDown={handleKeyNavigation}
            style={{
              position: 'fixed',
              top: coords.top,
              bottom: coords.bottom,
              left: coords.left,
              width: coords.width,
            }}
            className="z-[55] rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200/90 dark:border-slate-700/90 shadow-xl shadow-slate-900/15 dark:shadow-black/50 overflow-hidden animate-dropdown-in"
          >
            {showSearch && (
              <div className="p-2 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={searchPlaceholder}
                    className="w-full pl-8 pr-7 py-1.5 rounded-lg text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/90 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20"
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => {
                        setQuery('');
                        searchInputRef.current?.focus();
                      }}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                      aria-label="Hapus pencarian"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
            )}

            <div
              style={{ maxHeight: coords.maxHeight }}
              className="p-1.5 overflow-y-auto space-y-0.5"
            >
              {filteredOptions.length === 0 ? (
                <div className="px-3 py-5 text-center text-xs text-slate-400 dark:text-slate-500">
                  Tidak ada opsi yang cocok.
                </div>
              ) : (
                filteredOptions.map((opt, idx) => {
                  const isSelected = opt.value === value;
                  const isHighlighted = idx === highlightedIndex;
                  const indentPx = opt.indent && opt.indent > 0 ? Math.min(opt.indent, 3) * 14 : 0;

                  return (
                    <button
                      key={`${opt.value}-${idx}`}
                      ref={(el) => {
                        optionRefs.current[idx] = el;
                      }}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      disabled={opt.disabled}
                      onMouseEnter={() => !opt.disabled && setHighlightedIndex(idx)}
                      onClick={() => selectOption(opt)}
                      style={indentPx > 0 ? { paddingLeft: `${10 + indentPx}px` } : undefined}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left text-xs transition cursor-pointer ${
                        opt.disabled
                          ? 'opacity-45 cursor-not-allowed text-slate-400'
                          : isSelected
                            ? 'bg-sky-500/12 dark:bg-sky-500/20 text-sky-700 dark:text-sky-200 font-semibold'
                            : isHighlighted
                              ? 'bg-slate-100 dark:bg-slate-800/90 text-slate-900 dark:text-white'
                              : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100/80 dark:hover:bg-slate-800/70'
                      } ${mono ? 'font-mono tabular-nums' : ''}`}
                    >
                      <span className="flex items-center gap-2 min-w-0 flex-1">
                        {opt.indent && opt.indent > 0 ? (
                          <span className="text-slate-400 dark:text-slate-500 text-[10px] shrink-0 select-none">
                            └
                          </span>
                        ) : null}
                        {opt.dotClass ? (
                          <span className={`w-2 h-2 rounded-full shrink-0 ${opt.dotClass}`} />
                        ) : null}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate">{opt.label}</span>
                          {opt.description ? (
                            <span className="block truncate text-[10px] font-normal text-slate-400 dark:text-slate-500 font-mono">
                              {opt.description}
                            </span>
                          ) : null}
                        </span>
                      </span>

                      <span className="flex items-center gap-1.5 shrink-0">
                        {opt.badge ? (
                          <span
                            className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold tabular-nums ${
                              opt.badgeClass ??
                              (isSelected
                                ? 'bg-sky-500/15 dark:bg-sky-400/20 text-sky-700 dark:text-sky-200'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400')
                            }`}
                          >
                            {opt.badge}
                          </span>
                        ) : null}
                        {isSelected ? (
                          <Check className="w-3.5 h-3.5 text-sky-500 dark:text-sky-400 shrink-0" />
                        ) : null}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => !disabled && setOpen((prev) => !prev)}
        onKeyDown={handleKeyNavigation}
        className={`inline-flex items-center justify-between gap-2 rounded-xl border font-medium transition-all duration-150 select-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40 disabled:opacity-50 disabled:cursor-not-allowed ${sizeClass} ${surfaceClass} ${
          mono ? 'font-mono tabular-nums' : ''
        } ${className}`}
      >
        <span className="flex items-center gap-1.5 min-w-0">
          {icon ? (
            <span
              className={`shrink-0 ${
                isActive ? 'text-sky-500 dark:text-sky-400' : 'text-slate-400 dark:text-slate-500'
              }`}
            >
              {icon}
            </span>
          ) : null}
          {selectedOption?.dotClass ? (
            <span className={`w-2 h-2 rounded-full shrink-0 ${selectedOption.dotClass}`} />
          ) : null}
          <span className="truncate">{selectedOption ? selectedOption.label : placeholder}</span>
        </span>

        <span className="flex items-center gap-1 shrink-0">
          {clearable && isActive && !disabled && (
            <span
              role="button"
              tabIndex={-1}
              aria-label="Reset pilihan"
              onClick={(e) => {
                e.stopPropagation();
                onChange(defaultValue);
              }}
              className="p-0.5 rounded-md hover:bg-sky-500/20 text-sky-600 dark:text-sky-300 transition cursor-pointer"
            >
              <X className="w-3 h-3" />
            </span>
          )}
          <ChevronDown
            className={`w-3.5 h-3.5 shrink-0 transition-transform duration-150 ${
              open ? 'rotate-180 text-sky-500 dark:text-sky-400' : 'opacity-65'
            }`}
          />
        </span>
      </button>
      {menuPortal}
    </>
  );
}
