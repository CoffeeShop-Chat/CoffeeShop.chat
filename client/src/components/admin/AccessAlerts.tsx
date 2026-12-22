import { useQuery } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import type { AccessAlertCounts } from "@shared/adminPermissions";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "../ui/button";
import { Card } from "../ui/card";

const path = "/api/admin/moderator-access";
export function useAccessAlerts() {
  return useQuery<AccessAlertCounts>({
    queryKey: [path, "requests", "alerts"],
    queryFn: async () =>
      (await apiRequest("GET", path + "/requests/alerts")).json(),
    gcTime: 0,
    staleTime: 15000,
    retry: false,
    refetchInterval: 30000,
  });
}

export default function AccessAlertNotice({
  onOpen,
}: {
  onOpen: (unread: boolean) => void;
}) {
  const { data, isError } = useAccessAlerts();
  if (isError)
    return (
      <p role="status" className="mb-3 text-sm">
        Access alerts unavailable. Open Moderator access to check requests.
      </p>
    );
  if (!data || (!data.reviewable && !data.unread)) return null;
  return (
    <Card className="mb-4 flex flex-wrap items-center gap-3 p-4">
      <Bell className="size-5" aria-hidden="true" />
      <div className="mr-auto" role="status">
        <h3 className="font-semibold">Sensitive access requests</h3>
        {!!data.reviewable && (
          <p className="text-sm">
            {data.reviewable} awaiting your review
            {!!data.soon && (
              <strong className="text-warn-text">
                {" "}
                · {data.soon} expiring soon
              </strong>
            )}
          </p>
        )}
        {!!data.unread && (
          <p className="text-sm">
            {data.unread === 1
              ? "One of your requests was rejected."
              : data.unread + " of your requests were rejected."}
          </p>
        )}
      </div>
      {!!data.reviewable && (
        <Button size="sm" onClick={() => onOpen(false)}>
          Review requests
        </Button>
      )}
      {!!data.unread && (
        <Button size="sm" variant="outline" onClick={() => onOpen(true)}>
          View rejections
        </Button>
      )}
    </Card>
  );
}
