/**
 * Loads site.config.json — the one place that names the deployment (site name,
 * public origin, download API, repository, Cloudflare project names). Every tool
 * and workflow reads it from here, so the project can move to another domain by
 * editing that file alone.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const site = JSON.parse(readFileSync(path.join(ROOT, 'site.config.json'), 'utf8'));
site.origin = site.origin.replace(/\/+$/, '');
site.api = site.api.replace(/\/+$/, '');
site.host = new URL(site.origin).host;
site.userAgent = (tool) => `${site.name}-${tool} (+${site.repo})`;
