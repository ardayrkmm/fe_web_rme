import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, CopyCheck } from 'lucide-react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './ui/select';
import { appointmentService } from '../services/appointmentService';
import { handleApiError } from '../utils/errorHandler';

export interface ClinicScheduleDay {
  id?: string;
  day_of_week: number;
  day_name: string;
  is_open: boolean;
  open_time: string;
  close_time: string;
  slot_duration_minutes: number;
  excluded_slots: string[];
  custom_slots?: string[] | null;
  slots: string[];
}

interface ClinicScheduleSettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const DURATION_OPTIONS = [
  { value: 30, label: '30 menit' },
  { value: 45, label: '45 menit' },
  { value: 60, label: '60 menit' },
  { value: 90, label: '90 menit' },
  { value: 120, label: '120 menit' },
];

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.slice(0, 5).split(':').map(Number);
  return (Number.isFinite(h) ? h : 8) * 60 + (Number.isFinite(m) ? m : 0);
}

function generateAllRangeSlots(openTime: string, closeTime: string, stepMinutes: number): string[] {
  const start = toMinutes(openTime || '08:00');
  const end = toMinutes(closeTime || '20:00');
  const step = Math.max(15, stepMinutes || 60);
  if (start > end) return [];

  const result: string[] = [];
  for (let m = start; m <= end; m += step) {
    const h = String(Math.floor(m / 60)).padStart(2, '0');
    const min = String(m % 60).padStart(2, '0');
    result.push(`${h}:${min}`);
  }
  return result;
}

export function ClinicScheduleSettingsDialog({
  open,
  onOpenChange,
}: ClinicScheduleSettingsDialogProps) {
  const queryClient = useQueryClient();
  const [days, setDays] = useState<ClinicScheduleDay[]>([]);

  const { data: fetchedDays = [], isLoading } = useQuery<ClinicScheduleDay[]>({
    queryKey: ['clinic-schedules'],
    queryFn: () => appointmentService.getClinicSchedules(),
    enabled: open,
  });

  useEffect(() => {
    if (open && fetchedDays.length > 0) {
      setDays(
        fetchedDays.map((d) => ({
          ...d,
          excluded_slots: Array.isArray(d.excluded_slots) ? d.excluded_slots : [],
        }))
      );
    }
  }, [open, fetchedDays]);

  const mutation = useMutation({
    mutationFn: (payload: ClinicScheduleDay[]) =>
      appointmentService.updateClinicSchedules(
        payload.map((d) => ({
          day_of_week: d.day_of_week,
          is_open: d.is_open,
          open_time: d.open_time.slice(0, 5),
          close_time: d.close_time.slice(0, 5),
          slot_duration_minutes: d.slot_duration_minutes,
          excluded_slots: d.excluded_slots || [],
          custom_slots: d.custom_slots ?? null,
        }))
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['clinic-schedules'] });
      queryClient.invalidateQueries({ queryKey: ['clinic-available-slots'] });
      toast.success('Jam layanan klinik berhasil diperbarui');
      onOpenChange(false);
    },
    onError: (err) => handleApiError(err),
  });

  const updateDay = (dayOfWeek: number, patch: Partial<ClinicScheduleDay>) => {
    setDays((prev) =>
      prev.map((item) => (item.day_of_week === dayOfWeek ? { ...item, ...patch } : item))
    );
  };

  const toggleExcludedSlot = (dayOfWeek: number, slot: string) => {
    setDays((prev) =>
      prev.map((item) => {
        if (item.day_of_week !== dayOfWeek) return item;
        const current = item.excluded_slots || [];
        const next = current.includes(slot)
          ? current.filter((s) => s !== slot)
          : [...current, slot].sort();
        return { ...item, excluded_slots: next };
      })
    );
  };

  const applyMondayToWeekdays = () => {
    const monday = days.find((d) => d.day_of_week === 1);
    if (!monday) return;
    setDays((prev) =>
      prev.map((item) =>
        item.day_of_week >= 2 && item.day_of_week <= 6
          ? {
              ...item,
              is_open: monday.is_open,
              open_time: monday.open_time,
              close_time: monday.close_time,
              slot_duration_minutes: monday.slot_duration_minutes,
              excluded_slots: [...(monday.excluded_slots || [])],
            }
          : item
      )
    );
    toast.success('Jadwal Senin diterapkan ke Selasa–Sabtu (klik Simpan untuk menyimpan)');
  };

  const handleSave = () => {
    for (const d of days) {
      if (d.is_open && toMinutes(d.open_time) > toMinutes(d.close_time)) {
        toast.error(`Jam buka hari ${d.day_name} tidak boleh lebih besar dari jam tutup.`);
        return;
      }
    }
    mutation.mutate(days);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[760px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Clock className="w-5 h-5 text-blue-600" />
            Atur Jam Layanan & Slot Tersedia
          </DialogTitle>
          <DialogDescription>
            Atur jam buka, jam tutup, durasi per sesi, dan jam istirahat per hari. Perubahan otomatis berlaku di Web RME, E-Tiket, dan Flutter.
          </DialogDescription>
        </DialogHeader>

        {isLoading && days.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-600">
            Memuat pengaturan jam layanan...
          </div>
        ) : (
          <div className="space-y-3 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-xs text-slate-600">
                Klik jam pada pratinjau untuk menandai jam istirahat / tutup sementara.
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={applyMondayToWeekdays}
                className="gap-1.5 h-8 text-xs"
              >
                <CopyCheck className="w-3.5 h-3.5" />
                Samakan Senin ke Sel–Sab
              </Button>
            </div>

            <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
              {days.map((day) => {
                const rawSlots = day.is_open
                  ? generateAllRangeSlots(day.open_time, day.close_time, day.slot_duration_minutes)
                  : [];
                const activeCount = rawSlots.filter(
                  (s) => !(day.excluded_slots || []).includes(s)
                ).length;

                return (
                  <div key={day.day_of_week} className="p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-[140px]">
                        <button
                          type="button"
                          onClick={() => updateDay(day.day_of_week, { is_open: !day.is_open })}
                          aria-pressed={day.is_open}
                          className={`px-2.5 py-1 rounded-md text-xs font-semibold border transition-colors ${
                            day.is_open
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                              : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'
                          }`}
                        >
                          {day.is_open ? 'Buka' : 'Libur'}
                        </button>
                        <span className="text-sm font-semibold text-slate-900">{day.day_name}</span>
                      </div>

                      {day.is_open ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="flex items-center gap-1.5">
                            <Label
                              htmlFor={`rme-open-${day.day_of_week}`}
                              className="text-xs text-slate-600"
                            >
                              Buka
                            </Label>
                            <Input
                              id={`rme-open-${day.day_of_week}`}
                              type="time"
                              value={day.open_time}
                              onChange={(e) =>
                                updateDay(day.day_of_week, { open_time: e.target.value })
                              }
                              className="h-8 w-[112px] text-xs"
                            />
                          </div>

                          <div className="flex items-center gap-1.5">
                            <Label
                              htmlFor={`rme-close-${day.day_of_week}`}
                              className="text-xs text-slate-600"
                            >
                              Tutup
                            </Label>
                            <Input
                              id={`rme-close-${day.day_of_week}`}
                              type="time"
                              value={day.close_time}
                              onChange={(e) =>
                                updateDay(day.day_of_week, { close_time: e.target.value })
                              }
                              className="h-8 w-[112px] text-xs"
                            />
                          </div>

                          <Select
                            value={String(day.slot_duration_minutes)}
                            onValueChange={(v) =>
                              updateDay(day.day_of_week, { slot_duration_minutes: Number(v) })
                            }
                          >
                            <SelectTrigger className="h-8 w-[116px] text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {DURATION_OPTIONS.map((opt) => (
                                <SelectItem key={opt.value} value={String(opt.value)}>
                                  {opt.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-500">
                          Klinik libur (tidak ada slot reguler)
                        </span>
                      )}
                    </div>

                    {day.is_open && rawSlots.length > 0 && (
                      <div className="space-y-1">
                        <div className="flex flex-wrap gap-1.5">
                          {rawSlots.map((slot) => {
                            const isExcluded = (day.excluded_slots || []).includes(slot);
                            return (
                              <button
                                key={slot}
                                type="button"
                                onClick={() => toggleExcludedSlot(day.day_of_week, slot)}
                                className={`px-2 py-0.5 rounded-md text-xs font-medium border transition-colors ${
                                  isExcluded
                                    ? 'bg-slate-100 text-slate-400 border-slate-200 line-through'
                                    : 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100'
                                }`}
                              >
                                {slot}
                              </button>
                            );
                          })}
                        </div>
                        <p className="text-[11px] text-slate-500">{activeCount} slot aktif tersedia</p>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="flex justify-end gap-2 pt-3">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Batal
              </Button>
              <Button type="button" onClick={handleSave} disabled={mutation.isPending}>
                {mutation.isPending ? 'Menyimpan...' : 'Simpan Pengaturan Jam'}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
