// The default sort order (UTF-16 code units), spelled out. Unlike localeCompare it is the same on every machine.
export const byCodeUnit = (a, b) => Number(a > b) - Number(a < b);
