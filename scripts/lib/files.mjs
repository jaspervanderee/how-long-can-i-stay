import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export { path };
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DATA_DIR = path.join(ROOT, 'data');
export const COUNTRIES_DIR = path.join(DATA_DIR, 'countries');
export const PUBLIC_DIR = path.join(ROOT, 'public');

export async function readJson(file) {
  return JSON.parse(await readFile(file, 'utf8'));
}

export async function readCountries() {
  const files = (await readdir(COUNTRIES_DIR)).filter((f) => f.endsWith('.json')).sort();
  const countries = [];
  for (const f of files) {
    const data = await readJson(path.join(COUNTRIES_DIR, f));
    countries.push({ file: `data/countries/${f}`, data });
  }
  return countries;
}

export function today() {
  return new Date().toISOString().slice(0, 10);
}

export function daysBetween(a, b) {
  return Math.round((new Date(b) - new Date(a)) / 86400000);
}
