'use client';

import { format } from 'date-fns';
import { CalendarIcon } from 'lucide-react';
import * as React from 'react';
import type { DateRange, Matcher } from 'react-day-picker';
import { getDefaultClassNames } from 'react-day-picker';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

interface RangeDatePickerProps extends React.HTMLAttributes<HTMLDivElement> {
  date?: DateRange;
  onDateChange?: (date: DateRange | undefined) => void;
  minDate?: Date;
  maxDate?: Date;
  placeholder?: string;
  numberOfMonths?: number;
}

export function RangeDatePicker({
  className,
  date,
  onDateChange,
  minDate,
  maxDate,
  placeholder = 'Pick a date range',
  numberOfMonths = 2,
}: RangeDatePickerProps) {
  const [selectedDate, setSelectedDate] = React.useState<DateRange | undefined>(date);

  const disabledMatchers: Matcher[] = [
    ...(minDate ? [{ before: minDate }] : []),
    ...(maxDate ? [{ after: maxDate }] : []),
  ];

  React.useEffect(() => {
    setSelectedDate(date);
  }, [date]);

  const handleDateSelect = (range: DateRange | undefined) => {
    setSelectedDate(range);
    onDateChange?.(range);
  };

  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            id="date"
            variant={'outline'}
            className={cn(
              'w-full justify-start text-left font-normal',
              !selectedDate && 'text-muted-foreground',
              className
            )}
          />
        }
      >
        <CalendarIcon className="mr-2 h-4 w-4" />
        {selectedDate?.from ? (
          selectedDate.to ? (
            selectedDate.from.getFullYear() === selectedDate.to.getFullYear() ? (
              <>
                {format(selectedDate.from, 'LLL dd')} -{' '}
                {format(selectedDate.to, 'LLL dd, y')}
              </>
            ) : (
              <>
                {format(selectedDate.from, 'LLL dd, y')} -{' '}
                {format(selectedDate.to, 'LLL dd, y')}
              </>
            )
          ) : (
            format(selectedDate.from, 'LLL dd, y')
          )
        ) : (
          <span>{placeholder}</span>
        )}
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          autoFocus
          mode="range"
          defaultMonth={selectedDate?.from}
          selected={selectedDate}
          onSelect={handleDateSelect}
          numberOfMonths={numberOfMonths}
          disabled={disabledMatchers.length > 0 ? disabledMatchers : undefined}
          classNames={{
            months: cn('flex gap-4 flex-row relative', getDefaultClassNames().months),
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
