import { useState } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../ui/alert-dialog';
import { Textarea } from '../ui/textarea';
import { Label } from '../ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select';

interface BanUserDialogProps {
  user: {
    id: string;
    username: string;
  };
  onBan: (userId: string, reason: string, duration: number | null) => void;
  onClose: () => void;
}

export default function BanUserDialog({ user, onBan, onClose }: BanUserDialogProps) {
  const [reason, setReason] = useState('');
  const [duration, setDuration] = useState<string>('permanent');

  function handleBan() {
    if (!reason.trim()) {
      return;
    }

    const durationHours = duration === 'permanent' ? null : parseInt(duration);
    onBan(user.id, reason, durationHours);
  }

  return (
    <AlertDialog open={true} onOpenChange={onClose}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Ban User</AlertDialogTitle>
          <AlertDialogDescription>
            You are about to ban <strong>{user.username}</strong>. They will not be able to access the platform during the ban period.
          </AlertDialogDescription>
        </AlertDialogHeader>

        <div className="space-y-4 py-4">
          <div className="space-y-2">
            <Label htmlFor="duration">Ban Duration</Label>
            <Select value={duration} onValueChange={setDuration}>
              <SelectTrigger id="duration">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="1">1 Hour</SelectItem>
                <SelectItem value="24">24 Hours (1 Day)</SelectItem>
                <SelectItem value="168">1 Week</SelectItem>
                <SelectItem value="720">30 Days</SelectItem>
                <SelectItem value="permanent">Permanent</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="reason">Reason *</Label>
            <Textarea
              id="reason"
              placeholder="Explain why this user is being banned..."
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={4}
              required
            />
            <p className="text-xs text-muted-foreground">
              This reason will be shown to the user and logged for record-keeping.
            </p>
          </div>
        </div>

        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={handleBan}
            disabled={!reason.trim()}
            className="bg-destructive hover:bg-destructive/90"
          >
            Ban User
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
