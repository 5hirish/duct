// `duct/charts`: shadcn's chart wrapper over Recharts, in Duct's colours, for
// an app the agent builds. Everything Recharts exports comes with it, so an
// app writes `<BarChart>`, `<Bar>`, `<XAxis>` from one import.
//
// The wrapper is shadcn's (`ChartContainer`, `ChartTooltip`,
// `ChartTooltipContent`, `ChartLegend`, `ChartLegendContent`; MIT): a config
// names each series once, with its label and colour, and the container turns
// it into `--color-<key>` for the marks (`fill="var(--color-clicks)"`). A
// series given no colour takes the next of Duct's five chart colours, so an
// app that names none still draws in Duct's palette, light and dark. Axis
// text is 12px, the accessibility skill's floor, in the muted text colour:
// Recharts 3 writes its #666 as an inline style, which only `!` outranks
// (3.1:1 on a dark card; the frame check caught it).
//
// Its own file of the kit (scripts/build-frame-kit.mjs): Recharts is most of
// the kit's weight, about 14 MB more per open frame, so a frame loads it only
// when its app imports `duct/charts` or `recharts`.

import * as React from "react"
import * as RechartsPrimitive from "recharts"

import { cn } from "@/lib/utils"

export * from "recharts"

export type ChartConfig = Record<string, { label?: React.ReactNode; icon?: React.ComponentType; color?: string; theme?: { light: string; dark: string } }>

const PALETTE = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)"]

const ChartContext = React.createContext<{ config: ChartConfig } | null>(null)

function useChart() {
  const context = React.useContext(ChartContext)
  if (!context) throw new Error("useChart must be used within a <ChartContainer />")
  return context
}

function ChartContainer({ id, className, children, config = {}, ...props }: React.ComponentProps<"div"> & { config?: ChartConfig; children: React.ComponentProps<typeof RechartsPrimitive.ResponsiveContainer>["children"] }) {
  const uniqueId = React.useId()
  const chartId = `chart-${String(id || uniqueId).replace(/[^A-Za-z0-9_-]/g, "")}`
  return (
    <ChartContext.Provider value={{ config }}>
      <div
        data-slot="chart"
        data-chart={chartId}
        className={cn(
          "flex aspect-video justify-center text-xs [&_.recharts-cartesian-axis-tick-value]:fill-muted-foreground! [&_.recharts-cartesian-grid_line]:stroke-border/50 [&_.recharts-curve.recharts-tooltip-cursor]:stroke-border [&_.recharts-polar-grid_line]:stroke-border [&_.recharts-radial-bar-background-sector]:fill-muted [&_.recharts-rectangle.recharts-tooltip-cursor]:fill-muted [&_.recharts-reference-line_line]:stroke-border [&_.recharts-sector]:outline-hidden [&_.recharts-sector]:stroke-transparent [&_.recharts-surface]:outline-hidden",
          className
        )}
        {...props}
      >
        <ChartStyle id={chartId} config={config} />
        <RechartsPrimitive.ResponsiveContainer>{children}</RechartsPrimitive.ResponsiveContainer>
      </div>
    </ChartContext.Provider>
  )
}

// One rule per theme: the config's colours as `--color-<key>`, inside the
// chart only. A key is written as a CSS name, so nothing in it can close
// the rule early.
function ChartStyle({ id, config }: { id: string; config: ChartConfig }) {
  const keys = Object.keys(config)
  if (!keys.length) return null
  const safe = (key: string) => key.replace(/[^A-Za-z0-9_-]/g, "")
  const rule = (dark: boolean) =>
    keys
      .map((key, at) => {
        const item = config[key]
        const color = (item.theme ? (dark ? item.theme.dark : item.theme.light) : item.color) || PALETTE[at % PALETTE.length]
        return `  --color-${safe(key)}: ${String(color).replace(/[;{}<>]/g, "")};`
      })
      .join("\n")
  return <style dangerouslySetInnerHTML={{ __html: `[data-chart=${id}] {\n${rule(false)}\n}\n.dark [data-chart=${id}] {\n${rule(true)}\n}` }} />
}

const ChartTooltip = RechartsPrimitive.Tooltip

type Payload = { name?: string; dataKey?: string | number; value?: number | string; color?: string; payload?: Record<string, unknown> & { fill?: string } }

function ChartTooltipContent({ active, payload, className, indicator = "dot", hideLabel = false, hideIndicator = false, label, labelFormatter, formatter, nameKey, labelKey }: {
  active?: boolean; payload?: Payload[]; className?: string; indicator?: "line" | "dot" | "dashed"; hideLabel?: boolean; hideIndicator?: boolean
  label?: React.ReactNode; labelFormatter?: (label: React.ReactNode, payload: Payload[]) => React.ReactNode
  formatter?: (value: Payload["value"], name: string, item: Payload, index: number) => React.ReactNode; nameKey?: string; labelKey?: string
}) {
  const { config } = useChart()
  if (!active || !payload?.length) return null
  const first = payload[0]
  const key = String(labelKey || first.dataKey || first.name || "value")
  const fromConfig = config[key]?.label
  const shown = labelKey ? fromConfig : typeof label === "string" ? config[label]?.label || label : label
  const heading = hideLabel ? null : labelFormatter ? labelFormatter(shown, payload) : shown
  return (
    <div className={cn("grid min-w-32 items-start gap-1.5 rounded-lg border border-border/50 bg-background px-2.5 py-1.5 text-xs shadow-xl", className)}>
      {heading ? <div className="font-medium">{heading}</div> : null}
      <div className="grid gap-1.5">
        {payload.map((item, index) => {
          const itemKey = String(nameKey ? item.payload?.[nameKey] : item.name || item.dataKey || "value")
          const color = item.payload?.fill || item.color
          return (
            <div key={itemKey + index} className="flex w-full flex-wrap items-center gap-2">
              {formatter && item.value !== undefined && item.name ? (
                formatter(item.value, item.name, item, index)
              ) : (
                <>
                  {hideIndicator ? null : (
                    <span
                      className={cn("shrink-0 rounded-[2px]", indicator === "dot" ? "size-2.5" : indicator === "line" ? "h-2.5 w-1" : "h-2.5 w-0 border-[1.5px] border-dashed bg-transparent")}
                      style={{ background: indicator === "dashed" ? undefined : color, borderColor: color }}
                    />
                  )}
                  <span className="flex-1 text-muted-foreground">{config[itemKey]?.label || item.name}</span>
                  {item.value !== undefined ? <span className="font-mono font-medium text-foreground tabular-nums">{typeof item.value === "number" ? item.value.toLocaleString() : item.value}</span> : null}
                </>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

const ChartLegend = RechartsPrimitive.Legend

function ChartLegendContent({ className, hideIcon = false, payload, verticalAlign = "bottom", nameKey }: { className?: string; hideIcon?: boolean; payload?: Payload[]; verticalAlign?: "top" | "bottom" | "middle"; nameKey?: string }) {
  const { config } = useChart()
  if (!payload?.length) return null
  return (
    <div className={cn("flex flex-wrap items-center justify-center gap-4", verticalAlign === "top" ? "pb-3" : "pt-3", className)}>
      {payload.map((item) => {
        const key = String(nameKey ? item.payload?.[nameKey] : item.dataKey || "value")
        const Icon = config[key]?.icon
        return (
          <div key={key} className="flex items-center gap-1.5 [&>svg]:size-3 [&>svg]:text-muted-foreground">
            {Icon && !hideIcon ? <Icon /> : <span className="size-2 shrink-0 rounded-[2px]" style={{ background: item.color }} />}
            {config[key]?.label || key}
          </div>
        )
      })}
    </div>
  )
}

export { ChartContainer, ChartTooltip, ChartTooltipContent, ChartLegend, ChartLegendContent, ChartStyle }
