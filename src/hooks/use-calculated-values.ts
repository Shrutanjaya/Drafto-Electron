"use client";

import { useMemo } from 'react';
import { useFormContext, useWatch } from 'react-hook-form';
import type { DraftoProject } from '@/lib/schema';
import { calendarDaysBetween, computeFilingDelay } from '@/lib/ia-list-utils';

export { calendarDaysBetween, computeFilingDelay };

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
