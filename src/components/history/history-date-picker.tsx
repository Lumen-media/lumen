'use client';

import { endOfDay, startOfDay, subDays } from 'date-fns';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { RangeDatePicker } from '@/components/ui/range-date-picker';
import { useTranslation } from '@/lib/i18n';
import { useMediaHistoryStore } from '@/stores/media-history-store';

const PRESET_DAYS = [
  { days: 7, label: 'Last 7 days' },
  { days: 30, label: 'Last 30 days' },
  { days: 90, label: 'Last 90 days' },
] as const;

export function HistoryDatePicker() {
  const { t } = useTranslation();
  const dateRange = useMediaHistoryStore((s) => s.dateRange);
  const setDateRange = useMediaHistoryStore((s) => s.setDateRange);

  const maxDate = endOfDay(new Date());

  const applyPreset = (days: number) => {
    const today = startOfDay(new Date());
    setDateRange({ from: subDays(today, days - 1), to: today });
  };

  return (
    <div className="space-y-2">
      <Label className="text-xs font-medium text-muted-foreground">
        {t('Date range')}
      </Label>
      <RangeDatePicker
        date={dateRange}
        onDateChange={setDateRange}
        maxDate={maxDate}
        numberOfMonths={2}
        placeholder={t('Select date range')}
      />
      <div className="flex flex-wrap gap-1.5">
        {PRESET_DAYS.map((preset) => (
          <Button
            key={preset.days}
            variant="outline"
            size="xs"
            onClick={() => applyPreset(preset.days)}
          >
            {t(preset.label)}
          </Button>
        ))}
      </div>
    </div>
  );
}
