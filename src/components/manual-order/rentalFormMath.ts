export type RentAmountField = 'DAILY' | 'TOTAL';

export function syncRentalAmounts(params: {
  editedField: 'DAYS' | RentAmountField;
  lastEditedRentField: RentAmountField;
  daysStr: string;
  dailyStr: string;
  totalStr: string;
}): {
  dailyStr: string;
  totalStr: string;
  lastEditedRentField: RentAmountField;
} {
  const days = Number.parseInt(params.daysStr, 10);
  const validDays = Number.isInteger(days) && days > 0;

  if (params.editedField === 'DAILY') {
    const trimmed = params.dailyStr.trim();
    if (trimmed === '') {
      return {
        dailyStr: params.dailyStr,
        totalStr: '',
        lastEditedRentField: 'DAILY',
      };
    }
    const daily = Number(trimmed);
    const totalStr =
      validDays && Number.isFinite(daily) && daily >= 0
        ? (daily * days).toFixed(2)
        : params.totalStr;
    return {
      dailyStr: params.dailyStr,
      totalStr,
      lastEditedRentField: 'DAILY',
    };
  }

  if (params.editedField === 'TOTAL') {
    const trimmed = params.totalStr.trim();
    if (trimmed === '') {
      return {
        dailyStr: '',
        totalStr: params.totalStr,
        lastEditedRentField: 'TOTAL',
      };
    }
    const total = Number(trimmed);
    const dailyStr =
      validDays && Number.isFinite(total) && total >= 0
        ? (total / days).toFixed(2)
        : params.dailyStr;
    return {
      dailyStr,
      totalStr: params.totalStr,
      lastEditedRentField: 'TOTAL',
    };
  }

  // DAYS changed: recompute the opposite field from whichever rent field user edited last
  if (!validDays) {
    return {
      dailyStr: params.dailyStr,
      totalStr: params.totalStr,
      lastEditedRentField: params.lastEditedRentField,
    };
  }

  if (params.lastEditedRentField === 'DAILY') {
    const trimmed = params.dailyStr.trim();
    if (trimmed === '') {
      return {
        dailyStr: params.dailyStr,
        totalStr: params.totalStr,
        lastEditedRentField: 'DAILY',
      };
    }
    const daily = Number(trimmed);
    return {
      dailyStr: params.dailyStr,
      totalStr:
        Number.isFinite(daily) && daily >= 0
          ? (daily * days).toFixed(2)
          : params.totalStr,
      lastEditedRentField: 'DAILY',
    };
  }

  const trimmed = params.totalStr.trim();
  if (trimmed === '') {
    return {
      dailyStr: params.dailyStr,
      totalStr: params.totalStr,
      lastEditedRentField: 'TOTAL',
    };
  }
  const total = Number(trimmed);
  return {
    dailyStr:
      Number.isFinite(total) && total >= 0
        ? (total / days).toFixed(2)
        : params.dailyStr,
    totalStr: params.totalStr,
    lastEditedRentField: 'TOTAL',
  };
}
