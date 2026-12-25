'use client';

import type { SliderRootChangeEventDetails, SliderRootCommitEventDetails } from '@base-ui/react/slider';
import { Slider as SliderPrimitive } from '@base-ui/react/slider';
import * as React from 'react';

import { cn } from '@/lib/utils';

interface SliderProps extends Omit<React.ComponentProps<typeof SliderPrimitive.Root>, 
  | 'onValueChange' 
  | 'onValueCommitted'
  | 'value'
> {
  'aria-label'?: string;
  thumbClassName?: string;
  trackClassName?: string;
  rangeClassName?: string;
  value?: number[];
  onValueChange?: (value: number[]) => void;
  onValueCommit?: (value: number[]) => void;
}

function Slider({
  className,
  thumbClassName,
  trackClassName,
  rangeClassName,
  defaultValue,
  value,
  min = 0,
  max = 100,
  onValueChange,
  onValueCommit,
  ...props
}: SliderProps) {
  const thumbCount = React.useMemo(() => {
    // Count number of thumbs to render
    // BaseUI: single value = 1 thumb, multiple values = multiple thumbs
    if (value) return value.length;
    if (defaultValue) return Array.isArray(defaultValue) ? defaultValue.length : 1;
    return 1;
  }, [value, defaultValue]);

  // For BaseUI single-value slider: pass [clampedValue] to render:
  // - One thumb at the value position
  // - Indicator (progress bar) from 0 to value
  // No transformation needed - BaseUI handles this correctly with a single-element array
  const baseUiValue = React.useMemo(() => {
    if (value) {
      // Clamp each value in the array
      const clampedValues = value.map(v => Math.max(min, Math.min(v, max)));
      return clampedValues;
    }
    if (defaultValue) {
      if (Array.isArray(defaultValue)) {
        return defaultValue.map(v => Math.max(min, Math.min(v, max)));
      }
      return [min, max];
    }
    return [min, max];
  }, [value, defaultValue, min, max]);

  const handleValueChange = React.useCallback((newValue: number | readonly number[], _eventDetails: SliderRootChangeEventDetails) => {
    // BaseUI passes the value as array for multi-value, or single number
    const values = Array.isArray(newValue) ? [...newValue] : [newValue];
    onValueChange?.(values);
  }, [onValueChange]);

  const handleValueCommitted = React.useCallback((newValue: number | readonly number[], _eventDetails: SliderRootCommitEventDetails) => {
    const values = Array.isArray(newValue) ? [...newValue] : [newValue];
    onValueCommit?.(values);
  }, [onValueCommit]);

  return (
    <SliderPrimitive.Root
      data-slot="slider"
      defaultValue={defaultValue}
      value={baseUiValue as number | number[] | undefined}
      min={min}
      max={max}
      onValueChange={handleValueChange}
      onValueCommitted={handleValueCommitted}
      className={cn(
        'group relative flex w-full touch-none items-center select-none data-[disabled]:opacity-50 data-[orientation=vertical]:h-full data-[orientation=vertical]:min-h-44 data-[orientation=vertical]:w-auto data-[orientation=vertical]:flex-col',
        className
      )}
      {...props}
    >
      <SliderPrimitive.Control>
        <SliderPrimitive.Track
          data-slot="slider-track"
          className={cn(
            'bg-muted relative grow overflow-hidden rounded-full data-[orientation=horizontal]:h-1.5 data-[orientation=horizontal]:w-full data-[orientation=vertical]:h-full data-[orientation=vertical]:w-1.5',
            trackClassName
          )}
        >
          <SliderPrimitive.Indicator
            data-slot="slider-range"
            className={cn(
              'bg-primary absolute',
              rangeClassName
            )}
          />
          {Array.from({ length: thumbCount }, (_, i) => (
            <SliderPrimitive.Thumb
              data-slot="slider-thumb"
              key={`thumb-${i}`}
              className={cn(
                'border-primary bg-background ring-ring/50 block size-4 shrink-0 rounded-full border shadow-sm transition-[color,box-shadow] focus-visible:outline-hidden disabled:pointer-events-none disabled:opacity-50',
                thumbClassName
              )}
            />
          ))}
        </SliderPrimitive.Track>
      </SliderPrimitive.Control>
    </SliderPrimitive.Root>
  );
}

export { Slider };