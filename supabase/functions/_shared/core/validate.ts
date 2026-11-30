// Tiny schema validator for agent-api inputs. Unknown fields are rejected.

export type Schema =
  | { t: "string"; max?: number; min?: number; enum?: readonly string[]; pattern?: RegExp; optional?: boolean; nullable?: boolean }
  | { t: "number"; min?: number; max?: number; int?: boolean; optional?: boolean; nullable?: boolean }
  | { t: "boolean"; optional?: boolean }
  | { t: "array"; of: Schema; max?: number; optional?: boolean }
  | { t: "object"; fields: Record<string, Schema>; optional?: boolean; nullable?: boolean; open?: boolean };

export class ValidationError extends Error {}

export function validate(v: unknown, s: Schema, path = "$"): unknown {
  const opt = (s as { optional?: boolean }).optional;
  const nul = (s as { nullable?: boolean }).nullable;
  if (v === undefined) {
    if (opt) return undefined;
    throw new ValidationError(`${path} is required`);
  }
  if (v === null) {
    if (nul) return null;
    throw new ValidationError(`${path} must not be null`);
  }
  switch (s.t) {
    case "string": {
      if (typeof v !== "string") throw new ValidationError(`${path} must be a string`);
      if (s.max !== undefined && v.length > s.max) throw new ValidationError(`${path} is too long`);
      if (s.min !== undefined && v.length < s.min) throw new ValidationError(`${path} is too short`);
      if (s.enum && !s.enum.includes(v)) throw new ValidationError(`${path} must be one of ${s.enum.join("|")}`);
      if (s.pattern && !s.pattern.test(v)) throw new ValidationError(`${path} has an invalid format`);
      return v;
    }
    case "number": {
      if (typeof v !== "number" || !Number.isFinite(v)) throw new ValidationError(`${path} must be a number`);
      if (s.int && !Number.isInteger(v)) throw new ValidationError(`${path} must be an integer`);
      if (s.min !== undefined && v < s.min) throw new ValidationError(`${path} is too small`);
      if (s.max !== undefined && v > s.max) throw new ValidationError(`${path} is too large`);
      return v;
    }
    case "boolean":
      if (typeof v !== "boolean") throw new ValidationError(`${path} must be a boolean`);
      return v;
    case "array": {
      if (!Array.isArray(v)) throw new ValidationError(`${path} must be an array`);
      if (s.max !== undefined && v.length > s.max) throw new ValidationError(`${path} has too many items`);
      return v.map((x, i) => validate(x, s.of, `${path}[${i}]`));
    }
    case "object": {
      if (typeof v !== "object" || Array.isArray(v)) throw new ValidationError(`${path} must be an object`);
      const o = v as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(o)) if (!(k in s.fields) && !s.open) throw new ValidationError(`${path}.${k} is not allowed`);
      for (const [k, fs] of Object.entries(s.fields)) {
        const r = validate(o[k], fs, `${path}.${k}`);
        if (r !== undefined) out[k] = r;
      }
      return out;
    }
  }
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
