import type { RoundingRule, TieRule } from './types';

/**
 * Decimal-exact rounding. Values are first reduced to 15 significant digits
 * (removing binary floating-point noise, e.g. 1.005 -> "1.00500000000000"),
 * then rounded on the decimal digit string so that ties behave exactly as
 * the method's rounding rule states.
 */

interface DecimalParts {
  neg: boolean;
  /** All digits, with the decimal point after `point` digits. */
  digits: string;
  point: number;
}

function toParts(x: number): DecimalParts {
  const neg = x < 0;
  const s = Math.abs(x).toPrecision(15);
  const [mant, expStr] = s.split('e');
  const exp = expStr ? parseInt(expStr, 10) : 0;
  const [ip, fp = ''] = mant.split('.');
  let digits = ip + fp;
  let point = ip.length + exp;
  if (point < 0) {
    digits = '0'.repeat(-point) + digits;
    point = 0;
  }
  if (point > digits.length) digits += '0'.repeat(point - digits.length);
  return { neg, digits, point };
}

function roundDigits(parts: DecimalParts, keepIn: number, tie: TieRule): DecimalParts {
  let digits = parts.digits;
  let point = parts.point;
  let keep = keepIn;
  if (keep < 0) {
    digits = '0'.repeat(-keep) + digits;
    point += -keep;
    keep = 0;
  }
  if (digits.length <= keep) {
    return { neg: parts.neg, digits: digits + '0'.repeat(keep - digits.length), point };
  }
  const kept = digits.slice(0, keep);
  const rest = digits.slice(keep);
  const first = rest.charCodeAt(0) - 48;
  let up = false;
  if (first > 5) up = true;
  else if (first === 5) {
    if (/[1-9]/.test(rest.slice(1))) up = true;
    else if (tie === 'half_up') up = true;
    else {
      const last = kept.length ? kept.charCodeAt(kept.length - 1) - 48 : 0;
      up = last % 2 === 1;
    }
  }
  let res = kept;
  if (up) {
    const arr = res.split('');
    let i = arr.length - 1;
    while (i >= 0) {
      if (arr[i] === '9') {
        arr[i] = '0';
        i--;
      } else {
        arr[i] = String.fromCharCode(arr[i].charCodeAt(0) + 1);
        break;
      }
    }
    res = arr.join('');
    if (i < 0) {
      res = '1' + res;
      point += 1;
    }
  }
  if (res.length < point) res += '0'.repeat(point - res.length);
  return { neg: parts.neg, digits: res, point };
}

function partsToString(p: DecimalParts): string {
  const int = p.digits.slice(0, p.point).replace(/^0+(?=\d)/, '') || '0';
  const frac = p.digits.slice(p.point);
  const body = frac.length ? `${int}.${frac}` : int;
  const isZero = !/[1-9]/.test(p.digits);
  return (p.neg && !isZero ? '-' : '') + body;
}

export interface Rounded {
  value: number;
  text: string;
}

export function applyRounding(x: number, rule: RoundingRule): Rounded {
  if (!Number.isFinite(x)) throw new Error('Cannot round a non-finite value');
  const parts = toParts(x);
  let keep: number;
  if (rule.mode === 'decimals') {
    keep = parts.point + rule.digits;
  } else {
    const first = parts.digits.search(/[1-9]/);
    if (first < 0) {
      const text = rule.digits > 1 ? `0.${'0'.repeat(rule.digits - 1)}` : '0';
      return { value: 0, text };
    }
    keep = first + rule.digits;
  }
  let r = roundDigits(parts, keep, rule.tie);
  if (rule.mode === 'significant') {
    // A carry (e.g. 0.0999 -> 0.100) adds a leading digit; drop the surplus trailing zero.
    const first = r.digits.search(/[1-9]/);
    if (first >= 0 && r.digits.length - first > rule.digits && r.digits.length > r.point) {
      r = { ...r, digits: r.digits.slice(0, -1) };
    }
  }
  const text = partsToString(r);
  return { value: Number(text), text };
}

export function describeRounding(rule: RoundingRule): string {
  const tie = rule.tie === 'half_up' ? 'round half up' : 'round half to even';
  return rule.mode === 'decimals'
    ? `${rule.digits} decimal place${rule.digits === 1 ? '' : 's'}, ${tie}`
    : `${rule.digits} significant figure${rule.digits === 1 ? '' : 's'}, ${tie}`;
}
