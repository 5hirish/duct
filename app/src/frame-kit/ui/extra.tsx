// The shadcn components an app may want that Duct's own screens never needed:
// accordion, toggle, toggle group, radio group, scroll area, hover card.
// Copied from shadcn's registry (new-york, Tailwind 4; MIT) into one file,
// on the same Radix primitives the rest of `components/ui` uses, and only
// for the frame kit (scripts/build-frame-kit.mjs). `command` is left out:
// it needs `cmdk`, a package Duct does not have.

import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { Accordion as AccordionPrimitive, HoverCard as HoverCardPrimitive, RadioGroup as RadioGroupPrimitive, ScrollArea as ScrollAreaPrimitive, Toggle as TogglePrimitive, ToggleGroup as ToggleGroupPrimitive } from "radix-ui"
import { CheckIcon, ChevronDownIcon, ChevronsUpDownIcon, CircleIcon, SearchIcon, XIcon } from "lucide-react"

import { cn } from "@/lib/utils"
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/components/ui/popover"

// --- Accordion ---------------------------------------------------------------

function Accordion(props: React.ComponentProps<typeof AccordionPrimitive.Root>) {
  return <AccordionPrimitive.Root data-slot="accordion" {...props} />
}

function AccordionItem({ className, ...props }: React.ComponentProps<typeof AccordionPrimitive.Item>) {
  return <AccordionPrimitive.Item data-slot="accordion-item" className={cn("border-b last:border-b-0", className)} {...props} />
}

function AccordionTrigger({ className, children, ...props }: React.ComponentProps<typeof AccordionPrimitive.Trigger>) {
  return (
    <AccordionPrimitive.Header className="flex">
      <AccordionPrimitive.Trigger
        data-slot="accordion-trigger"
        className={cn(
          "flex min-h-11 flex-1 items-start justify-between gap-4 rounded-md py-3 text-left text-sm font-medium transition-all outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 [&[data-state=open]>svg]:rotate-180",
          className
        )}
        {...props}
      >
        {children}
        <ChevronDownIcon className="pointer-events-none size-4 shrink-0 translate-y-0.5 text-muted-foreground transition-transform duration-200" />
      </AccordionPrimitive.Trigger>
    </AccordionPrimitive.Header>
  )
}

function AccordionContent({ className, children, ...props }: React.ComponentProps<typeof AccordionPrimitive.Content>) {
  return (
    <AccordionPrimitive.Content
      data-slot="accordion-content"
      className="overflow-hidden text-sm data-[state=closed]:animate-accordion-up data-[state=open]:animate-accordion-down"
      {...props}
    >
      <div className={cn("pt-0 pb-4", className)}>{children}</div>
    </AccordionPrimitive.Content>
  )
}

// --- Toggle and toggle group -------------------------------------------------

const toggleVariants = cva(
  "inline-flex items-center justify-center gap-2 rounded-md text-sm font-medium whitespace-nowrap transition-[color,box-shadow] outline-none hover:bg-muted hover:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 data-[state=on]:bg-accent data-[state=on]:text-accent-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-transparent",
        outline: "border border-input bg-transparent shadow-xs hover:bg-accent hover:text-accent-foreground",
      },
      size: {
        default: "h-11 min-w-11 px-3",
        sm: "h-9 min-w-9 px-2",
        lg: "h-12 min-w-12 px-3",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  }
)

function Toggle({ className, variant, size, ...props }: React.ComponentProps<typeof TogglePrimitive.Root> & VariantProps<typeof toggleVariants>) {
  return <TogglePrimitive.Root data-slot="toggle" className={cn(toggleVariants({ variant, size, className }))} {...props} />
}

const ToggleGroupContext = React.createContext<VariantProps<typeof toggleVariants>>({ size: "default", variant: "default" })

function ToggleGroup({ className, variant, size, children, ...props }: React.ComponentProps<typeof ToggleGroupPrimitive.Root> & VariantProps<typeof toggleVariants>) {
  return (
    <ToggleGroupPrimitive.Root
      data-slot="toggle-group"
      data-variant={variant}
      data-size={size}
      className={cn("group/toggle-group flex w-fit flex-wrap items-center gap-1 rounded-md data-[variant=outline]:shadow-xs", className)}
      {...props}
    >
      <ToggleGroupContext.Provider value={{ variant, size }}>{children}</ToggleGroupContext.Provider>
    </ToggleGroupPrimitive.Root>
  )
}

function ToggleGroupItem({ className, children, variant, size, ...props }: React.ComponentProps<typeof ToggleGroupPrimitive.Item> & VariantProps<typeof toggleVariants>) {
  const context = React.useContext(ToggleGroupContext)
  return (
    <ToggleGroupPrimitive.Item
      data-slot="toggle-group-item"
      className={cn(toggleVariants({ variant: context.variant || variant, size: context.size || size }), "shrink-0 focus:z-10 focus-visible:z-10", className)}
      {...props}
    >
      {children}
    </ToggleGroupPrimitive.Item>
  )
}

// --- Radio group -------------------------------------------------------------

function RadioGroup({ className, ...props }: React.ComponentProps<typeof RadioGroupPrimitive.Root>) {
  return <RadioGroupPrimitive.Root data-slot="radio-group" className={cn("grid gap-3", className)} {...props} />
}

function RadioGroupItem({ className, ...props }: React.ComponentProps<typeof RadioGroupPrimitive.Item>) {
  return (
    <RadioGroupPrimitive.Item
      data-slot="radio-group-item"
      className={cn(
        "relative aspect-square size-5 shrink-0 rounded-full border border-control text-brand shadow-xs transition-[color,box-shadow] outline-none after:absolute after:-inset-3 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-primary",
        className
      )}
      {...props}
    >
      <RadioGroupPrimitive.Indicator data-slot="radio-group-indicator" className="relative flex items-center justify-center">
        <CircleIcon className="absolute top-1/2 left-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 fill-primary" />
      </RadioGroupPrimitive.Indicator>
    </RadioGroupPrimitive.Item>
  )
}

// --- Scroll area -------------------------------------------------------------

function ScrollBar({ className, orientation = "vertical", ...props }: React.ComponentProps<typeof ScrollAreaPrimitive.ScrollAreaScrollbar>) {
  return (
    <ScrollAreaPrimitive.ScrollAreaScrollbar
      data-slot="scroll-area-scrollbar"
      orientation={orientation}
      className={cn(
        "flex touch-none p-px transition-colors select-none",
        orientation === "vertical" && "h-full w-2.5 border-l border-l-transparent",
        orientation === "horizontal" && "h-2.5 flex-col border-t border-t-transparent",
        className
      )}
      {...props}
    >
      <ScrollAreaPrimitive.ScrollAreaThumb data-slot="scroll-area-thumb" className="relative flex-1 rounded-full bg-border" />
    </ScrollAreaPrimitive.ScrollAreaScrollbar>
  )
}

function ScrollArea({ className, children, ...props }: React.ComponentProps<typeof ScrollAreaPrimitive.Root>) {
  return (
    <ScrollAreaPrimitive.Root data-slot="scroll-area" className={cn("relative", className)} {...props}>
      <ScrollAreaPrimitive.Viewport
        data-slot="scroll-area-viewport"
        className="size-full rounded-[inherit] transition-[color,box-shadow] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-1"
      >
        {children}
      </ScrollAreaPrimitive.Viewport>
      <ScrollBar />
      <ScrollAreaPrimitive.Corner />
    </ScrollAreaPrimitive.Root>
  )
}

// --- Hover card --------------------------------------------------------------

function HoverCard(props: React.ComponentProps<typeof HoverCardPrimitive.Root>) {
  return <HoverCardPrimitive.Root data-slot="hover-card" {...props} />
}

function HoverCardTrigger(props: React.ComponentProps<typeof HoverCardPrimitive.Trigger>) {
  return <HoverCardPrimitive.Trigger data-slot="hover-card-trigger" {...props} />
}

function HoverCardContent({ className, align = "center", sideOffset = 4, ...props }: React.ComponentProps<typeof HoverCardPrimitive.Content>) {
  return (
    <HoverCardPrimitive.Portal data-slot="hover-card-portal">
      <HoverCardPrimitive.Content
        data-slot="hover-card-content"
        align={align}
        sideOffset={sideOffset}
        className={cn(
          "z-50 w-64 origin-(--radix-hover-card-content-transform-origin) rounded-md border bg-popover p-4 text-popover-foreground shadow-md outline-hidden data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95",
          className
        )}
        {...props}
      />
    </HoverCardPrimitive.Portal>
  )
}

// --- Combobox ----------------------------------------------------------------

type ComboboxOption = string | { value: string; label?: string; disabled?: boolean }

interface ComboboxProps {
  options: ComboboxOption[];
  value?: string | string[];
  defaultValue?: string | string[];
  onValueChange?: (value: any) => void;
  multiple?: boolean;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  disabled?: boolean;
  className?: string;
  contentClassName?: string;
  "aria-label"?: string;
}

function Combobox({
  options = [],
  value,
  defaultValue,
  onValueChange,
  multiple = false,
  placeholder = "Select…",
  searchPlaceholder = "Search…",
  emptyText = "No matches.",
  disabled = false,
  className,
  contentClassName,
  "aria-label": ariaLabel,
}: ComboboxProps) {
  const listId = React.useId();
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [active, setActive] = React.useState(0);
  const [internal, setInternal] = React.useState<string | string[]>(() => defaultValue ?? (multiple ? [] : ""));

  const controlled = value !== undefined;
  const current = controlled ? value : internal;
  const selectedList = React.useMemo(
    () => (Array.isArray(current) ? current : current ? [String(current)] : []),
    [current]
  );

  const normalized = React.useMemo(
    () =>
      (Array.isArray(options) ? options : []).map((opt) =>
        typeof opt === "string"
          ? { value: opt, label: opt, disabled: false }
          : { value: String(opt?.value ?? ""), label: String(opt?.label ?? opt?.value ?? ""), disabled: Boolean(opt?.disabled) }
      ),
    [options]
  );

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? normalized.filter((o) => o.label.toLowerCase().includes(q) || o.value.toLowerCase().includes(q)) : normalized;
  }, [normalized, query]);

  React.useEffect(() => {
    setActive(0);
  }, [query, open]);

  const commit = (next: string | string[]) => {
    if (!controlled) setInternal(next);
    onValueChange?.(next);
  };

  const toggle = (val: string) => {
    if (multiple) {
      const has = selectedList.includes(val);
      commit(has ? selectedList.filter((v) => v !== val) : [...selectedList, val]);
    } else {
      commit(val);
      setOpen(false);
      setQuery("");
    }
  };

  const selectedLabels = selectedList.map((v) => normalized.find((o) => o.value === v)?.label || v);
  const summary =
    selectedLabels.length === 0
      ? placeholder
      : multiple && selectedLabels.length > 2
        ? `${selectedLabels.length} selected`
        : selectedLabels.join(", ");

  const onInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!filtered.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => (i + 1) % filtered.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (i - 1 + filtered.length) % filtered.length);
    } else if (e.key === "Enter") {
      const target = filtered[active];
      if (target && !target.disabled) {
        e.preventDefault();
        toggle(target.value);
      }
    }
  };

  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); if (!next) setQuery(""); }}>
      <PopoverAnchor asChild>
        <div
          className={cn(
            "flex min-h-11 w-full items-center rounded-lg border border-control bg-transparent shadow-xs transition-[color,box-shadow]",
            "has-[button[role=combobox]:focus-visible]:border-ring has-[button[role=combobox]:focus-visible]:ring-[3px] has-[button[role=combobox]:focus-visible]:ring-ring/50",
            disabled && "cursor-not-allowed opacity-50",
            className
          )}
        >
          <PopoverTrigger asChild>
            <button
              type="button"
              role="combobox"
              aria-expanded={open}
              aria-controls={listId}
              aria-label={ariaLabel || placeholder}
              disabled={disabled}
              className={cn(
                "flex min-h-11 min-w-0 flex-1 items-center justify-between gap-2 rounded-lg bg-transparent px-3 py-2 text-left text-sm outline-none disabled:cursor-not-allowed",
                selectedLabels.length === 0 ? "text-muted-foreground" : "text-foreground"
              )}
            >
              <span className="min-w-0 flex-1 truncate">{summary}</span>
              <ChevronsUpDownIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            </button>
          </PopoverTrigger>
          {multiple && selectedList.length > 0 && !disabled && (
            <button
              type="button"
              aria-label="Clear selection"
              onClick={() => commit([])}
              className="mr-1.5 inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <XIcon className="size-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </PopoverAnchor>
      <PopoverContent
        align="start"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          inputRef.current?.focus();
        }}
        style={{ width: "var(--radix-popover-trigger-width)" }}
        className={cn("min-w-56 p-1.5", contentClassName)}
      >
        <div className="flex items-center gap-2 border-b border-border px-2 pb-1.5">
          <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onInputKeyDown}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            className="h-8 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </div>
        <div id={listId} role="listbox" aria-multiselectable={multiple || undefined} className="mt-1 flex max-h-60 flex-col gap-0.5 overflow-y-auto">
          {filtered.length === 0 ? (
            <p className="px-2 py-3 text-center text-xs text-muted-foreground">{emptyText}</p>
          ) : (
            filtered.map((opt, idx) => {
              const checked = selectedList.includes(opt.value);
              const focused = idx === active;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={checked}
                  disabled={opt.disabled}
                  onMouseEnter={() => setActive(idx)}
                  onClick={() => toggle(opt.value)}
                  className={cn(
                    "flex min-h-9 w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors outline-none",
                    "disabled:pointer-events-none disabled:opacity-50",
                    focused ? "bg-accent text-accent-foreground" : checked ? "font-medium text-foreground hover:bg-accent/60" : "text-foreground hover:bg-accent/60"
                  )}
                >
                  <span className="min-w-0 flex-1 truncate">{opt.label}</span>
                  {checked && <CheckIcon className="size-4 shrink-0 text-brand" aria-hidden="true" />}
                </button>
              );
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export {
  Accordion, AccordionItem, AccordionTrigger, AccordionContent,
  Toggle, toggleVariants, ToggleGroup, ToggleGroupItem,
  RadioGroup, RadioGroupItem,
  ScrollArea, ScrollBar,
  HoverCard, HoverCardTrigger, HoverCardContent,
  Combobox,
}
