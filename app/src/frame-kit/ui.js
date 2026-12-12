// `duct/ui`: every shadcn component Duct has, for an app the agent builds.
//
// The same files the app's own screens use (components/ui), so a select in
// an app is the select in Duct, plus the few an app wants that Duct's
// screens never did (./ui/extra.tsx). Left out: `sidebar` (an app shell,
// with the app's shortcuts and phone hook) and the Duct-only primitives
// written in .jsx (page frame, lightbox, notices), which hold app copy.
//
// `cn` comes too, so an app's own parts merge classes the way these do.

export { cn } from "@/lib/utils";
export * from "@/components/ui/alert-dialog";
export * from "@/components/ui/badge";
export * from "@/components/ui/breadcrumb";
export * from "@/components/ui/button";
export * from "@/components/ui/card";
export * from "@/components/ui/checkbox";
export * from "@/components/ui/clamp-text";
export * from "@/components/ui/dialog";
export * from "@/components/ui/dropdown-menu";
export * from "@/components/ui/input";
export * from "@/components/ui/label";
export * from "@/components/ui/popover";
export * from "@/components/ui/progress";
export * from "@/components/ui/select";
export * from "@/components/ui/separator";
export * from "@/components/ui/sheet";
export * from "@/components/ui/skeleton";
export * from "@/components/ui/slider";
export * from "@/components/ui/switch";
export * from "@/components/ui/table";
export * from "@/components/ui/tabs";
export * from "@/components/ui/textarea";
export * from "@/components/ui/tooltip";
export * from "./ui/extra";
