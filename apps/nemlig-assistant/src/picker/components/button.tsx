import { Button } from "../lab-ui/button.js";
import { forwardRef, type ButtonHTMLAttributes } from "react";

export type ViewerButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  color?: "primary" | "secondary";
  variant?: "ghost";
  block?: boolean;
};

/** Native control with viewer-owned hierarchy and host-independent layout. */
export const ViewerButton = forwardRef<HTMLButtonElement, ViewerButtonProps>(
  function ViewerButton(
    {
      color = "secondary",
      variant,
      block,
      className,
      type = "button",
      ...props
    },
    ref,
  ) {
    return (
      <Button
        ref={ref}
        type={type}
        variant={variant ?? (color === "primary" ? "default" : "outline")}
        data-block={block || undefined}
        data-viewer-tone={color}
        className={className}
        {...props}
      />
    );
  },
);
