"use client";

import { useMemo } from 'react';
import { useFormContext, useWatch } from 'react-hook-form';
import type { DraftoProject } from '@/lib/schema';
import { getAppealLimitation } from '@/lib/appeal/appeal-provisions';
import { safeParseDate } from '@/lib/docx-helpers';

/**
 * Exact calendar-day difference (dateA - dateB) using local calendar year/month/day
 * converted to UTC midnight, so time-of-day / DST never causes off-by-1 drift
 * between the UI and DOCX generators.
 */
export function calendarDaysBetween(later: Date, earlier: Date): number {
  const utcA = Date.UTC(later.getFullYear(), later.getMonth(), later.getDate());
  const utcB = Date.UTC(earlier.getFullYear(), earlier.getMonth(), earlier.getDate());
  return Math.round((utcA - utcB) / 86_400_000);
}

/**
 * Shared filing-delay calculator used by both the UI (`useCalculatedValues`)
 * and DOCX/PDF generators so they never disagree.
 */
export function computeFilingDelay(params: {
  impugnedOrders?: Array<{ date?: unknown }>;
  filingDate?: unknown;
  courtType?: string;
  caseType?: string;
  appealProvision?: string;
  appealProvisionCustom?: string;
}) {
  const limitation = getAppealLimitation(
    params.courtType,
    params.caseType,
    params.appealProvision,
    params.appealProvisionCustom
  );

  const parsedFiling = safeParseDate(params.filingDate);
  const validOrderDates = (params.impugnedOrders || [])
    .map((o) => safeParseDate(o?.date))
    .filter((d): d is Date => d !== null);

  if (!parsedFiling || validOrderDates.length === 0) {
    return { delay: 0, daysDifference: 0, isBeyondMaxDelay: false, limitation };
  }

  // Earliest impugned order governs limitation when multiple orders are challenged
  const earliestOrderDate = validOrderDates.reduce((earliest, cur) =>
    cur.getTime() < earliest.getTime() ? cur : earliest
  );

  const diff = calendarDaysBetween(parsedFiling, earliestOrderDate);
  const actualDelay = Math.max(0, diff - limitation.limitationDays);
  const isBeyondMaxDelay =
    limitation.maxCondonableDays != null && actualDelay > limitation.maxCondonableDays;

  return { delay: actualDelay, daysDifference: diff, isBeyondMaxDelay, limitation };
}

export function useCalculatedValues() {
  const form = useFormContext<DraftoProject>();
  const impugnedOrders = useWatch({ control: form.control, name: 'impugnedOrders' });
  const filingDate = useWatch({ control: form.control, name: 'advocate.filingDate' });
  const courtType = useWatch({ control: form.control, name: 'courtType' });
  const caseType = useWatch({ control: form.control, name: 'caseType' });
  const appealProvision = useWatch({ control: form.control, name: 'appeal.provision' });
  const appealProvisionCustom = useWatch({ control: form.control, name: 'appeal.provisionCustom' });

  const ioText = useMemo(() => {
    if (!impugnedOrders || impugnedOrders.length === 0) {
      return '';
    }

    const sortedOrders = [...impugnedOrders].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

    return sortedOrders
      .map(order => {
        const courtName = order.court === 'Other' ? order.customCourt : order.court;
        const orderDate = order.date ? new Date(order.date).toLocaleDateString('en-GB') : '[date]';
        return `the Impugned ${order.type} dated ${orderDate} passed by the ${courtName || '[Court]'} in ${order.caseNumber || '[Case No.]'}`;
      })
      .join(' and ');
  }, [impugnedOrders]);

  const { delay, daysDifference, isBeyondMaxDelay, limitation } = useMemo(
    () =>
      computeFilingDelay({
        impugnedOrders,
        filingDate,
        courtType,
        caseType,
        appealProvision,
        appealProvisionCustom,
      }),
    [impugnedOrders, filingDate, courtType, caseType, appealProvision, appealProvisionCustom]
  );

  return {
    ioText,
    delay,
    daysDifference,
    limitationDays: limitation.limitationDays,
    maxCondonableDays: limitation.maxCondonableDays,
    hasOuterLimit: limitation.hasOuterLimit,
    provisionName: limitation.provisionName,
    isBeyondMaxDelay,
  };
}
