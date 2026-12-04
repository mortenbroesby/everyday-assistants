import * as React from "react";
import { cn } from "./utils.js";

function Card({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card"
      className={cn(
        "flex flex-col gap-6 rounded-lg border border-border bg-card shadow-xs py-6 text-card-foreground",
        className,
      )}
      {...props}
    />
  );
}

export { Card };
