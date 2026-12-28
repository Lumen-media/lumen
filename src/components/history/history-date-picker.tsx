'use client';

import { endOfDay, startOfDay, subDays } from 'date-fns';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { RangeDatePicker } from '@/components/ui/range-date-picker';
import { useTranslation } from '@/lib/i18n';
import { useMediaHistoryStore } from '@/stores/media-history-store';

const PRESET_DAYS = [7, 30, 90] as const;

export function HistoryDatePicker() {
  const { t } = useTranslation();
  const bounds = useMediaHistoryStore((s) => s.bounds);
  const dateRange = useMediaHistoryStore((s) => s.dateRange);
  const setDateRange = useMediaHistoryStore((s) => s.setDateRange);

  const minDate = bounds && bounds.oldest > 0 ? startOfDay(new Date(bounds.oldest)) : undefined;
  const maxDate = endOfDay(new Date());

  const applyPreset = (days: number) => {
    const today = new Date();
    let from = startOfDay(subDays(today, days - 1));
    if (minDate && from < minDate) from = minDate;
    setDateRange({ from, to: today });
  };

  return (
    <div className="space-y-2">
      <Label className="text-xs font-medium text-muted-foreground">
        {t('mediaHistory.dateRange')}
      </Label>
      <RangeDatePicker
        date={dateRange}
        onDateChange={setDateRange}
        minDate={minDate}
        maxDate={maxDate}
        numberOfMonths={1}
        placeholder={t('mediaHistory.selectDateRange')}
      />
      <div className="flex flex-wrap gap-1.5">
        {PRESET_DAYS.map((days) => (
          <Button key={days} variant="outline" size="xs" onClick={() => applyPreset(days)}>
            {t(`mediaHistory.preset.last${days}`)}
          </Button>
        ))}
      </div>
    </div>
  );
}
