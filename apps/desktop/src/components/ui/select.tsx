import { Check, ChevronDown } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";

export type GlassSelectOption = {
  value: string;
  label: string;
  disabled?: boolean;
};

type GlassSelectProps = {
  id?: string;
  value?: string;
  defaultValue?: string;
  options: GlassSelectOption[];
  onValueChange?: (value: string) => void;
  disabled?: boolean;
  className?: string;
  "aria-label"?: string;
  "data-current-model"?: string;
  "data-trace-run-select"?: boolean | "";
};

type MenuPosition = {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
  placement: "bottom" | "top";
};

export function GlassSelect({
  id,
  value,
  defaultValue = "",
  options,
  onValueChange,
  disabled = false,
  className,
  "aria-label": ariaLabel,
  "data-current-model": currentModel,
  "data-trace-run-select": traceRunSelect,
}: GlassSelectProps) {
  const generatedId = useId();
  const triggerId = id ?? generatedId;
  const listboxId = `${triggerId}-listbox`;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const closeTimerRef = useRef<number | null>(null);
  const [uncontrolled, setUncontrolled] = useState(defaultValue);
  const [activeIndex, setActiveIndex] = useState(0);
  const [position, setPosition] = useState<MenuPosition | null>(null);
  const selectedValue = value ?? uncontrolled;
  const selected = options.find((option) => option.value === selectedValue);

  const close = () => {
    if (!open || closing) {
      return;
    }
    setClosing(true);
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current);
    }
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    closeTimerRef.current = window.setTimeout(() => {
      setOpen(false);
      setClosing(false);
      closeTimerRef.current = null;
    }, reduceMotion ? 1 : 140);
  };

  const updatePosition = useCallback(() => {
    if (!triggerRef.current) {
      return;
    }
    const rect = triggerRef.current.getBoundingClientRect();
    if (rect.bottom < 0 || rect.top > window.innerHeight) {
      setOpen(false);
      return;
    }
    const gap = 6;
    const viewportPad = 8;
    const spaceBelow = window.innerHeight - rect.bottom - gap - viewportPad;
    const spaceAbove = rect.top - gap - viewportPad;
    const placement = spaceBelow < 160 && spaceAbove > spaceBelow ? "top" : "bottom";
    const maxHeight = Math.max(120, Math.min(280, placement === "top" ? spaceAbove : spaceBelow));
    setPosition({
      top: placement === "top" ? rect.top - gap : rect.bottom + gap,
      left: Math.min(rect.left, window.innerWidth - Math.max(rect.width, 160) - viewportPad),
      width: Math.max(rect.width, 160),
      maxHeight,
      placement,
    });
  }, []);

  const commit = (next: string) => {
    if (value === undefined) {
      setUncontrolled(next);
    }
    onValueChange?.(next);
    close();
    triggerRef.current?.focus();
  };

  const openMenu = () => {
    if (disabled) {
      return;
    }
    const index = Math.max(
      0,
      options.findIndex((option) => option.value === selectedValue),
    );
    setActiveIndex(index);
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    setClosing(false);
    setOpen(true);
  };

  useLayoutEffect(() => {
    if (!open) {
      return;
    }
    updatePosition();
  }, [open, options.length, updatePosition]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) {
        window.clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!open || closing) {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      close();
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
        triggerRef.current?.focus();
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open, closing, updatePosition]);

  useEffect(() => {
    if (!open || closing) {
      return;
    }
    menuRef.current?.focus();
    const active = menuRef.current?.querySelector<HTMLElement>("[data-active='true']");
    active?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open, closing]);

  const moveActive = (delta: number) => {
    if (options.length === 0) {
      return;
    }
    let next = activeIndex;
    for (let i = 0; i < options.length; i += 1) {
      next = (next + delta + options.length) % options.length;
      if (!options[next]?.disabled) {
        setActiveIndex(next);
        return;
      }
    }
  };

  const onTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) {
      return;
    }
    if (event.key === "ArrowDown" || event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (!open) {
        openMenu();
        return;
      }
      if (event.key === "ArrowDown") {
        moveActive(1);
      } else if (options[activeIndex] && !options[activeIndex].disabled) {
        commit(options[activeIndex].value);
      }
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        openMenu();
      } else {
        moveActive(-1);
      }
    }
  };

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveActive(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      moveActive(-1);
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveIndex(Math.max(0, options.length - 1));
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      const option = options[activeIndex];
      if (option && !option.disabled) {
        commit(option.value);
      }
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        id={triggerId}
        className={cn("glass-select-trigger", className)}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open && !closing}
        aria-controls={listboxId}
        data-open={open && !closing ? "true" : undefined}
        data-current-model={currentModel}
        data-trace-run-select={traceRunSelect === undefined ? undefined : ""}
        data-value={selectedValue}
        onClick={() => (open && !closing ? close() : openMenu())}
        onKeyDown={onTriggerKeyDown}
      >
        <span className="glass-select-value">{selected?.label ?? selectedValue}</span>
        <ChevronDown className="glass-select-chevron" aria-hidden />
      </button>
      {(open || closing) && position
        ? createPortal(
            <div
              ref={menuRef}
              id={listboxId}
              className="glass-select-menu"
              role="listbox"
              tabIndex={-1}
              aria-labelledby={triggerId}
              data-placement={position.placement}
              data-state={closing ? "closed" : "open"}
              style={{
                top: position.placement === "top" ? undefined : position.top,
                bottom:
                  position.placement === "top"
                    ? window.innerHeight - position.top
                    : undefined,
                left: position.left,
                width: position.width,
                maxHeight: position.maxHeight,
              }}
              onKeyDown={onMenuKeyDown}
            >
              {options.map((option, index) => {
                const isSelected = option.value === selectedValue;
                return (
                  <button
                    key={`${option.value}-${option.label}`}
                    type="button"
                    role="option"
                    className="glass-select-option"
                    data-value={option.value}
                    data-active={index === activeIndex ? "true" : undefined}
                    aria-selected={isSelected}
                    disabled={option.disabled}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => {
                      if (!option.disabled) {
                        commit(option.value);
                      }
                    }}
                  >
                    <span>{option.label}</span>
                    {isSelected ? <Check aria-hidden /> : null}
                  </button>
                );
              })}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
