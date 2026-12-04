// The toast store lives in hooks/use-toast, which is the one the app's <Toaster>
// renders. This path is kept only so existing imports keep working; it must stay a
// re-export. A second copy of the store here once made every admin-panel toast
// (confirmations and errors alike) invisible.
export { useToast, toast } from "@/hooks/use-toast"
