export const litres = (opening: number, closing: number, deduction = 0) =>
  Math.max(0, closing - opening - deduction)

export const rupees = (amount: number) => Math.round((amount + Number.EPSILON) * 100) / 100

export const paise = (amount: number) => Math.round(amount * 100)

export const fromPaise = (amount: number) => amount / 100

export const cashTotal = (denominations: Record<number, number>) =>
  Object.entries(denominations).reduce((sum, [value, quantity]) => sum + Number(value) * Number(quantity), 0)

export const cashReconciliation = (actualCash: number, expectedCash: number) => ({
  difference: rupees(actualCash - expectedCash),
  status: actualCash === expectedCash ? 'MATCHED' : actualCash < expectedCash ? 'SHORTAGE' : 'EXCESS',
})
