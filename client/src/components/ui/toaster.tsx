import { useToast } from "@/hooks/use-toast"
import {
  Toast,
  ToastClose,
  ToastDescription,
  ToastProvider,
  ToastStamp,
  ToastTitle,
  ToastViewport,
} from "@/components/ui/toast"

// Default mono stamp per tone when a caller doesn't pass an explicit `stamp`.
const DEFAULT_STAMP: Record<string, string> = {
  default: "NOTE",
  info: "NOTE",
  success: "DONE",
  warn: "HOLD",
  danger: "ERROR",
  destructive: "ERROR",
}

export function Toaster() {
  const { toasts } = useToast()

  return (
    <ToastProvider>
      {toasts.map(function ({ id, title, description, action, stamp, variant, ...props }) {
        const tone = (variant ?? "default") as keyof typeof DEFAULT_STAMP
        const stampLabel = stamp ?? DEFAULT_STAMP[tone] ?? "NOTE"
        return (
          <Toast key={id} variant={variant} {...props}>
            <div className="flex items-start gap-2.5">
              {stampLabel && <ToastStamp tone={variant ?? "default"}>{stampLabel}</ToastStamp>}
              <div className="grid gap-0.5">
                {title && <ToastTitle>{title}</ToastTitle>}
                {description && (
                  <ToastDescription>{description}</ToastDescription>
                )}
              </div>
            </div>
            {action}
            <ToastClose />
          </Toast>
        )
      })}
      <ToastViewport />
    </ToastProvider>
  )
}
