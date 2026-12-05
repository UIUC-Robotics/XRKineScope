export const replacedPhoneCode = 4000;

export function phoneReconnectMs(code: number): number | null {
  if (code === replacedPhoneCode) return null;
  return 500;
}
