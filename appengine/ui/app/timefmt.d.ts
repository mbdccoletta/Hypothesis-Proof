export function setTz(tz?: string): void;
export function getTz(): string | undefined;
export function hm(t: number | string): string;
export function md(t: number | string): string;
export function mdhm(t: number | string): string;
export function tzOffsetMin(t: number | string): number;
export function localizeUtc(text: string, anchor?: number | string): string;
