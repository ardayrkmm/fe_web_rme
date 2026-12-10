import { useEffect, useState } from 'react';
import { AlertTriangle, RefreshCw, Trash2 } from 'lucide-react';
import { Button } from './ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';
import { offlineEngine } from '../api/axios';
import type { OutboxItem } from '../offline/db';

export function SyncConflictIndicator() {
  const [conflicts, setConflicts] = useState<OutboxItem[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    return offlineEngine.subscribeConflicts(setConflicts);
  }, []);

  if (conflicts.length === 0) {
    return null;
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setOpen(true)}
        className="border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
      >
        <AlertTriangle className="w-4 h-4 text-amber-600 mr-1.5" />
        <span>{conflicts.length} perlu ditinjau</span>
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Perubahan Memerlukan Peninjauan</DialogTitle>
            <DialogDescription>
              Data berikut dibuat saat offline tetapi ditolak server ketika koneksi tersambung kembali.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 pt-2">
            {conflicts.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-amber-200 bg-amber-50/60 p-3.5 space-y-2 text-sm"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-semibold text-slate-700">
                    {item.method} {item.url}
                  </span>
                  <span className="text-xs text-slate-500">
                    {new Date(item.createdAt).toLocaleString('id-ID', {
                      dateStyle: 'short',
                      timeStyle: 'short',
                    })}
                  </span>
                </div>
                <p className="text-xs text-rose-700 font-medium">{item.errorMessage}</p>
                <div className="flex justify-end gap-2 pt-1">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => offlineEngine.discardConflictItem(item.id)}
                  >
                    <Trash2 className="w-3.5 h-3.5 mr-1" />
                    Batalkan
                  </Button>
                  <Button size="sm" onClick={() => offlineEngine.retryConflictItem(item.id)}>
                    <RefreshCw className="w-3.5 h-3.5 mr-1" />
                    Coba Kirim Lagi
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
