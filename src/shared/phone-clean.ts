/**
 * Contact apps and WhatsApp paste numbers with typographic characters: every kind of hyphen/dash (U+2011, U+2013 ...),
 * no-break and thin spaces, and invisible direction marks. Fold them to plain ASCII ("-" and " ") or drop them, so the
 * normal phone rules see "+62 858-5246-0376" however it was typed.
 */
const INVISIBLE = /[­؜᠎​-‏⁠‪-‮⁦-⁩﻿]/g;
const DASHES = /[‐-―−⁃﹘﹣－]/g;
const SPACES = /[   -   　]/g;
export const cleanPhoneText = (value: string): string => value.replace(INVISIBLE, '').replace(DASHES, '-').replace(SPACES, ' ').trim();
/** Digits-only core of an Indonesian-style number: separators (space, "-", ".", brackets) removed. */
export const stripPhoneNoise = (value: string): string => cleanPhoneText(value).replace(/[\s().-]/g, '');
