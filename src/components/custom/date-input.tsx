
"use client";

import { useState, useMemo, useEffect } from "react";
import { format, isValid } from "date-fns";
import { Calendar as CalendarIcon } from "lucide-react";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Calendar } from "@/components/ui/calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

interface DateInputProps {
  value?: Date | string | null;
  onChange: (date?: Date) => void;
  disabled?: boolean;
}

/**
 * Parse flexible Indian legal date input:
 *   - dd.mm.yyyy, dd/mm/yyyy, dd-mm-yyyy (1- or 2-digit day/month, 2- or 4-digit year)
 *   - 8 contiguous digits ddmmyyyy (e.g. 14032019 -> 14.03.2019)
 * Returns a valid local Date or null if invalid.
 */
function parseTypedDate(raw: string): Date | null {
  const s = raw.trim();
  if (!s) return null;

  let day: number;
  let month: number;
  let year: number;

  const sepMatch = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})$/);
  const digitsMatch = s.match(/^(\d{2})(\d{2})(\d{4})$/);

  if (sepMatch) {
    day = parseInt(sepMatch[1], 10);
    month = parseInt(sepMatch[2], 10);
    year = parseInt(sepMatch[3], 10);
    if (year < 100) {
      year += year >= 50 ? 1900 : 2000;
    }
  } else if (digitsMatch) {
    day = parseInt(digitsMatch[1], 10);
    month = parseInt(digitsMatch[2], 10);
    year = parseInt(digitsMatch[3], 10);
  } else {
    return null;
  }

  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  const candidate = new Date(year, month - 1, day);
  if (
    !isValid(candidate) ||
    candidate.getFullYear() !== year ||
    candidate.getMonth() !== month - 1 ||
    candidate.getDate() !== day
  ) {
    return null;
  }
  return candidate;
}

export function DateInput({ value, onChange, disabled }: DateInputProps) {
  const [isOpen, setIsOpen] = useState(false);

  const dateObj = useMemo(() => {
    if (!value) return undefined;
    if (value instanceof Date) return isValid(value) ? value : undefined;
    const parsed = new Date(value);
    return isValid(parsed) ? parsed : undefined;
  }, [value]);

  const formatted = dateObj ? format(dateObj, "dd.MM.yyyy") : "";
  const [text, setText] = useState(formatted);
  const [isInvalid, setIsInvalid] = useState(false);

  useEffect(() => {
    setText(formatted);
    setIsInvalid(false);
  }, [formatted]);

  const commitText = () => {
    const trimmed = text.trim();
    if (!trimmed) {
      setIsInvalid(false);
      if (dateObj) onChange(undefined);
      setText("");
      return;
    }
    const parsed = parseTypedDate(trimmed);
    if (parsed) {
      setIsInvalid(false);
      onChange(parsed);
      setText(format(parsed, "dd.MM.yyyy"));
    } else {
      // Keep the user's typed text visible and flag it as invalid instead of
      // silently overwriting their entry with today's or a previous date.
      setIsInvalid(true);
    }
  };

  const handleDateSelect = (date?: Date) => {
    setIsInvalid(false);
    onChange(date);
    setText(date ? format(date, "dd.MM.yyyy") : "");
    setIsOpen(false);
  };

  return (
    <div className="inline-flex flex-col">
      <div className="inline-flex items-center w-[150px]">
        <Input
          type="text"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (isInvalid) setIsInvalid(false);
          }}
          onBlur={commitText}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commitText();
            } else if (e.key === "Escape") {
              setText(formatted);
              setIsInvalid(false);
            }
          }}
          placeholder="dd.mm.yyyy"
          disabled={disabled}
          aria-invalid={isInvalid}
          title={isInvalid ? "Invalid date — use DD.MM.YYYY (or press Esc to revert)" : undefined}
          className={cn(
            "h-7 rounded-r-none border-r-0 px-2 text-xs font-normal tabular-nums",
            !text && "text-muted-foreground",
            isInvalid && "border-destructive text-destructive focus-visible:ring-destructive"
          )}
        />
        <Popover open={isOpen} onOpenChange={setIsOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="icon"
              disabled={disabled}
              title="Pick a date from calendar"
              className={cn(
                "h-7 w-7 shrink-0 rounded-l-none px-0",
                isInvalid && "border-destructive"
              )}
            >
              <CalendarIcon className="h-3.5 w-3.5 text-muted-foreground" />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-auto p-0" align="start">
            <Calendar
              mode="single"
              selected={dateObj}
              defaultMonth={dateObj}
              onSelect={handleDateSelect}
              captionLayout="dropdown-buttons"
              fromYear={1947}
              toYear={new Date().getFullYear() + 5}
              initialFocus
            />
          </PopoverContent>
        </Popover>
      </div>
      {isInvalid && (
        <span className="mt-0.5 text-[10px] leading-tight text-destructive">
          Invalid date (use DD.MM.YYYY)
        </span>
      )}
    </div>
  );
}
